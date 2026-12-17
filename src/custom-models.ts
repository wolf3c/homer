import {catalogVersion,choicesFor,detectModels,engineVersion,serviceRows,useNames,type ProbeIssue} from './custom-service.js';
import {customModelUrl,customUses,type CustomUse,type CustomRows,type CustomSelection,type ServiceBatch} from './model-config.js';
import {isMemberRoleSelection,listedModels,type MemberOverrides} from './member-models.js';


export type RuntimeModels=Partial<Record<CustomUse,CustomSelection&{key?:string}>>;
export type StoredModels=Partial<Record<CustomUse,CustomSelection&{sealed?:string;stale?:boolean}>>;
type Storage={isEncryptionAvailable():boolean; encryptString(value:string):Buffer; decryptString(value:Buffer):string};
export const validKey=(key:unknown):key is string=>typeof key==='string'&&/^[\x21-\x7e]{1,4096}$/.test(key);
function open(storage:Storage,subject:string,use:CustomUse,row:NonNullable<StoredModels[CustomUse]>){
  if(!storage.isEncryptionAvailable())throw Error('custom_storage_failed');
  const value=JSON.parse(storage.decryptString(Buffer.from(row.sealed??'','base64')));
  if(value.subject!==subject||value.use!==use||row.url!==value.url||!validKey(value.key))throw Error('custom_storage_failed');
  return value.key as string;
}
export const customVersions=(rows:CustomRows={})=>JSON.stringify(customUses.map(use=>rows[use]?.version));
export function publicModels(rows:RuntimeModels):CustomRows{
  const result:CustomRows={};
  for(const use of customUses){
    const row=rows[use];if(!row)continue;
    const {model,effort,url,version,savedAt,disabled,unavailable,batch}=row;
    result[use]={model,effort,url,version,savedAt,disabled,unavailable,...(batch?{batch}:{})};
  }
  return result;
}
export function expiredBatch(rows:CustomRows){
  const batch=rows.main?.batch;
  return !!batch&&(batch.engine!==engineVersion||batch.catalog!==catalogVersion()||
    !Array.isArray(batch.compatible));
}
function validSelection(use:CustomUse,row:{model:string;effort:string},batch:ServiceBatch){
  const {choices,fixed}=choicesFor(use,batch);
  return choices.some(m=>m.slug===row.model)&&(fixed?row.effort===fixed:isMemberRoleSelection({model:row.model,effort:row.effort}));
}
export function unlockModels(storage:Storage,subject:string,stored:StoredModels,forTest=false){
  const rows:RuntimeModels=publicModels(stored);
  if(stored.main?.batch){
    try{
      const {url,version,sealed}=stored.main;
      if(!forTest&&expiredBatch(rows)||!sealed||customModelUrl(url)!==url||!storage.isEncryptionAvailable())throw Error();
      const value=JSON.parse(storage.decryptString(Buffer.from(sealed,'base64')));
      if(value.subject!==subject||value.url!==url||value.version!==version||!validKey(value.key)||
          JSON.stringify(value.rows)!==JSON.stringify(rows))throw Error();
      for(const use of customUses){
        const row=rows[use]!;
        if(row.url!==url||row.version!==version||row.disabled||!forTest&&!validSelection(use,row,stored.main.batch))throw Error();
        row.key=value.key;
      }
    }catch{
      for(const use of customUses)rows[use]={...(rows[use]??stored.main),key:undefined,unavailable:true};
    }
    return rows;
  }
  for(const use of customUses){
    const row=rows[use];if(!row||row.disabled)continue;
    try{
      if(customModelUrl(row.url)!==row.url||!isMemberRoleSelection({model:row.model,effort:row.effort}))throw Error();
      row.key=open(storage,subject,use,stored[use]!);
    }catch{row.unavailable=true;}
  }
  return rows;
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
  const stale=(subject:string,rows=read(subject))=>!!rows.main?.batch&&
    (rows.main.stale===true||failed.get(subject)===rows.main.version||expiredBatch(rows));
  let pending:AbortController|undefined,progress='';
  function cancel(){pending?.abort();progress='';}
  async function prepare(subject:string,input:any,current:()=>boolean,member:MemberOverrides={}){
    if(pending)throw Error('custom_model_pending');
    const stored=read(subject),expected=customVersions(stored);
    if(input.expected!==expected)throw Error('chatgpt_model_source_changed');
    if(input.action==='reset')return {expected,rows:{},unchanged:!Object.keys(stored).length};
    const old=unlockModels(storage,subject,stored,true),main=old.main;
    const url=customModelUrl(input.url);
    const source=input.source as CustomUse|undefined;
    const reused=source&&customUses.includes(source)?old[source]:undefined;
    const key=input.key||reused?.url===url&&reused.key;
    if(!validKey(key))return {error:'请填写有效的密钥。'};
    const controller=pending=new AbortController(),signal=controller.signal;
    const check=()=>{
      if(!current()||signal.aborted||customVersions(read(subject))!==expected)throw Error('chatgpt_model_source_changed');
    };
    try{
      if(!storage.isEncryptionAvailable())throw Error('custom_storage_failed');
      check();
      const catalog=catalogVersion(),engine=engineVersion,models=listedModels();
      const prior=main?.url===url&&main.key===key&&main.batch?.engine===engine?main.batch:undefined;
      const edit=input.edit;
      let batch=prior,summary='';
      const unknown:string[]=[];
      if(edit){
        if(stale(subject,stored)||!prior||prior.catalog!==catalog||!customUses.includes(edit.use)||!validSelection(edit.use,edit,prior))
          throw Error('chatgpt_model_config_invalid');
      }else{
        const slugs=models.map(m=>m.slug);
        progress='正在检测 0/'+models.length;
        const {compatible,available,failures}=await detectModels(signal,async(selection,compatible)=>{
          try{
            check();
            const trial=serviceRows(url,key,{available:slugs,compatible:compatible?[selection.model]:[],catalog,engine},{});
            Object.assign(trial.main!,selection);
            const issue=await probe(trial,signal);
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
          if(prior&&stored.main){
            failed.set(subject,stored.main.version);
            markStale?.(subject,{...stored,main:{...stored.main,stale:true}});
          }
          return {error:'本次无可用模型。'+summary,stale:!!prior};
        }
        batch={available,compatible,catalog,engine};
      }
      let draft;
      try{draft=serviceRows(url,key,batch!,old,edit,member);}
      catch(error){return {error:(error as Error).message+summary};}
      for(const use of customUses){
        const previous=old[use],selected=draft[use]!;
        const prior=previous&&!previous.disabled?previous:!main?.batch&&(use==='main'||use==='worker')?member[use]:undefined;
        if(!edit&&prior&&(selected.model!==prior.model||selected.effort!==prior.effort))
          summary+=(summary?'。':'')+useNames[use]+(unknown.includes(prior.model)?'原选本次未确认':'原选不可用')+'，已选 '+selected.model+' · '+selected.effort;
        if(!isMemberRoleSelection({model:selected.model,effort:selected.effort}))
          summary+=(summary?'。':'')+useNames[use]+' '+selected.model+' · '+selected.effort+' 未确认';
      }
      if(prior&&!stale(subject,stored)&&JSON.stringify(prior)===JSON.stringify(batch)&&
         customUses.every(use=>old[use]?.key===key&&old[use]?.model===draft[use]?.model&&old[use]?.effort===draft[use]?.effort))
        return {expected,rows:stored,summary,unchanged:true};
      const rows:StoredModels=publicModels(draft),version=rows.main!.version;
      rows.main!.sealed=storage.encryptString(JSON.stringify({subject,url,key,version,rows})).toString('base64');
      const runtime=unlockModels(storage,subject,rows);
      if(!runtime.main?.key)throw Error('custom_storage_failed');
      return {expected,rows,summary};
    }finally{if(pending===controller){pending=undefined;progress='';}}
  }
  return {cancel,prepare,stale,get progress(){return progress;}};
}
