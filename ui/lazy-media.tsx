import {useEffect,useRef,useState,type ReactNode} from 'react';
import {connectionFetch} from './web-connection-client';
let active=0;
const waiting=new Set<()=>void>();
function drain(){for(const run of waiting){if(active>=2)return;waiting.delete(run);run();}}
// A shared two-request budget covers both attachment and Markdown previews.
type ImageLoad={controller:AbortController;promise:Promise<string>;url?:string};
type MediaLoads=Map<string,ImageLoad>;

function dispose(load:ImageLoad){
 load.controller.abort();
 if(load.url){URL.revokeObjectURL(load.url);load.url=undefined;}
}

// Screenshot loads stay alive for their card, even while all of its rows are off screen.
export function useImageLoads(paths?:ReadonlyMap<string,string>){
 const [loads]=useState<MediaLoads>(()=>new Map());
 useEffect(()=>{
  const current=new Set(paths&&Array.from(paths.values(),path=>JSON.stringify([path,undefined])));
  for(const [key,load] of loads)if(!current.has(key)){loads.delete(key);dispose(load);}
 },[loads,paths]);
 useEffect(()=>()=>{for(const load of loads.values())dispose(load);loads.clear();},[loads]);
 return loads;
}

function acquire(path:string,body:string|undefined,loads?:MediaLoads){
 const key=JSON.stringify([path,body]);
 let entry=loads?.get(key);
 if(!entry){
  const controller=new AbortController(),{signal}=controller;
  const load:ImageLoad={controller,promise:new Promise<string>((resolve,reject)=>{
   const run=()=>{
    active++;
    const request=body?{signal,method:'POST',headers:{'Content-Type':'application/json'},body}:{signal};
    void connectionFetch(path,request).then(async response=>{
     if(!response.ok)throw Error('media_preview_unavailable');
     const blob=await response.blob();
     if(signal.aborted)return;
     const url=URL.createObjectURL(blob);
     load.url=url;
     if(loads){
      const image=new Image();
      image.src=url;
      try{await image.decode();}
      catch(error){if(!signal.aborted){URL.revokeObjectURL(url);load.url=undefined;}throw error;}
     }
     if(!signal.aborted)resolve(url);
    }).catch(error=>{
     if(loads?.get(key)===load)loads.delete(key);
     reject(error);
    }).finally(()=>{active--;drain();});
   };
   // Drain after constructing the load and its promise.
   queueMicrotask(()=>{if(!signal.aborted){waiting.add(run);drain();}});
   signal.addEventListener('abort',()=>{waiting.delete(run);reject(signal.reason);},{once:true});
  })};
  entry=load;loads?.set(key,load);
 }
 const load=entry;
 return {promise:load.promise,release:()=>{if(!loads)dispose(load);}};
}
export function LazyMedia({path,body,children,kind='image',onError,fallback,loads,className}:{path:string;body?:string;kind?:'image'|'video'|'voice';onError?:()=>void;fallback?:ReactNode;loads?:MediaLoads;className?:string;children:(url:string)=>ReactNode}){
 const element=useRef<HTMLSpanElement>(null),[near,setNear]=useState(false),[url,setUrl]=useState(''),[failed,setFailed]=useState(false);
 useEffect(()=>{const node=element.current;if(!node)return;let visible=false,disposed=false;
  const refresh=()=>{if(disposed)return;
   const playing=Array.from(node.querySelectorAll<HTMLMediaElement>('audio,video')).some(media=>!media.paused&&!media.ended);
   setNear(visible||playing||!!node.querySelector('[aria-expanded="true"]')||node.contains(document.activeElement));
  };
  const changed=()=>queueMicrotask(refresh);
  const observer=new IntersectionObserver(entries=>{visible=entries.some(entry=>entry.isIntersecting);refresh();},{root:node.closest('.thread-viewport'),rootMargin:'400px 0px'});
  const expanded=typeof MutationObserver==='undefined'?undefined:new MutationObserver(refresh);
  expanded?.observe(node,{subtree:true,attributes:true,attributeFilter:['aria-expanded']});
  for(const event of ['play','pause','ended','focusin','focusout'])node.addEventListener(event,changed,true);
  observer.observe(node);return()=>{disposed=true;observer.disconnect();expanded?.disconnect();for(const event of ['play','pause','ended','focusin','focusout'])node.removeEventListener(event,changed,true);};
 },[path,body]);
 useEffect(()=>{
  if(!near)return;
  let current=true;
  setFailed(false);
  const load=acquire(path,body,loads);
  void load.promise.then(value=>{if(current)setUrl(value);},()=>{if(current){setFailed(true);onError?.();}});
  return()=>{current=false;load.release();setUrl('');};
 },[near,path,body,onError,loads]);
 return <span ref={element} className={['lazy-media','lazy-media-'+kind,className].filter(Boolean).join(' ')}>{url?children(url):failed?fallback??<span role="status">附件预览暂不可用</span>:<span className="media-preview-placeholder" aria-label="附件预览按需加载"/>}</span>;
}
export function LazyMarkdownImage({src,alt,body}:{src?:string;alt?:string;body?:string}){
 const [failedUrl,setFailedUrl]=useState('');
 const fallback=<span role="status">{alt?alt+' · ':''}图片不可用</span>;
 let local=!!body;try{const target=new URL(src??'',location.href);local||=target.origin===location.origin&&/^\/api\/(media|files)\//.test(target.pathname);}catch{}
 return local?<LazyMedia key={body??src} path={src!} body={body} fallback={fallback}>{url=>url===failedUrl?fallback:<img src={url} alt={alt??''} onError={()=>setFailedUrl(url)}/>}</LazyMedia>:<img src={src} alt={alt??''} loading="lazy"/>;
}
