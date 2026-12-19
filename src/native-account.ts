import {createHash} from 'node:crypto';
import {validReasoningEffort,type NativeModel} from './model-config.js';

type NativeRpc = (method: string, params: any, signal?:AbortSignal) => Promise<any>;
type Phase='idle'|'waiting'|'unconfirmed'|'cancelled'|'failed'|'timed_out'|'cancel_unconfirmed'|'logout_unconfirmed';
type Completion={loginId?:unknown;success?:unknown;error?:unknown};
export type NativeAccountState={account:'none'|'chatgpt'|'other'|'unknown';connected:boolean;phase:Phase;loginId?:string;authUrl?:string;expiresAt?:number;planType?:string;chatgptIdentity?:string;modelRevision?:number};
type NativeUsageWindow={remainingPercent:number;windowDurationMins:number|null;resetsAt:number|null};
export type NativeUsageSnapshot={windows:NativeUsageWindow[];credits:{hasCredits:boolean|null;unlimited:boolean|null;balance:string|null}|null};
type ModelCatalog={revision:number;models?:NativeModel[];stale?:true};
type Attempt={id?:string;authUrl?:string;expiresAt:number;completed?:boolean;early?:Completion};
// Native Codex owns OAuth, callback, credential files and refresh. This is only
// the bounded UI operation lifecycle. Nothing is persisted or sent to a model.
export class NativeAccount{
 private attempt?:Attempt;private phase:Phase='idle';private timer?:NodeJS.Timeout;
 private usageRead?:Promise<NativeUsageSnapshot>;
 private usageAbort?:AbortController;
 private catalogRevision=0;
 private catalogRead?:Promise<ModelCatalog>;
 private catalog?:ModelCatalog;
 private lastCatalog?:{scope:string;permissions:string;models:NativeModel[]};
 private modelScope?:string;
 private modelPermissions?:string;
 private queue:Promise<unknown>=Promise.resolve();private closed=false;private lastId?:string;
 constructor(private rpc:NativeRpc,private options:{timeoutMs?:number;onIdle?:()=>void;onModelScopeChanged?:()=>void}={}){}
 get pending(){return !!this.attempt;}
 private notifyIdle(){try{if(!this.pending)this.options.onIdle?.();}catch{/* Observation cannot fail account work. */}}
 private serial<T>(work:()=>Promise<T>):Promise<T>{const p=this.queue.then(work).finally(()=>this.notifyIdle());this.queue=p.catch(()=>{});return p;}
 private clear(){if(this.timer)clearTimeout(this.timer);this.timer=undefined;this.attempt=undefined;}
 completed(value:Completion){const a=this.attempt;if(!a||typeof value.loginId!=='string'||typeof value.success!=='boolean')return;if(!a.id){a.early={loginId:value.loginId,success:value.success};return;}if(value.loginId===a.id){a.completed=value.success;void this.state();}}
 invalidateUsage(){this.usageAbort?.abort();this.usageAbort=undefined;this.usageRead=undefined;}
 get modelRevision(){return this.catalogRevision;}
 get cachedModels(){return this.catalog?.models;}
 invalidateModels(discard=false,keepRead=false){
  this.catalogRevision++;this.catalog=undefined;
  if(!keepRead)this.catalogRead=undefined;
  if(discard)this.lastCatalog=undefined;
 }
 disconnected(){this.invalidateUsage();this.invalidateModels();const pending=this.pending;this.clear();if(pending)this.phase='failed';this.notifyIdle();}
 private modelAccountScope(account:any){
  return account?.account?.type==='chatgpt'?JSON.stringify([
   account.userId??null,account.workspaceRouting?.chatgptAccountId??null,
   account.workspaceRouting?.backendOrigin??null,account.workspaceRouting?.accountRoutingOverride??null,account.account.planType??null,
  ]):undefined;
 }
 private identifiedModelScope(account:any){
  return typeof account.userId==='string'&&!!account.userId&&
    typeof account.workspaceRouting?.chatgptAccountId==='string'&&!!account.workspaceRouting.chatgptAccountId;
 }
 private observeModelScope(scope:string|undefined,keepRead=false){
  const changed=this.modelScope!==undefined&&this.modelScope!==scope;
  this.modelScope=scope;
  if(changed){
   this.invalidateUsage();
   this.modelPermissions=undefined;
   this.invalidateModels(true,keepRead);
   this.options.onModelScopeChanged?.();
  }
 }
 private async read(refreshToken=false):Promise<NativeAccountState>{
  let account:NativeAccountState['account']='unknown',planType:string|undefined,chatgptIdentity:string|undefined,modelRevision:number|undefined;
  const revision=this.catalogRevision;
  try{
   const r=await this.rpc('account/read',{refreshToken});
   if(revision===this.catalogRevision){
    account=r?.account===null?'none':r?.account?.type==='chatgpt'?'chatgpt':typeof r?.account?.type==='string'?'other':'unknown';
    if(account!=='unknown')this.observeModelScope(this.modelAccountScope(r));
    if(account==='chatgpt'){
     if(this.identifiedModelScope(r))modelRevision=this.catalogRevision;
     if(typeof r.account.planType==='string')planType=r.account.planType;
     if(typeof r.userId==='string'&&r.userId)chatgptIdentity=createHash('sha256').update(r.userId).digest('hex');
    }
   }
  }catch{}
  if(account==='unknown'&&revision===this.catalogRevision&&(this.catalog||this.catalogRead))this.invalidateModels();
  if(account==='chatgpt'){this.clear();if(this.phase!=='logout_unconfirmed')this.phase='idle';}
  else if(this.attempt?.completed===false){this.clear();this.phase='failed';}
  else if(this.attempt?.completed===true)this.phase='unconfirmed';
  const a=this.attempt;
  return {account,connected:account==='chatgpt',phase:this.phase,...(modelRevision===undefined?{}:{modelRevision}),...(chatgptIdentity?{chatgptIdentity}:{}),...(planType?{planType}:{}),...(a?.id?{loginId:a.id,expiresAt:a.expiresAt,...(this.phase==='waiting'&&a.authUrl?{authUrl:a.authUrl}:{})}:{} )};
 }
 state(refreshToken=false){return this.serial(()=>this.read(refreshToken));}
 private async usageLimits(account:any,signal:AbortSignal){
  const limits=()=>this.rpc('account/rateLimits/read',{excludeResetCreditDetails:true},signal);
  try{return await limits();}catch(error){
   if(!(error instanceof Error)||error.message!=='native_usage_unauthorized'||!this.identifiedModelScope(account))throw error;
  }
  await this.serial(async()=>{
   signal.throwIfAborted();
   if(this.closed||this.pending||this.phase==='logout_unconfirmed')throw Error('native_account_unconfirmed');
   const refreshed=await this.rpc('account/read',{refreshToken:true},signal);
   signal.throwIfAborted();
   const scope=this.modelAccountScope(refreshed);
   if(scope!==this.modelAccountScope(account)){
    this.observeModelScope(scope);
    throw Error('native_account_changed');
   }
  });
  signal.throwIfAborted();
  return limits();
 }
 usage(){
  if(this.usageRead)return this.usageRead;
  const unavailable=()=>Error('native_account_usage_unavailable');
  const controller=this.usageAbort=new AbortController();
  // Finish before the desktop bridge's 15-second receipt deadline.
  const signal=AbortSignal.any([controller.signal,AbortSignal.timeout(12000)]);
  // Startup and the account queue can outlive the caller. Only abandon this wait.
  const cancelled=new Promise<never>((_,reject)=>signal.addEventListener('abort',()=>reject(unavailable()),{once:true}));
  const read=async()=>{
   if(this.closed)throw unavailable();
   const account=await this.rpc('account/read',{refreshToken:false},signal);
   if(signal.aborted||account?.account?.type!=='chatgpt')throw unavailable();
   this.observeModelScope(this.modelAccountScope(account));
   signal.throwIfAborted();
   const response=await this.usageLimits(account,signal);
   const workspace=account.workspaceRouting?.chatgptAccountId;
   if(signal.aborted||workspace&&response?.accountId&&workspace!==response.accountId)throw unavailable();
   const legacy=response?.rateLimits;
   const codex=response?.rateLimitsByLimitId?.codex??(legacy?.limitId==null||legacy.limitId==='codex'?legacy:undefined);
   if(!codex){
    if(!legacy||typeof legacy!=='object'||Array.isArray(legacy))throw unavailable();
    return {windows:[],credits:null};
   }
   if(typeof codex!=='object'||Array.isArray(codex))throw unavailable();
   const windows=[codex.primary,codex.secondary].flatMap((window):NativeUsageWindow[]=>{
    if(!Number.isInteger(window?.usedPercent))return [];
    return [{
     remainingPercent:Math.max(0,Math.min(100,100-window.usedPercent)),
     windowDurationMins:Number.isSafeInteger(window.windowDurationMins)&&window.windowDurationMins>0?window.windowDurationMins:null,
     resetsAt:Number.isSafeInteger(window.resetsAt)&&window.resetsAt>0&&window.resetsAt<=8.64e12?window.resetsAt:null,
    }];
   });
   const credits=codex.credits;
   return {windows,credits:credits&&typeof credits==='object'&&!Array.isArray(credits)?{
    hasCredits:typeof credits.hasCredits==='boolean'?credits.hasCredits:null,
    unlimited:typeof credits.unlimited==='boolean'?credits.unlimited:null,
    balance:typeof credits.balance==='string'&&/^-?\d+(?:\.\d+)?$/.test(credits.balance)?credits.balance:null,
   }:null};
  };
  this.usageRead=Promise.race([read(),cancelled]).catch(()=>{throw unavailable();}).finally(()=>{
   if(this.usageAbort===controller){this.usageAbort=undefined;this.usageRead=undefined;}
  });
  return this.usageRead;
 }
 async models(){
  const catalog=await this.modelCatalog(true);
  if(!catalog.models||catalog.stale)throw Error('native_models_unconfirmed');
  return catalog.models;
 }
 modelCatalog(refresh=false){
  if(this.catalogRead)return this.catalogRead;
  if(!refresh&&this.catalog?.models)return Promise.resolve(this.catalog);
  const read=this.readModelCatalog().finally(()=>{
   if(this.catalogRead===read)this.catalogRead=undefined;
  });
  return this.catalogRead=read;
 }
 private async readModelCatalog():Promise<ModelCatalog>{
  let revision=this.catalogRevision;
  const signal=AbortSignal.timeout(12000);
  const rpc=(method:string,params:any)=>this.rpc(method,params,signal);
  const current=()=>revision===this.catalogRevision&&!this.closed;
  try{
   const account=await rpc('account/read',{refreshToken:false});
   if(!current())throw Error('native_models_unconfirmed');
   const scope=this.modelAccountScope(account);
   this.observeModelScope(scope,true);
   revision=this.catalogRevision;
   if(scope===undefined)throw Error('native_account_not_connected');
   const identified=this.identifiedModelScope(account);
   const permissions=await this.modelSpeedPermissions(account.account.planType,rpc);
   if(!current())throw Error('native_models_unconfirmed');
   const permissionKey=JSON.stringify(permissions);
   if(this.modelPermissions!==undefined&&permissionKey!==this.modelPermissions){
    this.invalidateModels(true,true);
    revision=this.catalogRevision;
    this.options.onModelScopeChanged?.();
   }
   this.modelPermissions=permissionKey;
   let models:NativeModel[]|undefined;
   const directorySignal=AbortSignal.any([signal,AbortSignal.timeout(8000)]);
   try{models=await this.readModelDirectory(permissions,(method,params)=>this.rpc(method,params,directorySignal));}catch{/* A confirmed same-account directory may still be used for execution. */}
   const confirmed=await rpc('account/read',{refreshToken:false});
   if(!current())throw Error('native_models_unconfirmed');
   if(this.modelAccountScope(confirmed)!==scope){
    this.observeModelScope(this.modelAccountScope(confirmed));
    throw Error('native_models_unconfirmed');
   }
   if(models){
    this.lastCatalog=identified?{scope,permissions:permissionKey,models}:undefined;
    return this.catalog={revision,models};
   }
   const previous=this.lastCatalog;
   return this.catalog={revision,stale:true,...(identified&&previous?.scope===scope&&previous.permissions===permissionKey?{models:previous.models}:{})};
  }catch(error){
   if(current())this.catalog=undefined;
   throw error instanceof Error&&error.message==='native_account_not_connected'?error:Error('native_models_unconfirmed');
  }
 }
 private async modelSpeedPermissions(planType:string|undefined,rpc:NativeRpc){
   const response=await rpc('configRequirements/read',{}),requirements=response?.requirements?.featureRequirements??{};
   if(!response||typeof response!=='object'||response.requirements!==null&&typeof response.requirements!=='object'||
      typeof requirements!=='object'||Array.isArray(requirements)||['fast_mode','ultrafast_mode'].some(key=>requirements[key]!==undefined&&typeof requirements[key]!=='boolean')||
      response.supportsIndependentSpeedModes!=null&&typeof response.supportsIndependentSpeedModes!=='boolean')throw Error('invalid_requirements');
   const fast=requirements.fast_mode!==false,ultra=(response.supportsIndependentSpeedModes===true||fast)&&requirements.ultrafast_mode!==false&&
    (planType==='promax'||['enterprise_cbp_usage_based','enterprise_cbp_automation'].includes(planType??'')&&requirements.ultrafast_mode===true);
   return {fast,ultra};
 }
 private async readModelDirectory({fast,ultra}:{fast:boolean;ultra:boolean},rpc:NativeRpc){
   const models:NativeModel[]=[],cursors=new Set<string>(),ids=new Set<string>();let cursor:string|undefined;
   do{
    const page=await rpc('model/list',{includeHidden:false,...(cursor?{cursor}:{})});
    if(!Array.isArray(page?.data))throw Error('invalid_models');
    for(const model of page.data){
     if(model?.hidden===true)continue;
     if(!model||model.hidden!==false||typeof model.model!=='string'||! /^[\x21-\x7e]{1,200}$/.test(model.model)||!validReasoningEffort(model.defaultReasoningEffort)||!Array.isArray(model.supportedReasoningEfforts)||
        !model.supportedReasoningEfforts.every((option:any)=>validReasoningEffort(option?.reasoningEffort))||model.serviceTiers!==undefined&&(!Array.isArray(model.serviceTiers)||!model.serviceTiers.every((tier:any)=>validReasoningEffort(tier?.id)&&typeof tier.name==='string')))throw Error('invalid_model');
     if(ids.has(model.model))continue;ids.add(model.model);
     // Persistent needs dedicated lifecycle support before it can be selected in Homer.
     const supportedReasoningEfforts=model.supportedReasoningEfforts
      .filter((option:any)=>option.reasoningEffort!=='persistent')
      .map((option:any)=>({reasoningEffort:option.reasoningEffort}));
     const defaultReasoningEffort=model.defaultReasoningEffort==='persistent'
      ?supportedReasoningEfforts[0]?.reasoningEffort:model.defaultReasoningEffort;
     if(!defaultReasoningEffort||model.supportedReasoningEfforts.length&&!supportedReasoningEfforts.length)continue;
     models.push({model:model.model,...(model.isDefault===true?{isDefault:true}:{}),displayName:typeof model.displayName==='string'&&model.displayName?model.displayName:model.model,defaultReasoningEffort,
      supportedReasoningEfforts,
      serviceTiers:(model.serviceTiers??[]).filter((tier:any)=>fast&&['priority','fast'].includes(tier.id)||ultra&&tier.id==='ultrafast').map((tier:any)=>({id:tier.id,name:tier.name}))});
    }
    if(page.nextCursor!=null&&(typeof page.nextCursor!=='string'||!page.nextCursor||cursors.has(page.nextCursor)))throw Error('invalid_model_cursor');
    cursor=page.nextCursor??undefined;if(cursor)cursors.add(cursor);
   }while(cursor);
   return models;
 }
 start(){return this.serial(async()=>{
  if(this.closed)throw Error('native_account_closed');const status=await this.read();
  if(status.connected)return status;if(status.account==='other')throw Error('native_account_other_auth_present');if(status.account==='unknown')throw Error('native_account_status_unconfirmed');
  if(this.attempt)return status;
  const a:Attempt={expiresAt:Date.now()+(this.options.timeoutMs??600000)};this.attempt=a;this.phase='waiting';
  try{const r=await this.rpc('account/login/start',{type:'chatgpt'});if(typeof r?.loginId==='string'&&r.loginId.length>0&&r.loginId.length<=200){a.id=r.loginId;this.lastId=a.id;}let u:URL;try{u=new URL(r.authUrl);}catch{throw Error('native_account_login_response_invalid');}
   if(r.type!=='chatgpt'||typeof r.loginId!=='string'||!r.loginId||r.loginId.length>200||u.username||u.password||!(u.protocol==='https:'||u.protocol==='http:'&&['127.0.0.1','localhost','[::1]'].includes(u.hostname)))throw Error('native_account_login_response_invalid');
   a.authUrl=u.href;const early=a.early;if(early&&early.loginId===a.id)a.completed=early.success===true;delete a.early;
   this.timer=setTimeout(()=>{void this.serial(async()=>{if(this.attempt===a)await this.cancelCurrent('timed_out');});},Math.max(1,a.expiresAt-Date.now()));this.timer.unref();
   return await this.read();
  }catch{this.phase='failed';if(a.id)await this.cancelCurrent('cancelled');throw Error('native_account_login_start_unconfirmed');}
 });}
 private async cancelCurrent(phase:'cancelled'|'timed_out'){
  const a=this.attempt;if(!a?.id){this.clear();this.phase=phase;return this.read();}
  if(this.timer)clearTimeout(this.timer);this.timer=undefined;delete a.authUrl;
  try{const r=await this.rpc('account/login/cancel',{loginId:a.id});if(!['canceled','notFound'].includes(r?.status))throw Error('unconfirmed');this.clear();this.phase=phase;}
  catch{this.phase='cancel_unconfirmed';}
  return this.read();
 }
 cancel(loginId:unknown){return this.serial(async()=>{if(typeof loginId!=='string'||loginId!==(this.attempt?.id??this.lastId))throw Error('native_account_login_conflict');return this.attempt?this.cancelCurrent('cancelled'):this.read();});}
 logout(){
  this.invalidateUsage();
  return this.serial(async()=>{
   if(this.attempt){await this.cancelCurrent('cancelled');if(this.attempt)return this.read();}
   try{await this.rpc('account/logout',{});}catch{this.phase='logout_unconfirmed';return this.read();}
   this.invalidateModels(true);const s=await this.read();this.phase=s.account==='none'?'idle':'logout_unconfirmed';return {...s,phase:this.phase};
  });
 }
 async close(){await this.serial(async()=>{if(this.attempt)await this.cancelCurrent('cancelled');this.closed=true;this.invalidateUsage();this.clear();});}
}
