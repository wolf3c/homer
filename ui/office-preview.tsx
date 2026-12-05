import './office-preview.css';
import {useEffect,useRef,useState,useSyncExternalStore} from 'react';
import {AnnotationCommentForm} from './annotation-comment-form';
import {previewTextAnnotations,type PreviewRequest,type PreviewSource,type PreviewTextAnnotation} from '../src/preview-reference';
import {mobileEvents} from './mobile-connection';
import type {mobileTransferConnection} from './mobile-connection';
import type {OfficeFormat,PreviewOfficeAnchor} from '../src/preview-office';

const address='homer-preview://office/index.html';
const origin='homer-preview://office';
function subscribeNativeOffice(callback:()=>void){
 window.addEventListener('homer-mobile-update',callback);
 return()=>window.removeEventListener('homer-mobile-update',callback);
}
type Target={anchor:PreviewOfficeAnchor;text:string};
type Props={
 blob:Blob;format:OfficeFormat;source:PreviewSource;enabled:boolean;notes:PreviewTextAnnotation[];
 mobile?:{connection:ReturnType<typeof mobileTransferConnection>;readEpoch:string};
 focus?:PreviewTextAnnotation;focusRequest?:string;changed?:boolean;
 onSave:(reference:PreviewRequest)=>Promise<void>;onRemove:(id:string)=>void;
};

export function OfficePreview({blob,format,source,enabled,notes,mobile,focus,focusRequest,changed,onSave,onRemove}:Props){
 const frame=useRef<HTMLIFrameElement>(null),input=useRef<HTMLTextAreaElement>(null);
 const [ready,setReady]=useState(false),[failed,setFailed]=useState(false),[notice,setNotice]=useState('');
 const [editor,setEditor]=useState<PreviewTextAnnotation>(),[pending,setPending]=useState(false);
 const annotate=useRef(enabled);annotate.current=enabled;
 const mobileAvailable=useSyncExternalStore(subscribeNativeOffice,()=>!!window.__homerOfficePreview,()=>false);
 const nativeSession=useRef<{id:string;nonce:string|undefined}>(undefined);
 function sendNative(type:string,detail:object={}){
  const session=nativeSession.current;
  if(session)window.ReactNativeWebView?.postMessage(JSON.stringify({type,nonce:session.nonce,session:session.id,...detail}));
 }
 function closeNative(){
  sendNative('html-close');nativeSession.current=undefined;
 }
 function openNative(note?:PreviewTextAnnotation){
  if(!mobileAvailable||!mobile?.connection.current())return;
  closeNative();
  nativeSession.current={id:crypto.randomUUID(),nonce:window.__homerMobileNonce};
  const target=note?.anchor?.representation==='office'?{anchor:note.anchor,text:note.text}:undefined;
  sendNative('html-open',{title:source.title,office:{format,annotations:annotate.current,target}});
 }
 function readMessage(office:unknown,target:unknown,located:unknown){
  if(office==='loaded')setReady(true);
  if(office==='failed')setFailed(true);
  if(office==='focused')setNotice(located?'':'批注位置暂无法确认，原摘录和备注已保留。');
  if(office==='annotate'&&annotate.current&&target){
   const suggestion=target as Target;
   try{
    const [note]=previewTextAnnotations([{...suggestion,id:crypto.randomUUID(),comment:'草稿'}]);
    if(note?.anchor?.representation==='office'&&note.anchor.office===format)setEditor({...note,comment:''});
   }catch{setNotice('此选区无法保存，请缩小选区后重试。');}
  }
 }
 const onReaderMessage=useRef(readMessage);onReaderMessage.current=readMessage;
 function request(target:PreviewTextAnnotation|undefined,request:string){
  if(target?.anchor?.representation!=='office')return;
  if(mobile)openNative(target);
  else frame.current?.contentWindow?.postMessage({homerOffice:'focus',target,request},origin);
 }
 useEffect(()=>{
  let current=true,started=false;
  function message(event:MessageEvent){
   if(event.source!==frame.current?.contentWindow||event.origin!==origin)return;
   const {office,target,located}=event.data??{};
   if(office==='ready'&&!started){
    started=true;
    void blob.arrayBuffer().then(bytes=>{
     if(current)frame.current?.contentWindow?.postMessage({homerOffice:'load',bytes,format,annotations:annotate.current},origin,[bytes]);
    }).catch(()=>{if(current)setFailed(true);});
   }
   onReaderMessage.current(office,target,located);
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
   if(session===nativeSession.current?.id&&connection?.current())onReaderMessage.current(office,target,located);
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
 useEffect(()=>{
  if(changed)return;
  if(!mobile&&ready)request(focus,focusRequest??'');
  if(mobile&&mobileAvailable&&focus&&focusRequest)openNative(focus);
 },[ready,changed,focus?.id,focusRequest,mobileAvailable,connection,readEpoch]);
 useEffect(()=>{if(editor)input.current?.focus();},[editor?.id]);
 const current=useRef(true);
 useEffect(()=>{current.current=true;return()=>{current.current=false;};},[]);
 async function save(){
  if(!editor||pending||!annotate.current)return;
  setPending(true);setNotice('');
  try{
   const annotations=previewTextAnnotations([...notes.filter(note=>note.id!==editor.id),editor]);
   await onSave({kind:'text',source,annotations});
   if(current.current)setEditor(undefined);
  }catch(error){
   if(current.current)setNotice(error instanceof Error?error.message:'批注保存失败，请重试。');
  }finally{if(current.current)setPending(false);}
 }
 return <div className="office-preview">
  {changed&&<p className="canvas-note" role="status">文件已换版，原摘录和备注已保留。</p>}
  {mobile?mobileAvailable?<button type="button" onClick={()=>openNative(changed?undefined:focus)}>打开 Office 预览</button>:
   <p className="canvas-note">此设备暂无法显示 Office 预览。</p>:!failed&&<iframe ref={frame} title={source.title+' Office 预览'} src={address} sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer"/>}
  {failed&&<p className="canvas-note" role="alert">无法打开 Office 预览。请核对文件格式、大小或密码保护。</p>}
  {notice&&<p className="canvas-note" role="status">{notice}</p>}
  {notes.length>0&&<div className="office-preview-notes" aria-label="Office 草稿批注">{notes.map(note=>
   <button key={note.id} type="button" onClick={()=>{request(note,note.id);setEditor(note);}}>{note.comment}</button>)}</div>}
  {editor&&<AnnotationCommentForm ref={input} title="Office 批注" excerpt={editor.text} value={editor.comment} busy={pending}
   onChange={comment=>setEditor({...editor,comment})} onCancel={()=>setEditor(undefined)} onSave={()=>void save()}
   onDelete={notes.some(note=>note.id===editor.id)?()=>{onRemove(editor.id);setEditor(undefined);}:undefined}/>}
 </div>;
}
