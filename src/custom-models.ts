import {createHash} from 'node:crypto';
import {catalogVersion,choicesFor,detectModels,engineVersion,serviceRows,useNames,type ProbeIssue} from './custom-service.js';
import {customModelUrl,customUses,type CustomUse,type CustomModels,type ServiceBatch} from './model-config.js';
import {isMemberRoleSelection,listedModels,type MemberOverrides} from './member-models.js';

export type RuntimeModels=CustomModels&{key?:string};
export type StoredModels=CustomModels&{sealed?:string;stale?:boolean};
type Storage={isEncryptionAvailable():boolean; encryptString(value:string):Buffer; decryptString(value:Buffer):string};
export const validKey=(key:unknown):key is string=>typeof key==='string'&&/^[\x21-\x7e]{1,4096}$/.test(key);
// An invalid record can be repaired without changing its declared version.
export function customVersion(record:CustomModels={},invalid=false){
  if(!invalid&&typeof record.version==='string'&&record.version)return record.version;
  return Object.keys(record).length?createHash('sha256').update(JSON.stringify(record)).digest('hex'):'';
}
export function publicModels({version,url,choices,batch,unavailable,invalid}:RuntimeModels):CustomModels{
  if(!version)return {};
  if(invalid)return {version,invalid};
  return {version,url,choices,batch,...(unavailable?{unavailable}:{})};
}
export function expiredBatch({batch}:CustomModels){
  return !!batch&&(batch.engine!==engineVersion||batch.catalog!==catalogVersion());
}
function validSelection(use:CustomUse,row:{model:string;effort:string},batch:ServiceBatch){
  const {choices,fixed}=choicesFor(use,batch);
  return choices.some(m=>m.slug===row.model)&&(fixed?row.effort===fixed:isMemberRoleSelection({model:row.model,effort:row.effort}));
}
export function unlockModels(storage:Storage,subject:string,stored:StoredModels,forRefresh=false):RuntimeModels{
  if(!Object.keys(stored).length)return {};
  try{
    const {version,url,batch,choices,sealed}=stored;
    if(typeof version!=='string'||!version)throw Error();
    if(!url||customModelUrl(url)!==url||!batch||!choices||!sealed||!storage.isEncryptionAvailable())throw Error();
    const value=JSON.parse(storage.decryptString(Buffer.from(sealed,'base64')));
    const model={version,url,choices,batch};
    if(value.subject!==subject||!validKey(value.key)||JSON.stringify(value.model)!==JSON.stringify(model))throw Error();
    if(expiredBatch(model))return forRefresh?{...model,key:value.key}:{...model,unavailable:true};
    if(!customUses.every(use=>choices[use]&&validSelection(use,choices[use],batch)))throw Error();
    return {...model,key:value.key};
  }catch{
    return {version:customVersion(stored,true),invalid:true};
  }
}

type Probe=(rows:RuntimeModels,signal:AbortSignal)=>Promise<ProbeIssue|undefined>;
const reasons={authentication:'认证被拒',limit:'请求受限',model:'模型不支持',effort:'深度不支持',route:'服务路径不可用',
  response:'响应校验失败',connection:'请求结果未确认',http:'服务请求失败'};
function describe({failure,status}:ProbeIssue){
  const message=failure==='connection'&&status===200?'响应流终态未确认':reasons[failure];
  return message+(status?'（HTTP '+status+'）':'');
}

export function customEditor(storage:Storage,read:(subject:string)=>StoredModels,probe:Probe,
  markStale?:(subject:string,stored:StoredModels)=>void){
  const failed=new Map<string,string>();
  const stale=(subject:string,rows=read(subject))=>!!rows.batch&&
    (rows.stale===true||failed.get(subject)===rows.version||expiredBatch(rows));
  let pending:AbortController|undefined,progress='';
  function cancel(){pending?.abort();progress='';}
  async function prepare(subject:string,input:any,current:()=>boolean,member:MemberOverrides={}){
    if(pending)throw Error('custom_model_pending');
    const stored=read(subject),old=unlockModels(storage,subject,stored,true),expected=old.version??'';
    if(input.expected!==expected)throw Error('chatgpt_model_source_changed');
    if(input.action==='reset')return {expected,rows:{},unchanged:!Object.keys(stored).length};
    const url=customModelUrl(input.url);
    const key=input.key||old.url===url&&old.key;
    if(!validKey(key))return {error:'请填写有效的密钥。'};
    const controller=pending=new AbortController(),signal=controller.signal;
    const check=()=>{
      if(!current()||signal.aborted||customVersion(read(subject),old.invalid)!==expected)throw Error('chatgpt_model_source_changed');
    };
    try{
      if(!storage.isEncryptionAvailable())throw Error('custom_storage_failed');
      check();
      const catalog=catalogVersion(),engine=engineVersion,models=listedModels();
      const prior=old.url===url&&old.key===key&&old.batch?.engine===engine?old.batch:undefined;
      const edit=input.edit;
      let batch=prior,summary='';
      const unknown:string[]=[];
      if(edit){
        if(stale(subject,stored)||!prior||prior.catalog!==catalog||!customUses.includes(edit.use)||!validSelection(edit.use,edit,prior))
          throw Error('chatgpt_model_config_invalid');
      }else{
        progress='正在检测 0/'+models.length;
        const {compatible,available,failures}=await detectModels(signal,async(selection,compatible)=>{
          try{
            check();
            const model=selection.model;
            const issue=await probe({url,key,choices:{main:selection},
              batch:{available:[model],compatible:compatible?[model]:[],catalog,engine}},signal);
            check();
            return issue;
          }catch(error){
            // Stop the sibling now, then let allSettled drain both attempts.
            controller.abort(error);
            throw error;
          }
        },count=>{progress='正在检测 '+count+'/'+models.length;});
        check();
        summary=failures.map(issue=>{
          if(issue.failure==='connection')unknown.push(issue.model);
          return issue.model+' '+describe(issue);
        }).join('，');
        if(!available.length){
          if(prior){
            failed.set(subject,expected);
            markStale?.(subject,{...stored,stale:true});
          }
          return {error:'本次无可用模型。'+summary,stale:!!prior};
        }
        batch={available,compatible,catalog,engine};
      }
      let draft;
      try{draft=serviceRows(url,key,batch!,old,edit,member);}
      catch(error){return {error:(error as Error).message+summary};}
      for(const use of customUses){
        const selected=draft.choices![use]!;
        const prior=old.choices?.[use]??((use==='main'||use==='worker')?member[use]:undefined);
        if(!edit&&prior&&(selected.model!==prior.model||selected.effort!==prior.effort))
          summary+=(summary?'。':'')+useNames[use]+(unknown.includes(prior.model)?'原选本次未确认':'原选不可用')+'，已选 '+selected.model+' · '+selected.effort;
        if(!isMemberRoleSelection({model:selected.model,effort:selected.effort}))
          summary+=(summary?'。':'')+useNames[use]+' '+selected.model+' · '+selected.effort+' 未确认';
      }
      if(prior&&!stale(subject,stored)&&JSON.stringify(prior)===JSON.stringify(batch)&&
         JSON.stringify(old.choices)===JSON.stringify(draft.choices))
        return {expected,rows:stored,summary,unchanged:true};
      const model=publicModels(draft);
      const sealed=storage.encryptString(JSON.stringify({subject,key,model})).toString('base64');
      const rows={...model,sealed};
      if(!unlockModels(storage,subject,rows).key)throw Error('custom_storage_failed');
      return {expected,rows,summary};
    }finally{if(pending===controller){pending=undefined;progress='';}}
  }
  return {cancel,prepare,stale,get progress(){return progress;}};
}
