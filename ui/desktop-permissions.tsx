import {AppearanceSettings,type DesktopAppearance} from './appearance';
import {createContext,useContext,useCallback,useEffect,useId,useImperativeHandle,useLayoutEffect,useRef,useState,type KeyboardEvent,type Ref} from 'react';
import homerLogo from '../assets/branding/odysseus-20261030/homer-odysseus-64.png';
import type {NativeUsageSnapshot} from '../src/native-account';
import type {WebState} from '../src/web-contract';
import {DesktopChatApps} from './desktop-chat-apps';
import {SettingsAbout,type AboutLink,type StartFeedback} from './settings-about';
import {FeatureTourDialog} from './desktop-feature-tour';
import {MobileDeviceSettings} from './mobile-devices';
import {DesktopPowerSettings} from './desktop-power-settings';
import {accountErrors,useDesktopAccount,type AccountState} from './desktop-account-state';
import {Dialog} from '@base-ui/react/dialog';
import {Tabs} from '@base-ui/react/tabs';
import {Button} from '@base-ui/react/button';
import {useMediaQuery} from '@mantine/hooks';
import {Settings,Bell,ExternalLink,Palette,X,ArrowLeft,ShieldCheck,UserRound,Smartphone,Link2,Scan,RotateCcw,RefreshCw,Pause,Play,Info,ChevronRight,Zap,Check,Power,TriangleAlert} from 'lucide-react';
import {Menu} from '@base-ui/react/menu';
import {ModelSelectorRoot,ModelSelectorTrigger,ModelSelectorValue,ModelSelectorContent,ModelSelectorList,ModelSelectorEffort} from './vendor/assistant-ui/model-selector';
import {auxiliaryDefaults,customChoices,customModelUrl,customUses,type CustomUse,CHATGPT_MODEL_ERRORS,chatgptModelError,supportsChatGPTModel,type ChatGPTModelApplication,type ChatGPTModelConfig,type ModelRole,type ModelRowEdit,type NativeModelSettings} from '../src/model-config';

// Native account usage validates the decimal string before it reaches this formatter.
const accountCreditFormat=new Intl.NumberFormat(undefined,{minimumFractionDigits:2,maximumFractionDigits:2});

type Accessibility='granted'|'not-granted'|'unknown';
type Screen='not-determined'|'denied'|'granted'|'restricted'|'unknown';
type PermissionState={supported:false}|{supported:true;subject:'Homer';accessibility:Accessibility;screen:Screen};
type ActionResult={supported:false}|{ok:boolean;code?:string};
type PermissionsBridge={check:()=>Promise<PermissionState>;openSystemSettings:(target?:'screen'|'location')=>Promise<ActionResult>};
type OperationMode='full-access'|'approve-for-me';
type OperationModeBridge={getOperationMode:()=>Promise<OperationMode>;applyOperationMode:(mode:OperationMode)=>Promise<void>};
type CaptureShortcutState={shortcut:string;defaultShortcut:string;active:boolean;error?:'invalid'|'reserved'|'unavailable'|'save_failed'};
type WorkDisplay={menuBar:boolean;notch:boolean};
type WorkDisplayBridge={get:()=>Promise<WorkDisplay>;set:(key:keyof WorkDisplay,enabled:boolean)=>Promise<WorkDisplay>};
export type CaptureShortcutBridge={platform?:'win32';getShortcut:()=>Promise<CaptureShortcutState>;setShortcut:(shortcut:string|null)=>Promise<CaptureShortcutState>};
declare global{interface Window{homerDesktopPermissions?:PermissionsBridge;homerDesktopSettings?:Partial<DesktopAppearance&OperationModeBridge>&{mobilePairing?:false;workDisplay?:WorkDisplayBridge;onOpen:(callback:(target?:'permissions'|'power')=>void)=>()=>void;getVersion?:()=>Promise<string>;openAboutLink?:(link:AboutLink)=>Promise<void>};}}

export type DesktopNotice={kind:'message'|'interaction'|'pairing';id:string;threadId:string};
type NotificationPreferences={message:boolean;attention:boolean};
declare global{interface Window{homerDesktopNotifications?:{
 preferences:()=>Promise<NotificationPreferences>;
 set:(key:keyof NotificationPreferences,value:boolean)=>Promise<NotificationPreferences>;
 openSystemSettings?:()=>Promise<void>;
 openFocusSettings?:()=>Promise<void>;
 subscribe:(check:(id:string,notice:DesktopNotice)=>void,open:(notice:DesktopNotice)=>void)=>()=>void;
 visibility:(id:string,visible:boolean)=>Promise<void>;
};}}
function DesktopNotificationSettings(){
 const bridge=window.homerDesktopNotifications!;
 const {openFocusSettings,openSystemSettings}=bridge;
 const [value,setValue]=useState<NotificationPreferences>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 useEffect(()=>{let active=true;void bridge.preferences().then(next=>{if(active)setValue(next);},()=>{if(active)setError('暂时无法读取提醒设置。');});return()=>{active=false;};},[bridge]);
 async function update(key:keyof NotificationPreferences,checked:boolean){
  setBusy(true);setError('');
  try{setValue(await bridge.set(key,checked));}catch{setError('未能保存提醒设置，请重试。');}finally{setBusy(false);}
 }
 return <div className="desktop-permissions">
  <p className="permission-intro">通知可能显示回复正文。可在系统通知设置中隐藏预览。通知权限和勿扰由系统控制。</p>
  <div className="settings-list" role="group" aria-label="应用通知">
   {([['message','Homer 有新消息'],['attention','需要我关注']] as const).map(([key,label])=><div className="settings-row notification-setting" key={key}>
    <span className="settings-row-label">{label}</span><Button type="button" role="switch" aria-label={label} aria-checked={value?.[key]??false}
     className="desktop-power-switch" disabled={!value||busy} focusableWhenDisabled onClick={()=>void update(key,!value?.[key])}><span aria-hidden="true"/></Button>
   </div>)}
   {openSystemSettings&&<Button className="settings-row" type="button" onClick={()=>void openSystemSettings().catch(()=>setError('未能打开系统通知设置，请重试。'))}><span className="settings-row-label">打开系统通知设置</span><ExternalLink size={16} aria-hidden/></Button>}
  </div>
  {error&&<p role="status">{error}</p>}
  {openFocusSettings&&<aside className="desktop-notification-focus-note" role="note" aria-label="专注模式说明">
   <p>如果想在专注模式下收到 Homer 通知，可以在常用的专注模式里允许 Homer。</p>
   <p className="desktop-permission-path">系统设置 → 专注模式 → 选择模式 → 允许的 App。<br/>使用允许列表时添加 Homer，使用静音列表时移除 Homer。</p>
   <Button type="button" onClick={()=>{
    setError('');
    void openFocusSettings().catch(()=>setError('未能打开专注模式设置，可按下方路径手动打开。'));
   }}>打开专注模式设置</Button>
  </aside>}
 </div>;
}

function WorkDisplaySettings({bridge}:{bridge:WorkDisplayBridge}){
 const [value,setValue]=useState<WorkDisplay>(),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const heading=useId();
 useEffect(()=>{
  let active=true;
  void bridge.get().then(next=>{if(active)setValue(next);},()=>{if(active)setError('暂时无法读取工作提示设置。');});
  return()=>{active=false;};
 },[bridge]);
 async function update(key:keyof WorkDisplay,enabled:boolean){
  setBusy(true);setError('');
  try{setValue(await bridge.set(key,enabled));}
  catch{setError('未能保存工作提示设置，请重试。');}
  finally{setBusy(false);}
 }
 return <section className="desktop-work-display" aria-labelledby={heading} aria-busy={busy}>
  <h3 id={heading}>菜单栏与刘海</h3>
  <div className="settings-list">
   {([['menuBar','显示菜单栏入口'],['notch','显示刘海工作提示']] as const).map(([key,label])=><div className="settings-row notification-setting" key={key}>
    <span className="settings-row-label">{label}</span><Button type="button" role="switch" aria-label={label} aria-checked={value?.[key]??false}
     className="desktop-power-switch" disabled={!value||busy} focusableWhenDisabled onClick={()=>void update(key,!value?.[key])}><span aria-hidden="true"/></Button>
   </div>)}
  </div>
  {error&&<p role="status">{error}</p>}
 </section>;
}
type SettingsView='closed'|'settings'|'opening-tour'|'tour'|'returning-to-about';
export type DesktopUpdateState={status:'idle'|'checking'|'downloading'|'ready'|'error';version?:string;noticeHidden:boolean;error?:string;latest?:true;downloadPending?:true}|null;
type AboutUpdateProps={desktopUpdate?:DesktopUpdateState;onDesktopUpdate?:(action:'check'|'restart')=>void};

const CustomRecoveryContext=createContext<{edit?:boolean;defer?:()=>void}>({});

export function DesktopSettings({ref,customInvalid,onCustomLater,onVisibilityChange,onCaptureRecordingChange,startFeedback,desktopUpdate,onDesktopUpdate}:{customInvalid?:boolean;onCustomLater?:()=>void;ref?:Ref<{openAccount:(editCustom?:boolean)=>void;openMobile:(id:string)=>void;close:()=>void}>;onVisibilityChange?:(open:boolean)=>void;onCaptureRecordingChange?:(recording:boolean)=>void;startFeedback?:StartFeedback}&AboutUpdateProps={}){
 const [view,setView]=useState<SettingsView>('closed');
 const [editCustom,setEditCustom]=useState(false);
 const open=view==='settings',active=view!=='closed';
 const entry=useRef<HTMLButtonElement>(null),tab=useRef<HTMLButtonElement>(null),tourEntry=useRef<HTMLButtonElement>(null);
 const [panel,setPanel]=useState(window.homerDesktopAccount?'account':'permissions'),[narrow,setNarrow]=useState(false);
 const [pairingTarget,setPairingTarget]=useState<string>();
 const [powerWarning,setPowerWarning]=useState(''),powerWarningId=useId();
 const macPower=window.homerBrowserPreview?.platform==='darwin';
 const opener=useRef<HTMLElement|null>(null),feedbackClose=useRef(false);
 const currentView=useRef(view);currentView.current=view;
 const captureAvailable=!!window.homerDesktopCapture?.getShortcut&&!!window.homerDesktopCapture.setShortcut;
 const mobileAvailable=window.homerDesktopSettings?.mobilePairing!==false;
 const appearanceAvailable=!!window.homerDesktopSettings?.saveAppearance;
 const workDisplay=window.homerDesktopSettings?.workDisplay;
 const operationModeAvailable=!!window.homerDesktopSettings?.getOperationMode&&!!window.homerDesktopSettings.applyOperationMode;
 const aboutLink=window.homerDesktopSettings?.openAboutLink;
 const tourAvailable=!!window.homerDesktopFeatureTour;
 const openSettings=useCallback((target?:'permissions'|'power')=>{
  if(currentView.current!=='closed'&&currentView.current!=='settings')return;
  setEditCustom(false);opener.current=null;feedbackClose.current=false;
  if(target==='permissions'||target==='power'&&window.homerDesktopPower)setPanel(target);
  else if(currentView.current==='closed')setPanel(window.homerDesktopAccount?'account':'permissions');
  setView('settings');tab.current?.focus();
 },[]);
 useEffect(()=>window.homerDesktopSettings?.onOpen(openSettings),[openSettings]);
 useEffect(()=>{const q=window.matchMedia?.('(max-width:600px)');if(!q)return;const changed=()=>setNarrow(q.matches);changed();q.addEventListener('change',changed);return()=>q.removeEventListener('change',changed);},[]);
 useImperativeHandle(ref,()=>({close:()=>setView('closed'),openMobile:id=>{if(!mobileAvailable)return;feedbackClose.current=false;setPairingTarget(id);setPanel('mobile');setView('settings');},openAccount:(edit=false)=>{
  if(currentView.current!=='closed'&&currentView.current!=='settings')return;
  setEditCustom(edit);feedbackClose.current=false;opener.current=document.activeElement as HTMLElement;setPanel('account');setView('settings');
 }}));
 useLayoutEffect(()=>{if(active){onVisibilityChange?.(true);return()=>onVisibilityChange?.(false);}},[active,onVisibilityChange]);
 return <><Dialog.Root open={open}
  onOpenChange={next=>{if(next)openSettings();else{setPairingTarget(undefined);setView(current=>current==='settings'?'closed':current);}}}
  onOpenChangeComplete={next=>{if(!next)setView(current=>current==='opening-tour'?'tour':current);}}>
  <Dialog.Trigger ref={entry} aria-label="设置" title="设置"><Settings size={18}/></Dialog.Trigger>
  <Dialog.Portal><Dialog.Backdrop className="desktop-settings-backdrop"/>
   <Dialog.Popup className="desktop-settings-popup" initialFocus={()=>panel==='about'?tourEntry.current??tab.current:tab.current}
    finalFocus={()=>feedbackClose.current||currentView.current==='opening-tour'?false:opener.current?.isConnected?opener.current:entry.current}>
    <header className="desktop-settings-heading"><div><Settings size={19}/><Dialog.Title>设置</Dialog.Title></div><Dialog.Close aria-label="关闭设置"><X size={19}/></Dialog.Close></header>
    <Dialog.Description className="desktop-settings-description">管理账号、本机权限{captureAvailable?'、快捷批注':''}{window.homerDesktopPower?'、电源与唤醒':''}{mobileAvailable?'、移动设备':''}与聊天应用。</Dialog.Description>
    <Tabs.Root className="desktop-settings-layout" value={panel} orientation={narrow?'horizontal':'vertical'} onValueChange={setPanel}>
     <Tabs.List className="desktop-settings-nav" aria-label="设置分类" activateOnFocus={false}>
      {window.homerDesktopAccount&&<Tabs.Tab value="account" ref={panel==='account'?tab:undefined}><UserRound size={18}/>账号{customInvalid&&<TriangleAlert className="desktop-settings-warning" size={15} aria-hidden/>}</Tabs.Tab>}
      <Tabs.Tab value="permissions" ref={panel==='permissions'?tab:undefined}><ShieldCheck size={18}/>本机权限</Tabs.Tab>
      {operationModeAvailable&&<Tabs.Tab value="operation-mode" ref={panel==='operation-mode'?tab:undefined}><ShieldCheck size={18}/>操作权限</Tabs.Tab>}
      {captureAvailable&&<Tabs.Tab value="capture" ref={panel==='capture'?tab:undefined}><Scan size={18} aria-hidden/>快捷批注</Tabs.Tab>}
      {window.homerDesktopPower&&<Tabs.Tab value="power" ref={panel==='power'?tab:undefined} aria-describedby={open&&powerWarning?powerWarningId:undefined}>
       <Power size={18} aria-hidden/>电源与唤醒
       {open&&powerWarning&&<><TriangleAlert className="desktop-wake-warning-icon" size={15} aria-hidden/><span id={powerWarningId} className="sr-only" aria-hidden>{powerWarning}</span></>}
      </Tabs.Tab>}
      {window.homerDesktopNotifications&&<Tabs.Tab value="notifications" ref={panel==='notifications'?tab:undefined}><Bell size={18} aria-hidden/>通知</Tabs.Tab>}
      {appearanceAvailable&&<Tabs.Tab value="appearance" ref={panel==='appearance'?tab:undefined}><Palette size={18} aria-hidden/>外观</Tabs.Tab>}
      {mobileAvailable&&<Tabs.Tab value="mobile" ref={panel==='mobile'?tab:undefined}><Smartphone size={18}/>移动设备</Tabs.Tab>}
      {window.homerDesktopChatApps&&<Tabs.Tab value="chat-apps" ref={panel==='chat-apps'?tab:undefined}><Link2 size={18}/>连接聊天应用</Tabs.Tab>}
      {aboutLink&&<Tabs.Tab value="about" ref={panel==='about'?tab:undefined}><Info size={18} aria-hidden/>关于</Tabs.Tab>}
     </Tabs.List>
     <div className="desktop-settings-content">
      {window.homerDesktopAccount&&<Tabs.Panel value="account" className="desktop-account-panel">{open&&panel==='account'&&<CustomRecoveryContext.Provider value={{edit:editCustom,defer:()=>{onCustomLater?.();setView('closed');}}}><DesktopAccount/></CustomRecoveryContext.Provider>}</Tabs.Panel>}
      <Tabs.Panel value="permissions">{open&&panel==='permissions'&&<DesktopPermissions/>}</Tabs.Panel>
      {operationModeAvailable&&<Tabs.Panel value="operation-mode">{open&&panel==='operation-mode'&&<OperationModeSettings bridge={window.homerDesktopSettings as OperationModeBridge}/>}</Tabs.Panel>}
      {captureAvailable&&<Tabs.Panel value="capture">{open&&panel==='capture'&&<DesktopCaptureSettings onRecordingChange={onCaptureRecordingChange}/>}</Tabs.Panel>}
      {window.homerDesktopPower&&<Tabs.Panel value="power" keepMounted={macPower}>{open&&(macPower||panel==='power')&&<DesktopPowerSettings macOS={macPower} onWarning={setPowerWarning}/>}</Tabs.Panel>}
      {window.homerDesktopNotifications&&<Tabs.Panel value="notifications">{open&&panel==='notifications'&&<DesktopNotificationSettings/>}</Tabs.Panel>}
      {appearanceAvailable&&<Tabs.Panel value="appearance">{open&&panel==='appearance'&&<><AppearanceSettings/>{workDisplay&&<WorkDisplaySettings bridge={workDisplay}/>}</>}</Tabs.Panel>}
      {mobileAvailable&&<Tabs.Panel value="mobile">{open&&panel==='mobile'&&<MobileDeviceSettings pairingTarget={pairingTarget}/>}</Tabs.Panel>}
      {window.homerDesktopChatApps&&<Tabs.Panel value="chat-apps">{open&&panel==='chat-apps'&&<DesktopChatApps/>}</Tabs.Panel>}
      {aboutLink&&<Tabs.Panel value="about">{open&&panel==='about'&&<DesktopAbout openLink={aboutLink}
       startFeedback={startFeedback} closeSettings={()=>{feedbackClose.current=true;setPairingTarget(undefined);setView('closed');}}
       desktopUpdate={desktopUpdate} onDesktopUpdate={onDesktopUpdate}
       tourEntry={tourEntry} onTour={tourAvailable?()=>setView('opening-tour'):undefined}/>}</Tabs.Panel>}
     </div>
    </Tabs.Root>
    <footer className="desktop-settings-footer"><Dialog.Close><ArrowLeft size={16}/>返回会话</Dialog.Close></footer>
   </Dialog.Popup>
  </Dialog.Portal>
 </Dialog.Root>
 {tourAvailable&&<FeatureTourDialog open={view==='tour'} returnFocus={false}
  onDismiss={()=>setView(current=>current==='tour'?'returning-to-about':current)}
  onOpenChangeComplete={next=>{if(!next)setView(current=>current==='returning-to-about'?'settings':current);}}/>}
 </>;
}

const operationModes={
 'full-access':{label:'完全访问',description:'可使用系统和托管策略允许的文件与网络。'},
 'approve-for-me':{label:'代为审批',description:'沿用已配置的 Codex 权限及荷马审批流程。切回并续办旧线程时，无法确认默认权限则使用只读沙箱。'},
} satisfies Record<OperationMode,{label:string;description:string}>;
function OperationModeSettings({bridge}:{bridge:OperationModeBridge}){
 const [saved,setSaved]=useState<OperationMode>(),[choice,setChoice]=useState<OperationMode>();
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 const name=useId();
 useEffect(()=>{
  let active=true;
  void bridge.getOperationMode().then(mode=>{if(active){setSaved(mode);setChoice(mode);}},()=>{if(active)setError('暂时无法读取操作权限。');});
  return()=>{active=false;};
 },[bridge]);
 async function apply(mode:OperationMode){
  setBusy(true);setError('');
  try{await bridge.applyOperationMode(mode);}
  catch{setError('暂时无法应用操作权限，请核对当前工作后重试。');}
  finally{setBusy(false);}
 }
 return <fieldset className="appearance-settings" disabled={saved===undefined||busy} aria-busy={busy}>
  <legend>操作权限</legend>
  <div className="settings-list">
   {(Object.keys(operationModes) as OperationMode[]).map(mode=><label className="settings-row" key={mode}>
    <span className="settings-row-label">{operationModes[mode].label}
     {choice!==saved&&(mode===saved||mode===choice)&&<small> · {mode===saved?'当前生效':'待应用'}</small>}
     <br/><small>{operationModes[mode].description}</small>
    </span>
    <input type="radio" name={name} checked={choice===mode} onChange={()=>setChoice(mode)}/>
   </label>)}
  </div>
  <p className="permission-intro">重启后应用。重启会停止当前回复和后台工作，保留历史对话、任务和文件。</p>
  <Button className="primary-button" type="button" disabled={!choice||choice===saved||busy} onClick={()=>{if(choice)void apply(choice);}}>重启并应用</Button>
  {error&&<p role="alert">{error}</p>}
 </fieldset>;
}

function DesktopAbout({openLink,startFeedback,closeSettings,tourEntry,onTour,desktopUpdate,onDesktopUpdate}: {
 openLink:(link:AboutLink)=>Promise<void>;startFeedback?:StartFeedback;closeSettings:()=>void;
 tourEntry:Ref<HTMLButtonElement>;onTour?:()=>void;
}&AboutUpdateProps){
 const [version,setVersion]=useState('');
 useEffect(()=>{let active=true;void window.homerDesktopSettings?.getVersion?.().then(value=>{if(active)setVersion(value);},()=>{});return()=>{active=false;};},[]);
 const checking=desktopUpdate?.status==='checking',downloading=desktopUpdate?.status==='downloading';
 const ready=desktopUpdate?.status==='ready';
 const stagedVersion=ready&&desktopUpdate.version&&/^\d+\.\d+\.\d+$/.test(desktopUpdate.version)?desktopUpdate.version:undefined;
 const error=desktopUpdate?.error;
 const recovery=error==='update_install_unconfirmed'&&desktopUpdate?.status==='error';
 let label='检查更新',message='';
 if(checking){label='正在检查更新…';message='正在检查更新';}
 else if(downloading){label='正在后台下载…';message='发现新版本，下载完成后可重启更新。';}
 else if(ready){
  label=desktopUpdate.downloadPending?'下载并更新':'重启并更新';
  message=stagedVersion?(desktopUpdate.downloadPending?`发现新版本 ${stagedVersion}`:`新版本 ${stagedVersion} 已准备好`):'更新版本信息未确认，请核对安装包。';
  if(stagedVersion&&error)message=error==='update_busy'?'当前工作尚未结束，请稍后重试。'
   :error==='update_unsaved'?'请先保存未提交的编辑，再重试。':'未能确认重启更新，请重试。';
 }else if(recovery){
  label='重试';message='更新尚未确认，请退出后重新打开荷马。';
 }else if(error||desktopUpdate?.status==='error'){
  label='重试';message=error==='update_download_failed'?'下载更新失败，请重试。'
   :error==='update_integrity_failed'||error==='update_signature_unconfirmed'?'未能验证更新包，请重试。':'检查更新失败，请重试。';
 }else if(desktopUpdate?.latest)message='已是最新版本';
 const unavailable=checking||downloading||recovery||ready&&!stagedVersion;
 return <div className="desktop-about">
  <h2>关于荷马</h2>
  {version&&<div className="desktop-about-version-area">
   <div className="desktop-about-version-row">
    <p className="desktop-about-version">版本 {version}</p>
    {desktopUpdate&&onDesktopUpdate&&<Button type="button" disabled={unavailable} focusableWhenDisabled
     onClick={()=>{if(!unavailable)onDesktopUpdate(ready?'restart':'check');}}>{label}</Button>}
   </div>
   {desktopUpdate&&<p role="status" className={checking?'sr-only':'desktop-about-update-status'} data-error={!!error||undefined}>{message}</p>}
  </div>}
  <SettingsAbout openLink={openLink} startFeedback={startFeedback} closeSettings={closeSettings}/>
  {onTour&&<div className="desktop-about-secondary"><Button type="button" ref={tourEntry} onClick={onTour}>特色功能<ChevronRight size={16} aria-hidden/></Button></div>}
 </div>;
}

const shortcutKeys=(shortcut:string,windows:boolean)=>windows?shortcut.replace('Control+','Ctrl+')
 :shortcut.replaceAll('Control+','⌃').replaceAll('Alt+','⌥').replaceAll('Shift+','⇧').replaceAll('Command+','⌘');
const shortcutErrors={
 reserved:'此组合键用于 macOS 系统操作，请换一组。',
 unavailable:'此组合键已被占用或系统不允许，请换一组。',
 save_failed:'快捷键未能保存，请重试。',
};
function DesktopCaptureSettings({onRecordingChange}:{onRecordingChange?:(recording:boolean)=>void}){
 const {getShortcut,setShortcut,platform}=window.homerDesktopCapture??{},windows=platform==='win32';
 const [state,setState]=useState<CaptureShortcutState>(),[recording,setRecording]=useState(false);
 const shortcutInstruction=windows?`按 ${state?.defaultShortcut}，或按 Ctrl+Shift 加字母、数字或 F1–F11。`
  :'按 Control 加数字，或用至少两枚修饰键（含 Control 或 Command）加字母或数字。';
 useLayoutEffect(()=>{if(recording){onRecordingChange?.(true);return()=>onRecordingChange?.(false);}},[recording,onRecordingChange]);
 const [busy,setBusy]=useState(false),[notice,setNotice]=useState('');
 const motion=useMediaQuery('(prefers-reduced-motion: no-preference)');
 const [paused,setPaused]=useState(false);
 const playing=motion&&!paused,playbackLabel=playing?'暂停示意动图':'播放示意动图';
 useEffect(()=>{
  let active=true;
  void getShortcut?.().then(value=>{if(active)setState(value);},()=>{if(active)setNotice('快捷键读取失败，请重新打开设置。');});
  return()=>{active=false;};
 },[getShortcut]);
 async function save(shortcut:string|null){
  if(busy||!setShortcut)return;
  setRecording(false);setBusy(true);setNotice('');
  try{
   const next=await setShortcut(shortcut);setState(next);
   if(next.error)setNotice(next.error==='invalid'?shortcutInstruction:shortcutErrors[next.error]);
  }catch{setNotice(shortcutErrors.save_failed);}
  finally{setBusy(false);}
 }
 function record(event:KeyboardEvent<HTMLButtonElement>){
  if(!recording||event.key==='Tab')return;
  event.preventDefault();event.stopPropagation();
  if(event.key==='Escape'){setRecording(false);setNotice('');return;}
  if(event.repeat||event.nativeEvent.isComposing||['Control','Alt','Shift','Meta'].includes(event.key))return;
  const pressed=event.key.toUpperCase();
  const validKey=windows?/^(?:[A-Z0-9]|F[1-9]|F1[01])$/:/^[A-Z0-9]$/;
  const key=validKey.test(pressed)?pressed:/^(?:Key|Digit)([A-Z0-9])$/.exec(event.code)?.[1];
  const modifiers=[event.ctrlKey&&'Control',event.altKey&&'Alt',event.shiftKey&&'Shift',event.metaKey&&'Command'].filter(Boolean);
  if(!key)return;
  const controlDigit=modifiers.length===1&&event.ctrlKey&&/^[0-9]$/.test(key);
  const shortcut=[...modifiers,key].join('+');
  if(windows?shortcut!==state?.defaultShortcut&&(modifiers.length!==2||!event.ctrlKey||!event.shiftKey)
   :!controlDigit&&(modifiers.length<2||!event.ctrlKey&&!event.metaKey))return;
  void save(shortcut);
 }
 const hint=notice||(recording?`${shortcutInstruction} 按 Esc 取消。`:!state?'正在读取快捷键…':!state.active?'当前快捷键不可用，请更换。':'');
 return <div className="desktop-capture-settings">
  <h2>快捷批注</h2>
  <div className="desktop-capture-intro">
   <Scan size={24} aria-hidden/>
   <div>
    <h3>截下当前画面，直接批注</h3>
    <p>{windows?'按全局快捷键，从列表选择窗口或拖选屏幕区域，再圈出重点、写下备注并发送。'
     :'按全局快捷键截取当前窗口，在原处圈出重点、写下备注，再发送到当前会话。'}</p>
   </div>
  </div>
  <div className="desktop-capture-layout">
   <section className="desktop-shortcut-row" aria-label="全局快捷键" aria-busy={busy}>
    <div className="desktop-permission-heading">
     <h3>全局快捷键</h3>
     <div className="desktop-shortcut-actions">
      <Button type="button" title="更改快捷键"
       aria-label={state?`更改快捷批注快捷键，当前 ${(windows?shortcutKeys(state.shortcut,true):state.shortcut).split('+').join(' + ')}`:'更改快捷批注快捷键'}
       aria-pressed={recording} disabled={busy||!state} focusableWhenDisabled={busy}
       onBlur={()=>setRecording(false)} onKeyDown={record} onClick={()=>{setRecording(value=>!value);setNotice('');}}>
       {recording?'按下组合键':<kbd>{state?shortcutKeys(state.shortcut,windows):'—'}</kbd>}
      </Button>
      <Button type="button" className="desktop-shortcut-restore" aria-label="恢复快捷批注默认快捷键"
       title={state?`恢复默认（${shortcutKeys(state.defaultShortcut,windows)}）`:'恢复默认'}
       disabled={busy||!state} focusableWhenDisabled={busy} onClick={()=>void save(null)}><RotateCcw size={16} aria-hidden/></Button>
     </div>
    </div>
    <p>点击键帽更改。录制快捷键时暂停截图，退出录制后恢复。</p>
    {hint&&<p role="status">{hint}</p>}
   </section>
   <figure className="desktop-capture-demo">
    <div className="desktop-capture-demo-media">
     {playing?<img src={`${import.meta.env.BASE_URL}assets/desktop-feature-tour-v1-annotation.gif`} width={1200} height={614}
      alt="选取窗口，圈出要说明的位置，写下批注并发送给荷马。" onError={()=>setPaused(true)}/>
      :<svg viewBox="0 0 360 206" role="img" aria-label="操作示意，圈出连接超时提示，写下批注后点对勾发送">
       <rect width="360" height="206" fill="var(--soft)"/>
       <rect x="20" y="22" width="234" height="141" rx="9" fill="var(--surface)" stroke="var(--line)"/>
       <path d="M36 44h60m-60 17h108m-108 9h76m-76 9h51" stroke="var(--strong-line)" strokeWidth="3" strokeLinecap="round"/>
       <rect width="360" height="206" fill="var(--ink)" opacity=".5"/>
       <rect x="63" y="35" width="270" height="149" rx="9" fill="var(--surface)" stroke="var(--line)"/>
       <path d="M77 49h1m7 0h1m7 0h1m-30 13h268" stroke="var(--strong-line)" strokeWidth="2" strokeLinecap="round"/>
       <path d="M84 77h94m-94 43h154m-154 11h108m-108 11h124" stroke="var(--line)" strokeWidth="3" strokeLinecap="round"/>
       <rect x="79" y="86" width="145" height="24" rx="3" fill="var(--soft)" stroke="var(--focus)"/>
       <text x="88" y="102" fontSize="12" fill="var(--ink)">连接超时 E101</text>
       <path d="M156 116l-4-6-4 6z" fill="var(--control)"/>
       <rect x="137" y="115" width="142" height="29" rx="6" fill="var(--control)"/>
       <text x="148" y="134" fontSize="11" fill="var(--surface)">帮我看看这处报错</text>
       <rect x="271" y="153" width="52" height="22" rx="5" fill="var(--control)"/>
       <path d="M281 161l7 7m0-7l-7 7m19-4l4 4 8-8" fill="none" stroke="var(--surface)" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
      </svg>}
    </div>
    <figcaption>
     <div><strong>体验示意</strong><br/>从「显示 → 选取窗口或区域…」进入取景，{windows?'可从列表选择窗口，也可点击「框选区域」后拖选。':'可单击窗口或拖选区域。'}</div>
     {motion&&<Button type="button" aria-label={playbackLabel} title={playbackLabel} onClick={()=>setPaused(value=>!value)}>
      {playing?<Pause size={16} aria-hidden/>:<Play size={16} aria-hidden/>}
     </Button>}
    </figcaption>
   </figure>
  </div>
 </div>;
}

const labels={granted:'已允许','not-granted':'未允许','not-determined':'尚未决定',denied:'未允许',restricted:'系统限制',unknown:'无法确认'};
type Row='accessibility'|'screen';
export function DesktopPermissions(){
 const bridge=window.homerDesktopPermissions;
 const [supported,setSupported]=useState<boolean|null>(bridge?null:false);
 const [states,setStates]=useState<{accessibility:Accessibility;screen:Screen}>({accessibility:'unknown',screen:'unknown'});
 const [busy,setBusy]=useState(false),[notices,setNotices]=useState({accessibility:'',screen:''});
 const active=useRef(false),attempt=useRef(0),pending=useRef(false);
 async function run(kind:'check'|'openSystemSettings',row?:Row){
  if(!bridge||pending.current)return;
  const id=++attempt.current;pending.current=true;setBusy(true);
  const current=()=>active.current&&id===attempt.current;
  if(row)setNotices(old=>({...old,[row]:''}));else setNotices({accessibility:'',screen:''});
  try{
   if(kind==='check'){
    const value=await bridge.check();if(!current())return;
    setSupported(value.supported);
    if(value.supported)setStates({
     accessibility:value.accessibility==='granted'||value.accessibility==='not-granted'?value.accessibility:'unknown',
     screen:['not-determined','denied','granted','restricted'].includes(value.screen)?value.screen:'unknown',
    });
    else setStates({accessibility:'unknown',screen:'unknown'});
   }else{
    const value=await (kind==='openSystemSettings'&&row==='screen'?bridge.openSystemSettings('screen'):bridge[kind]());if(!current())return;
    if('supported'in value&&!value.supported){setSupported(false);setStates({accessibility:'unknown',screen:'unknown'});return;}
    if(!('ok'in value)||value.ok!==true)throw Error('action_failed');
    let notice=value.code==='manual_navigation'?'未能直接打开辅助功能页面，已打开系统设置。请按下方路径手动进入，返回后点击重新检查。':'已请求打开辅助功能设置。如未直达，请按下方路径手动进入，返回后点击重新检查。';
    if(row==='screen')notice=value.code==='manual_navigation'
     ?'未能直接打开屏幕采集页面，已打开系统设置。请按下方路径手动进入，返回后点击重新检查。'
     :'已请求打开屏幕采集设置。如未直达，请按下方路径手动进入，返回后点击重新检查。';
    setNotices(old=>({...old,[row!]:notice}));
   }
  }catch{
   if(!current())return;
   if(kind==='check'){
    setStates({accessibility:'unknown',screen:'unknown'});
    setNotices({accessibility:'检查未完成，请重新检查。',screen:'检查未完成，请重新检查。'});
   }else if(row){
    setStates(old=>({...old,[row]:'unknown'}));
    setNotices(old=>({...old,[row]:'系统设置未能打开，请按下方路径手动进入。'}));
   }
  }finally{if(current()){pending.current=false;setBusy(false);}}
 }
 useEffect(()=>{
  active.current=true;void run('check');
  return()=>{active.current=false;attempt.current++;pending.current=false;};
  // A fresh panel owns one initial check. All subsequent actions require a click.
 },[]);
 return <div className="desktop-permissions desktop-permissions-panel" aria-busy={busy}>
  <h2>本机权限</h2>
  <p className="permission-intro">这里只显示荷马本机应用的权限。开启权限不会自动开始桌面控制，具体操作仍需授权；独立工具的权限需要另行确认。</p>
  {supported===false&&<p className="permission-unavailable" role="status">当前环境不支持权限检查。请在 macOS 桌面版中查看。</p>}
  {([{id:'accessibility',name:'辅助功能',purpose:'用于点击、键入等桌面操作。',path:'辅助功能'},
    {id:'screen',name:'屏幕采集',purpose:'用于一键截取当前窗口，以及桌面操作时查看屏幕。',path:'屏幕与系统音频录制'}] as const).map(row=>{
   const status=states[row.id];
   let advice='';
   if(supported!==false){
    if(status==='unknown')advice='暂时无法确认状态，请重新检查。';
    else if(status==='restricted')advice='受系统限制，请在系统设置中查看。';
    else if(row.id==='screen'&&(status==='denied'||status==='not-determined'))advice='请在系统设置中允许荷马录屏，再回来重新检查。';
    else if(status==='not-granted')advice='未允许时，相关操作可能无法使用。';
   }
   return <section key={row.id} aria-label={row.name}>
    <div className="desktop-permission-heading"><h3>{row.name}</h3><span className={supported===true&&status==='granted'?'is-granted':''} role="status">{supported===false?'不可用':busy&&supported===null?'正在检查…':labels[status]}</span></div>
    <p className="permission-purpose">{row.purpose}</p>
    {advice&&<p className="permission-advice">{advice}</p>}
    {supported!==false&&<div className="desktop-permission-actions">
     {supported===true&&<Button disabled={busy} aria-label={'打开'+row.name+'系统设置'} onClick={()=>void run('openSystemSettings',row.id)}>打开系统设置</Button>}
     <Button className="permission-recheck" disabled={busy} aria-label={'重新检查'+row.name} onClick={()=>void run('check',row.id)}>重新检查</Button>
    </div>}
    {notices[row.id]&&<p className="permission-notice" role="status">{notices[row.id]}</p>}
    {supported!==false&&<p className="desktop-permission-path">系统设置 → 隐私与安全性 → {row.path}（名称可能随系统版本不同）{row.id==='accessibility'&&status!=='granted'&&<>。如果列表中没有荷马，可点击“＋”手动添加。</>}</p>}
   </section>;
  })}
  {supported!==false&&<p className="permission-footer">若系统提示需要重开应用，请重开后重新检查；当前进程可能仍读到旧状态。</p>}
 </div>;
}


const nativeRoleNames={main:'Homer',worker:'Worker'};
const nativeEffortNames:Record<string,string>={none:'无',minimal:'最少',low:'低',medium:'中',high:'高',xhigh:'极高',max:'Max',ultra:'Ultra'};
const nativeSpeedName=(tier:string|null)=>tier==='ultrafast'?'Ultrafast':tier===null?'标准':'Fast';
const sameNativeModels=(a:unknown,b:unknown)=>JSON.stringify(a)===JSON.stringify(b);
function NativeSpeedControl({name,value,tiers,disabled,onChange}:{name:string;value:string|null;tiers:{id:string;name:string}[];disabled:boolean;onChange:(value:string|null)=>void}){
 const label=name+' 速度：'+nativeSpeedName(value),fast=tiers.find(tier=>['priority','fast'].includes(tier.id)),ultra=tiers.some(tier=>tier.id==='ultrafast');
 const icon=value==='ultrafast'?<span className="double-bolt" aria-hidden="true"><Zap size={17}/><Zap size={17}/></span>:<Zap size={19} fill={value?'currentColor':'none'} aria-hidden="true"/>;
 if(!ultra)return <Button type="button" className="speed-button" data-speed={value??'standard'} aria-label={label} aria-pressed={value!==null} disabled={disabled||!fast} title={disabled?label:!fast?'此模型仅支持标准速度':label+'；点击切换为'+(value?'标准':'Fast（更多用量）')} onClick={()=>onChange(value?null:fast!.id)}>{icon}</Button>;
 return <Menu.Root>
  <Menu.Trigger type="button" className="speed-button" data-speed={value??'standard'} aria-label={label} disabled={disabled} title={label+'；选择速度'}>{icon}</Menu.Trigger>
  <Menu.Portal><Menu.Positioner side="bottom" align="end" sideOffset={6} className="desktop-model-speed-positioner"><Menu.Popup className="desktop-model-speed-menu" aria-label={name+' 速度'}>
   <Menu.RadioGroup value={value} onValueChange={onChange}>{[null,...tiers.map(tier=>tier.id)].map(tier=><Menu.RadioItem key={tier??'standard'} value={tier} className="desktop-model-speed-item" closeOnClick><span>{nativeSpeedName(tier)}</span><Menu.RadioItemIndicator><Check size={16}/></Menu.RadioItemIndicator></Menu.RadioItem>)}</Menu.RadioGroup>
  </Menu.Popup></Menu.Positioner></Menu.Portal>
 </Menu.Root>;
}
const customNames={...nativeRoleNames,extract:'记忆提取',consolidate:'记忆整理',review:'自动审批'};
function modelOptions(settings:NativeModelSettings,recommended?:string){
 return (settings.models??[]).map(model=>({id:model.model,name:model.displayName+(model.model===recommended?' · 推荐':''),
  efforts:model.supportedReasoningEfforts.map(option=>({id:option.reasoningEffort,name:nativeEffortNames[option.reasoningEffort]??option.reasoningEffort}))}));
}

function InvalidService({revision,disabled,edit,defer}:{revision:number;disabled?:boolean;edit:()=>void;defer?:()=>void}){
 const [busy,setBusy]=useState(false),[error,setError]=useState('');
 async function reset(){
  setBusy(true);setError('');
  try{
   const bridge=window.homerDesktopAccount!;
   const settings=await bridge.memberModels();
   if(settings.revision!==revision||!settings.custom?.invalid)throw Error('chatgpt_model_source_changed');
   const reply=await bridge.customModel({action:'reset',revision,expected:settings.custom.version});
   if(reply.error)setError(reply.error);
  }catch(e){setError(CHATGPT_MODEL_ERRORS[chatgptModelError(e instanceof Error?e.message:'')]);}
  finally{setBusy(false);}
 }
 return <>
  <h3>自定义服务配置已失效</h3>
  <p className="desktop-model-hint">当前配置无法继续使用。请重新设置自定义服务，或切回会员服务。荷马不会自动切换。</p>
  <div className="custom-recovery-actions">
   <Button className="primary-button" disabled={disabled||busy} onClick={edit}>重新设置</Button>
   <Button disabled={disabled||busy} onClick={()=>void reset()}>切回会员服务</Button>
   <Button disabled={disabled||busy} onClick={defer}>暂不处理</Button>
  </div>
  {error&&<p role="status">{error}</p>}
 </>;
}

export function CustomServiceNotice({revision,later,onAccount,onLater}:{revision:number;later:boolean;onAccount:(edit?:boolean)=>void;onLater:()=>void}){
 return <aside className="model-failure-notice custom-recovery" aria-live="polite">
  <TriangleAlert size={later?18:20} aria-hidden/>
  {later?<><span>自定义服务仍不可用</span><Button onClick={()=>onAccount()}>打开账号设置</Button></>:
   <div className="model-failure-copy"><InvalidService revision={revision} edit={()=>onAccount(true)} defer={onLater}/></div>}
 </aside>;
}

function CustomService({settings,disabled,onSaved,report,reload,notice}:{
 notice:string;
 settings:NativeModelSettings;disabled:boolean;onSaved:(value:NativeModelSettings)=>void;report:(text:string)=>void;reload:()=>void;
}){
 const bridge=window.homerDesktopAccount!,revision=settings.revision!,rows=settings.custom!;
 const recovery=useContext(CustomRecoveryContext);
 const {batch,invalid}=rows,active=batch?rows:undefined;
 const [draft,setDraft]=useState<{url:string;key:string;editing?:boolean}|undefined>(invalid&&recovery.edit?{url:'',key:''}:undefined),[progress,setProgress]=useState('');
 const [failed,setFailed]=useState<string>(),generation=useRef(0);
 const stale=settings.customStale||!!active&&failed===active.version;
 const busy=!!progress,expected=rows.version??'';
 async function cancel(){
  if(busy){
   const id=generation.current;
   const reply=await bridge.customModel({revision,action:'cancel'}).catch(()=>undefined);
   if(id!==generation.current||!reply?.cancelled)return;
  }
  generation.current++;setDraft(undefined);setProgress('');
 }
 useEffect(()=>()=>{generation.current++;void bridge.customModel({revision,action:'cancel'}).catch(()=>{});},[bridge,revision]);
 const reset=!!draft?.editing&&!draft.url;
 let url='';
 try{if(draft?.url)url=customModelUrl(draft.url);}catch{}
 const reuse=!!url&&url===active?.url&&(!active.unavailable||settings.customExpired);
 async function submit(edit?:{use:CustomUse;model:string;effort:string}){
  if(disabled||busy)return;
  const id=++generation.current;
  setProgress(reset||edit?'正在切换…':'正在检测…');report('');
  const timer=setInterval(()=>void bridge.customModel({revision,action:'progress'}).then(r=>{
    if(id!==generation.current)return;
    if(r.progress)setProgress(r.progress);
  }).catch(()=>{}),500);
  try{
   const result=await bridge.customModel({revision,expected,action:reset?'reset':'save',edit,
    ...(!edit&&draft?{url:draft.url,key:draft.key}:{url:active?.url})});
   if(id!==generation.current)return;
   setDraft(undefined);
   if(result.error){if(result.stale)setFailed(active?.version);report(result.error);return;}
   if(result.restarting)return;
   if(!result.settings)throw Error('chatgpt_model_apply_unconfirmed');
   setFailed(undefined);onSaved(result.settings);report(result.summary??'');
  }catch(error){
   if(id!==generation.current)return;
   setDraft(undefined);report(CHATGPT_MODEL_ERRORS[chatgptModelError(error instanceof Error?error.message:'')]);reload();
  }finally{clearInterval(timer);if(id===generation.current){generation.current++;setProgress('');}}
 }
 return <>
  <section className="custom-service">
   {invalid?!draft&&<InvalidService revision={revision} disabled={disabled||busy} edit={()=>setDraft({url:'',key:''})} defer={recovery.defer}/>:
    active?<div className="custom-connection"><span>下方模型统一使用 <strong>{active.url}</strong>
    {!draft&&<Button disabled={disabled||busy} onClick={()=>setDraft({url:active.url!,key:'',editing:true})}>编辑</Button>}</span>
    <span>{stale?'上次结果 · ':''}可用模型 {batch!.available.length}/{settings.models?.length}
     <Button aria-label="刷新可用模型" disabled={disabled||busy||!!draft||active.unavailable&&!settings.customExpired} onClick={()=>void submit()}><RefreshCw size={15}/></Button>
    </span></div>:!draft&&<Button disabled={disabled||busy} onClick={()=>setDraft({url:'',key:''})}>设置自定义服务</Button>}
   {draft&&<div className="custom-model-editor">
    {invalid&&<h3>重新设置自定义服务</h3>}
    <p className="desktop-model-hint">检测和后续调用可能收费。服务可能收到历史消息、附件、工具结果、记忆和待审批操作。请只使用可信服务。</p>
    <label>API 地址<input autoFocus={invalid} placeholder="https://api.example.com/v1" value={draft.url} disabled={busy} onChange={e=>setDraft({url:e.target.value,key:'',editing:draft.editing})}/></label>
    {reset?<p>保存后将切回会员服务</p>:<>
     {url.startsWith('http:')&&<p>HTTP 会明文传输密钥和内容。</p>}
     <label>API Key<input type="password" autoComplete="off" placeholder={reuse?'已保存，留空沿用':invalid?'请重新填写密钥':undefined}
      value={draft.key} disabled={busy} onChange={e=>setDraft({...draft,key:e.target.value})}/></label>
    </>}
    <div className="desktop-permission-actions"><Button className="primary-button" disabled={disabled||busy||!reset&&(!url||!draft.key&&!reuse)} onClick={()=>void submit()}>保存</Button>
     <Button onClick={cancel}>取消</Button></div>
   </div>}
   {busy&&<div role="status">{progress}{!draft&&<Button onClick={cancel}>取消</Button>}</div>}
   {notice&&<p role="status">{notice}</p>}
  </section>
  {active&&customUses.map(use=>{
   const row=rows.choices![use]!,fixed=use==='main'||use==='worker'?undefined:auxiliaryDefaults[use].effort;
   const choices=customChoices(modelOptions(settings).filter(m=>batch!.available.includes(m.id)),fixed,
     (m,effort)=>m.efforts.some(e=>e.id===effort));
   const unconfirmed=fixed&&!choices.some(m=>m.id===row.model&&m.efforts.some(e=>e.id===fixed));
   const select=(model:string,effort?:string)=>{
    const entry=settings.models?.find(m=>m.model===model);if(!entry)return;
    const next=fixed??effort??(entry.supportedReasoningEfforts.some(e=>e.reasoningEffort===row.effort)?row.effort:entry.defaultReasoningEffort);
    if(model!==row.model||next!==row.effort)void submit({use,model,effort:next});
   };
   return <section key={use}><h3>{customNames[use]}{rows.unavailable?<span>不可用</span>:unconfirmed&&<span> {fixed} 未确认</span>}</h3><div className="desktop-model-controls">
    <ModelSelectorRoot models={choices} value={row.model} effort={row.effort} onValueChange={id=>select(id)} onEffortChange={fixed?undefined:effort=>select(row.model,effort)}>
     <ModelSelectorTrigger aria-label={customNames[use]+' 模型'} disabled={disabled||busy||!!draft||stale||rows.unavailable}><ModelSelectorValue placeholder={row.model}/></ModelSelectorTrigger>
     <ModelSelectorContent searchable={false} className="desktop-model-menu"><ModelSelectorList/>{!fixed&&<ModelSelectorEffort label="思考深度"/>}</ModelSelectorContent>
    </ModelSelectorRoot>
   </div></section>;
  })}
 </>;
}

function DesktopModelSettings({member=false,connected,unconfirmed,busy,different,apply}:{member?:boolean;connected:boolean;unconfirmed:boolean;busy:boolean;different:boolean;apply?:(value:ChatGPTModelApplication)=>Promise<AccountState|undefined>}){
 const bridge=window.homerDesktopAccount!;
 const [settings,setSettings]=useState<NativeModelSettings>(),[changes,setChanges]=useState<ChatGPTModelApplication['changes']>({});
 const [reading,setReading]=useState(true),[saving,setSaving]=useState(false),[retry,setRetry]=useState(0),[notice,setNotice]=useState('');
 const [pending,setPending]=useState<ModelRowEdit>();
 const rowId=useId(),focus=useRef<{role:ModelRole;restore:boolean}|null>(null),submitting=useRef(false),accountChanges=useRef(0);
 useEffect(()=>{
  if(busy||reading||saving||!focus.current)return;
  const {role,restore}=focus.current;focus.current=null;
  if(restore||document.activeElement===document.body||document.activeElement?.matches('.desktop-settings-popup'))
   document.getElementById?.(rowId+'-'+role)?.focus();
 },[busy,reading,saving,rowId]);
 useEffect(()=>{
  let live=true,request=0;
  async function read(){
   const id=++request;setReading(true);
   try{
    const next=await (member?bridge.memberModels():bridge.nativeModels());
    if(live&&id===request){
     setSettings(previous=>member?{...next,models:next.models??previous?.models}:next);
    }
   }catch{if(live&&id===request)setSettings(previous=>previous?{...previous,error:'native_models_unconfirmed'}:undefined);}
   finally{if(live&&id===request)setReading(false);}
  }
  if(connected)void read();
  const dispose=bridge.onChange(reason=>{
   if(member){if(connected&&reason==='member-models-changed')void read();return;}
   if(reason==='native-account-changed'||reason==='native-account-disconnected'){
    accountChanges.current++;setSettings(undefined);setChanges({});setPending(undefined);setNotice('');
    if(connected&&reason==='native-account-changed')void read();
    else{request++;setReading(false);}
   }
  });
  return()=>{live=false;request++;dispose();};
 },[bridge,retry,connected,member]);
 if(!connected&&(!unconfirmed||!settings))return null;
 const disabled=!connected||busy||saving||reading||!!settings?.error;
 function inherited(role:ModelRole){
  return settings?.inherited?.[role]??sameNativeModels(settings?.current[role],settings?.defaults[role]);
 }
 function alreadySaved(edit:ModelRowEdit, snapshot:NativeModelSettings){
  return edit.selection===null
   ? snapshot.inherited?.[edit.role]??sameNativeModels(snapshot.current[edit.role],snapshot.defaults[edit.role])
   : snapshot.inherited?.[edit.role]!==true&&sameNativeModels(edit.selection,snapshot.current[edit.role]);
 }
 function valid(edit:ModelRowEdit){
  if(disabled||!settings?.models)return false;
  return edit.selection===null?!!settings.defaults[edit.role]:supportsChatGPTModel(edit.selection,settings.models);
 }
 async function save(edit:ModelRowEdit,adjusted=false){
  if(!settings||!valid(edit)||submitting.current)return;
  submitting.current=true;setSaving(true);setPending(edit);
  focus.current={role:edit.role,restore:edit.selection===null};
  const revision=accountChanges.current;
  const adjustment=adjusted?(member?'已按所选模型调整思考深度。':'已按所选模型调整思考深度或速度。'):'';
  setNotice(adjustment);
  try{
   if(member){
    if(settings.revision===undefined)throw Error('chatgpt_model_source_changed');
    setSettings(await bridge.applyMemberModel({revision:settings.revision,edit}));
   }else{
    if(settings.revision===undefined)throw Error('chatgpt_model_source_changed');
    const result=await apply?.({revision:settings.revision,changes:{[edit.role]:edit.selection}});
    if(revision!==accountChanges.current)return;
    setRetry(value=>value+1);
    if(!result)return;
    const selected=edit.selection??settings.defaults[edit.role];
    setSettings(current=>current?{...current,current:{...current.current,[edit.role]:selected},
     inherited:{main:current.inherited?.main??false,worker:current.inherited?.worker??false,[edit.role]:edit.selection===null}}:current);
   }
   setPending(undefined);
   setNotice(adjustment+(edit.selection===null?nativeRoleNames[edit.role]+' 已恢复默认。':'')+'已保存，下一轮生效。');
  }catch(error){
   if(revision!==accountChanges.current)return;
   const code=chatgptModelError(error instanceof Error?error.message:'');
   setNotice(CHATGPT_MODEL_ERRORS[code]);
   setRetry(value=>value+1);
  }finally{submitting.current=false;setSaving(false);}
 }
 function change(role:ModelRole,selection:ChatGPTModelConfig|null,adjusted=false){
  if(!settings||disabled)return;
  if(different){
   setChanges({...changes,[role]:selection});
   setNotice(adjusted?'已按所选模型调整思考深度或速度，请核对后应用。':'');
   if(!selection)document.getElementById?.(rowId+'-'+role)?.focus();
  }else void save({role,selection},adjusted);
 }
 if(!settings)return <div className="desktop-chatgpt-models"><p role="status">{reading?'正在读取模型列表…':'模型列表读取失败。'}</p>{!reading&&<Button onClick={()=>setRetry(value=>value+1)}>重试模型列表</Button>}</div>;
 const models=modelOptions(settings);
 const custom=member&&typeof bridge.customModel==='function'?settings.custom:undefined;
 const unsaved=pending&&!alreadySaved(pending,settings)?pending:undefined;
 const shownNotice=pending&&!unsaved&&!reading&&!saving&&!settings.error&&notice===CHATGPT_MODEL_ERRORS.chatgpt_model_apply_unconfirmed
  ?'已保存，下一轮生效。':notice;
 const validDraft=different&&settings.revision!==undefined&&!!settings.models?.length&&!disabled;
 return <div className="desktop-chatgpt-models" aria-busy={reading||saving}>
  {custom&&<CustomService notice={shownNotice} settings={settings} disabled={disabled} report={setNotice} onSaved={setSettings} reload={()=>setRetry(x=>x+1)}/>}
  {!custom?.invalid&&!custom?.batch&&(['main','worker'] as const).map(role=>{
   const edit=different?changes[role]:unsaved?.role===role?unsaved.selection:undefined;

   const selected=edit===undefined?settings.current[role]:edit??settings.defaults[role];
   const model=settings.models?.find(model=>model.model===selected?.model);
   const defaultRow=edit===undefined?inherited(role):edit===null;
   const name=nativeRoleNames[role],restore='恢复 '+name+' 默认配置';
   const unavailable=settings.unavailable?.includes(role)&&sameNativeModels(selected,settings.current[role]);
   function chooseModel(id:string){
    const next=settings?.models?.find(entry=>entry.model===id);if(!next)return;
    const effort=selected&&next.supportedReasoningEfforts.some(option=>option.reasoningEffort===selected.effort)?selected.effort:next.defaultReasoningEffort;
    const serviceTier=selected&&next.serviceTiers.some(tier=>tier.id===selected.serviceTier)?selected.serviceTier:null;
    change(role,{model:id,effort,serviceTier},!!selected&&(effort!==selected.effort||serviceTier!==selected.serviceTier));
   }
   return <section key={role} aria-labelledby={rowId+'-label-'+role}>
    <h3 id={rowId+'-label-'+role}>{name}{defaultRow?(selected&&<span>默认</span>):<Button className="desktop-model-restore" type="button" disabled={disabled||!settings.defaults[role]} aria-label={restore} title={restore} onClick={()=>change(role,null)}><RotateCcw size={14} aria-hidden="true"/></Button>}</h3>
    <div className="desktop-model-controls"><ModelSelectorRoot models={models} value={selected?.model??''} effort={selected?.effort} onValueChange={chooseModel} onEffortChange={effort=>{if(selected)change(role,{...selected,effort});}}>
     <ModelSelectorTrigger id={rowId+'-'+role} aria-label={name+' 模型'} disabled={disabled}><ModelSelectorValue placeholder={selected?.model??'选择模型'}/></ModelSelectorTrigger>
     <ModelSelectorContent searchable={false} className="desktop-model-menu">
      <ModelSelectorList/>
      <ModelSelectorEffort label="思考深度"/>
     </ModelSelectorContent>
    </ModelSelectorRoot>{!member&&selected&&<NativeSpeedControl name={name} value={selected.serviceTier} tiers={model?.serviceTiers??[]} disabled={disabled||!model} onChange={serviceTier=>change(role,{...selected,serviceTier})}/>}</div>
    {!different&&settings.models&&!settings.error&&!reading&&(unavailable||!selected||!supportsChatGPTModel(selected,settings.models))&&<p role="status">{name} 的当前配置不可用，请重新选择。</p>}
   </section>;
  })}
  {settings.error&&<p role="status">模型列表暂时无法确认。<Button disabled={!connected||busy||saving||reading} onClick={()=>setRetry(value=>value+1)}>重试模型列表</Button></p>}
  {!custom?.invalid&&<p className="desktop-model-hint">{custom?.batch?'修改后需重启。':different?'切换来源后生效。':'分别配置，下一轮生效，不打断当前任务。'}{member?'会员服务消耗积分，自定义模型由所选服务计费。':'闪电调整速度，加速会消耗更多用量。'}</p>}
  {custom?.batch&&<section className="member-media"><h3>会员媒体</h3>
   <p>图片<span>gpt-image-2.5-sunburst · gpt-image-2.5-flare</span></p>
   <p>视频<span>wan3.0-video</span></p><p>语音<span>homer-tts</span></p>
  </section>}
  {(different||unsaved)&&<div className="desktop-permission-actions">
   {different?<Button type="button" className="primary-button" onClick={()=>{if(validDraft)void apply?.({revision:settings.revision!,changes});}} disabled={!validDraft}>应用并重启</Button>:
   unsaved&&<Button type="button" className="primary-button" onClick={()=>void save(unsaved)} disabled={!valid(unsaved)}>重试保存</Button>}
  </div>}
  {!custom&&shownNotice&&<p role="status">{shownNotice}</p>}
 </div>;
}

function DesktopCodexUsage(){
 const bridge=window.homerDesktopAccount;
 const [usage,setUsage]=useState<NativeUsageSnapshot|null>();
 useEffect(()=>{
  if(!bridge?.nativeUsage)return;
  let request=0;
  const read=async()=>{
   const id=++request;
   setUsage(undefined);
   try{const result=await bridge.nativeUsage();if(id===request)setUsage(result);}
   catch{if(id===request)setUsage(null);}
  };
  const dispose=bridge.onChange(reason=>{
   if(reason==='native-account-changed')void read();
   if(reason==='native-account-disconnected'){request++;setUsage(null);}
  });
  void read();
  return()=>{request++;dispose();};
 },[bridge]);
 if(!bridge?.nativeUsage)return null;
 const credits=usage?.credits;
 return <div className="desktop-codex-usage" role="status" aria-label="Codex 套餐用量">
  {usage?.windows.length?usage.windows.map(({windowDurationMins,remainingPercent,resetsAt},index)=><p key={index}>
   {windowDurationMins===300?'5 小时额度':windowDurationMins===10080?'周额度':windowDurationMins?`${windowDurationMins} 分钟额度`:'额度周期'}
   {' · 剩余 '}<strong>{remainingPercent}%</strong>{' · '}
   {resetsAt?new Date(resetsAt*1000).toLocaleString(undefined,{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})+' 重置':'重置时间未知'}
  </p>):<p>{usage===undefined?'正在读取额度…':usage===null?'暂时无法读取额度':'暂无额度数据'}</p>}
  {usage&&<p>{'积分 · '}{credits?.unlimited===true?'不限量':credits?.balance!=null?<>剩余 <strong>{accountCreditFormat.format(credits.balance as `${number}`)}</strong></>:credits?.hasCredits===false&&credits.unlimited===false?'无可用积分':'余额未知'}</p>}
 </div>;
}

export function DesktopAccount({onboarding=false}:{onboarding?:boolean}={}){
 const bridge=window.homerDesktopAccount;
 const {state,busy,notice,run}=useDesktopAccount();

 const [source,setSource]=useState<'chatgpt'|'website'>();
 const selectedSource=source??(!onboarding&&state?.source==='codex'?'chatgpt':'website');
 const error=(value?:string)=>value?(accountErrors[value]??'状态未能确认，请联系维护方。'):'';
 const connected=state?.active==='website',saved=state?.connection==='website';
 const expired=(connected||saved)&&(state?.error==='TOKEN_UNAVAILABLE'||state?.walletError==='TOKEN_UNAVAILABLE'||!!state?.wallet?.expiresAt&&state.wallet.expiresAt<=Date.now()/1000);
 const native=state?.native;
 const nativeLabel=state?.nativeError?'状态未确认':!native?'状态未确认':native.connected?'已登录':native.account==='other'?'API Key 登录':native.pending?'登录待完成':({cancelled:'登录已取消',failed:'登录失败',timed_out:'登录已超时',cancel_unconfirmed:'取消结果待确认',unconfirmed:'授权结果待确认'}[native.phase]??(native.account==='none'?'未登录':'状态未确认'));
 const websiteStatus=!state?'正在读取…':state.pending?'请在浏览器完成登录。':expired?'登录已失效':state.needsRestart?(connected?'配置已更新，重启后生效。':'登录信息已保存，重启后生效。'):!connected&&saved?'登录信息已保存，应用后生效。':!connected?'未登录':'';
 const viewingCodex=selectedSource==='chatgpt',different=!!state&&(state.source==='codex')!==viewingCodex;
 const walletKnown=!!state?.wallet&&!state.stale&&!state.walletError&&!expired;
 const sourceEntry=<Button className="desktop-account-source-entry" disabled={!state} onClick={()=>setSource(viewingCodex?'website':'chatgpt')}>
     {viewingCodex?<img src={homerLogo} alt="" width={16} height={16}/>:<svg viewBox="130 210 300 300" width={16} height={16} aria-hidden="true"><path fill="currentColor" d="M249.176 323.434V298.276C249.176 296.158 249.971 294.569 251.825 293.509L302.406 264.381C309.29 260.409 317.5 258.555 325.973 258.555C357.75 258.555 377.877 283.185 377.877 309.399C377.877 311.253 377.877 313.371 377.611 315.49L325.178 284.771C322.001 282.919 318.822 282.919 315.645 284.771L249.176 323.434ZM367.283 421.415V361.301C367.283 357.592 365.694 354.945 362.516 353.092L296.048 314.43L317.763 301.982C319.617 300.925 321.206 300.925 323.058 301.982L373.639 331.112C388.205 339.586 398.003 357.592 398.003 375.069C398.003 395.195 386.087 413.733 367.283 421.412V421.415ZM233.553 368.452L211.838 355.742C209.986 354.684 209.19 353.095 209.19 350.975V292.718C209.19 264.383 230.905 242.932 260.301 242.932C271.423 242.932 281.748 246.641 290.49 253.26L238.321 283.449C235.146 285.303 233.555 287.951 233.555 291.659V368.455L233.553 368.452ZM280.292 395.462L249.176 377.985V340.913L280.292 323.436L311.407 340.913V377.985L280.292 395.462ZM300.286 475.968C289.163 475.968 278.837 472.259 270.097 465.64L322.264 435.449C325.441 433.597 327.03 430.949 327.03 427.239V350.445L349.011 363.155C350.865 364.213 351.66 365.802 351.66 367.922V426.179C351.66 454.514 329.679 475.965 300.286 475.965V475.968ZM237.525 416.915L186.944 387.785C172.378 379.31 162.582 361.305 162.582 343.827C162.582 323.436 174.763 305.164 193.563 297.485V357.861C193.563 361.571 195.154 364.217 198.33 366.071L264.535 404.467L242.82 416.915C240.967 417.972 239.377 417.972 237.525 416.915ZM234.614 460.343C204.689 460.343 182.71 437.833 182.71 410.028C182.71 407.91 182.976 405.792 183.238 403.672L235.405 433.863C238.582 435.715 241.763 435.715 244.938 433.863L311.407 395.466V420.622C311.407 422.742 310.612 424.331 308.758 425.389L258.179 454.519C251.293 458.491 243.083 460.343 234.611 460.343H234.614ZM300.286 491.854C332.329 491.854 359.073 469.082 365.167 438.892C394.825 431.211 413.892 403.406 413.892 375.073C413.892 356.535 405.948 338.529 391.648 325.552C392.972 319.991 393.766 314.43 393.766 308.87C393.766 271.003 363.048 242.666 327.562 242.666C320.413 242.666 313.528 243.723 306.644 246.109C294.725 234.457 278.307 227.042 260.301 227.042C228.258 227.042 201.513 249.815 195.42 280.004C165.761 287.685 146.694 315.49 146.694 343.824C146.694 362.362 154.638 380.368 168.938 393.344C167.613 398.906 166.819 404.467 166.819 410.027C166.819 447.894 197.538 476.231 233.024 476.231C240.172 476.231 247.058 475.173 253.943 472.788C265.859 484.441 282.278 491.854 300.286 491.854Z"/></svg>}
     {viewingCodex?'荷马会员':'改用 ChatGPT 套餐'}
    </Button>;
 return <div className={'desktop-permissions desktop-account'+(onboarding?' desktop-account-onboarding':'')} aria-busy={busy}>
  {!bridge||state?.supported===false?<p role="status">此入口仅适用于日常 Homer 桌面版。</p>:<>
   {onboarding&&<header className="desktop-account-welcome"><img src={homerLogo} alt="" width={64} height={64}/><h1>欢迎使用荷马</h1><p>连接一个模型服务，开始和荷马一起做事。</p></header>}
   <div className="desktop-account-page-heading"><h2>{viewingCodex?'ChatGPT 套餐':onboarding?'荷马会员服务':'荷马模型服务'}</h2>{!onboarding&&sourceEntry}</div>
   <div className="desktop-account-detail">
    {onboarding&&!viewingCodex&&<p>登录荷马账号，使用积分调用模型。</p>}
    {viewingCodex?<>
     <p role="status">{nativeLabel}</p><p>通过 Codex 使用 ChatGPT 登录，荷马不收取模型费用。</p>
     {!onboarding&&native?.connected&&!state?.nativeError&&<DesktopCodexUsage/>}
     {native?.account==='other'&&<p>当前使用 API Key，不能作为 ChatGPT 套餐登录；请在原 Codex 环境中处理。</p>}
     {native?.pending&&<p>请在系统浏览器完成 Codex 登录，然后返回荷马。</p>}
     {state?.nativeError&&<p role="status">{state.nativeError}</p>}
     <div className="desktop-permission-actions">
      {native?.pending?<><Button disabled={busy||!native.canReopen} onClick={()=>void run('nativeReopen')}>重新打开 Codex 登录页面</Button><Button disabled={busy} onClick={()=>void run('nativeCancel')}>取消 Codex 登录</Button></>:native?.account==='none'&&<Button className="primary-button" disabled={busy} onClick={()=>void run('nativeConnect')}>通过 Codex 登录</Button>}
      {state&&(nativeLabel==='状态未确认'||native?.phase==='unconfirmed'||native?.phase==='cancel_unconfirmed')&&<Button disabled={busy} onClick={()=>void run('state')}>重新检查 Codex 登录</Button>}
     </div>
     {onboarding&&!different&&native?.connected&&!state?.nativeError&&<p role="status">正在加载主会话…</p>}
     {!onboarding&&<DesktopModelSettings connected={!!native?.connected&&!state?.nativeError} unconfirmed={!native||!!state?.nativeError||native.account==='unknown'} busy={busy} different={different} apply={roles=>run('applyCodex',roles)}/>}
    </>:<>
     {websiteStatus&&<p role="status">{websiteStatus}</p>}
     {state&&!state.configured&&<p role="status">{error('CONFIGURATION_REQUIRED')}</p>}
     {state?.error&&<p role="status">{error(state.error)}</p>}
     {state?.pending?<div className="desktop-permission-actions"><Button disabled={busy||!state.canReopen} onClick={()=>void run('reopen')}>重新打开登录页面</Button><Button disabled={busy} onClick={()=>void run('cancel')}>取消</Button></div>:<>
      {state&&!state.needsRestart&&(!connected&&!saved||expired)&&<div className="desktop-permission-actions"><Button className="primary-button" disabled={busy||!state.configured} onClick={()=>void run('connect')}>{expired||state.error&&state.error!=='CONNECTION_CANCELLED'?'重新登录':onboarding?'登录荷马':'登录'}</Button></div>}
      {state?.needsRestart&&!different&&<div className="desktop-permission-actions"><Button className="primary-button" disabled={busy} onClick={()=>void run('restart')}>重启并应用</Button></div>}
     </>}
     {!onboarding&&(connected||state?.source==='codex'&&saved)&&<section aria-label="可用积分">
      <div className="member-balance"><p><span>可用积分</span><strong>{state?.wallet?`${accountCreditFormat.format(state.wallet.available)} ${state.wallet.unit}`:'未知'}</strong></p>
       <Button className="primary-button" disabled={busy||!state?.configured} onClick={()=>void run('openWebsite')}>购买积分</Button>
       {!state?.pending&&<Button disabled={busy} onClick={()=>void run('disconnect')}>退出登录</Button>}
      </div>
      {(!walletKnown||state?.wallet?.available===0)&&<Button disabled={busy} onClick={()=>void run('refresh')}>{walletKnown?'我已购买，刷新状态':'重新检查积分'}</Button>}
      {state?.updatedAt&&<p>{state.stale||state.walletError?'上次记录':'更新时间'}：{new Date(state.updatedAt).toLocaleString()}</p>}
      {state?.walletError&&<p role="status">{error(state.walletError)}</p>}
      {walletKnown&&state?.wallet?.available===0&&<p role="status">购买积分后即可开始使用会员服务。</p>}
      {!walletKnown&&<p role="status">暂时无法确认可用积分，请重新检查。</p>}
     </section>}
     {!onboarding&&connected&&!different&&typeof bridge.memberModels==='function'&&<DesktopModelSettings key={state?.memberRevision} member connected={!expired&&!state?.pending&&!state?.needsRestart} unconfirmed busy={busy} different={false}/>}
    </>}
    {different&&<div className="desktop-account-apply">
     <p>当前使用{state?.source==='codex'?'ChatGPT 套餐':'荷马模型服务'}。停止当前工作后切换，重启后继续原对话。</p>
     {(viewingCodex?onboarding&&native?.connected&&!state?.nativeError:saved&&!expired&&state?.websiteReady!==false&&!state?.pending)&&<Button className="primary-button" disabled={busy} onClick={()=>void run(viewingCodex?'applyCodex':'applyWebsite')}>应用并重启</Button>}
    </div>}
   </div>
   {onboarding&&<>{sourceEntry}<p className="desktop-account-hint">之后可以在设置中查看账号或切换服务。</p></>}
   {!onboarding&&!viewingCodex&&saved&&!connected&&state?.source!=='codex'&&!state?.pending&&<div className="desktop-account-footer"><Button disabled={busy} onClick={()=>void run('disconnect')}>退出登录</Button></div>}
  </>}
  {notice&&<p role="status">{notice}</p>}
  {onboarding&&notice&&<Button disabled={busy} onClick={()=>void run('state')}>重新检查账号</Button>}
 </div>;
}


function currentHomerWallet(state?:AccountState){
 const wallet=state?.wallet;
 return state?.supported&&state.configured&&state.source==='website'&&state.active==='website'&&wallet&&!state.stale&&!state.walletError&&state.error!=='TOKEN_UNAVAILABLE'&&!(wallet.expiresAt&&wallet.expiresAt<=Date.now()/1000)?wallet:undefined;
}

export function ModelFailureNotice({failure,onAccount,onDismiss}:{failure?:NonNullable<WebState['modelFailure']>;onAccount?:()=>void;onDismiss?:()=>void}){
 const bridge=window.homerDesktopAccount;
 const {state,busy,notice,run}=useDesktopAccount({currentSourceOnly:true});
 const [dismissed,setDismissed]=useState<string>(),[lowSeen,setLowSeen]=useState(false);
 const active=state?.supported&&state.configured&&state.source==='website'&&state.active==='website';
 const expired=!!state?.wallet?.expiresAt&&state.wallet.expiresAt<=Date.now()/1000||state?.walletError==='TOKEN_UNAVAILABLE'||state?.error==='TOKEN_UNAVAILABLE';
 const currentWallet=currentHomerWallet(state),known=!!currentWallet;
 const low=known&&currentWallet.unit==='积分'&&currentWallet.available<=10;
 useEffect(()=>{
  if(!active||known&&!low)setLowSeen(false);
  else if(low)setLowSeen(true);
 },[active,known,low]);
 const current=failure?.messageId===dismissed?undefined:failure;
 const quota=current?.code==='engine_quota_insufficient'||!current&&active&&(low||lowSeen);
 const rate=current?.code==='engine_rate_limited',auth=current?.code==='engine_authentication_failed',unconfirmed=current?.code==='engine_account_status_unconfirmed',unavailable=current?.code==='engine_model_unavailable',catalog=current?.code==='engine_model_catalog_unconfirmed';
 const website=quota&&(current?current.source==='website':active);
 const wallet=website?currentWallet:undefined;
 const zero=wallet?.available===0;
 let title=quota?'额度不足':rate?'请求受到限流，本次未能继续':auth?'账号连接未通过验证':unconfirmed?'账号状态未能确认':unavailable?'该轮的模型配置不可用':catalog?'模型列表暂时无法确认':'本次请求未能完成';
 let description=quota?'当前额度不足以继续本次请求。':rate?'请稍后再发起请求。恢复时间暂未提供，荷马不会自动重试。':auth?'当前模型服务未通过认证，请检查账号连接后重新发送消息。':unconfirmed?'未能核实账号状态，请检查连接与额度后重新发送消息。':unavailable?'请在账号设置中重新选择模型、思考深度或速度，再发送消息。':catalog?'请在账号设置中重试读取模型列表，再发送消息。':'原因暂无法确认。请先核对已有结果，再决定下一步。';
 const contextLimit=current?.code==='custom_model_context_exceeded';
 if(contextLimit){
  title='自定义服务报告上下文超限';
  description='对话已保留。请在账号设置中切回原服务，或选择支持更长上下文的模型。核对已有结果后再继续。';
 }
 if(current?.code==='custom_model_request_failed'){
  title='自定义模型请求未能完成';
  description='请核对自定义服务和密钥，刷新可用模型。荷马没有改用会员模型重发。';
 }
 if(website){
  title=zero?'积分已用完':current?'额度不足':wallet?'积分余额较低':'积分状态待确认';
  if(expired)description='登录凭据已失效，请查看账号与额度并重新登录。';
  else if(!wallet)description=current?'本次请求因额度不足未能完成，剩余积分暂时无法确认，请刷新余额。':'剩余积分暂时无法确认，请刷新余额或查看账号与额度。';
  else if(zero)description='新的会员服务请求将无法继续；已保存的对话和成果仍可查看。购买积分后，请刷新余额再继续。';
  else description=current?'当前额度不足以继续本次请求，请购买积分后重新发送。':'积分用完后，新的会员服务请求将无法继续。建议及时购买，避免工作中断。';
 }
 async function refresh(){
  const wallet=currentHomerWallet(await run('refresh'));
  if(wallet?.unit==='积分'&&wallet.available>10)setDismissed(failure?.messageId);
 }
 if(!current&&!quota)return null;
 return <section className={'model-failure-notice'+(quota?' model-failure-notice-quota':'')} aria-label={quota?(website?'积分余额提醒':'额度不足提醒'):rate?'请求限流提醒':'请求失败提醒'}>
  <div className="model-failure-copy"><div role="status">
   <div className="model-failure-heading"><h2>{title}</h2>{website&&<p className="model-failure-balance">{wallet&&wallet.unit!=='积分'?'剩余额度':'剩余积分'}：<strong>{wallet?`${wallet.available.toLocaleString(undefined,{maximumFractionDigits:6})} ${wallet.unit}`:'暂时无法确认'}</strong></p>}</div>
   <p>{description}</p>
  </div>
   {(quota||auth||unconfirmed||unavailable||contextLimit)&&(bridge||onAccount)&&<div className="model-failure-actions">
    {onAccount&&<Button className="model-failure-account" onClick={onAccount}>{unavailable||contextLimit?'打开账号设置':'查看账号与额度'}</Button>}
    {website&&bridge&&!expired&&<Button className="primary-button" disabled={busy||state?.configured===false} aria-busy={busy} onClick={()=>void run('openWebsite')}>购买积分</Button>}
    {website&&bridge&&<Button disabled={busy} aria-busy={busy} onClick={()=>void refresh()}>刷新余额</Button>}
   </div>}
   {quota&&notice&&<p role="status">{notice}</p>}
  </div>
  {!quota&&<Button className="model-failure-close" aria-label={'关闭'+(rate?'请求限流':'请求失败')+'提醒'} onClick={()=>{setDismissed(current!.messageId);onDismiss?.();}}><X size={16}/></Button>}
 </section>;
}
