import './office-preview.css';
import {useEffect,useRef,useState} from 'react';
import {createPortal} from 'react-dom';
import {AnnotationButton} from './annotation-button';
import {AnnotationCommentForm,AnnotationCommentView} from './annotation-comment-form';
import {previewTextAnnotations,type PreviewTextAnnotation} from '../src/preview-reference';

const origin='homer-preview://pdf';
type Props={
 blob:Blob;fallback:string;actions:HTMLElement|null;enabled:boolean;
 notes:PreviewTextAnnotation[];focus?:PreviewTextAnnotation;focusRequest?:string;history?:boolean;changed?:boolean;
 save:(notes:PreviewTextAnnotation[])=>Promise<void>;remove:(id:string)=>void;
};
export function PdfPreview({blob,fallback,actions,enabled,notes,focus,focusRequest,history,changed,save,remove}:Props){
 const frame=useRef<HTMLIFrameElement>(null),input=useRef<HTMLTextAreaElement>(null);
 const current=useRef(false),editable=useRef(false);
 const request=useRef<string|undefined>(undefined);
 const [status,setStatus]=useState<'loading'|'ready'|'failed'>('loading');
 const [mode,setMode]=useState(false),[editor,setEditor]=useState<PreviewTextAnnotation>();
 const [review,setReview]=useState(true),[pending,setPending]=useState(false),[error,setError]=useState('');
 const [located,setLocated]=useState(true);
 editable.current=enabled&&!history&&!editor&&!pending;
 function send(pdfCommand:string,detail:object={}){
  frame.current?.contentWindow?.postMessage({pdfCommand,...detail},origin);
 }
 useEffect(()=>{
  current.current=true;
  let started=false;
  function onMessage(event:MessageEvent){
   if(event.origin!==origin||event.source!==frame.current?.contentWindow)return;
   const data=event.data;
   if(data?.pdfReader==='ready'&&!started){
    started=true;
    void blob.arrayBuffer().then(bytes=>{
     if(current.current)frame.current?.contentWindow?.postMessage({pdfCommand:'load',bytes,enabled:editable.current},origin,[bytes]);
    }).catch(()=>{if(current.current)setStatus('failed');});
   }
   if(data?.pdfReader==='loaded')setStatus('ready');
   if(data?.pdfReader==='failed')setStatus('failed');
   if(data?.pdfReader==='mode')setMode(data.active===true);
   if(data?.pdfReader==='focused'&&request.current===data.request)setLocated(data.located===true);
   if(data?.pdfReader==='annotate'&&editable.current){
    try{
     const [note]=previewTextAnnotations([{...data.target,id:crypto.randomUUID(),comment:'草稿'}]);
     if(note?.pdf){setEditor({...note,comment:''});setError('');}
    }catch{setError('无法保存此选区，请缩小选区后重试。');}
   }
  }
  window.addEventListener('message',onMessage);
  return()=>{current.current=false;window.removeEventListener('message',onMessage);};
 },[blob]);
 useEffect(()=>{
  if(status!=='loading')return;
  const timer=setTimeout(()=>setStatus('failed'),12000);
  return()=>clearTimeout(timer);
 },[status]);
 useEffect(()=>{if(status==='ready')send('enabled',{enabled:editable.current});},[status,enabled,history,editor?.id,pending]);
 useEffect(()=>{
  if(status!=='ready')return;
  setReview(true);setLocated(true);
  const target=!changed&&focus?.pdf?{pdf:focus.pdf,text:focus.text}:null;
  request.current=target?crypto.randomUUID():undefined;
  send('focus',{target,request:request.current});
 },[status,focus?.id,focusRequest,changed]);
 useEffect(()=>{if(editor)input.current?.focus();},[editor?.id]);
 async function saveNote(){
  if(!editor||!enabled||pending)return;
  setPending(true);setError('');
  try{
   const next=notes.some(note=>note.id===editor.id)?notes.map(note=>note.id===editor.id?editor:note):[...notes,editor];
   await save(previewTextAnnotations(next));
   if(current.current)setEditor(undefined);
  }catch(error){
   if(current.current)setError(error instanceof Error&&error.message==='preview_source_mismatch'?
    '文件或批注位置已变化，请重新读取后再保存。':'无法保存批注，请核对来源后重试。');
  }finally{if(current.current)setPending(false);}
 }
 function closeReview(){
  setReview(false);request.current=undefined;send('focus',{target:null});
 }
 const label=mode?'退出 PDF 框选':'框选 PDF 区域批注';
 return <div className="office-preview">
  {actions&&status==='ready'&&enabled&&!history&&createPortal(
   <AnnotationButton active={mode} disabled={!!editor||pending} aria-label={label} tooltip={label}
    onClick={()=>send('mode',{active:!mode})}/>,actions)}
  {changed&&<p className="canvas-note" role="status">文件已换版，原摘录和备注已保留。</p>}
  {!located&&<p className="canvas-note" role="status">批注位置暂无法确认，原摘录和备注已保留。</p>}
  {status==='loading'&&<p role="status" className="canvas-note">正在载入 PDF…</p>}
  {status==='failed'?<iframe title="PDF 成果" src={fallback}/>:<iframe ref={frame} title="PDF 批注预览" src={origin+'/index.html'}
   sandbox="allow-scripts allow-same-origin" referrerPolicy="no-referrer"/>}
  {history&&focus&&review&&<AnnotationCommentView title="PDF 批注" excerpt={focus.text} comment={focus.comment} onClose={closeReview}/>}
  {!history&&notes.length>0&&<div className="office-preview-notes" aria-label="PDF 草稿批注">
   {notes.map(note=><button key={note.id} type="button" disabled={pending||!enabled} onClick={()=>{
    const target=note.pdf?{pdf:note.pdf,text:note.text}:null;
    request.current=crypto.randomUUID();
    send('focus',{target,request:request.current});setEditor(note);setError('');
   }}>{note.comment}</button>)}
  </div>}
  {editor?<AnnotationCommentForm ref={input} title="PDF 批注" excerpt={editor.text} value={editor.comment} busy={pending} error={error}
   onChange={comment=>setEditor({...editor,comment})} onCancel={()=>{setEditor(undefined);setError('');}}
   onSave={()=>void saveNote()} onDelete={notes.some(note=>note.id===editor.id)?()=>{remove(editor.id);setEditor(undefined);setError('');}:undefined}/>
   :error&&<p className="canvas-note" role="alert">{error}</p>}
 </div>;
}
