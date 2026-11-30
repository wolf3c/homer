import {PAIRED_BRIDGE_PREFIX,PAIRED_CHUNK_BYTES} from '../src/paired-transfer-contract.js';
import type {MediaView} from '../src/media-store.js';
import {mobileCall,mobileEvents,mobileTransferConnection} from './mobile-connection.js';

let bridgeDocument:string|undefined;
const bridgeEvent='homer-paired-file';
if(typeof window!=='undefined')window.addEventListener(bridgeEvent,event=>{
 const detail=(event as CustomEvent).detail;
 if(detail?.nonce===window.__homerMobileNonce&&typeof detail.document==='string'&&detail.action==='hello'){bridgeDocument=detail.document;window.dispatchEvent(new Event('homer-paired-bridge-ready'));}
});
export function subscribePairedBridge(notify:()=>void){
 window.addEventListener('homer-paired-bridge-ready',notify);
 return ()=>window.removeEventListener('homer-paired-bridge-ready',notify);
}
export function pairedBridgeReady(){return !!bridgeDocument&&!!window.ReactNativeWebView&&!!window.__homerMobileNonce;}
export function probePairedBridge(){
 if(window.ReactNativeWebView&&window.__homerMobileNonce)
  window.ReactNativeWebView.postMessage(PAIRED_BRIDGE_PREFIX+JSON.stringify({action:'hello',nonce:window.__homerMobileNonce}));
}
function nativeFile(action:string,id:string,fields:object={},signal?:AbortSignal){
 signal?.throwIfAborted();
 if(!pairedBridgeReady())throw Error('mobile_file_bridge_unavailable');
 const document=bridgeDocument,nonce=window.__homerMobileNonce;
 return new Promise<void>((resolve,reject)=>{
  const finish=(error?:unknown)=>{
   clearTimeout(timer);signal?.removeEventListener('abort',onAbort);window.removeEventListener(bridgeEvent,onResult);
   if(error)reject(error);else resolve();
  };
  const onAbort=()=>finish(signal?.reason);
  const onResult=(event:Event)=>{
   const detail=(event as CustomEvent).detail;
   if(detail?.nonce===nonce&&detail.document===document&&detail.id===id&&detail.action===action)
    finish(detail.ok===true?undefined:Error('mobile_file_write_failed'));
  };
  const timer=setTimeout(()=>finish(Error('mobile_file_bridge_timeout')),15000);
  signal?.addEventListener('abort',onAbort,{once:true});
  window.addEventListener(bridgeEvent,onResult);
  window.ReactNativeWebView!.postMessage(PAIRED_BRIDGE_PREFIX+JSON.stringify({action,id,document,nonce,...fields}));
 });
}
export async function sharePairedFile(source:object,expectedHash:string|undefined,signal:AbortSignal){
 const connection=mobileTransferConnection(),id=crypto.randomUUID();
 const transfer=new AbortController();
 const stop=()=>transfer.abort(Error('mobile_file_transfer_lost'));
 const changed=()=>{if(!connection.current())stop();};
 signal.addEventListener('abort',stop,{once:true});mobileEvents.addEventListener('connection',changed);
 const current=()=>transfer.signal.throwIfAborted();
 const call=(action:string,fields={})=>{current();return connection.call('media.transfer',{action,id,...fields});};
 try{
  signal.throwIfAborted();
  const {filename,size}=await call('download',{source,expectedHash});
  current();await nativeFile('open',id,{filename,size},transfer.signal);
  for(let offset=0;offset<size;offset+=PAIRED_CHUNK_BYTES){
   const chunk=await call('chunk',{offset});
   current();
   if(chunk.offset!==offset)throw Error('mobile_file_offset');
   await nativeFile('write',id,{offset,data:chunk.data},transfer.signal);
  }
  const result=await call('finish');
  current();
  if(typeof result.sha256!=='string')throw Error('mobile_file_transfer_lost');
  await nativeFile('share',id,{},transfer.signal);
 }finally{
  signal.removeEventListener('abort',stop);mobileEvents.removeEventListener('connection',changed);
  void connection.call('media.transfer',{action:'close',id}).catch(()=>{});
  void nativeFile('close',id).catch(()=>{});
 }
}

type Upload={threadId:string;requestId:string;uploadId:string};
export async function pairedUploadReceipt(scope:Upload):Promise<MediaView|undefined>{
 const {threadId,requestId,uploadId}=scope;
 const result=await mobileCall('media.transfer',{action:'receipt',threadId,requestId,uploadId});
 return result?.state==='ready'?result:undefined;
}
export async function uploadPairedFile(file:File,scope:Upload,committing:()=>void,signal?:AbortSignal):Promise<MediaView>{
 const connection=mobileTransferConnection(),id=crypto.randomUUID();
 const {threadId,requestId,uploadId}=scope;
 const close=()=>void connection.call('media.transfer',{action:'close',id}).catch(()=>{});
 signal?.addEventListener('abort',close,{once:true});
 const call=(action:string,fields={})=>{
  signal?.throwIfAborted();return connection.call('media.transfer',{action,id,...fields});
 };
 try{
  await call('upload',{threadId,requestId,uploadId,filename:file.name,size:file.size});
  for(let offset=0;offset<file.size;offset+=PAIRED_CHUNK_BYTES){
   const segment=file.slice(offset,offset+PAIRED_CHUNK_BYTES);
   if(segment.size!==Math.min(PAIRED_CHUNK_BYTES,file.size-offset))throw Error('web_upload_invalid');
   const data=await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',')[1]!);
    reader.onerror=()=>reject(Error('web_upload_invalid'));
    reader.readAsDataURL(segment);
   });
   const ack=await call('chunk',{offset,data});
   if(ack.offset!==offset+segment.size)throw Error('mobile_file_offset');
  }
  signal?.throwIfAborted();committing();
  try{return await call('finish');}
  catch(error){
   const result=await pairedUploadReceipt(scope).catch(()=>undefined);
   if(result)return result;
   throw error;
  }
 }finally{signal?.removeEventListener('abort',close);close();}
}
