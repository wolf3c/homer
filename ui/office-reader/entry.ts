import {createElement} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {OfficeAnnotationReview,type OfficeReview,type OfficeReviewAnchor} from './review';
import {DocxDocument,DocxScrollViewer} from '@silurus/ooxml/docx';
import {PptxPresentation,PptxViewer} from '@silurus/ooxml/pptx';
import {XlsxViewer,XlsxWorkbook,type XlsxSelectionContext} from '@silurus/ooxml/xlsx';
import {officeCellExcerpt,officeCellRef,officeRange,officeRendererVersion,officeResourceLimits,officeSlideExcerpt,type OfficeFormat,type PreviewOfficeAnchor} from '../../src/preview-office';
import {officeWordParagraph} from '../../src/preview-office-word.mjs';

const root=document.querySelector<HTMLDivElement>('#reader')!;
const toolbar=document.querySelector<HTMLDivElement>('#toolbar')!;
const base={format:'preview-office-v1',representation:'office'} as const;
const options={resourceLimits:officeResourceLimits,enableHyperlinks:false,enableMediaPlayback:false};
type Target={anchor:PreviewOfficeAnchor;text:string};
type Reader={focus:(target:Target|null,current:()=>boolean)=>Promise<OfficeReviewAnchor|false>;destroy:()=>void};
let reviewRoot:Root|undefined;
let reader:Reader|undefined,enabled=false,opened=false,native=false,focusVersion=0;
let parentOrigin='';
let addButton:HTMLButtonElement|undefined,selection:Target|undefined;
function send(type:string,detail:object={}){
  if(type==='selection'){
    selection=(detail as {target?:Target}).target;
    if(addButton)addButton.disabled=!selection;
    return;
  }
  const message={office:type,...detail};
  const nativeBridge=(window as Window&{webkit?:{messageHandlers?:{office?:{postMessage:(message:object)=>void}}};HomerOffice?:{postMessage:(message:string)=>void}});
  if(nativeBridge.webkit?.messageHandlers?.office)nativeBridge.webkit.messageHandlers.office.postMessage(message);
  else if(nativeBridge.HomerOffice)nativeBridge.HomerOffice.postMessage(JSON.stringify(message));
  else if(parent!==window)parent.postMessage(message,parentOrigin||'*');
}

function button(label:string,action:()=>void){
  const element=document.createElement('button');
  element.textContent=label;element.type='button';
  element.onclick=()=>action();toolbar.append(element);toolbar.hidden=false;
  return element;
}

function selectionButton(){
  const element=document.createElement('button');
  element.textContent='批注';element.type='button';element.className='office-selection-button';element.hidden=true;
  root.after(element);
  let selected:Target|undefined;
  element.onpointerdown=event=>{if(event.pointerType==='mouse')event.preventDefault();};
  element.onclick=()=>{if(selected&&!element.hidden)send('annotate',{target:selected});};
  return (target?:Target,anchor?:DOMRect)=>{
    selected=target;
    const viewport=root.getBoundingClientRect();
    const left=Math.max(viewport.left,anchor?.left??0),right=Math.min(viewport.right,anchor?.right??0);
    const top=Math.max(viewport.top,anchor?.top??0),bottom=Math.min(viewport.bottom,anchor?.bottom??0);
    element.hidden=!target||!anchor||left>=right||top>=bottom;
    if(element.hidden)return;
    const width=element.offsetWidth,height=element.offsetHeight;
    const x=right+4+width<=viewport.right?right+4:left-4-width;
    element.style.left=Math.max(viewport.left,Math.min(x,viewport.right-width))+'px';
    element.style.top=Math.min(Math.max(viewport.top,top),viewport.bottom-height)+'px';
  };
}

const normalize=(text:string)=>text.replace(/\s+/gu,' ').trim();
const bodyRuns='[data-ooxml-selection-run="docx"][data-source-story="body"][data-source-path]';
function wordParagraphs(){
  const paragraphs=new Map<string,HTMLElement[]>();
  for(const span of root.querySelectorAll<HTMLElement>(bodyRuns)){
    const page=span.closest<HTMLElement>('[data-page-index]');
    if(!page)continue;
    const key=page.dataset.pageIndex+':'+span.dataset.sourcePath;
    const parts=paragraphs.get(key)??[];
    parts.push(span);paragraphs.set(key,parts);
  }
  return paragraphs;
}

async function word(bytes:ArrayBuffer):Promise<Reader>{
  const doc=await DocxDocument.load(bytes,options);
  let viewer:ReturnType<typeof DocxScrollViewer.fromDocument>;
  let reading=0;
  const clear=()=>CSS.highlights?.delete('homer-office');
  viewer=DocxScrollViewer.fromDocument(root,doc,{
    enableHyperlinks:false,enableTextSelection:true,refitOnResize:true,
    onSelectionContextChange:context=>{
      const stamp=++reading;
      if(!enabled||context?.kind!=='text'||context.truncated||context.pageIndexes.length!==1||
         context.runs.some(run=>run.source?.story!=='body')){
        send('selection');return;
      }
      const page=context.pageIndexes[0]!,selection=document.getSelection();
      if(!selection?.rangeCount){send('selection');return;}
      const range=selection.getRangeAt(0).cloneRange();
      const selected:Target&{anchor:Extract<PreviewOfficeAnchor,{office:'docx'}>}={
        anchor:{...base,office:'docx',page,parts:[]},text:'',
      };
      const text:string[]=[],painted:string[]=[];
      const paragraphs=wordParagraphs();
      void (async()=>{
        for(const [key,spans] of paragraphs){
          if(!key.startsWith(page+':')||!spans.some(span=>range.intersectsNode(span)))continue;
          const path=JSON.parse(key.slice(key.indexOf(':')+1)) as number[];
          const {paragraph,positions}=await wordPositions(page,path,spans);
          let start=-1,end=-1;
          for(const {node,offset,value,span} of positions){
            if(!range.intersectsNode(node))continue;
            const first=node===range.startContainer?range.startOffset:0;
            const last=node===range.endContainer?range.endOffset:value.length;
            if(last<=first)continue;
            if(span.hasAttribute('data-clipped-away'))throw Error('office_word_hidden_text');
            if(start<0)start=offset+first;
            end=offset+last;
            painted.push(value.slice(first,last));
          }
          if(start<0)continue;
          selected.anchor.parts.push({path,start,end});
          text.push(paragraph.slice(start,end));
        }
        selected.text=text.join('\n');
        if(stamp===reading)send('selection',selected.anchor.parts.length&&
          [selected.text,painted.join('')].some(value=>normalize(value)===normalize(context.text))?{target:selected}:{});
      })().catch(()=>{if(stamp===reading)send('selection');});
    },
  });
  async function wordPositions(page:number,path:number[],spans:HTMLElement[]){
    const paragraph=officeWordParagraph(doc.document,path);
    if(paragraph===undefined)throw Error('office_word_missing_paragraph');
    const key=JSON.stringify(path),preceding:string[][]=[];
    for(let i=page-1;i>=0;i--){
      const runs=(await doc.collectPageRuns(i)).filter(run=>run.source?.story==='body'&&JSON.stringify(run.source.path)===key);
      if(!runs.length)break;
      preceding.unshift(runs.filter(run=>run.inlineContent===undefined).map(run=>run.text));
    }
    let offset=0;
    const advance=(value:string)=>{
      // An authored line break occupies a source offset but has no painted span.
      while(value&&paragraph[offset]==='\n'&&!paragraph.startsWith(value,offset))offset++;
      if(!paragraph.startsWith(value,offset))throw Error('office_word_text_mismatch');
      const start=offset;
      offset+=value.length;
      return start;
    };
    for(const runs of preceding)for(const value of runs)advance(value);
    const positions=spans.flatMap(span=>{
      const node=span.firstChild,value=node?.textContent;
      return node&&value?[{span,node,value,offset:advance(value)}]:[];
    });
    return {paragraph,positions};
  }
  async function focus(target:Target|null,current:()=>boolean){
    clear();
    if(!target||target.anchor.office!=='docx')return false;
    const {anchor}=target;
    await doc.waitUntilLayoutComplete();
    const paths=anchor.parts.map(part=>JSON.stringify(part.path));
    const pages=[anchor.page,...Array.from({length:doc.pageCount},(_,index)=>index).filter(index=>index!==anchor.page)];
    for(const page of pages){
      if(!current())return false;
      if(page>=doc.pageCount)continue;
      const runs=await doc.collectPageRuns(page);
      if(!paths.every(path=>runs.some(run=>run.source?.story==='body'&&JSON.stringify(run.source.path)===path)))continue;
      if(!current())return false;
      viewer.scrollToPage(page);
      for(let attempt=0;attempt<60&&current();attempt++){
        const paragraphs=wordParagraphs();
        if(paths.every(path=>paragraphs.has(page+':'+path))){
          const ranges:Range[]=[],text:string[]=[];
          for(const [index,{start,end}] of anchor.parts.entries()){
            const path=paths[index]!;
            const mapped=await wordPositions(page,anchor.parts[index]!.path,paragraphs.get(page+':'+path)!).catch(()=>null);
            if(!mapped)break;
            const hits=mapped.positions.filter(({offset,value})=>start<offset+value.length&&end>offset);
            const first=hits[0],last=hits.at(-1);
            if(!first||!last||first.offset>start||last.offset+last.value.length<end||
               hits.some(({span})=>span.hasAttribute('data-clipped-away')))break;
            text.push(mapped.paragraph.slice(start,end));
            for(const {node,offset,value} of hits){
              const range=document.createRange();
              range.setStart(node,Math.max(0,start-offset));range.setEnd(node,Math.min(value.length,end-offset));ranges.push(range);
            }
          }
          if(current()&&text.length===anchor.parts.length&&normalize(text.join('\n'))===normalize(target.text)){
            if(typeof Highlight==='function')CSS.highlights.set('homer-office',new Highlight(...ranges));
            const first=ranges[0]!;
            first.startContainer.parentElement?.scrollIntoView({block:'nearest'});
            return first;
          }
          break;
        }
        await new Promise(resolve=>setTimeout(resolve,30));
      }
    }
    return false;
  }
  return {focus,destroy:()=>{reading++;clear();viewer.destroy();doc.destroy();}};
}

async function sheet(bytes:ArrayBuffer):Promise<Reader>{
  const workbook=await XlsxWorkbook.load(bytes,options);
  // 0.91.1's viewer exposes sheet names and visibility but omits the OOXML
  // sheetId. Read it from the same pinned metadata used by sheet navigation.
  const sheets=(workbook as unknown as {parsedWorkbook?:{workbook:{sheets:{sheetId:number}[]}}}).parsedWorkbook?.workbook.sheets;
  const nearby=enabled&&!native?selectionButton():undefined;
  type Range=NonNullable<ReturnType<typeof officeRange>>;
  let request=0,animation=0,historySelection=false;
  let selected:{target:Target;sheet:number;range:Range}|undefined;
  function clearSelection(){
    request++;selected=undefined;
    nearby?.();
    send('selection');
  }
  function position(){
    cancelAnimationFrame(animation);
    if(!nearby)return;
    animation=requestAnimationFrame(()=>{
      const canvas=viewer.canvasElement.getBoundingClientRect();
      if(!selected||selected.sheet!==viewer.sheetIndex){nearby();return;}
      const {range,target}=selected;
      for(let row=range.top;row<=range.bottom;row++){
        for(let col=range.left;col<=range.right;col++){
          const cell=viewer.getCellViewportRect({row,col});
          if(!cell)continue;
          const left=Math.max(0,cell.x),top=Math.max(0,cell.y);
          const right=Math.min(canvas.width,cell.x+cell.width),bottom=Math.min(canvas.height,cell.y+cell.height);
          if(left>=right||top>=bottom)continue;
          // Use the viewer's displayed hit test to account for headers, RTL and frozen panes.
          const inset=Math.min(.5,(right-left)/2),y=bottom-Math.min(.5,(bottom-top)/2);
          for(const x of [right-inset,left+inset]){
            const hit=viewer.getCellAt(canvas.left+x,canvas.top+y);
            if(hit?.row===row&&hit.col===col){
              nearby(target,new DOMRect(canvas.left+x,canvas.top+y,1,1));
              return;
            }
          }
        }
      }
      nearby();
    });
  }
  function selectionChanged(context:XlsxSelectionContext|null){
      clearSelection();
      const revision=request;
      const index=context?.sheetIndex;
      const id=index===undefined?undefined:sheets?.[index]?.sheetId;
      if(!enabled||historySelection||context?.kind!=='range'||context.truncated||context.selection.areas.length!==1||
        id===undefined||workbook.isHidden(context.sheetIndex))return;
      const area=context.selection.areas[0];
      if(area?.kind!=='cells')return;
      void workbook.getWorksheet(context.sheetIndex).then(worksheet=>{
        if(revision!==request)return;
        const merge=area.top===area.bottom&&area.left===area.right&&worksheet.mergeCells.find(({top,left,bottom,right})=>
          area.top>=top&&area.top<=bottom&&area.left>=left&&area.left<=right);
        const bounds=merge||area;
        const first=officeCellRef(bounds.top,bounds.left),last=officeCellRef(bounds.bottom,bounds.right);
        const range=first===last?first:first+':'+last;
        const parsed=officeRange(range);
        if(!parsed)return;
        if(merge&&first!==last){
          // The next selection context contains the cells of the full merge.
          viewer.setSelection(range);
          return;
        }
        const hiddenRows=new Set(worksheet.rows.filter(row=>row.hidden).map(row=>row.index));
        const values=context.cells.filter(({address})=>!hiddenRows.has(address.row)&&!worksheet.colHidden?.[address.col]);
        const text=values.map(({address,value,formula})=>officeCellExcerpt(address.row,address.col,value,formula)).filter(Boolean).join('\n')||range;
        const target:Target={anchor:{...base,office:'xlsx',sheet:context.sheetIndex,sheetId:id,sheetName:context.sheetName,range},text};
        if(nearby){
          selected={target,sheet:context.sheetIndex,range:parsed};
          position();
        }else send('selection',{target});
      }).catch(()=>{if(revision===request)clearSelection();});
  }
  const viewer=XlsxViewer.fromWorkbook(root,workbook,{hiddenSheetMode:'skip',enableHyperlinks:false,enableElementSelection:false,showZoomSlider:false,
    onSheetChange:nearby?clearSelection:undefined,onSelectionStateChange:nearby?clearSelection:undefined,
    onViewportChange:nearby?position:undefined,onScaleChange:nearby?position:undefined,
    onSelectionContextChange:selectionChanged,
  });
  function resumeSelection(event:PointerEvent){
    if(!historySelection||event.button!==0)return;
    const {clientX:x,clientY:y}=event,bounds=viewer.canvasElement.getBoundingClientRect();
    if(x<bounds.left||x>=bounds.right||y<bounds.top||y>=bounds.bottom||!viewer.getCellAt(x,y))return;
    historySelection=false;
    // Re-selecting the highlighted cell can leave the viewer's selection state unchanged.
    requestAnimationFrame(()=>{if(!historySelection&&root.isConnected)selectionChanged(viewer.getSelectionContext());});
  }
  function resumeKeyboardSelection(event:KeyboardEvent){
    if(event.key.startsWith('Arrow')||event.key==='Home'||event.key==='End')historySelection=false;
  }
  if(nearby){
    root.addEventListener('pointerdown',resumeSelection,true);
    root.addEventListener('keydown',resumeKeyboardSelection,true);
    window.addEventListener('pointerup',position);
  }
  const resize=nearby?new ResizeObserver(position):undefined;
  resize?.observe(root);
  return {destroy:()=>{
    request++;historySelection=true;cancelAnimationFrame(animation);resize?.disconnect();
    root.removeEventListener('pointerdown',resumeSelection,true);root.removeEventListener('keydown',resumeKeyboardSelection,true);
    window.removeEventListener('pointerup',position);
    viewer.destroy();workbook.destroy();
  },async focus(target,current){
    if(nearby){historySelection=!!target;clearSelection();}
    viewer.setSelection(null);
    if(!target)return false;
    const {anchor}=target;
    if(anchor.office!=='xlsx'||workbook.isHidden(anchor.sheet)||sheets?.[anchor.sheet]?.sheetId!==anchor.sheetId||
       viewer.sheetNames[anchor.sheet]!==anchor.sheetName)return false;
    const bounds=officeRange(anchor.range);
    if(!bounds)return false;
    const stillOnSheet=()=>current()&&viewer.sheetIndex===anchor.sheet;
    await viewer.goToSheet(anchor.sheet);
    if(!stillOnSheet())return false;
    await viewer.scrollToCell(bounds.first);
    if(!stillOnSheet())return false;
    if(nearby)historySelection=true;
    viewer.setSelection(anchor.range);
    return {getBoundingClientRect(){
      const cell=viewer.sheetIndex===anchor.sheet
        ?viewer.getCellViewportRect(bounds.first):null;
      const canvas=root.querySelector('canvas')?.getBoundingClientRect();
      return cell&&canvas?new DOMRect(canvas.left+cell.x,canvas.top+cell.y,cell.width,cell.height):new DOMRect();
    }};
  }};
}

async function slides(bytes:ArrayBuffer):Promise<Reader>{
  const presentation=await PptxPresentation.load(bytes,options);
  const frame=document.createElement('div');frame.id='slide';root.append(frame);
  const canvas=document.createElement('canvas'),outline=document.createElement('div');outline.id='outline';outline.hidden=true;
  frame.append(canvas,outline);
  const nearby=enabled&&!native?selectionButton():undefined;
  let picked:{target:Target;x:number;y:number}|undefined;
  function position(){
    if(!picked){nearby?.();return;}
    const bounds=canvas.getBoundingClientRect();
    nearby?.(picked.target,new DOMRect(bounds.left+picked.x*bounds.width,bounds.top+picked.y*bounds.height,1,1));
  }
  let viewer:ReturnType<typeof PptxViewer.fromPresentation>;
  const page=document.createElement('span');
  let navigation=0;
  const previous=button('上一张',()=>{navigation++;void viewer.prevSlide();});
  const next=button('下一张',()=>{navigation++;void viewer.nextSlide();});
  toolbar.insertBefore(page,next);
  let visibleSlide:number|undefined;
  function update(index:number,total:number){
    if(index!==visibleSlide){outline.hidden=true;picked=undefined;send('selection');}
    visibleSlide=index;
    page.textContent=(index+1)+' / '+total;
    previous.disabled=index===0;next.disabled=index+1===total;
    position();
  }
  viewer=PptxViewer.fromPresentation(canvas,presentation,{width:root.clientWidth-16,hiddenSlideMode:'show',
    enableHyperlinks:false,enableMediaPlayback:false,enableElementSelection:true,enableTextSelection:false,
    onSlideChange:update,onSelectionContextChange:context=>{
      if(!enabled||context?.kind!=='element'||context.origin!=='slide'){
        picked=undefined;position();
        send('selection');return;
      }
      const object={...(context.shapeId?{id:context.shapeId}:{}),index:context.elementIndex,
        origin:context.origin,type:context.elementType,renderer:officeRendererVersion};
      const target:Target={anchor:{...base,office:'pptx',slide:context.slideIndex,object},text:officeSlideExcerpt(context.slideIndex,object)};
      if(nearby){
        picked={target,x:context.point.x/presentation.slideWidth,y:context.point.y/presentation.slideHeight};
        position();
      }else send('selection',{target});
    },
  });
  await viewer.goToSlide(0);
  const resize=new ResizeObserver(()=>{void viewer.fitWidth();});resize.observe(root);
  const track=nearby?new ResizeObserver(position):undefined;
  track?.observe(canvas);
  if(nearby)root.addEventListener('scroll',position);
  return {destroy:()=>{resize.disconnect();track?.disconnect();root.removeEventListener('scroll',position);viewer.destroy();presentation.destroy();},async focus(target,current){
    outline.hidden=true;
    if(target?.anchor.office!=='pptx')return false;
    const {slide,object}=target.anchor;
    if(slide>=presentation.slideCount)return false;
    const stamp=navigation;
    const stillOnSlide=()=>current()&&stamp===navigation&&visibleSlide===slide&&viewer.slideIndex===slide;
    await viewer.goToSlide(slide);
    if(!stillOnSlide())return false;
    if(!object)return {getBoundingClientRect:()=>visibleSlide===slide?frame.getBoundingClientRect():new DOMRect()};
    const candidates=await presentation.collectSlideElements(slide);
    const matches=candidates.filter(item=>item.elementType===object.type&&item.origin===object.origin&&
      (object.id?item.shapeId===object.id:object.renderer===officeRendererVersion&&!item.shapeId&&item.elementIndex===object.index));
    if(!stillOnSlide()||matches.length!==1)return false;
    const {x,y,width,height,rotation}=matches[0]!.bounds;
    Object.assign(outline.style,{left:x/presentation.slideWidth*100+'%',top:y/presentation.slideHeight*100+'%',
      width:width/presentation.slideWidth*100+'%',height:height/presentation.slideHeight*100+'%',transform:'rotate('+rotation+'deg)'});
    outline.hidden=false;
    return outline;
  }};
}

async function load(format:OfficeFormat,bytes:ArrayBuffer,annotations:boolean){
  if(opened)return;
  opened=true;enabled=annotations;
  if(enabled&&(native||format==='docx')){
    addButton=button('批注所选内容',()=>{if(selection)send('annotate',{target:selection});});
    addButton.onpointerdown=event=>{if(event.pointerType==='mouse')event.preventDefault();};
    addButton.disabled=true;
  }
  try{
    reader=await ({docx:word,xlsx:sheet,pptx:slides}[format])(bytes);
    send('loaded');
  }catch{
    root.textContent='无法读取此 Office 文件。文件可能已损坏、受密码保护或超出预览上限。';
    send('failed');
  }
}
async function focus(target:Target|null,request:string,review?:OfficeReview){
  const revision=++focusVersion,current=()=>revision===focusVersion;
  reviewRoot?.render(null);
  try{
    const anchor=await reader?.focus(target,current);
    if(!current())return;
    if(anchor&&target&&review?.comment.trim()){
      reviewRoot??=createRoot(document.querySelector('#office-annotation')!);
      reviewRoot.render(createElement(OfficeAnnotationReview,{key:revision,review,excerpt:target.text,anchor,viewport:root}));
    }
    send('focused',{request,located:!!anchor});
  }catch{if(current())send('focused',{request,located:false});}
}
window.addEventListener('message',event=>{
  if(event.source!==parent||event.data?.homerOffice===undefined||native)return;
  if(parentOrigin&&event.origin!==parentOrigin)return;
  if(event.data.homerOffice==='load'&&event.data.bytes instanceof ArrayBuffer){
    parentOrigin=event.origin;
    void load(event.data.format,event.data.bytes,event.data.annotations===true);
  }else if(event.data.homerOffice==='focus'&&opened)void focus(event.data.target,event.data.request,event.data.review);
});
Object.assign(window,{homerOfficeNative:async(input:{format:OfficeFormat;annotations:boolean;target?:Target;review?:OfficeReview},encoded?:string)=>{
  native=true;
  try{
    let bytes:ArrayBuffer;
    if(encoded!==undefined)bytes=Uint8Array.from(atob(encoded),character=>character.charCodeAt(0)).buffer;
    else{
      const reply=await fetch('original');
      if(!reply.ok)throw Error('office_original_unavailable');
      bytes=await reply.arrayBuffer();
    }
    await load(input.format,bytes,input.annotations);
    if(input.target)await focus(input.target,'native',input.review);
  }catch{send('failed');}
}});
window.addEventListener('pagehide',()=>{focusVersion++;reviewRoot?.unmount();reader?.destroy();},{once:true});
send('ready');
