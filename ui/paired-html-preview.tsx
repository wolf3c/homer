import {useEffect,useState} from 'react';
import {mobileEvents} from './mobile-connection.js';
import {pairedHtmlSession} from './paired-html-session.js';

type SessionArgs=Parameters<typeof pairedHtmlSession>;
export function PairedHtmlPreview({source,title,blob,connection,readEpoch,onReopen}:{source:SessionArgs[1];title:string;blob:Blob;connection:SessionArgs[0];readEpoch:string;onReopen:()=>void}){
 const [available,setAvailable]=useState(!!window.__homerHtmlPreview);
 useEffect(()=>{
  const sync=()=>setAvailable(!!window.__homerHtmlPreview);
  window.addEventListener('homer-mobile-update',sync);
  return ()=>window.removeEventListener('homer-mobile-update',sync);
 },[]);
 const selector=JSON.stringify(source);
 useEffect(()=>{
  if(!available)return;
  const session=crypto.randomUUID(),nonce=window.__homerMobileNonce;
  const send=(type:string,detail:object={})=>window.ReactNativeWebView?.postMessage(JSON.stringify({
   type,nonce,session,...detail,
  }));
  const preview=pairedHtmlSession(connection,JSON.parse(selector),readEpoch,async()=>({
   mime:blob.type,data:await new Promise<string>((resolve,reject)=>{
    const reader=new FileReader();
    reader.onload=()=>resolve(String(reader.result).split(',')[1]!);
    reader.onerror=()=>reject(reader.error);
    reader.readAsDataURL(blob);
   }),
  }),(id,bytes)=>send('html-result',{id,...bytes}),()=>send('html-close'));
  if(!preview.current())return;
  const refresh=()=>preview.current();
  function read(event:Event){
   const {session:owner,id,resource}=(event as CustomEvent<{session:string;id:number;resource?:string}>).detail;
   if(owner===session)preview.read({id,resource});
  }
  const closed=(event:Event)=>{if((event as CustomEvent<string>).detail===session)preview.close();};
  mobileEvents.addEventListener('connection',refresh);
  window.addEventListener('homer-html-read',read);
  window.addEventListener('homer-html-closed',closed);
  send('html-open',{title});
  return ()=>{
   preview.close();
   mobileEvents.removeEventListener('connection',refresh);
   window.removeEventListener('homer-html-read',read);
   window.removeEventListener('homer-html-closed',closed);
   send('html-close');
  };
 },[available,selector,title,blob,connection,readEpoch]);
 return available?<button type="button" onClick={onReopen}>打开 HTML 预览</button>:<p className="canvas-note">请在电脑端打开 HTML 预览。</p>;
}
