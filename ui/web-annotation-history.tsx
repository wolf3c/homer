import {useRef,useState} from 'react';
import {AnnotationCommentView} from './annotation-comment-form';
import type {PreviewAnnotation} from '../src/preview-reference';
import './annotation-marker.css';

export function WebAnnotationHistory({note,number=1}:{note:PreviewAnnotation;number?:number}){
 const [open,setOpen]=useState(true);
 const button=useRef<HTMLButtonElement>(null);
 function close(){
  setOpen(false);button.current?.focus({preventScroll:true});
 }
 return <div className="web-annotation-history" onKeyDown={event=>{
  if(open&&event.key==='Escape'){event.stopPropagation();close();}
 }}>
  <button className="annotation-marker" type="button" aria-expanded={open} aria-label={'查看批注 '+number}
   ref={button} onClick={()=>setOpen(value=>!value)}>{number}</button>
  {open&&<AnnotationCommentView title={'批注 '+number} excerpt={note.element} comment={note.comment} onClose={close}/>}
 </div>;
}
