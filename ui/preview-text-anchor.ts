import type {PreviewTextAnchor,PreviewTextAnnotation} from '../src/preview-reference';
import {previewDiffExcerpt, type parsePreviewDiff} from '../src/preview-diff';
type DiffFiles=ReturnType<typeof parsePreviewDiff>;

type Segment={start:number;end:number;node:Node;atomic:boolean};
export function previewTextFlow(root:Element){
 let text='';const segments:Segment[]=[];
 const append=(value:string,node:Node,atomic=false)=>{const start=text.length;text+=value;segments.push({start,end:text.length,node,atomic});};
 const separator=(value:string)=>{if(text&&!text.endsWith(value))text+=value;};
 const visit=(node:Node)=>{
  if(node.nodeType===Node.TEXT_NODE){const value=node.textContent??'',parent=node.parentElement;if(/^[\t \r\n]*[\r\n][\t \r\n]*$/.test(value)&&parent?.matches('div,ul,ol,table,thead,tbody,tr,blockquote')&&!parent.closest('pre'))return;append(value,node);return;}
  if(!(node instanceof Element))return;
  if(node.matches('button,[data-preview-ignore],.code-header,[data-slot=code-header],.sr-only,script,style,svg'))return;
  if(node.hasAttribute('data-preview-math')){append(node.getAttribute('data-preview-math')!,node,true);return;}
  if(node.tagName==='BR'){text+='\n';return;}
  const block=/^(P|DIV|PRE|BLOCKQUOTE|LI|TR|H[1-6])$/.test(node.tagName);
  if(block&&node!==root)separator('\n');
  node.childNodes.forEach(visit);
  if(block&&node!==root)separator('\n');
  if(/^(TD|TH)$/.test(node.tagName))separator('\t');
 };
 visit(root);return {text,segments};
}
export function captureTextAnchor(root:Element,selection:Range,representation:PreviewTextAnchor['representation']):PreviewTextAnchor|undefined{
 const flow=textFlow(root,representation);let start=Infinity,end=-1;
 for(const s of flow.segments){
  if(!selection.intersectsNode(s.node))continue;
  if(s.atomic){start=Math.min(start,s.start);end=Math.max(end,s.end);continue;}
  const length=s.end-s.start;
  if(selection.comparePoint(s.node,0)>0||selection.comparePoint(s.node,length)<0)continue;
  const a=s.node===selection.startContainer?selection.startOffset:0,b=s.node===selection.endContainer?selection.endOffset:length;
  if(a>=b)continue;start=Math.min(start,s.start+a);end=Math.max(end,s.start+b);
 }
 if(!Number.isFinite(start)||end<=start)return;
 if(representation==='plain'||representation==='markdown'){
  while(start<end&&/\s/u.test(flow.text[start]!))start++;
  while(end>start&&/\s/u.test(flow.text[end-1]!))end--;
 }
 if(end<=start||!flow.text.slice(start,end).trim())return;
 return {format:'preview-text-v1',representation,start,end,exact:flow.text.slice(start,end),prefix:flow.text.slice(Math.max(0,start-32),start),suffix:flow.text.slice(end,end+32)};
}
function textFlow(root:Element,representation:PreviewTextAnchor['representation']){
 if(representation!=='source'&&representation!=='patch')return previewTextFlow(root);
 const walker=document.createTreeWalker(root,NodeFilter.SHOW_TEXT),segments:Segment[]=[];
 let offset=0;
 for(let node=walker.nextNode();node;node=walker.nextNode()){
  const end=offset+(node.textContent?.length??0);
  segments.push({start:offset,end,node,atomic:false});offset=end;
 }
 return {text:root.textContent??'',segments};
}

export function restoreTextRange(root:Element,anchor:PreviewTextAnchor|undefined,representation:PreviewTextAnchor['representation'],findUnique=false,preparedFlow?:ReturnType<typeof previewTextFlow>):Range|undefined{
 if(!anchor||anchor.format!=='preview-text-v1'||anchor.representation!==representation&&!(anchor.representation==='plain'&&representation==='source'))return;
 const flow=preparedFlow??textFlow(root,anchor.representation);
 let {start,end}=anchor;
 if(findUnique){
  const context=anchor.prefix+anchor.exact+anchor.suffix,offset=flow.text.indexOf(context);
  if(offset<0||flow.text.indexOf(context,offset+1)>=0)return;
  start=offset+anchor.prefix.length;end=start+anchor.exact.length;
 }
 if(flow.text.slice(start,end)!==anchor.exact||flow.text.slice(Math.max(0,start-anchor.prefix.length),start)!==anchor.prefix||flow.text.slice(end,end+anchor.suffix.length)!==anchor.suffix)return;
 const first=flow.segments.find(s=>s.start<=start&&s.end>start),last=flow.segments.find(s=>s.start<end&&s.end>=end);
 if(!first||!last)return;
 const range=document.createRange();
 if(first.atomic)range.setStartBefore(first.node);else range.setStart(first.node,start-first.start);
 if(last.atomic)range.setEndAfter(last.node);else range.setEnd(last.node,end-last.start);
 return range;
}

export function previewTextRoot(node:Node|null):HTMLElement|null{
 return (node instanceof Element?node:node?.parentElement)?.closest<HTMLElement>('[data-preview-text]')??null;
}

function diffEndpoint(node:Node,offset:number){
 const line=(node instanceof Element?node:node.parentElement)?.closest<HTMLElement>('[data-preview-diff-row]');
 const file=line?.closest<HTMLElement>('[data-preview-diff-file]');
 if(!line||!file)return;
 const [hunk,row]=line.dataset.previewDiffRow!.split(':').map(Number) as [number,number];
 const prefix=document.createRange();
 prefix.selectNodeContents(line);prefix.setEnd(node,offset);
 return {file:Number(file.dataset.previewDiffFile),hunk,row,offset:prefix.toString().length};
}

export function capturePreviewNote(root:HTMLElement,range:Range,files:DiffFiles):Pick<PreviewTextAnnotation,'text'|'anchor'>|undefined{
 const view=root.dataset.previewText;
 if(view!=='diff'){
  const representation=view==='markdown'||view==='patch'?view:'source';
  const anchor=captureTextAnchor(root,range,representation);
  return anchor?{text:anchor.exact,anchor}:undefined;
 }
 if(!files)return;
 const first=diffEndpoint(range.startContainer,range.startOffset),last=diffEndpoint(range.endContainer,range.endOffset);
 if(!first||!last||first.file!==last.file||first.hunk!==last.hunk)return;
 const exclusive=last.row>first.row&&last.offset===0;
 const lastLine=last.row-Number(exclusive);
 const previous=exclusive?root.querySelector(`[data-preview-diff-file="${last.file}"] [data-preview-diff-row="${last.hunk}:${lastLine}"]`):undefined;
 if(exclusive&&!previous)return;
 const position={file:first.file,hunk:first.hunk,firstLine:first.row,lastLine,start:first.offset,end:exclusive?previous!.textContent!.length:last.offset};
 const data=previewDiffExcerpt(files,position);
 if(!data)return;
 const {excerpt,...location}=data;
 return {text:excerpt,anchor:{format:'preview-diff-v1',representation:'diff',...position,...location}};
}

export function restorePreviewNote(container:Element,note:PreviewTextAnnotation,findUnique:boolean,preparedFlows:Map<Element,ReturnType<typeof previewTextFlow>>){
 const {anchor}=note;
 if(!anchor)return;
 if(anchor.representation==='office')return;
 if(anchor.representation==='diff'){
  const line=(index:number)=>container.querySelector(`[data-preview-diff-file="${anchor.file}"] [data-preview-diff-row="${anchor.hunk}:${index}"]`);
  const first=line(anchor.firstLine),last=line(anchor.lastLine);
  if(!first||!last||anchor.start>first.textContent!.length||anchor.end>last.textContent!.length)return;
  const range=document.createRange();
  range.setStart(first.firstChild??first,anchor.start);range.setEnd(last.firstChild??last,anchor.end);
  return range;
 }
 const view=anchor.representation==='plain'?'source':anchor.representation;
 const root=container.querySelector(`[data-preview-text="${view}"]`);
 if(!root||root.closest('details:not([open])'))return;
 let flow=preparedFlows.get(root);
 if(!flow){flow=textFlow(root,anchor.representation);preparedFlows.set(root,flow);}
 return restoreTextRange(root,anchor,view,findUnique&&(anchor.representation==='markdown'||anchor.representation==='plain'),flow);
}
