import{WebContentsView,session,protocol,shell,dialog}from'electron';
import{constants,openSync,readSync,closeSync,fstatSync,readFileSync,writeFileSync,renameSync,lstatSync,realpathSync}from'node:fs';
import{basename,isAbsolute,join,posix}from'node:path';
import{createHash,randomUUID}from'node:crypto';
import{pathToFileURL}from'node:url';
import{previewAutomation}from'./preview-automation.mjs';

function previewLockCover(){
 const script=`
const label=document.getElementById('label'),detail=document.getElementById('detail');
const message=document.getElementById('message'),hint=document.getElementById('hint');
const motion=matchMedia('(prefers-reduced-motion: reduce)');
let page,resultUnknown=false,point,frame;
function hideHint(){
 point=undefined;
 hint.removeAttribute('data-visible');
}
function setLockState(nextPage,unknown){
 if(page===nextPage&&resultUnknown===unknown)return;
 page=nextPage;
 resultUnknown=unknown;
 hideHint();
 label.textContent=unknown?'操作结果待核对':'AI 正在操作此页';
 detail.textContent=unknown?'正在等待已发出的操作结束。':'可以查看。AI 操作结束后可使用此页。';
 hint.textContent=unknown?'结果待核对':'AI 操作中';
}
function placeHint(){
 frame=undefined;
 if(!point)return;
 const {clientX:x,clientY:y}=point;
 if(x<0||y<0||x>=innerWidth||y>=innerHeight){hideHint();return;}
 const margin=8,gap=16;
 const width=hint.offsetWidth,height=hint.offsetHeight;
 const maxLeft=innerWidth-width-margin,right=x+gap;
 const left=Math.max(margin,Math.min(maxLeft,right<=maxLeft?right:x-gap-width));
 const bottom=message.getBoundingClientRect();
 const overlaps=left+width>bottom.left-margin&&left<bottom.right+margin;
 const availableBottom=overlaps?bottom.top-margin:innerHeight-margin;
 const maxTop=availableBottom-height;
 if(maxTop<margin){hideHint();return;}
 const top=Math.max(margin,Math.min(maxTop,y+gap<=maxTop?y+gap:y-gap-height));
 hint.style.transform='translate('+left+'px,'+top+'px)';
 hint.setAttribute('data-visible','');
}
function follow(event){
 if(!page||event.pointerType!=='mouse'||motion.matches){hideHint();return;}
 point=event;
 if(frame===undefined)frame=requestAnimationFrame(placeHint);
}
document.body.addEventListener('pointerenter',follow);
document.body.addEventListener('pointermove',follow);
document.body.addEventListener('pointerleave',hideHint);
document.body.addEventListener('pointercancel',hideHint);
addEventListener('blur',hideHint);
addEventListener('resize',hideHint);
motion.addEventListener('change',hideHint);
`;
 const hash=createHash('sha256').update(script).digest('base64');
 return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
 <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'sha256-${hash}'">
 <style>
 html,body{height:100%;margin:0;overflow:hidden;touch-action:none;overscroll-behavior:none}
 body{box-sizing:border-box;display:grid;align-content:end;justify-items:center;padding:min(18px,5vw);background:rgb(35 47 37 / .19);cursor:not-allowed;text-align:center;font:14px/1.4 system-ui}
 #message,#hint{box-sizing:border-box;border:1px solid #fffaf0;background:#252823;color:#fffaf0;pointer-events:none;overflow-wrap:anywhere}
 #message{width:max-content;max-width:100%;display:grid;gap:4px;padding:10px min(16px,5vw);border-radius:12px;box-shadow:0 4px 14px rgb(0 0 0 / .27)}
 strong{font-size:20px}
 #hint{position:absolute;inset:0 auto auto 0;max-width:calc(100% - 16px);padding:5px 9px;border-radius:6px;font-weight:650;box-shadow:0 3px 8px rgb(0 0 0 / .24);visibility:hidden}
 #hint[data-visible]{visibility:visible}
 @media(hover:hover) and (pointer:fine){body:hover #message{border-color:#363a30;background:#fffaf0;color:#20251d}}
 @media(prefers-reduced-motion:reduce){#hint{display:none}}
 @media(forced-colors:active){#message,#hint{border-color:CanvasText;background:Canvas;color:CanvasText;box-shadow:none}body:hover #message{border-color:Highlight;background:Canvas;color:CanvasText}}
 </style>
 <body aria-hidden="true"><div id="message"><strong id="label">AI 正在操作此页</strong><span id="detail">可以查看。AI 操作结束后可使用此页。</span></div>
 <span id="hint">AI 操作中</span><script>${script}</script></body></html>`;
}

export function registerPreviewScheme(){protocol.registerSchemesAsPrivileged([{scheme:'homer-preview',privileges:{standard:true,secure:true,supportFetchAPI:true}}]);}
export function createBrowserPreview({window,runtimeDirectory,preload,ipcMain,uiCaller,pickPreviewFile,fetchAttachment,fetchAttachmentOriginal,fetchMessageFile,actOnMessageFile,readLocalFile,readLocalFileResource,resolvePreviewFileLink,decodePreviewText,fileCanOpen=()=>false,permissionFile,permissionEvent}){
 const pages=new Map(),pending=new Map();let selected,cover,layoutFrame,layoutRevision=0;
 let focusRevision=0,focusWindow;
 const focusChanged=()=>{focusRevision++;};
 const keyChanged=(_event,input)=>{if(input?.type==='keyDown'&&!input.isAutoRepeat)focusChanged();};
 function watchFocus(){
  const w=window();
  if(!w||w===focusWindow)return;
  focusWindow=w;
  w.on('blur',focusChanged);
  w.webContents.on('focus',focusChanged);
  w.webContents.on('before-input-event',keyChanged);
  w.webContents.on('before-mouse-event',(_event,input)=>{if(input.type==='mouseDown')focusChanged();});
 }
 const locked=p=>!!p.lockOperation;
 async function openFile(path,expected){
  if(!fileCanOpen(path,process.platform))throw Error('preview_file_open_unsupported');
  const fd=openSync(path,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
  try{
   const actual=fstatSync(fd);
   if(!actual.isFile()||expected&&(actual.dev!==expected.dev||actual.ino!==expected.ino||realpathSync.native(path)!==path))
    throw Error('artifact_path_denied');
   const header=Buffer.alloc(64),size=readSync(fd,header,0,header.length,0);
   const magic=header.subarray(0,4).toString('hex');
   if(/^(?:7f454c46|feedfac[ef]|c[ef]faedfe|cafeba(?:be|bf)|b[ef]bafeca)$/.test(magic)
    ||header.subarray(0,2).toString()==='#!'
    ||header.subarray(0,2).toString()==='MZ'&&header.subarray(2,size).includes(0))
    throw Error('preview_file_open_unsupported');
  }finally{closeSync(fd);}
  try{if(await shell.openPath(path))throw Error('open_failed');}catch{throw Error('preview_system_open_failed');}
  return {requested:true};
 }
 const permissions=new Map(),grants=new Set();
 const locationType=type=>type==='geolocation'||type==='geolocation-approximate';
 function locationOrigin(value){try{const url=new URL(value);return url.protocol==='https:'&&!url.username&&!url.password?url.origin:undefined;}catch{return undefined;}}
 if(permissionFile)try{
  for(const key of JSON.parse(readFileSync(permissionFile,'utf8'))){
   if(typeof key!=='string')continue;
   const [origin,type]=key.split(' ');
   if(origin===locationOrigin(origin)&&locationType(type)&&key===origin+' '+type)grants.add(key);
  }
 }catch{grants.clear();}
 function saveGrant(key,allow){
  if(!permissionFile)throw Error('preview_permission_unavailable');
  const next=new Set(grants);
  if(allow)next.add(key);else next.delete(key);
  const temporary=permissionFile+'.tmp';
  writeFileSync(temporary,JSON.stringify([...next]),{mode:0o600});
  renameSync(temporary,permissionFile);
  if(allow)grants.add(key);else grants.delete(key);
 }
 const automation=previewAutomation(join(runtimeDirectory,'automation.js'));
 const runtime=readFileSync(join(runtimeDirectory,'runtime.js'),'utf8'),css=readFileSync(join(runtimeDirectory,'runtime.css'),'utf8');
 const browserSession=session.fromPartition('persist:homer-preview');
 const localSession=session.fromPartition('homer-local-preview');
 const localSource=source=>source.kind==='message-file'||source.kind==='attachment';
 const localHtmlPolicy="default-src homer-preview: http: https: data: blob:; script-src 'unsafe-inline' 'unsafe-eval' homer-preview: http: https: data: blob:; style-src 'unsafe-inline' homer-preview: http: https:; connect-src http: https: ws: wss:; frame-src about: blob: http: https:; sandbox allow-scripts allow-forms";
 // A save picker can truncate its target before Electron checks fileSystem permission.
 // Disable local handles at document creation, including Preview popups. Keep OPFS and file inputs.
 const preferences={session:browserSession,preload,disableBlinkFeatures:'FileSystemAccessLocal',sandbox:true,contextIsolation:true,nodeIntegration:false,webviewTag:false,backgroundThrottling:false};
 const publicPage=p=>({id:p.id,threadId:p.threadId,owner:p.owner,url:p.view.webContents.getURL(),title:(p.fileError||p.directFile?.reader?p.source.title:p.view.webContents.getTitle()||p.source.title).slice(0,500),document:p.document,control:locked(p)?'agent':'user',locked:locked(p),agentAssigned:!!p.agentAssigned,source:p.source,loading:!!p.loading,...(p.resultUnknown?{resultUnknown:true}:{}),...(p.directFile?{directFile:true}:{}),...(p.localPicked?{localPicked:true}:{}),...(p.directFile?.reader?{fileReader:true}:{}),...(p.directFile?.fileDocument===p.document&&p.directFile?.file?.sha256?{fileSha256:p.directFile.file.sha256}:{}),...(p.resource?{resource:p.resource}:{}),...(p.hasOriginal||p.directFile?.info?{hasOriginal:true}:{}),...(p.directFile?.info?{fileInfo:publicFileInfo(p.directFile.info)}:{}),...(p.error?{error:p.error}:{}),...(p.fileError?{fileError:p.fileError}:{}),...(p.locationDenied?{locationDenied:true}:{}),...(p.locationApproval?{locationApproval:p.locationApproval}:{})});
 const changed=()=>{const w=window();if(w&&!w.isDestroyed())w.webContents.send('homer:preview:changed');};
 const page=id=>{const p=pages.get(id);if(!p||p.closed||p.view.webContents.isDestroyed())throw Error('preview_page_unavailable');return p;};
 const annotationState=p=>({document:p.document,active:false,revision:0,epoch:0,notes:[],...p.annotations,
  ...(p.source.kind==='message-file'&&p.source.messageId==='local-preview'?{skipCapture:true}:{})});
 const sendState=p=>p.view.webContents.send('homer:preview:annotation-state',annotationState(p));
 async function annotations(p){
  if(p.loading||!p.annotations)return;
  if(!p.annotations.active&&!p.annotations.notes.length&&!p.annotations.historyNote){if(p.runtime)sendState(p);return;}
  const document=p.document;
  if(!p.runtime)p.runtime=p.view.webContents.executeJavaScriptInIsolatedWorld(999,[{code:`globalThis.homerAnnotationCss=${JSON.stringify(css)};${runtime}`}]);
  const injection=p.runtime;
  try{await injection;if(!p.closed&&p.document===document)sendState(p);}catch{if(p.closed||p.document!==document||p.runtime!==injection)return;p.runtime=undefined;p.error='网页批注尚未接入，请重新加载后重试。';changed();}
 }
 function finishPermission(request,allow,expired=false){
  clearTimeout(request.timer);permissions.delete(request.id);
  request.page.locationApproval=[...permissions.values()].find(other=>other.page===request.page)?.cardId;
  request.page.locationDenied=!allow;
  for(const respond of request.callbacks)try{respond(allow);}catch{}
  if(expired)permissionEvent?.({id:request.id,expired:true});
  changed();
 }
 const expirePermissions=p=>{for(const request of permissions.values())if(request.page===p)finishPermission(request,false,true);};
 const settle=(p,error)=>{expirePermissions(p);p.locationDenied=false;for(const [id,call]of pending)if(call.page===p){clearTimeout(call.timer);pending.delete(id);call.resolve({changeId:id,error,document:p.document,active:false,revision:0,epoch:0,notes:[]});}};
 function updateCover(){
  const w=window(),p=pages.get(selected);
  if(!w||w.isDestroyed())return;
  if(!p||!locked(p)){
   if(cover?.getVisible()){
    cover.setVisible(false);
    if(!cover.webContents.isLoading())void cover.webContents.executeJavaScript('setLockState(null,false)').catch(()=>{});
   }
   return;
  }
  if(!cover){
   cover=new WebContentsView({webPreferences:{sandbox:true,contextIsolation:true,nodeIntegration:false}});
   cover.setBackgroundColor('#00000000');
   cover.webContents.setWindowOpenHandler(()=>({action:'deny'}));
   cover.webContents.on('will-navigate',event=>event.preventDefault());
   void cover.webContents.loadURL('data:text/html;charset=utf-8,'+encodeURIComponent(previewLockCover())).then(updateCover,()=>{});
  }
  w.contentView.addChildView(cover);
  cover.setBounds(p.view.getBounds());
  cover.setVisible(true);
  if(!cover.webContents.isLoading()){
   void cover.webContents.executeJavaScript(`setLockState(${JSON.stringify(p.id)},${!!p.resultUnknown})`).catch(()=>{});
  }
  if(p.view.webContents.isFocused())w.webContents.focus();
 }
 function acquire(p){
  p.lockOperation=++p.operation;
  p.readActor=undefined;
  if(p.annotations?.active){p.annotations={...p.annotations,active:false};sendState(p);}
  updateCover();changed();
 }
 function markUnknown(p){
  p.readActor=undefined;
  if(p.closed||p.resultUnknown)return;
  p.resultUnknown=true;
  p.error='网页操作结果未确认，请先核对当前页面。';
  updateCover();changed();
 }
 function cancelOperation(p){
  p.operation++;
  p.readActor=undefined;
  if(p.inFlightDispatch?.sent)markUnknown(p);
 }
 function within(work,deadline,timeout){
  let timer;
  const expired=new Promise((_,reject)=>{timer=setTimeout(()=>{reject(Error(timeout()));},Math.max(0,deadline-Date.now()));});
  return Promise.race([work,expired]).finally(()=>clearTimeout(timer));
 }
 function waitForWork(p,work,actor,deadline,dispatch){
  const tracked=work.catch(error=>{
   if(!dispatch?.sent)throw error;
   markUnknown(p);throw Error('preview_result_unconfirmed');
  }).finally(()=>{
   p.inFlight=p.inFlightActor=p.inFlightDispatch=p.locationContext=undefined;
   p.pendingTimedOutWrite=false;
   if(locked(p)){p.lockOperation=undefined;updateCover();changed();}
  });
  p.inFlight=tracked;p.inFlightActor=actor;p.inFlightDispatch=dispatch;
  return within(tracked,deadline,()=>{
   cancelOperation(p);
   if(dispatch?.sent){p.pendingTimedOutWrite=true;return 'preview_result_unconfirmed';}
   return dispatch?'preview_call_expired':'preview_read_unconfirmed';
  });
 }
 function sameTurn(left,right){
  return !!left&&!!right?.turnId&&left.turnId===right.turnId&&left.owner===right.owner&&left.threadId===right.threadId&&left.runId===right.runId;
 }
 function close(id){const p=pages.get(id);if(!p)return;p.closed=true;p.directFile?.abort?.abort();settle(p,'preview_page_unavailable');if(selected===id)selected=undefined;const w=window();if(w&&!w.isDestroyed())w.contentView.removeChildView(p.view);if(!p.view.webContents.isDestroyed())p.view.webContents.close();pages.delete(id);updateCover();changed();}
 function present(id,bounds){
  if(!bounds){
   if(selected===id){
    const view=page(id).view,w=window();
    const hadFocus=view.webContents.isFocused()||cover?.getVisible()&&cover.webContents.isFocused();
    view.setVisible(false);selected=undefined;updateCover();
    if(hadFocus&&w?.isFocused())w.webContents.focus();
   }
   return;
  }
  const p=page(id),w=window();if(!w||w.isDestroyed())throw Error('preview_unavailable');
  const area=w.getContentBounds(),scale=w.webContents.getZoomFactor();const x=Math.max(0,Math.round(bounds.x*scale)),y=Math.max(0,Math.round(bounds.y*scale));
  const width=Math.max(0,Math.min(area.width-x,Math.round(bounds.width*scale))),height=Math.max(0,Math.min(area.height-y,Math.round(bounds.height*scale)));
  if(!width||!height)return present(id,null);
  for(const other of pages.values())other.view.setVisible(other===p&&!p.fileError&&!p.directFile?.reader);
  p.view.setBounds({x,y,width,height});selected=id;p.fileReadId=undefined;updateCover();
 }
 function make({threadId,owner,source,url},options={}){
  const id='page-'+randomUUID();
  const view=new WebContentsView({...options,webPreferences:{...options.webPreferences,...preferences,...(localSource(source)?{session:localSession}:{})}});
  const p={id,threadId,owner,source,view,document:0,operation:0,closed:false};pages.set(id,p);window().contentView.addChildView(view);
  view.webContents.on('before-input-event',(event,input)=>{
   if(locked(p))event.preventDefault();
   else cancelOperation(p);
   if(selected===id)keyChanged(event,input);
  });
  view.webContents.on('focus',()=>{if(selected===id&&locked(p))window()?.webContents.focus();});
  view.webContents.on('before-mouse-event',(_event,input)=>{
   if(!locked(p)&&['mouseDown','mouseUp','mouseWheel'].includes(input.type))cancelOperation(p);
   if(selected===id&&input.type==='mouseDown'){
    focusChanged();
    window().webContents.send('homer:preview:native-pointer',id);
   }
  });
  const area=window().getContentBounds();view.setBounds({x:0,y:0,width:Math.max(320,area.width),height:Math.max(240,area.height)});view.setVisible(false);
  view.webContents.on('did-start-navigation',details=>{if(details.isMainFrame&&!details.isSameDocument){p.document++;p.loading=true;p.loadFailed=false;p.runtime=undefined;p.annotations=undefined;settle(p,'preview_document_changed');changed();}});
  view.webContents.on('did-finish-load',()=>{
   if(p.directFile)return;
   p.loading=false;p.loadFailed=false;if(!p.resultUnknown)p.error=undefined;changed();
  });
  view.webContents.on('did-navigate-in-page',(_event,_url,isMainFrame)=>{if(isMainFrame){if(p.directFile?.fileDocument===p.document)p.directFile.fileDocument=p.document+1;p.document++;p.annotations=undefined;settle(p,'preview_document_changed');if(p.runtime)sendState(p);changed();}});
  view.webContents.on('page-title-updated',()=>changed());
  view.webContents.on('did-fail-load',(_,code,description,_url,isMainFrame)=>{if(!p.directFile&&isMainFrame&&code!==-3){p.loading=false;p.loadFailed=true;if(!p.resultUnknown)p.error=description;changed();}});
  view.webContents.on('render-process-gone',()=>{p.loadFailed=true;if(!p.resultUnknown)p.error='网页进程已退出，请核对未完成操作后重新加载。';cancelOperation(p);settle(p,'preview_page_unavailable');changed();});
  view.webContents.once('destroyed',()=>close(id));
  view.webContents.setWindowOpenHandler(({url})=>{
   if(localSource(p.source))return{action:'deny'};
   if(!/^https?:/.test(url)&&url!=='about:blank')return{action:'deny'};
   const link=p.popupLink;p.popupLink=undefined;
   return{action:'allow',overrideBrowserWindowOptions:{webPreferences:preferences},createWindow:options=>{
    const child=make({threadId:p.threadId,owner:p.owner,source:p.source,url},options);child.agentAssigned=p.agentAssigned;child.popupParentId=p.id;
    child.notifyPopup=selected===p.id&&!locked(p);
    if(link?.url===url&&link.document===p.document&&link.expires>=Date.now()&&child.notifyPopup)
     window().webContents.send('homer:preview:show',publicPage(child),{pageId:p.id,document:p.document});
    return child.view.webContents;
   }};
  });
  view.webContents.on('will-navigate',(event,url)=>{
   if(localSource(p.source)){
    const path=p.source.kind==='message-file'?'/local/'+(p.source.resource??'index.html'):'/attachment/'+(p.resource??'index.html');
    if(url.split('#')[0]!=='homer-preview://'+id+path)event.preventDefault();
   }else if(!/^https?:/.test(url)&&!url.startsWith('homer-preview://'+id+'/')&&url!=='about:blank')event.preventDefault();
  });
  changed();return p;
 }
 localSession.webRequest.onBeforeRequest({urls:['homer-preview://*/*']},(details,respond)=>{
  try{
   const address=new URL(details.url),p=pages.get(address.hostname);
   const source=[...pages.values()].find(page=>page.view.webContents.id===details.webContentsId);
   if(!p?.directFile&&!source?.directFile)return respond({});
   const root=p&&directAddress(p);
   const main=details.frame&&details.frame===p?.view.webContents.mainFrame;
   respond({cancel:!p?.directFile||source!==p||!main||
    (details.resourceType==='mainFrame'?details.url!==root:details.frame.url.split('#')[0]!==root)});
  }catch{respond({cancel:true});}
 });
 for(const previewSession of [browserSession,localSession])previewSession.protocol.handle('homer-preview',async request=>{
  try{
   const url=new URL(request.url),p=page(url.hostname),s=p.source;
   if(p.view.webContents.session!==previewSession)throw Error('preview_source_mismatch');
   if(s.kind==='message-file'){
    if(!url.pathname.startsWith('/local/')||request.method!=='GET')return new Response(null,{status:403});
    const root='/local/'+(s.resource??'index.html');
    const document=p.document;
    if(p.directFile){
     const resource=url.pathname===root?undefined:posix.relative(posix.dirname(root),url.pathname);
     if(!p.directFile.file||p.directFile.reader)return new Response(null,{status:404});
     const file=resource===undefined?p.directFile.file:await localRead(p.directFile.abort.signal,signal=>p.directFile.file.path
      ?readLocalFileResource(p.directFile.file.path,resource,undefined,signal):agentFile(p,resource,signal));
     if(p.closed||document!==p.document)return new Response(null,{status:410});
     return new Response(new Uint8Array(file.bytes),{headers:{'Content-Type':file.mime,'Cache-Control':'no-store',...(file.mime.startsWith('text/html')?{'Content-Security-Policy':localHtmlPolicy}:{})}});
    }
    const response=await fetchMessageFile(p.threadId,s,url.pathname===root?s.resource:posix.relative('/local',url.pathname),p.localPath).catch(()=>undefined);
    if(url.pathname!==root)return response?.ok
      ?new Response(response.body,{headers:{'Content-Type':response.headers.get('Content-Type')??'application/octet-stream'}})
      :new Response(null,{status:response?.status??403});
    const html=response?.ok&&response.headers.get('Content-Type')?.split(';')[0]==='text/html';
    if(!html){
     const failure=response&&!response.ok?await response.json().catch(()=>null):null;
     if(p.document===document){p.fileError=typeof failure?.error==='string'?failure.error:'file_preview_unsupported';changed();}
     return new Response('来源已不可用',{status:403});
    }
    if(p.document===document&&p.fileError){p.fileError=undefined;changed();}
    return new Response(await response.arrayBuffer(),{headers:{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':localHtmlPolicy}});
   }
   if(s.kind!=='attachment'||!url.pathname.startsWith('/attachment/')||request.method!=='GET')throw Error('preview_source_mismatch');
   const root=!p.resource&&url.pathname==='/attachment/index.html';
   const document=p.document;
   if(root&&p.directFile){
    if(!p.directFile.file||p.directFile.reader)return new Response(null,{status:404});
    return new Response(new Uint8Array(p.directFile.file.bytes),{headers:{
     'Content-Type':p.directFile.file.mime,'Cache-Control':'no-store','Content-Security-Policy':localHtmlPolicy,
    }});
   }
   const response=await fetchAttachment(s,root?undefined:posix.relative('/attachment',url.pathname));
   if(p.document===document&&url.pathname==='/attachment/'+(p.resource??'index.html')){
    const hasOriginal=response.ok&&(!!p.resource||response.headers.get('X-Homer-Artifact-Original')==='1'
     &&response.headers.get('X-Homer-Artifact-Hash')===s.sha256);
    if(p.hasOriginal!==hasOriginal){p.hasOriginal=hasOriginal;changed();}
   }
   if(!response.ok)return new Response('资源读取失败',{status:response.status});
   if(root&&response.headers.get('X-Homer-Artifact-Hash')!==s.sha256)throw Error('preview_source_mismatch');
   const mime=response.headers.get('Content-Type')??'application/octet-stream';
   return new Response(await response.arrayBuffer(),{headers:{'Content-Type':mime,...(mime.split(';')[0]==='text/html'?{'Content-Security-Policy':localHtmlPolicy}:{})}});
  }catch{return new Response('来源已不可用',{status:403});}
 });
 function canWriteClipboard(contents,permission,details){
  if(permission!=='clipboard-sanitized-write'||details?.isMainFrame!==true)return false;
  const p=pages.get(selected),w=window();
  if(!p||p.closed||p.view.webContents!==contents||locked(p)||p.loadFailed||p.fileError||
   !p.view.getVisible()||contents.isDestroyed()||!w||w.isDestroyed()||!w.isFocused()||!contents.isFocused())return false;
  const url=contents.getURL();
  if(details.requestingUrl!==url)return false;
  if(localSource(p.source))return !p.loading&&url.startsWith('homer-preview://'+p.id+'/');
  // A web document can remain interactive after a 204 or while subresources load.
  return !contents.isWaitingForResponse()&&/^https?:\/\//.test(url);
 }
 localSession.setPermissionRequestHandler((contents,permission,callback,details)=>callback(canWriteClipboard(contents,permission,details)));
 localSession.setPermissionCheckHandler((contents,permission,_origin,details)=>canWriteClipboard(contents,permission,details));
 function locationPage(contents,permission,origin,details){
  if(!locationType(permission)||!origin||details?.isMainFrame!==true)return;
  const p=[...pages.values()].find(page=>page.view.webContents===contents);
  if(p&&!p.closed&&['browser','web'].includes(p.source.kind)&&origin===locationOrigin(contents.getURL()))return p;
 }
 browserSession.setPermissionCheckHandler((contents,permission,requestingOrigin,details)=>{
  if(permission==='clipboard-sanitized-write')return canWriteClipboard(contents,permission,details);
  const origin=locationOrigin(requestingOrigin);
  return !!locationPage(contents,permission,origin,details)&&grants.has(origin+' '+permission);
 });
 browserSession.setPermissionRequestHandler((contents,permission,callback,details)=>{
  if(permission==='clipboard-sanitized-write'){callback(canWriteClipboard(contents,permission,details));return;}
  const origin=locationOrigin(details?.requestingUrl),p=locationPage(contents,permission,origin,details);
  if(!p){callback(false);return;}
  const key=origin+' '+permission;
  if(grants.has(key)){p.locationDenied=false;callback(true);changed();return;}
  const existing=[...permissions.values()].find(request=>request.page===p&&request.key===key);
  if(existing){existing.callbacks.push(callback);return;}
  const interactive=!locked(p)&&(!p.agentAssigned||selected===p.id),context=p.locationDenied?p.locationContext:undefined;
  if(!permissionEvent||!interactive&&!context){p.locationDenied=true;callback(false);changed();return;}
  const id=randomUUID(),request={id,page:p,document:p.document,key,actor:interactive?{owner:p.owner,threadId:p.threadId}:context,callbacks:[callback]};
  request.timer=setTimeout(()=>finishPermission(request,false,true),120000);
  permissions.set(id,request);
  if(!permissionEvent({id,...request.actor,pageId:p.id,document:p.document,origin,permission,interactive}))
   finishPermission(request,false);
 });
 function contentCaller(event){const p=[...pages.values()].find(p=>p.view.webContents===event.sender);if(!p||event.senderFrame!==p.view.webContents.mainFrame)throw Error('preview_sender_denied');return p;}
 function visibleUserPage(event){
  const p=contentCaller(event);
  return selected===p.id&&!locked(p)?p:undefined;
 }
 ipcMain.on('homer:preview:popup-link',(event,url)=>{
  event.returnValue=false;
  try{
   const p=visibleUserPage(event);
   if(p&&/^https?:/.test(p.view.webContents.getURL())&&typeof url==='string'&&/^https?:/.test(url)&&url.length<=16000)
    p.popupLink={url,document:p.document,expires:Date.now()+250};
  }catch{/* Page closed before delivery. */}
 });
 ipcMain.on('homer:preview:link',(event,href)=>{
  const forward=()=>{
   try{
    const p=visibleUserPage(event);
    if(!p||typeof href!=='string'||href.length>16000)return false;
    const path=p.source.kind==='message-file'?'/local/'+(p.source.resource??'index.html'):'/attachment/'+(p.resource??'index.html');
    if(p.view.webContents.getURL().split('#')[0]!=='homer-preview://'+p.id+path)return false;
    if(p.resource&&!/^(?:https?:|file:|\/(?![\\/])|[a-z]:(?:[\\/]|%5c))/i.test(href))return false;
    p.userLink={href,document:p.document,expires:Date.now()+10000};
    window().webContents.send('homer:preview:link',{page:publicPage(p),href});
    return true;
   }catch{return false;}
  };
  event.returnValue=forward();
 });
 ipcMain.handle('homer:preview:annotation-read',event=>annotationState(contentCaller(event)));
 ipcMain.handle('homer:preview:annotation-begin',async(event,save)=>{
  const p=contentCaller(event);
  if(locked(p))throw Error('preview_user_control');
  if(save===true){
   watchFocus();
   return focusRevision;
  }
  changed();
 });
 ipcMain.handle('homer:preview:annotation-capture',async(event,document)=>{
  const p=contentCaller(event);
  const current=()=>p.id===selected&&!p.closed&&!p.loading&&!locked(p)&&p.document===document&&p.annotations?.active;
  if(!current())throw Error('preview_document_changed');
  const image=await p.view.webContents.capturePage(undefined,{stayHidden:true});
  if(!current()||image.isEmpty())throw Error('preview_document_changed');
  const bytes=image.toPNG();
  const width=bytes.readUInt32BE(16),height=bytes.readUInt32BE(20);
  if(bytes.length>8*1024*1024)throw Error('preview_image_too_large');
  return {data:bytes.toString('base64'),hash:createHash('sha256').update(bytes).digest('hex'),width,height};
 });
 ipcMain.handle('homer:preview:annotation-save',(event,input)=>{
  const p=contentCaller(event);if(locked(p)||input?.document!==p.document)throw Error('preview_document_changed');
  if(typeof input.changeId!=='string'||input.changeId.length>100||!Array.isArray(input.notes)||input.notes.length>20||JSON.stringify(input.notes).length>100000||input.capture&&(!/^[a-f0-9]{64}$/.test(input.capture.hash)||typeof input.capture.data!=='string'||input.capture.data.length>Math.ceil(8*1024*1024/3)*4))throw Error('invalid_resource_reference');
  if(pending.has(input.changeId))throw Error('preview_save_pending');
  const expiresAt=Date.now()+15000;
  return new Promise(resolve=>{const timer=setTimeout(()=>{pending.delete(input.changeId);resolve({changeId:input.changeId,error:'草稿保存尚未确认，输入已保留。'});},15000);pending.set(input.changeId,{page:p,resolve,timer,focusRevision:input.focusRevision});window().webContents.send('homer:preview:annotation',{...input,pageId:p.id,expiresAt});});
 });
 function currentMorePage(threadId,stamp){
  const p=page(stamp?.pageId);
  if(p.id!==selected||p.threadId!==threadId||p.document!==stamp.document||p.loading||p.error&&!(p.directFile?.info&&p.fileError))
   throw Error('preview_document_changed');
  return p;
 }
 function atFileDocument(p,allowResource=false){
  const address=p.view.webContents.getURL().split('#')[0];
  const root='homer-preview://'+p.id;
   return p.source.kind==='message-file'?address===root+'/local/'+(p.source.resource??'index.html'):
    p.source.kind==='attachment'&&(!p.resource||allowResource)&&address.split('?')[0]===root+'/attachment/'+(p.resource??'index.html');
 }
 ipcMain.handle('homer:preview:more',async(event,input)=>{
  const frame=event.senderFrame;
  const guard=()=>{
   if(!uiCaller(event)||event.senderFrame!==frame)throw Error('preview_sender_denied');
   if(input?.page)return currentMorePage(input.threadId,input.page);
   if(selected)throw Error('preview_document_changed');
  };
  const p=guard(),action=input?.action;
  if(action==='browser'){
   const address=p?.view.webContents.getURL();
   let url;
   try{url=new URL(address);}catch{throw Error('preview_url_invalid');}
   if(!['http:','https:'].includes(url.protocol)||url.username||url.password)throw Error('preview_url_invalid');
   try{await shell.openExternal(address);}catch{throw Error('preview_system_open_failed');}
   return {requested:true};
  }
  if(!['open','reveal','download'].includes(action)||p&&!(p.directFile?.info&&p.fileError)&&!atFileDocument(p,action!=='download'))throw Error('preview_document_changed');
  const source=p?.source;
  if(p?.directFile&&p.source.kind==='message-file'){
   const local=p.directFile,expected=local.info,read=local.abort;
   if(!expected||action==='download'||locked(p))throw Error('preview_system_action_unavailable');
   if(action==='open'&&(expected.directory||p.fileError==='artifact_path_denied'))throw Error('preview_file_open_unsupported');
   if(action==='open')return localSystemAction(action,expected);
   const current=()=>{
    guard();
    if(local.abort!==read||local.info!==expected||locked(p))throw Error('preview_document_changed');
   };
   try{return await actOnLocalFile(action,source,expected,current,local.allowDirectory);}
   catch(error){
    if(['artifact_missing','artifact_changed','artifact_path_denied'].includes(error.message)){
     current();
     failDirectPage(p,error.message);
    }
    throw error;
   }
  }
  if(input.localIdentity){
   if(!readLocalFile||p||action==='download')throw Error('preview_system_action_unavailable');
   return actOnLocalFile(action,input.file,input.localIdentity,guard,action==='reveal'&&input.localIdentity.directory===true);
  }
  if(source?.kind==='message-file'||!p&&input.file){
   if(action==='download'||!actOnMessageFile)throw Error('preview_system_action_unavailable');
   const {messageId,destination,resource}=source??input.file;
   return actOnMessageFile(action,{threadId:input.threadId,messageId,destination,resource,page:input.page});
  }
  const attachment=source??input.attachment;
  if(action==='reveal'||action==='open'&&(p?.resource||input.resource)){
   if(!actOnMessageFile||!attachment||p&&attachment.kind!=='attachment')throw Error('preview_source_mismatch');
   const {messageId,assetId,revision,sha256}=attachment;
   return actOnMessageFile(action,{threadId:input.threadId,attachment:{messageId,assetId,revision,sha256},resource:p?p.resource:input.resource,page:input.page});
  }
  if(action!=='download')throw Error('preview_file_open_unsupported');
  if(attachment?.kind!=='attachment'||typeof attachment.title!=='string'
   ||typeof attachment.sha256!=='string'||!/^[a-f0-9]{64}$/.test(attachment.sha256))
   throw Error('preview_source_mismatch');
  const response=await fetchAttachment(attachment);
  const filename=response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  if(!response.ok||!filename||decodeURIComponent(filename)!==attachment.title
   ||response.headers.get('X-Homer-Artifact-Hash')!==attachment.sha256)throw Error('preview_source_mismatch');
  const bytes=await response.arrayBuffer();
  if(createHash('sha256').update(new Uint8Array(bytes)).digest('hex')!==attachment.sha256)
   throw Error('preview_source_mismatch');
  guard();
  return {download:{filename:attachment.title,mime:response.headers.get('Content-Type')??'',bytes}};
 });
 async function actOnLocalFile(action,source,expected,guard,allowDirectory){
  let file;
  try{await localRead(undefined,signal=>localFile(source,signal,info=>{file=info;},true,allowDirectory));}
  catch(error){
   if(action==='reveal'&&error.message==='file_type_or_size_denied')throw Error('artifact_changed');
   throw error;
  }
  guard();
  if(!file||file.dev!==expected.dev||file.ino!==expected.ino||file.directory!==expected.directory||
     expected.path&&file.path!==expected.path)
   throw Error(action==='reveal'?'artifact_changed':'artifact_path_denied');
  return localSystemAction(action,file);
 }
 async function localSystemAction(action,file){
  let actual,canonical;
  try{canonical=realpathSync.native(action==='reveal'?file.original:file.path);actual=lstatSync(canonical);}
  catch(error){throw Error(['ENOENT','ENOTDIR'].includes(error.code)?'artifact_missing':'artifact_path_denied');}
  if(canonical!==file.path||!(file.directory?actual.isDirectory():actual.isFile())||actual.dev!==file.dev||actual.ino!==file.ino)
   throw Error(action==='reveal'?'artifact_changed':'artifact_path_denied');
  if(action==='open')return openFile(file.path,actual);
  try{shell.showItemInFolder(file.path);}catch{throw Error('preview_system_open_failed');}
  return {requested:true};
 }
 function readFailure(error){
  if(error?.name==='TimeoutError')return 'preview_file_timeout';
  return /^[a-z_]{1,70}$/.test(error?.message??'')?error.message:'preview_unavailable';
 }
 async function localRead(signal,read){
  const timeout=AbortSignal.timeout(10000),deadline=signal?AbortSignal.any([signal,timeout]):timeout;
  deadline.throwIfAborted();
  let abort;
  const canceled=new Promise((_,reject)=>{
   abort=()=>reject(deadline.reason);deadline.addEventListener('abort',abort,{once:true});
  });
  try{return await Promise.race([read(deadline),canceled]);}finally{deadline.removeEventListener('abort',abort);}
 }
 async function localFile(input,signal,onInfo,infoOnly=false,allowDirectory=false){
  if(typeof input?.destination!=='string'||!input.destination||input.destination.length>16000||
     input.resource!==undefined&&(typeof input.resource!=='string'||input.resource.length>16000))
   throw Error('message_file_path_unsupported');
  const destination=input.destination.startsWith('/api/media/')&&fetchAttachmentOriginal
   ?await fetchAttachmentOriginal(input.destination,input.messageId,signal):input.destination;
  if(input.resource===undefined){
   const file=await readLocalFile(destination,undefined,signal,onInfo,infoOnly,allowDirectory&&!input.destination.startsWith('/api/media/'));
   if(!infoOnly&&!file.sha256&&(input.messageId==='local-preview'||input.destination.startsWith('/api/media/')))
    file.sha256=createHash('sha256').update(file.bytes).digest('hex');
   return file;
  }
  return readLocalFile(destination,undefined,signal,undefined,true).then(parent=>
   readLocalFileResource(parent.path,input.resource,undefined,signal,onInfo,infoOnly));
 }
 function publicFileInfo({path,size,dev,ino,directory}){
  return {filename:basename(path),size,dev,ino,...(directory?{directory:true}:{})};
 }
 function readerFile(file,info){
  return {...(info?{info:publicFileInfo(info)}:{}),...(file?{filename:file.filename,mime:file.mime,sourceLine:file.sourceLine,heading:file.heading,
   bytes:new Uint8Array(file.bytes),sha256:file.sha256}: {})};
 }
 function directAddress(p){
  return 'homer-preview://'+p.id+(p.source.kind==='attachment'?'/attachment/index.html':'/local/'+(p.source.resource??'index.html'));
 }
 async function fixedFile(source,signal){
  if(typeof source.assetId!=='string'||!Number.isSafeInteger(source.revision)||source.revision<1||
     typeof source.sha256!=='string'||!/^[a-f0-9]{64}$/.test(source.sha256))
   throw Error('preview_source_mismatch');
  const response=await fetchAttachment(source,undefined,signal);
  if(!response.ok){
   const result=await response.json().catch(()=>null);
   throw Error(typeof result?.error==='string'?result.error:'preview_source_mismatch');
  }
  if(response.headers.get('X-Homer-Artifact-Hash')!==source.sha256)throw Error('preview_source_mismatch');
  const bytes=Buffer.from(await response.arrayBuffer());
  if(createHash('sha256').update(bytes).digest('hex')!==source.sha256)throw Error('preview_source_mismatch');
  const filename=response.headers.get('Content-Disposition')?.match(/filename\*=UTF-8''([^;]+)/i)?.[1];
  return {filename:filename?decodeURIComponent(filename):source.title,mime:response.headers.get('Content-Type')??'application/octet-stream',
   bytes,sha256:source.sha256};
 }
 async function agentFile(p,resource,signal){
  const response=await fetchMessageFile(p.threadId,p.source,resource,p.localPath,signal);
  if(!response.ok){
   const failure=await response.json().catch(()=>null);
   throw Error(typeof failure?.error==='string'?failure.error:'file_preview_unsupported');
  }
  return {filename:p.source.title,mime:response.headers.get('Content-Type')??'application/octet-stream',
   bytes:Buffer.from(await response.arrayBuffer()),sourceLine:response.headers.get('X-Homer-Source-Line')??undefined,
   heading:decodeURIComponent(response.headers.get('X-Homer-Heading')??'')||undefined,
   sha256:response.headers.get('X-Homer-Artifact-Hash')??undefined};
 }
 function failDirectPage(p,code,info){
  const local=p.directFile;
  local.info=info;
  local.file=undefined;local.fileDocument=undefined;local.reader=false;
  p.fileError=code;
  p.error=p.source.kind==='attachment'?'此文件的交付版本不可用，可重新加载核对。':({preview_file_timeout:'本地文件读取超时，请重试。',artifact_missing:'找不到本地文件。恢复原路径后可以重试。',
    artifact_path_denied:'本地文件访问受限。',artifact_changed:'文件在读取时发生变化，请重试。',
    file_type_or_size_denied:'只能预览不超过 50 MiB 的普通文件。',file_preview_unsupported:'此文件暂不支持预览。',
    message_file_path_unsupported:'当前系统不支持此本地文件路径。'})[code]??'本地文件读取失败，请重试。';
  p.loading=false;p.view.setVisible(false);changed();
 }
 const hasFallbackInfo=code=>['file_preview_directory','file_type_or_size_denied','file_preview_unsupported','artifact_path_denied'].includes(code);
 async function loadDirectPage(p,initial,allowDirectory=p.directFile.allowDirectory){
  const local=p.directFile;
  local.abort?.abort();
  const controller=new AbortController();
  local.abort=controller;local.info=initial?.info;local.file=undefined;local.fileDocument=undefined;
  p.loading=true;p.error=undefined;p.fileError=undefined;changed();
  try{
   const file=initial?.file??await localRead(controller.signal,signal=>p.localPath&&!readLocalFile?agentFile(p,undefined,signal):
    p.source.kind==='attachment'?fixedFile(p.source,signal):localFile(p.source,signal,info=>{if(!signal.aborted)local.info=info;},false,allowDirectory));
   if(controller.signal.aborted||p.closed)return;
   local.file=file;
   local.reader=!file.mime.startsWith('text/html');
   if(local.reader){
    p.view.webContents.stop();
    p.view.setVisible(false);
    p.document++;
    p.annotations=undefined;
    settle(p,'preview_document_changed');
   }else{
    await p.view.webContents.loadURL(directAddress(p));
   }
   if(!controller.signal.aborted&&!p.closed){
    local.fileDocument=p.document;p.loading=false;changed();
   }
  }catch(error){
   if(!controller.signal.aborted&&!p.closed){
    const code=readFailure(error);
    failDirectPage(p,code,hasFallbackInfo(code)?local.info:undefined);
   }
  }
 }
 const fileReads=new Map();
 if(readLocalFile){
  ipcMain.handle('homer:preview:cancel-file',(event,id)=>{
   if(!uiCaller(event)||typeof id!=='string'||!id)throw Error('preview_sender_denied');
   fileReads.get(id)?.abort();
   const created=[...pages.values()].find(p=>p.fileReadId===id);
   if(created&&selected!==created.id)close(created.id);
  });
  ipcMain.handle('homer:preview:file',async(event,input)=>{
   if(!uiCaller(event))throw Error('preview_sender_denied');
   if(input?.page){
    const p=page(input.page.pageId),local=p.directFile;
    if(!local)throw Error('preview_scope_denied');
    if(p.loading||p.document!==input.page.document||local.fileDocument!==p.document)return {error:'preview_document_changed'};
    return readerFile(local.file,local.info);
   }
   const {threadId,source,sourceView,readId,navigation}=input??{};
   if(typeof threadId!=='string'||!threadId||!['message-file','attachment'].includes(source?.kind)||
      typeof source.messageId!=='string'||!source.messageId||
      readId!==undefined&&(typeof readId!=='string'||readId.length>100||fileReads.has(readId)))
    throw Error('preview_scope_denied');
   if(navigation){
    const parent=page(navigation.pageId),target=parent.fileLinkTarget;
    if(parent.threadId!==threadId||parent.document!==navigation.document||locked(parent)||
       target?.ticket!==navigation.ticket||!target||target.expires<Date.now()||source.kind!=='message-file'||
       target.messageId!==source.messageId||target.destination!==source.destination||target.resource!==source.resource)
     throw Error('preview_user_action_required');
    parent.fileLinkTarget=undefined;
   }
   let info;
   const controller=readId===undefined?undefined:new AbortController();
   if(controller)fileReads.set(readId,controller);
   try{
    const sameSource=item=>item.directFile&&!item.directFile.unloaded&&item.threadId===threadId&&item.source.kind===source.kind&&item.source.messageId===source.messageId&&(
     source.kind==='attachment'?item.source.assetId===source.assetId&&item.source.revision===source.revision&&item.source.sha256===source.sha256:
      item.source.destination===source.destination&&item.source.resource===source.resource);
    const existing=!sourceView&&[...pages.values()].find(sameSource);
    if(existing){
     existing.fileReadId=undefined;
     if(!existing.loading&&!locked(existing)&&!existing.inFlight)void loadDirectPage(existing);
     return {page:publicPage(existing)};
    }
    const file=await localRead(controller?.signal,signal=>source.kind==='attachment'?fixedFile(source,signal):
     localFile(source,signal,value=>{if(!signal.aborted)info=value;},false,source.inlineImage!==true));
    controller?.signal.throwIfAborted();
    if(!uiCaller(event))throw Error('preview_sender_denied');
    if(file.mime.startsWith('text/html')&&(!(sourceView||file.sourceLine)||readId)){
     const existing=[...pages.values()].find(sameSource);
     if(existing&&!sourceView&&!file.sourceLine){existing.fileReadId=undefined;return {page:publicPage(existing)};}
     const title=typeof source.title==='string'&&source.title?source.title.slice(0,500):file.filename;
     const target=source.kind==='attachment'?
      {kind:source.kind,messageId:source.messageId,assetId:source.assetId,revision:source.revision,sha256:source.sha256,title}:
      {kind:source.kind,messageId:source.messageId,destination:source.destination,title,...(source.resource?{resource:source.resource}:{})};
     const p=make({threadId,owner:'main:'+threadId,source:target});
     p.fileReadId=readId;
     if(sourceView||file.sourceLine){
      p.directFile={file,info,unloaded:true,allowDirectory:true};
      return {...readerFile(file,info),htmlPageId:p.id};
     }
     p.directFile={allowDirectory:true};
     void loadDirectPage(p,{file,info});
     return {page:publicPage(p)};
    }
    return readerFile(file,info);
   }catch(error){
    const code=readFailure(error);
    return {...readerFile(undefined,hasFallbackInfo(code)?info:undefined),error:code};
   }
   finally{if(controller)fileReads.delete(readId);}
  });
 }
 function currentLinkPage(threadId,stamp){
  const p=page(stamp.pageId);
  if(p.id!==selected||p.threadId!==threadId||p.document!==stamp.document||locked(p)||!atFileDocument(p,true))
   throw Error('preview_document_changed');
  return p;
 }
 function consumeUserLink(p,href){
  const link=p.userLink;
  p.userLink=undefined;
  if(!link||link.href!==href||link.document!==p.document||link.expires<Date.now())throw Error('preview_user_action_required');
 }
 if(resolvePreviewFileLink)ipcMain.handle('homer:preview:file-link',async(event,{threadId,source,page:stamp,href,destinations}={})=>{
  if(!uiCaller(event)||source?.kind!=='message-file'||typeof href!=='string'||href.length>16000||
     !Array.isArray(destinations)||destinations.length>200||!destinations.every(value=>typeof value==='string'&&value.length<=16000))
   throw Error('preview_sender_denied');
  const origin=stamp&&currentLinkPage(threadId,stamp);
  if(origin&&(!origin.directFile?.file||
     origin.source.destination!==source.destination||origin.source.messageId!==source.messageId||origin.source.resource!==source.resource))
   throw Error('preview_document_changed');
  if(origin)consumeUserLink(origin,href);
  const base=origin?.directFile.file?.path??origin?.localPath??(await localRead(undefined,signal=>localFile(source,signal,undefined,true))).path;
  if(!uiCaller(event)||stamp&&currentLinkPage(threadId,stamp)!==origin)throw Error('preview_document_changed');
  const target=resolvePreviewFileLink(base,href,destinations);
  const result={...target,messageId:source.messageId};
  if(!origin)return result;
  const ticket=randomUUID();
  origin.fileLinkTarget={...result,ticket,expires:Date.now()+10000};
  return {...result,navigation:{pageId:origin.id,document:origin.document,ticket}};
 });
 function webAddress(value){
  const parsed=typeof value==='string'&&value.length<=16000&&URL.parse(value);
  if(!parsed||!['http:','https:'].includes(parsed.protocol)||parsed.username||parsed.password)throw Error('preview_url_invalid');
  return parsed.href;
 }
 ipcMain.handle('homer:preview:open-web',(event,{threadId,source,url,origin}={})=>{
  if(!uiCaller(event)||typeof threadId!=='string'||!threadId||!['web','browser'].includes(source?.kind)||
     typeof source.title!=='string'||typeof source.url!=='string'||typeof (url??source.url)!=='string'||(url??source.url).length>16000)
   throw Error('preview_sender_denied');
  const start=webAddress(source.url),target=webAddress(url??start);
  if(origin){
   const parent=currentLinkPage(threadId,origin);
   if(webAddress(origin.href)!==target)throw Error('preview_user_action_required');
   consumeUserLink(parent,origin.href);
  }
  const {kind,title,messageId,requestId,sourceId}=source;
  return execute({threadId,owner:'main:'+threadId},'open',{
   source:{kind,title:title.slice(0,500),url:start,...(typeof messageId==='string'?{messageId}:{}),
    ...(kind==='browser'&&typeof requestId==='string'?{requestId}:{}),...(kind==='web'&&typeof sourceId==='string'?{sourceId}:{})},
   url:target,user:true,show:false
  });
 });
 ipcMain.handle('homer:preview:open-home',async(event,{threadId,url}={})=>{
  if(!uiCaller(event)||typeof threadId!=='string'||!threadId)throw Error('preview_sender_denied');
  let source;
  if(url!==undefined){
   const target=webAddress(url);
   source={kind:'browser',url:target,title:new URL(target).hostname};
  }else{
   const path=await pickPreviewFile?.(event);
   if(!path)return null;
   source={kind:'message-file',messageId:'local-preview',destination:pathToFileURL(path).href,title:basename(path)};
  }
  let created=false;
  const opened=await execute({threadId,owner:'main:'+threadId},'open',{source,url:source.url,user:true,localPicked:source.kind==='message-file',show:false},()=>{created=true;});
  if(source.kind==='message-file'){
   const p=page(opened.id);
   p.localPicked=true;
   changed();
   return {page:publicPage(p),created};
  }
  return {page:opened,created};
 });
 for(const method of ['list','present','control','annotations','reply','location-grants','revoke-location'])ipcMain.handle('homer:preview:'+method,async(event,input)=>{
  if(!uiCaller(event))throw Error('preview_sender_denied');
  if(method==='list')return [...pages.values()].filter(p=>p.threadId===input&&!p.pendingHome&&!p.directFile?.unloaded)
   .map(p=>p.notifyPopup?{...publicPage(p),popupParentId:p.popupParentId}:publicPage(p));
  if(method==='location-grants')return [...grants].sort();
  if(method==='revoke-location'){if(grants.has(input))saveGrant(input,false);return [...grants].sort();}
  const p=page(input?.pageId);if(method==='annotations'&&p.threadId!==input.threadId)throw Error('preview_scope_denied');
  if(method==='present'){
   const {processId,routingId}=event.senderFrame,frame=processId+':'+routingId;
   if(layoutFrame!==frame){layoutFrame=frame;layoutRevision=0;}
   if(!Number.isSafeInteger(input.revision)||input.revision<=layoutRevision)return false;
   layoutRevision=input.revision;
   present(p.id,input.bounds);return true;
  }
  if(method==='control'){
   const a=input.action;
   if(a==='accept-home'){
    if(p.threadId!==input.threadId||!p.pendingHome)throw Error('preview_scope_denied');
    const start=p.pendingHome;
    p.pendingHome=undefined;
    void start();changed();return;
   }
   if(a==='render'){
    if(!p.directFile?.unloaded||p.closed||locked(p))throw Error('preview_document_changed');
    const {file,info}=p.directFile;
    p.directFile.unloaded=false;p.fileReadId=undefined;
    void loadDirectPage(p,{file,info});
    return publicPage(p);
   }
   if(locked(p)){
    if(a!=='close'||!p.pendingTimedOutWrite)throw Error('preview_user_control');
    const lock=p.lockOperation;
    const {response}=await dialog.showMessageBox(window(),{type:'warning',message:'关闭结果未确认的网页？',detail:'未保存内容可能丢失。已经提交到网站的操作仍需核对。',buttons:['取消','关闭网页'],defaultId:0,cancelId:0});
    if(response!==1||p.closed||p.lockOperation&&p.lockOperation!==lock)throw Error('preview_user_control');
   }
   if(a==='close')return close(p.id);
   cancelOperation(p);
   if(a==='back'&&p.view.webContents.navigationHistory.canGoBack())p.view.webContents.navigationHistory.goBack();
   else if(a==='forward'&&p.view.webContents.navigationHistory.canGoForward())p.view.webContents.navigationHistory.goForward();
   else if(a==='reload'){if(p.directFile)void loadDirectPage(p);else p.view.webContents.reload();}
   else if(!['takeover','back','forward'].includes(a))throw Error('preview_action_denied');
   changed();return;
  }
  if(method==='annotations'){
   if(input.state.document!==p.document||p.loading||locked(p)&&input.state.active)return;
   p.annotations=input.state;await annotations(p);return;
  }
  const call=pending.get(input.changeId);if(!call||call.page!==p)return;
  clearTimeout(call.timer);pending.delete(input.changeId);
  if(input.state.document!==p.document)return call.resolve({changeId:input.changeId,error:'preview_document_changed'});
  const state=locked(p)?{...input.state,active:false}:input.state;
  p.annotations=state;call.resolve({...state,changeId:input.changeId});
  const w=window();
  if(input.focusComposer===true&&!input.state.error&&call.focusRevision===focusRevision&&p.id===selected&&!locked(p)
    &&w?.isFocused()&&(p.view.webContents.isFocused()||w.webContents.isFocused())){
   if(!w.webContents.isFocused())w.webContents.focus();
   return true;
  }
 });
 async function execute(actor,action,input,onCreate){
  const deadline=Date.now()+15000;
  if(action==='reveal-file'||action==='open-file'){
   if(typeof input.path!=='string'||!isAbsolute(input.path))throw Error('preview_system_action_unavailable');
   if(input.page!==undefined){
    const p=currentMorePage(actor.threadId,input.page),source=p.source;
    if(!atFileDocument(p,true))throw Error('preview_document_changed');
    const matches=source.kind==='message-file'
     ?source.messageId===input.file?.messageId&&source.destination===input.file?.destination&&source.resource===input.file?.resource
     :source.kind==='attachment'&&(action==='reveal-file'||!!p.resource)&&source.messageId===input.attachment?.messageId
      &&source.assetId===input.attachment?.assetId&&source.revision===input.attachment?.revision&&p.resource===input.resource;
    if(!matches)throw Error('preview_document_changed');
   }else if(selected)throw Error('preview_document_changed');
   let actual,canonical;
   try{actual=lstatSync(input.path);canonical=realpathSync.native(input.path);}catch(error){
    throw Error(error.code==='ENOENT'||error.code==='ENOTDIR'?'artifact_missing':'artifact_path_denied');
   }
   if(!actual.isFile()||actual.dev!==input.dev||actual.ino!==input.ino||canonical!==input.path)
    throw Error('artifact_path_denied');
   if(action==='open-file')return openFile(input.path,input);
   try{shell.showItemInFolder(input.path);}catch{throw Error('preview_system_open_failed');}
   return {requested:true};
  }
  if(action==='location-card'||action==='location-decision'){
   const request=permissions.get(input.id),p=request?.page;
   if(!request||request.actor.owner!==actor.owner||request.actor.threadId!==actor.threadId||p.document!==request.document||p.closed||p.view.webContents.isDestroyed())
    throw Error('preview_permission_expired');
   if(action==='location-card'){
    if(input.pageId!==undefined&&(input.pageId!==p.id||input.document!==request.document))throw Error('preview_permission_expired');
    request.cardId=input.cardId;p.locationApproval=input.cardId;
    window().webContents.send('homer:preview:show',publicPage(p));changed();return;
   }
   try{if(input.remember===true&&input.allow===true)saveGrant(request.key,true);}
    catch{finishPermission(request,false);throw Error('preview_permission_storage_failed');}
   finishPermission(request,input.allow===true);return;
  }
  if(action==='open'){
   if(input.pageId){
    return publicPage(page(input.pageId));
   }
   if(localSource(input.source)&&input.url)throw Error('preview_action_denied');
   const existing=[...pages.values()].find(p=>!p.pendingHome&&(input.user||p.agentAssigned)&&p.threadId===actor.threadId&&p.owner===actor.owner&&p.resource===input.resource&&Object.keys(p.source).length===Object.keys(input.source).length&&Object.keys(p.source).every(key=>p.source[key]===input.source[key])&&(!input.url||input.url===p.openingUrl||input.url===p.view.webContents.getURL()));
   if(existing){
    if(!input.user&&existing.inFlight)throw Error('preview_page_busy');
    if(!input.user&&existing.directFile&&existing.fileError){
     acquire(existing);
     await waitForWork(existing,loadDirectPage(existing,undefined,false),actor,deadline,{sent:true});
    }else if(input.user&&input.source.kind==='message-file'&&!existing.loading&&!locked(existing)&&!existing.inFlight){
     if(existing.directFile)void loadDirectPage(existing);else existing.view.webContents.reload();
    }
    return publicPage(existing);
   }
   const p=make({...actor,source:input.source,url:input.url});if(!input.user)acquire(p);p.agentAssigned=!input.user;p.loading=true;
   const startOpening=start=>{
    if(!onCreate)return start();
    p.pendingHome=start;onCreate();return Promise.resolve();
   };
   p.resource=input.resource;p.localPath=input.localPath;
   if(localSource(p.source)&&(!input.user||!p.resource&&!p.source.resource&&(readLocalFile||p.source.kind==='attachment'))){
    p.directFile={allowDirectory:input.localPicked===true&&input.user===true};
    const loaded=startOpening(()=>loadDirectPage(p));
    if(!input.user)await waitForWork(p,loaded,actor,deadline,{sent:true});
    else if(input.show!==false)window().webContents.send('homer:preview:show',publicPage(p));
    return publicPage(p);
   }
   const target=input.url??(input.source.kind==='message-file'?'homer-preview://'+p.id+'/local/'+(input.source.resource??'index.html'):input.source.kind==='attachment'?'homer-preview://'+p.id+'/attachment/'+(p.resource??'index.html'):input.source.url);
   p.openingUrl=target;
   const operation=p.operation;
   const loaded=startOpening(()=>p.view.webContents.loadURL(target).catch(error=>{
    if(!p.closed){p.loading=false;p.loadFailed=true;if(!p.resultUnknown)p.error=error.message;changed();}
   }).finally(()=>{p.openingUrl=undefined;}).then(()=>{
    if(!input.user&&(p.closed||p.operation!==operation))throw Error('preview_call_expired');
   }));
   if(input.user&&input.show!==false)window().webContents.send('homer:preview:show',publicPage(p));
   else if(!input.user)await waitForWork(p,loaded,actor,deadline,{sent:true});
   return publicPage(p);
  }
  if(action==='pause'||action==='turn-ended'){
   for(const request of permissions.values())
    if(sameTurn(request.actor,actor))finishPermission(request,false,true);
   for(const p of pages.values()){
    if(sameTurn(p.inFlightActor,actor))cancelOperation(p);
    if(sameTurn(p.readActor,actor))p.readActor=undefined;
   }
   return;
  }
  const p=page(input.pageId);
  const permissionPending=()=>[...permissions.values()].some(request=>request.page===p);
  if(action==='show'){
   if(input.control==='release'){
    if(p.inFlight)throw Error('preview_page_busy');
    return {...publicPage(p),released:true};
   }
   window().webContents.send('homer:preview:show',publicPage(p));
   return {...publicPage(p),displayRequested:true};
  }
  if(p.inFlight){p.readActor=undefined;throw Error('preview_page_busy');}
  if(action==='read'&&(p.loading||p.loadFailed||p.fileError)){
   if(input.document!==undefined&&input.document!==p.document)throw Error('preview_document_changed');
   if(!p.loading){p.readActor=actor;p.readDocument=p.document;}
   return {...publicPage(p),content:p.loading?'页面正在加载，请稍后重新读取。':'',offset:0,total:0,truncated:false};
  }
  if(p.directFile?.reader&&['act','screenshot','export_pdf'].includes(action))throw Error('file_preview_unsupported');
  const write=['act','navigate','close','export_pdf'].includes(action);
  const document=input.document??p.document;
  if(document!==p.document)throw Error('preview_document_changed');
  if(write){
   if(permissionPending()&&action!=='close')throw Error('preview_permission_pending');
   if(p.loading||action!=='close'&&(p.loadFailed||p.fileError))throw Error('preview_page_loading');
   if(!sameTurn(p.readActor,actor)||p.readDocument!==document)throw Error('preview_read_required');
   acquire(p);
  }
  if(action==='close')return close(p.id);
  const operation=++p.operation,dispatch=write?{sent:false}:undefined;
  const guard=(checkDocument=true)=>{
   page(p.id);
   if(operation!==p.operation)throw Error('preview_call_expired');
   if(Date.now()>=deadline)throw Error(write?'preview_call_expired':'preview_read_unconfirmed');
   if(checkDocument&&document!==p.document)throw Error('preview_document_changed');
  };
  const dispatchInput=()=>{
   guard();
   if(permissionPending())throw Error('preview_permission_pending');
   dispatch.sent=true;
  };
  const work=(async()=>{
   if(action==='read'){
    let result;
    if(p.directFile?.unloaded)throw Error('preview_page_unavailable');
    if(p.directFile?.reader){
     const {file}=p.directFile;
     const text=file&&decodePreviewText?.(file.bytes,file.mime.split(';')[0],file.filename);
     if(text===undefined)throw Error('file_preview_unsupported');
     const offset=Math.min(input.offset??0,text.length),end=offset+(input.length??6000);
     result={content:text.slice(offset,end),offset,total:text.length,truncated:end<text.length};
    }else result=await automation.read(p.view.webContents,input);
    guard();
    p.readActor=actor;p.readDocument=document;
    const related=[...pages.values()].filter(other=>other!==p&&!other.pendingHome&&!other.directFile&&(other.popupParentId===p.id||other.threadId===actor.threadId&&other.owner===actor.owner));
    return {...publicPage(p),...result,relatedPages:related.slice(0,20).map(other=>({pageId:other.id,url:other.view.webContents.getURL(),title:other.view.webContents.getTitle()})),relatedPagesTruncated:related.length>20};
   }
   if(action==='export_pdf'){
    // printToPDF runs page print handlers. Keep the input lock and recheck the document.
    dispatchInput();
    const pdf=await p.view.webContents.printToPDF({preferCSSPageSize:true,printBackground:true});
    guard();
    // desktop-runtime reads at most 16 MiB per JSON line, including the reply envelope.
    if(pdf.length>12*1024*1024-1024)return {error:'preview_pdf_too_large'};
    return {id:p.id,document,data:pdf.toString('base64')};
   }
   if(action==='screenshot'){const image=await p.view.webContents.capturePage(undefined,{stayHidden:true});guard();return {...publicPage(p),mime:'image/png',data:image.toPNG().toString('base64')};}
   if(action==='act'){
    if(input.action==='click'&&input.requestLocationApproval===true&&actor.turnId)p.locationContext=actor;
    try{
     const result=await automation.act(p.view.webContents,input,guard,dispatchInput,()=>{dispatch.sent=false;});
     guard(false);
     return {...publicPage(p),...result};
    }finally{p.locationContext=undefined;}
   }
   if(action==='navigate'){
    dispatchInput();
    if(localSource(p.source)){
     const url=new URL(input.url);
     try{
      const target=await execute(actor,'open',{source:{kind:'browser',...(actor.requestId?{requestId:actor.requestId}:{}),url:url.href,title:url.hostname}});
      guard();return target;
     }catch(error){
      if(error?.message==='preview_page_busy')dispatch.sent=false;
      throw error;
     }
    }
    await p.view.webContents.loadURL(input.url);guard(false);return publicPage(p);
   }
   throw Error('preview_action_denied');
  })();
  return waitForWork(p,work,actor,deadline,dispatch);
 }
 return {execute,selectedLocalFile(threadId,{pageId,document}){
  const p=page(pageId),file=p.directFile?.file;
  if(!p.localPicked||p.threadId!==threadId||p.source.kind!=='message-file'||p.source.messageId!=='local-preview'||p.source.resource||
     !file?.path||p.directFile.fileDocument!==document||p.document!==document||p.loading||locked(p))
   throw Error('preview_document_changed');
  return {path:file.path,sha256:file.sha256??createHash('sha256').update(file.bytes).digest('hex')};
 },expirePermissions(){for(const request of permissions.values())finishPermission(request,false,true);},
 releaseAll(){
  for(const p of pages.values())cancelOperation(p);
 },
 close(){
  for(const controller of fileReads.values())controller.abort();
  for(const id of [...pages.keys()])close(id);
  if(cover&&!cover.webContents.isDestroyed())cover.webContents.close();
  browserSession.protocol.unhandle('homer-preview');
 }};
}
