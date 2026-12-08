import {useLayoutEffect,useState} from 'react';
import {AnnotationReadPopover} from '../annotation-comment-form';
import '../annotation-marker.css';

export type OfficeReview={number:number;comment:string};
export type OfficeReviewAnchor={getBoundingClientRect:()=>DOMRect};

export function OfficeAnnotationReview({review,excerpt,anchor,viewport}:{review:OfficeReview;excerpt:string;anchor:OfficeReviewAnchor;viewport:HTMLElement}){
 const [open,setOpen]=useState(true);
 const [marker,setMarker]=useState<HTMLButtonElement|null>(null);
 useLayoutEffect(()=>{
  if(!marker)return;
  const element=marker;
  function position(){
   const bounds=viewport.getBoundingClientRect(),target=anchor.getBoundingClientRect();
   const visible=target.width>0&&target.height>0&&target.bottom>bounds.top&&target.top<bounds.bottom&&
    target.right>bounds.left&&target.left<bounds.right;
   const x=visible?Math.min(bounds.right-16,Math.max(bounds.left+16,target.left)):bounds.right-20;
   const y=visible?Math.min(bounds.bottom-16,Math.max(bounds.top+16,target.top)):bounds.top+20;
   element.style.left=x+'px';element.style.top=y+'px';
  }
  let frame=0;
  const update=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(position);};
  const observer=new ResizeObserver(update);observer.observe(viewport);
  window.addEventListener('scroll',update,true);
  window.addEventListener('resize',update);
  viewport.addEventListener('wheel',update,{passive:true});
  viewport.addEventListener('pointerup',update);
  position();
  return()=>{
   cancelAnimationFrame(frame);observer.disconnect();
   window.removeEventListener('scroll',update,true);
   window.removeEventListener('resize',update);
   viewport.removeEventListener('wheel',update);
   viewport.removeEventListener('pointerup',update);
  };
 },[marker,anchor,viewport]);
 const title='批注 '+review.number;
 return <>
  <button ref={setMarker} type="button" className="annotation-marker office-annotation-marker"
   aria-label={'查看'+title} aria-expanded={open} onClick={()=>setOpen(true)}>{review.number}</button>
  {marker&&open&&<AnnotationReadPopover title={title} excerpt={excerpt} comment={review.comment} anchor={marker}
   boundary={viewport} returnFocus={marker} onClose={()=>setOpen(false)}/>}
 </>;
}
