import {createElement} from 'react';
import {createRoot,type Root} from 'react-dom/client';
import {OfficeAnnotationReview,type OfficeReview,type OfficeReviewAnchor} from './review';
import {DocxDocument,DocxScrollViewer} from '@silurus/ooxml/docx';
import {PptxPresentation,PptxViewer,type PptxElementContext} from '@silurus/ooxml/pptx';
import {XlsxViewer,XlsxWorkbook,type XlsxSelectionContext} from '@silurus/ooxml/xlsx';
import {officeCellExcerpt,officeCellRef,officeRange,officeRendererVersion,officeResourceLimits,officeSlideExcerpt,type OfficeFormat,type PreviewOfficeAnchor} from '../../src/preview-office';
import {officeWordParagraph} from '../../src/preview-office-word.mjs';

const root=document.querySelector<HTMLDivElement>('#reader')!;
const toolbar=document.querySelector<HTMLDivElement>('#toolbar')!;
const base={format:'preview-office-v1',representation:'office'} as const;
const options={resourceLimits:officeResourceLimits,enableHyperlinks:false,enableMediaPlayback:false};
type Target={anchor:PreviewOfficeAnchor;text:string};
type Position=()=>DOMRect|undefined;
type Candidate={target:Target;position:Position;valid?:()=>boolean};
type Located={anchor:OfficeReviewAnchor;position:Position};
type Reader={focus:(target:Target|null,current:()=>boolean)=>Promise<Located|false>;destroy:()=>void};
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

function visibleRect(anchor:DOMRect|undefined){
  if(!anchor)return;
  const viewport=root.getBoundingClientRect();
  const left=Math.max(viewport.left,anchor.left),right=Math.min(viewport.left+root.clientWidth,anchor.right);
  const top=Math.max(viewport.top,anchor.top),bottom=Math.min(viewport.top+root.clientHeight,anchor.bottom);
  if(left<right&&top<bottom)return new DOMRect(left,top,right-left,bottom-top);
}

function desktopAnnotations(){
  const element=document.createElement('button');
  element.textContent='批注';element.type='button';element.className='office-selection-button';element.hidden=true;
  root.after(element);
  root.tabIndex=-1;
  let selected:Candidate|undefined;
  let editor:{id:string;position?:Position;candidate?:Candidate;last?:string}|undefined;
  let frame=0;
  function update(){
    frame=0;
    const anchor=!editor&&selected&&visibleRect(selected.position());
    element.hidden=!anchor;
    if(anchor){
      const box=root.getBoundingClientRect(),gap=4;
      const width=element.offsetWidth,height=element.offsetHeight;
      const above=anchor.top-gap-height,below=anchor.bottom+gap;
      const right=box.left+root.clientWidth,bottom=box.top+root.clientHeight;
      let left=Math.max(box.left+gap,Math.min(anchor.left,right-width-gap));
      let top=above>=box.top+gap?above:below+height<=bottom-gap?below:undefined;
      if(top===undefined&&height+gap*2<=root.clientHeight){
        const after=anchor.right+gap,before=anchor.left-gap-width;
        const side=after+width<=right-gap?after:before>=box.left+gap?before:undefined;
        if(side!==undefined){
          left=side;
          top=Math.max(box.top+gap,Math.min(anchor.top,bottom-height-gap));
        }
      }
      element.hidden=top===undefined||width+gap*2>root.clientWidth;
      if(top!==undefined&&!element.hidden){
        element.style.left=left+'px';
        element.style.top=top+'px';
      }
    }
    if(editor){
      const rect=visibleRect(editor.position?.());
      const geometry=rect?{x:rect.x,y:rect.y,width:rect.width,height:rect.height}:null;
      const next=JSON.stringify(geometry);
      if(editor.last!==next){
        editor.last=next;
        send('geometry',{request:editor.id,geometry});
      }
    }
  }
  function position(){if(!frame)frame=requestAnimationFrame(update);}
  function select(candidate?:Candidate){
    selected=candidate;
    if(!selected)element.hidden=true;
    position();
  }
  element.onpointerdown=event=>{if(event.pointerType==='mouse')event.preventDefault();};
  element.onclick=()=>{
    if(editor||!selected||element.hidden||selected.valid?.()===false)return;
    const rect=visibleRect(selected.position());
    if(!rect)return;
    const request=crypto.randomUUID();
    const geometry={x:rect.x,y:rect.y,width:rect.width,height:rect.height};
    editor={id:request,position:selected.position,candidate:selected,last:JSON.stringify(geometry)};
    element.hidden=true;
    send('annotate',{target:selected.target,request,geometry});
  };
  const resize=new ResizeObserver(position);
  resize.observe(root);
  root.addEventListener('scroll',position,true);
  window.addEventListener('resize',position);
  return {element,position,select,
    track(id:string,positionOf?:Position){
      if(editor?.id!==id)return;
      editor.position=positionOf;
      position();
    },
    start(id:string){editor={id};select();},
    close(id:string,restore:boolean){
      if(editor?.id!==id)return false;
      const candidate=editor.candidate;
      editor=undefined;
      cancelAnimationFrame(frame);update();
      if(restore){
        const target=candidate&&candidate===selected&&!element.hidden&&candidate.valid?.()!==false?element:root;
        target.focus({preventScroll:true});
      }
      return true;
    },
    destroy(){
      cancelAnimationFrame(frame);resize.disconnect();
      root.removeEventListener('scroll',position,true);window.removeEventListener('resize',position);
    },
  };
}
let desktop:ReturnType<typeof desktopAnnotations>|undefined;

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
  const snapshot=(range:Range)=>({
    start:range.startContainer,startOffset:range.startOffset,end:range.endContainer,endOffset:range.endOffset,
  });
  let validated:ReturnType<typeof snapshot>|undefined;
  function retained(selection:Selection|null){
    // Focusing the action or recycling its virtual page can collapse the native selection.
    return !!validated&&!!selection?.isCollapsed&&(document.activeElement===desktop?.element||
      !validated.start.isConnected||!validated.end.isConnected);
  }
  function matches(saved:ReturnType<typeof snapshot>,selection:Selection|null){
    if(!selection?.rangeCount||selection.isCollapsed)return false;
    const live=selection.getRangeAt(0);
    return live.startContainer===saved.start&&live.startOffset===saved.startOffset&&
      live.endContainer===saved.end&&live.endOffset===saved.endOffset;
  }
  function invalidate(){
    reading++;validated=undefined;desktop?.select();send('selection');
  }
  function selectionChanged(){
    const live=document.getSelection();
    if(validated&&!matches(validated,live)&&!retained(live))invalidate();
  }
  function pointerdown(event:PointerEvent){if(event.button===0&&event.target!==root)invalidate();}
  if(desktop){
    document.addEventListener('selectionchange',selectionChanged);
    root.addEventListener('pointerdown',pointerdown,true);
  }
  const mutation=desktop&&new MutationObserver(desktop.position);
  mutation?.observe(root,{childList:true,subtree:true});
  const clear=()=>CSS.highlights?.delete('homer-office');
  viewer=DocxScrollViewer.fromDocument(root,doc,{
    enableHyperlinks:false,enableTextSelection:true,refitOnResize:true,
    onSelectionContextChange:context=>{
      const selection=document.getSelection();
      if(desktop&&retained(selection))return;
      invalidate();
      const stamp=reading;
      if(!enabled||context?.kind!=='text'||context.truncated||context.pageIndexes.length!==1||
         context.runs.some(run=>run.source?.story!=='body'))return;
      const page=context.pageIndexes[0]!;
      if(!selection?.rangeCount)return;
      const range=selection.getRangeAt(0).cloneRange(),saved=snapshot(range);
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
        if(stamp!==reading||!selected.anchor.parts.length||
          ![selected.text,painted.join('')].some(value=>normalize(value)===normalize(context.text)))return;
        if(desktop){
          if(!matches(saved,document.getSelection()))return;
          validated=saved;
          desktop.select({target:selected,position:wordPosition(selected,selected.anchor.page,[range]),valid:()=>{
            const live=document.getSelection();
            return matches(saved,live)||retained(live);
          }});
        }else send('selection',{target:selected});
      })().catch(()=>{if(stamp===reading)invalidate();});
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
  type WordTarget=Target&{anchor:Extract<PreviewOfficeAnchor,{office:'docx'}>};
  async function wordRanges(target:WordTarget,page:number,paragraphs:Map<string,HTMLElement[]>){
    const ranges:Range[]=[],text:string[]=[];
    for(const {path,start,end} of target.anchor.parts){
      const spans=paragraphs.get(page+':'+JSON.stringify(path));
      if(!spans)return;
      const mapped=await wordPositions(page,path,spans);
      const hits=mapped.positions.filter(({offset,value})=>start<offset+value.length&&end>offset);
      const first=hits[0],last=hits.at(-1);
      if(!first||!last||first.offset>start||last.offset+last.value.length<end||
         hits.some(({span})=>span.hasAttribute('data-clipped-away')||!span.isConnected))return;
      text.push(mapped.paragraph.slice(start,end));
      for(const {node,offset,value} of hits){
        const range=document.createRange();
        range.setStart(node,Math.max(0,start-offset));range.setEnd(node,Math.min(value.length,end-offset));ranges.push(range);
      }
    }
    if(normalize(text.join('\n'))===normalize(target.text))return ranges;
  }
  function wordPosition(target:WordTarget,page:number,initial:Range[]):Position{
    const capture=(ranges:Range[])=>ranges.map(range=>({range,...snapshot(range)}));
    let ranges=capture(initial),seen:HTMLElement|undefined;
    return ()=>{
      if(ranges.every(({range,start,end})=>!range.collapsed&&start.isConnected&&end.isConnected)){
        for(const {range} of ranges)for(const rect of range.getClientRects()){
          const visible=visibleRect(rect);
          if(visible)return visible;
        }
      }else{
        const first=root.querySelector<HTMLElement>('[data-page-index="'+page+'"] '+bodyRuns);
        if(first&&first!==seen){
          seen=first;
          void wordRanges(target,page,wordParagraphs()).then(mapped=>{
            if(mapped&&first.isConnected){ranges=capture(mapped);desktop?.position();}
          }).catch(()=>{});
        }
      }
    };
  }
  async function focus(target:Target|null,current:()=>boolean){
    if(desktop)invalidate();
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
          const wordTarget={...target,anchor};
          const ranges=await wordRanges(wordTarget,page,paragraphs).catch(()=>undefined);
          const first=ranges?.[0];
          if(current()&&ranges&&first){
            if(typeof Highlight==='function')CSS.highlights.set('homer-office',new Highlight(...ranges));
            first.startContainer.parentElement?.scrollIntoView({block:'nearest'});
            return {anchor:first,position:wordPosition(wordTarget,page,ranges)};
          }
          break;
        }
        await new Promise(resolve=>setTimeout(resolve,30));
      }
    }
    return false;
  }
  return {focus,destroy:()=>{
    reading++;mutation?.disconnect();document.removeEventListener('selectionchange',selectionChanged);
    root.removeEventListener('pointerdown',pointerdown,true);
    clear();viewer.destroy();doc.destroy();
  }};
}

async function sheet(bytes:ArrayBuffer):Promise<Reader>{
  const workbook=await XlsxWorkbook.load(bytes,options);
  // 0.91.1's viewer exposes sheet names and visibility but omits the OOXML
  // sheetId. Read it from the same pinned metadata used by sheet navigation.
  const sheets=(workbook as unknown as {parsedWorkbook?:{workbook:{sheets:{sheetId:number}[]}}}).parsedWorkbook?.workbook.sheets;
  type Range=NonNullable<ReturnType<typeof officeRange>>;
  let request=0,historySelection=false;
  function clearSelection(){
    request++;
    desktop?.select();
    send('selection');
  }
  function cellPosition(sheet:number,range:Range):Position{
    return ()=>{
      if(viewer.sheetIndex!==sheet)return;
      const canvas=viewer.canvasElement.getBoundingClientRect();
      for(let row=range.top;row<=range.bottom;row++){
        for(let col=range.left;col<=range.right;col++){
          const cell=viewer.getCellViewportRect({row,col});
          if(!cell)continue;
          const left=Math.max(0,cell.x),top=Math.max(0,cell.y);
          const right=Math.min(canvas.width,cell.x+cell.width),bottom=Math.min(canvas.height,cell.y+cell.height);
          if(left>=right||top>=bottom)continue;
          // Headers and frozen panes can cover part of the cell rectangle.
          const hit=(x:number,y:number)=>{
            const address=viewer.getCellAt(canvas.left+x,canvas.top+y);
            return address?.row===row&&address.col===col;
          };
          const xs=[left+Math.min(.5,(right-left)/2),right-Math.min(.5,(right-left)/2)];
          const ys=[top+Math.min(.5,(bottom-top)/2),bottom-Math.min(.5,(bottom-top)/2)];
          const point=ys.flatMap(y=>xs.map(x=>({x,y}))).find(({x,y})=>hit(x,y));
          if(!point)continue;
          function edge(inside:number,outside:number,contains:(value:number)=>boolean){
            if(contains(outside))return outside;
            while(Math.abs(inside-outside)>1){
              const mid=(inside+outside)/2;
              if(contains(mid))inside=mid;else outside=mid;
            }
            return inside;
          }
          const x1=edge(point.x,xs[0]!,x=>hit(x,point.y)),x2=edge(point.x,xs[1]!,x=>hit(x,point.y));
          const y1=edge(point.y,ys[0]!,y=>hit(point.x,y)),y2=edge(point.y,ys[1]!,y=>hit(point.x,y));
          return new DOMRect(canvas.left+x1,canvas.top+y1,Math.max(1,x2-x1),Math.max(1,y2-y1));
        }
      }
    };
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
        if(desktop)desktop.select({target,position:cellPosition(context.sheetIndex,parsed)});
        else send('selection',{target});
      }).catch(()=>{if(revision===request)clearSelection();});
  }
  const viewer=XlsxViewer.fromWorkbook(root,workbook,{hiddenSheetMode:'skip',enableHyperlinks:false,enableElementSelection:false,showZoomSlider:false,
    onSheetChange:desktop?()=>{clearSelection();desktop?.position();}:undefined,onSelectionStateChange:desktop?clearSelection:undefined,
    onViewportChange:desktop?.position,onScaleChange:desktop?.position,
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
  if(desktop){
    root.addEventListener('pointerdown',resumeSelection,true);
    root.addEventListener('keydown',resumeKeyboardSelection,true);
  }
  return {destroy:()=>{
    request++;historySelection=true;
    root.removeEventListener('pointerdown',resumeSelection,true);root.removeEventListener('keydown',resumeKeyboardSelection,true);
    viewer.destroy();workbook.destroy();
  },async focus(target,current){
    if(desktop){historySelection=!!target;clearSelection();}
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
    if(desktop)historySelection=true;
    viewer.setSelection(anchor.range);
    const position=cellPosition(anchor.sheet,bounds);
    return {anchor:{getBoundingClientRect:()=>position()??new DOMRect()},position};
  }};
}

async function slides(bytes:ArrayBuffer):Promise<Reader>{
  const presentation=await PptxPresentation.load(bytes,options);
  const frame=document.createElement('div');frame.id='slide';root.append(frame);
  // The viewer fits to its wrapper's parent, whose width must follow the reader.
  if(!native)frame.style.width='calc(100% - 16px)';
  const canvas=document.createElement('canvas'),outline=document.createElement('div');outline.id='outline';outline.hidden=true;
  frame.append(canvas,outline);
  type SlideObject=NonNullable<Extract<PreviewOfficeAnchor,{office:'pptx'}>['object']>;
  function clearPick(){desktop?.select();send('selection');}
  async function objectBounds(slide:number,object:SlideObject){
    const candidates=await presentation.collectSlideElements(slide);
    const matches=candidates.filter(item=>item.elementType===object.type&&item.origin===object.origin&&
      (object.id?item.shapeId===object.id:object.renderer===officeRendererVersion&&!item.shapeId&&item.elementIndex===object.index));
    return matches.length===1?matches[0]?.bounds:undefined;
  }
  function slidePosition(slide:number,bounds?:PptxElementContext['bounds']):Position{
    return ()=>{
      if(visibleSlide!==slide)return;
      const rect=canvas.getBoundingClientRect();
      if(!bounds)return rect;
      const sx=rect.width/presentation.slideWidth,sy=rect.height/presentation.slideHeight;
      const angle=bounds.rotation*Math.PI/180,c=Math.abs(Math.cos(angle)),s=Math.abs(Math.sin(angle));
      const width=(c*bounds.width+s*bounds.height)*sx,height=(s*bounds.width+c*bounds.height)*sy;
      return new DOMRect(rect.left+(bounds.x+bounds.width/2)*sx-width/2,
        rect.top+(bounds.y+bounds.height/2)*sy-height/2,width,height);
    };
  }
  let viewer:ReturnType<typeof PptxViewer.fromPresentation>;
  const page=document.createElement('span');
  let navigation=0;
  const previous=button('上一张',()=>{navigation++;void viewer.prevSlide();});
  const next=button('下一张',()=>{navigation++;void viewer.nextSlide();});
  toolbar.insertBefore(page,next);
  let visibleSlide:number|undefined;
  function update(index:number,total:number){
    if(index!==visibleSlide){outline.hidden=true;clearPick();}
    visibleSlide=index;
    page.textContent=(index+1)+' / '+total;
    previous.disabled=index===0;next.disabled=index+1===total;
    desktop?.position();
  }
  viewer=PptxViewer.fromPresentation(canvas,presentation,{width:root.clientWidth-16,hiddenSlideMode:'show',
    enableHyperlinks:false,enableMediaPlayback:false,enableElementSelection:true,enableTextSelection:false,
    onSlideChange:update,onSelectionContextChange:context=>{
      clearPick();
      if(!enabled||context?.kind!=='element'||context.origin!=='slide')return;
      const object={...(context.shapeId?{id:context.shapeId}:{}),index:context.elementIndex,
        origin:context.origin,type:context.elementType,renderer:officeRendererVersion};
      const target:Target={anchor:{...base,office:'pptx',slide:context.slideIndex,object},text:officeSlideExcerpt(context.slideIndex,object)};
      if(desktop)desktop.select({target,position:slidePosition(context.slideIndex,context.bounds)});
      else send('selection',{target});
    },
  });
  await viewer.goToSlide(0);
  let width=root.offsetWidth,fit=Promise.resolve();
  const resize=new ResizeObserver(()=>{
    // Height-only changes must not restart the rendering of a history jump.
    if(width===root.offsetWidth)return;
    width=root.offsetWidth;
    fit=viewer.fitWidth().catch(()=>{});
  });
  resize.observe(root);
  const track=desktop&&new ResizeObserver(desktop.position);
  track?.observe(canvas);
  return {destroy:()=>{clearPick();resize.disconnect();track?.disconnect();viewer.destroy();presentation.destroy();},async focus(target,current){
    clearPick();
    outline.hidden=true;
    if(target?.anchor.office!=='pptx')return false;
    const {slide,object}=target.anchor;
    if(slide>=presentation.slideCount)return false;
    const stamp=navigation;
    const stillOnSlide=()=>current()&&stamp===navigation&&visibleSlide===slide&&viewer.slideIndex===slide;
    await viewer.goToSlide(slide);
    if(visibleSlide!==slide)await fit;
    if(!stillOnSlide())return false;
    if(!object){
      const position=slidePosition(slide);
      return {anchor:{getBoundingClientRect:()=>position()??new DOMRect()},position};
    }
    const bounds=await objectBounds(slide,object);
    if(!stillOnSlide()||!bounds)return false;
    const {x,y,width,height,rotation}=bounds;
    Object.assign(outline.style,{left:x/presentation.slideWidth*100+'%',top:y/presentation.slideHeight*100+'%',
      width:width/presentation.slideWidth*100+'%',height:height/presentation.slideHeight*100+'%',transform:'rotate('+rotation+'deg)'});
    outline.hidden=false;
    return {anchor:outline,position:slidePosition(slide,bounds)};
  }};
}

async function load(format:OfficeFormat,bytes:ArrayBuffer,annotations:boolean){
  if(opened)return;
  opened=true;enabled=annotations;
  if(enabled&&!native)desktop=desktopAnnotations();
  if(enabled&&native){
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
async function focus(target:Target|null,request:string,review?:OfficeReview,edit=false){
  const revision=++focusVersion,current=()=>revision===focusVersion;
  if(edit)desktop?.start(request);
  reviewRoot?.render(null);
  try{
    const located=await reader?.focus(target,current);
    if(!current())return;
    if(located&&target&&review?.comment.trim()){
      reviewRoot??=createRoot(document.querySelector('#office-annotation')!);
      reviewRoot.render(createElement(OfficeAnnotationReview,{key:revision,review,excerpt:target.text,anchor:located.anchor,viewport:root}));
    }
    if(edit)desktop?.track(request,located?located.position:undefined);
    send('focused',{request,located:!!located});
  }catch{if(current())send('focused',{request,located:false});}
}
window.addEventListener('message',event=>{
  if(event.source!==parent||event.data?.homerOffice===undefined||native)return;
  if(parentOrigin&&event.origin!==parentOrigin)return;
  const {homerOffice,bytes,format,annotations,target,request,review,edit,restore}=event.data;
  if(homerOffice==='load'&&bytes instanceof ArrayBuffer){
    parentOrigin=event.origin;
    void load(format,bytes,annotations===true);
  }else if(opened&&typeof request==='string'){
    if(homerOffice==='focus')void focus(target,request,review,edit===true);
    if(homerOffice==='close-editor'&&desktop?.close(request,restore===true))focusVersion++;
  }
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
window.addEventListener('pagehide',()=>{focusVersion++;reviewRoot?.unmount();reader?.destroy();desktop?.destroy();},{once:true});
send('ready');
