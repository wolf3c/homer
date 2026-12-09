import './office-preview.css';
import {useEffect,useLayoutEffect,useMemo,useRef,useState,useSyncExternalStore} from 'react';
import {Popover} from '@base-ui/react/popover';
import {AnnotationCommentForm} from './annotation-comment-form';
import {previewTextAnnotations,type PreviewRequest,type PreviewSource,type PreviewTextAnnotation} from '../src/preview-reference';
import {mobileEvents} from './mobile-connection';
import type {mobileTransferConnection} from './mobile-connection';
import type {PreviewSaveHandoff} from './preview-reference';
import type {OfficeFormat,PreviewOfficeAnchor} from '../src/preview-office';

const address='homer-preview://office/index.html';
const origin='homer-preview://office';
function subscribeNativeOffice(callback:()=>void){
 window.addEventListener('homer-mobile-update',callback);
 return()=>window.removeEventListener('homer-mobile-update',callback);
}
type Target={anchor:PreviewOfficeAnchor;text:string};
type Geometry={x:number;y:number;width:number;height:number};
function readGeometry(value:unknown):Geometry|undefined{
 if(!value||typeof value!=='object')return;
 const {x,y,width,height}=value as Geometry;
 if([x,y,width,height].every(Number.isFinite)&&width>0&&height>0)return {x,y,width,height};
}
function editorBounds(frame:HTMLIFrameElement,body:HTMLElement,geometry?:Geometry){
 const view=frame.getBoundingClientRect(),box=body.getBoundingClientRect();
 const left=Math.max(0,box.left,view.left),top=Math.max(0,box.top,view.top);
 const right=Math.min(window.innerWidth,box.left+body.clientWidth,view.right);
 const bottom=Math.min(window.innerHeight,box.top+body.clientHeight,view.bottom);
 if(geometry){
  const x=Math.max(left,view.left+geometry.x),y=Math.max(top,view.top+geometry.y);
  const r=Math.min(right,view.left+geometry.x+geometry.width),b=Math.min(bottom,view.top+geometry.y+geometry.height);
  if(x<r&&y<b)return {rect:new DOMRect(x,y,r-x,b-y),nearby:true};
 }
 // Keep the fallback away from slide navigation above and sheet tabs below.
 return {rect:new DOMRect(Math.max(left,right-8),top+Math.max(0,bottom-top)/2,1,1),nearby:false};
}
function officeFocus(note?:PreviewTextAnnotation,number?:number){
 const target=note?.anchor?.representation==='office'?{anchor:note.anchor,text:note.text}:null;
 return {target,review:target&&note&&number?{number,comment:note.comment}:undefined};
}
type Props={
 blob:Blob;format:OfficeFormat;source:PreviewSource;enabled:boolean;notes:PreviewTextAnnotation[];
 mobile?:{connection:ReturnType<typeof mobileTransferConnection>;readEpoch:string};
 focus?:PreviewTextAnnotation;focusRequest?:string;historyNumber?:number;changed?:boolean;
 onSave:(reference:PreviewRequest)=>Promise<PreviewSaveHandoff|void>;onRemove:(id:string)=>void;
};

export function OfficePreview({blob,format,source,enabled,notes,mobile,focus,focusRequest,historyNumber,changed,onSave,onRemove}:Props){
 const frame=useRef<HTMLIFrameElement>(null),input=useRef<HTMLTextAreaElement>(null);
 const preview=useRef<HTMLDivElement>(null),popup=useRef<HTMLDivElement>(null);
 const editing=useRef<{id:string;trigger?:HTMLElement;existing:boolean}>(undefined),busy=useRef(false);
 const [editorError,setEditorError]=useState('');
 const [geometry,setGeometry]=useState<Geometry>(),[bounds,setBounds]=useState<ReturnType<typeof editorBounds>>();
 const [ready,setReady]=useState(false),[failed,setFailed]=useState(false),[notice,setNotice]=useState('');
 const [editor,setEditor]=useState<PreviewTextAnnotation>(),[pending,setPending]=useState(false);
 const annotate=useRef(enabled);annotate.current=enabled;
 const mobileAvailable=useSyncExternalStore(subscribeNativeOffice,()=>!!window.__homerOfficePreview,()=>false);
 const nativeSession=useRef<{id:string;nonce:string|undefined;locating:boolean}>(undefined);
 const requestedFocus=useRef<{id:string;locating:boolean}>(undefined);
 const focusedReader=useRef(false);
 function sendNative(type:string,detail:object={}){
  const session=nativeSession.current;
  if(session)window.ReactNativeWebView?.postMessage(JSON.stringify({type,nonce:session.nonce,session:session.id,...detail}));
 }
 function closeNative(){
  sendNative('html-close');nativeSession.current=undefined;
 }
 function openNative(note?:PreviewTextAnnotation,number?:number){
  if(!mobileAvailable||!mobile?.connection.current())return;
  closeNative();
  const {target,review}=officeFocus(note,number);
  nativeSession.current={id:crypto.randomUUID(),nonce:window.__homerMobileNonce,locating:!!target};
  sendNative('html-open',{title:source.title,office:{format,annotations:annotate.current,target,review}});
 }
 function post(type:string,detail:object){
  frame.current?.contentWindow?.postMessage({homerOffice:type,...detail},origin);
 }
 function begin(note:PreviewTextAnnotation,id:string,existing:boolean,trigger?:HTMLElement){
  editing.current={id,trigger,existing};
  setGeometry(undefined);setEditorError('');setNotice('');setEditor(note);
 }
 function close(restore=false){
  const active=editing.current;
  if(!active)return;
  const ownsFocus=restore&&!!popup.current?.contains(document.activeElement)&&document.hasFocus();
  if(ownsFocus&&active.trigger?.isConnected&&active.trigger.getClientRects().length)
   active.trigger.focus({preventScroll:true});
  if(!mobile)post('close-editor',{request:active.id,restore:ownsFocus&&document.activeElement!==active.trigger});
  if(requestedFocus.current?.id===active.id)requestedFocus.current=undefined;
  editing.current=undefined;
  setEditor(undefined);setEditorError('');setGeometry(undefined);setBounds(undefined);
 }
 function readMessage(office:unknown,target:unknown,request?:unknown,rect?:unknown){
  if(office==='loaded')setReady(true);
  if(office==='failed')setFailed(true);
  if(office==='geometry'&&typeof request==='string'&&editing.current?.id===request)setGeometry(readGeometry(rect));
  if(office!=='annotate'||!target||(!mobile&&typeof request!=='string'))return;
  if((mobile||!editing.current)&&!busy.current&&annotate.current){
   try{
    const suggestion=target as Target;
    const [note]=previewTextAnnotations([{anchor:suggestion.anchor,text:suggestion.text,id:crypto.randomUUID(),comment:'草稿'}]);
    if(note?.anchor?.representation==='office'&&note.anchor.office===format){
     begin({...note,comment:''},typeof request==='string'?request:crypto.randomUUID(),false);
     setGeometry(readGeometry(rect));
     return;
    }
   }catch{setNotice('此选区无法保存，请缩小选区后重试。');}
  }
  if(!mobile&&typeof request==='string'&&editing.current?.id!==request)post('close-editor',{request});
 }
 const onReaderMessage=useRef(readMessage);onReaderMessage.current=readMessage;
 function reportFocus(locating:boolean,located:unknown){
  setNotice(locating&&located!==true?'批注位置暂无法确认，原摘录和备注已保留。':'');
 }
 function request(note:PreviewTextAnnotation|undefined,number?:number,id=crypto.randomUUID(),edit=false){
  if(mobile){openNative(note,number);return;}
  const {target,review}=officeFocus(note,number);
  if(!target&&!focusedReader.current&&!edit)return;
  focusedReader.current=!!target;
  requestedFocus.current={id,locating:!!target};
  post('focus',{target,request:id,review,edit});
 }
 useEffect(()=>{
  let current=true,started=false;
  function message(event:MessageEvent){
   if(event.source!==frame.current?.contentWindow||event.origin!==origin)return;
   const {office,target,located,request,geometry}=event.data??{};
   if(office==='ready'&&!started){
    started=true;
    void blob.arrayBuffer().then(bytes=>{
     if(current)frame.current?.contentWindow?.postMessage({homerOffice:'load',bytes,format,annotations:annotate.current},origin,[bytes]);
    }).catch(()=>{if(current)setFailed(true);});
   }
   if(office==='focused'){
    const currentFocus=requestedFocus.current;
    if(currentFocus&&currentFocus.id===request){
     requestedFocus.current=undefined;
     if(editing.current?.id===request)setEditorError(located===true?'':'原文暂无法定位，摘录与批注已保留。');
     else reportFocus(currentFocus.locating,located);
    }
   }else onReaderMessage.current(office,target,request,geometry);
  }
  window.addEventListener('message',message);
  return()=>{current=false;window.removeEventListener('message',message);};
 },[blob,format]);
 const connection=mobile?.connection,readEpoch=mobile?.readEpoch;
 useEffect(()=>{
  if(!connection||!readEpoch)return;
  let disposed=false;
  function refresh(){if(!connection?.current())closeNative();}
  function closed(event:Event){if((event as CustomEvent<string>).detail===nativeSession.current?.id)nativeSession.current=undefined;}
  function read(event:Event){
   const {session,id,resource}=(event as CustomEvent<{session:string;id:number;resource?:string}>).detail;
   if(session!==nativeSession.current?.id||!connection?.current()||!(id===-1||resource==='original'))return;
   const reader=new FileReader();
   reader.onload=()=>{if(!disposed&&session===nativeSession.current?.id&&connection.current())
    sendNative('html-result',{id,mime:blob.type,data:String(reader.result).split(',')[1]});};
   reader.onerror=()=>{if(!disposed&&session===nativeSession.current?.id)sendNative('html-result',{id});};
   reader.readAsDataURL(blob);
  }
  function message(event:Event){
   const {session,office,target,located}=(event as CustomEvent<{session:string;office:string;target:unknown;located:boolean}>).detail;
   const currentSession=nativeSession.current;
   if(!currentSession||session!==currentSession.id||!connection?.current())return;
   if(office==='focused'&&currentSession.locating){reportFocus(true,located);currentSession.locating=false;}
   else onReaderMessage.current(office,target);
  }
  mobileEvents.addEventListener('connection',refresh);
  window.addEventListener('homer-html-read',read);
  window.addEventListener('homer-html-closed',closed);
  window.addEventListener('homer-office-message',message);
  return()=>{
   disposed=true;closeNative();
   mobileEvents.removeEventListener('connection',refresh);
   window.removeEventListener('homer-html-read',read);
   window.removeEventListener('homer-html-closed',closed);
   window.removeEventListener('homer-office-message',message);
  };
 },[blob,connection,readEpoch]);
 function edit(note:PreviewTextAnnotation,trigger?:HTMLElement){
  if(!annotate.current||(!ready&&!mobile)||busy.current||(!mobile&&editing.current))return;
  const id=crypto.randomUUID();
  begin({...note},id,true,trigger);
  request(note,undefined,id,!mobile);
 }
 const handledFocus=useRef<string>(undefined);
 useEffect(()=>{
  if(mobile){
   if(mobileAvailable&&!changed&&focus&&focusRequest)openNative(focus,historyNumber);
   return;
  }
  if(!ready)return;
  if(focus&&focusRequest&&historyNumber===undefined){
   if(handledFocus.current!==focusRequest&&!busy.current&&!editing.current&&enabled){
    handledFocus.current=focusRequest;
    edit(focus,preview.current?.querySelector<HTMLElement>('[data-office-note="'+CSS.escape(focus.id)+'"]')??undefined);
   }
  }else if(!editing.current)request(changed?undefined:focus,historyNumber);
 },[ready,changed,focus?.id,focusRequest,historyNumber,mobileAvailable,connection,readEpoch,enabled]);
 const editorId=editor?.id;
 const body=preview.current?.closest<HTMLElement>('[data-slot="canvas-split-body"]')??preview.current;
 const iframe=frame.current;
 const boundary=useMemo(()=>body&&iframe?[body,iframe]:undefined,[body,iframe]);
 const anchor=useMemo(()=>bounds&&iframe?{contextElement:iframe,getBoundingClientRect:()=>bounds.rect}:undefined,[bounds,iframe]);
 useLayoutEffect(()=>{
  if(!iframe||!body||!editorId)return;
  const update=()=>{
   const next=editorBounds(iframe,body,geometry);
   setBounds(previous=>previous?.nearby===next.nearby&&previous.rect.x===next.rect.x&&previous.rect.y===next.rect.y
    &&previous.rect.width===next.rect.width&&previous.rect.height===next.rect.height?previous:next);
  };
  update();
  const resize=new ResizeObserver(update);resize.observe(iframe);resize.observe(body);
  window.addEventListener('scroll',update,true);window.addEventListener('resize',update);
  return()=>{resize.disconnect();window.removeEventListener('scroll',update,true);window.removeEventListener('resize',update);};
 },[body,iframe,editorId,geometry]);
 useLayoutEffect(()=>{if(mobile&&editorId)input.current?.focus({preventScroll:true});},[editorId,!!mobile]);
 useEffect(()=>{
  if(editor&&(!enabled||editing.current?.existing&&!notes.some(note=>note.id===editor.id)))close();
 },[enabled,notes,editorId]);
 const current=useRef(true);
 useLayoutEffect(()=>{current.current=true;return()=>{current.current=false;};},[]);
 async function save(){
  const active=editing.current;
  if(!editor||!active||busy.current||!annotate.current)return;
  busy.current=true;setPending(true);setEditorError('');
  const sameEditor=()=>current.current&&editing.current===active;
  try{
   const candidate=notes.some(note=>note.id===editor.id)?notes.map(note=>note.id===editor.id?editor:note):[...notes,editor];
   const annotations=previewTextAnnotations(candidate);
   const handoff=await onSave({kind:'text',source,annotations});
   if(sameEditor()){
    close();
    handoff?.focus();
   }
  }catch(error){
   if(sameEditor())setEditorError(error instanceof Error?error.message:'批注保存失败，请重试。');
  }finally{
   busy.current=false;
   if(current.current)setPending(false);
  }
 }
 const target=editor?.anchor;
 const title=!mobile&&target?.representation==='office'&&target.office==='xlsx'
  ?`Office 批注 · ${target.sheetName} · ${target.range}`
  :'Office 批注';
 const form=editor&&<AnnotationCommentForm ref={input} title={title} excerpt={editor.text} value={editor.comment} busy={pending}
  error={editorError} onChange={comment=>{setEditor({...editor,comment});setEditorError('');}} onCancel={()=>close(true)} onSave={()=>void save()}
  onDelete={editing.current?.existing?()=>{onRemove(editor.id);close(true);}:undefined}/>;
 return <div ref={preview} className="office-preview">
  {changed&&<p className="canvas-note" role="status">文件已换版，原摘录和备注已保留。</p>}
  {mobile?mobileAvailable?<button type="button" onClick={()=>openNative(changed?undefined:focus,historyNumber)}>打开 Office 预览</button>:
   <p className="canvas-note">此设备暂无法显示 Office 预览。</p>:!failed&&<iframe ref={frame} title={source.title+' Office 预览'} src={address} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer"/>}
  {failed&&<p className="canvas-note" role="alert">无法打开 Office 预览。请核对文件格式、大小或密码保护。</p>}
  {notice&&<p className="canvas-note" role="status">{notice}</p>}
  {notes.length>0&&<div className="office-preview-notes" aria-label="Office 草稿批注">{notes.map(note=>
   <button key={note.id} type="button" data-office-note={note.id} aria-disabled={!enabled||pending||(!mobile&&!!editor)||undefined} onClick={event=>edit(note,event.currentTarget)}>{note.comment}</button>)}</div>}
  {mobile?form:editor&&bounds&&anchor&&<Popover.Root open onOpenChange={(open,details)=>{
   if(open)return;
   details.cancel();
   if(details.reason==='escape-key'&&!busy.current&&popup.current?.contains(document.activeElement)){
    const event=details.event as KeyboardEvent;
    if(!event.isComposing&&event.keyCode!==229)close(true);
   }
  }}>
   <Popover.Portal container={body??undefined}>
    <Popover.Positioner anchor={anchor}
     positionMethod="fixed" side={bounds.nearby?'bottom':'left'} align={bounds.nearby?'start':'center'} sideOffset={8} collisionBoundary={boundary}
     collisionPadding={8} sticky collisionAvoidance={{side:'flip',align:'shift'}} className="office-annotation-positioner">
     <Popover.Popup ref={popup} initialFocus={()=>input.current??false} finalFocus={false} aria-label="编辑文件批注" className="text-annotation-editor">{form}</Popover.Popup>
    </Popover.Positioner>
   </Popover.Portal>
  </Popover.Root>}
 </div>;
}
