import {randomUUID} from 'node:crypto';
import {isAbsolute,join} from 'node:path';
import type {Tool} from './engine.js';
import {detectMedia,MEDIA_POLICY} from './media-policy.js';
import {completePng,writeGeneratedImage} from './native-generated-files.js';
import {validateToolArguments} from './recursive-tools.js';

const pixels={type:'integer',minimum:1,maximum:8192};
const coordinate={...pixels,minimum:0};
type Rectangle={x:number;y:number;width:number;height:number;label?:string};
const rectangleSchema=(position:object,size:object)=>({type:'array',maxItems:100,items:{
  type:'object',required:['x','y','width','height'],additionalProperties:false,properties:{
    x:position,y:position,width:size,height:size,label:{type:'string',maxLength:100},
  },
}});
export const CREATE_MARKUP_TOOL:Tool={
  type:'function',name:'create_markup',
  description:'Draw rectangles and optional labels on a transparent canvas. Coordinates are pixels from the top-left. Saves a local PNG and returns its absolute path.',
  inputSchema:{type:'object',required:['width','height','rectangles'],additionalProperties:false,properties:{
    width:pixels,height:pixels,rectangles:rectangleSchema(coordinate,pixels),
  }},
};
export const ANNOTATE_IMAGE_TOOL:Tool={
  type:'function',name:'annotate_image',
  description:'仅当回答依赖识别框选对象时，按同一条用户消息内的 Image #n 匹配同号图片标签的原件绝对路径与批注区域，调用后用 view_image 查看返回的 PNG 再回答。用户只要带框图时直接交付副本。Worker 用派工明确的路径与区域。不要跨消息套用编号或猜测来源。每图一次，按显示方向的原图像素填写矩形，多框可用编号作 label。失败时说明无法确认的区域。',
  inputSchema:{type:'object',required:['path','rectangles'],additionalProperties:false,properties:{
    path:{type:'string',minLength:1,maxLength:4096},
    rectangles:{...rectangleSchema({type:'number',minimum:0},{type:'number',exclusiveMinimum:0}),minItems:1},
  }},
};

export const isMarkupTool=(name:string)=>name===CREATE_MARKUP_TOOL.name||name===ANNOTATE_IMAGE_TOOL.name;

const escapeText=(text:string)=>text.replace(/[\u0000-\u001f\ufffe\uffff]/g,' ').replace(/[&<>]/g,
  character=>character==='&'?'&amp;':character==='<'?'&lt;':'&gt;');

async function renderMarkup(width:number,height:number,rectangles:Rectangle[]){
  if(width>pixels.maximum||height>pixels.maximum||width*height>MEDIA_POLICY.maxPixels)throw Error('media_size_limit');
  const shapes=rectangles.map(rectangle=>{
    const {x,y,width:w,height:h,label}=rectangle;
    if(x+w>width||y+h>height)throw Error('markup_rectangle_outside_canvas');
    const outline=`<rect x="${x+0.5}" y="${y+0.5}" width="${Math.max(w-1,0.1)}" height="${Math.max(h-1,0.1)}" fill="none" stroke="#e11d48"/>`;
    if(!label)return outline;
    const baseline=y>=18?y-3:Math.min(y+16,height-1);
    return outline+`<text x="${x}" y="${baseline}" font-family="sans-serif" font-size="16" fill="#e11d48">${escapeText(label)}</text>`;
  }).join('');
  const {default:sharp}=await import('sharp');
  const svg=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes}</svg>`);
  return sharp(svg,{limitInputPixels:MEDIA_POLICY.maxPixels}).png().toBuffer();
}

function saveMarkup(cwd:string,bytes:Buffer,guard:()=>void){
  if(bytes.length>MEDIA_POLICY.imageBytes)throw Error('media_size_limit');
  guard();
  const filename='markup-'+randomUUID()+'.png';
  return {...writeGeneratedImage(cwd,filename,bytes,'image/png'),path:join(cwd,filename)};
}

export async function createMarkup(args:unknown,cwd:string,guard:()=>void){
  validateToolArguments(args,CREATE_MARKUP_TOOL.inputSchema);
  const {width,height,rectangles}=args as {width:number;height:number;rectangles:Rectangle[]};
  guard();
  return saveMarkup(cwd,await renderMarkup(width,height,rectangles),guard);
}

export async function annotateImage(args:unknown,cwd:string,read:(path:string)=>Buffer){
  validateToolArguments(args,ANNOTATE_IMAGE_TOOL.inputSchema);
  const {path,rectangles}=args as {path:string;rectangles:Rectangle[]};
  if(!isAbsolute(path))throw Error('artifact_path_denied');
  const bytes=read(path);
  if(bytes.length>MEDIA_POLICY.imageBytes)throw Error('media_size_limit');
  const mime=detectMedia(bytes);
  if(!['image/png','image/jpeg','image/webp'].includes(mime)||mime==='image/png'&&!completePng(bytes,true))
    throw Error('media_decode_failed');
  const {default:sharp}=await import('sharp');
  const image=sharp(bytes,{failOn:'warning',limitInputPixels:MEDIA_POLICY.maxPixels});
  const info=await image.metadata().catch(()=>{throw Error('media_decode_failed');});
  if((info.pages??1)>1||info.delay)throw Error('media_decode_failed');
  const {width,height}=info.autoOrient;
  const regions=rectangles.map(({x,y,width:w,height:h,label})=>{
    if(![x,y,w,h].every(Number.isFinite)||w<=0||h<=0)throw Error('invalid_tool_arguments');
    if(x+w>width||y+h>height)throw Error('markup_rectangle_outside_canvas');
    const left=Math.floor(x),top=Math.floor(y);
    return {x:left,y:top,width:Math.ceil(x+w)-left,height:Math.ceil(y+h)-top,label};
  });
  const layer=await renderMarkup(width,height,regions);
  const output=await image.autoOrient().composite([{input:layer}]).png().toBuffer()
    .catch(()=>{throw Error('media_decode_failed');});
  return saveMarkup(cwd,output,()=>{
    if(!read(path).equals(bytes))throw Error('artifact_changed');
  });
}
