import{AnnotationButton}from'./annotation-button';
import {useCallback,useLayoutEffect,useRef,useState,type KeyboardEvent,type MutableRefObject,type ReactNode} from 'react';
import {createPortal} from 'react-dom';
import {Annotorious,ImageAnnotator,ImageAnnotationPopup,useAnnotator,useAnnotations,useSelection,type PopupProps} from '@annotorious/react';
import {ShapeType,UserSelectAction,type Rectangle,type ImageAnnotator as Annotator,type ImageAnnotation as NativeAnnotation} from '@annotorious/annotorious';
import {AnnotationCommentForm} from './annotation-comment-form';
import {ImageAnnotationRead} from './image-annotation-read';
import {previewImageAnnotations,type PreviewImageAnnotation} from '../src/preview-reference';
import '@annotorious/react/annotorious-react.css';
import './image-annotation.css';
import {PreviewImageViewport} from './preview-image-viewport';
import type {PreviewSaveHandoff} from './preview-reference';

// The composer owns saved notes and File identity; the native store is only
// the current projection plus temporary drawing/handle edits.
export type ImageAnnotationControl={escape:()=>boolean;cancel:()=>void;editing:()=>boolean;canLeave:()=>boolean;cancelKeyboardSelection:()=>boolean};
type Pending={cancel:()=>void;busy:()=>boolean;canLeave:()=>boolean};
type Current=()=>boolean;
type SaveRegions=(items:PreviewImageAnnotation[],current:Current)=>Promise<PreviewSaveHandoff|void>;
type Point={x:number;y:number};
const note=(a:NativeAnnotation)=>String(a.bodies.find(b=>b.purpose==='commenting')?.value??'');
const saved=(items:NativeAnnotation[])=>items.filter(a=>note(a).trim()&&a.properties?.homerOrder).sort((a,b)=>a.properties!.homerOrder-b.properties!.homerOrder);
// 3.9.5's rectangle editor can publish the previous bounds with fresh x/y/w/h.
// Serialize the native rectangle itself, not its lagging derived bounding box.
const coordinates=(a:NativeAnnotation)=>{
 const g=(a.target.selector as Rectangle).geometry;
 if(!g.rot)return {x:g.x,y:g.y,width:g.w,height:g.h};
 const c=Math.abs(Math.cos(g.rot)),s=Math.abs(Math.sin(g.rot)),width=g.w*c+g.h*s,height=g.w*s+g.h*c;
 return {x:g.x+(g.w-width)/2,y:g.y+(g.h-height)/2,width,height};
};
function withCurrentBounds(a:NativeAnnotation):NativeAnnotation{
 const r=coordinates(a);return {...a,target:{...a.target,selector:{...a.target.selector,geometry:{...a.target.selector.geometry,bounds:{minX:r.x,minY:r.y,maxX:r.x+r.width,maxY:r.y+r.height}}}}};
}
function fromNotes(notes:readonly PreviewImageAnnotation[]):NativeAnnotation[]{
 return notes.map((n,i)=>({id:n.id,bodies:[{id:'homer-comment:'+n.id,annotation:n.id,purpose:'commenting',value:n.comment}],properties:{homerOrder:i+1},target:{annotation:n.id,selector:{type:ShapeType.RECTANGLE,geometry:{x:n.region.x,y:n.region.y,w:n.region.width,h:n.region.height,bounds:{minX:n.region.x,minY:n.region.y,maxX:n.region.x+n.region.width,maxY:n.region.y+n.region.height}}}}}));
}
function RegionComment({popup,anno,pending,onDone,title,image,onSave,onRemove,canonical,captureDraft}:{popup:PopupProps;anno:Annotator;pending:MutableRefObject<Pending|null>;onDone:(restoreFocus:boolean)=>void;title:string;image:HTMLImageElement|null;onSave:SaveRegions;onRemove:(id:string,current:Current)=>void|Promise<void>;canonical:(id:string)=>NativeAnnotation|undefined;captureDraft?:()=>Current}){
 const id=popup.annotation.id,ended=useRef(false),saving=useRef(false),textarea=useRef<HTMLTextAreaElement>(null);
 const existing=!!canonical(id);
 const [draftCurrent]=useState(()=>captureDraft?.()??(()=>true));
 const [comment,setComment]=useState(()=>note(popup.annotation)),[busy,setBusy]=useState(false),[error,setError]=useState('');
 const cancel=useCallback(()=>{if(ended.current)return;ended.current=true;const original=canonical(id);if(original)anno.updateAnnotation(withCurrentBounds(original));else anno.removeAnnotation(id);},[anno,canonical,id]);
 useLayoutEffect(()=>()=>cancel(),[cancel]);
 useLayoutEffect(()=>{
  const transaction={cancel,busy:()=>saving.current,canLeave:()=>{
   if(ended.current)return true;
   const original=canonical(id),current=anno.getAnnotationById(id);
   if(!saving.current&&original&&comment===note(original)&&current&&JSON.stringify(coordinates(current))===JSON.stringify(coordinates(original)))return true;
   setError('请先保存或取消正在编辑的批注。');
   return false;
  }};
  pending.current=transaction;
  return()=>{if(pending.current===transaction)pending.current=null;};
 },[pending,cancel,canonical,anno,id,comment]);
 useLayoutEffect(()=>{textarea.current?.focus({preventScroll:true});},[]);
 const finish=(restoreFocus=true)=>{anno.cancelSelected();onDone(restoreFocus);};
 const save=async()=>{
  if(!image||!comment.trim()||ended.current||saving.current)return;
  const current=anno.getAnnotationById(popup.annotation.id);if(!current)return;
  const candidate={id:current.id,region:coordinates(current),comment};
  const previous=saved(anno.getAnnotations()).map(a=>({id:a.id,region:coordinates(a),comment:note(a)}));
  const notes=previous.some(n=>n.id===current.id)?previous.map(n=>n.id===current.id?candidate:n):[...previous,candidate];
  try{previewImageAnnotations(notes,image.naturalWidth,image.naturalHeight);}
  catch{setError('区域或备注超出限制，请调整后保存。最多20处，每处16000字，总计48000字。');return;}
  saving.current=true;setBusy(true);setError('');
  try{
   const handoff=await onSave(notes,()=>draftCurrent()&&!ended.current);
   if(ended.current)return;
   // The canonical draft projects bodies and final bounds through the native
   // public store. Do not write a second saved snapshot through popup callbacks.
   const active=document.activeElement;
   ended.current=true;
   finish(!handoff&&(active===document.body||!!textarea.current?.form?.contains(active)));
   handoff?.focus();
  }catch(error){if(!ended.current)setError(error instanceof Error?error.message:'批注保存失败，请重试。');}
  finally{saving.current=false;setBusy(false);}

 };
 return <AnnotationCommentForm ref={textarea} title={'图片区域 · '+title} value={comment} busy={busy} error={error}
  onChange={value=>{setComment(value);setError('');}} onSave={()=>void save()} onCancel={()=>{cancel();finish();}}
  onDelete={existing?async()=>{
   if(ended.current||saving.current)return;
   saving.current=true;setBusy(true);setError('');
   try{
    await onRemove(id,()=>draftCurrent()&&!ended.current);
    if(ended.current)return;
    ended.current=true;anno.removeAnnotation(id);finish();
   }catch(error){if(!ended.current)setError(error instanceof Error?error.message:'批注移除失败，请重试。');}
   finally{saving.current=false;setBusy(false);}
  }:undefined}/>;
}
type Props={toolbarAction?:ReactNode;startWithKeyboard?:boolean;session?:boolean;expectedSize?:{width:number;height:number};numbers?:readonly number[];readOnlyHighlight?:string;readOnlyRequest?:object;preview?:boolean;initialEnabled?:boolean;readOnly?:boolean;url:string;title:string;actions?:HTMLElement;control:MutableRefObject<ImageAnnotationControl|null>;notes:readonly PreviewImageAnnotation[];onSave:(notes:PreviewImageAnnotation[],size:{width:number;height:number},isCurrent:Current)=>Promise<PreviewSaveHandoff|void>;onRemove:(id:string,size:{width:number;height:number},isCurrent:Current)=>void|Promise<void>;captureDraft?:()=>Current;focusAnnotation?:string;focusRequest?:string;onLoadError?:()=>void};
function Regions({toolbarAction,preview=false,session=false,startWithKeyboard=false,expectedSize,numbers,initialEnabled=true,readOnly=false,url,title,actions,control,notes,onSave,onRemove,captureDraft,focusAnnotation,focusRequest,onLoadError,readOnlyHighlight,readOnlyRequest}:Props){
 const anno=useAnnotator<Annotator>(),annotations=useAnnotations<NativeAnnotation>(),regions=saved(annotations);
 const image=useRef<HTMLImageElement>(null),stage=useRef<HTMLDivElement>(null),toggle=useRef<HTMLButtonElement>(null),pending=useRef<Pending|null>(null),mounted=useRef(true);
 const [drawingEnabled,setEnabled]=useState(initialEnabled),[dimensions,setDimensions]=useState({width:0,height:0});
 const enabled=!readOnly&&(session||!actions||drawingEnabled);
 const match=!expectedSize||dimensions.width===expectedSize.width&&dimensions.height===expectedSize.height;
 const visibleNotes=match?notes:undefined;
 const reading=preview&&readOnly&&!session;
 const [viewed,setViewed]=useState<{request?:object;id?:string}>();
 const viewedId=viewed&&viewed.request===readOnlyRequest?viewed.id:readOnlyHighlight;
 function viewNote(id?:string){setViewed({request:readOnlyRequest,id});}
 const editing=useSelection<NativeAnnotation>().selected.length>0;
 const [keyboard,setKeyboard]=useState<{cursor:Point;start?:Point}|null>(null);
 const [keyboardNotice,setKeyboardNotice]=useState(false);
 const [hint,setHint]=useState(initialEnabled),[loadError,setLoadError]=useState(false);
 useLayoutEffect(()=>{
  setHint(enabled);
  if(!enabled)return;
  const timer=setTimeout(()=>setHint(false),1630);
  return()=>clearTimeout(timer);
 },[enabled]);
 const previous=useRef<NativeAnnotation[]>([]),notesRef=useRef(notes);notesRef.current=notes;
 const canonical=useCallback((id:string)=>fromNotes(notesRef.current).find(note=>note.id===id),[]);
 const cancelPending=useCallback(()=>{pending.current?.cancel();anno?.cancelDrawing();anno?.cancelSelected();},[anno]);
 useLayoutEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 useLayoutEffect(()=>{if(!anno)return;if(image.current)setDimensions({width:image.current.naturalWidth,height:image.current.naturalHeight});return()=>{cancelPending();anno.destroy();};},[anno,cancelPending]);
 useLayoutEffect(()=>{
  if(!anno)return;
  const next=fromNotes(reading?[]:visibleNotes??[]);
  const deleted=previous.current.filter(old=>!next.some(n=>n.id===old.id));
  for(const old of deleted){if(anno.getSelected().some(n=>n.id===old.id))cancelPending();anno.removeAnnotation(old.id);}
  for(const item of next){
   const old=previous.current.find(n=>n.id===item.id),actual=anno.getAnnotationById(item.id);
   if(!actual)anno.addAnnotation(withCurrentBounds(item));
   else if(!old||JSON.stringify([coordinates(old),note(old)])!==JSON.stringify([coordinates(item),note(item)]))anno.updateAnnotation(withCurrentBounds(item));
   else if(old.properties?.homerOrder!==item.properties?.homerOrder)anno.updateAnnotation(withCurrentBounds({...actual,properties:{...actual.properties,homerOrder:item.properties?.homerOrder}}));
  }
  previous.current=next;
 },[anno,visibleNotes,cancelPending,reading]);
 useLayoutEffect(()=>{if(anno&&focusAnnotation&&anno.getAnnotationById(focusAnnotation)){setEnabled(true);anno.setSelected(focusAnnotation,true);}},[anno,focusAnnotation,focusRequest]);
 const leave=useCallback((restoreFocus=true)=>{
  setKeyboard(null);setEnabled(false);
  if(restoreFocus)toggle.current?.focus({preventScroll:true});
 },[]);
 useLayoutEffect(()=>{
  const value={cancel:cancelPending,editing:()=>!!pending.current||!!anno?.getSelected().length,
   canLeave:()=>{
    if(!keyboard?.start)return pending.current?.canLeave()??true;
    setKeyboardNotice(true);return false;
   },
   cancelKeyboardSelection:()=>{
    if(!keyboard?.start)return false;
    setKeyboard({...keyboard,start:undefined});setKeyboardNotice(false);return true;
   },
   escape:()=>{
   if(reading&&viewedId&&visibleNotes?.some(note=>note.id===viewedId)){
    setViewed({request:readOnlyRequest});
    stage.current?.querySelector<HTMLButtonElement>('.image-read-marker[aria-expanded="true"]')?.focus({preventScroll:true});
    return true;
   }
   if(preview&&enabled&&!session){
    if(!pending.current?.busy()){cancelPending();leave();}
    return true;
   }
   if(pending.current||anno?.getSelected().length){cancelPending();(session?stage.current:toggle.current)?.focus({preventScroll:true});return true;}
   if(actions&&enabled&&!session){cancelPending();setEnabled(false);toggle.current?.focus({preventScroll:true});return true;}
   return false;
  }};control.current=value;return()=>{if(control.current===value)control.current=null;};
 },[anno,actions,enabled,cancelPending,control,preview,session,leave,reading,viewedId,readOnlyRequest,visibleNotes,keyboard]);
 const done=useCallback((restoreFocus:boolean)=>{
  if(preview&&!session)leave(restoreFocus);
  else if(restoreFocus){
   if(session)stage.current?.focus({preventScroll:true});
   else stage.current?.querySelector<SVGElement>('.a9s-annotationlayer')?.focus({preventScroll:true});
  }
 },[leave,preview,session]);
 const commit=useCallback(<T,Result>(value:T,current:Current,write:(value:T,size:{width:number;height:number},current:Current)=>Result)=>{
  if(!current())throw Error('当前草稿已变化，请取消后重新打开。');
  if(!image.current)throw Error('原图尚未读取完成，请重试。');
  return write(value,{width:image.current.naturalWidth,height:image.current.naturalHeight},()=>mounted.current&&current());
 },[]);
 const popup=useCallback((props:PopupProps)=><RegionComment key={props.annotation.id} popup={props} anno={anno} pending={pending} onDone={done} title={title} image={image.current} onSave={(items,current)=>commit(items,current,onSave)} onRemove={(id,current)=>commit(id,current,onRemove)} canonical={canonical} captureDraft={captureDraft}/>,[anno,done,title,commit,onSave,onRemove,canonical,captureDraft]);
 function keyboardBounds(){
  const rect=image.current!.getBoundingClientRect(),body=stage.current!.closest('.canvas-image-body')!.getBoundingClientRect();
  const scale=dimensions.width/rect.width;
  const clamp=(x:number,y:number):Point=>({
   x:Math.round(Math.max(0,Math.min(dimensions.width,(x-rect.left)*scale))),
   y:Math.round(Math.max(0,Math.min(dimensions.height,(y-rect.top)*scale))),
  });
  return {min:clamp(body.left,body.top),max:clamp(body.right,body.bottom),step:Math.max(1,Math.round(12*scale))};
 }
 useLayoutEffect(()=>{
  if(!startWithKeyboard||!enabled||!dimensions.width||!stage.current?.closest('.canvas-image-body'))return;
  const {min,max}=keyboardBounds();
  setKeyboard({cursor:{x:Math.round((min.x+max.x)/2),y:Math.round((min.y+max.y)/2)}});
  stage.current.focus({preventScroll:true});
 },[startWithKeyboard,enabled,dimensions.width]);
 function drawWithKeyboard(event:KeyboardEvent<HTMLDivElement>){
  if(!keyboard||editing||event.target!==event.currentTarget)return;
  const {cursor,start}=keyboard,{min,max,step}=keyboardBounds();
  const {key}=event;
  if(key==='Enter'){
   if(event.repeat)return;
   if(!start)setKeyboard({...keyboard,start:cursor});
   else if(start.x!==cursor.x&&start.y!==cursor.y){
    const x=Math.min(start.x,cursor.x),y=Math.min(start.y,cursor.y),w=Math.abs(start.x-cursor.x),h=Math.abs(start.y-cursor.y);
    const id=crypto.randomUUID();
    const selector:Rectangle={type:ShapeType.RECTANGLE,geometry:{x,y,w,h,bounds:{minX:x,minY:y,maxX:x+w,maxY:y+h}}};
    anno.addAnnotation({id,bodies:[],target:{annotation:id,selector}});
    anno.setSelected(id,true);
    setKeyboard(null);
   }
  }else if(['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(key)){
   const x=cursor.x+step*(Number(key==='ArrowRight')-Number(key==='ArrowLeft'));
   const y=cursor.y+step*(Number(key==='ArrowDown')-Number(key==='ArrowUp'));
   setKeyboard({...keyboard,cursor:{x:Math.max(min.x,Math.min(max.x,x)),y:Math.max(min.y,Math.min(max.y,y))}});
  }else return;
  event.preventDefault();
  event.stopPropagation();
 }
 const toggleButton=actions&&!readOnly&&!session&&<AnnotationButton disabled={loadError||preview&&(!anno||!dimensions.width)} active={enabled} ref={toggle}
  className="image-annotation-toggle" tooltipContainer={actions} aria-label="批注"
  tooltip={enabled?'退出图片批注':'开始图片批注'} onClick={event=>{
   if(preview&&pending.current?.busy())return;
   cancelPending();
   if(preview&&enabled){leave();return;}
   setEnabled(!enabled);
   if(preview&&event.detail===0){
    const {min,max}=keyboardBounds();
    setKeyboard({cursor:{x:Math.round((min.x+max.x)/2),y:Math.round((min.y+max.y)/2)}});
    stage.current?.focus({preventScroll:true});
   }
  }}/>;
 const content=<div ref={stage} className={'image-annotation'+(enabled?' is-annotating':'')} tabIndex={preview?-1:undefined}
  aria-label={keyboard?'按方向键移动，按 Enter 确定两个角，按 Esc 取消':undefined}
  onKeyDown={drawWithKeyboard} onPointerDownCapture={event=>{
   if(preview&&editing&&event.target instanceof Element&&event.target.closest('.a9s-annotationlayer')&&
    (pending.current?.busy()||!event.target.closest('.a9s-handle,.a9s-handle-buffer,.a9s-edge-handle,.a9s-shape-handle'))){
    event.stopPropagation();
    return;
   }
   if(enabled){setHint(false);setKeyboard(null);setKeyboardNotice(false);}
  }}>
  <ImageAnnotator style={{stroke:'#006cff',strokeWidth:2,fillOpacity:0}} containerClassName="annotation-image" tool="rectangle" drawingEnabled={enabled&&(!preview||!editing)} drawingMode="drag" userSelectAction={enabled?UserSelectAction.EDIT:UserSelectAction.NONE} theme="auto" disableUndoRedoKeys><img ref={image} onLoad={()=>setDimensions({width:image.current!.naturalWidth,height:image.current!.naturalHeight})} src={url} alt={title} draggable={false} onError={()=>{setLoadError(true);onLoadError?.();}}/></ImageAnnotator>
  {keyboard&&<svg className="image-keyboard-selection" viewBox={`0 0 ${dimensions.width} ${dimensions.height}`} aria-hidden>
   {keyboard.start&&<rect x={Math.min(keyboard.start.x,keyboard.cursor.x)} y={Math.min(keyboard.start.y,keyboard.cursor.y)} width={Math.abs(keyboard.start.x-keyboard.cursor.x)} height={Math.abs(keyboard.start.y-keyboard.cursor.y)} fill="none" vectorEffect="non-scaling-stroke"/>}
   <circle cx={keyboard.cursor.x} cy={keyboard.cursor.y} r={dimensions.width*.006} fill="#fff" vectorEffect="non-scaling-stroke"/>
  </svg>}
  {keyboard?.start&&keyboardNotice&&<p role="alert" className="image-annotation-floating-status">请先完成选区，或按 Esc 取消。</p>}
  {loadError&&!onLoadError&&<p role="alert">图片加载失败，可下载原图。</p>}
  {reading?visibleNotes?.length&&dimensions.width>0?<ImageAnnotationRead image={dimensions} picture={image}
   notes={visibleNotes} numbers={numbers} request={readOnlyRequest} selected={viewedId} onSelect={viewNote}/>:null:
   <div className="image-region-labels" aria-label={`${regions.length} 个已保存区域`}>{dimensions.width>0&&regions.map((a,i)=>{const r=coordinates(a);return <span key={a.id} data-annotation-id={a.id} className="image-region-number annotation-marker" style={{left:`${r.x/dimensions.width*100}%`,top:`${r.y/dimensions.height*100}%`}} title={`区域 ${numbers?.[i]??i+1} · ${note(a)}`}>{numbers?.[i]??i+1}</span>;})}</div>}
  {expectedSize&&dimensions.width>0&&!match&&<p role="status">图片尺寸与批注不符，原备注已保留。</p>}
  {enabled&&hint&&<div className="image-annotation-hint" role="status">{keyboard?'方向键移动，Enter 定角':'拖动选择区域进行批注'}</div>}
  {enabled&&!hint&&!actions&&<span className="image-annotation-status image-annotation-floating-status" role="status">批注中</span>}
  {enabled&&<ImageAnnotationPopup popup={popup}/>}
 </div>;
 return preview?<PreviewImageViewport actions={actions??null} action={toolbarAction??toggleButton} locked={enabled}>{content}</PreviewImageViewport>:<>{actions&&createPortal(toggleButton,actions)}{content}</>;
}
export default function ImageAnnotation(props:Props){return <Annotorious><Regions {...props}/></Annotorious>;}
