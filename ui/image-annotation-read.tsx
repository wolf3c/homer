import {useLayoutEffect,useRef,useState,type RefObject} from 'react';
import type {PreviewImageAnnotation} from '../src/preview-reference';
import {AnnotationReadPopover} from './annotation-comment-form';

type Size={width:number;height:number};
type Point={x:number;y:number};

function markerPositions(notes:readonly PreviewImageAnnotation[],image:Size,display:Size){
 const markers:Point[]=[];
 const gap=44;
 for(const {region} of notes){
  const origin={x:region.x*display.width/image.width,y:region.y*display.height/image.height};
  let marker=origin;
  if(display.width&&display.height){
   const options=[origin];
   for(let step=gap;step<=notes.length*gap;step+=gap){
    options.push({x:origin.x+step,y:origin.y},{x:origin.x-step,y:origin.y},
     {x:origin.x,y:origin.y+step},{x:origin.x,y:origin.y-step});
   }
   const available=options.find(({x,y})=>x>=0&&x<=display.width&&y>=0&&y<=display.height&&
    !markers.some(point=>Math.abs(point.x-x)<gap&&Math.abs(point.y-y)<gap));
   if(!available)return;
   marker=available;
  }
  markers.push(marker);
 }
 return markers;
}

export function ImageAnnotationRead({notes,numbers,image,picture,request,selected,onSelect}:{
 notes:readonly PreviewImageAnnotation[];numbers?:readonly number[];image:Size;picture:RefObject<HTMLImageElement|null>;
 request?:object;selected?:string;onSelect:(id?:string)=>void;
}){
 const layer=useRef<HTMLDivElement>(null);
 const [display,setDisplay]=useState<Size>({width:0,height:0});
 const [anchor,setAnchor]=useState<HTMLButtonElement|null>(null);
 const selectedRegion=useRef<HTMLSpanElement>(null);
 useLayoutEffect(()=>{
  const node=picture.current;
  if(!node)return;
  const measure=()=>{
   const {width,height}=node.getBoundingClientRect();
   setDisplay(previous=>previous.width===width&&previous.height===height?previous:{width,height});
  };
  measure();
  const observer=new ResizeObserver(measure);observer.observe(node);
  return()=>observer.disconnect();
 },[picture]);
 useLayoutEffect(()=>{
  if(!selected||!display.width)return;
  const frame=requestAnimationFrame(()=>{
   const target=selectedRegion.current,viewport=target?.closest<HTMLElement>('.canvas-image-body');
   if(!target||!viewport)return;
   const region=target.getBoundingClientRect(),bounds=viewport.getBoundingClientRect();
   viewport.scrollBy({
    top:region.top<bounds.top?region.top-bounds.top:Math.max(0,Math.min(region.bottom-bounds.bottom,region.top-bounds.top)),
    left:region.left<bounds.left?region.left-bounds.left:Math.max(0,Math.min(region.right-bounds.right,region.left-bounds.left)),
   });
  });
  return()=>cancelAnimationFrame(frame);
 },[selected,request,display.width,display.height]);

 const markers=markerPositions(notes,image,display);
 const index=notes.findIndex(note=>note.id===selected);
 const boundary=layer.current?.closest<HTMLElement>('.canvas-image-body');
 const overlay=layer.current?.closest<HTMLElement>('#canvas-panel')??boundary;
 return <>
  <div ref={layer} className="image-region-labels" style={display} aria-hidden="true">
  {notes.map(({id,region})=><span key={id} ref={selected===id?selectedRegion:undefined} className={'image-read-outline annotation-outline'+(selected===id?' image-history-highlight':'')} data-annotation-id={id} aria-hidden="true"
   style={{left:region.x/image.width*100+'%',top:region.y/image.height*100+'%',width:region.width/image.width*100+'%',height:region.height/image.height*100+'%'}}/>)}
  </div>
  <div className={markers?"image-region-labels":"image-marker-row"} style={markers?display:undefined} aria-label="图片批注">
  {notes.map(({id,region,comment},i)=>{
   const marker=markers?.[i],number=numbers?.[i]??i+1,open=selected===id;
   return <button type="button" key={id} ref={open?setAnchor:undefined}
    className="image-region-number image-read-marker" data-annotation-id={id}
    aria-label={'查看批注 '+number} aria-haspopup="dialog" aria-expanded={open}
    title={'区域 '+number+' · '+comment}
    style={marker?{left:display.width?marker.x:region.x/image.width*100+'%',top:display.height?marker.y:region.y/image.height*100+'%'}:undefined}
    onClick={()=>onSelect(open?undefined:id)}>
    <span className="annotation-marker" aria-hidden="true">{number}</span>
   </button>;
  })}
  {index>=0&&anchor&&anchor.dataset.annotationId===selected&&<AnnotationReadPopover
   title={'批注 '+(numbers?.[index]??index+1)} comment={notes[index]!.comment}
   anchor={anchor} returnFocus={anchor} container={overlay} boundary={boundary} onClose={()=>onSelect()}/>}
  </div>
 </>;
}
