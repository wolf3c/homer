const {contextBridge,ipcRenderer,webUtils}=require('electron');

if(process.isMainFrame===true){
 let activatedTarget;
 function recordPreviewTarget(event,selector){
  if(!event.isTrusted||event.metaKey||event.ctrlKey||event.shiftKey||event.altKey)return;
  activatedTarget=undefined;
  const trigger=event.target instanceof Element?event.target.closest(selector):null;
  if(!trigger)return;
  const messageId=trigger.dataset.previewMessage??trigger.closest('[data-conversation-message]')?.dataset.conversationMessage;
  const raw=trigger.dataset.previewTarget;
  const destination=raw&&/^https?:/i.test(raw)&&trigger.tagName==='A'?trigger.href:raw;
  const target={messageId,destination};
  activatedTarget=target;
  setTimeout(()=>{if(activatedTarget===target)activatedTarget=undefined;},5000);
 }
 document.addEventListener('click',event=>{
  if(event.button===0)recordPreviewTarget(event,'[data-preview-target]');
 },true);
 document.addEventListener('keydown',event=>{
  if(event.key==='Enter'&&!event.repeat)recordPreviewTarget(event,'[data-message-skill][data-preview-target]');
 },true);
 function userTarget(source,target){
  return navigator.userActivation.isActive&&!!activatedTarget&&
   activatedTarget.messageId===(source?.messageId??source?.requestId)&&activatedTarget.destination===target;
 }
 contextBridge.exposeInMainWorld('homerElicitationLink',{
  confirm:(ticket,address)=>navigator.userActivation.isActive
   ?ipcRenderer.invoke('homer:elicitation-link','confirm',ticket,address):Promise.resolve(false),
  open:(ticket,address)=>ipcRenderer.invoke('homer:elicitation-link','open',ticket,address),
 });
 contextBridge.exposeInMainWorld('homerBrowserPreview',{
  platform:process.platform,
  file:input=>{
   const active=userTarget(input?.source,input?.source?.destination);
   if(!active&&!input?.page&&!input?.navigation&&input?.source?.kind!=='attachment')
    return Promise.reject(new Error('preview_user_action_required'));
   return ipcRenderer.invoke('homer:preview:file',active?{...input,navigation:undefined}:input);
  },
  cancelFile:id=>ipcRenderer.invoke('homer:preview:cancel-file',id),
  fileLink:input=>{
   if(input?.page)return ipcRenderer.invoke('homer:preview:file-link',input);
   if(!userTarget(input?.source,input?.href))return Promise.reject(new Error('preview_user_action_required'));
   const activation=activatedTarget;
   return ipcRenderer.invoke('homer:preview:file-link',input).then(result=>{
    if(activatedTarget===activation&&result?.destination){
     activation.messageId=result.messageId;activation.destination=result.destination;
    }
    return result;
   });
  },
  openWeb:input=>input?.origin||userTarget(input?.source,input?.url??input?.source?.url)
   ?ipcRenderer.invoke('homer:preview:open-web',input):Promise.reject(new Error('preview_user_action_required')),
  openHome:input=>navigator.userActivation.isActive
   ?ipcRenderer.invoke('homer:preview:open-home',input):Promise.reject(new Error('preview_user_action_required')),
  more:input=>navigator.userActivation.isActive&&
   (!(input?.action==='reveal'&&!input.page&&input.localIdentity?.directory===true)||userTarget(input.file,input.file?.destination))
   ?ipcRenderer.invoke('homer:preview:more',input):Promise.reject(new Error('preview_user_action_required')),
  onCloseCurrent:callback=>{
   const listener=()=>{if(callback()==='hide')void ipcRenderer.invoke('homer:preview:hide-window').catch(()=>{});};
   ipcRenderer.on('homer:preview:close-current',listener);
   return()=>ipcRenderer.removeListener('homer:preview:close-current',listener);
  },
  onNativePointer:callback=>{const listener=(_event,id)=>callback(id);ipcRenderer.on('homer:preview:native-pointer',listener);return()=>ipcRenderer.removeListener('homer:preview:native-pointer',listener);},
  ...Object.fromEntries(['list','present','control','annotations','reply'].map(name=>[name,input=>name==='control'&&input?.action==='render'&&!navigator.userActivation.isActive
   ?Promise.reject(new Error('preview_user_action_required')):ipcRenderer.invoke('homer:preview:'+name,input)])),
  locationGrants:()=>ipcRenderer.invoke('homer:preview:location-grants'),
  revokeLocation:key=>ipcRenderer.invoke('homer:preview:revoke-location',key),
  onChanged:callback=>{const listener=()=>callback();ipcRenderer.on('homer:preview:changed',listener);return()=>ipcRenderer.removeListener('homer:preview:changed',listener);},
  onAnnotation:callback=>{const listener=(_,value)=>callback(value);ipcRenderer.on('homer:preview:annotation',listener);return()=>ipcRenderer.removeListener('homer:preview:annotation',listener);},
  onShow:callback=>{const listener=(_,page,origin)=>callback(page,origin);ipcRenderer.on('homer:preview:show',listener);return()=>ipcRenderer.removeListener('homer:preview:show',listener);},
  onLink:callback=>{const listener=(_,link)=>callback(link);ipcRenderer.on('homer:preview:link',listener);return()=>ipcRenderer.removeListener('homer:preview:link',listener);},
 });
 if(process.platform==='darwin'||process.platform==='win32')contextBridge.exposeInMainWorld('homerDesktopCapture',{
  ...(process.platform==='win32'?{platform:'win32'}:{}),
  setReady:(...args)=>ipcRenderer.invoke('homer:capture:ready',...args),
  acceptDraft:id=>ipcRenderer.invoke('homer:capture:accept-draft',id),
  getShortcut:(...args)=>ipcRenderer.invoke('homer:capture:shortcut-state',...args),
  setShortcut:(...args)=>ipcRenderer.invoke('homer:capture:shortcut-set',...args),
  onResult:callback=>{
   if(typeof callback!=='function')throw new TypeError('desktop_capture_callback');
   const listener=(_event,scope,result)=>callback(scope,result);
   ipcRenderer.on('homer:capture:result',listener);
   return ()=>ipcRenderer.removeListener('homer:capture:result',listener);
  },
 });
 const invoke=(channel,args)=>args.length
  ?Promise.reject(new Error('desktop_permissions_arguments'))
  :ipcRenderer.invoke(channel);
 if(process.platform!=='linux')contextBridge.exposeInMainWorld('homerDesktopPower',{
  state:(...args)=>invoke('homer:power:state',args),
  update:(...args)=>args.length===1?ipcRenderer.invoke('homer:power:update',args[0]):Promise.reject(new Error('desktop_power_arguments')),
  authorize:(...args)=>invoke('homer:power:authorize',args),
  ...(process.platform==='darwin'?{openSettings:(...args)=>invoke('homer:power:open-settings',args)}:{}),
  onChanged:callback=>{
   if(typeof callback!=='function')throw new TypeError('desktop_power_callback');
   const listener=()=>callback();ipcRenderer.on('homer:power:changed',listener);
   return ()=>ipcRenderer.removeListener('homer:power:changed',listener);
  },
 });
 contextBridge.exposeInMainWorld('homerDesktopPermissions',{
  check:(...args)=>invoke('homer:desktop-permissions:check',args),
  promptAccessibility:(...args)=>invoke('homer:desktop-permissions:prompt-accessibility',args),
  openSystemSettings:(...args)=>args.length===1&&['screen','location'].includes(args[0])
   ?ipcRenderer.invoke('homer:desktop-permissions:open-system-settings',args[0])
   :invoke('homer:desktop-permissions:open-system-settings',args),
 });
 contextBridge.exposeInMainWorld('homerDesktopFiles',{
  select:input=>ipcRenderer.invoke('homer:files:select',input),
  addPreview:(input,page)=>ipcRenderer.invoke('homer:files:select',input,undefined,page),
  drop:(files,input)=>{
   const paths=files.map(file=>webUtils.getPathForFile(file));
   if(paths.every(Boolean))return ipcRenderer.invoke('homer:files:select',input,paths);
  },
 });
 contextBridge.exposeInMainWorld('homerMainDraft',{
  read:thread=>ipcRenderer.invoke('homer:main-draft:read',thread),
  write:(thread,changes)=>ipcRenderer.invoke('homer:main-draft:write',thread,changes),
 });
 contextBridge.exposeInMainWorld('homerDesktopAccount',{
  ...Object.fromEntries(['state','connect','cancel','reopen','refresh','openWebsite','disconnect','restart','nativeConnect','nativeCancel','nativeReopen','nativeModels','memberModels','nativeUsage','applyWebsite'].map(name=>[name,(...args)=>invoke('homer:account:'+name,args)])),
  ...Object.fromEntries(['applyCodex','applyMemberModel','dismissNotice','customModel'].map(name=>[name,(...args)=>args.length<=1?ipcRenderer.invoke('homer:account:'+name,...args):Promise.reject(new Error('desktop_permissions_arguments'))])),
  onChange:callback=>{
   if(typeof callback!=='function')throw new TypeError('desktop_account_callback');
   const listener=(_event,reason)=>callback(reason);ipcRenderer.on('homer:account:changed',listener);
   let active=true;return()=>{if(!active)return;active=false;ipcRenderer.removeListener('homer:account:changed',listener);};
  },
 });
 if(process.platform!=='linux')contextBridge.exposeInMainWorld('homerDesktopUpdate',{
  ...Object.fromEntries(['state','check'].map(name=>[name,(...args)=>invoke('homer:update:'+name,args)])),
  ...Object.fromEntries(['dismiss','restart'].map(name=>[name,(...args)=>args.length===1&&typeof args[0]==='string'&&/^\d+\.\d+\.\d+$/.test(args[0])
   ?ipcRenderer.invoke('homer:update:'+name,args[0]):Promise.reject(new Error('desktop_permissions_arguments'))])),
  onChange:callback=>{
   if(typeof callback!=='function')throw new TypeError('desktop_update_callback');
   const listener=()=>callback();ipcRenderer.on('homer:update:changed',listener);
   let active=true;return()=>{if(!active)return;active=false;ipcRenderer.removeListener('homer:update:changed',listener);};
  },
 });
 contextBridge.exposeInMainWorld('homerDesktopFeatureTour',{
  pending:(...args)=>invoke('homer:feature-tour:pending',args),
  dismiss:(...args)=>invoke('homer:feature-tour:dismiss',args),
 });
 contextBridge.exposeInMainWorld('homerDesktopChatApps',Object.fromEntries(
  ['state','health','start','code','confirm','cancel','remove','apply']
   .map(action=>[action,input=>ipcRenderer.invoke('homer:chat-apps',action,input)]),
 ));
 contextBridge.exposeInMainWorld('homerDesktopNotifications',{
  preferences:()=>ipcRenderer.invoke('homer:notification','preferences'),
  set:(key,value)=>ipcRenderer.invoke('homer:notification','set',key,value),
  ...(process.platform!=='linux'?{openSystemSettings:()=>ipcRenderer.invoke('homer:notification','system-settings')}:{}),
  ...(process.platform==='darwin'?{openFocusSettings:()=>ipcRenderer.invoke('homer:notification','focus-settings')}:{}),
  subscribe:(check,open)=>{
   const onCheck=(_event,id,notice)=>check(id,notice);
   const onOpen=(_event,notice)=>open(notice);
   ipcRenderer.on('homer:notification:check',onCheck);
   ipcRenderer.on('homer:notification:open',onOpen);
   void ipcRenderer.invoke('homer:notification','ready',true).catch(()=>{});
   return ()=>{
    ipcRenderer.removeListener('homer:notification:check',onCheck);
    ipcRenderer.removeListener('homer:notification:open',onOpen);
    void ipcRenderer.invoke('homer:notification','ready',false).catch(()=>{});
   };
  },
  visibility:(id,visible)=>ipcRenderer.invoke('homer:notification','visibility',id,visible),
 });
 contextBridge.exposeInMainWorld('homerDesktopSettings',{
  ...(process.platform==='darwin'?{workDisplay:{
   get:(...args)=>invoke('homer:settings:work-display',args),
   set:(...args)=>ipcRenderer.invoke('homer:settings:work-display-set',...args),
  }}:{}),
  ...(process.platform==='linux'?{mobilePairing:false}:{}),
  getAppearance:(...args)=>invoke('homer:settings:appearance',args),
  saveAppearance:(...args)=>ipcRenderer.invoke('homer:settings:appearance-save',...args),
  onAppearance:callback=>{
   const listener=(_event,value)=>callback(value);
   ipcRenderer.on('homer:settings:appearance-changed',listener);
   return()=>ipcRenderer.removeListener('homer:settings:appearance-changed',listener);
  },
  getVersion:(...args)=>invoke('homer:settings:version',args),
  getOperationMode:(...args)=>invoke('homer:settings:operation-mode',args),
  applyOperationMode:(...args)=>ipcRenderer.invoke('homer:settings:operation-mode-apply',...args),
  openAboutLink:(...args)=>ipcRenderer.invoke('homer:settings:open-about-link',...args),
  onOpen:callback=>{
   if(typeof callback!=='function')throw new TypeError('desktop_settings_callback');
   const listener=(_event,target)=>target==='permissions'||target==='power'?callback(target):callback();
   ipcRenderer.on('homer:settings:open',listener);
   void ipcRenderer.invoke('homer:settings:ready',true).catch(()=>{});
   let active=true;
   return ()=>{
    if(!active)return;
    active=false;
    ipcRenderer.removeListener('homer:settings:open',listener);
    void ipcRenderer.invoke('homer:settings:ready',false).catch(()=>{});
   };
  },
 });

}
