import {MOBILE_SMALL_FILE_BYTES,type MobileFileOperation} from '../src/paired-transfer-contract';
import {deliverSmallMobileFile,mobileFileSaveReady} from './mobile-file-transfer';
import {mobileView} from './web-connection-client';
export const MOBILE_DOWNLOAD_LIMIT_NOTICE='文件超过手机保存上限（8 MiB），请在电脑端下载。';
export function mobileDownloadNotice(size?:number){
 return mobileView&&window.ReactNativeWebView&&size!==undefined&&size>MOBILE_SMALL_FILE_BYTES
  ?MOBILE_DOWNLOAD_LIMIT_NOTICE:'';
}
export async function saveBlob(blob:Blob,filename:string,isCurrent=()=>true,operation:MobileFileOperation='save',signal?:AbortSignal){
 if(mobileView&&window.ReactNativeWebView){
  if(mobileDownloadNotice(blob.size))throw Error('mobile_file_size_limit');
  const encoded=new Promise<string>((resolve,reject)=>{
   const reader=new FileReader();
   reader.onload=()=>resolve(String(reader.result).split(',')[1]!);
   reader.onerror=()=>reject(Error('mobile_file_read_failed'));
   reader.readAsDataURL(blob);
  });
  if(mobileFileSaveReady())return deliverSmallMobileFile(filename,blob.type,encoded,operation,isCurrent,signal);
  const nonce=window.__homerMobileNonce;
  const base64=await encoded;
  if(!isCurrent()||signal?.aborted||nonce!==window.__homerMobileNonce)return;
  window.ReactNativeWebView.postMessage(JSON.stringify({type:'share-file',filename,base64,...(nonce?{nonce}:{})}));return;
 }
 if(!isCurrent())return;
 const url=URL.createObjectURL(blob),link=document.createElement('a');link.href=url;link.download=filename;link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
