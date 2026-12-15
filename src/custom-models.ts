import {codexProxyEnvironment,upstreamClient,upstreamProxy} from './native-history-bridge.js';
import {randomUUID} from 'node:crypto';
import {customUses,type CustomUse,type CustomRows,type CustomSelection} from './model-config.js';
import {isMemberRoleSelection} from './member-models.js';
import {readHomerResponseBytes} from './homer-account.js';

export type RuntimeModels=Partial<Record<CustomUse,CustomSelection&{key?:string}>>;
export type StoredModels=Partial<Record<CustomUse,CustomSelection&{sealed:string}>>;
type Storage={isEncryptionAvailable():boolean; encryptString(value:string):Buffer; decryptString(value:Buffer):string};
export function modelUrl(input:string,loopback=false){
  if(typeof input!=='string'||!/^https?:\/\//i.test(input)||/[\x00-\x20\x7f]/.test(input)||input.length>2048||/[?#\\]/.test(input))throw Error('custom_address_invalid');
  const url=new URL(input);
  if(url.username||url.password||url.protocol!=='https:'&&!(loopback&&url.protocol==='http:'&&url.hostname==='127.0.0.1'))throw Error('custom_address_invalid');
  if(url.href.length>2048)throw Error('custom_address_invalid');
  return url.href.replace(/\/+$/,'');
}
const validKey=(key:unknown):key is string=>typeof key==='string'&&/^[\x21-\x7e]{1,4096}$/.test(key);
function open(storage:Storage,subject:string,use:CustomUse,row:NonNullable<StoredModels[CustomUse]>){
  if(!storage.isEncryptionAvailable())throw Error('custom_storage_failed');
  const value=JSON.parse(storage.decryptString(Buffer.from(row.sealed,'base64')));
  if(value.subject!==subject||value.use!==use||row.url!==value.url||!validKey(value.key))throw Error('custom_storage_failed');
  return value.key as string;
}
export const customVersions=(rows:CustomRows={})=>JSON.stringify(customUses.map(use=>rows[use]?.version));
export function publicModels(rows:RuntimeModels):CustomRows{
  const result:CustomRows={};
  for(const use of customUses){
    const row=rows[use];if(!row)continue;
    const {model,effort,url,version,savedAt,disabled,unavailable}=row;
    result[use]={model,effort,url,version,savedAt,disabled,unavailable};
  }
  return result;
}
export function unlockModels(storage:Storage,subject:string,stored:StoredModels,loopback=false){
  const rows:RuntimeModels=publicModels(stored);
  for(const use of customUses){
    const row=rows[use];if(!row||row.disabled)continue;
    try{
      if(modelUrl(row.url,loopback)!==row.url||!isMemberRoleSelection({model:row.model,effort:row.effort}))throw Error();
      row.key=open(storage,subject,use,stored[use]!);
    }catch{row.unavailable=true;}
  }
  return rows;
}

export async function probeModel(row:CustomSelection,key:string,signal:AbortSignal,send=fetch,proxy=codexProxyEnvironment({})){
  // The desktop runtime starts with an empty proxy environment as well.
  const target=new URL(row.url+'/responses');
  const dispatcher=upstreamClient(upstreamProxy(proxy,target));
  try{
    const request=AbortSignal.any([signal,AbortSignal.timeout(15000)]);
    let response:Response;
    try{
      // Use a one-shot body: fetch can otherwise replay a paid POST on HTTP 421.
      const body=new Response(JSON.stringify({model:row.model,reasoning:{effort:row.effort},store:false,stream:true,
        max_output_tokens:256,input:[{role:'user',content:'Reply only with OK.'}]})).body;
      const options={dispatcher,method:'POST',signal:request,redirect:'error',credentials:'omit',duplex:'half',body,
        headers:{authorization:'Bearer '+key,'content-type':'application/json',accept:'text/event-stream'}} as const;
      response=await send(target.href,options);
    }catch{return request.aborted?'测试已取消或超时。':'无法连接服务，请检查地址和网络。';}
    try{
      const text=(await readHomerResponseBytes(response,512*1024)).toString('utf8');
      if(response.status===401)return '认证被拒，请检查地址和密钥。';
      if(response.status===429)return '请求受限，请稍后再试。';
      if(!response.ok){
        const code=JSON.parse(text)?.error?.code;
        if(code==='model_not_found'||code==='unsupported_model')return '服务不支持所选模型。';
        if(code==='unsupported_reasoning_effort')return '服务不支持所选思考深度。';
        throw Error();
      }
      if(!response.headers.get('content-type')?.toLowerCase().startsWith('text/event-stream'))return '服务未返回 Responses 事件流。';
      const events=text.replace(/\r\n?/g,'\n').split('\n\n');
      if(events.pop()?.trim())throw Error();
      let completed=false;
      for(const event of events){
        const data=event.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
        if(!data||data==='[DONE]')continue;
        const item=JSON.parse(data);
        if(completed||['error','response.failed','response.incomplete'].includes(item.type))throw Error();
        if(item.type==='response.completed'){
          completed=item.response?.status==='completed'&&item.response.output?.some((o:any)=>o.type==='message'&&o.content?.some((c:any)=>c.type==='output_text'&&typeof c.text==='string'&&c.text.trim()));
        }
      }
      if(completed)return;
    }catch{if(request.aborted)return '测试已取消或超时。';}
    return '测试未通过，请检查服务响应。原配置已保留。';
  }finally{await dispatcher.destroy();}
}

// One desktop editor. A successful test authorizes exactly its sealed draft,
// never a second payload supplied by the renderer at confirmation time.
export function customEditor(storage:Storage,read:(subject:string)=>StoredModels,loopback=false,send=fetch){
  let pending:AbortController|undefined;
  let tested:{subject:string;use:CustomUse;row:NonNullable<StoredModels[CustomUse]>;valid:()=>boolean}|undefined;
  function cancel(){pending?.abort();pending=undefined;tested=undefined;}
  async function test(subject:string,input:any,current:()=>boolean){
    cancel();
    const {use,model,effort,source,version}=input;
    if(!customUses.includes(use)||!isMemberRoleSelection({model,effort}))return {error:'请重新选择模型和深度。'};
    let url:string;
    try{url=modelUrl(input.url,loopback);}catch{return {error:'请输入有效的 HTTPS 服务地址。'};}
    const draft={model,effort,url,version:randomUUID(),savedAt:0};
    const valid=()=>{
      if(!current())return false;
      const rows=read(subject);
      if(rows[use as CustomUse]?.version!==version)return false;
      if(!source)return true;
      const from=rows[source.use as CustomUse];
      return customUses.includes(source.use)&&!!from&&from.url===url&&from.version===source.version;
    };
    if(!valid())return {error:'配置已变化，请重新打开编辑页。'};
    const request=pending=new AbortController();
    try{
      if(!storage.isEncryptionAvailable())throw Error();
      const key=source?open(storage,subject,source.use,read(subject)[source.use as CustomUse]!):input.key;
      if(!validKey(key))return {error:'请填写有效的密钥。'};
      const error=await probeModel(draft,key,request.signal,send);
      if(request!==pending||!valid())return {error:'配置已变化，请重新测试。'};
      if(error)return {error};
      const sealed=storage.encryptString(JSON.stringify({subject,use,url,key})).toString('base64');
      tested={subject,use,row:{...draft,sealed,savedAt:Date.now()},valid};
      return {version:draft.version};
    }catch{return {error:'安全存储不可用或密钥已失效，请检查后重试。'};}
    finally{if(pending===request)pending=undefined;}
  }
  function apply(subject:string,input:any){
    const saved=tested;cancel();
    const rows=read(subject),use=input.use as CustomUse,expected=customVersions(rows);
    if(input.action==='reset')return {expected,rows:{},runtime:{}};
    if(!customUses.includes(use))throw Error('chatgpt_model_config_invalid');
    if(input.action==='disable'){
      const row=rows[use];
      if(!row||row.version!==input.version)throw Error('chatgpt_model_source_changed');
      rows[use]={...row,disabled:true,version:randomUUID()};
    }else{
      if(input.action!=='save'||!saved||saved.subject!==subject||saved.use!==use||saved.row.version!==input.version||!saved.valid())throw Error('chatgpt_model_source_changed');
      rows[use]=saved.row;
    }
    const runtime=unlockModels(storage,subject,rows,loopback);
    if(input.action==='save'&&!runtime[use]?.key)throw Error('custom_storage_failed');
    return {expected,rows,runtime};
  }
  return {test,apply,cancel};
}
