import {createHash,randomUUID} from 'node:crypto';
import {isMemberRoleSelection,listedModels,resolveMemberSelection,type MemberOverrides,type RoleSelection} from './member-models.js';
import {auxiliaryDefaults,customChoices,customUses,type CustomRows,type CustomUse,type ServiceBatch} from './model-config.js';
import type {RuntimeModels} from './custom-models.js';

export type ProbeFailure='authentication'|'limit'|'model'|'effort'|'route'|'response'|'connection'|'http';
export type ProbeIssue={failure:ProbeFailure;status?:number};
export const engineVersion='0.177.3';
export const catalogVersion=()=>createHash('sha256').update(JSON.stringify(listedModels())).digest('hex');

export function classifyFailure(status:number,code:unknown):ProbeFailure{
  // Other 2xx responses may acknowledge queued work without a final result.
  if(status>200&&status<300)return 'connection';
  if(status===401||status===403)return 'authentication';
  if(status===429)return 'limit';
  if(code==='model_not_found'||code==='unsupported_model')return 'model';
  if(code==='unsupported_reasoning_effort')return 'effort';
  return status===404?'route':'http';
}

export async function detectModels(signal:AbortSignal,
  probe:(model:RoleSelection,compatible:boolean)=>Promise<ProbeIssue|undefined>,
  progress?:(completed:number)=>void){
  const available:string[]=[],compatible:string[]=[],failures:(ProbeIssue&{model:string})[]=[];
  const models=listedModels();
  let completed=0;
  for(let i=0;i<models.length;i+=2){
    const group=await Promise.allSettled(models.slice(i,i+2).map(async entry=>{
      signal.throwIfAborted();
      const model=entry.slug,selection={model,effort:entry.default_reasoning_level};
      const first=await probe(selection,false);
      signal.throwIfAborted();
      // An unconfirmed request may still be billed. Never replay it.
      const retry=!!first&&first.failure!=='connection';
      const issue=retry?await probe(selection,true):first;
      signal.throwIfAborted();
      progress?.(++completed);
      return {model,retry,issue};
    }));
    signal.throwIfAborted();
    for(const result of group){
      if(result.status==='rejected')throw result.reason;
      const {model,retry,issue}=result.value;
      if(issue){failures.push({...issue,model});continue;}
      available.push(model);
      if(retry)compatible.push(model);
    }
  }
  return {available,compatible,failures};
}

export function choicesFor(use:CustomUse,batch:ServiceBatch){
  const fixed=use==='main'||use==='worker'?undefined:auxiliaryDefaults[use].effort;
  const choices=customChoices(listedModels().filter(m=>batch.available.includes(m.slug)),fixed,
    (m,effort)=>m.supported_reasoning_levels.some(l=>l.effort===effort));
  return {choices,fixed};
}

export const useNames={main:'Homer',worker:'Worker',extract:'记忆提取',consolidate:'记忆整理',review:'自动审批'};
export function serviceRows(url:string,key:string,batch:ServiceBatch,previous:CustomRows,
  edit?:{use:CustomUse;model:string;effort:string},member:MemberOverrides={}):RuntimeModels{
  const version=randomUUID(),savedAt=Date.now(),rows:RuntimeModels={};
  const defaults={...resolveMemberSelection(null),...auxiliaryDefaults};
  for(const use of customUses){
    const {choices,fixed}=choicesFor(use,batch);
    const old=previous[use];
    const preference=!previous.main?.batch&&(use==='main'||use==='worker')?member[use]:undefined;
    const prior=edit?.use===use?edit:old?.disabled?undefined:old;
    const original=choices.find(m=>m.slug===prior?.model);
    const inherited=!original&&isMemberRoleSelection(preference)?preference:undefined;
    const entry=original??choices.find(m=>m.slug===inherited?.model)??choices.find(m=>m.slug===defaults[use].model)??choices[0];
    if(!entry)throw Error(useNames[use]+'没有适配的可用模型。');
    const preferred=inherited?.model===entry.slug?inherited.effort:prior?.effort??defaults[use].effort;
    const effort=fixed??(entry.supported_reasoning_levels.some(l=>l.effort===preferred)?preferred:entry.default_reasoning_level);
    if(edit&&(entry.slug!==prior?.model||effort!==prior.effort))throw Error('模型或深度不可用，请刷新。');
    rows[use]={url,key,version,savedAt,model:entry.slug,effort,...(use==='main'?{batch}:{})};
  }
  return rows;
}
