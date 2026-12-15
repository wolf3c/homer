import{createContext,useEffect,useId,useLayoutEffect,useRef,useState}from'react';
import type{BrowserPage,BrowserPreviewBridge,BrowserAnnotationState,BrowserAnnotationChange,PreviewLinkResult,PreviewWebOrigin}from'../src/browser-preview';
import{referenceKey,referencesOf,type PreviewSource,type PreviewRequest,type PreviewAnnotation}from'../src/preview-reference';
import{useAnnotationDraft,type AnnotationDraft}from'./annotation-draft';
import{connectionFetch}from'./web-connection-client';
import './browser-preview.css';
import{ArrowLeft,ArrowRight,RotateCw,MapPin,Clock,X,ChevronRight}from'lucide-react';
import{TooltipIconButton}from'./vendor/assistant-ui/attachment-icon-button';
import{PreviewToolbar}from'./preview-toolbar';
import{AnnotationButton}from'./annotation-button';
import{WebAnnotationHistory}from'./web-annotation-history';
import{attachmentMoreItems,attachmentResourceItems,localFallbackReason,localMoreItems,PreviewFileFallback,PreviewMoreMenu,runPreviewMore,type PreviewMoreItem,type PreviewMenuCommand}from'./preview-more';
declare global{interface Window{homerBrowserPreview?:BrowserPreviewBridge;}}
export const BrowserPreviewContext=createContext<{openLink:(url:string,trigger:HTMLAnchorElement)=>boolean;openReference:(reference:PreviewRequest,id?:string,history?:boolean,trigger?:HTMLElement)=>void;openDraftImage?:(tab:import('./canvas-panel').DraftImageTab,trigger?:HTMLElement)=>void;
 openLinkedImage?:(src:string,title:string,trigger:HTMLElement)=>void;
 openInlineImage?:(messageId:string,destination:string,title:string,trigger:HTMLElement)=>void;
 openImageAttachment?:(messageId:string,asset:import('../src/media-store.js').MediaView,trigger:HTMLElement,history?:import('./preview-image-editor').ImagePreviewNotes)=>void;
 pairedFile?:boolean;pairedHtmlAvailable?:boolean;pairedHtmlReadEpoch?:string;pairedOfficeReadEpoch?:string;pairedTransfer?:boolean;mobileOffline?:boolean;openFileAttachment?:(messageId:string,asset:import('../src/media-store.js').MediaView,trigger:HTMLElement)=>void}>({openLink:()=>false,openReference:()=>{}});
export function previewTargetProps(source:PreviewSource,target?:string){
 const destination=target??(source.kind==='message-file'?source.destination:
  source.kind==='attachment'?'/api/media/'+[source.messageId,source.assetId,source.revision].map(encodeURIComponent).join('/'):source.url);
 return {'data-preview-target':destination,'data-preview-message':source.messageId??(source.kind==='browser'?source.requestId:undefined)};
}
async function requestPreview<T>(threadId:string,source:PreviewSource,target:{url?:string;href?:string;show?:false}):Promise<T>{
 const response=await connectionFetch('/api/preview/open',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({threadId,source,...target})});
 const result=await response.json();if(!response.ok)throw Error(result.error??'网页打开未确认，请重试。');return result;
}
export const openBrowserPreview=(threadId:string,source:PreviewSource,url?:string,show?:false,origin?:PreviewWebOrigin)=>
 ['web','browser'].includes(source.kind)&&window.homerBrowserPreview?.openWeb
 ?window.homerBrowserPreview.openWeb({threadId,source:source as Extract<PreviewSource,{kind:'web'|'browser'}>,url,origin})
 :requestPreview<BrowserPage>(threadId,source,{url,show});
export const openPreviewLink=(threadId:string,source:PreviewSource,href:string)=>requestPreview<PreviewLinkResult>(threadId,source,{href});
export function useBrowserPages(threadId:string){
 const [pages,setPages]=useState<BrowserPage[]>([]),[error,setError]=useState('');
 useEffect(()=>{
  const bridge=window.homerBrowserPreview;setPages([]);if(!bridge||!threadId)return;let current=true,reading=false,again=false;
  const read=async()=>{if(reading){again=true;return;}reading=true;do{again=false;try{const next=await bridge.list(threadId);if(current){setPages(old=>JSON.stringify(old)===JSON.stringify(next)?old:next);setError('');}}catch{if(current)setError('网页列表读取失败，请重新打开预览。');}}while(again&&current);reading=false;};
  void read();const off=bridge.onChanged(()=>void read());return()=>{current=false;off();};
 },[threadId]);return{pages,error};
}
type LocationPanel={scope:string;session:symbol;grants?:string[];history?:boolean;busy?:boolean;notice?:string};
const locationLabel=(type:string)=>type==='geolocation-approximate'?'近似位置':'位置';
type Props={page:BrowserPage;annotationDraft:AnnotationDraft;onReference:import('./preview-reference').SavePreviewReference;enabled:boolean;focusId?:string;focusKey?:string;focusRequest?:string;historyNote?:PreviewAnnotation;historyNumber?:number;historySha256?:string;suspended?:boolean;isCurrent?:()=>boolean;onLocationApproval?:(id:string)=>void;onSourceView?:(page:BrowserPage)=>void};
const previewModal='[aria-modal="true"]:not(#canvas-panel),[data-slot="dialog-overlay"],.desktop-settings-backdrop,.desktop-feature-tour-backdrop';
export function previewBlockedByModal(){
 return !!document.querySelector('[data-preview-settings-open]')||
  Array.from(document.querySelectorAll(previewModal)).some(el=>el.checkVisibility({visibilityProperty:true}));
}
const previewOverlay=previewModal+', [role="dialog"]:not(#canvas-panel), [role="menu"], .browser-location-panel';
const overlaps=(a:DOMRect,b:DOMRect)=>Math.min(a.right,b.right)>Math.max(a.left,b.left)&&Math.min(a.bottom,b.bottom)>Math.max(a.top,b.top);
const positionProperty=/^(transform(?:Origin)?|translate|scale|rotate|top|right|bottom|left|inset.*)$/;
function changesPosition(effect:KeyframeEffect){
 const frames=effect.getKeyframes();
 return frames.some(frame=>Object.keys(frame).some(property=>
  positionProperty.test(property)&&frames.some(next=>next[property]!==frame[property])));
}
let layoutRevision=0;
export function BrowserPreview({page,annotationDraft,onReference,enabled:referenceEnabled,focusId:requestedFocus,focusKey,focusRequest,historyNote,historyNumber,historySha256,suspended=false,isCurrent=()=>true,onLocationApproval,onSourceView}:Props){
 const local=page.source.kind==='message-file'&&page.source.messageId==='local-preview';
 const draft=useAnnotationDraft(annotationDraft);
 const source=local&&page.source.kind==='message-file'?{...page.source,sha256:page.fileSha256}:page.source;
 const key=referenceKey({kind:'web',source,page:{id:page.id,url:page.url,title:page.title}});
 const reference=referencesOf(draft).find(r=>r.kind==='web'&&referenceKey(r)===key);
 const enabled=referenceEnabled&&!page.resource&&(!local||!!window.homerDesktopFiles?.addPreview&&(page.localPicked||!!reference))&&(page.source.kind!=='browser'||!!(page.source.requestId||page.source.messageId));
 const viewport=useRef<HTMLDivElement>(null),latest=useRef({page,onReference,enabled,isCurrent,history:!!historyNote});latest.current={page,onReference,enabled,isCurrent,history:!!historyNote};
 const locationPanel=useRef<HTMLElement>(null),locationButton=useRef<HTMLButtonElement>(null);
 const locationHistoryButton=useRef<HTMLButtonElement>(null),locationId=useId();
 const [location,setLocation]=useState<LocationPanel>();
 const [active,setActive]=useState(false),[syncing,setSyncing]=useState(false),[notice,setNotice]=useState('');
 const historyChanged=!!historySha256&&!page.loading&&page.fileSha256!==historySha256;
 const focusId=focusKey===key&&!historyChanged?requestedFocus:undefined;
 const historyPage=useRef<{request:string;document:number;id:string}>(undefined);
 if(historyNote&&focusRequest&&focusId&&!page.loading&&historyPage.current?.request!==focusRequest)
  historyPage.current={request:focusRequest,document:page.document,id:page.id};
 const showingHistory=!!historyNote&&!!focusId&&!page.loading&&!page.locked&&page.control==='user'&&
  historyPage.current?.request===focusRequest&&historyPage.current?.document===page.document&&historyPage.current?.id===page.id;
 const notes=!historyNote&&reference?.kind==='web'?reference.annotations:[];
 const state:BrowserAnnotationState={document:page.document,active:active&&!historyNote&&enabled&&!page.loading&&page.control==='user',
  revision:draft.revision,epoch:draft.epoch,notes:page.resource?[]:notes,
  ...(showingHistory&&historyNote?{focusId,focusRequest,historyNumber,historyNote:{...historyNote,comment:'',screenshot:undefined}}:
   focusId&&!historyNote?{focusId,focusRequest}:{})};
 const currentState=useRef(state);currentState.current=state;
 useEffect(()=>{if(page.control==='agent'||historyNote)setActive(false);},[page.control,historyNote]);
 useEffect(()=>{if(focusId&&enabled&&!historyNote)setActive(true);},[focusId,focusRequest,enabled,historyNote]);
 useEffect(()=>{
  const bridge=window.homerBrowserPreview;if(!bridge)return;
  let current=true;setSyncing(state.active);
  void bridge.annotations({pageId:page.id,threadId:page.threadId,state}).catch(()=>{if(current)setNotice('批注同步未确认，已保存备注仍在草稿中。');}).finally(()=>{if(current)setSyncing(false);});return()=>{current=false;};
 },[page.id,page.document,page.control,page.loading,draft.revision,active,enabled,focusId,focusRequest,historyNote,historyNumber,showingHistory]);
 useEffect(()=>{
  const bridge=window.homerBrowserPreview;if(!bridge)return;
  const off=bridge.onAnnotation((change:BrowserAnnotationChange)=>{
   if(change.pageId!==page.id)return;
   void(async()=>{
    const current=latest.current,before=annotationDraft.read();
    let error:string|undefined,handoff:import('./preview-reference').PreviewSaveHandoff|undefined;
    try{
     if(current.history||!current.enabled||!current.isCurrent()||change.document!==current.page.document||change.baseRevision!==before.revision||change.epoch!==before.epoch)throw Error('页面或草稿已变化，输入已保留，请重新保存。');
     const p=current.page;
     const capture=local?undefined:change.capture;
     const fresh=()=>Date.now()<change.expiresAt&&latest.current.isCurrent()&&latest.current.page.document===change.document&&annotationDraft.read().epoch===before.epoch&&annotationDraft.read().revision===before.revision;
     const file=capture?annotationDraft.imageFile(JSON.stringify([p.id,p.document,key,capture.hash]),new File([Uint8Array.from(atob(capture.data),char=>char.charCodeAt(0))],'网页批注.png',{type:'image/png'})):undefined;
     const saved=referencesOf(before).find(ref=>ref.kind==='web'&&referenceKey(ref)===key);
     const removing=saved?.kind==='web'&&saved.annotations.some(note=>!change.notes.some(candidate=>candidate.id===note.id));
     const focus=await current.onReference({kind:'web',source,page:{id:p.id,url:p.url,title:p.title},annotations:change.notes},file,fresh,undefined,capture,local?{pageId:p.id,document:p.document}:undefined);
     if(!removing)handoff=focus;
     if(!local&&change.captureFailed)setNotice('批注已保存，截图未附上。');
    }catch(e){error=e instanceof Error?e.message:'草稿保存尚未确认，输入已保留。';setNotice(error);}
    const after=annotationDraft.read(),p=latest.current.page;
    const saved=referencesOf(after).find(r=>r.kind==='web'&&referenceKey(r)===key);
    try{
     const focusComposer=!error&&p.document===change.document&&latest.current.isCurrent()&&handoff?.current();
     const transferred=await bridge.reply({pageId:page.id,changeId:change.changeId,...(focusComposer?{focusComposer:true}:{}),state:{document:p.document,active:currentState.current.active,revision:after.revision,epoch:after.epoch,notes:saved?.kind==='web'?saved.annotations:[],...(error?{error}:{})}});
     if(transferred)handoff?.focus();
    }catch{setNotice('草稿确认未送达，请重新核对保存结果。');}
   })();
  });return off;
 },[page.id,key,annotationDraft,local]);
 const fileUnavailable=!!page.fileError;
 const loadNotice=page.error||(fileUnavailable?'文件预览失败（'+page.fileError+'）。':historyChanged?'文件已换版，原备注已保留。':undefined);
 useEffect(()=>{setNotice('');},[page.id,page.document,page.loading]);
 useLayoutEffect(()=>{
  const bridge=window.homerBrowserPreview,node=viewport.current;if(!bridge||!node)return;
  let frame=0,disposed=false,overlays=new Set<Element>();
  let last:{key:string;panel:HTMLElement|null}|undefined;
  const moving=new Set<Animation>();
  const draw=()=>{
   if(disposed)return;
   const r=node.getBoundingClientRect(),panel=locationPanel.current,button=locationButton.current;
   if(panel&&button){
    const parent=panel.parentElement!.getBoundingClientRect();
    const offset=Math.max(8,Math.min(button.getBoundingClientRect().left-parent.left,parent.width-panel.offsetWidth-8))+'px';
    if(panel.style.marginInlineStart!==offset)panel.style.marginInlineStart=offset;
   }
   const current=new Set(document.querySelectorAll(previewOverlay));
   for(const el of overlays)if(!current.has(el))observer.unobserve(el);
   for(const el of current)if(!overlays.has(el))observer.observe(el);
   overlays=current;
   let covered=!!document.querySelector('[data-preview-settings-open]'),top=r.top;
   for(const el of overlays){
    if(el===panel)continue;
    const modal=el.matches(previewModal);
    if(!el.checkVisibility({visibilityProperty:true,opacityProperty:!modal}))continue;
    if(modal){covered=true;break;}
    const box=el.getBoundingClientRect();
    if(overlaps(r,box)){
     if(el.getAttribute('data-preview-native-more')===page.id)top=Math.max(top,Math.ceil(box.bottom));
     else covered=true;
    }
   }
   const bounds=suspended||covered||!r.width||r.bottom<=top?null:{x:r.x,y:top,width:r.width,height:r.bottom-top};
   // Electron clips to the window even when the CSS viewport cannot shrink further.
   const key=bounds?JSON.stringify([window.innerWidth,window.innerHeight,window.devicePixelRatio,bounds]):'';
   const waiting=bounds&&panel&&!panel.dataset.ready?panel:null;
   if(last?.key===key&&(!waiting||last.panel===waiting))return;
   const layout={key,panel:waiting};
   last=layout;
   void bridge.present({pageId:page.id,threadId:page.threadId,revision:++layoutRevision,bounds}).then(applied=>{
    if(applied&&!disposed&&last===layout&&waiting&&locationPanel.current===waiting&&node.getBoundingClientRect().top===r.top){
     waiting.dataset.ready='true';
     if(document.activeElement===button||document.activeElement===document.body)waiting.focus();
    }
   }).catch(()=>{
    if(disposed||last!==layout)return;
    last=undefined;
    setNotice('网页显示未确认，请重新打开。');
    if(waiting&&locationPanel.current===waiting&&!waiting.dataset.ready)setLocation(undefined);
   });
  };
  const schedule=()=>{
   if(disposed||frame)return;
   frame=requestAnimationFrame(()=>{
    frame=0;
    draw();
    if(moving.size)schedule();
   });
  };
  const observer=new ResizeObserver(schedule);observer.observe(node);
  const hasOverlay=(node:Node)=>node instanceof Element&&(node.matches(previewOverlay)||!!node.querySelector(previewOverlay));
  const affectsOverlay=(target:Element)=>target.matches(previewOverlay)||[...overlays].some(el=>target.contains(el));
  const portals=new MutationObserver(records=>{
   if(records.some(record=>record.type==='childList'
    ?[...record.addedNodes,...record.removedNodes].some(hasOverlay)
    :record.attributeName==='data-preview-settings-open'||affectsOverlay(record.target as Element)))schedule();
  });
  portals.observe(document.body,{subtree:true,childList:true,attributes:true,attributeFilter:[
   'role','aria-modal','class','style','hidden','data-preview-settings-open','data-anchor-hidden','data-open','data-closed','data-starting-style','data-ending-style',
  ]});
  const onMotion=(event:Event)=>{
   const target=event.target;
   if(!(target instanceof Element)||!affectsOverlay(target))return;
   if((event.type==='transitionstart'&&event instanceof TransitionEvent||event.type==='animationstart'&&event instanceof AnimationEvent)&&!event.pseudoElement){
    for(const animation of target.getAnimations()){
     const started=event instanceof TransitionEvent
      ?animation instanceof CSSTransition&&animation.transitionProperty===event.propertyName
      :animation instanceof CSSAnimation&&animation.animationName===event.animationName;
     if(!started||moving.has(animation)||!(animation.effect instanceof KeyframeEffect)||!changesPosition(animation.effect))continue;
     moving.add(animation);
     const settle=()=>{moving.delete(animation);schedule();};
     void animation.finished.then(settle,settle);
    }
   }
   schedule();
  };
  const motionEvents=['animationstart','animationend','animationcancel','transitionstart','transitionend','transitioncancel'];
  for(const event of motionEvents)document.addEventListener(event,onMotion);
  window.addEventListener('resize',schedule);window.addEventListener('scroll',schedule,true);
  draw();
  return()=>{
   disposed=true;cancelAnimationFrame(frame);moving.clear();observer.disconnect();portals.disconnect();
   for(const event of motionEvents)document.removeEventListener(event,onMotion);
   window.removeEventListener('resize',schedule);window.removeEventListener('scroll',schedule,true);
  };
 },[page.id,page.threadId,suspended,fileUnavailable]);
 useLayoutEffect(()=>()=>{void window.homerBrowserPreview?.present({pageId:page.id,threadId:page.threadId,revision:++layoutRevision,bounds:null}).catch(()=>{});},[page.id,page.threadId]);
 async function control(action:'takeover'|'back'|'forward'|'reload'){
  try{await window.homerBrowserPreview?.control({pageId:page.id,threadId:page.threadId,action});setNotice('');return true;}catch(e){setNotice(e instanceof Error?e.message:'网页操作未确认。');return false;}
 }
 const locationBridge=window.homerBrowserPreview;
 const url=new URL(page.url||'about:blank');
 const origin=url.protocol==='https:'&&!url.username&&!url.password&&['browser','web'].includes(page.source.kind)?url.origin:undefined;
 const scope=JSON.stringify([page.id,page.document,origin]);
 const shown=location?.scope===scope?location:undefined;
 useEffect(()=>{setLocation(current=>current?.scope===scope?current:undefined);},[scope]);
 const canManage=!!locationBridge?.locationGrants, settings=!!origin&&!!window.homerDesktopPermissions;
 const approval=page.locationApproval;
 const domain=url.protocol==='homer-preview:'?(page.source.kind==='message-file'?'本地 HTML':'HTML 附件'):url.host;
 const stamp={pageId:page.id,document:page.document};
 const canViewSource=!!onSourceView&&!suspended&&!page.loading&&!page.error&&url.protocol==='homer-preview:'&&url.hostname===page.id&&!url.search&&(
  page.source.kind==='message-file'&&url.pathname==='/local/'+(page.source.resource??'index.html')||
  page.source.kind==='attachment'&&!page.resource&&url.pathname==='/attachment/index.html'
 );
 const target={threadId:page.threadId,page:stamp};
 let items:PreviewMoreItem[]=[];
 if(locationBridge?.more&&!suspended&&!page.loading){
  if(fileUnavailable&&page.hasOriginal&&page.source.kind==='message-file')
   items=localMoreItems({...target,file:page.source},page.fileInfo?.filename??page.source.title,locationBridge.platform,
    undefined,!!page.fileInfo?.directory||page.fileError==='artifact_path_denied');
  else if(page.error)items=[];
  else if(['http:','https:'].includes(url.protocol)&&!url.username&&!url.password)
   items=[{label:'在默认浏览器中打开',input:{...target,action:'browser'}}];
  else if(url.hostname===page.id&&url.protocol==='homer-preview:'){
   const source=page.source;
   if(source.kind==='message-file'&&url.pathname==='/local/'+(source.resource??'index.html')&&!url.search)
    items=localMoreItems({...target,file:source},page.fileInfo?.filename??source.title,locationBridge.platform);
   else if(source.kind==='attachment'&&url.pathname==='/attachment/'+(page.resource??'index.html'))
    items=page.resource
     ?page.hasOriginal?attachmentResourceItems({...target,attachment:source,resource:page.resource},page.resource,locationBridge.platform):[]
     :attachmentMoreItems({...target,attachment:source});
  }
 }
 function dismissLocation(restore=false){
  setLocation(undefined);
  if(restore)locationButton.current?.focus();
 }
 useEffect(()=>{
  if(!shown)return;
  const outside=(event:PointerEvent)=>{
   const target=event.target as Node;
   if(!locationPanel.current?.contains(target)&&!locationButton.current?.contains(target))dismissLocation();
  };
  const escape=(event:KeyboardEvent)=>{
   const target=event.target as Node;
   if(event.key!=='Escape'||(target!==document.body&&!locationPanel.current?.contains(target)&&!locationButton.current?.contains(target)))return;
   event.preventDefault();
   event.stopPropagation();
   dismissLocation(true);
  };
  window.addEventListener('pointerdown',outside);
  document.addEventListener('keydown',escape,true);
  return()=>{
   window.removeEventListener('pointerdown',outside);
   document.removeEventListener('keydown',escape,true);
  };
 },[!!shown]);
 function updatePanel(session:symbol,patch:Partial<LocationPanel>){
  setLocation(current=>current?.session===session?{...current,...patch}:current);
 }
 async function readGrants(session:symbol,key?:string){
  updatePanel(session,{busy:true,notice:undefined});
  try{
   const grants=key?await locationBridge!.revokeLocation!(key):await locationBridge!.locationGrants!();
   updatePanel(session,{grants,busy:false});
  }catch{
   updatePanel(session,{busy:false,notice:'无法更新网站定位授权，请重试。'});
  }
 }
 function toggleLocation(){
  if(shown){dismissLocation(true);return;}
  const session=Symbol();
  setLocation({scope,session,history:!origin});
  if(canManage)void readGrants(session);
 }
 async function openLocationSettings(session:symbol){
  const manual='请在电脑的系统设置中打开「隐私与安全性」下的定位服务或位置设置。';
  updatePanel(session,{busy:true,notice:undefined});
  try{
   const result=await window.homerDesktopPermissions?.openSystemSettings('location');
   updatePanel(session,{busy:false,notice:result&&'ok'in result&&result.ok&&result.code!=='manual_navigation'?'请核对电脑的定位设置，再从原网页重新请求位置。':manual});
  }catch{updatePanel(session,{busy:false,notice:manual});}
 }
 const siteGrants=shown?.grants?.filter(key=>key.split(' ')[0]===origin);
 const grants=shown?.history?shown.grants:siteGrants;
 const siteButton=(canManage||settings)&&<button type="button" className="aui-button-icon" ref={locationButton} title="网站定位权限" aria-label="网站定位权限" aria-expanded={!!shown} aria-controls={shown?locationId:undefined} onClick={toggleLocation}><MapPin size={16} aria-hidden/></button>;
 const pageCurrent=()=>latest.current.isCurrent()&&latest.current.page.id===stamp.pageId&&latest.current.page.document===stamp.document;
 function runItem({input}:PreviewMoreItem){
  void runPreviewMore(input,pageCurrent,(message,code)=>{
   if(input.action==='reveal'&&page.directFile&&code&&['artifact_missing','artifact_changed','artifact_path_denied'].includes(code))return;
   setNotice(message);
  });
 }
 const moreCommands:PreviewMenuCommand[]=items.map(item=>({label:item.label,run:()=>runItem(item)}));
 if(canViewSource)moreCommands.unshift({label:'查看源码',changesView:true,run:()=>{if(isCurrent())onSourceView?.(page);}});
 const canRetryFile=fileUnavailable&&!page.fileInfo?.directory&&
  !['artifact_path_denied','message_file_path_unsupported'].includes(page.fileError??'')&&
  (page.fileError!=='file_type_or_size_denied'||!!page.fileInfo);
 return <div className="browser-preview" data-location-open={shown?'true':undefined}>{!fileUnavailable&&<PreviewToolbar
  more={<PreviewMoreMenu key={JSON.stringify([page.id,page.document])} nativePageId={page.id} items={moreCommands}/>} title={page.title} detail={page.loading?domain+' · 加载中':domain} identityStart={siteButton} identityEnd={approval&&<button type="button" className="aui-button-icon browser-location-pending" title="查看定位审批" aria-label="查看定位审批" onClick={()=>{dismissLocation();onLocationApproval?.(approval);}}><Clock size={16} aria-hidden/><span>待审批</span></button>} leading={<>{([{action:'back',label:'后退',Icon:ArrowLeft},{action:'forward',label:'前进',Icon:ArrowRight},{action:'reload',label:'重新加载',Icon:RotateCw}]as const).map(({action,label,Icon})=><TooltipIconButton side="top" key={action} disabled={page.locked} aria-label={label} tooltip={label} onClick={()=>void control(action)}><Icon size={16} aria-hidden/></TooltipIconButton>)}</>}>
  <AnnotationButton disabled={!!historyNote||!enabled||fileUnavailable||page.loading||syncing||page.locked} aria-busy={syncing} active={active} aria-label="批注" tooltip={active?'退出网页批注':'选择网页元素批注'} onClick={()=>void control('takeover').then(ok=>{if(ok)setActive(value=>!value);})}/>
 </PreviewToolbar>}
 {shown&&<section className="browser-location-panel" id={locationId} ref={locationPanel} tabIndex={-1} aria-labelledby={locationId+'-title'}>
  <header><div><h2 id={locationId+'-title'}>{shown.history?'已记住的网站':'网站定位'}</h2>{!shown.history&&origin&&<p>{origin}</p>}</div><button type="button" aria-label="关闭网站定位" onClick={()=>dismissLocation(true)}><X size={16} aria-hidden/></button></header>
  {!shown.history&&origin&&approval&&<p role="status">等待定位审批</p>}
  {!shown.history&&origin&&!approval&&page.locationDenied&&<p role="status">上次请求未获准</p>}
  {!!grants?.length&&<ul>{grants.map(key=>{
   const [site,type]=key.split(' '),label=locationLabel(type);
   return <li key={key}><span>{shown.history&&<>{site}<br/></>}{label}{!shown.history&&' · 已记住'}</span><button type="button" disabled={shown.busy} aria-label={'撤销 '+site+' 的'+label+'授权'} onClick={()=>{locationPanel.current?.focus();void readGrants(shown.session,key);}}>撤销</button></li>;
  })}</ul>}
  {grants?.length===0&&<p>{shown.history?'没有已记住的网站定位授权。':'未保存授权'}</p>}
  {canManage&&!shown.grants&&(shown.busy?<p role="status">正在读取网站定位授权…</p>:<button type="button" onClick={()=>void readGrants(shown.session)}>重新读取授权</button>)}
  {shown.notice&&<p role="status">{shown.notice}</p>}
  {shown.history?(origin&&<button type="button" onClick={()=>{const panel=locationPanel.current;updatePanel(shown.session,{history:false});requestAnimationFrame(()=>{if(locationPanel.current===panel)locationHistoryButton.current?.focus();});}}>返回当前站点</button>):<footer>
   {settings&&<button type="button" aria-disabled={!!shown.busy} onClick={()=>{if(!shown.busy)void openLocationSettings(shown.session);}}>打开系统位置设置</button>}
   {canManage&&<button type="button" ref={locationHistoryButton} onClick={()=>{locationPanel.current?.focus();updatePanel(shown.session,{history:true});}}>已记住的网站<ChevronRight size={14} aria-hidden/></button>}
  </footer>}
 </section>}
 {!fileUnavailable&&(notice||loadNotice)&&<p role="status" className="canvas-note">{notice||loadNotice}</p>}
 {showingHistory&&historyNote&&<WebAnnotationHistory key={focusRequest} note={historyNote} number={historyNumber}/>}
 <div className={'browser-preview-viewport'+(fileUnavailable?' browser-preview-file-fallback':'')} ref={viewport} aria-label="内置网页内容">
  <span className="sr-only" role="status">{page.locked?(page.error||"AI 正在操作此页"):""}</span>
  {fileUnavailable?<PreviewFileFallback name={page.fileInfo?.filename??page.source.title}
   size={page.fileInfo?.directory?undefined:page.fileInfo?.size} source="本地文件" alert
   reason={localFallbackReason(page.fileInfo,locationBridge?.platform,page.fileError==='file_type_or_size_denied'&&!!page.fileInfo)??loadNotice}
   notice={notice} actions={<>
    {canRetryFile&&<button type="button" disabled={page.locked||suspended} onClick={event=>{if(event.isTrusted&&pageCurrent())void control('reload');}}>重试读取</button>}
    {items.map(item=><button type="button" key={item.input.action} disabled={page.locked} onClick={event=>{if(event.isTrusted)runItem(item);}}>{item.label}</button>)}
   </>}/>:suspended&&<p>关闭对话框后继续查看网页。</p>}
 </div></div>;
}
export function AttachmentBrowserPreview(props:Omit<Props,'page'>&{threadId:string;source:PreviewSource;onFileError?:(code:string)=>void}){
 const [page,setPage]=useState<BrowserPage>(),[error,setError]=useState('');const{pages}=useBrowserPages(props.threadId);
 useEffect(()=>{let alive=true;void(async()=>{try{const existing=(await window.homerBrowserPreview!.list(props.threadId)).find(p=>!p.fileError&&referenceKey({kind:'web',source:p.source})===referenceKey({kind:'web',source:props.source}));const next=existing??await openBrowserPreview(props.threadId,props.source);if(alive)setPage(next);}catch(e){if(alive)setError(e instanceof Error?e.message:'HTML 打开未确认。');}})();return()=>{alive=false;};},[props.threadId,referenceKey({kind:'web',source:props.source})]);
 const actual=pages.find(p=>p.id===page?.id)??page;
 const fileError=error||actual?.fileError;
 useEffect(()=>{if(fileError)props.onFileError?.(fileError);},[fileError,actual?.document]);
 return error?<p role="alert">{error}</p>:actual?<BrowserPreview {...props} page={actual}/>:<p role="status">正在打开 HTML…</p>;
}
