import {Worker} from 'node:worker_threads';
import {officeRange,officeRendererVersion,officeResourceLimits,type OfficeFormat} from './preview-office.js';
import type {PreviewTextAnnotation} from './preview-reference.js';

let active=0;
export const officeValidationTimeoutMs=30000;
export async function validateOfficeNotes(bytes:Buffer,format:OfficeFormat,annotations:PreviewTextAnnotation[],signal?:AbortSignal){
  signal?.throwIfAborted();
  const notes=annotations.map(({anchor,text})=>{
    if(anchor?.representation!=='office'||anchor.office!==format)throw Error('preview_source_mismatch');
    return {anchor,text,...(anchor.office==='xlsx'?{bounds:officeRange(anchor.range)}:{})};
  });
  return validateDocumentNotes('office',bytes,{format,notes,renderer:officeRendererVersion,resourceLimits:officeResourceLimits},signal);
}
export async function validatePdfNotes(bytes:Buffer,notes:PreviewTextAnnotation[],signal?:AbortSignal){
  return validateDocumentNotes('pdf',bytes,{notes},signal);
}
async function validateDocumentNotes(kind:'office'|'pdf',bytes:Buffer,data:object,signal?:AbortSignal){
  signal?.throwIfAborted();
  if(active>=2)throw Error(`preview_${kind}_busy`);
  active++;
  try{
    const input=Uint8Array.from(bytes);
    const worker=new Worker(new URL(`./preview-${kind}-worker.mjs`,import.meta.url),{
      workerData:{bytes:input,...data},
      transferList:[input.buffer],execArgv:[],resourceLimits:{maxOldGenerationSizeMb:256},
    });
    let timeout:NodeJS.Timeout|undefined;
    let valid:unknown;
    let abort:(()=>void)|undefined;
    try{
      valid=await new Promise((resolve,reject)=>{
        timeout=setTimeout(()=>reject(Error(`preview_${kind}_timeout`)),officeValidationTimeoutMs);
        abort=()=>reject(signal?.reason);
        signal?.addEventListener('abort',abort,{once:true});
        worker.once('message',resolve);
        worker.once('error',reject);
        worker.once('exit',()=>resolve(false));
      });
    }finally{if(abort)signal?.removeEventListener('abort',abort);clearTimeout(timeout);await worker.terminate();}
    if(valid!==true)throw Error('preview_source_mismatch');
  }finally{active--;}
}
