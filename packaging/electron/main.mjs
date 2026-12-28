import {decodePreviewText} from '../homer/dist/preview-text.js';
import {customEditor,customVersion,unlockModels,expiredBatch} from '../homer/dist/custom-models.js';
import {net,safeStorage,app,BrowserWindow,Menu,Tray,nativeImage,dialog,shell,ipcMain,systemPreferences,globalShortcut,screen,desktopCapturer,powerSaveBlocker,powerMonitor,Notification,nativeTheme,contentTracing} from 'electron';
import {readFileSync,existsSync,mkdirSync,createReadStream} from 'node:fs';
import {lstat,writeFile} from 'node:fs/promises';
import {dirname,isAbsolute,join,resolve,win32} from 'node:path';
import {userInfo} from 'node:os';
import {execFileSync,execFile,spawn} from 'node:child_process';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {randomUUID,createHash} from 'node:crypto';
import {types} from 'node:util';
import{registerOfficePreview,officePreviewAddress,pdfPreviewAddress}from'./office-preview.mjs';
import{registerPreviewScheme,createBrowserPreview}from'./preview-pages.mjs';
import {createDesktopPerformanceTrace} from './performance-trace.mjs';
import {packageUpdater,packageOffer,validVersion,newer,downloadPackage,discardPackage,updateCache} from './desktop-update.mjs';
registerPreviewScheme();
// This entry is copied to Resources/app.asar/main.mjs by Forge.
import {desktopMemberNotice,readDesktopMemberConfig,readDesktopCustomModels,saveDesktopCustomModels,prepareDesktopProfile,recoverDesktopOwner,assertDesktopControlPaths,readDesktopModelSource,saveDesktopModelSource,readDesktopChatGPTConfig,readDesktopCaptureShortcut,saveDesktopCaptureShortcut,recordDesktopPowerBuild,readDesktopPowerConfig,saveDesktopPowerConfig,readDesktopNotificationPreferences,saveDesktopNotificationPreferences,readMainComposerDraft,saveMainComposerDraft,readDesktopAppearance,saveDesktopAppearance,readDesktopWorkDisplay,saveDesktopWorkDisplay,isDesktopOperationMode,readDesktopOperationMode,saveDesktopOperationMode} from '../homer/scripts/desktop-profile.mjs';
import {DesktopPowerCoordinator,POWER_DEFAULTS,validatePowerPreferences} from '../homer/dist/desktop-power.js';
import {createMacWakeAdapter} from '../homer/scripts/macos-power.mjs';
import {createWindowsWakeAdapter} from '../homer/scripts/windows-power.mjs';
import {applyChatGPTModelChanges,chatgptModelApplication,chatgptModelError,customModelUrl,modelRowEdit,resolveChatGPTModels} from '../homer/dist/model-config.js';
import {processIdentity,leaseOwnerGone} from '../homer/dist/processes.js';
import {webMediaRoute} from '../homer/dist/web-contract.js';
import {previewFileCanOpen} from '../homer/dist/browser-preview.js';
import {readLocalFile,readLocalFileResource,resolvePreviewFileLink} from '../homer/dist/preview-local-html.js';
import {WEB_UPLOAD_BYTES} from '../homer/dist/web-upload.js';
import {MEDIA_POLICY,detectMedia,imageDimensions} from '../homer/dist/media-policy.js';
import {parseWindowAX,previewImageAnnotations} from '../homer/dist/preview-reference.js';

import {WELCOME_NOTICE,validateHomerOrigins,readHomerConnection,authorizeHomerConnection,disconnectHomerConnection,queryHomerWallet,queryHomerMemberSelection} from '../homer/dist/homer-account.js';

const linux=process.platform==='linux',mac=process.platform==='darwin',windows=process.platform==='win32';
const resources=process.resourcesPath,bundle=resolve(resources,mac?'../..':'..');
const modelStorage=linux?{
 isEncryptionAvailable:()=>safeStorage.isEncryptionAvailable()&&safeStorage.getSelectedStorageBackend()==='gnome_libsecret',
 encryptString:value=>safeStorage.encryptString(value),decryptString:value=>safeStorage.decryptString(value),
}:safeStorage;
let window,child,origin,acknowledged=false,startupRefused=false,closed=false,exitCode,exitSignal,quitPending=false,quitAuthorized=false,quitSent=false,allowQuit=false,stopTimer,permissionNavigation=0,browserPreview;
let performanceTrace, tracePrompt=false, traceExiting=false;
let nodeSample, nodeSampleId=0;
app.on('will-quit',()=>{
 traceExiting=true;
 void performanceTrace?.stop();
 browserPreview?.close();
});
let deepseek=false;
let desktopAccessToken;
let power,powerBuild,powerWakeAdapter,powerProfile,powerConfiguration,powerPreferenceError,powerAuthorizationOffering=false,powerExitReady=false,powerExitChecking=false,powerUpdateReady=false,powerUpdatePending;
const powerRequests=new Map();
function powerChanged(){
 if(!window||window.isDestroyed()||!origin)return;
 const frame=window.webContents.mainFrame,event={sender:window.webContents,senderFrame:frame};
 if(permissionCaller(event,frame))frame.send('homer:power:changed');
 offerPowerAuthorization();
}
function offerPowerAuthorization(){
 if(!power||!origin||powerPreferenceError||powerAuthorizationOffering||quitPending||closed)return;
 const frame=window?.webContents.mainFrame;
 if(!permissionCaller({sender:window?.webContents,senderFrame:frame},frame))return;
 const {runtimeAvailable,wake,preferences}=power.state();
 if(!runtimeAvailable||wake.authorization==='unavailable'&&!wake.issue)return;
 let upgrade=false;
 if(powerBuild!==undefined){
  try{upgrade=recordDesktopPowerBuild(powerProfile,powerBuild);}catch{/* A missed reminder must not disable power settings. */}
  powerBuild=undefined;
 }
 // Update cleanup explicitly resets authorizationAsked only for a previously authorized helper.
 const reenable=wake.issue==='registration'&&powerConfiguration.authorizationAsked===false;
 const review=upgrade&&(preferences.wakeScheduled||preferences.pollMessages)&&(reenable||wake.issue==='connection'||wake.issue==='approval');
 if(!review&&(powerConfiguration.authorizationAsked||wake.status!=='authorization-required'||wake.authorization!=='required'))return;
 if(!powerConfiguration.authorizationAsked){
  powerConfiguration={...powerConfiguration,authorizationAsked:true};
  try{saveDesktopPowerConfig(powerProfile,powerConfiguration);}catch{powerPreferenceError=true;return;}
 }
 const reason=wake.issue==='connection'?'唤醒助手已获批准，但荷马暂时无法连接。'
  :wake.issue==='registration'?'需要重新启用唤醒助手。':'macOS 仍要求批准唤醒助手在后台运行。';
 const prompt=review
  ?{message:'系统唤醒需要你确认',detail:'荷马升级后检查发现，'+reason+'Mac 休眠时，荷马暂时无法主动唤醒它来投递定时消息或检查渠道消息。',buttons:['稍后处理','查看电源与唤醒']}
  :{message:'允许 Homer 请求系统唤醒？',detail:'定时消息或渠道检查需要系统授权。允许后，Homer 可按设置请求唤醒电脑；不会自动解锁。也可以稍后在「电源与唤醒」中授权或关闭自动唤醒。',buttons:['稍后','授权系统唤醒']};
 powerAuthorizationOffering=true;
 const currentWindow=window,navigation=permissionNavigation;
 void dialog.showMessageBox(currentWindow,{type:'question',title:'荷马',...prompt,defaultId:0,cancelId:0}).then(async({response})=>{
  if(response!==1||window!==currentWindow||currentWindow.isDestroyed()||navigation!==permissionNavigation||quitPending||closed)return;
  if(review)openSettings('power');
  else await power.authorize();
 }).catch(()=>{}).finally(()=>{powerAuthorizationOffering=false;});
}
function powerState(){
 const state=power.state();
 return powerPreferenceError?{...state,wake:{...state.wake,status:'error',error:'power_preferences_unconfirmed'}}:state;
}
function recheckRuntimePower(afterSleep){
 if(!child||closed||quitSent)return Promise.resolve();
 return new Promise((resolve,reject)=>{
  const id=++nativeSequence,timer=setTimeout(()=>{powerRequests.delete(id);reject(Error('power_recheck_unconfirmed'));},18000);
  powerRequests.set(id,{resolve,reject,timer});
  child.stdin.write(JSON.stringify({kind:'power_resume',id,afterSleep})+'\n',error=>{if(error){clearTimeout(timer);powerRequests.delete(id);reject(Error('power_recheck_unconfirmed'));}});
 });
}
function registerDesktopPower(profile,build){
 powerProfile=profile;
 if(process.platform==='darwin')powerBuild=build;
 const recoveryId=createHash('sha256').update('homer-power-recovery:'+profile).digest('hex');
 try{
  powerConfiguration=readDesktopPowerConfig(profile);
  if(powerConfiguration===undefined){powerConfiguration={instanceId:randomUUID().replaceAll('-','')+randomUUID().replaceAll('-',''),preferences:{...POWER_DEFAULTS}};saveDesktopPowerConfig(profile,powerConfiguration,powerBuild);}
  if(!powerConfiguration||typeof powerConfiguration.instanceId!=='string'||!/^[a-f0-9]{64}$/.test(powerConfiguration.instanceId)||Object.keys(powerConfiguration).some(key=>!['instanceId','preferences','authorizationAsked'].includes(key))||powerConfiguration.authorizationAsked!==undefined&&typeof powerConfiguration.authorizationAsked!=='boolean')throw Error('power_preferences_invalid');
  if(process.platform==='darwin'&&powerConfiguration.instanceId===recoveryId)throw Error('power_preferences_unconfirmed');
  powerConfiguration={...powerConfiguration,preferences:validatePowerPreferences(powerConfiguration.preferences)};
 }catch{
  powerPreferenceError=true;
  powerConfiguration={instanceId:recoveryId,preferences:{...POWER_DEFAULTS,pollMessages:false,wakeScheduled:false}};
 }
 const options={bundle,resources,profile,instanceId:powerConfiguration.instanceId,onWake:()=>{void power?.resume(process.platform==='darwin');}};
 try{powerWakeAdapter=process.platform==='darwin'?createMacWakeAdapter({...options,isUpdating:()=>updateStopping||updateStopUnconfirmed==='update'}):createWindowsWakeAdapter(options);}
 catch{
  const unavailable=async()=>({supported:false,authorization:'unavailable'}),reject=async()=>{throw Error('wake_adapter_unavailable');};
  powerWakeAdapter={status:unavailable,authorize:unavailable,list:reject,schedule:reject,cancel:reject,close:async()=>{},prepareUpdate:reject};
 }
 power=new DesktopPowerCoordinator({blocker:powerSaveBlocker,wake:powerWakeAdapter,preferences:powerConfiguration.preferences,eventId:()=>randomUUID().replaceAll('-',''),check:recheckRuntimePower,onChanged:powerChanged,reconcileOnClose:process.platform!=='darwin'});
 powerMonitor.on('resume',()=>{void power.resume();});
 for(const event of ['on-ac','on-battery','unlock-screen'])powerMonitor.on(event,()=>{void power.refresh();});
 for(const action of ['state','update','authorize',...(process.platform==='darwin'?['open-settings']:[])])ipcMain.handle('homer:power:'+action,async(event,...args)=>{
  const frame=event.senderFrame,navigation=permissionNavigation;
  if(!permissionCaller(event,frame)||args.length!==(action==='update'?1:0)||quitSent||closed&&action!=='state')throw Error('desktop_power_forbidden');
  if(action!=='state'&&process.platform==='darwin'&&powerConfiguration.instanceId===recoveryId)throw Error('power_preferences_unconfirmed');
  if(action==='update'){
   const patch=args[0];
   if(!patch||typeof patch!=='object'||Array.isArray(patch)||!Object.keys(patch).length)throw Error('power_preferences_invalid');
   const preferences=validatePowerPreferences({...powerConfiguration.preferences,...patch});
   const updated={...powerConfiguration,preferences};
   try{saveDesktopPowerConfig(profile,updated);}catch{throw Error('power_preferences_unconfirmed');}
   powerConfiguration=updated;powerPreferenceError=undefined;await power.setPreferences(preferences);
  }else if(action==='authorize')await power.authorize();
  else{
   if(action==='open-settings')await powerWakeAdapter.openSettings();
   await power.refresh();
  }
  if(navigation!==permissionNavigation||!permissionCaller(event,frame))throw Error('desktop_power_forbidden');
  return powerState();
 });
}
function closeDesktopPower(){return power?.close()??Promise.resolve(true);}
async function preparePowerUpdate(){
 if(process.platform!=='darwin'||powerUpdateReady)return;
 if(powerPreferenceError)throw Error('power_preferences_unconfirmed');
 const wasAuthorized=power?.state().wake.authorization==='authorized';await powerWakeAdapter?.prepareUpdate();
 if(wasAuthorized){const updated={...powerConfiguration,authorizationAsked:false};saveDesktopPowerConfig(powerProfile,updated);powerConfiguration=updated;}
 powerUpdateReady=true;
}
let desktopProfile,modelSource='codex',switchSource,nativeStatus,nativeError,nativeSequence=0,nativeAccountRevision=0,nativeRead;
const nativeRequests=new Map();
function nativeAccount(action,input,beforeSourceStop=false){
 const cancelProbe=action==='apply-member-model'&&input?.custom?.probe?.cancel===true;
 if(!child||closed||quitPending&&!cancelProbe&&!((action==='state'||action==='member-models'||action==='compact-main')&&beforeSourceStop))return Promise.reject(Error('native_account_unconfirmed'));
 return new Promise((resolve,reject)=>{
  const id=++nativeSequence,timer=setTimeout(()=>{nativeRequests.delete(id);reject(Error('native_account_unconfirmed'));},action==='compact-main'||input?.custom?.probe?120000:20000);
  nativeRequests.set(id,{resolve,reject,timer,action});
  child.stdin.write(JSON.stringify({kind:'native_account',id,action,...(input===undefined?{}:{input})})+'\n',error=>{if(error){clearTimeout(timer);nativeRequests.delete(id);reject(Error('native_account_unconfirmed'));}});
 });
}
async function readNativeAccount(action='state'){
 const revision=nativeAccountRevision;
 try{const next=await nativeAccount(action);if(revision===nativeAccountRevision){nativeStatus=next;nativeError=undefined;}}
 catch{if(revision===nativeAccountRevision){nativeStatus=undefined;nativeError='Codex 登录状态未能确认，请重试。';}}
 return accountState();
}
function getNativeAccountState(){
 if(!nativeRead){
  const read=readNativeAccount().finally(()=>{if(nativeRead===read)nativeRead=undefined;});
  nativeRead=read;
 }
 return nativeRead;
}
let dailyTokenFile,accountOrigins,accountSynthetic=false,connection,activeConnection,connectionError,pendingConnection,wallet,walletError,walletUpdatedAt;
let configAbort,memberNotice;
function setMemberConnection(value,notice){
 if(value.subject!==connection?.subject||!memberNotice){
  memberNotice=desktopMemberNotice(desktopProfile,accountOrigins.websiteOrigin,value.subject,WELCOME_NOTICE);
 }
 connection=value;
 memberNotice?.receive(notice);
}
let accountRevision=0,walletRevision=0,walletDirty=true,walletRead,quitAction,pendingLoginUrl;
const accountBoundary=()=>({gatewayOrigin:accountOrigins?.gatewayOrigin??'',allowSyntheticLoopback:accountSynthetic});
const connectionKind=value=>value?.subject&&value.token?'website':'disconnected';
const connectionReady=value=>!!value?.subject&&!!value.token&&!!value.selection;
const memberIdentityActive=()=>modelSource==='website'&&connectionReady(activeConnection)&&connectionReady(connection)&&
 connection.subject===activeConnection.subject&&connection.token===activeConnection.token&&JSON.stringify(connection.selection)===JSON.stringify(activeConnection.selection)&&
 !pendingConnection&&connectionError!=='TOKEN_UNAVAILABLE'&&walletError!=='TOKEN_UNAVAILABLE'&&(!wallet?.expiresAt||wallet.expiresAt>Date.now()/1000);
const memberSettingsActive=()=>!quitPending&&memberIdentityActive();
const accountCode=error=>['INVALID_REQUEST','UNAUTHORIZED','FORBIDDEN','ACCOUNT_UNAVAILABLE','CONFLICT','RATE_LIMITED','UNAVAILABLE','ACCOUNT_MISMATCH','CONNECTION_FILE_INVALID','CONNECTION_WRITE_FAILED','CONNECTION_CANCELLED','MODEL_CONFIG_UNAVAILABLE','TOKEN_UNAVAILABLE','USAGE_UNAVAILABLE','NOT_CONNECTED'].includes(error?.message)?error.message:'UNAVAILABLE';
const visibleMemberNotice=()=>memberNotice?.pending&&memberSettingsActive()?WELCOME_NOTICE:undefined;
let customInvalid=false,activeCustomVersion='';
const accountState=()=>({...(customInvalid&&memberIdentityActive()?{customInvalid:true}:{}),memberNotice:visibleMemberNotice(),supported:!!dailyTokenFile,configured:!!accountOrigins,source:modelSource,memberRevision:accountRevision,websiteReady:connectionReady(connection),native:nativeStatus?{account:nativeStatus.account,connected:nativeStatus.connected,phase:nativeStatus.phase,pending:!!nativeStatus.loginId,canReopen:!!nativeStatus.authUrl}:undefined,nativeError,connection:connectionKind(connection),active:connectionKind(modelSource==='website'?activeConnection:null),pending:!!pendingConnection,canReopen:!!pendingConnection&&!!pendingLoginUrl,needsRestart:connectionReady(connection)&&JSON.stringify(connection)!==JSON.stringify(activeConnection),error:connectionError,...(wallet?{wallet,updatedAt:walletUpdatedAt}:{}),walletError,stale:walletDirty||!!wallet?.expiresAt&&wallet.expiresAt<=Date.now()/1000});
function registerMainDraft(profile){
 for(const operation of ['read','write'])ipcMain.handle('homer:main-draft:'+operation,(event,thread,changes)=>{
  if(!permissionCaller(event,event.senderFrame)||typeof thread!=='string'||! /^[\w:-]{1,256}$/.test(thread)
    ||(operation==='write'&&(!Array.isArray(changes)||changes.length>1000||changes.some(entry=>
      !Array.isArray(entry)||entry.length!==2||typeof entry[0]!=='string'||! /^(main|pending|(task|answer):[\w:.-]{1,256})$/.test(entry[0])
        ||entry[1]!==null&&(!entry[1]||typeof entry[1]!=='object'))
      ||Buffer.byteLength(JSON.stringify(changes))>8*1024*1024)))throw Error('desktop_draft_forbidden');
  if(closed||quitPending&&!switchSource?.compacting)throw Error('desktop_draft_unavailable');
  try{
   const saved=readMainComposerDraft(profile);
   if(saved?.version!==undefined&&saved.version!==1)throw Error();
   const threads=saved?.version===1?new Map(Object.entries(saved.threads)):new Map();
   const legacy=saved?.version===1?saved.legacy:typeof saved?.text==='string'&&saved.text?{thread:saved.thread,text:saved.text}:undefined;
   const records=new Map(Object.entries(threads.get(thread)??(legacy?.thread===thread?{main:{text:legacy.text}}:{})));
   if(operation==='read')return Object.fromEntries(records);
   for(const [key,value] of changes){
    if(value===null)records.delete(key);
    else records.set(key,value);
   }
   if(records.size)threads.set(thread,Object.fromEntries(records));
   else threads.delete(thread);
   const remaining=legacy?.thread!==thread?legacy:undefined;
   saveMainComposerDraft(profile,threads.size||remaining
     ?{version:1,threads:Object.fromEntries(threads),...(remaining?{legacy:remaining}:{})}:undefined);
   return true;
  }catch{throw Error('desktop_draft_unavailable');}
 });
}
function accountChanged(reason){
 if(!window||window.isDestroyed()||!origin)return;
 const frame=window.webContents.mainFrame,event={sender:window.webContents,senderFrame:frame};
 if(permissionCaller(event,frame)){
  if(reason)frame.send('homer:account:changed',reason);
  else frame.send('homer:account:changed');
 }
}
const readCustom=subject=>readDesktopCustomModels(desktopProfile,subject);
const editor=customEditor(modelStorage,readCustom,async(rows,signal)=>{
 const subject=activeConnection.subject;
 const send=probe=>nativeAccount('apply-member-model',{subject,custom:{probe}});
 // Both probes share the editor's signal. Cancel the host once for the whole batch.
 signal.onabort??=()=>void send({cancel:true}).catch(()=>{});
 const result=await send({rows});
 if(result?.failure===null)return;
 if(typeof result?.failure==='string')return result;
 throw Error('chatgpt_model_apply_unconfirmed');
},(subject,rows)=>saveDesktopCustomModels(desktopProfile,subject,rows,prior=>customVersion(prior)===customVersion(rows)));
let customSaving=false,customCancelled=false;
async function customModel(input,validCaller){
 const revision=accountRevision;
 if(input?.revision!==revision||!validCaller()||!memberSettingsActive())throw Error('chatgpt_model_source_changed');
 if(input.action==='cancel'){
  customCancelled=true;editor.cancel();return {cancelled:true};
 }
 if(input.action==='progress')return {progress:editor.progress};
 if(customSaving||updateStopUnconfirmed)throw Error('custom_model_pending');
 if(!['save','reset'].includes(input.action))throw Error('chatgpt_model_config_invalid');
 customSaving=true;customCancelled=false;
 try{
  const original=activeConnection,subject=original.subject,member=readDesktopMemberConfig(desktopProfile,subject),expected=input.expected;
  const matches=()=>validCaller()&&memberIdentityActive()&&original===activeConnection&&
   JSON.stringify(member)===JSON.stringify(readDesktopMemberConfig(desktopProfile,subject))&&
   customVersion(readCustom(subject),customInvalid)===expected;
  const current=()=>!customCancelled&&!quitPending&&revision===accountRevision&&matches();
  const checkHost=()=>nativeAccount('member-models',{subject},true);
  const settings=await checkHost();
  if(!current()||customVersion(settings.custom)!==expected)throw Error('chatgpt_model_source_changed');
  const custom=await editor.prepare(subject,input,current,member);
  if(custom.error)return custom;
  if(!current())throw Error('chatgpt_model_source_changed');
  const confirmTarget=async()=>JSON.stringify(await checkHost())===JSON.stringify(settings)&&revision===accountRevision&&matches();
  if(custom.unchanged&&!settings.custom?.unavailable&&!settings.custom?.invalid){
   if(!await confirmTarget()||!current())throw Error('chatgpt_model_source_changed');
   return {settings:{...settings,revision},summary:custom.summary||'检测通过，配置未变化。'};
  }
  const mainChanged=!!input.key||settings.custom?.url!==custom.rows.url||
   settings.custom?.choices?.main?.model!==custom.rows.choices?.main?.model;
  switchSource={custom:{subject,rows:custom.rows,expected:custom.expected,mainChanged},confirmTarget,
   validCaller:()=>{
    try{
     const disk=readHomerConnection(dailyTokenFile,accountBoundary());
     return matches()&&disk?.subject===subject&&disk.token===original.token&&readDesktopModelSource(desktopProfile,modelSource)==='website';
    }catch{return false;}
   }};
  quitAction='restart';requestQuit();
  return {restarting:true};
 }catch(error){throw Error(chatgptModelError(error?.message));}
 finally{customSaving=false;}
}
function commitCustom({subject,rows,expected}){
 const usable=value=>!Object.keys(value).length||!!unlockModels(modelStorage,subject,value).key;
 if(!usable(rows))return '密钥无法解密。未保存，将按原配置重新打开。';
 try{saveDesktopCustomModels(desktopProfile,subject,rows,prior=>customVersion(prior,customInvalid)===expected);}
 catch{/* An atomic replace may have succeeded. Read the profile before reporting. */}
 try{
  const stored=readCustom(subject);
  if(Object.keys(rows).length?customVersion(stored)===customVersion(rows):!Object.keys(stored).length)
   return usable(stored)?'':'配置已保存，但密钥无法解密。请重新打开后修复或清空。';
  if(customVersion(stored,customInvalid)===expected)return '未保存，将按原配置重新打开。';
 }catch{}
 return '无法确认保存结果或配置已被更改。请重新打开后核对。';
}
function cancelConnection(){
 editor.cancel();
 pendingConnection?.abort();pendingConnection=undefined;pendingLoginUrl=undefined;configAbort?.abort();accountRevision++;
}
async function loadWebsiteConnection(){
 const credentials=readHomerConnection(dailyTokenFile,accountBoundary());
 connection=credentials;
 if(!credentials?.subject||!credentials.token||!accountOrigins)return;
 const operation=new AbortController();configAbort=operation;
 try{
  const selection=await queryHomerMemberSelection({...accountOrigins,allowSyntheticLoopback:accountSynthetic},operation.signal);
  if(!operation.signal.aborted&&!quitPending)setMemberConnection({...credentials,selection});
 }finally{if(configAbort===operation)configAbort=undefined;}
}
function registerDesktopAccount(){
 const actions={
  state:getNativeAccountState,
  nativeConnect:async()=>{await readNativeAccount('connect');if(nativeStatus?.authUrl){try{await shell.openExternal(nativeStatus.authUrl);}catch{nativeError='登录页面未能打开，请重试。';}}return accountState();},
  nativeCancel:()=>readNativeAccount('cancel'),
  nativeReopen:async()=>{if(nativeStatus?.authUrl){try{await shell.openExternal(nativeStatus.authUrl);}catch{nativeError='登录页面未能打开，请重试。';}}return accountState();},
  nativeUsage:()=>nativeAccount('usage'),
  nativeModels:async()=>{
   const revision=nativeAccountRevision;
   try{
    const settings=await nativeAccount('models');
    if(revision===nativeAccountRevision)return settings;
   }catch{/* Keep the saved preference visible when the host is unavailable. */}
   return {...resolveChatGPTModels(readDesktopChatGPTConfig(desktopProfile),undefined),error:'native_models_unconfirmed'};
  },
  applyCodex:async(roles,validCaller=()=>true)=>{
   const application=chatgptModelApplication(roles);
   if(roles!==undefined&&!application)throw Error('chatgpt_model_config_invalid');
   if(application&&modelSource==='codex'){
    if(!validCaller()||quitPending)throw Error('chatgpt_model_source_changed');
    await nativeAccount('apply-models',application);accountChanged();return accountState();
   }
   const revision=nativeAccountRevision,source=modelSource;
   const validSource=()=>validCaller()&&revision===nativeAccountRevision&&source===modelSource;
   await readNativeAccount();
   if(!validSource())throw Error('chatgpt_model_source_changed');
   if(!nativeStatus?.connected||quitPending)return accountState();
   const settings=await nativeAccount('models');
   if(!validSource()||quitPending||application&&settings.revision!==application.revision)throw Error('chatgpt_model_source_changed');
   if(settings.error||!settings.models?.length||!Number.isSafeInteger(settings.revision))throw Error('native_models_unconfirmed');
   if(source==='codex'){
    switchSource={source:'codex',validCaller:validSource};
   }else{
    if(nativeStatus?.modelRevision!==settings.revision)throw Error('native_account_not_connected');
    const previous=readDesktopChatGPTConfig(desktopProfile);
    const chatgpt=applyChatGPTModelChanges(previous,application?.changes??{},settings.models,true);
    switchSource={source:'codex',chatgpt,validCaller:validSource,confirmTarget:async()=>{
     const status=await nativeAccount('state',undefined,true);
     return status?.connected&&status.modelRevision===settings.revision&&validSource();
    }};
   }
   quitAction='restart';requestQuit();
   return accountState();
  },
  dismissNotice:input=>{
   if(input?.revision!==accountRevision||input.notice!==WELCOME_NOTICE||Object.keys(input).length!==2||!visibleMemberNotice())throw Error('desktop_notice_unavailable');
   memberNotice.dismiss();accountChanged();
  },
  customModel,
  memberModels:async()=>{
   if(!memberSettingsActive())throw Error('chatgpt_model_source_changed');
   const revision=accountRevision,subject=activeConnection.subject;
   const settings=await nativeAccount('member-models',{subject});
   if(revision!==accountRevision||!memberSettingsActive())throw Error('chatgpt_model_source_changed');
   const stored=readCustom(subject);
   return {...settings,revision,customStale:editor.stale(subject,stored),customExpired:expiredBatch(stored)};
  },
  applyMemberModel:async(input,validCaller=()=>true)=>{
   if(!memberSettingsActive()||input?.revision!==accountRevision||!validCaller())throw Error('chatgpt_model_source_changed');
   const revision=accountRevision,edit=modelRowEdit(input.edit);
   if(!edit||Object.keys(input).length!==2)throw Error('chatgpt_model_config_invalid');
   const settings=await nativeAccount('apply-member-model',{subject:activeConnection.subject,edit});
   if(revision!==accountRevision||!memberSettingsActive())throw Error('chatgpt_model_source_changed');
   return {...settings,revision};
  },
  applyWebsite:(_roles,validCaller=()=>true)=>{
   if(!connectionReady(connection)||quitPending)return accountState();
   const rows=readCustom(connection.subject),snapshot=customVersion(rows,true);
   let destination='荷马会员服务';
   if(snapshot){
    try{destination='自定义服务 '+customModelUrl(rows.url);}
    catch{destination='自定义服务（配置待修复）';}
   }
   switchSource={source:'website',destination,snapshot,validCaller};
   quitAction='restart';requestQuit();
   return accountState();
  },
  connect:()=>{
   if(quitPending)return accountState();
   cancelConnection();connectionError=undefined;
   if(!accountOrigins){connectionError='CONFIGURATION_REQUIRED';return accountState();}
   const operation=new AbortController();pendingConnection=operation;accountChanged();
   void authorizeHomerConnection({...accountOrigins,allowSyntheticLoopback:accountSynthetic,file:dailyTokenFile,signal:operation.signal,openBrowser:url=>{if(pendingConnection!==operation||operation.signal.aborted)return Promise.resolve();pendingLoginUrl=url;accountChanged();return shell.openExternal(url);},onCallback:()=>{if(pendingConnection===operation){pendingLoginUrl=undefined;accountChanged();}}}).then(value=>{
    if(pendingConnection!==operation||operation.signal.aborted||quitPending)return;
    setMemberConnection(value.connection,value.notice);accountRevision++;
    wallet=undefined;walletUpdatedAt=undefined;walletError=undefined;walletDirty=true;walletRevision++;
   }).catch(error=>{if(pendingConnection===operation&&!operation.signal.aborted&&!quitPending)connectionError=accountCode(error);})
   .finally(()=>{if(pendingConnection===operation){pendingConnection=undefined;pendingLoginUrl=undefined;if(!operation.signal.aborted&&!quitPending){accountChanged();showWindow();}}});
   return accountState();
  },
  cancel:()=>{cancelConnection();accountChanged();return accountState();},
  reopen:async()=>{if(pendingConnection&&!pendingConnection.signal.aborted&&pendingLoginUrl)await shell.openExternal(pendingLoginUrl);return accountState();},
  refresh:async()=>{
   if(walletRead)return walletRead;
   const credentials=modelSource==='codex'?connection:activeConnection;
   if(!accountOrigins||!credentials?.subject||!credentials.token){walletError=accountOrigins?'NOT_CONNECTED':'CONFIGURATION_REQUIRED';return accountState();}
   const revision=accountRevision;
   walletRead=(async()=>{
    try{do{
     const observed=walletRevision,value=await queryHomerWallet(credentials,accountBoundary());
     if(revision!==accountRevision)break;
     if(observed!==walletRevision)continue;
     wallet=value;walletUpdatedAt=new Date().toISOString();walletError=undefined;walletDirty=false;break;
    }while(true);}
    catch(error){
     if(revision===accountRevision){
      // Only a successful balance read or a new login can clear confirmed credential failure.
      if(walletError!=='TOKEN_UNAVAILABLE')walletError=accountCode(error);
      walletDirty=true;
     }
    }
    finally{walletRead=undefined;accountChanged();}
    return accountState();
   })();
   return walletRead;
  },
  openWebsite:async()=>{if(!accountOrigins)return {...accountState(),error:'CONFIGURATION_REQUIRED'};await shell.openExternal(accountOrigins.websiteOrigin+'/homer');return accountState();},
  disconnect:()=>{if(!quitPending){quitAction='disconnect';requestQuit();}return accountState();},
  restart:()=>{if(!quitPending){quitAction='restart';requestQuit();}return accountState();},
 };
 for(const [name,action]of Object.entries(actions))ipcMain.handle('homer:account:'+name,async(event,...args)=>{
  const frame=event.senderFrame,navigation=permissionNavigation;
  if(args.length>(['applyCodex','applyMemberModel','dismissNotice','customModel'].includes(name)?1:0)||!permissionCaller(event,frame))throw Error('desktop_account_forbidden');
  const result=dailyTokenFile?await action(args[0],()=>navigation===permissionNavigation&&permissionCaller(event,frame)):{supported:false};
  if(navigation!==permissionNavigation||!permissionCaller(event,frame))throw Error('desktop_account_forbidden');
  return result;
 });
 return actions;
}
const confirmed=()=>closed&&!exitSignal&&(acknowledged&&exitCode===0||startupRefused&&exitCode===1);
const code=error=>/^[a-z_]{1,70}$/.test(error?.message??'')?error.message:'desktop_start_failed';
const showError=detail=>{
 const options={type:'error',title:'荷马',message:'荷马需要核对',detail,buttons:['保留并核对']};
 if(window&&!window.isDestroyed()){window.show();return dialog.showMessageBox(window,options);}
 return dialog.showMessageBox(options);
};
const owned=url=>{try{const u=new URL(url);return !!origin&&!u.username&&!u.password&&u.origin===origin;}catch{return false;}};
const permissionPage=url=>{
 if(typeof url!=='string'||!owned(url))return false;
 const page=new URL(url);return page.pathname==='/'&&!page.search;
};
function permissionCaller(event,frame){
 try{
  if(!window||window.isDestroyed())return false;
  const contents=window.webContents;
  return event.sender===contents&&!contents.isDestroyed()&&!!frame
   &&event.senderFrame===frame&&contents.mainFrame===frame
   &&!frame.isDestroyed()&&frame.detached===false&&frame.origin===origin
   &&permissionPage(frame.url)&&permissionPage(contents.getURL());
 }catch{return false;}
}
const workLabels={working:'工作中',idle:'当前无执行',unknown:'状态待确认'};
let workDisplay={menuBar:true,notch:true};
let tray,workState='unknown',indicator,indicatorClosing,displayChanged=false,locked=false,suspended=false;
function syncIndicator(){
 if(!mac)return;
 const visible=workDisplay.notch&&workState==='working'&&!closed&&!locked&&!suspended&&!captureAbort&&!capturePanel
  &&screen.getAllDisplays().some(display=>display.internal);
 if(!visible){
  if(indicator&&!indicatorClosing){
   indicatorClosing=new Promise(resolve=>indicator.once('close',resolve));
   indicator.stdin.end();
  }
  return;
 }
 if(indicator)return;
 try{
  indicator=spawn(join(bundle,'Contents/MacOS/homer-window-capture'),['--work-indicator'],{stdio:['pipe','ignore','ignore'],env:{}});
  indicator.on('error',()=>{});
  indicator.stdin.on('error',()=>{});
  indicator.once('close',()=>{
   indicator=undefined;
   // Recheck a display change racing native exit once, without looping on non-notched Macs.
   if(indicatorClosing||displayChanged){
    indicatorClosing=undefined;
    displayChanged=false;
    syncIndicator();
   }
  });
 }catch{indicator=undefined;}
}
function updateWork(state){
 workState=state==='working'||state==='idle'?state:'unknown';
 syncIndicator();
 updateTrayMenu();
}
function updateTrayMenu(){
 if(!tray)return;
 const label=workLabels[workState];
 tray.setToolTip('荷马 · '+label);
 tray.setContextMenu(Menu.buildFromTemplate([
  {label,enabled:false},{type:'separator'},
  {label:'打开荷马',click:showWindow},{label:'设置…',click:()=>openSettings()},
  {type:'separator'},{label:'退出荷马',click:requestQuit},
 ]));
}
function syncTray(){
 if(mac&&!workDisplay.menuBar){
  tray?.destroy();tray=undefined;
  return;
 }
 if(tray)return;
 try{
  const logo=nativeImage.createFromPath(join(resources,'homer/assets/branding/odysseus-20261030/homer-odysseus-64.png'));
  if(logo.isEmpty())return;
  const icon=logo.resize({width:mac?18:32});
  if(mac)icon.addRepresentation({scaleFactor:2,buffer:logo.resize({width:36}).toPNG()});
  tray=new Tray(icon);
  if(!mac)tray.on('click',showWindow);
  updateTrayMenu();
 }catch{tray?.destroy();tray=undefined;}
}
function registerWorkIndicator(profile){
 if(mac){
  try{
   const saved=readDesktopWorkDisplay(profile);
   workDisplay={menuBar:saved?.menuBar!==false,notch:saved?.notch!==false};
  }catch{/* Keep both entries enabled when the preference cannot be read. */}
  ipcMain.handle('homer:settings:work-display',(event,...args)=>{
   if(args.length||!permissionCaller(event,event.senderFrame))throw Error('desktop_settings_forbidden');
   return workDisplay;
  });
  ipcMain.handle('homer:settings:work-display-set',(event,...args)=>{
   const [key,enabled]=args;
   if(args.length!==2||(key!=='menuBar'&&key!=='notch')||typeof enabled!=='boolean'||!permissionCaller(event,event.senderFrame))throw Error('desktop_settings_forbidden');
   const next={...workDisplay,[key]:enabled};
   try{saveDesktopWorkDisplay(profile,next);}catch{throw Error('desktop_work_display_save_failed');}
   workDisplay=next;
   if(key==='menuBar')syncTray();
   else syncIndicator();
   return workDisplay;
  });
  for(const event of ['display-added','display-removed','display-metrics-changed'])screen.on(event,()=>{
   displayChanged=!!indicator;
   syncIndicator();
  });
  powerMonitor.on('lock-screen',()=>{locked=true;syncIndicator();});
  powerMonitor.on('unlock-screen',()=>{locked=false;syncIndicator();});
  powerMonitor.on('suspend',()=>{suspended=true;updateWork('unknown');});
  powerMonitor.on('resume',()=>{suspended=false;});
 }
 app.once('will-quit',()=>{tray?.destroy();tray=undefined;updateWork('unknown');});
 syncTray();
}
let captureSubscriber,captureAbort,capturePanel;
const capturePanelPage=join(resources,'homer/dist/capture-panel/capture-panel.html');
const capturePanelUrl=pathToFileURL(capturePanelPage).href;
function cancelDesktopCapture(){
 captureAbort?.abort();
 capturePanel?.panel.destroy();
}
function currentCapture(target){
 return target===captureSubscriber&&!closed&&!quitPending&&permissionCaller(target,target.senderFrame);
}
function deliverCapture(target,result){
 if(!currentCapture(target))return;
 if(result.kind==='image'){
  if(window.isMinimized())window.restore();
  showWindow();
 }
 target.senderFrame.send('homer:capture:result',target.scope,result);
}
const venturaCapture=()=>process.platform==='darwin'&&process.getSystemVersion().split('.')[0]==='13';
const useCaptureSources=()=>process.platform==='win32'||venturaCapture();
function prepareCapturePanel(target){
 const cursor=screen.getCursorScreenPoint(),display=screen.getDisplayNearestPoint(cursor),sourcePicker=useCaptureSources();
 const panel=new BrowserWindow({...display.bounds,show:false,frame:false,alwaysOnTop:true,
  ...(process.platform==='win32'?{skipTaskbar:true}:{type:'panel',enableLargerThanScreen:true,acceptFirstMouse:true,hiddenInMissionControl:true}),
  fullscreenable:false,resizable:false,transparent:true,hasShadow:false,
  webPreferences:{preload:fileURLToPath(new URL('./capture-panel-preload.cjs',import.meta.url)),sandbox:true,contextIsolation:true,nodeIntegration:false,webviewTag:false,
   partition:'homer-capture-panel',...(sourcePicker?{backgroundThrottling:false,additionalArguments:['--homer-capture-sources']}:{})}});
 const ready=Promise.withResolvers();
 const owner={panel,target,ready,...(sourcePicker?{display,cursor}:{})};
 capturePanel=owner;
 const contents=panel.webContents,{session}=contents;
 contents.setWindowOpenHandler(()=>({action:'deny'}));
 contents.on('will-navigate',event=>event.preventDefault());
 contents.once('render-process-gone',()=>fallbackCapturePanel(owner));
 const denyPermissions=()=>{
  session.setPermissionRequestHandler((_contents,_permission,respond)=>respond(false));
  session.setPermissionCheckHandler(()=>false);
 };
 if(sourcePicker){
  const displayPermission=(sender,permission,details)=>sender===contents&&permission==='display-capture'&&details?.isMainFrame===true
   &&!!owner.choice?.source&&!panel.isDestroyed()&&capturePanelFrame(owner,contents.mainFrame);
  session.setPermissionRequestHandler((sender,permission,respond,details)=>respond(displayPermission(sender,permission,details)));
  session.setPermissionCheckHandler((sender,permission,_origin,details)=>displayPermission(sender,permission,details));
  session.setDisplayMediaRequestHandler((request,respond)=>{
   const choice=owner.choice;
   if(!choice?.source||choice.used||!capturePanelFrame(owner,request.frame)
    ||!request.userGesture||!request.videoRequested||request.audioRequested)return respond(null);
   if(choice.id===null){
    // The screen frame must be taken before the region picker is visible.
    if(!captureDisplayAvailable(owner.display))return respond(null);
    panel.hide();
    if(panel.isVisible())return respond(null);
   }
   choice.used=true;
   respond({video:choice.source});
  });
  owner.presentTimeout=setTimeout(()=>fallbackCapturePanel(owner),10000);
 }else denyPermissions();
 panel.once('closed',()=>{
  clearTimeout(owner.presentTimeout);
  ready.resolve();
  owner.handoff?.settle(false);
  if(capturePanel===owner){
   capturePanel=undefined;
   syncIndicator();
   if(sourcePicker){
    session.setDisplayMediaRequestHandler((_request,respond)=>respond(null));
    denyPermissions();
   }
  }
 });
 void panel.loadFile(capturePanelPage).catch(()=>fallbackCapturePanel(owner));
 return owner;
}
function fallbackCapturePanel(owner){
 if(capturePanel!==owner||owner.panel.isDestroyed())return;
 const result=owner.handoff?undefined:owner.result??(owner.display?{kind:'unavailable'}:undefined);
 owner.panel.destroy();
 if(result)deliverCapture(owner.target,result);
}
function supplyCaptureImage(owner,result,bounds){
 const area=Array.isArray(bounds)&&bounds.length===4&&bounds.every(Number.isSafeInteger)&&bounds[2]>0&&bounds[3]>0
  ?{x:bounds[0],y:bounds[1],width:bounds[2],height:bounds[3]}:undefined;
 const cursor=owner.cursor??screen.getCursorScreenPoint();
 const display=owner.display??(area?screen.getDisplayMatching(area):screen.getDisplayNearestPoint(cursor));
 const work=owner.display&&area?display.bounds:display.workArea,top=display.bounds.y,bottom=work.y+work.height;
 const preferredWidth=Math.min(area?.width??Math.round(result.width/display.scaleFactor),work.width);
 // Small selections can zoom and scroll so the inset controls fit over the image.
 const imageWidth=Math.max(preferredWidth,result.ax?200:104,Math.ceil(60*result.width/result.height));
 const width=Math.min(imageWidth,work.width);
 const height=Math.min(Math.round(result.height*imageWidth/result.width),bottom-top);
 const clamp=(value,min,max)=>Math.max(min,Math.min(value,max));
 const x=clamp(area?.x??cursor.x-Math.floor(width/2),work.x,work.x+work.width-width);
 const y=clamp(area?.y??cursor.y-Math.floor(height/2),top,bottom-height);
 const placement={x:x-display.bounds.x,y:y-display.bounds.y,width,height};
 owner.panel.setBounds(display.bounds);
 owner.result=result;
 clearTimeout(owner.presentTimeout);
 owner.presentTimeout=setTimeout(()=>fallbackCapturePanel(owner),3000);
 const image={png:result.png,ax:result.ax,imageWidth,placement};
 owner.ready.resolve(image);
 return image;
}
function capturePanelFrame(owner,frame){
 return capturePanel===owner&&currentCapture(owner.target)&&!owner.panel.isDestroyed()
  &&!!frame&&frame===owner.panel.webContents.mainFrame&&!frame.isDestroyed()&&!frame.detached&&frame.url===capturePanelUrl;
}
function capturePanelCaller(event,actualArgs,expectedArgs){
 const owner=capturePanel;
 if(actualArgs!==expectedArgs||!owner||!capturePanelFrame(owner,event.senderFrame)||event.sender!==owner.panel.webContents)
  throw Error('capture_panel_forbidden');
 return owner;
}
const captureSources=type=>desktopCapturer.getSources({types:[type],thumbnailSize:{width:0,height:0}});
function captureDisplayAvailable(display){
 const current=screen.getDisplayMatching(display.bounds);
 return current.id===display.id&&current.scaleFactor===display.scaleFactor
  &&['x','y','width','height'].every(key=>current.bounds[key]===display.bounds[key]);
}
async function captureDesktop(select=false){
 const target=captureSubscriber;
 if(!target||captureAbort||capturePanel||!currentCapture(target))return;
 const operation=captureAbort=new AbortController();
 function release(){captureAbort=undefined;syncIndicator();}
 if(indicator){
  syncIndicator();
  await Promise.race([indicatorClosing,new Promise(resolve=>setTimeout(resolve,350))]);
  if(operation.signal.aborted||!currentCapture(target))return release();
 }
 if(useCaptureSources()){
  try{
   if(venturaCapture()&&systemPreferences.getMediaAccessStatus('screen')!=='granted'){openSettings('permissions');return;}
   if(target.panel)prepareCapturePanel(target);
  }catch{
   capturePanel?.panel.destroy();
   deliverCapture(target,{kind:'unavailable'});
  }finally{release();}
  return;
 }
 let owner;
 execFile(join(bundle,'Contents/MacOS/homer-window-capture'),select?['--select']:[],{
  signal:operation.signal,timeout:65000,maxBuffer:Math.ceil(WEB_UPLOAD_BYTES/3)*4+128*1024,
 },(error,output)=>{
  try{
   if(operation.signal.aborted||!currentCapture(target))return;
   let result={kind:'unavailable'};
   if(!error)try{
    const value=JSON.parse(output);
    if(value?.kind==='cancelled')return;
    if(value?.kind==='permission-required'&&!select){openSettings('permissions');return;}
    if(value?.kind==='too-large')result={kind:'too-large'};
    if(value?.kind==='image'&&typeof value.png==='string'){
     const png=Buffer.from(value.png,'base64'),dimensions=imageDimensions(png,'image/png'),{width,height}=value;
     if(png.length<=WEB_UPLOAD_BYTES&&detectMedia(png)==='image/png'&&width===dimensions?.width&&height===dimensions?.height
      &&width>0&&height>0&&width*height<=MEDIA_POLICY.maxPixels){
      result={kind:'image',png,width,height};
      if(value.ax!==undefined)try{result.ax=parseWindowAX(value.ax);}catch{}
      if(owner&&capturePanel===owner){
       supplyCaptureImage(owner,result,value.bounds);
       return;
      }
     }
    }
   }catch{}
   deliverCapture(target,result);
  }finally{if(owner&&capturePanel===owner&&!owner.result)owner.panel.destroy();}
 }).once('close',release);
 if(target.panel)try{owner=prepareCapturePanel(target);}catch{capturePanel?.panel.destroy();}
}
const defaultShortcut=process.platform==='win32'?'Alt+X':'Control+1';
function captureAccelerator(value){
 if(value===defaultShortcut)return {shortcut:value};
 const order=['Control','Alt','Shift','Command'];
 if(typeof value!=='string'||value.length>32)return {error:'invalid'};
 const parts=value.split('+'),key=parts.pop(),mods=new Set(parts);
 if(process.platform==='win32')return parts.length===2&&mods.has('Control')&&mods.has('Shift')&&/^(?:[A-Z0-9]|F[1-9]|F1[01])$/.test(key)
  ?{shortcut:'Control+Shift+'+key}:{error:'invalid'};
 const controlDigit=parts.length===1&&mods.has('Control')&&/^[0-9]$/.test(key);
 if(!/^[A-Z0-9]$/.test(key)||(!controlDigit&&parts.length<2)||mods.size!==parts.length
  ||!parts.every(mod=>order.includes(mod))||!mods.has('Control')&&!mods.has('Command'))return {error:'invalid'};
 const shortcut=[...order.filter(mod=>mods.has(mod)),key].join('+');
 if(mods.has('Command')&&(key==='Q'||mods.has('Shift')&&/^[3-6]$/.test(key))
  ||['Alt+Command+D','Control+Command+F','Shift+Command+S','Shift+Command+Z'].includes(shortcut))return {error:'reserved'};
 return {shortcut};
}
function registerDesktopCapture(profile){
 const windows=process.platform==='win32',sourcePicker=useCaptureSources();
 if(!windows&&process.platform!=='darwin')return;
 ipcMain.handle('homer:capture-panel:read',async(event,...args)=>{
  const owner=capturePanelCaller(event,args.length,0);
  if(sourcePicker){
   const sources=await captureSources('window').catch(error=>{fallbackCapturePanel(owner);throw error;});
   if(capturePanelCaller(event,args.length,0)!==owner||owner.windowIds)throw Error('capture_panel_forbidden');
   const panelId=owner.panel.getMediaSourceId();
   const windows=sources.filter(source=>source.id!==panelId&&/^window:[^:]+:[01]$/.test(source.id)&&source.name)
    .map(({id,name})=>({id,name}));
   owner.windowIds=new Set(windows.map(({id})=>id));
   return {windows};
  }
  const image=await owner.ready.promise;
  if(capturePanelCaller(event,args.length,0)!==owner||!image)throw Error('capture_panel_forbidden');
  return image;
 });
 ipcMain.handle('homer:capture-panel:present',(event,...args)=>{
  const owner=capturePanelCaller(event,args.length,0);
  if(!owner.result&&!owner.windowIds)throw Error('capture_panel_forbidden');
  owner.panel.show();
  clearTimeout(owner.presentTimeout);
 });
 ipcMain.handle('homer:capture-panel:close',(event,...args)=>{
  const {panel}=capturePanelCaller(event,args.length,0);
  panel.hide();
  panel.close();
 });
 if(sourcePicker){
  ipcMain.handle('homer:capture-panel:choose-source',async(event,...args)=>{
   const owner=capturePanelCaller(event,args.length,1),[id]=args;
   const unavailable='所选截图来源已不可用，请重试。';
   if(!owner.windowIds||owner.choice||(id!==null&&!owner.windowIds.has(id)))throw Error(unavailable);
   const choice=owner.choice={id,used:false};
   clearTimeout(owner.presentTimeout);
   owner.presentTimeout=setTimeout(()=>fallbackCapturePanel(owner),10000);
   try{
    const sources=await captureSources(id===null?'screen':'window');
    if(capturePanelCaller(event,args.length,1)!==owner)throw Error('capture_panel_forbidden');
    const matches=sources.filter(source=>id===null
     ?source.id.startsWith('screen:')&&source.display_id===String(owner.display.id)
     :source.id===id);
    if(matches.length!==1||id===null&&!captureDisplayAvailable(owner.display))throw Error(unavailable);
    choice.source=matches[0];
   }catch(error){
    owner.choice=undefined;
    clearTimeout(owner.presentTimeout);
    throw error;
   }
  });
  ipcMain.handle('homer:capture-panel:accept-image',async(event,...args)=>{
   const owner=capturePanelCaller(event,args.length,2),[bytes,region]=args;
   if(!owner.choice?.used||owner.result)throw Error('capture_panel_forbidden');
   if(!types.isUint8Array(bytes))throw Error('无法读取截图图片。');
   if(bytes.byteLength>WEB_UPLOAD_BYTES)throw Error('截图过大，请选择较小的区域或窗口。');
   const png=Buffer.from(bytes.buffer,bytes.byteOffset,bytes.byteLength),dimensions=imageDimensions(png,'image/png');
   if(detectMedia(png)!=='image/png'||!dimensions?.width||!dimensions.height)throw Error('无法读取截图图片。');
   if(dimensions.width*dimensions.height>MEDIA_POLICY.maxPixels)throw Error('截图过大，请选择较小的区域或窗口。');
   let bounds;
   if(owner.choice.id===null){
    if(!captureDisplayAvailable(owner.display)||!Array.isArray(region)||region.length!==4
     ||!Array.from(region).every(value=>Number.isFinite(value)&&value>=0&&value<=1))
     throw Error('截图区域无效。');
    const {x,y,width,height}=owner.display.bounds;
    const [left,top,right,bottom]=region.map((value,index)=>Math.round(value*(index%2?height:width)));
    if(right<=left||bottom<=top)throw Error('截图区域无效。');
    bounds=[x+left,y+top,right-left,bottom-top];
   }else if(region!==null)throw Error('截图区域无效。');
   return supplyCaptureImage(owner,{kind:'image',png,...dimensions},bounds);
  });
 }
 ipcMain.handle('homer:capture-panel:finish',(event,...args)=>{
  const owner=capturePanelCaller(event,args.length,1),{target,result}=owner;
  if(!result||owner.handoff)throw Error('主对话暂时无法接收截图。');
  const [notes]=args;
  let annotations;
  try{annotations=previewImageAnnotations(notes,result.width,result.height,true);}
  catch{throw Error('批注超出图片范围或长度限制。');}
  const id=randomUUID();
  return new Promise((resolve,reject)=>{
   const settle=accepted=>{
    clearTimeout(timer);
    owner.handoff=undefined;
    if(!accepted){reject(Error('主对话尚未确认接收。可在这里重试。'));return;}
    owner.panel.close();
    if(window.isMinimized())window.restore();
    showWindow();
    resolve();
   };
   const timer=setTimeout(()=>settle(false),6000);
   owner.handoff={id,settle};
   try{target.senderFrame.send('homer:capture:result',target.scope,{...result,draft:{id,action:'send',annotations}});}
   catch{settle(false);}
  });
 });
 ipcMain.handle('homer:capture:accept-draft',(event,...args)=>{
  const owner=capturePanel;
  if(args.length!==1||!owner?.handoff||owner.handoff.id!==args[0]||!currentCapture(owner.target)
     ||!permissionCaller(event,owner.target.senderFrame))return false;
  owner.handoff.settle(true);
  return true;
 });
 let override,active;
 try{override=captureAccelerator(readDesktopCaptureShortcut(profile)).shortcut;}catch{}
 const status=error=>({shortcut:override??defaultShortcut,defaultShortcut,active:active!==undefined,...(error?{error}:{})});
 const register=key=>{
  try{return globalShortcut.register(key,()=>{if(active===key)captureDesktop();});}catch{return false;}
 };
 const initial=override??defaultShortcut;
 if(register(initial))active=initial;
 app.once('will-quit',()=>{if(active)globalShortcut.unregister(active);active=undefined;});
 ipcMain.handle('homer:capture:shortcut-state',(event,...args)=>{
  if(args.length||!permissionCaller(event,event.senderFrame))throw Error('desktop_capture_forbidden');
  return status();
 });
 ipcMain.handle('homer:capture:shortcut-set',(event,...args)=>{
  if(args.length!==1||!permissionCaller(event,event.senderFrame))throw Error('desktop_capture_forbidden');
  if(closed||quitPending)return status('unavailable');
  const {shortcut,error}=args[0]===null?{}:captureAccelerator(args[0]);
  if(error)return status(error);
  const next=shortcut??defaultShortcut,changed=next!==active;
  if(changed&&!register(next))return status('unavailable');
  try{if(shortcut!==override)saveDesktopCaptureShortcut(profile,shortcut);}
  catch{if(changed)globalShortcut.unregister(next);return status('save_failed');}
  if(changed&&active)globalShortcut.unregister(active);
  active=next;override=shortcut;
  return status();
 });
 ipcMain.handle('homer:capture:ready',async(event,...args)=>{
  const scope=args[0],frame=event.senderFrame;
  const panel=args.length===2&&args[1]===true&&scope!==null;
  if(args.length!==1&&!panel||!permissionCaller(event,frame)||scope!==null&&(!scope||typeof scope!=='object'||Object.keys(scope).length!==3
   ||![scope.threadId,scope.requestId].every(id=>typeof id==='string'&&/^[\w:-]{1,100}$/.test(id))
   ||!Number.isSafeInteger(scope.epoch)||scope.epoch<0))throw Error('desktop_capture_forbidden');
  cancelDesktopCapture();
  captureSubscriber=scope?{sender:event.sender,senderFrame:frame,scope,panel}:undefined;
  return active!==undefined;
 });
}
let windowsUpdater,windowsPublishers;
let updateCandidate,activeDownload,activeCheck,cacheDirectory,installFile,installing=false;
function requestQuit(){if(windowsRecovery())void recoverUpdateExit();else app.quit();}
let macUpdater,macSparkle,macInstallAttempted=false;
const nativeUpdater=()=>windowsUpdater??macUpdater;
function requestUpdate(version){
 if(version!==updateState?.version||quitPending||updateState?.status!=='ready'||!updateState.version)return;
 if(macInstallAttempted){if(updateState.error)void recoverUpdateExit();return;}
 cancelDownload();
 quitAction='update';
 app.quit();
}
const windowsRecovery=()=>!!windowsUpdater&&(closed||updateStopping||updateStopUnconfirmed)&&updateState?.status==='error';
let updateState=null,updateStopping=false,updateAcknowledged=false,updateStopUnconfirmed=null;
let updateCheckTimer,updateCheckDue,updateSuspended=false;
const UPDATE_CHECK_JITTER=5*60_000;
const updateJitter=()=>Math.floor(Math.random()*UPDATE_CHECK_JITTER);
function canCheckUpdate(){
 return origin&&updateState&&!closed&&!quitPending&&!quitSent&&!allowQuit&&!updateStopping&&!updateSuspended
  &&!activeCheck&&!updateStopUnconfirmed&&!macInstallAttempted;
}
function armUpdateCheck(){
 clearTimeout(updateCheckTimer);
 if(updateCheckDue!==undefined&&canCheckUpdate()){
  updateCheckTimer=setTimeout(()=>checkUpdate(),Math.max(0,updateCheckDue-Date.now()));
 }
}
function scheduleUpdateCheck(delay=55*60_000+2*updateJitter()){
 if(!updateState||closed||quitSent)return;
 updateCheckDue??=Date.now()+delay;
 armUpdateCheck();
}
function clearUpdateCheck(){
 clearTimeout(updateCheckTimer);
 updateCheckDue=undefined;
}
app.on('will-quit',()=>{
 clearUpdateCheck();
 cancelDownload();
 if(updateCandidate?.path)void discardPackage(updateCandidate.path);
});
const updateConfirmed=()=>updateAcknowledged&&closed&&exitCode===0&&!exitSignal;
function updateChanged(){
 refreshMenu();
 if(window&&!window.isDestroyed()){
  const frame=window.webContents.mainFrame;
  if(permissionCaller({sender:window.webContents,senderFrame:frame},frame))frame.send('homer:update:changed');
 }
}
function cancelDownload(){
 activeDownload?.controller.abort();
 activeDownload=undefined;
}
function updateStatus(status,details){
 updateState={status,noticeHidden:false,...details};
 updateChanged();
}
function probeSparkle(){
 return new Promise((resolve,reject)=>execFile(macSparkle,['--probe'],{encoding:'utf8',maxBuffer:4096,timeout:60000},(error,output)=>{
  if(error)return reject(error);
  try{
   const result=JSON.parse(output);
   if(result&&typeof result==='object'&&!Array.isArray(result)&&Object.keys(result).length===0)return resolve(null);
   if(!validVersion(result?.version)||typeof result.build!=='string'||!/^[1-9]\d*$/.test(result.build))throw Error('update_check_failed');
   resolve({version:result.version,build:result.build});
  }catch(error){reject(error);}
 }));
}
async function checkUpdate(manual=false){
 if(!canCheckUpdate()||manual&&(activeDownload||updateCandidate))return;
 clearUpdateCheck();
 const check=activeCheck={};
 if(!updateCandidate&&!activeDownload)updateStatus('checking');
 try{
  const updater=nativeUpdater();
  const result=macSparkle?await probeSparkle():await updater.checkForUpdates();
  if(check.invalid||closed||quitSent)return;
  if(result===null||result.isUpdateAvailable===false){
   if(updateCandidate||activeDownload)return;
   const latest=!!macSparkle||result!==null;
   updateStatus('idle',latest?{latest:true}:{});
   if(latest&&manual)void dialog.showMessageBox(window,{type:'info',title:'荷马',message:'已是最新版本',buttons:['返回会话']});
   return;
  }
  const offer=macSparkle?result:packageOffer(updater,result,process.platform,process.arch);
  if(!newer(offer.version,activeDownload?.version??updateCandidate?.version??app.getVersion())){
   if(!updateCandidate&&!activeDownload)updateStatus('idle');
   return;
  }
  if(macSparkle){
   if(updateCandidate&&BigInt(offer.build)<=BigInt(updateCandidate.build))return;
   updateCandidate=offer;
   updateStatus('ready',{...offer,downloadPending:true});
  }else void prepareUpdate(offer,manual);
 }catch{
  if(!check.invalid&&!closed&&!quitSent&&!activeDownload&&!updateCandidate){
   updateStatus('error',{error:'update_check_failed'});
   if(manual)void showError('检查更新未能完成，请稍后从菜单重试。');
  }
 }finally{
  activeCheck=undefined;
  scheduleUpdateCheck();
 }
}
async function prepareUpdate(offer,manual){
 cancelDownload();
 const controller=new AbortController();
 activeDownload={version:offer.version,controller};
 if(!updateCandidate)updateStatus('downloading');
 let path;
 try{
  cacheDirectory??=updateCache(app.getPath('userData'),process.arch).catch(error=>{cacheDirectory=undefined;throw error;});
  path=await downloadPackage(net,nativeUpdater().netSession,await cacheDirectory,offer,controller.signal);
  controller.signal.throwIfAborted();
  const error=await verifyPackage(path,offer,controller.signal);
  if(controller.signal.aborted||closed||quitSent)return;
  if(error)throw Error(error==='update_read_failed'?'update_integrity_failed':error);
  const previous=updateCandidate;
  updateCandidate={...offer,path};
  path=undefined;
  updateStatus('ready',{version:offer.version});
  if(previous)void discardPackage(previous.path);
 }catch(error){
  if(!controller.signal.aborted&&!closed&&!quitSent&&!updateCandidate){
   const code=['update_signature_unconfirmed','update_integrity_failed'].includes(error?.message)?error.message:'update_download_failed';
   updateStatus('error',{error:code});
   if(manual)void showError('下载更新未能完成，请稍后从菜单重试。');
  }
 }finally{
  if(path)void discardPackage(path);
  if(activeDownload?.controller===controller)activeDownload=undefined;
 }
}
function updateInstallError(_error,detail){
 // 6.8.11 also emits background check rejections. Their own Promise handles them.
 if(typeof detail==='string'&&detail.startsWith('Cannot check for updates:'))return;
 if(windowsUpdater&&updateStopping){updateStopUnconfirmed=updateConfirmed()?null:'update';windowsUpdateFailed();return;}
 if(windowsUpdater&&closed){windowsUpdateFailed();return;}
 if(updateStopping&&allowQuit){allowQuit=false;updateFailed('update_install_unconfirmed');}
}
async function setupDesktopUpdate(manifest,test){
 if(test||!app.isPackaged||manifest.preparation||manifest.localWorkingTree||manifest.publishable!==true||manifest.releaseChannel!=='stable'||manifest.appId!=='app.homer.desktop'||!(process.platform==='darwin'&&['arm64','x64'].includes(process.arch)||process.platform==='win32'&&process.arch==='x64')||!/^\d+\.\d+\.\d+$/.test(app.getVersion()))return;
 try{
  if(process.platform==='win32'){
   const {load}=(await import('js-yaml')).default;
   const config=load(readFileSync(join(resources,'app-update.yml'),'utf8'));
   if(![undefined,true,false].includes(config?.verifyUpdateCodeSignature))return;
   if(config?.verifyUpdateCodeSignature===false){
    if(config.publisherName!==undefined)return;
    windowsPublishers=[];
   }else{
    windowsPublishers=Array.isArray(config?.publisherName)?config.publisherName:[config?.publisherName];
    if(!windowsPublishers.length||windowsPublishers.some(name=>typeof name!=='string'||!/(?:^|,)\s*CN=/.test(name)||!/(?:^|,)\s*(?:O|OU|C|ST|L)=/.test(name)))return;
    if(await verifyWindowsUpdate(windowsPublishers,process.execPath))return;
   }
   const {NsisUpdater}=(await import('electron-updater')).default;
   windowsUpdater=packageUpdater(NsisUpdater,{provider:'generic',url:'https://github.com/wolf3c/homer/releases/latest/download/',channel:'latest'},verifyPackage);
   windowsUpdater.verifyUpdateCodeSignature=verifyWindowsUpdate;
  }else{
   execFileSync('/usr/bin/codesign',['--verify','--strict','-R','=anchor apple generic and identifier "app.homer.desktop" and certificate leaf[field.1.2.840.113635.100.6.1.13] exists',bundle],{stdio:'ignore',timeout:30000});
   if(manifest.sparkleUpdate===1){
    macSparkle=join(bundle,'Contents/Helpers/HomerUpdate.app/Contents/MacOS/homer-update');
   }else{
    const {MacUpdater}=(await import('electron-updater')).default;
    macUpdater=packageUpdater(MacUpdater,{provider:'generic',url:'https://github.com/wolf3c/homer/releases/latest/download/',channel:'latest-'+process.arch},verifyPackage);
   }
  }
  if(!macSparkle){
   const updater=nativeUpdater();
   Object.assign(updater,{logger:null,autoDownload:false,autoInstallOnAppQuit:false,allowPrerelease:false,allowDowngrade:false,disableDifferentialDownload:true,disableWebInstaller:true});
   updater.on('error',updateInstallError);
  }
  powerMonitor.on('suspend',()=>{updateSuspended=true;clearTimeout(updateCheckTimer);});
  powerMonitor.on('resume',()=>{
   updateSuspended=false;
   if(updateCheckDue!==undefined&&updateCheckDue<=Date.now())updateCheckDue=Date.now()+updateJitter();
   armUpdateCheck();
  });
  return true;
 }catch{return false;}
}
async function verifyWindowsUpdate(publishers,path){
 if(typeof path!=='string'||!win32.isAbsolute(path)||!publishers?.length)return 'update_signature_unconfirmed';
 if(!win32.isAbsolute(process.env.SystemRoot??''))return 'update_signature_unconfirmed';
 try{
  const result=await new Promise((accept,reject)=>execFile(join(process.env.SystemRoot,'System32/WindowsPowerShell/v1.0/powershell.exe'),['-NoLogo','-NoProfile','-NonInteractive','-Command',"$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.UTF8Encoding]::new($false); $s=Get-AuthenticodeSignature -LiteralPath $env:HOMER_UPDATE_FILE; @{valid=($s.Status -eq 'Valid');embedded=($s.SignatureType -eq 'Authenticode');subject=$s.SignerCertificate.Subject;path=$s.Path}|ConvertTo-Json -Compress"],{env:{SystemRoot:process.env.SystemRoot,HOMER_UPDATE_FILE:path},windowsHide:true,timeout:20000,maxBuffer:16384,encoding:'utf8'},(error,stdout)=>{if(error){reject(error);return;}try{accept(JSON.parse(stdout));}catch{reject(Error('update_signature_unconfirmed'));}}));
  return result.valid===true&&result.embedded===true&&publishers.includes(result.subject)&&typeof result.path==='string'&&win32.normalize(result.path).toLowerCase()===win32.normalize(path).toLowerCase()?null:'update_signature_unconfirmed';
 }catch{return 'update_signature_unconfirmed';}
}
async function verifyPackage(path,candidate,signal){
 if(typeof path!=='string'||!(windowsUpdater?win32.isAbsolute(path):isAbsolute(path)))return 'update_integrity_failed';
 try{
  const stat=await lstat(path);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.size!==candidate.size)return 'update_integrity_failed';
  const hash=createHash('sha512');let bytes=0;
  for await(const chunk of createReadStream(path,{signal})){
   bytes+=chunk.length;
   if(bytes>candidate.size)return 'update_integrity_failed';
   hash.update(chunk);
  }
  if(bytes!==candidate.size||hash.digest('base64')!==candidate.sha512)return 'update_integrity_failed';
  if(windowsPublishers?.length&&await verifyWindowsUpdate(windowsPublishers,path))return 'update_signature_unconfirmed';
  const current=await lstat(path);
  if(!current.isFile()||current.isSymbolicLink()||['dev','ino','size','mtimeMs','ctimeMs'].some(key=>current[key]!==stat[key]))return 'update_integrity_failed';
  return null;
 }catch(error){return error?.code==='ENOENT'?'update_integrity_failed':'update_read_failed';}
}
function windowsUpdateFailed(){
 if(windowsRecovery()&&!updateStopping)return;
 updateStopping=false;installFile=undefined;
 allowQuit=false;clearTimeout(stopTimer);quitPending=false;quitAction=undefined;switchSource=undefined;
 updateState={...updateState,status:'error',error:'update_install_unconfirmed'};updateChanged();
 if(updateConfirmed())void recoverUpdateExit();
}
async function recoverUpdateExit(){
 if(quitPending)return;
 quitPending=true;quitAuthorized=false;quitAction=undefined;switchSource=undefined;
 const currentWindow=window,contents=currentWindow&&!currentWindow.isDestroyed()?currentWindow.webContents:undefined,navigation=permissionNavigation;
 try{
  if(contents&&!await contents.executeJavaScript("window.dispatchEvent(new Event('beforeunload',{cancelable:true}))"))return;
  if(window!==currentWindow||contents?.isDestroyed()||navigation!==permissionNavigation)return;
  const options={type:'question',title:'荷马',message:macInstallAttempted?'服务已安全停止，更新尚未确认。退出可能应用已暂存的更新，重新打开后请核对版本。':updateConfirmed()?'服务已安全停止，更新未完成。请退出后重新打开荷马再试。':'后台停止尚未确认。仍可退出荷马，下次启动时核对原归属。',buttons:['取消','退出荷马'],defaultId:0,cancelId:0};
  const {response}=await(contents?dialog.showMessageBox(currentWindow,options):dialog.showMessageBox(options));
  if(response===1&&window===currentWindow&&!contents?.isDestroyed()&&navigation===permissionNavigation){cancelConnection();allowQuit=true;app.quit();}
 }catch{}finally{quitPending=false;}
}
function registerDesktopUpdate(){
 for(const name of ['state','check','dismiss','restart'])ipcMain.handle('homer:update:'+name,async(event,...args)=>{
  const frame=event.senderFrame,navigation=permissionNavigation;
  const targeted=name==='dismiss'||name==='restart';
  if(!permissionCaller(event,frame)||(targeted?args.length!==1||!validVersion(args[0]):args.length!==0))throw Error('desktop_update_forbidden');
  if(name==='check'&&!activeDownload&&!updateCandidate)void checkUpdate();
  if(targeted&&updateState?.status==='ready'){
   if(args[0]!==updateState.version)updateChanged();
   else if(name==='restart')requestUpdate(args[0]);
   else{updateState={...updateState,noticeHidden:true};updateChanged();}
  }
  if(navigation!==permissionNavigation||!permissionCaller(event,frame))throw Error('desktop_update_forbidden');
  return updateState;
 });
}
function updateFailed(error){
 clearTimeout(stopTimer);quitPending=false;quitAction=undefined;switchSource=undefined;updateStopping=false;
 updateState={...updateState,error};updateChanged();armUpdateCheck();
 if(error==='update_power_cleanup_unconfirmed')void showError(closed?'后台服务已安全停止，但系统唤醒清理未确认。请检查系统唤醒服务后重试更新。':'系统唤醒服务暂不可用，荷马仍在运行。请检查系统唤醒服务后重试更新。');
 else if(error==='update_stop_unconfirmed'&&updateStopUnconfirmed)void showError('后台停止尚未确认。请保留荷马窗口，等待原请求结果。');
 else if(error&&updateState.noticeHidden)void showError(error==='update_busy'?'当前工作尚未结束，请稍后重试。':closed?'服务已停止，更新尚未确认。请重新打开荷马后核对。':'重启更新未能确认，请保存未提交编辑并稍后重试。');
}
function registerDesktopPermissions(){
 const actions={
  check:()=>{
   let accessibility='unknown',screen='unknown';
   try{const trusted=systemPreferences.isTrustedAccessibilityClient(false);accessibility=trusted===true?'granted':trusted===false?'not-granted':'unknown';}catch{}
   try{const status=systemPreferences.getMediaAccessStatus('screen');if(['not-determined','denied','granted','restricted','unknown'].includes(status))screen=status;}catch{}
   return {supported:true,subject:'Homer',accessibility,screen};
  },
  'prompt-accessibility':()=>{
   try{systemPreferences.isTrustedAccessibilityClient(true);return {ok:true};}
   catch{return {ok:false,code:'prompt_failed'};}
  },
  'open-system-settings':async target=>{
   try{
    const pane=target==='location'?'Privacy_LocationServices':target==='screen'?'Privacy_ScreenCapture':'Privacy_Accessibility';
    await shell.openExternal(process.platform==='win32'?'ms-settings:privacy-location':'x-apple.systempreferences:com.apple.settings.PrivacySecurity.extension?'+pane);
    return {ok:true};
   }catch{} // Dispatch failed: keep the fixed app entry as a manual fallback.
   if(process.platform==='win32')return {ok:false,code:'open_failed'};
   try{return await shell.openPath('/System/Applications/System Settings.app')===''?{ok:true,code:'manual_navigation'}:{ok:false,code:'open_failed'};}
   catch{return {ok:false,code:'open_failed'};}
  },
 };
 for(const [name,action]of Object.entries(actions))ipcMain.handle('homer:desktop-permissions:'+name,async(event,...args)=>{
  const frame=event.senderFrame,navigation=permissionNavigation;
  const screenTarget=name==='open-system-settings'&&args.length===1&&args[0]==='screen';
  const locationTarget=name==='open-system-settings'&&args.length===1&&args[0]==='location';
  if((args.length&&!screenTarget&&!locationTarget)||!permissionCaller(event,frame))throw Error('desktop_permissions_forbidden');
  if(process.platform!=='darwin'&&!(process.platform==='win32'&&locationTarget))return {supported:false};
  const result=await action(...args);
  // Rechecking protects the response; an already issued OS action cannot be undone.
  if(navigation!==permissionNavigation||!permissionCaller(event,frame))throw Error('desktop_permissions_forbidden');
  return result;
 });
}

let channelSnapshot;
function registerDesktopChannels(){
 ipcMain.handle('homer:chat-apps',async(event,action,input)=>{
  const frame=event.senderFrame,navigation=permissionNavigation;
  if(!permissionCaller(event,frame))throw Error('desktop_channels_forbidden');
  if(!['state','health','start','code','confirm','cancel','remove','apply'].includes(action))throw Error('desktop_channels_arguments');
  if(action==='state'?typeof input!=='boolean':action==='apply'||action==='health'?input!==undefined:!input||typeof input!=='object')throw Error('desktop_channels_arguments');
  if(['code','confirm','cancel'].includes(action)&&typeof input.id!=='string'||action==='remove'&&typeof input.key!=='string')throw Error('desktop_channels_arguments');
  if(quitPending||updateStopping||(updateState?.status==='ready'&&!closed))throw Error('desktop_channels_busy');
  try{
   const value=await (action==='health'?nativeAccount('channel-state'):nativeAccount('channel-manage',{action,input}));
   if(navigation!==permissionNavigation||!permissionCaller(event,frame))throw Error('desktop_channels_forbidden');
   if(action==='state')channelSnapshot=value;
   return value;
  }catch(error){
   if(navigation!==permissionNavigation||!permissionCaller(event,frame))throw Error('desktop_channels_forbidden');
   if(action==='state'&&channelSnapshot)return {...channelSnapshot,readError:true,stopped:closed};
   throw error;
  }
 });
}

// Only the current main page may announce its settings component is mounted.
let settingsPending,settingsSubscriber;
function flushSettings(){
 if(!settingsPending||!settingsSubscriber||!permissionCaller(settingsSubscriber,settingsSubscriber.senderFrame))return;
 const args=settingsPending;
 settingsPending=undefined;
 settingsSubscriber.senderFrame.send('homer:settings:open',...args);
}
let notificationPage, notificationTarget, notificationPreferences;
const checkedNotifications=new Set(),notificationChecks=new Map(),desktopNotifications=new Set();
const notificationBackground=()=>!window?.isVisible()||window.isMinimized()||!window.isFocused();
const currentNotificationPage=()=>notificationPage&&permissionCaller(notificationPage,notificationPage.senderFrame);
function flushNotificationTarget(){
 if(!notificationTarget||!currentNotificationPage())return;
 notificationPage.senderFrame.send('homer:notification:open',notificationTarget);
 notificationTarget=undefined;
}
function registerDesktopNotifications(profile,appId){
 const saved=readDesktopNotificationPreferences(profile);
 notificationPreferences={message:saved?.message!==false,attention:saved?.attention!==false};
 if(process.platform==='win32')app.setAppUserModelId(appId);
 ipcMain.handle('homer:notification',async(event,action,...args)=>{
  if(!permissionCaller(event,event.senderFrame))throw Error('desktop_notification_forbidden');
  const [value,visible]=args;
  if(action==='preferences')return notificationPreferences;
  if(action==='set'&&['message','attention'].includes(value)&&typeof visible==='boolean'){
   const next={...notificationPreferences,[value]:visible};
   saveDesktopNotificationPreferences(profile,next);
   return notificationPreferences=next;
  }
  if(action==='system-settings'&&!linux){
   await shell.openExternal(process.platform==='win32'?'ms-settings:notifications':'x-apple.systempreferences:com.apple.Notifications-Settings.extension');
   return;
  }
  if(action==='focus-settings'&&process.platform==='darwin'&&args.length===0){
   const frame=event.senderFrame,navigation=permissionNavigation;
   try{
    await shell.openExternal('x-apple.systempreferences:com.apple.Focus-Settings.extension');
   }catch{
    if(navigation!==permissionNavigation||!permissionCaller(event,frame))throw Error('desktop_notification_forbidden');
    if(await shell.openPath('/System/Applications/System Settings.app'))throw Error('desktop_focus_settings_open_failed');
   }
   return;
  }
  if(action==='ready'&&typeof value==='boolean'){
   notificationPage=value?{sender:event.sender,senderFrame:event.senderFrame}:undefined;
   flushNotificationTarget();
   return;
  }
  if(action==='visibility'&&typeof visible==='boolean'){
   const check=notificationChecks.get(value);
   if(check?.frame===event.senderFrame)check.finish(visible);
   return;
  }
  throw Error('desktop_notification_invalid');
 });
}
async function showDesktopNotification(notice){
 if(!notificationPreferences||!Notification.isSupported()||!notice||
   !['message','interaction','pairing'].includes(notice.kind)||typeof notice.id!=='string'||typeof notice.threadId!=='string')return;
 const {kind,id,threadId}=notice;
 const target={kind,id,threadId};
 const key=kind+':'+threadId+':'+id;
 if(checkedNotifications.has(key))return;
 checkedNotifications.add(key);
 // Only live events reach this path. Bound the duplicate guard for long-running sessions.
 if(checkedNotifications.size>1024)checkedNotifications.delete(checkedNotifications.values().next().value);
 const actionable=kind!=='message';
 let visible=false;
 if(actionable&&notificationPreferences.attention&&!notificationBackground()&&currentNotificationPage()){
  const id=randomUUID(),frame=notificationPage.senderFrame;
  visible=await new Promise(resolve=>{
   const finish=value=>{clearTimeout(timer);notificationChecks.delete(id);resolve(value);};
   const timer=setTimeout(()=>finish(false),350);
   notificationChecks.set(id,{frame,finish});
   try{frame.send('homer:notification:check',id,target);}catch{finish(false);}
  });
 }
 if(closed||quitPending)return;
 const background=notificationBackground();
 const attention=actionable&&notificationPreferences.attention&&(background||!visible);
 if(!attention&&!(notificationPreferences.message&&background))return;
 const preview=typeof notice.body==='string'&&Buffer.byteLength(notice.body)<=1024?notice.body.trim():'';
 const fallback=attention?'Homer 需要你处理一项请求':'Homer 有新消息';
 const toast=new Notification({title:'Homer',body:kind==='pairing'?'请确认新设备配对':preview||fallback});
 desktopNotifications.add(toast);
 const release=()=>desktopNotifications.delete(toast);
 toast.on('close',event=>{if(process.platform!=='win32'||event?.reason==='userCanceled')release();});
 toast.on('failed',release);
 toast.once('click',()=>{
  release();
  if(quitPending||closed)return;
  if(window?.isMinimized())window.restore();
  showWindow();
  notificationTarget=target;
  flushNotificationTarget();
 });
 try{toast.show();}catch{release();}
}
const appearancePreference=value=>value==='light'||value==='dark'||value==='system';
const appearanceBackground=theme=>theme==='dark'?'#10100f':'#f6f5f2';
let appearance={preference:'system',theme:'light'};
function registerDesktopAppearance(profile){
 let preference;
 try{preference=readDesktopAppearance(profile);}catch{/* A missing preference uses the OS appearance. */}
 const resolveAppearance=preference=>({preference,theme:preference==='system'?(nativeTheme.shouldUseDarkColors?'dark':'light'):preference});
 appearance=resolveAppearance(appearancePreference(preference)?preference:'system');
 function apply(next){
  const changed=appearance.theme!==next.theme;
  appearance=next;
  if(changed&&window&&!window.isDestroyed())window.setBackgroundColor(appearanceBackground(next.theme));
 }
 nativeTheme.on('updated',()=>{
  const next=resolveAppearance(appearance.preference);
  if(next.theme===appearance.theme)return;
  apply(next);
  if(!window||window.isDestroyed())return;
  const contents=window.webContents,frame=contents.mainFrame;
  if(permissionCaller({sender:contents,senderFrame:frame},frame))frame.send('homer:settings:appearance-changed',appearance);
 });
 ipcMain.handle('homer:settings:appearance', (event,...args)=>{
  if(args.length||!permissionCaller(event,event.senderFrame))throw Error('desktop_settings_forbidden');
  return appearance;
 });
 ipcMain.handle('homer:settings:appearance-save', (event,...args)=>{
  if(args.length!==1||!appearancePreference(args[0])||!permissionCaller(event,event.senderFrame))throw Error('desktop_settings_forbidden');
  try{saveDesktopAppearance(profile,args[0]);}catch{throw Error('desktop_appearance_save_failed');}
  apply(resolveAppearance(args[0]));
  return appearance;
 });
}
const operationModeNames={'full-access':'完全访问','approve-for-me':'代为审批'};
function registerDesktopSettings(profile){
 ipcMain.handle('homer:settings:ready',async(event,...args)=>{
  if(args.length!==1||typeof args[0]!=='boolean'||!permissionCaller(event,event.senderFrame))throw Error('desktop_settings_forbidden');
  settingsSubscriber=args[0]?{sender:event.sender,senderFrame:event.senderFrame}:undefined;
  flushSettings();
 });
 ipcMain.handle('homer:settings:version',async(event,...args)=>{
  if(args.length||!permissionCaller(event,event.senderFrame))throw Error('desktop_settings_forbidden');
  return app.getVersion();
 });
 ipcMain.handle('homer:settings:operation-mode',(event,...args)=>{
  if(args.length||!permissionCaller(event,event.senderFrame))throw Error('desktop_settings_forbidden');
  return readDesktopOperationMode(profile)??'approve-for-me';
 });
 ipcMain.handle('homer:settings:operation-mode-apply',(event,...args)=>{
  const [operationMode]=args,frame=event.senderFrame,navigation=permissionNavigation;
  if(args.length!==1||!isDesktopOperationMode(operationMode)||!permissionCaller(event,frame))throw Error('desktop_settings_forbidden');
  if(!child||closed||quitPending||quitSent||updateStopping||updateStopUnconfirmed||windowsRecovery())throw Error('desktop_operation_mode_unavailable');
  if((readDesktopOperationMode(profile)??'approve-for-me')===operationMode)return;
  switchSource={operationMode,profile,validCaller:()=>navigation===permissionNavigation&&permissionCaller(event,frame)};
  quitAction='restart';requestQuit();
 });
 ipcMain.handle('homer:settings:open-about-link',async(event,...args)=>{
  const [link]=args;
  const links={
   website:'https://super-tree.com/homer',
   github:'https://github.com/wolf3c/homer',
   issue:'https://github.com/wolf3c/homer/issues/new?template=bug_report.yml',
  };
  if(args.length!==1||typeof link!=='string'||!Object.hasOwn(links,link)||!permissionCaller(event,event.senderFrame))throw Error('desktop_settings_forbidden');
  try{await shell.openExternal(links[link]);}
  catch{throw Error('desktop_settings_link_unavailable');}
 });
}
function registerDesktopFeatureTour(profile){
 const marker=join(profile,'desktop-feature-tour-v1.seen');
 const actions={
  pending:async()=>{
   try{await lstat(marker);return false;}
   catch(error){if(error.code!=='ENOENT')throw error;return true;}
  },
  dismiss:async()=>{
   try{await writeFile(marker,'',{flag:'wx',mode:0o600});}
   catch(error){if(error.code!=='EEXIST')throw error;}
  },
 };
 for(const [name,action] of Object.entries(actions))ipcMain.handle('homer:feature-tour:'+name,async(event,...args)=>{
  if(args.length||!permissionCaller(event,event.senderFrame))throw Error('desktop_feature_tour_forbidden');
  try{return await action();}catch{throw Error('desktop_feature_tour_unavailable');}
 });
}
function openSettings(target){
 settingsPending=target==='permissions'||target==='power'?[target]:[];
 if(!window||window.isDestroyed()){
  createWindow();
  if(origin)void window.loadURL(origin+'/').then(()=>window.setTitle('荷马')).catch(()=>showError('页面加载未确认。请保留数据并核对本次服务。'));
 }
 if(window.isMinimized())window.restore();
 showWindow();
 flushSettings();
}
const showWindow=()=>{if(window&&!window.isDestroyed()){if(window.isMinimized())window.restore();window.show();window.focus();}};
const startupFailed=error=>{void app.whenReady().then(async()=>{await showError('无法启动荷马（'+code(error)+'）。请保留原账号与数据，核对后重新打开。');if(!child){allowQuit=true;app.quit();}});};
function requestOrdinaryStop(){
 if(closed||quitSent||updateStopUnconfirmed)return;
 quitSent=true;
 child.stdin.write('{"kind":"quit"}\n');
}
function reconcileLateUpdateStop(){
 if(!updateStopUnconfirmed||!updateConfirmed())return false;
 updateStopUnconfirmed=null;
 if(windowsRecovery()&&!quitPending)void recoverUpdateExit();
 else if(quitAction!=='update')finishQuit();
 return true;
}
function relaunchDesktop(){
 if(process.platform==='darwin'&&quitAction==='restart')return app.relaunch({execPath:'/usr/bin/open',args:['-n','-a',bundle,'--args',...process.argv.slice(1)]});
 return app.relaunch();
}
async function restartAfterSettingsSwitch(transaction){
 quitAuthorized=false;
 const operationMode=transaction.operationMode;
 const relaunch=()=>{if(relaunchDesktop()===false)throw Error('desktop_relaunch_failed');};
 try{
  if(transaction.custom){
   const message=transaction.validCaller()?commitCustom(transaction.custom):'页面、账号或配置已变化。未保存，将按磁盘配置重新打开。';
   if(message)await showError(message);
  }else if(!transaction.validCaller()){
   await showError(operationMode!==undefined?'原设置页面已变化。荷马将按原操作权限重新打开。':'目标账号或页面已变化。荷马将按已保存的来源重新打开。');
  }else{
   try{
    if(operationMode!==undefined)saveDesktopOperationMode(transaction.profile,operationMode);
    else saveDesktopModelSource(desktopProfile,transaction.source,transaction.chatgpt);
   }
   catch{await showError(operationMode!==undefined?'操作权限未能保存。荷马将按原设置重新打开。':'来源设置未能保存，原设置已保留。荷马将按原来源重新打开。');}
  }
  try{relaunch();}
  catch{
   let persisted;
   try{persisted=readDesktopModelSource(desktopProfile,modelSource);}catch{}
   const saved=transaction.custom?'重新打开后，请核对已保存的模型服务。':operationMode!==undefined?'重新打开荷马后，将读取已保存的操作权限。':persisted==='codex'?'已保存的来源为 ChatGPT 套餐。':persisted==='website'?'已保存的来源为荷马会员。':'当前落盘来源未能确认。';
   const options={type:'error',title:'荷马',message:'荷马未能重新打开',detail:saved+'后台已停止。',buttons:['保留窗口','重试打开'],defaultId:0,cancelId:0};
   const {response}=await dialog.showMessageBox(options);
   if(response!==1)return;
   try{relaunch();}
   catch{await showError(saved+'重试打开失败，请退出后重新打开荷马。');return;}
  }
  allowQuit=true;app.quit();
 }finally{quitPending=false;quitAction=undefined;switchSource=undefined;}
}
async function installUpdate(){
 const path=installFile;
 try{
  if(!path||await verifyPackage(path,updateCandidate)||path!==installFile||!updateConfirmed())throw Error('update_install_unconfirmed');
  allowQuit=true;
  if(windowsUpdater)windowsUpdater.quitAndInstall(true,true);
  else{macInstallAttempted=true;macUpdater.quitAndInstall();}
 }catch{
  allowQuit=false;
  if(windowsUpdater)windowsUpdateFailed();
  else updateFailed('update_install_unconfirmed');
 }
}
function finishQuit(){
 if(allowQuit||!quitPending||!quitAuthorized)return;
 if(updateStopping?!updateConfirmed():!confirmed()&&!updateConfirmed())return;
 clearTimeout(stopTimer);
 if(windowsUpdater&&updateStopping&&updateState?.status==='error'){windowsUpdateFailed();return;}
 if(!powerExitReady){
  if(powerExitChecking)return;powerExitChecking=true;
  void closeDesktopPower().then(async clean=>{
   if(!clean&&updateStopping&&process.platform==='darwin'){powerExitChecking=false;updateFailed('update_power_cleanup_unconfirmed');return;}
   if(!clean){const {response}=await dialog.showMessageBox(window,{type:'warning',title:'荷马',message:'系统唤醒清理未确认',detail:'荷马已停止待命，但可能仍有本实例的系统唤醒事件或保护未清除。可保留窗口核对，或退出后在下次启动时重新检查。',buttons:['保留窗口核对','仍然退出'],defaultId:0,cancelId:0});if(response!==1){quitPending=false;quitAction=undefined;switchSource=undefined;powerExitChecking=false;return;}}
   powerExitChecking=false;powerExitReady=true;finishQuit();
  });return;
 }
 if(updateStopping&&process.platform==='darwin'&&!powerUpdateReady){
  if(!powerUpdatePending)powerUpdatePending=preparePowerUpdate().then(()=>{finishQuit();}).catch(()=>{updateFailed('update_power_cleanup_unconfirmed');}).finally(()=>{powerUpdatePending=undefined;});
  return;
 }
 if(quitPending){
  cancelConnection();
  if(switchSource?.confirmTarget||switchSource?.operationMode!==undefined){
   if(acknowledged&&exitCode===0&&!exitSignal)void restartAfterSettingsSwitch(switchSource);
   else{
    quitPending=false;quitAction=undefined;switchSource=undefined;
    void showError('后台停止尚未确认。原资料暂不能交接给新进程。');
   }
   return;
  }
  try{
   if(quitAction==='disconnect'){disconnectHomerConnection(dailyTokenFile,accountBoundary());connection=readHomerConnection(dailyTokenFile,accountBoundary());}
   if(switchSource){if(!switchSource.validCaller())throw Error('desktop_account_forbidden');saveDesktopModelSource(desktopProfile,switchSource.source,switchSource.chatgpt,switchSource.validCaller);}
   if(quitAction&&!updateStopping)relaunchDesktop();
  }catch(error){if(updateStopping)updateFailed('update_service_stopped');quitPending=false;quitAction=undefined;switchSource=undefined;connectionError=accountCode(error);accountChanged();void showError('本机账号或来源设置未能保存，原设置已保留。请核对后重试。');return;}
  if(updateStopping&&!macSparkle){
   if(installing)return;
   installing=true;
   void installUpdate().finally(()=>{installing=false;});
   return;
  }
  if(updateStopping&&macSparkle){
   if(macInstallAttempted)return;
   macInstallAttempted=true;
   const failed=()=>{allowQuit=false;updateFailed('update_install_unconfirmed');void recoverUpdateExit();};
   try{const installer=spawn(macSparkle,['--install',updateState.version,updateState.build],{stdio:['ignore','pipe','ignore']});
    const quitReceipt='install-and-relaunch\n';let receipt='';
    installer.stdout.setEncoding('utf8');
    installer.stdout.on('data',chunk=>{receipt=(receipt+chunk).slice(0,quitReceipt.length+1);});
    installer.stdout.once('end',()=>{
     // Sparkle has accepted "Install and Relaunch" and completed stage 2.
     if(receipt!==quitReceipt||!updateStopping||!updateConfirmed())return;
     allowQuit=true;app.quit();
    });
    installer.once('error',()=>{}); // close follows spawn errors as well as normal exits.
    installer.once('close',failed);
   }catch{failed();}
   return;
  }
  allowQuit=true;
  app.quit();
 }
}
app.on('before-quit',event=>{
 cancelDesktopCapture();
 if(macSparkle&&macInstallAttempted&&!allowQuit){
  event.preventDefault();
  if(!updateStopping)void recoverUpdateExit();
  return;
 }
 if(allowQuit||!child){cancelConnection();return;}
 event.preventDefault();
 if(windowsRecovery())return;
 if(quitPending)return;
 if(quitAction==='update'&&updateStopUnconfirmed&&!updateConfirmed()){updateFailed('update_stop_unconfirmed');return;}
 quitPending=true;quitAuthorized=false;
 if(activeCheck)activeCheck.invalid=true;
 clearTimeout(updateCheckTimer);
 if(updateState?.status==='checking')updateStatus('idle');
 else if(updateState)refreshMenu();
 if(pendingConnection){cancelConnection();accountChanged();}
 showWindow();
 if(quitAction==='update'){
  if(updateState?.status!=='ready'||!updateState.version){updateFailed('update_metadata_unconfirmed');return;}
  const candidate=updateCandidate,stopped=updateConfirmed();
  if(closed&&!stopped){updateFailed('update_service_stopped');return;}
  const currentWindow=window,contents=currentWindow&&!currentWindow.isDestroyed()?currentWindow.webContents:undefined,navigation=permissionNavigation;
  if(!contents&&!stopped){updateFailed('update_stop_unconfirmed');return;}
  void (async()=>{
   try{
    if(!stopped&&process.platform==='darwin'){
     const wake=await powerWakeAdapter?.status();
     if(window!==currentWindow||contents?.isDestroyed()||navigation!==permissionNavigation){updateFailed(undefined);return;}
     if(powerPreferenceError||!wake?.supported||!['authorized','required'].includes(wake.authorization)){updateFailed('update_power_cleanup_unconfirmed');return;}
    }
    const mayLeave=async()=>!contents||await contents.executeJavaScript("window.dispatchEvent(new Event('beforeunload',{cancelable:true}))")&&window===currentWindow&&!contents.isDestroyed()&&navigation===permissionNavigation;
    if(!await mayLeave()){updateFailed('update_unsaved');return;}
    const options={type:'question',title:'荷马',message:stopped?'更新尚未确认，如何继续？':'重启并更新至 '+candidate.version+'？',detail:stopped?(macSparkle?'服务已安全停止。可重试更新，或退出后重新打开荷马。':'服务已安全停止。可重试更新，或退出后重新打开荷马；退出也可能应用已暂存更新。'):(macSparkle?'荷马会先安全停止当前工作，再下载并安装新版。':'荷马会正常停止当前回复和后台工作，确认资料可以接管后安装。'),buttons:stopped?['取消','重试更新','退出荷马']:['稍后，继续使用','停止工作并更新'],defaultId:0,cancelId:0};
    const {response}=await(contents?dialog.showMessageBox(currentWindow,options):dialog.showMessageBox(options));
    if(window!==currentWindow||contents?.isDestroyed()||navigation!==permissionNavigation){updateFailed(undefined);return;}
    if(stopped&&response===2){
     try{if(!await closeDesktopPower())throw Error('power_cleanup_unconfirmed');await preparePowerUpdate();}
     catch{updateFailed('update_power_cleanup_unconfirmed');return;}
     if(window!==currentWindow||contents?.isDestroyed()||navigation!==permissionNavigation){updateFailed(undefined);return;}
     cancelConnection();allowQuit=true;app.quit();return;
    }
    if(response!==1){updateFailed(undefined);return;}
    if(!macSparkle){
     try{
      installFile=await nativeUpdater().stage(candidate);
     }catch{
      // A failed copy or a bad library cache does not invalidate the independent file.
      if(await verifyPackage(candidate.path,candidate)==='update_integrity_failed'&&!closed&&candidate===updateCandidate){
       void discardPackage(candidate.path);
       updateCandidate=undefined;
       updateState={status:'error',noticeHidden:false};
      }
      updateFailed('update_integrity_failed');return;
     }
     if(!await mayLeave()||candidate!==updateCandidate||!quitPending||quitAction!=='update'||closed&&!stopped){
      updateFailed('update_unsaved');return;
     }
    }
    quitAuthorized=true;updateStopping=true;
    if(stopped){finishQuit();return;}
    updateAcknowledged=false;
    const stopUnconfirmed=()=>{
     if(!updateStopping)return;
     updateStopUnconfirmed='update';
     updateFailed(closed?'update_service_stopped':'update_stop_unconfirmed');
    };
    stopTimer=setTimeout(stopUnconfirmed,20000);
    child.stdin.write('{"kind":"update-stop","stopWork":true}\n',error=>{if(error)stopUnconfirmed();});
   }catch{updateFailed('update_stop_unconfirmed');}
  })();
  return;
 }
 const disconnecting=quitAction==='disconnect',restarting=quitAction==='restart';
 const options={type:'question',title:'荷马',message:disconnecting?'退出本机登录？':restarting?'重启荷马？':'退出荷马？',detail:(disconnecting?'将先停止当前回复和后台工作，请先保存草稿。退出仅清除本机登录凭据，保留历史对话、任务和文件；不会注销网站账号。':restarting?'将先停止当前回复和后台工作，请先保存草稿。重启后应用已保存的配置，保留历史对话、任务和文件。':'退出会停止当前回复和后台工作。请先核对并保存草稿。'),buttons:['取消，继续使用',disconnecting?'退出登录并重启':restarting?'重启并应用':'退出并停止工作'],defaultId:0,cancelId:0};
 if(switchSource?.custom){
  const {rows}=switchSource.custom;
  if(rows.version){
   options.message='保存并重启荷马？';
   options.buttons=['取消','保存并重启'];
   options.detail='重启后将使用 '+rows.url+' 提供的模型。';
  }else{
   options.message='切回会员服务并重启荷马？';
   options.buttons[1]='切回会员并重启';
   options.detail='将清除当前账号的自定义配置。\n将停止当前回复和后台工作，未完成的 Worker 可能中断。请先保存草稿。对话、任务和文件会保留。\n重启后，待发消息和符合条件的记忆作业可能将历史内容发送给会员服务，并消耗积分。';
  }
 }
 const switching=switchSource?.source&&switchSource.source!==modelSource;
 const offerCompact=(switching||switchSource?.custom?.mainChanged)&&!updateStopUnconfirmed&&!quitSent&&!closed&&
  (modelSource==='codex'||memberIdentityActive()&&!customInvalid);
 const revision=nativeAccountRevision,original=connection;
 if(switching){
  options.detail='重启后将使用'+(switchSource.destination??'ChatGPT 套餐')+'。请先保存草稿。直接切换会停止当前工作。';
  options.buttons=['取消','直接切换'];
 }
 if(offerCompact){
  const source=modelSource==='codex'?'ChatGPT 套餐':activeCustomVersion?'自定义服务':'荷马会员服务';
  options.detail+='\n长对话可能超出目标模型的限制。工作空闲时，可先用当前'+source+'为主对话生成摘要。摘要可能遗漏细节，调用可能计费，目标服务也可能不兼容。原记录保留，Worker 不压缩。';
  options.buttons.push('压缩主对话并切换');
 }
 if(switchSource?.operationMode!==undefined)options.detail='重启后将应用「'+operationModeNames[switchSource.operationMode]+'」。'+options.detail;
 void (window&&!window.isDestroyed()?dialog.showMessageBox(window,options):dialog.showMessageBox(options)).then(async({response})=>{
  if(!quitPending)return;
  const target=switchSource;
  const compact=offerCompact&&response===2;
  if(compact||target?.source==='website'){
   const caller=target.validCaller;
   target.validCaller=()=>{
    try{
     const disk=readHomerConnection(dailyTokenFile,accountBoundary());
     return caller()&&revision===nativeAccountRevision&&original===connection&&disk?.subject===original.subject&&
      disk.token===original.token&&readDesktopModelSource(desktopProfile,modelSource)===modelSource&&
      (target.source==='website'?customVersion(readCustom(original.subject),true)===target.snapshot:
       memberIdentityActive()&&customVersion(readCustom(original.subject))===activeCustomVersion);
    }catch{return false;}
   };
  }
  if(compact){
   target.compacting=true;
   const completed=target.validCaller()&&!closed&&await nativeAccount('compact-main',undefined,true).catch(()=>false)===true;
   target.compacting=false;
   if(!quitPending||target!==switchSource)return;
   if(!completed||!target.validCaller()||closed){
    quitPending=false;quitAction=undefined;switchSource=undefined;
    armUpdateCheck();
    void showError('未切换服务。请确认当前服务仍可用且所有工作已空闲。压缩结果未确认，请先核对原对话，避免重复调用。');
    return;
   }
   target.compacted=true;
  }
  const targetValid=(response===1||compact)&&(!target||target.validCaller()&&(!target.confirmTarget||await target.confirmTarget().catch(()=>false)));
  if(!quitPending||target!==switchSource)return;
  if(!targetValid||compact&&(closed||!target.validCaller())){
   if(compact)void showError('主对话已压缩，但无法确认账号或模型设置。未切换，请先核对当前配置。');
   else if(response===1&&(target?.custom||target?.destination))void showError('账号或模型设置已变化。未保存，请重新核对。');
   else if(response===1&&target?.confirmTarget)void showError('ChatGPT 目标账号或工作区未能确认，请重新应用。');
   quitPending=false;quitAction=undefined;switchSource=undefined;
   if(updateState)refreshMenu();
   armUpdateCheck();
   return;
  }
  quitAuthorized=true;
  cancelDownload();
  cancelConnection();
  if(confirmed()||updateConfirmed()){finishQuit();return;}
  // Only an idle handoff may follow compaction. New work must keep its owner.
  if(compact)child.stdin.write('{"kind":"update-stop","stopWork":false}\n');
  else requestOrdinaryStop();
  const wait=()=>{stopTimer=setTimeout(reportUnconfirmed,20000);};
  async function reportUnconfirmed(){
   if(!quitPending||allowQuit||updateConfirmed()||confirmed())return;
   // Drop consent to switch, but keep tracking the outstanding update-stop receipt.
   if(compact&&!acknowledged)updateStopUnconfirmed='switch';
   if(quitAction){quitPending=false;quitAction=undefined;switchSource=undefined;void showError('后台停止尚未确认。原资料暂不能交接给新进程。');return;}
   const buttons=closed?['保留窗口','仍然退出']:['继续等待','仍然退出'];
   const options={type:'warning',title:'荷马',message:'后台停止尚未确认',detail:'仍可退出荷马。下次启动需核对原后台进程，原操作回执会保留。',buttons,defaultId:0,cancelId:0};
   const {response}=await(window&&!window.isDestroyed()?dialog.showMessageBox(window,options):dialog.showMessageBox(options));
   if(!quitPending||allowQuit)return;
   if(response===1){allowQuit=true;void closeDesktopPower();app.quit();}
   else if(closed)quitPending=false;
   else wait();
  }
  if(closed)void reportUnconfirmed();
  else wait();
 });
});
app.on('activate',()=>{if(!capturePanel)showWindow();});
app.on('second-instance',showWindow);
app.on('window-all-closed',()=>{});

async function confirmExternal(address){
 const {response}=await dialog.showMessageBox(window,{type:'question',title:'荷马',message:'在系统浏览器打开链接？',detail:address,buttons:['取消','打开浏览器'],defaultId:0,cancelId:0});
 return response===1;
}
async function external(raw){
 let url;try{url=new URL(raw);}catch{return;}
 if(!['https:','http:','mailto:','irc:','ircs:','xmpp:','tel:'].includes(url.protocol))return;
 if(await confirmExternal(url.href))await shell.openExternal(url.href);
}
let confirmedElicitationLink;
ipcMain.handle('homer:elicitation-link',async(event,action,ticket,address)=>{
 const frame=event.senderFrame,navigation=permissionNavigation;
 if(!permissionCaller(event,frame)||typeof ticket!=='string'||! /^[a-f0-9-]{36}$/.test(ticket))throw Error('interaction_scope_denied');
 const url=typeof address==='string'&&address.length<=8192&&URL.parse(address);
 if(!url||!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('interaction_scope_denied');
 const digest=createHash('sha256').update(url.href).digest('hex');
 if(action==='confirm'){
  if(!await confirmExternal(address))return false;
  if(navigation!==permissionNavigation||!permissionCaller(event,frame))return false;
  confirmedElicitationLink={ticket,digest,navigation,validUntil:Date.now()+30000};
  return true;
 }
 if(action!=='open'||confirmedElicitationLink?.ticket!==ticket||confirmedElicitationLink.navigation!==navigation||confirmedElicitationLink.digest!==digest||
    Date.now()>confirmedElicitationLink.validUntil)throw Error('interaction_scope_denied');
 confirmedElicitationLink=undefined;
 try{await shell.openExternal(url.href);return true;}catch{return false;}
});
ipcMain.handle('homer:files:select',async(event,input,dropped,preview)=>{
 const frame=event.senderFrame,navigation=permissionNavigation;
 if(!permissionCaller(event,frame)||!input||typeof input.threadId!=='string'||typeof input.requestId!=='string')throw Error('media_scope_denied');
 const selected=preview?browserPreview.selectedLocalFile(input.threadId,preview):undefined;
 const picked=selected?{filePaths:[selected.path],canceled:false}:dropped===undefined?await dialog.showOpenDialog(window,{properties:['openFile','multiSelections']}):{filePaths:dropped,canceled:false};
 if(picked.canceled)return [];
 if(navigation!==permissionNavigation||!permissionCaller(event,frame))throw Error('media_scope_denied');
 const pdf=selected?input.pdf:undefined;
 if(pdf&&pdf.sha256!==selected.sha256)throw Error('preview_source_mismatch');
 const response=await fetch(origin+'/api/uploads/local',{method:'POST',headers:{'X-Homer-Desktop-Access':desktopAccessToken,Origin:origin,'Content-Type':'application/json'},
  body:JSON.stringify({threadId:input.threadId,requestId:input.requestId,paths:picked.filePaths,...(selected?{reuse:input.reuse,pdf}:{})})});
 const result=await response.json();
 if(!response.ok)throw Error(result.error??'web_upload_failed');
 return selected?{asset:result[0],sha256:selected.sha256}:result;
});
function createWindow(){
 settingsSubscriber=undefined;
 captureSubscriber=undefined;cancelDesktopCapture();
 const nativeMac=process.platform==='darwin';
 window=new BrowserWindow({title:'荷马 · 正在启动',backgroundColor:appearanceBackground(appearance.theme),width:1080,height:780,minWidth:380,minHeight:420,...(nativeMac?{titleBarStyle:'hiddenInset',titleBarOverlay:true,trafficLightPosition:{x:12,y:15}}:{}),webPreferences:{preload:fileURLToPath(new URL('./preload.cjs',import.meta.url)),nodeIntegration:false,contextIsolation:true,sandbox:true,webviewTag:false,partition:'homer-desktop'}});
 if(nativeMac)window.on('resize',()=>{
  const y=window.getContentBounds().width<=800?19:15,position=window.getWindowButtonPosition();
  if(position?.x!==12||position?.y!==y)window.setWindowButtonPosition({x:12,y});
 });
 window.on('close',event=>{if(!allowQuit){event.preventDefault();if(!nativeMac){if(windowsRecovery())void recoverUpdateExit();else app.quit();}else window.hide();}});
 const contents=window.webContents;
 registerOfficePreview(contents.session,join(resources,'homer/dist/office-preview'),join(resources,'homer/dist/pdf-preview'));
 if(!browserPreview)browserPreview=createBrowserPreview({window:()=>window,runtimeDirectory:join(resources,'homer/dist/browser-preview'),preload:join(fileURLToPath(new URL('.',import.meta.url)),'preview-content-preload.cjs'),ipcMain,uiCaller:event=>permissionCaller(event,event.senderFrame),
 pickPreviewFile:async event=>{
  const frame=event.senderFrame,navigation=permissionNavigation;
  const picked=await dialog.showOpenDialog(window,{properties:['openFile']});
  if(picked.canceled||navigation!==permissionNavigation||!permissionCaller(event,frame))return;
  return picked.filePaths[0];
 },
 permissionFile:join(app.getPath('userData'),'preview-location.json'),
 fileCanOpen:previewFileCanOpen,readLocalFile,readLocalFileResource,resolvePreviewFileLink,decodePreviewText,
 actOnMessageFile:async(action,input)=>{
  const response=await fetch(origin+'/api/preview/message-file/'+action,{method:'POST',
   headers:{'X-Homer-Desktop-Access':desktopAccessToken,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(input)});
  const result=await response.json();
  if(!response.ok||result.requested!==true)throw Error(result.error??'preview_system_open_failed');
  return result;
 },
 permissionEvent:input=>{if(!child?.stdin?.writable||closed||quitPending)return false;child.stdin.write(JSON.stringify({kind:'browser_permission',input})+'\n');return true;},
 fetchAttachmentOriginal:async(destination,messageId,signal)=>{
  const route=webMediaRoute('GET',new URL(destination,origin));
  if(!route||route.attachment.messageId!==messageId||route.action||route.resource||route.preview)
   throw Error('preview_source_mismatch');
  const path='/api/media/'+[messageId,route.attachment.assetId,route.attachment.revision].map(encodeURIComponent).join('/')+'/origin';
  const response=await fetch(origin+path,{signal,headers:{'X-Homer-Desktop-Access':desktopAccessToken,Origin:origin}});
  const result=await response.json();
  if(!response.ok||typeof result.originalPath!=='string'||!isAbsolute(result.originalPath))
   throw Error(typeof result.error==='string'?result.error:'artifact_source_unavailable');
  return pathToFileURL(result.originalPath).href;
 },
 fetchMessageFile:(threadId,{messageId,destination},resource,path,signal)=>fetch(origin+(path?'/api/preview/agent-file':'/api/preview/message-file'),{method:'POST',signal,headers:{'X-Homer-Desktop-Access':desktopAccessToken,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(path?{path,resource}:{threadId,messageId,destination,resource})}),fetchAttachment:(source,resource,signal)=>{
  const path='/api/media/'+[source.messageId,source.assetId,source.revision].map(encodeURIComponent).join('/')+(resource?'/resource/'+encodeURIComponent(resource):'');
  return fetch(origin+path,{signal,headers:{'X-Homer-Desktop-Access':desktopAccessToken,Origin:origin}});
 }});
 // Main-process-only credential: never available to page JS, previews or other origins.
 contents.session.webRequest.onBeforeSendHeaders((details,callback)=>{
  const requestHeaders={...details.requestHeaders};
  for(const key of Object.keys(requestHeaders))if(key.toLowerCase()==='x-homer-desktop-access')delete requestHeaders[key];
  try{
   const target=new URL(details.url);
   if(desktopAccessToken&&owned(details.url)&&target.pathname.startsWith('/api/')
    &&!['/api/preview/message-file/open','/api/preview/message-file/reveal','/api/preview/agent-file','/api/uploads/local'].includes(target.pathname)
    &&(!target.search||webMediaRoute(details.method,target)?.preview)
    &&['xhr','image','media','other'].includes(details.resourceType)&&details.initiatorOrigin===origin
    &&permissionCaller({sender:details.webContents,senderFrame:details.frame},details.frame))
     requestHeaders['X-Homer-Desktop-Access']=desktopAccessToken;
  }catch{} // Missing or detached request identity fails closed.
  callback({requestHeaders});
 });
 contents.on('did-start-navigation',details=>{if(details.isMainFrame){permissionNavigation++;editor.cancel();confirmedElicitationLink=undefined;if(window?.webContents===contents){cancelDesktopCapture();if(!details.isSameDocument){captureSubscriber=undefined;settingsSubscriber=undefined;notificationPage=undefined;void nativeAccount('channel-manage',{action:'cancel',input:{}}).catch(()=>{});}}}});
 contents.setWindowOpenHandler(({url})=>{void external(url).catch(()=>showError('链接未能打开，请核对系统浏览器后重试。'));return {action:'deny'};});
 contents.on('will-navigate',event=>{if(!owned(event.url))event.preventDefault();});
 contents.on('will-redirect',event=>{if(!owned(event.url))event.preventDefault();});
 contents.on('will-frame-navigate',event=>{
  const { url } = event;
  if (owned(url) || ['about:blank', 'about:srcdoc'].includes(url)) return;
  if((url===officePreviewAddress||url===pdfPreviewAddress)&&!event.isMainFrame&&event.frame?.parent===contents.mainFrame&&owned(contents.mainFrame.url))return;
  const viewerOrigin = 'chrome-extension://mhjfbmdgcfjbbpaeojofohoefgiehjai';
  if (event.isMainFrame === false && url.startsWith(viewerOrigin + '/') &&
      /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(url.slice(viewerOrigin.length + 1))) {
    try {
      const viewer = event.frame?.parent;
      if (viewer?.url === viewerOrigin + '/index.html' && event.initiator === viewer) {
        const embedder = viewer.parent;
        const blobUrl = embedder?.url;
        if (blobUrl?.startsWith('blob:') && owned(blobUrl) &&
            embedder.parent === contents.mainFrame) return;
      }
    } catch {
      // Reading a disposed Electron frame can throw. Reject below.
    }
  }
  event.preventDefault();
 });
 contents.on('will-attach-webview',event=>event.preventDefault());
 contents.on('render-process-gone',()=>{if(window?.webContents===contents){captureSubscriber=undefined;cancelDesktopCapture();}void showError('页面进程已退出。后台工作状态需要核对；不会自动重发消息或重启服务。');});
 const canWriteClipboard=(webContents,permission,details)=>{
  if(permission!=='clipboard-sanitized-write'||webContents!==contents
   ||!window||window.isDestroyed()||window.webContents!==contents
   ||contents.isDestroyed()||details?.isMainFrame!==true)return false;
  const current=contents.getURL(),requesting=details.requestingUrl;
  if(typeof current!=='string'||typeof requesting!=='string'||!owned(current)||!owned(requesting))return false;
  const page=new URL(current),frame=new URL(requesting);
  return page.pathname==='/'&&!page.search&&frame.pathname==='/'&&!frame.search;
 };
 contents.session.setPermissionRequestHandler((webContents,permission,callback,details)=>
  callback(canWriteClipboard(webContents,permission,details)));
 contents.session.setPermissionCheckHandler((webContents,permission,requestingOrigin,details)=>
  canWriteClipboard(webContents,permission,details)&&typeof requestingOrigin==='string'&&owned(requestingOrigin));
 contents.session.on('will-download',(event,item)=>{
  if(!item.getURLChain().every(owned)){event.preventDefault();return;}
  item.setSaveDialogOptions({title:'保存荷马成果'});
 });
 refreshMenu();
}
async function startPerformanceTrace(){
 if(tracePrompt||quitPending||performanceTrace.state!=='idle')return;
 tracePrompt=true;
 try{
  const {response}=await dialog.showMessageBox({
   type:'info',message:'录制桌面性能？',
   detail:'请在开始后复现问题。录制会自动结束，也可以从菜单手动结束。原始文件可能包含网址、文件路径或其他敏感信息，仅保存在本机。',
   buttons:['开始录制','取消'],defaultId:1,cancelId:1
  });
  if(response===0&&!quitPending&&!traceExiting)void performanceTrace.start();
 }finally{tracePrompt=false;}
}
function reportPerformanceTrace(result){
 if(quitPending||traceExiting)return;
 if(result.status==='saved'){
  const coverage=result.startedMs===undefined?'启动回执未确认。':'启动确认至请求结束约 '+((result.stoppedMs-result.startedMs)/1000).toFixed(1)+' 秒。';
  void dialog.showMessageBox({
   type:'info',message:'性能录制已保存',
   detail:coverage+'各进程的实际覆盖以录制文件为准。原始录制可能含敏感信息，请在本机查看。',
   buttons:['定位文件','关闭'],defaultId:1,cancelId:1
  }).then(({response})=>{if(response===0)shell.showItemInFolder(result.file);}).catch(()=>{});
 }else{
  const detail=result.status==='unconfirmed'?'录制状态尚未确认。请等候后续结果，如需退出可正常退出荷马。':'本次录制未能保存。';
  void dialog.showMessageBox({type:'warning',message:'桌面性能录制',detail,buttons:['关闭']}).catch(()=>{});
 }
}
function performanceTraceMenu(){
 if(!performanceTrace)return [];
 const {state,canStop}=performanceTrace;
 const label=canStop?(state==='recording'?'结束性能录制':'尝试结束性能录制'):
  {idle:'录制桌面性能…',starting:'正在准备性能录制…',stopping:'正在保存性能录制…',unconfirmed:'性能录制尚未确认'}[state];
 return [{id:'performance-trace',label,enabled:!quitPending&&(state==='idle'||canStop),
  click:()=>canStop?void performanceTrace.stop():void startPerformanceTrace().catch(()=>{})}];
}
function reportNodeSample(value){
 if(!nodeSample||nodeSample.id!==value.id)return;
 const pending=nodeSample;
 clearTimeout(pending.timer);
 nodeSample=undefined;
 if(quitPending||traceExiting)return;
 refreshMenu();
 const sample=value.sample;
 const detail=sample
  ? '实际采样 '+((sample.endedMs-sample.startedMs)/1000).toFixed(1)+' 秒（进程 '+sample.pid+'）。事件循环峰值延迟 '+sample.loopMaxMs.toFixed(1)+' ms，CPU 时间 '+(sample.cpuMicros/1000).toFixed(0)+' ms。'
  : '没有取得选定进程的采样结果。进程可能已退出，或采样指令未及时送达。';
 void dialog.showMessageBox({type:sample?'info':'warning',message:pending.name+'性能采样',detail,buttons:['关闭']}).catch(()=>{});
}
function startNodeSample(target,name){
 if(nodeSample||!origin||!child?.stdin?.writable||closed||quitPending)return;
 const id=++nodeSampleId;
 const timer=setTimeout(()=>{
  if(quitPending||traceExiting)return;
  void dialog.showMessageBox({
   type:'warning',message:name+'性能采样尚未确认',
   detail:'请等候采样结果。如需退出，可正常退出荷马。',buttons:['关闭']
  }).catch(()=>{});
 },20_000);
 timer.unref?.();
 nodeSample={id,name,timer};
 refreshMenu();
 const requestedMs=Number(process.hrtime.bigint()/1_000_000n);
 child.stdin.write(JSON.stringify({kind:'performance_sample',id,target,requestedMs})+'\n',error=>{if(error)reportNodeSample({id});});
}
function canCloseFromMenu(){
 return window&&!window.isDestroyed()&&window.isFocused()&&!capturePanel&&
  !window.webContents.isDestroyed()&&!window.webContents.isLoadingMainFrame();
}
function closeFromMenu(){
 if(linux)return app.quit();
 if(process.platform!=='darwin')return window.hide();
 if(!canCloseFromMenu())return;
 const contents=window.webContents;
 const frame=contents.mainFrame;
 if(permissionCaller({sender:contents,senderFrame:frame},frame))frame.send('homer:preview:close-current');
 else if(!origin||contents.getURL()==='about:blank'||!contents.getURL())window.hide();
}
function refreshMenu(){
 const version=updateState?.version;
 Menu.setApplicationMenu(Menu.buildFromTemplate([
  {label:'荷马',submenu:[{role:'about'},...(updateState?[{id:'update',label:(windowsRecovery()||macInstallAttempted&&updateState.error)?'退出后重新打开以核对更新…':updateState.status==='ready'?(updateState.downloadPending?'下载并更新…':'重启并更新…'):updateState.status==='downloading'?'正在后台下载…':updateState.status==='checking'?'正在检查更新…':'检查更新…',enabled:!['checking','downloading'].includes(updateState.status)&&!quitPending&&!(updateState.status==='ready'&&!updateState.version),click:()=>windowsRecovery()?void recoverUpdateExit():version?requestUpdate(version):checkUpdate(true)}]:[]), {type:'separator'},{label:'设置…',accelerator:'CmdOrCtrl+,',click:openSettings},{type:'separator'},{label:'关闭窗口',accelerator:linux?'Ctrl+W':'Command+W',click:closeFromMenu},...(!linux?[{role:'hide'}]:[]),{type:'separator'},{id:'quit',label:'退出荷马',accelerator:linux?'Ctrl+Q':'Command+Q',click:()=>windowsRecovery()?void recoverUpdateExit():app.quit()}]},
  {label:'编辑',submenu:[{role:'undo'},{role:'redo'},{type:'separator'},{role:'cut'},{role:'copy'},{role:'paste'},{role:'selectAll'}]},
  {label:'显示',submenu:[{role:'zoomIn'},{role:'zoomOut'},{role:'resetZoom'},{label:'显示主窗口',accelerator:'Command+1',click:showWindow},
   ...(['darwin','win32'].includes(process.platform)?[{type:'separator'},{id:'capture-selection',label:'选取窗口或区域…',click:()=>captureDesktop(true)}]:[])]},
  {label:'性能诊断',submenu:[...performanceTraceMenu(),...[
    ['gateway','网关'],['host','业务宿主'],
   ].map(([target,name])=>({label:'采样'+name,enabled:!!origin&&!closed&&!quitPending&&!nodeSample,click:()=>startNodeSample(target,name)}))]},
 ]));
}
try{
 if(!app.isPackaged||!mac&&!windows&&!linux)throw Error('desktop_packaged_macos_required');
 if(linux&&(process.arch!=='x64'||process.getuid()===0||app.commandLine.hasSwitch('no-sandbox')))throw Error('desktop_runtime_incompatible');
 if(process.platform==='darwin')execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',bundle],{stdio:'ignore',timeout:30000});
 const manifest=JSON.parse(readFileSync(join(resources,'desktop-manifest.json'),'utf8'));
 const preparation=manifest.preparation&&!(manifest.localWorkingTree===true&&manifest.publishable===false);
 const args=process.argv,at=args.indexOf('--test-profile'),test=at>=0;
 accountSynthetic=test;accountOrigins=manifest.account?validateHomerOrigins(manifest.account,test):undefined;
 if(test&&(!args[at+1]||args[at+1].startsWith('--')))throw Error('desktop_test_fixture_required');
 const native=args.includes('--native'),daily=args.includes('--deepseek-daily')||!test&&!native;
 if(args.includes('--deepseek-profile')||args.includes('--deepseek')||args.filter(arg=>arg==='--deepseek-daily').length>1||args.filter(arg=>arg==='--native').length>1||native&&args.includes('--deepseek-daily'))throw Error('desktop_explicit_profile_required');
 if(preparation&&!test)throw Error('desktop_preparation_profile_required');
 const profile=test?resolve(args[at+1]):!mac?join(app.getPath('appData'),'Homer Desktop'):join(userInfo().homedir,'Library/Application Support/Homer Desktop');
 const userHome=test?join(profile,'host-home'):userInfo().homedir;
 if(!test&&!daily&&!existsSync(join(profile,'desktop-adoption.json')))throw Error('desktop_existing_account_required');
 const paths=prepareDesktopProfile(profile,manifest,{test,initialize:daily});
 if(daily||native){dailyTokenFile=join(paths.adoption?.appData??profile,'runtime-config.json');desktopProfile=profile;modelSource=readDesktopModelSource(profile,daily?'website':'codex');}
 deepseek=daily||modelSource==='website';
 assertDesktopControlPaths({...paths,root:profile});
 const userData=join(profile,'host-home/electron');
 // The backend owns business data. Electron has only its own cache directory.
 mkdirSync(userData,{recursive:true,mode:0o700});
 app.setPath('userData',paths.codexHome);
 const ownsHome=app.requestSingleInstanceLock();
 app.setPath('userData',userData);app.setPath('sessionData',userData);
 if(!ownsHome){allowQuit=true;app.quit();}
 else{
  recoverDesktopOwner(paths.codexHome,processIdentity,leaseOwnerGone);
  // Do not top-level await readiness: Electron waits for its ESM entry to load.
  app.whenReady().then(async()=>{
  if(process.platform==='darwin')ipcMain.handle('homer:preview:hide-window',(event,...args)=>{
   if(!args.length&&canCloseFromMenu()&&permissionCaller(event,event.senderFrame))window.hide();
  });
  registerDesktopPermissions();
  registerDesktopSettings(profile);
  registerDesktopAppearance(profile);
  registerDesktopNotifications(profile,test?'app.homer.desktop.candidate':manifest.appId??'app.homer.desktop');
  registerDesktopFeatureTour(profile);
  registerDesktopCapture(profile);
  if(!linux)registerDesktopPower(profile,manifest.build);
  registerDesktopChannels();
  if(!linux)registerDesktopUpdate();
  const updateReady=linux?Promise.resolve(false):setupDesktopUpdate(manifest,test);
  if(process.platform!=='win32')await updateReady;
  const accountActions=registerDesktopAccount();
  registerMainDraft(profile);
  app.setAboutPanelOptions({applicationName:'荷马',applicationVersion:app.getVersion(),version:String(manifest.build),copyright:'本机候选 · Electron / Node 22.22.0 / Codex 0.180.0'});
  if(contentTracing)performanceTrace=createDesktopPerformanceTrace({
   tracing:contentTracing,directory:join(userData,'performance-traces'),
   changed:()=>{if(!traceExiting)refreshMenu();},report:reportPerformanceTrace
  });
  createWindow();
  registerWorkIndicator(profile);
  if(dailyTokenFile){try{await loadWebsiteConnection();}catch(error){connectionError=accountCode(error);}activeConnection=connectionReady(connection)?connection:null;}
  if(daily&&modelSource==='website'&&activeConnection&&accountOrigins)void accountActions.refresh();
  const node=windows?join(resources,'node.exe'):linux?join(resources,'node'):join(bundle,'Contents/MacOS/node');
  const runtime=spawn(node,['--disable-warning=ExperimentalWarning',join(resources,'homer/scripts/desktop-runtime.mjs'),'--profile',profile,...(test?['--test-profile']:[]),...(deepseek?['--deepseek-daily']:[])],{cwd:profile,env:{...(windows?{SystemRoot:process.env.SystemRoot,LOCALAPPDATA:process.env.LOCALAPPDATA,APPDATA:app.getPath('appData'),USERPROFILE:userHome,TEMP:join(profile,'tmp'),TMP:join(profile,'tmp')}:linux?{XDG_CONFIG_HOME:app.getPath('appData')}:{ }),PATH:windows?resources+';'+join(process.env.SystemRoot,'System32'):dirname(node)+':/usr/bin:/bin:/usr/sbin:/sbin',HOME:userHome,TMPDIR:join(profile,'tmp'),LANG:linux?'C.UTF-8':'zh_CN.UTF-8'},stdio:['pipe','pipe','ignore',...(deepseek?['pipe']:[])]});
  if(deepseek){runtime.stdio[3].on('error',()=>{});let payload=activeConnection;
   if(modelSource==='website'&&activeConnection){
    const subject=activeConnection.subject,stored=readCustom(subject);
    if(Object.keys(stored).length){
     const customModels=unlockModels(modelStorage,subject,stored);
     customInvalid=!!customModels.invalid;
     activeCustomVersion=customModels.version;
     payload={...activeConnection,customModels};
    }
   }
   runtime.stdio[3].end(JSON.stringify(payload));}
  child=runtime;let buffer='';
  runtime.stdin.on('error',()=>{});
  runtime.stdout.on('data',bytes=>{
   buffer+=bytes;
   if(Buffer.byteLength(buffer)>65536){void showError('启动通道无效。请保留数据并核对应用完整性。');buffer='';return;}
   let at;while((at=buffer.indexOf('\n'))>=0){
    const line=buffer.slice(0,at);buffer=buffer.slice(at+1);let value;try{value=JSON.parse(line);}catch{continue;}
    if(value.kind==='browser_request'){
     void (async()=>{try{if(!browserPreview||closed||quitPending)throw Error('preview_unavailable');const result=await browserPreview.execute(value.owner,value.action,value.input);runtime.stdin.write(JSON.stringify({kind:'browser_result',id:value.id,value:result})+'\n');}catch(error){runtime.stdin.write(JSON.stringify({kind:'browser_result',id:value.id,error:/^(?:preview_[a-z_]+|file_preview_unsupported|artifact_missing|artifact_path_denied)$/.test(error?.message??'')?error.message:'preview_result_unconfirmed'})+'\n');}})();
    }
    else if(value.kind==='desktop_work'){if(!suspended&&!closed)updateWork(value.state);}
    else if(value.kind==='desktop_notification'){
     void showDesktopNotification(value.notice).catch(()=>{});
    }
    else if(value.kind==='native_account_result'){
     const pending=nativeRequests.get(value.id);if(pending){clearTimeout(pending.timer);nativeRequests.delete(value.id);value.error?pending.reject(Error(['apply-models','apply-member-model','member-models'].includes(pending.action)?chatgptModelError(value.error):'native_account_unconfirmed')):pending.resolve(value.value);}
    }
    else if(value.kind==='power_result'){
     const pending=powerRequests.get(value.id);if(pending){clearTimeout(pending.timer);powerRequests.delete(value.id);value.error?pending.reject(Error('power_recheck_unconfirmed')):pending.resolve();}
    }
    else if(value.kind==='performance_sample_result')reportNodeSample(value);
    else if(value.kind==='power_state'||value.kind==='power_acquire'){
     try{
      if(closed||!power&&!linux)continue;
      void power?.updateFacts(value.facts);
      // Only blocker acquisition is on the start path; native wake I/O is independent.
      if(value.kind==='power_acquire'&&Number.isSafeInteger(value.id)&&value.id>0)runtime.stdin.write(JSON.stringify({kind:'power_ack',id:value.id})+'\n');
     }catch{void showError('电源状态未能确认，当前任务会沿原流程继续。');}
    }
    else if(value.kind==='native-account-changed'||value.kind==='native-account-disconnected'){
     nativeAccountRevision++;nativeStatus=undefined;nativeRead=undefined;
     accountChanged(value.kind);
    }
    else if(value.kind==='member-models-changed')accountChanged(value.kind);
    else if(value.kind==='account_usage_dirty'){walletRevision++;walletDirty=true;accountChanged();}
    else if(value.kind==='update-busy'&&switchSource?.compacted){
     clearTimeout(stopTimer);quitPending=false;quitAuthorized=false;quitAction=undefined;switchSource=undefined;
     armUpdateCheck();void showError('主对话已压缩，但有工作尚未结束。已保留原服务，请稍后再选择直接切换。');
    }
    else if(value.kind==='update-stopped'&&switchSource?.compacted){acknowledged=true;finishQuit();}
    else if(value.kind==='update-busy'&&(updateStopping||updateStopUnconfirmed)){
     const switching=updateStopUnconfirmed==='switch';
     updateStopUnconfirmed=null;
     if(switching){
      if(quitPending&&quitAuthorized)requestOrdinaryStop();
      else armUpdateCheck();
     }else if(!updateStopping&&quitPending&&quitAction!=='update'){
      updateState={...updateState,error:'update_busy'};updateChanged();
      if(quitAuthorized)requestOrdinaryStop();
     }else updateFailed('update_busy');
    }
    else if(value.kind==='update-stopped'&&(updateStopping||updateStopUnconfirmed)){updateAcknowledged=true;if(updateStopping)finishQuit();else reconcileLateUpdateStop();}
    else if(value.kind==='stopped'&&!switchSource?.compacted){acknowledged=true;finishQuit();}
    else if(value.kind==='startup_refused'&&!origin)startupRefused=true;
    else if(value.kind==='url'&&!origin){
     let url;try{url=new URL(value.url);}catch{continue;}
     if(url.protocol!=='http:'||url.hostname!=='127.0.0.1'||!url.port||url.username||url.password||url.search||url.hash||url.pathname!=='/')continue;
     if(typeof value.desktopAccessToken!=='string'||!/^[a-f0-9]{64}$/.test(value.desktopAccessToken)){
      void showError('桌面服务认证信息无效。请保留数据并核对应用完整性。');continue;
     }
     desktopAccessToken=value.desktopAccessToken;
     origin=url.origin;
     refreshMenu();
     void updateReady.then(enabled=>{
      if(!enabled||closed||quitSent)return;
      updateState={status:'idle',noticeHidden:false};updateChanged();
      scheduleUpdateCheck(updateJitter());
     });
     void window.loadURL(value.url).then(()=>{window.setTitle('荷马');offerPowerAuthorization();}).catch(()=>showError('页面加载未确认。请保留数据并核对本次服务。'));
    }else if(value.kind==='error')void showError('无法启动荷马（'+code({message:value.code})+'）。请保留原账号和数据，核对后重新打开。');
   }
  });
  runtime.on('error',error=>{if(!runtime.pid)child=undefined;void showError('无法启动随包服务（'+code(error)+'）。');});
  runtime.on('close',(status,signal)=>{
   accountChanged('native-account-disconnected');
   for(const pending of nativeRequests.values()){clearTimeout(pending.timer);pending.reject(Error('native_account_unconfirmed'));}nativeRequests.clear();
   desktopAccessToken=undefined;
   closed=true;browserPreview?.expirePermissions();browserPreview?.releaseAll();exitCode=status;exitSignal=signal;clearUpdateCheck();
   updateWork('unknown');
   if(nodeSample)reportNodeSample({id:nodeSample.id});
   for(const pending of powerRequests.values()){clearTimeout(pending.timer);pending.reject(Error('power_recheck_unconfirmed'));}powerRequests.clear();
   void closeDesktopPower();
   cancelDesktopCapture();
   if((updateStopping||updateStopUnconfirmed||switchSource?.compacted)&&status===0&&!signal&&!updateAcknowledged&&!acknowledged)return;
   if(reconcileLateUpdateStop())return;
   if(updateStopping?updateConfirmed():confirmed())finishQuit();
   else if(updateStopping){updateFailed('update_service_stopped');}
   else if(!quitPending||quitAuthorized&&quitAction){clearTimeout(stopTimer);quitPending=false;quitAction=undefined;switchSource=undefined;void showError('停止尚未确认。请保留数据并核对后台 owner；不会自动重发请求。');}
  });
  }).catch(startupFailed);
 }
}catch(error){startupFailed(error);}
