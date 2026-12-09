import './annotation-marker.css';
import{AnnotationButton}from'./annotation-button';
import {useEffect,useId,useLayoutEffect,useMemo,useRef,useState,type RefObject} from 'react';
import {useTextSelection} from '@mantine/hooks';
import {Popover} from '@base-ui/react/popover';
import {previewTextAnnotations,type PreviewSource,type PreviewTextAnnotation} from '../src/preview-reference';
import type {PreviewRequest} from './preview-reference';
import {capturePreviewNote,previewTextRoot,restorePreviewNote} from './preview-text-anchor';
import type {parsePreviewDiff} from '../src/preview-diff';
import {AnnotationCommentForm,AnnotationReadPopover} from './annotation-comment-form';
import './vendor/assistant-ui/quote.css';

function revealRange(range:Range,body:HTMLDivElement){
 const root=previewTextRoot(range.startContainer);
 if(!root)return;
 for(const viewport of root.dataset.previewText==='patch'?[root,body]:[body]){
  const rect=range.getClientRects()[0],box=viewport.getBoundingClientRect();
  if(!rect)continue;
  if(rect.top<box.top||rect.bottom>box.top+viewport.clientHeight){
   viewport.scrollTop+=rect.top-box.top-viewport.clientHeight/4;
  }
 }
}

type Props={body:RefObject<HTMLDivElement|null>;source:PreviewSource;annotations:PreviewTextAnnotation[];diffFiles?:ReturnType<typeof parsePreviewDiff>;onReference:(reference:PreviewRequest)=>Promise<void>;onRemove:(id:string)=>void;onNotice:(notice:string)=>void;focusAnnotation?:string;focusRequest?:string;editingEnabled?:boolean;historyNotes?:readonly PreviewTextAnnotation[]};
const sameRange=(a:Range,b:Range)=>a.startContainer===b.startContainer&&a.startOffset===b.startOffset&&a.endContainer===b.endContainer&&a.endOffset===b.endOffset;

function resolvePreviewRange(selection:Selection|null,body:HTMLDivElement|null,toolbar:HTMLDivElement|null){
 if(!body||selection?.rangeCount!==1||selection.isCollapsed)return null;
 const nativeRange=selection.getRangeAt(0);
 const root=previewTextRoot(nativeRange.startContainer);
 if(!root||!body.contains(root))return null;
 const range=nativeRange.cloneRange();
 if(root!==previewTextRoot(nativeRange.endContainer)){
  const panel=body.closest('#canvas-panel');
  const guard=panel?.nextElementSibling;
  if(!panel||nativeRange.endOffset!==0||nativeRange.endContainer!==guard||
     !guard?.matches('[data-base-ui-focus-guard][data-type="inside"]'))return null;
  // The dialog's trailing guard follows the active document. A toolbar portal
  // mounted for this selection and empty inactive tabs can sit in between.
  for(let node:Element|null=root;node&&node!==panel;node=node.parentElement){
   for(let next=node.nextSibling;next;next=next.nextSibling){
    if(next===toolbar||next instanceof Element&&next.matches('.canvas-tab-panel[hidden]:empty'))continue;
    if(next.nodeType===Node.ELEMENT_NODE||next.textContent?.trim())return null;
   }
  }
  range.setEnd(root,root.childNodes.length);
 }
 return range.toString().trim()?{range,nativeRange}:null;
}

// Only this leaf subscribes to selection. Saved notes belong to the composer;
// this component owns only the current uncommitted editor and DOM locations.
export function PreviewSelectionToolbar({body,source,annotations,diffFiles,onReference,onRemove,onNotice,focusAnnotation,focusRequest,editingEnabled=true,historyNotes}:Props){
 const [editor,setEditor]=useState<PreviewTextAnnotation>(),[error,setError]=useState(''),[pending,setPending]=useState(false),[savedNotice,setSavedNotice]=useState('');
 const [positions,setPositions]=useState<{id:string;left:number;top:number}[]>([]);
 const [viewed,setViewed]=useState<{request?:string;id?:string}>();
 const [readAnchor,setReadAnchor]=useState<HTMLButtonElement|null>(null);
 const visibleNotes=historyNotes??annotations;
 const readId=historyNotes&&(viewed&&viewed.request===focusRequest?viewed.id:focusAnnotation);
 const readIndex=visibleNotes.findIndex(note=>note.id===readId);
 const selection=useTextSelection(),popup=useRef<HTMLDivElement>(null),portal=useRef<HTMLDivElement>(null),textarea=useRef<HTMLTextAreaElement>(null);
 const mounted=useRef(true),busy=useRef(false),editorRange=useRef<Range|null>(null),existing=useRef(false),trigger=useRef<HTMLButtonElement|null>(null);
 const highlightName='homer-notes-'+useId().replace(/[^a-z0-9-]/gi,'');
 const [dismissed,setDismissed]=useState<Range|null>(null);
 const saved=useRef<{range:Range;nativeRange:Range}|null>(null);
 useEffect(()=>{mounted.current=true;return()=>{mounted.current=false;};},[]);
 const resolved=!editingEnabled||editor?null:resolvePreviewRange(selection,body.current,portal.current);
 if(resolved)saved.current=resolved;
 const focused=!!popup.current?.contains(document.activeElement);
 const snapshot=resolved??(!editor&&focused&&selection?.isCollapsed?saved.current:null);
 const range=snapshot?.range??null,nativeRange=snapshot?.nativeRange??null;
 useEffect(()=>{if(dismissed&&nativeRange!==dismissed)setDismissed(null);},[nativeRange,dismissed]);
 const selectedRoot=range&&previewTextRoot(range.startContainer);
 const bubble=editingEnabled&&!!range&&!!selectedRoot&&selectedRoot===previewTextRoot(range.endContainer)&&nativeRange!==dismissed;
 const activeRange=editor?editorRange.current:range;
 const anchor=useMemo(()=>{const root=activeRange&&previewTextRoot(activeRange.startContainer);return activeRange&&root?{contextElement:root,getBoundingClientRect:()=>activeRange.getBoundingClientRect(),getClientRects:()=>activeRange.getClientRects()}:body;},[activeRange,body]);
 useLayoutEffect(()=>{
  if(!editor)return;
  textarea.current?.focus({preventScroll:true});
  const range=editorRange.current,container=body.current;
  if(!existing.current||!range||!container)return;
  // The target may have mounted during a lazy diff expansion. Reveal it
  // after the editor and disclosure have committed their layout.
  const frame=requestAnimationFrame(()=>revealRange(range,container));
  return()=>cancelAnimationFrame(frame);
 },[editor?.id,body]);
 function dismiss(){
  if(!editor)setDismissed(nativeRange);
  if(popup.current?.contains(document.activeElement))(trigger.current?.isConnected?trigger.current:body.current)?.focus({preventScroll:true});
  setEditor(undefined);setError('');editorRange.current=null;existing.current=false;
 }
 useEffect(()=>{if(editor&&(!editingEnabled||existing.current&&!annotations.some(n=>n.id===editor.id)))dismiss();},[annotations,editingEnabled]);
 function begin(){
  setSavedNotice('');
  if(!editingEnabled||!bubble||!snapshot||!selectedRoot?.isConnected||!body.current?.contains(selectedRoot)||busy.current)return;
  const live=document.getSelection();
  const current=resolvePreviewRange(live,body.current,portal.current);
  if(!current||!sameRange(snapshot.range,current.range)){
   if(!live?.isCollapsed||!popup.current?.contains(document.activeElement))return;
  }
  const note=capturePreviewNote(selectedRoot,snapshot.range,diffFiles);
  if(!note){
   if(selectedRoot.dataset.previewText==='diff')onNotice('请选择同一个差异块内的正文，或在原始补丁文本中批注。');
   return;
  }
  if(note.text.length>16000){onNotice('选中文字超过16000字符，请缩小选区。');return;}
  const draft={id:crypto.randomUUID(),comment:'',...note};
  editorRange.current=restorePreviewNote(body.current,draft,false,new Map())??snapshot.range;
  if(current&&live?.rangeCount===1&&live.getRangeAt(0)===current.nativeRange)live.removeAllRanges();
  existing.current=false;trigger.current=null;setEditor(draft);setDismissed(snapshot.nativeRange);setError('');onNotice('');
 }
 function edit(note:PreviewTextAnnotation,button?:HTMLButtonElement){
  setSavedNotice('');
  if(!editingEnabled||busy.current)return;
  const range=body.current?restorePreviewNote(body.current,note,source.kind==='message-file',new Map()):undefined;
  editorRange.current=range??null;existing.current=true;trigger.current=button??body.current?.querySelector<HTMLButtonElement>('[data-annotation-id="'+CSS.escape(note.id)+'"]')??null;setEditor({...note});setError(range?'':'原文暂无法准确定位；摘录与批注已保留。');
  if(range&&body.current)revealRange(range,body.current);
 }
 const focusedRequest=useRef<string>(undefined);
 async function save(){
  if(!editingEnabled||!mounted.current||!editor||busy.current)return;
  if(existing.current&&!annotations.some(n=>n.id===editor.id)){dismiss();return;}
  const notes=annotations.some(n=>n.id===editor.id)?annotations.map(n=>n.id===editor.id?editor:n):[...annotations,editor];
  try{previewTextAnnotations(notes);}catch{setError('摘录或备注超出限制：最多20条、每条16000字符、总计48000字符。');return;}
  busy.current=true;setPending(true);
  try{await onReference({kind:'text',source,annotations:notes});if(mounted.current){dismiss();onNotice('');setSavedNotice('已加入输入草稿。');}}
  catch(error){if(mounted.current)setError(error instanceof Error?error.message:'批注保存失败，请重试。');}
  finally{busy.current=false;if(mounted.current)setPending(false);}
 }
 useLayoutEffect(()=>{
  const container=body.current;if(!container)return;
  const registry=CSS.highlights;let frame=0,revealFrame=0,dirty=true;
  let located:{id:string;range:Range}[]=[];
  const draw=()=>{
   if(dirty){
    dirty=false;
    const flows=new Map();
    located=visibleNotes.flatMap(note=>{
     const range=restorePreviewNote(container,note,!!historyNotes||source.kind==='message-file',flows);
     return range?[{id:note.id,range}]:[];
    });
    const highlighted=historyNotes?located.filter(note=>note.id===readId):located;
    if(registry&&typeof Highlight!=='undefined')registry.set(highlightName,new Highlight(...highlighted.map(note=>note.range)));
    if(focusRequest&&focusedRequest.current!==focusRequest){
     const note=visibleNotes.find(n=>n.id===focusAnnotation);
     const range=located.find(n=>n.id===focusAnnotation)?.range;
     if(range&&note){
      focusedRequest.current=focusRequest;
      if(historyNotes){
       revealRange(range,container);
       revealFrame=requestAnimationFrame(()=>revealRange(range,container));
      }else if(editingEnabled)edit(note);
     }else if(note&&note.anchor?.representation!=='diff'&&container.querySelector('[data-preview-text]')){
      onNotice('原文暂无法准确定位；摘录与批注已保留。');
     }
    }
   }
   const box=container.getBoundingClientRect(),next=located.flatMap(({id,range})=>{
    const rect=range.getClientRects()[0],root=previewTextRoot(range.startContainer);
    if(!rect)return [];
    if(root?.dataset.previewText==='patch'){
     const viewport=root.getBoundingClientRect();
     if(rect.bottom<viewport.top||rect.top>viewport.bottom)return [];
    }
    return [{id,left:4,top:rect.top-box.top+container.scrollTop}];
   });
   // Overlapping excerpts retain separate keyboard targets.
   next.sort((a,b)=>a.top-b.top);next.forEach((p,i)=>{if(i>0)p.top=Math.max(p.top,next[i-1]!.top+24);});
   setPositions(next);
  };
  const schedule=()=>{cancelAnimationFrame(frame);frame=requestAnimationFrame(draw);};draw();
  const observer=new ResizeObserver(schedule);observer.observe(container);
  const mutation=new MutationObserver(records=>{
   if(records.some(record=>previewTextRoot(record.target)||
    record.target instanceof HTMLDetailsElement||
    [...record.addedNodes,...record.removedNodes].some(node=>node instanceof Element&&
     (node.matches('[data-preview-text]')||node.querySelector('[data-preview-text]'))))){
    dirty=true;schedule();
   }
  });mutation.observe(container,{subtree:true,childList:true,characterData:true,attributes:true,attributeFilter:['open']});
  container.addEventListener('scroll',schedule,true);window.addEventListener('resize',schedule);document.fonts.addEventListener('loadingdone',schedule);
  return()=>{cancelAnimationFrame(frame);cancelAnimationFrame(revealFrame);observer.disconnect();mutation.disconnect();container.removeEventListener('scroll',schedule,true);window.removeEventListener('resize',schedule);document.fonts.removeEventListener('loadingdone',schedule);registry?.delete(highlightName);};
 },[visibleNotes,diffFiles,body,highlightName,historyNotes,focusAnnotation,focusRequest,readId,source.kind,editingEnabled]);
 return <>
  <span className="sr-only" role="status">{savedNotice}</span>
  <style>{`:where([data-preview-text]:not([data-preview-text=diff]),[data-preview-text]:not([data-preview-text=diff]) *,[data-preview-diff-row])::highlight(${highlightName}){background-color:color-mix(in srgb,var(--focus) 25%,transparent);color:inherit}`}</style>
  <div className="text-annotation-markers" aria-label="原文批注">{positions.map(p=>{
   const i=visibleNotes.findIndex(n=>n.id===p.id),note=visibleNotes[i];
   if(!note)return null;
   const open=!!historyNotes&&readId===note.id;
   return <button type="button" key={p.id} ref={open?setReadAnchor:undefined} className="text-annotation-marker annotation-marker"
    data-annotation-id={p.id} style={{left:p.left,top:p.top}} aria-haspopup={historyNotes?'dialog':undefined}
    aria-expanded={historyNotes?open:undefined} aria-label={historyNotes?'查看批注 '+(i+1):`批注 ${i+1}：${note.text}；${note.comment}`}
    onClick={event=>historyNotes?setViewed({request:focusRequest,id:open?undefined:p.id}):edit(note,event.currentTarget)}>{i+1}</button>;
  })}</div>
  {(!editor||!editingEnabled)&&readIndex>=0&&readAnchor&&readAnchor.dataset.annotationId===readId&&positions.some(p=>p.id===readId)&&<AnnotationReadPopover
   title={'批注 '+(readIndex+1)+' · '+source.title} excerpt={visibleNotes[readIndex]!.text} comment={visibleNotes[readIndex]!.comment}
   anchor={readAnchor} side="right" returnFocus={readAnchor} boundary={body.current} container={body.current?.closest<HTMLElement>('#canvas-panel')}
   onClose={()=>setViewed({request:focusRequest})}/>}
  <Popover.Root open={editingEnabled&&(!!editor||bubble)} onOpenChange={next=>{if(!next&&!busy.current)dismiss();}}>
   <Popover.Portal container={body} ref={portal}><Popover.Positioner anchor={anchor} positionMethod="fixed" side={editor?'bottom':'top'} sideOffset={8} collisionBoundary={body.current??undefined} collisionPadding={8} sticky collisionAvoidance={{side:'flip',align:'shift'}} className="preview-selection-positioner">
    <Popover.Popup ref={popup} initialFocus={false} finalFocus={false} aria-label={editor?'编辑文件批注':'选区批注'} data-slot={editor?undefined:'selection-toolbar'} className={editor?'text-annotation-editor':'bg-popover flex items-center gap-1 rounded-lg border px-1 py-1'} onMouseDown={event=>{if(!editor)event.preventDefault();}}>
     {editor?<AnnotationCommentForm key={editor.id} ref={textarea} title={'文件批注 · '+source.title} excerpt={editor.text} value={editor.comment} onChange={comment=>{setEditor({...editor,comment});setError('');}} onSave={()=>void save()} onCancel={dismiss} onDelete={existing.current?()=>{onRemove(editor.id);dismiss();}:undefined} error={error} busy={pending}/>:<AnnotationButton tooltip="批注所选文字" data-slot="selection-toolbar-quote" className="text-popover-foreground hover:bg-accent flex items-center gap-1.5 rounded-md px-2.5 py-1 text-sm transition-colors" onClick={begin}/>}
    </Popover.Popup>
   </Popover.Positioner></Popover.Portal>
  </Popover.Root>
 </>;
}
