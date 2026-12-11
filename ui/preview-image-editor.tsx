import {lazy,Suspense,useLayoutEffect,useRef,useState,type RefObject} from 'react';
import {AnnotationButton} from './annotation-button';
import type {ImageAnnotationControl} from './image-annotation';
import type {PreviewImportGuard,PreviewSaveHandoff} from './preview-reference';
import type {PreviewImageAnnotation} from '../src/preview-reference';

export type ImagePreviewNotes={width:number;height:number;notes:readonly PreviewImageAnnotation[];numbers?:readonly number[];highlight?:string};
export type SaveImageNotes=(notes:PreviewImageAnnotation[],size:{width:number;height:number},current:PreviewImportGuard)=>Promise<PreviewSaveHandoff|void>;
export type ImagePreviewControl={canLeave:()=>boolean;escape:()=>boolean};
export const editableImage=(mime:string)=>['image/png','image/jpeg','image/webp','image/gif'].includes(mime);
const ImageAnnotation=lazy(()=>import('./image-annotation'));
const noNotes:readonly PreviewImageAnnotation[]=[];

export function PreviewImageEditor({url,title,actions,control,history,draft,save,captureDraft,onLoadError}:{
 url:string;title:string;actions:HTMLElement;control:RefObject<ImagePreviewControl|null>;
 history?:ImagePreviewNotes;draft?:ImagePreviewNotes;save?:SaveImageNotes;captureDraft?:()=>PreviewImportGuard;onLoadError?:()=>void;
}){
 const [editing,setEditing]=useState(false),[keyboard,setKeyboard]=useState(false);
 const [failed,setFailed]=useState(false),[notice,setNotice]=useState('');
 const editor=useRef<ImageAnnotationControl|null>(null),toggle=useRef<HTMLButtonElement>(null);
 const shown=editing?draft:history??draft;
 const canLeave=()=>editor.current?.canLeave()??true;
 function stopEditing(){
  editor.current?.cancel();
  setEditing(false);setNotice('');
  toggle.current?.focus({preventScroll:true});
 }
 useLayoutEffect(()=>{
  const value={canLeave,escape:()=>{
   if(!editing)return editor.current?.escape()??false;
   if(editor.current?.cancelKeyboardSelection()){setNotice('');return true;}
   if(!canLeave())return true;
   if(!editor.current?.escape())stopEditing();
   return true;
  }};
  control.current=value;
  return()=>{if(control.current===value)control.current=null;};
 },[editing,control]);
 const toolbar=save&&<AnnotationButton ref={toggle} active={editing} className="image-annotation-toggle"
   disabled={failed} aria-label={editing?'退出图片批注':'批注'} tooltip={editing?'退出图片批注':'开始图片批注'}
   tooltipContainer={actions} onClick={event=>{
    if(editing){if(canLeave())stopEditing();return;}
    setKeyboard(event.detail===0);setNotice('');setEditing(true);
   }}/>;
 return <>
  {notice&&<p role="alert">{notice}</p>}
  <Suspense fallback={<p role="status">加载图片批注器…</p>}>
   <ImageAnnotation preview toolbarAction={toolbar??null} session={editing} startWithKeyboard={editing&&keyboard} initialEnabled={false} readOnly={!editing}
    url={url} title={title} actions={actions} control={editor} notes={shown?.notes??noNotes}
    expectedSize={editing?undefined:shown} numbers={editing?undefined:shown?.numbers} readOnlyHighlight={editing?undefined:shown?.highlight} readOnlyRequest={history}
    captureDraft={captureDraft}
    onLoadError={()=>{setFailed(true);if(onLoadError)onLoadError();else setNotice('图片加载失败，已有备注仍可查看。');}}
    onSave={async(notes,size,current)=>{
     if(!save)throw Error('当前草稿无法保存批注。');
     return save(notes,size,current);
    }}
    onRemove={async(id,size,current)=>{
     if(!save)throw Error('当前草稿无法保存批注。');
     await save((draft?.notes??noNotes).filter(note=>note.id!==id),size,current);
    }}/>
  </Suspense>
 </>;
}
