import {AnnotationMode,getDocument,GlobalWorkerOptions,PermissionFlag,TextLayer,type PDFDocumentProxy,type PDFPageProxy} from 'pdfjs-dist';
import {pdfRegionExcerpt,type PreviewPdfPosition,type PreviewRegion} from '../../src/preview-reference';

const root=document.querySelector<HTMLElement>('#reader')!;
const toolbar=document.querySelector<HTMLElement>('#toolbar')!;
const previous=document.querySelector<HTMLButtonElement>('#previous')!,next=document.querySelector<HTMLButtonElement>('#next')!;
const pageNumber=document.querySelector<HTMLInputElement>('#page-number')!;
const zoom=document.querySelector<HTMLSelectElement>('#zoom')!;
const button=document.querySelector<HTMLButtonElement>('#selection')!;
const resource=(name:string)=>new URL('/vendor/'+name,location.href).href;
GlobalWorkerOptions.workerSrc=resource('pdf.worker.mjs');

type Target={pdf:PreviewPdfPosition;text:string};
type Viewport=ReturnType<PDFPageProxy['getViewport']>;
type Display={surface:HTMLElement;page:PDFPageProxy;viewport:Viewport;layer:TextLayer|undefined};
let parentOrigin='',task:ReturnType<typeof getDocument>|undefined,documentPdf:PDFDocumentProxy|undefined;
let pageIndex=0,display:Display|undefined,renderId=0,cancelRender:(()=>void)|undefined;
let canCopy=false,enabled=false,regionMode=false,reportedLoaded=false;
let focused:Target|undefined,focusRequest:string|undefined;
let drag:{id:number;x:number;y:number;box:HTMLElement}|undefined;

function send(pdfReader:string,detail:object={}){
 parent.postMessage({pdfReader,...detail},parentOrigin||'*');
}
function toggleRegion(active:boolean){
 if(drag){
  drag.box.remove();
  if(display?.surface.hasPointerCapture(drag.id))display.surface.releasePointerCapture(drag.id);
  drag=undefined;
 }
 regionMode=active;
 document.body.classList.toggle('pdf-region-mode',active);
 if(active){window.getSelection()?.removeAllRanges();button.hidden=true;}
 send('mode',{active});
}
function redraw(){
 if(!documentPdf)return;
 const id=++renderId,pdf=documentPdf,index=pageIndex;
 cancelRender?.();button.hidden=true;
 if(regionMode)toggleRegion(false);
 root.setAttribute('aria-busy','true');
 void (async()=>{
  const page=await pdf.getPage(index+1);
  if(id!==renderId)return;
  const base=page.getViewport({scale:1});
  if(!Number.isFinite(base.width)||!Number.isFinite(base.height)||base.width<=0||base.height<=0)throw Error('invalid_page');
  const scale=Math.min(Math.max(1,root.clientWidth-16)/base.width*Number(zoom.value),
    Math.sqrt(8_000_000/base.width/base.height),4096/Math.max(base.width,base.height));
  const viewport=page.getViewport({scale}),surface=document.createElement('div'),canvas=document.createElement('canvas');
  const density=Math.min(devicePixelRatio||1,Math.sqrt(8_000_000/viewport.width/viewport.height),4096/Math.max(viewport.width,viewport.height));
  surface.className='pdf-page';
  surface.style.width=viewport.width+'px';surface.style.height=viewport.height+'px';
  surface.style.setProperty('--total-scale-factor',String(scale*page.userUnit));
  canvas.width=Math.max(1,Math.round(viewport.width*density));canvas.height=Math.max(1,Math.round(viewport.height*density));
  canvas.style.width=viewport.width+'px';canvas.style.height=viewport.height+'px';
  surface.append(canvas);
  const render=page.render({canvas,viewport,transform:[canvas.width/viewport.width,0,0,canvas.height/viewport.height,0,0],
   // Draw the PDF’s static appearances without creating an interactive layer.
   annotationMode:AnnotationMode.ENABLE});
  let layer:TextLayer|undefined;
  cancelRender=()=>{render.cancel();layer?.cancel();};
  let content;
  await Promise.all([render.promise,canCopy?page.getTextContent().then(value=>{content=value;}).catch(()=>{}):undefined]);
  if(id!==renderId)return;
  if(content){
   const container=document.createElement('div');container.className='textLayer';surface.append(container);
   // PDF.js measures the text layer against the live document's styles.
   root.replaceChildren(surface);
   layer=new TextLayer({textContentSource:content,container,viewport});
   try{await layer.render();}catch{container.remove();layer=undefined;}
  }else root.replaceChildren(surface);
  if(id!==renderId)return;
  cancelRender=undefined;
  display={surface,page,viewport,layer};
  surface.addEventListener('pointerdown',startDrag);
  surface.addEventListener('pointermove',moveDrag);
  surface.addEventListener('pointerup',finishDrag);
  surface.addEventListener('pointercancel',()=>toggleRegion(false));
  root.setAttribute('aria-busy','false');
  if(!reportedLoaded){reportedLoaded=true;send('loaded');}
  showFocus();
 })().catch(()=>{if(id===renderId)send('failed');});
}

function navigate(index:number){
 if(!documentPdf||!Number.isSafeInteger(index)||index<0||index>=documentPdf.numPages){
  pageNumber.value=String(pageIndex+1);return;
 }
 pageIndex=index;pageNumber.value=String(index+1);
 previous.disabled=index===0;next.disabled=index===documentPdf.numPages-1;
 root.scrollTop=0;root.scrollLeft=0;
 window.getSelection()?.removeAllRanges();
 redraw();
}
previous.onclick=()=>navigate(pageIndex-1);
next.onclick=()=>navigate(pageIndex+1);
pageNumber.onchange=()=>navigate(Number(pageNumber.value)-1);
zoom.onchange=redraw;
let width=0;
new ResizeObserver(()=>{
 if(width!==root.clientWidth){width=root.clientWidth;redraw();}
}).observe(root);

function textNodes(view:Display){
 const divs=view.layer?.textDivs??[];
 let offset=0;
 return divs.flatMap(div=>{
  const node=div.firstChild;
  const start=offset;
  if(node instanceof Text&&div.isConnected){offset+=node.length;return [{node,start,end:offset}];}
  return [];
 });
}
function selectedText(){
 const selection=window.getSelection(),view=display;
 if(!enabled||regionMode||root.getAttribute('aria-busy')==='true'||!view?.layer||!selection?.rangeCount||
    selection.isCollapsed||!view.surface.contains(selection.anchorNode)||!view.surface.contains(selection.focusNode))return;
 const range=selection.getRangeAt(0);
 const parts=textNodes(view).filter(({node})=>range.intersectsNode(node)).map(({node,start})=>{
  const from=range.startContainer===node?range.startOffset:0,to=range.endContainer===node?range.endOffset:node.length;
  return {start:start+from,end:start+to,text:node.data.slice(from,to)};
 }).filter(part=>part.text);
 const first=parts[0],last=parts.at(-1),text=parts.map(part=>part.text).join('');
 if(!first||!last||!text.trim()||text.length>16000||last.end-first.start!==text.length)return;
 return {range,target:{text,pdf:{format:'preview-pdf-v1',page:pageIndex,start:first.start,end:last.end}} satisfies Target};
}
function positionButton(){
 const result=selectedText();
 const visible=root.getBoundingClientRect();
 const rect=result&&Array.from(result.range.getClientRects()).find(item=>item.width>0&&
  item.bottom>visible.top&&item.top<visible.bottom&&item.right>visible.left&&item.left<visible.right);
 button.hidden=!rect;
 if(!rect)return;
 button.style.left=Math.max(4,Math.min(rect.left,visible.right-button.offsetWidth-4))+'px';
 const above=rect.top-button.offsetHeight-4;
 button.style.top=(above>=visible.top?above:Math.min(rect.bottom+4,visible.bottom-button.offsetHeight))+'px';
}
document.addEventListener('selectionchange',positionButton);
root.addEventListener('scroll',positionButton,{passive:true});
button.onpointerdown=event=>event.preventDefault();
button.onclick=()=>{
 const result=selectedText();
 if(result){send('annotate',{target:result.target});window.getSelection()?.removeAllRanges();}
};

function point(event:PointerEvent){
 const {surface,viewport}=display!;
 const box=surface.getBoundingClientRect();
 return {x:Math.max(0,Math.min(viewport.width,event.clientX-box.left)),
  y:Math.max(0,Math.min(viewport.height,event.clientY-box.top))};
}
function drawBox(box:HTMLElement,x:number,y:number,w:number,h:number){
 Object.assign(box.style,{left:x+'px',top:y+'px',width:w+'px',height:h+'px'});
}
function startDrag(event:PointerEvent){
 if(!regionMode||!display||drag||event.button!==0)return;
 event.preventDefault();
 const box=document.createElement('div');box.className='pdf-region';
 drag={id:event.pointerId,...point(event),box};
 display.surface.setPointerCapture(event.pointerId);
 display.surface.append(box);
}
function moveDrag(event:PointerEvent){
 if(drag?.id!==event.pointerId)return;
 const {x,y}=point(event);
 drawBox(drag.box,Math.min(drag.x,x),Math.min(drag.y,y),Math.abs(x-drag.x),Math.abs(y-drag.y));
}
function finishDrag(event:PointerEvent){
 if(drag?.id!==event.pointerId||!display)return;
 const start=drag,end=point(event),{page,viewport}=display;
 toggleRegion(false);
 if(Math.abs(start.x-end.x)<4||Math.abs(start.y-end.y)<4)return;
 const [left,bottom,right,top]=page.view;
 const normalize=(p:{x:number;y:number})=>{
  const [x,y]=viewport.convertToPdfPoint(p.x,p.y);
  const clamp=(n:number)=>Math.round(Math.max(0,Math.min(1,n))*1e6)/1e6;
  return [clamp((x-left)/(right-left)),clamp((top-y)/(top-bottom))];
 };
 const [a,b]=normalize(start),[c,d]=normalize(end);
 const region={x:Math.min(a,c),y:Math.min(b,d),width:Math.abs(a-c),height:Math.abs(b-d)};
 send('annotate',{target:{text:pdfRegionExcerpt(pageIndex),pdf:{format:'preview-pdf-v1',page:pageIndex,region}} satisfies Target});
}
function showRegion(view:Display,region:PreviewRegion){
 const [left,bottom,right,top]=view.page.view,w=right-left,h=top-bottom;
 const [x1,y1,x2,y2]=view.viewport.convertToViewportRectangle([
  left+region.x*w,top-region.y*h,left+(region.x+region.width)*w,top-(region.y+region.height)*h,
 ]);
 const box=document.createElement('div');box.className='pdf-region pdf-history-region';
 drawBox(box,Math.min(x1,x2),Math.min(y1,y2),Math.abs(x2-x1),Math.abs(y2-y1));
 view.surface.append(box);
 return box;
}
function showFocus(){
 CSS.highlights.delete('homer-pdf');
 display?.surface.querySelector('.pdf-history-region')?.remove();
 let located=false;
 if(display&&focused?.pdf.page===pageIndex){
  const {pdf,text}=focused;
  if(pdf.region){
   const box=showRegion(display,pdf.region);
   if(focusRequest)box.scrollIntoView({block:'center',inline:'center'});
   located=true;
  }else if(display.layer){
   const start=pdf.start,end=pdf.end,nodes=textNodes(display);
   const first=nodes.find(item=>item.start<=start&&item.end>start),last=nodes.find(item=>item.start<end&&item.end>=end);
   if(first&&last){
    const range=new Range();range.setStart(first.node,start-first.start);range.setEnd(last.node,end-last.start);
    if(range.toString()===text){
     CSS.highlights.set('homer-pdf',new Highlight(range));
     if(focusRequest)first.node.parentElement?.scrollIntoView({block:'center',inline:'center'});
     located=true;
    }
   }
  }
 }
 if(focusRequest){send('focused',{request:focusRequest,located});focusRequest=undefined;}
}
document.addEventListener('keydown',event=>{
 if(event.key==='Escape'&&regionMode){event.preventDefault();toggleRegion(false);}
});
window.addEventListener('message',event=>{
 if(event.source!==parent||parentOrigin&&event.origin!==parentOrigin)return;
 const data=event.data;
 if(data?.pdfCommand==='load'&&!task&&data.bytes instanceof ArrayBuffer){
  parentOrigin=event.origin;
  enabled=data.enabled===true;
  task=getDocument({data:data.bytes,useSystemFonts:false,
   cMapUrl:resource('cmaps/'),cMapPacked:true,standardFontDataUrl:resource('standard_fonts/'),
   wasmUrl:resource('wasm/'),iccUrl:resource('iccs/'),useWorkerFetch:true});
  void task.promise.then(async pdf=>{
   const permissions=await pdf.getPermissions();
   canCopy=!permissions||permissions.includes(PermissionFlag.COPY);
   documentPdf=pdf;
   document.querySelector('#page-count')!.textContent='/ '+pdf.numPages;
   pageNumber.max=String(pdf.numPages);toolbar.hidden=false;navigate(0);
  }).catch(()=>send('failed'));
 }else if(data?.pdfCommand==='mode'){
  toggleRegion(enabled&&!!display&&root.getAttribute('aria-busy')!=='true'&&data.active===true);
  if(regionMode)root.focus({preventScroll:true});
 }else if(data?.pdfCommand==='enabled'){
  enabled=data.enabled===true;
  if(!enabled)toggleRegion(false);
  positionButton();
 }else if(data?.pdfCommand==='focus'&&documentPdf){
  focused=data.target??undefined;
  focusRequest=data.request;
  if(focused&&focused.pdf.page<documentPdf.numPages&&focused.pdf.page!==pageIndex)navigate(focused.pdf.page);
  else if(root.getAttribute('aria-busy')!=='true')showFocus();
 }
});
window.addEventListener('pagehide',()=>{renderId++;cancelRender?.();void task?.destroy();},{once:true});
send('ready');
