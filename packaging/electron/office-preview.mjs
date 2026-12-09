import{readFile}from'node:fs/promises';
import{extname,join}from'node:path';

export const officePreviewAddress='homer-preview://office/index.html';
export const pdfPreviewAddress='homer-preview://pdf/index.html';
const types={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html; charset=utf-8','.wasm':'application/wasm','.txt':'text/plain; charset=utf-8'};
const pdfTypes={...types,'.css':'text/css','.bcmap':'application/octet-stream','.icc':'application/octet-stream','.pfb':'application/octet-stream','.ttf':'font/ttf'};
const policy="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; style-src 'unsafe-inline'; img-src blob: data:; font-src blob: data:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'";
const registered=new WeakSet();
export function registerOfficePreview(session,directory,pdfDirectory){
 if(registered.has(session))return;
 registered.add(session);
 session.protocol.handle('homer-preview',async request=>{
  const url=new URL(request.url),pdf=url.hostname==='pdf',type=(pdf?pdfTypes:types)[extname(url.pathname)];
  const path=pdf?/^\/(?:index\.html|assets\/[\w.-]+|vendor\/(?:pdf(?:\.worker)?\.mjs|(?:cmaps|standard_fonts|wasm|iccs)\/[\w.-]+))$/:
    /^\/(?:index\.html|entry\.js|NOTICES\.txt|vendor\/(?:assets\/)?[\w.-]+)$/;
  if(request.method!=='GET'||(pdf?!pdfDirectory:url.hostname!=='office')||url.port||url.search||!type||!path.test(url.pathname))
   return new Response(null,{status:404});
  try{
   const bytes=await readFile(join(pdf?pdfDirectory:directory,url.pathname.slice(1)));
   return new Response(bytes,{headers:{
    'Content-Type':type,'Content-Security-Policy':pdf?policy.replace("style-src ","style-src 'self' "):policy,'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
   }});
  }catch{return new Response(null,{status:404});}
 });
}
