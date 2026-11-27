// Classification is based on the authorized file's MIME and bytes, in both
// the reader and the host. Specialized binary formats keep their own readers.
export const MAX_PATCH_BYTES=256*1024,MAX_PATCH_LINES=2000,PATCH_PREFIX_BYTES=128*1024;

export function isPatchFile(name:string,mime:string){
 return /^(text|application)\/x-(diff|patch)$/.test(mime)||
  (['','application/octet-stream','text/plain'].includes(mime)&&/\.(patch|diff)$/i.test(name));
}

export function markdownPreview(name:string,mime:string){
 return mime==='text/markdown'||/\.(md|markdown)$/i.test(name);
}

export function canDecodePreviewText(name:string,mime:string){
 return mime.startsWith('text/')||/^application\/(json|javascript|xml)$/.test(mime)||
  mime===''||mime==='application/octet-stream'||isPatchFile(name,mime);
}

export function decodePreviewText(bytes:Uint8Array,mime:string,name:string,total=bytes.length):string|undefined{
 if(!canDecodePreviewText(name,mime))return;
 if(bytes.includes(0))return;
 try{
  // A streaming decode checks every complete character without substituting
  // a replacement for a code point cut off by the raw patch display limit.
  return new TextDecoder('utf-8',{fatal:true}).decode(bytes,{stream:total>bytes.length});
 }catch{return undefined;}
}
