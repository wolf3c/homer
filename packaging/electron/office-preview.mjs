import{readFile}from'node:fs/promises';
import{extname,join}from'node:path';

export const officePreviewAddress='homer-preview://office/index.html';
const types={'.js':'text/javascript','.mjs':'text/javascript','.html':'text/html; charset=utf-8','.wasm':'application/wasm','.txt':'text/plain; charset=utf-8'};
const policy="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; style-src 'unsafe-inline'; img-src blob: data:; font-src blob: data:; base-uri 'none'; form-action 'none'; object-src 'none'; frame-src 'none'";
const registered=new WeakSet();
export function registerOfficePreview(session,directory){
 if(registered.has(session))return;
 registered.add(session);
 session.protocol.handle('homer-preview',async request=>{
  const url=new URL(request.url),type=types[extname(url.pathname)];
  if(request.method!=='GET'||url.hostname!=='office'||url.port||url.search||
     !type||!/^\/(?:index\.html|entry\.js|NOTICES\.txt|vendor\/(?:assets\/)?[\w.-]+)$/.test(url.pathname))
   return new Response(null,{status:404});
  try{
   const bytes=await readFile(join(directory,url.pathname.slice(1)));
   return new Response(bytes,{headers:{
    'Content-Type':type,'Content-Security-Policy':policy,'Permissions-Policy':'camera=(), microphone=(), geolocation=()',
    'Referrer-Policy':'no-referrer','X-Content-Type-Options':'nosniff',
   }});
  }catch{return new Response(null,{status:404});}
 });
}
