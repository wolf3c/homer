import {lazy,Suspense,useRef,useState,type RefObject} from 'react';
import {AnnotationButton} from './annotation-button';
import type {ImageAnnotationControl} from './image-annotation';
import type {PreviewSaveHandoff} from './preview-reference';
import type {PreviewImageAnnotation} from '../src/preview-reference';

export type ImagePreviewNotes={width:number;height:number;notes:readonly PreviewImageAnnotation[];numbers?:readonly number[];highlight?:string};
export type SaveImageNotes=(notes:PreviewImageAnnotation[],size:{width:number;height:number},current:()=>boolean)=>Promise<PreviewSaveHandoff|undefined>;
export const editableImage=(mime:string)=>['image/png','image/jpeg','image/webp','image/gif'].includes(mime);
const ImageAnnotation=lazy(()=>import('./image-annotation'));
const noNotes:readonly PreviewImageAnnotation[]=[];

export function PreviewImageEditor({url,title,actions,control,history,draft,save,onDone,onLoadError}:{
 url:string;title:string;actions:HTMLElement;control:RefObject<ImageAnnotationControl|null>;
 history?:ImagePreviewNotes;draft?:ImagePreviewNotes;save?:SaveImageNotes;onDone:(handoff?:PreviewSaveHandoff,removedLast?:boolean)=>void;onLoadError?:()=>void;
}){
 const [edit,setEdit]=useState<{notes:readonly PreviewImageAnnotation[];size:Pick<ImagePreviewNotes,'width'|'height'>}>();
 const [selection,setSelection]=useState<{id:string;history?:ImagePreviewNotes}>();
 const activeSelection=selection?.history===history?selection:undefined;
 const highlight=activeSelection?.id;
 const [keyboard,setKeyboard]=useState(false);
 const [failed,setFailed]=useState(false),[notice,setNotice]=useState(''),[busy,setBusy]=useState(false);
 const saving=useRef(false),editor=useRef<ImageAnnotationControl|null>(null),toggle=useRef<HTMLButtonElement>(null);
 const current=useRef(true);
 const bindControl=(node:HTMLDivElement|null)=>{
  current.current=!!node;
  control.current=node?{
   cancel:()=>editor.current?.cancel(),
   editing:()=>!!editor.current?.editing(),
   escape:()=>{
    if(saving.current)return true;
    if(!edit)return false;
    if(editor.current?.escape())return true;
    stopEditing();return true;
   },
  }:null;
 };
 const shown=history??draft;
 function stopEditing(){
  editor.current?.cancel();setEdit(undefined);setNotice('');toggle.current?.focus({preventScroll:true});
 }
 async function finish(){
  if(!edit||!save||saving.current)return;
  if(editor.current?.editing()){setNotice('请先保存或取消正在编辑的批注。');return;}
  if(!edit.notes.length&&!draft?.notes.length){stopEditing();return;}
  saving.current=true;setBusy(true);setNotice('');
  try{
   const handoff=await save([...edit.notes],edit.size,()=>current.current);
   if(current.current){
    setEdit(undefined);
    const removedLast=!edit.notes.length;
    onDone(handoff,removedLast);
    if(removedLast)requestAnimationFrame(()=>{if(current.current)toggle.current?.focus({preventScroll:true});});
   }
  }catch(error){
   if(current.current)setNotice(error instanceof Error?error.message:'批注未保存，请重试。');
  }finally{saving.current=false;if(current.current)setBusy(false);}
 }
 const toolbar=<>
   {save&&<AnnotationButton ref={toggle} active={!!edit} className="image-annotation-toggle"
    disabled={busy||failed} aria-label={edit?'取消批注':'批注'} tooltip={edit?'取消批注':'开始图片批注'}
    tooltipContainer={actions} onClick={event=>{
     if(edit){stopEditing();return;}
     setKeyboard(event.detail===0);setNotice('');
     setEdit({notes:draft?.notes??noNotes,size:{width:draft?.width??0,height:draft?.height??0}});
    }}/>}
   {edit&&<button type="button" className="image-annotation-finish" disabled={busy||failed} aria-busy={busy||undefined} onClick={()=>void finish()}>完成</button>}
 </>;
 return <div ref={bindControl}>
  {notice&&<p role="alert">{notice}</p>}
  <Suspense fallback={<p role="status">加载图片批注器…</p>}>
   <ImageAnnotation preview toolbarAction={toolbar} session={!!edit} startWithKeyboard={!!edit&&keyboard} initialEnabled={false} readOnly={!edit||busy}
    url={url} title={title} actions={actions} control={editor} notes={edit?.notes??shown?.notes??noNotes}
    expectedSize={edit?undefined:shown} numbers={edit?undefined:shown?.numbers} readOnlyHighlight={edit?undefined:highlight??shown?.highlight}
    readOnlyFocusRequest={activeSelection??shown}
    onLoadError={()=>{setFailed(true);if(onLoadError)onLoadError();else setNotice('图片加载失败，已有备注仍可查看。');}}
    onSave={async(notes,size)=>{setEdit({notes,size});setNotice('');}}
    onRemove={id=>{setEdit(old=>old&&({...old,notes:old.notes.filter(note=>note.id!==id)}));}}/>
  </Suspense>
  {!edit&&shown?.notes.length?<ol className="preview-image-notes" aria-label="图片批注">
   {shown.notes.map((note,index)=><li key={note.id}><button type="button"
    aria-pressed={(highlight??shown.highlight)===note.id} onClick={()=>setSelection({id:note.id,history})}><strong>{shown.numbers?.[index]??index+1}</strong> {note.comment}</button></li>)}
  </ol>:null}
 </div>;
}
