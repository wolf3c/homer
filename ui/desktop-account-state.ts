import {useCallback,useEffect,useRef,useState} from 'react';
import {CHATGPT_MODEL_ERRORS,chatgptModelError,type ChatGPTModelApplication,type ModelRowEdit,type CustomUse,type NativeModelSettings} from '../src/model-config';
import type {NativeUsageSnapshot} from '../src/native-account';

type NativeAccountChange='native-account-changed'|'native-account-disconnected'|'member-models-changed';
export type AccountState={supported:boolean;configured:boolean;memberRevision?:number;customInvalid?:boolean;memberNotice?:'welcome200-v1';source?:'codex'|'website';native?:{account:'none'|'chatgpt'|'other'|'unknown';connected:boolean;phase:string;pending:boolean;canReopen:boolean};nativeError?:string;websiteReady?:boolean;connection:'website'|'disconnected';active:'website'|'disconnected';pending:boolean;canReopen:boolean;needsRestart:boolean;error?:string;wallet?:{available:number;used:number;unit:string;expiresAt?:number};updatedAt?:string;walletError?:string;stale:boolean};
type AccountAction='state'|'connect'|'cancel'|'reopen'|'refresh'|'openWebsite'|'disconnect'|'restart'|'nativeConnect'|'nativeCancel'|'nativeReopen'|'applyCodex'|'applyWebsite';
export type CustomEdit={action:'cancel'|'progress'|'save'|'reset';revision:number;expected?:string;url?:string;key?:string;edit?:{use:CustomUse;model:string;effort:string}};
type AccountBridge=Omit<Record<AccountAction,()=>Promise<AccountState>>,'applyCodex'>&{dismissNotice:(input:{revision:number;notice:'welcome200-v1'})=>Promise<void>;applyCodex:(roles?:ChatGPTModelApplication)=>Promise<AccountState>;nativeModels:()=>Promise<NativeModelSettings>;memberModels:()=>Promise<NativeModelSettings>;applyMemberModel:(input:{revision:number;edit:ModelRowEdit})=>Promise<NativeModelSettings>;customModel:(input:CustomEdit)=>Promise<{restarting?:boolean;cancelled?:boolean;progress?:string;summary?:string;stale?:boolean;error?:string;settings?:NativeModelSettings}>;nativeUsage:()=>Promise<NativeUsageSnapshot>;onChange:(callback:(reason?:NativeAccountChange)=>void)=>()=>void};
declare global{interface Window{homerDesktopAccount?:AccountBridge;}}

export const accountErrors:Record<string,string>={
 CONFIG_UNAVAILABLE:'配置同步未完成，已有有效配置会继续使用；尚未连接时请检查网络后重新打开荷马。',
 MODEL_CONFIG_UNAVAILABLE:'当前会员模型或推理档不可用，请联系维护方核对网站配置。',
 CONFIGURATION_REQUIRED:'网站连接地址尚未配置，请联系维护方。',
 INVALID_REQUEST:'连接参数不匹配，请联系维护方。',UNAUTHORIZED:'登录请求已取消、失效或被使用，请重新登录。',
 FORBIDDEN:'网站服务权限未配置，请联系维护方。',ACCOUNT_UNAVAILABLE:'账户不可用，请联系维护方核对。',
 CONFLICT:'账户归属或模型 Key 需要人工核对。',RATE_LIMITED:'请求较多，请稍后重新登录。',
 UNAVAILABLE:'登录未完成，请重新登录。',ACCOUNT_MISMATCH:'此本机资料已连接另一账号，请使用原账号登录。',
 CONNECTION_FILE_INVALID:'本机连接文件损坏或权限不正确，请保留文件并联系维护方核对。',
 CONNECTION_WRITE_FAILED:'登录信息未能保存，原文件已保留，请核对磁盘与文件权限后重新登录。',
 CONNECTION_CANCELLED:'登录已取消。',TOKEN_UNAVAILABLE:'登录凭据已失效，请重新登录；仍不可用时请联系维护方。',
 USAGE_UNAVAILABLE:'未能确认最新额度，请稍后刷新。',NOT_CONNECTED:'当前尚未登录。',
};
export function useDesktopAccount({currentSourceOnly=false,withWallet=true}:{currentSourceOnly?:boolean;withWallet?:boolean}={}){
 const bridge=window.homerDesktopAccount;
 const [state,setState]=useState<AccountState>(),[busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const live=useRef(false),request=useRef(0),running=useRef(false),nativeRevision=useRef(0);
 const apply=useCallback(async(action:AccountAction='state',roles?:ChatGPTModelApplication,background=false)=>{
  if(!bridge)return;
  const id=++request.current,revision=nativeRevision.current;
  const sameNativeAccount=()=>action!=='applyCodex'||revision===nativeRevision.current;
  try{
   let value=action==='applyCodex'?await bridge.applyCodex(roles):await bridge[action]();
   if(!sameNativeAccount())return;
   if(action==='openWebsite'&&!value.configured)throw Error('unavailable');
   if(live.current&&id===request.current){setState(value);setNotice(previous=>background&&CHATGPT_MODEL_ERRORS[previous]?previous:'');}
   if(withWallet&&action==='state'&&live.current&&id===request.current&&value.stale&&!value.walletError&&(value.active==='website'||!currentSourceOnly&&value.source==='codex'&&value.connection!=='disconnected'))value=await bridge.refresh();
   if(live.current&&id===request.current){setState(value);setNotice(previous=>background&&CHATGPT_MODEL_ERRORS[previous]?previous:'');}
   return value;
  }catch(error){if(live.current&&sameNativeAccount()&&(id===request.current||action==='applyCodex')){
   if(action==='refresh'||action==='state')setState(value=>value?{...value,stale:true}:value);
   if(action==='applyCodex'){
    const code=chatgptModelError(error instanceof Error?error.message:'');
    if(code==='native_account_not_connected')setState(value=>value?{...value,nativeError:CHATGPT_MODEL_ERRORS[code]}:value);
    setNotice(code);
   }else setNotice(previous=>background&&CHATGPT_MODEL_ERRORS[previous]?previous:action==='openWebsite'?'购买积分页面未能打开，请稍后重试。':'状态未能确认，请重试。');
  }}
 },[bridge,currentSourceOnly,withWallet]);
 useEffect(()=>{
  live.current=true;void apply();
  const dispose=bridge?.onChange(reason=>{
   if(reason==='native-account-changed'||reason==='native-account-disconnected'){nativeRevision.current++;request.current++;}
   if(reason!=='native-account-disconnected'&&reason!=='member-models-changed')void apply('state',undefined,true);
  });
  return()=>{live.current=false;request.current++;nativeRevision.current++;dispose?.();};
 },[bridge,apply]);
 useEffect(()=>{
  const expiresAt=state?.wallet?.expiresAt;
  if(!expiresAt||expiresAt<=Date.now()/1000)return;
  if(!state.memberNotice&&(!withWallet||currentSourceOnly&&state.source!=='website'||state.stale||state.walletError))return;
  // Reconcile once at expiry; long-lived credentials respect the timer limit.
  const timer=window.setTimeout(()=>void apply('state',undefined,true),Math.min(expiresAt*1000-Date.now(),2147483647));
  return()=>window.clearTimeout(timer);
 },[state,apply,currentSourceOnly,withWallet]);
 useEffect(()=>{
  if(currentSourceOnly||!state?.pending&&!state?.native?.pending)return;
  // The browser callback can finish while the renderer misses an invalidation.
  // Reconcile local state only while that authorization is still pending.
  let active=true,reading=false;
  const timer=window.setInterval(()=>{
   if(!active||reading)return;reading=true;
   void apply('state',undefined,true).finally(()=>{reading=false;});
  },1000);
  return()=>{active=false;window.clearInterval(timer);};
 },[state?.pending,state?.native?.pending,apply,currentSourceOnly]);
 async function run(action:AccountAction,roles?:ChatGPTModelApplication){
  if(running.current)return;running.current=true;setBusy(true);setNotice('');
  try{return await apply(action,roles);}finally{running.current=false;if(live.current)setBusy(false);}
 }
 return {state,busy,notice:CHATGPT_MODEL_ERRORS[notice]??notice,run};
}

