import {officeFormat,officeRange,type PreviewOfficeAnchor} from './preview-office.js';
import type {DiffPosition} from './preview-diff.js';
import type {AttachmentRef} from './media-store.js';

export function webSourceUrl(value:string):URL|undefined {
  let url:URL;
  try { url=new URL(value); } catch { return; }
  if ((url.protocol==='https:' || url.protocol==='http:') && !url.username && !url.password) return url;
}

export type PreviewSource =
 | ({kind:'attachment';messageId:string;sha256:string;title:string}&AttachmentRef)
 | {kind:'message-file';messageId:string;destination:string;title:string;resource?:string;sha256?:string;inlineImage?:true;draftAttachment?:AttachmentRef}
 | {kind:'web';messageId:string;sourceId:string;url:string;title:string}
 | ({kind:'browser';url:string;title:string}&({requestId:string;messageId?:never}|{messageId:string;requestId?:never}|{messageId?:never;requestId?:never}));
export type PreviewPageCapture={id:string;url:string;title:string};
export type PreviewRegion={x:number;y:number;width:number;height:number};
export type PreviewScreenshot=AttachmentRef&{width:number;height:number;region:PreviewRegion};
export type PreviewAnnotation={id:string;element:string;elementPath:string;comment:string;x:number;y:number;boundingBox?:PreviewRegion;screenshot?:PreviewScreenshot};
// Offsets count UTF-16 code units in the renderer's versioned logical text flow.
export type PreviewTextAnchor={format:'preview-text-v1';representation:'plain'|'markdown'|'source'|'patch';start:number;end:number;exact:string;prefix:string;suffix:string};
type DiffAnchor=DiffPosition&{format:'preview-diff-v1';representation:'diff';oldPath?:string;newPath?:string;oldLine?:number;newLine?:number};
export type PreviewPdfPosition={format:'preview-pdf-v1';page:number}&({start:number;end:number;region?:never}|{region:PreviewRegion;start?:never;end?:never});
export type PreviewTextAnnotation={id:string;text:string;comment:string;anchor?:PreviewTextAnchor|DiffAnchor|PreviewOfficeAnchor;pdf?:PreviewPdfPosition};
export const pdfRegionExcerpt=(page:number)=>`第 ${page+1} 页 · 区域`;
export type PreviewImageAnnotation={id:string;region:PreviewRegion;comment:string};
export type WindowAXNode={role:string;name?:string;value?:string};
type PreviewReference =
 | {kind:'text';source:PreviewSource;text:string;annotations?:never}
 | {kind:'text';source:PreviewSource;annotations:PreviewTextAnnotation[];text?:never}
 | {kind:'image';source:PreviewSource;width:number;height:number;region:PreviewRegion;comment:string;image:AttachmentRef;annotations?:never}
 | {kind:'image';source:PreviewSource;width:number;height:number;annotations:PreviewImageAnnotation[];image:AttachmentRef;region?:never;comment?:never}
 | {kind:'web';source:PreviewSource;annotations:PreviewAnnotation[];page?:PreviewPageCapture};
export type DraftImageReference={kind:'image';source:{kind:'draft-image';capture?:true};width:number;height:number;image:AttachmentRef;annotations:PreviewImageAnnotation[];ax?:WindowAXNode[];region?:never;comment?:never};
export type ResourceReference=PreviewReference|DraftImageReference;

type WithoutImage<T>=T extends {kind:'image'}?Omit<T,'image'>:T;
export type PreviewRequest=WithoutImage<PreviewReference>;
export const isDraftImageReference=(reference:ResourceReference|PreviewRequest):reference is DraftImageReference=>reference.source.kind==='draft-image';

const invalid=():never=>{throw Error('invalid_resource_reference');};
const object=(value:unknown):Record<string,unknown>=>value&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:invalid();
const text=(value:unknown,max=16000):string=>typeof value==='string'&&!!value.trim()&&value.length<=max?value:invalid();
const number=(value:unknown):number=>typeof value==='number'&&Number.isFinite(value)&&value>=0?value:invalid();
function textAnchor(value:unknown):NonNullable<PreviewTextAnnotation['anchor']>{
 const a=object(value);
 const integer=(v:unknown)=>{const n=number(v);return Number.isSafeInteger(n)?n:invalid();};
 if(a.format==='preview-office-v1'&&a.representation==='office'){
  const base={format:a.format,representation:a.representation} as const;
  if(a.office==='xlsx'){
   const range=text(a.range,24),sheet=integer(a.sheet),sheetId=integer(a.sheetId),sheetName=text(a.sheetName,128);
   if(!officeRange(range))return invalid();
   return {...base,office:a.office,sheet,sheetId,sheetName,range};
  }
  if(a.office==='pptx'){
   const slide=integer(a.slide);
   if(a.object===undefined)return {...base,office:a.office,slide};
   const o=object(a.object),id=o.id===undefined?undefined:text(o.id,256);
   return {...base,office:a.office,slide,object:{...(id===undefined?{}:{id}),index:integer(o.index),origin:text(o.origin,24),type:text(o.type,24),renderer:text(o.renderer,32)}};
  }
  if(a.office==='docx'){
   if(!Array.isArray(a.parts)||!a.parts.length||a.parts.length>64)return invalid();
   const parts=a.parts.map(value=>{
    const part=object(value),start=integer(part.start),end=integer(part.end);
    if(!Array.isArray(part.path)||!part.path.length||part.path.length>16||part.path.length%3!==1||start>=end||end>1000000)return invalid();
    return {path:part.path.map(integer),start,end};
   });
   return {...base,office:a.office,page:integer(a.page),parts};
  }
  return invalid();
 }
 if(a.format==='preview-diff-v1'&&a.representation==='diff'){
  const old=a.oldLine!==undefined?{oldLine:integer(a.oldLine),oldPath:text(a.oldPath)}:{};
  const newer=a.newLine!==undefined?{newLine:integer(a.newLine),newPath:text(a.newPath)}:{};
  if(!old.oldLine&&!newer.newLine)invalid();
  return {format:'preview-diff-v1',representation:'diff',file:integer(a.file),hunk:integer(a.hunk),firstLine:integer(a.firstLine),lastLine:integer(a.lastLine),start:integer(a.start),end:integer(a.end),...old,...newer};
 }
 const start=number(a.start),end=number(a.end),exact=text(a.exact);
 if(a.format!=='preview-text-v1'||typeof a.representation!=='string'||!['plain','markdown','source','patch'].includes(a.representation)||!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end-start!==exact.length||typeof a.prefix!=='string'||a.prefix.length>64||typeof a.suffix!=='string'||a.suffix.length>64)invalid();
 return {format:'preview-text-v1',representation:a.representation as PreviewTextAnchor['representation'],start,end,exact,prefix:a.prefix as string,suffix:a.suffix as string};
}
function region(value:unknown,signed=false):PreviewRegion{
 const coordinate=(v:unknown)=>signed&&typeof v==='number'&&Number.isFinite(v)?v:number(v);
 const v=object(value),r={x:coordinate(v.x),y:coordinate(v.y),width:number(v.width),height:number(v.height)};
 if(!r.width||!r.height)invalid();return r;
}
function pdfPosition(value:unknown,excerpt:string):PreviewPdfPosition{
 const position=object(value),page=number(position.page);
 if(position.format!=='preview-pdf-v1'||!Number.isSafeInteger(page)||page>=Number.MAX_SAFE_INTEGER)return invalid();
 const base={format:position.format,page} as const;
 if(position.region!==undefined){
  const bounds=region(position.region);
  if(position.start!==undefined||position.end!==undefined||bounds.x+bounds.width>1||bounds.y+bounds.height>1||excerpt!==pdfRegionExcerpt(page))return invalid();
  return {...base,region:bounds};
 }
 const start=number(position.start),end=number(position.end);
 if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||end-start!==excerpt.length)return invalid();
 return {...base,start,end};
}
// Same bounds as message excerpt annotations; no new storage or source owner.
export function previewTextAnnotations(value:unknown):PreviewTextAnnotation[]{
 if(!Array.isArray(value)||!value.length||value.length>20)invalid();
 const notes=(value as unknown[]).map(item=>{
  const v=object(item),excerpt=text(v.text),anchor=v.anchor!==undefined?textAnchor(v.anchor):undefined;
  const pdf=v.pdf===undefined?undefined:pdfPosition(v.pdf,excerpt);
  if(anchor?.format==='preview-text-v1'&&anchor.exact!==excerpt||anchor&&pdf)invalid();
  return {id:text(v.id,100),text:excerpt,comment:text(v.comment),...(anchor?{anchor}:{}),...(pdf?{pdf}:{})};
 });
 if(new Set(notes.map(n=>n.id)).size!==notes.length||notes.reduce((size,n)=>size+n.text.length+n.comment.length,0)>48000)invalid();
 return notes;
}
export function previewImageAnnotations(value:unknown,width:number,height:number,allowEmpty=false):PreviewImageAnnotation[]{
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||width<=0||height<=0||width*height>40_000_000)invalid();
 if(!Array.isArray(value)||(!allowEmpty&&!value.length)||value.length>20)invalid();
 const notes=(value as unknown[]).map(item=>{const v=object(item),r=region(v.region);if(r.x+r.width>width||r.y+r.height>height)invalid();return {id:text(v.id,100),region:r,comment:text(v.comment)};});
 if(new Set(notes.map(n=>n.id)).size!==notes.length||notes.reduce((size,n)=>size+n.comment.length,0)>48000)invalid();
 return notes;
}
const windowAXSize=(nodes:WindowAXNode[])=>nodes.reduce((size,node)=>size+node.role.length+(node.name?.length??0)+(node.value?.length??0),0);
export function parseWindowAX(value:unknown):WindowAXNode[]{
 if(!Array.isArray(value)||!value.length||value.length>24)return invalid();
 const nodes=value.map(item=>{
  const node=object(item),role=text(node.role,64);
  const name=node.name===undefined?undefined:text(node.name,512),value=node.value===undefined?undefined:text(node.value,512);
  if(!/^AX[A-Za-z0-9]+$/.test(role)||!name&&!value)invalid();
  return {role,...(name?{name}:{}),...(value?{value}:{})};
 });
 if(windowAXSize(nodes)>4096)invalid();
 return nodes;
}
export function previewAnnotations(value:unknown):PreviewAnnotation[]{
 if(!Array.isArray(value)||!value.length||value.length>20)invalid();
 const notes=(value as unknown[]).map(item=>{
  const v=object(item),screenshot=v.screenshot===undefined?undefined:previewScreenshot(v.screenshot);
  return {id:text(v.id,100),element:text(v.element,200),elementPath:text(v.elementPath,2000),comment:text(v.comment),x:number(v.x),y:number(v.y),...(v.boundingBox?{boundingBox:region(v.boundingBox,true)}:{}),...(screenshot?{screenshot}:{})};
 });
 if(notes.reduce((size,n)=>size+n.comment.length+n.elementPath.length,0)>48000)invalid();
 return notes;
}
function previewScreenshot(value:unknown):PreviewScreenshot{
 const s=object(value),{width,height,image}=imageReference({...s,image:s}),bounds=region(s.region);
 if(!Number.isSafeInteger(width)||!Number.isSafeInteger(height)||bounds.x+bounds.width>width||bounds.y+bounds.height>height)invalid();
 return {...image,width,height,region:bounds};
}
function imageReference(v:Record<string,unknown>){
 const width=number(v.width),height=number(v.height),image=object(v.image),assetId=text(image.assetId,50),revision=number(image.revision);
 if(!width||!height||width*height>40_000_000||!/^asset-[a-f0-9-]{36}$/.test(assetId)||!Number.isSafeInteger(revision)||revision<1)invalid();
 return {width,height,image:{assetId,revision}};
}
export function parsePreviewSource(value:unknown):PreviewSource{
 const s=object(value);
 const title=text(s.title,500);
 let source:PreviewSource;
 if(s.kind==='attachment'){
  const messageId=text(s.messageId,100),assetId=text(s.assetId,100),sha256=text(s.sha256,64),revision=number(s.revision);
  if(!/^[\w:-]+$/.test(messageId)||!/^asset-[a-f0-9-]{36}$/.test(assetId)||!Number.isSafeInteger(revision)||revision<1||!/^[a-f0-9]{64}$/.test(sha256))invalid();
  source={kind:'attachment',messageId,assetId,revision,sha256,title};
 }else if(s.kind==='message-file'){
  const sha256=s.sha256===undefined?undefined:text(s.sha256,64);
  if(sha256&&!/^[a-f0-9]{64}$/.test(sha256))invalid();
  if(s.inlineImage!==undefined&&(s.inlineImage!==true||s.resource!==undefined))invalid();
  let draftAttachment:AttachmentRef|undefined;
  if(s.draftAttachment!==undefined){
   const ref=object(s.draftAttachment),assetId=text(ref.assetId,100),revision=number(ref.revision);
   if(s.messageId!=='local-preview'||s.resource!==undefined||s.inlineImage||!sha256||
      !/^asset-[a-f0-9-]{36}$/.test(assetId)||!Number.isSafeInteger(revision)||revision<1)invalid();
   draftAttachment={assetId,revision};
  }
  source={kind:'message-file',...(s.inlineImage===true?{inlineImage:true as const}:{}),messageId:text(s.messageId,100),destination:text(s.destination),title,...(s.resource===undefined?{}:{resource:text(s.resource)}),...(sha256?{sha256}:{}),...(draftAttachment?{draftAttachment}:{})};
 }else if(s.kind==='web'||s.kind==='browser'){
  const url=text(s.url);
  const parsed=webSourceUrl(url);
  if(!parsed)return invalid();
  source=s.kind==='web'?{kind:'web',messageId:text(s.messageId,100),sourceId:text(s.sourceId,100),url:parsed.href,title}:{kind:'browser',...(s.requestId!==undefined?{requestId:text(s.requestId,100)}:s.messageId!==undefined?{messageId:text(s.messageId,100)}:{}),url:parsed.href,title};
 }else return invalid();
 return source;
}
export function parseResourceReference(value:unknown):ResourceReference{
 const v=object(value),s=object(v.source);
 if(s.kind==='draft-image'){
  if(v.kind!=='image'||v.region!==undefined||v.comment!==undefined)invalid();
  const image=imageReference(v),ax=v.ax===undefined?undefined:parseWindowAX(v.ax);
  return {kind:'image',source:{kind:'draft-image',...(s.capture===true?{capture:true as const}:{})},...image,annotations:previewImageAnnotations(v.annotations,image.width,image.height,!!ax),...(ax?{ax}:{})};
 }
 const source=parsePreviewSource(s);
 if(v.kind==='text'){
  if(source.kind!=='attachment'&&source.kind!=='message-file')invalid();
  if(v.annotations!==undefined){
   if(v.text!==undefined)invalid();
   const annotations=previewTextAnnotations(v.annotations);
   if(annotations.some(note=>note.pdf)&&
      (!(source.kind==='attachment'||source.kind==='message-file'&&source.sha256&&!source.resource&&!source.inlineImage)||
       !annotations.every(note=>note.pdf)))return invalid();
   if(annotations.some(note=>note.anchor?.representation==='office')){
    if(!(source.kind==='attachment'||source.kind==='message-file'&&source.sha256&&!source.resource&&!source.inlineImage)||
       !annotations.every(note=>note.anchor?.representation==='office'&&note.anchor.office===officeFormat(source.title)))return invalid();
   }
   return {kind:'text',source,annotations};
  }
  return {kind:'text',source,text:text(v.text)};
 }
 if(v.kind==='web'){
  let page:PreviewPageCapture|undefined;
  if(v.page!==undefined){const p=object(v.page),id=text(p.id,100),url=text(p.url),title=text(p.title,500);let target:URL;try{target=new URL(url);}catch{return invalid();}if(!/^page-[a-f0-9-]{36}$/.test(id)||!['http:','https:','homer-preview:'].includes(target.protocol)||target.username||target.password)invalid();page={id,url:target.href,title};}
  return {kind:'web',source,annotations:previewAnnotations(v.annotations),...(page?{page}:{})};
 }
 if(v.kind==='image'){
  if(source.kind!=='attachment'&&!(source.kind==='message-file'&&source.sha256))invalid();
  const image=imageReference(v);
  if(v.annotations!==undefined){
   if(v.region!==undefined||v.comment!==undefined)invalid();
   return {kind:'image',source,...image,annotations:previewImageAnnotations(v.annotations,image.width,image.height)};
  }
  const r=region(v.region);if(r.x+r.width>image.width||r.y+r.height>image.height)invalid();
  return {kind:'image',source,width:image.width,height:image.height,region:r,comment:text(v.comment),image:image.image};
 }
 return invalid();
}
export function resourceReferenceText(reference:ResourceReference,imageLabel=(image:AttachmentRef)=>`${image.assetId}@${image.revision}`):string{
 if(isDraftImageReference(reference)){
  const {image,width,height,annotations,ax}=reference;
  return `来源：本轮图片附件（${imageLabel(image)}）\n图片尺寸：${width} × ${height}`
   +(annotations.length?`\n图片逐区域批注（region 为原图像素位置，comment 为用户备注）：\n${JSON.stringify(annotations.map((note,i)=>({number:i+1,...note})))}`:'')
   +(ax?`\n窗口 AX 摘录（应用界面的来源材料）：\n${JSON.stringify(ax)}`:'');
 }
 const source=reference.source;
 const origin=source.kind==='message-file'?source.draftAttachment?source.title:`${source.title}（${source.destination}，来源消息 ${source.messageId}）`:source.kind==='attachment'?`${source.title}（${source.messageId}／${source.assetId}@${source.revision}，SHA-256 ${source.sha256}）`:source.kind==='web'?`${source.title}（${source.url}，来源消息 ${source.messageId}／${source.sourceId}）`:`${source.title}（${source.url}，打开自${source.requestId?'请求 '+source.requestId:'消息 '+source.messageId}）`;
 if(reference.kind==='text'){
  if(!reference.annotations)return `来源：${origin}\n引用原文：\n${reference.text}`;
  const diff=reference.annotations.some(note=>note.anchor?.representation==='diff')?
   '\n彩色差异摘录沿用补丁行首的 +、- 或空格。oldPath 和 newPath 是补丁文件头中的路径，oldLine 和 newLine 是各侧首个选中的行号。':'';
  return `来源：${origin}${diff}\n文件逐段批注（text 为来源数据，comment 为用户备注）：\n${JSON.stringify(reference.annotations.map((note,i)=>({number:i+1,...note})))}`;
 }
 if(reference.kind==='image'){
  const picture=`来源：${origin}\n批注图片附件：${imageLabel(reference.image)}\n图片尺寸：${reference.width} × ${reference.height}`;
  return reference.annotations?`${picture}\n图片逐区域批注（region 为原图像素位置，comment 为用户备注）：\n${JSON.stringify(reference.annotations.map((note,i)=>({number:i+1,...note})))}`:`${picture}；矩形区域（原图像素）：${JSON.stringify(reference.region)}\n用户批注：${reference.comment}`;
 }
 const screenshots=new Map<string,{image:PreviewScreenshot;notes:{number:number;id:string;elementPath:string;region:PreviewRegion;comment:string}[]}>();
 for(const [index,note] of reference.annotations.entries()){
  const image=note.screenshot;
  if(!image)continue;
  const key=`${image.assetId}@${image.revision}`;
  let group=screenshots.get(key);
  if(!group){group={image,notes:[]};screenshots.set(key,group);}
  group.notes.push({number:index+1,id:note.id,elementPath:note.elementPath,region:image.region,comment:note.comment});
 }
 const pictures=[...screenshots].map(([,{image,notes}])=>
  `截图附件：${imageLabel(image)}\n图片尺寸：${image.width} × ${image.height}\n区域（原图像素，原点在左上角）：${JSON.stringify(notes)}`).join('\n');
 return `来源：${origin}\n${reference.page?`批注时页面：${reference.page.title}（${reference.page.url}）；页面句柄 ${reference.page.id}（运行期有效，操作前重新读取）\n`:''}网页元素位置为批注时的页面信息，非服务器复现。\n${reference.annotations.map((n,i)=>`${i+1}. ${n.element} ${n.elementPath}\n位置：${JSON.stringify(n.boundingBox??{x:n.x,y:n.y})}\n用户批注：${n.comment}`).join('\n')}`+(pictures?`\n${pictures}`:'');
}
export function resourceHasComment(reference:ResourceReference|undefined):boolean{
 return !!reference&&(reference.kind==='image'&&!reference.annotations?!!reference.comment.trim():!!reference.annotations?.some(n=>!!n.comment.trim()));
}

export type ResourceReferences={resourceReference?:ResourceReference;resourceReferences?:ResourceReference[]};
export function referenceKey(reference:Pick<ResourceReference,'kind'|'source'>&{image?:AttachmentRef;page?:PreviewPageCapture}):string{
 const s=reference.source;
 if(s.kind==='draft-image')return JSON.stringify(['image',s.kind,reference.image?.assetId,reference.image?.revision]);
 if(s.kind==='message-file')return JSON.stringify([reference.kind,s.kind,s.messageId,s.destination,...(s.inlineImage?['inline-image']:[]),...(s.resource?[s.resource]:[]),...(reference.kind==='image'||(reference.kind==='text'||s.messageId==='local-preview')&&s.sha256?[s.sha256]:[])]);
 const page='page' in reference?reference.page as PreviewPageCapture|undefined:undefined;
 const pageUrl=page&&!page.url.startsWith('homer-preview:')&&(s.kind==='attachment'||page.url!==s.url)?page.url:undefined;
 return JSON.stringify(s.kind==='attachment'?[reference.kind,s.kind,s.messageId,s.assetId,s.revision,s.sha256,...(pageUrl?[pageUrl]:[])]:s.kind==='web'?[reference.kind,s.kind,s.messageId,s.sourceId,s.url,...(pageUrl?[pageUrl]:[])]:[reference.kind,s.kind,s.requestId??s.messageId,s.url,...(pageUrl?[pageUrl]:[])]);
}
export function referencesOf(value:ResourceReferences):ResourceReference[]{
 return value.resourceReferences??(value.resourceReference?[value.resourceReference]:[]);
}
export function webScreenshotIds(input:ResourceReferences){
 return new Set(referencesOf(input).flatMap(r=>r.kind==='web'?r.annotations.flatMap(n=>n.screenshot?[n.screenshot.assetId]:[]):[]));
}
export function parseResourceReferences(value:unknown):ResourceReference[]{
 if(!Array.isArray(value)||!value.length||value.length>20)invalid();
 const refs=(value as unknown[]).map(parseResourceReference);
 let count=0,size=0;
 for(const r of refs){
  if(isDraftImageReference(r)&&r.ax)size+=windowAXSize(r.ax);
  if(r.annotations){if(new Set(r.annotations.map(n=>n.id)).size!==r.annotations.length)invalid();count+=r.annotations.length;for(const n of r.annotations)size+=n.comment.length+('text' in n?n.text.length:'elementPath' in n?n.elementPath.length:0);}
  else{count++;size+=r.kind==='text'?r.text.length:r.kind==='image'?r.comment.length:0;}
 }
 if(count>20||size>48000||new Set(refs.map(referenceKey)).size!==refs.length)invalid();
 return refs;
}
