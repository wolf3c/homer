import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import type {Tool} from './engine.js';
import {MEDIA_POLICY} from './media-policy.js';
import {writeGeneratedImage} from './native-generated-files.js';
import {validateToolArguments} from './recursive-tools.js';

const pixels={type:'integer',minimum:1,maximum:8192};
const coordinate={...pixels,minimum:0};
export const CREATE_MARKUP_TOOL:Tool={
  type:'function',name:'create_markup',
  description:'Draw rectangles and optional labels on a transparent canvas. Coordinates are pixels from the top-left. Saves a local PNG and returns its absolute path.',
  inputSchema:{type:'object',required:['width','height','rectangles'],additionalProperties:false,properties:{
    width:pixels,height:pixels,rectangles:{type:'array',maxItems:100,items:{
      type:'object',required:['x','y','width','height'],additionalProperties:false,properties:{
        x:coordinate,y:coordinate,width:pixels,height:pixels,label:{type:'string',maxLength:100},
      },
    }},
  }},
};

const escapeText=(text:string)=>text.replace(/[\u0000-\u001f\ufffe\uffff]/g,' ').replace(/[&<>]/g,
  character=>character==='&'?'&amp;':character==='<'?'&lt;':'&gt;');

export async function createMarkup(args:unknown,cwd:string,guard:()=>void){
  const input=args as {width:number;height:number;rectangles:{x:number;y:number;width:number;height:number;label?:string}[]};
  if(Array.isArray(input?.rectangles)&&input.rectangles.length>100)throw Error('invalid_tool_arguments');
  validateToolArguments(args,CREATE_MARKUP_TOOL.inputSchema);
  const {width,height,rectangles}=input;
  if(width*height>MEDIA_POLICY.maxPixels)throw Error('media_size_limit');
  const shapes=rectangles.map(rectangle=>{
    const {x,y,width:w,height:h,label}=rectangle;
    if(x+w>width||y+h>height)throw Error('markup_rectangle_outside_canvas');
    const outline=`<rect x="${x+0.5}" y="${y+0.5}" width="${Math.max(w-1,0.1)}" height="${Math.max(h-1,0.1)}" fill="none" stroke="#e11d48"/>`;
    if(!label)return outline;
    const baseline=y>=18?y-3:Math.min(y+16,height-1);
    return outline+`<text x="${x}" y="${baseline}" font-family="sans-serif" font-size="16" fill="#e11d48">${escapeText(label)}</text>`;
  }).join('');
  guard();
  const {default:sharp}=await import('sharp');
  const svg=Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">${shapes}</svg>`);
  const bytes=await sharp(svg,{limitInputPixels:MEDIA_POLICY.maxPixels}).png().toBuffer();
  if(bytes.length>MEDIA_POLICY.imageBytes)throw Error('media_size_limit');
  guard();
  const filename='markup-'+randomUUID()+'.png';
  return {...writeGeneratedImage(cwd,filename,bytes,'image/png'),path:join(cwd,filename)};
}
