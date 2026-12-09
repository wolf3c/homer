import {createRequire} from 'node:module';
import {dirname,join,sep} from 'node:path';
import {parentPort,workerData} from 'node:worker_threads';
import {getDocument,PermissionFlag} from 'pdfjs-dist/legacy/build/pdf.mjs';

const require=createRequire(import.meta.url);
const resources=dirname(require.resolve('pdfjs-dist/package.json'));
const directory=name=>join(resources,name)+sep;
const task=getDocument({
 data:workerData.bytes,disableFontFace:true,useSystemFonts:false,
 useWorkerFetch:false,cMapUrl:directory('cmaps'),cMapPacked:true,standardFontDataUrl:directory('standard_fonts'),
 wasmUrl:directory('wasm'),iccUrl:directory('iccs'),
});
async function validate(){
 const document=await task.promise;
 const permissions=await document.getPermissions();
 const canCopy=!permissions||permissions.includes(PermissionFlag.COPY);
 const pages=new Map();
 for(const {pdf,text} of workerData.notes){
  if(!pdf||pdf.page>=document.numPages)return false;
  const page=await document.getPage(pdf.page+1);
  const [left,bottom,right,top]=page.view;
  if(!(right>left&&top>bottom)||!page.view.every(Number.isFinite))return false;
  if(pdf.region)continue;
  if(!canCopy)return false;
  if(!pages.has(pdf.page)){
   const content=await page.getTextContent();
   pages.set(pdf.page,content.items.map(item=>item.str??'').join(''));
  }
  if(pages.get(pdf.page).slice(pdf.start,pdf.end)!==text)return false;
 }
 return true;
}
let valid=false;
try{valid=await validate();}catch{/* Unreadable or password-protected PDF. */}
finally{await task.destroy();}
parentPort.postMessage(valid);
