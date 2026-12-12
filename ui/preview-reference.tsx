import type {BrowserCaptureRegion,PreviewDocument} from '../src/browser-preview';
import {ReferenceCard} from './reference-card';
import {createContext,useContext,type ReactNode} from 'react';
import {FileTextIcon,ImageIcon,GlobeIcon} from 'lucide-react';
import {LazyMedia,useImageLoads} from './lazy-media';
import {ImageZoom} from './vendor/assistant-ui/image';
import './image-reference.css';
import {BrowserPreviewContext,previewTargetProps} from './browser-preview';
import type {DraftImageReference,PreviewSource,ResourceReference,PreviewRequest,WindowAXNode,PreviewImageAnnotation} from '../src/preview-reference';
import {isDraftImageReference,referenceKey} from '../src/preview-reference';

export type WebPreviewSource=Extract<PreviewSource,{kind:'web'}>;
export type {PreviewRequest} from '../src/preview-reference';
export type PreviewImportGuard=()=>boolean;
export type PreviewSaveHandoff={current:()=>boolean;focus:()=>void};
export type SavePreviewReference=(reference:PreviewRequest,file?:File,isCurrent?:PreviewImportGuard,htmlNotes?:import('./vendor/agentation-3.1.2/index.mjs').Annotation[],capture?:BrowserCaptureRegion,preview?:PreviewDocument)=>Promise<PreviewSaveHandoff|undefined>;
export type PreviewComposer={selectTask:(value:import('../src/web-history').TaskReference)=>boolean;selectSchedule:(value:import('./conversation-client').ScheduleContext)=>boolean;insertScheduleExample:(text:string,revealInput?:()=>void)=>string|undefined;add:(reference:PreviewRequest,file?:File,isCurrent?:PreviewImportGuard,htmlNotes?:import('./vendor/agentation-3.1.2/index.mjs').Annotation[],capture?:BrowserCaptureRegion,preview?:PreviewDocument)=>Promise<boolean>;annotationDraftScope:()=>PreviewImportGuard;annotationFocusScope:()=>PreviewImportGuard;canQuote:()=>boolean;openQuote:(snapshot:import('./message-source-selection').SourceQuoteSelection,trigger?:HTMLElement)=>boolean;quoteNotice:(message:string)=>void;appendQuote:(quote:import('../src/web-history').MessageQuote)=>void;appendFavoriteQuote:(quote:import('../src/web-history').MessageQuote)=>boolean};
export const PreviewActionsContext=createContext<Pick<PreviewComposer,'canQuote'|'openQuote'|'appendQuote'|'quoteNotice'>&{favoriteQuote?:{append:PreviewComposer['appendFavoriteQuote'];focus:()=>void}}>({canQuote:()=>false,openQuote:()=>false,quoteNotice:()=>{},appendQuote:()=>{}});
export function AnnotationChips({references,onOpen,onRemove,preparingKeys=[],noteId}:{references:(PreviewRequest|DraftImageReference)[];preparingKeys?:string[];noteId?:string;onOpen:(reference:PreviewRequest|DraftImageReference,id:string)=>void;onRemove:(key:string,id:string)=>void}){
 return <div className="annotation-chips" aria-label="已保存批注">{references.flatMap(reference=>{
  const notes=reference.annotations??[{id:'legacy',comment:reference.kind==='text'?reference.text:reference.kind==='image'?reference.comment:''}];
  const title=reference.source.kind==='draft-image'?'图片附件':reference.source.title;
  const SourceIcon=reference.kind==='image'?ImageIcon:reference.kind==='web'?GlobeIcon:FileTextIcon;
  return notes.filter(note=>!noteId||note.id===noteId).map(note=>{
   const i=notes.findIndex(item=>item.id===note.id);
   const object='text' in note&&typeof note.text==='string'?note.text:'element' in note&&typeof note.element==='string'?note.element:reference.kind==='image'?'图片区域':'';
   const summary=note.comment?.trim()||object.trim()||'未填写批注';
   const kindLabel=reference.kind==='text'&&!reference.annotations?'文本引用':reference.kind==='text'?'文本批注':reference.kind==='image'?'图片批注':reference.source.kind==='web'?'网页批注':'页面批注';
   const detail=[title,object&&`对象：${object}`,note.comment&&`批注：${note.comment}`].filter(Boolean).join(' · ');
   const key=referenceKey(reference),preparing=preparingKeys.includes(key);
   return <ReferenceCard key={key+note.id} summary={{
    icon:<SourceIcon size={15} aria-hidden/>,title:summary,subtitle:kindLabel+' · '+title,status:preparing?'原图待确认':undefined,
    open:{...(reference.source.kind==='draft-image'?{}:previewTargetProps(reference.source,reference.kind==='web'&&reference.page?.url.startsWith('http')?reference.page.url:undefined)),
     onClick:()=>onOpen(reference,note.id),title:detail,'aria-label':`打开 ${title} 的批注 ${i+1}：${detail}${preparing?'；原图待确认':''}`},
    remove:{onClick:()=>onRemove(key,note.id),'aria-label':`删除 ${title} 的批注 ${i+1}`},
   }}/>;});
 })}</div>;
}
export function WindowAXExcerpt({ax,children}:{ax:WindowAXNode[];children?:ReactNode}){
 return <details className="text-sm">
  <summary className="cursor-pointer">窗口文字</summary>
  {children}
  <p className="max-h-32 overflow-auto whitespace-pre-wrap break-words">{ax.map(({name,value})=>[name,value].filter(Boolean).join(' · ')).join('\n')}</p>
 </details>;
}
export function imageNotes(reference:Extract<ResourceReference|PreviewRequest,{kind:'image'}>):PreviewImageAnnotation[]{
 if(reference.annotations)return reference.annotations;
 return [{id:'legacy',region:reference.region,comment:reference.comment}];
}
export function ImageReferenceRegions({width,height,notes}:{width:number;height:number;notes:readonly {id:string;number:number;region:PreviewImageAnnotation['region']}[]}){
 return <div className="image-reference-regions" aria-hidden="true">{notes.map(({id,number,region})=><div key={id} className="image-reference-region" style={{left:region.x/width*100+'%',top:region.y/height*100+'%',width:region.width/width*100+'%',height:region.height/height*100+'%'}}><span>{number}</span></div>)}</div>;
}
type AnnotationRow={key:string;excerpt?:ReactNode;comment?:string;thumbnail?:ReactNode;label?:string;locate?:(trigger:HTMLElement)=>void};

export function AnnotationCard({title,icon,open,previewTarget,top,rows,className}:{title:string;icon:ReactNode;open?:(trigger:HTMLElement)=>void;previewTarget?:ReturnType<typeof previewTargetProps>;top?:ReactNode;rows:AnnotationRow[];className?:string}){
 return <ReferenceCard as="section" className={['preview-reference web-annotation-reference',className].filter(Boolean).join(' ')} aria-label={title}>
  <header className="web-annotation-source">{icon}<div className="web-annotation-title">
   {open?<button type="button" className="annotation-source-action" {...previewTarget} onClick={event=>open(event.currentTarget)}>{title}</button>:title}
  </div></header>
  {top}
  {rows.length>0&&<ol role="list">{rows.map(({key,excerpt,comment,thumbnail,label,locate},i)=><li key={key}>
   {rows.length>1&&(locate
    ?<button type="button" className="web-annotation-index" aria-label={'定位第 '+(i+1)+' 条批注'} aria-controls="canvas-panel" {...previewTarget} onClick={event=>locate(event.currentTarget)}>{i+1}</button>
    :<span className="web-annotation-index" aria-hidden="true">{i+1}</span>)}
   <div className="annotation-row">{thumbnail}<div className="annotation-row-text">
    {label&&<small className="annotation-excerpt-label">{label}</small>}
    {excerpt&&<div className="web-annotation-element">{excerpt}</div>}
    {comment&&<p className="web-annotation-comment">{comment}</p>}
   </div></div>
  </li>)}</ol>}
 </ReferenceCard>;
}

export function ResourceReferenceBlock({reference,children,hideScreenshotDetails,webScreenshots,openWebScreenshot,openImageNote,openWebNote,currentImage}:{reference:ResourceReference;children?:ReactNode;hideScreenshotDetails?:boolean;webScreenshots?:ReadonlyMap<string,string>;openWebScreenshot?:(id:string,trigger:HTMLElement)=>void;openImageNote?:(id:string,trigger:HTMLElement)=>void;openWebNote?:boolean;currentImage?:boolean}){
 const browser=useContext(BrowserPreviewContext);
 const loads=useImageLoads(webScreenshots);
 const source=reference.source,title=source.kind==='draft-image'?'截图':source.title;
 const desktop=!!window.homerBrowserPreview;
 const target=source.kind==='draft-image'?undefined:previewTargetProps(source,reference.kind==='web'&&reference.page?.url.startsWith('http')?reference.page.url:undefined);
 function open(trigger:HTMLElement,id?:string){if(!isDraftImageReference(reference))browser.openReference(reference,id,true,trigger);}
 if(reference.kind==='web'){
  const pageTitle=reference.page?.title||title||'网页批注';
  const canOpenWeb=source.kind==='attachment'||openWebNote&&desktop;
  return <AnnotationCard title={pageTitle} className="web-annotation-card" icon={<GlobeIcon size={15} aria-hidden/>}
   open={desktop||source.kind==='attachment'?trigger=>open(trigger):undefined} previewTarget={target}
   rows={reference.annotations.map(({id,element,comment,screenshot},index)=>{
    const path=screenshot&&webScreenshots?.get(screenshot.assetId+'@'+screenshot.revision);
    const frame=screenshot&&{width:screenshot.width,height:screenshot.height,
     content:<ImageReferenceRegions width={screenshot.width} height={screenshot.height} notes={[{id,number:index+1,region:screenshot.region}]}/>};
    return {key:id+':'+index,excerpt:canOpenWeb
     ?<button type="button" className="annotation-excerpt-action annotation-clip" {...target} onClick={event=>open(event.currentTarget,id)}>{element}</button>
     :<span className="annotation-clip">{element}</span>,comment,
     thumbnail:path&&frame?<LazyMedia className="annotation-web-thumbnail" path={path} loads={loads} fallback={<></>}>
      {url=>{
       const label='第 '+(index+1)+' 条批注截图',picture=<div className="annotation-web-frame">
        <img src={url} alt="" width={frame.width} height={frame.height}/>{frame.content}
       </div>;
       return openWebScreenshot?<button type="button" className="annotation-source-action" aria-label={label}
        onClick={event=>openWebScreenshot(id,event.currentTarget)}>{picture}</button>:<ImageZoom src={url} alt={label} frame={frame}>{picture}</ImageZoom>;
      }}
     </LazyMedia>:undefined};
   })}/>;
 }
 if(reference.kind==='image'){
  const notes=imageNotes(reference);
  const screenshot=isDraftImageReference(reference);
  if(screenshot&&!notes.length&&reference.ax)return <WindowAXExcerpt ax={reference.ax}/>;
  const top=children&&<div className="annotation-top-image"><div className="image-reference-image" style={{maxWidth:Math.min(reference.height>reference.width?220:320,360*reference.width/reference.height)}}>
   {children}{!currentImage&&<ImageReferenceRegions width={reference.width} height={reference.height} notes={notes.map((note,i)=>({...note,number:i+1}))}/>}
  </div></div>;
  return <><AnnotationCard title={screenshot&&(reference.source.capture||reference.ax)?'截图':'图片批注'} icon={<ImageIcon size={15} aria-hidden/>} className="image-reference" previewTarget={currentImage?target:undefined}
   top={top} rows={notes.map(note=>({key:note.id,comment:note.comment,
    locate:openImageNote?trigger=>openImageNote(note.id,trigger):undefined}))}/>
   {screenshot&&!hideScreenshotDetails&&reference.ax&&<WindowAXExcerpt ax={reference.ax}/>}
  </>;
 }
 const office=reference.annotations?.[0]?.anchor?.representation==='office';
 const canOpen=source.kind==='attachment'||source.kind==='message-file'&&(desktop||office&&!!browser.pairedOfficeReadEpoch);
 return <AnnotationCard title={title||'文件批注'} icon={<FileTextIcon size={15} aria-hidden/>}
  open={canOpen?trigger=>open(trigger):undefined} previewTarget={target}
  top={!canOpen&&source.kind==='message-file'?<div className="annotation-source-hint">原文件可在桌面打开。</div>:undefined}
  rows={reference.annotations?reference.annotations.map(note=>{
   const content=<span className="annotation-clip">{note.text}</span>;
   const anchor=note.anchor;
   const path=anchor?.representation==='diff'?(anchor.newPath??anchor.oldPath):undefined;
   return {key:note.id,comment:note.comment,excerpt:<>{path&&anchor?.representation==='diff'&&
    <small>{path}{anchor.oldLine!==undefined||anchor.newLine!==undefined?' · '+[anchor.oldLine===undefined?null:'旧 '+anchor.oldLine,anchor.newLine===undefined?null:'新 '+anchor.newLine].filter(Boolean).join(' / ')+' 行':''}</small>}
    {canOpen?<button type="button" className="annotation-excerpt-action" {...target} onClick={event=>open(event.currentTarget,note.id)}>{content}</button>:content}</>};
  }):[{key:'excerpt',label:'文件摘录',excerpt:<span className="annotation-clip">{reference.text}</span>}]}/>;
}
