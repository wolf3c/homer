import {mobileFetch} from './mobile-request.js';
import {markMobileRecovery,mobileEvents,mobileCall,mobileConnected,mobileTransportError} from './mobile-connection.js';
export const mobileView=typeof document!=='undefined'&&document.querySelector?.('meta[name="homer-mobile"]')?.getAttribute('content')==='true';
// Desktop uses its local HTTP owner; the bundled App uses the same chat contract over RTC.
export const connectionFetch:typeof globalThis.fetch=(input,init)=>{
 const address=new URL(typeof input==='string'?input:input instanceof URL?input.href:input.url,location.href);
 if(address.origin!==location.origin)throw Error('web_connection_origin_denied');
 return mobileView?mobileFetch(new Request(input instanceof Request?input:address,init)):globalThis.fetch(input,{...init,credentials:'omit'});
};

type FrameSample=[sequence:number,timeOrigin:number,receiveMs:number,frameMs:number,adoptedMs:number];

export type TaskReadMode='refresh'|'before'|'after'|'around'|'latest';
type TaskReadResult='page'|'adopted'|'superseded'|'failed'|'cancelled'|'expired';
type TaskReadSample=[timeOrigin:number,round:number,mode:TaskReadMode,scoped:0|1,expected:number,page:number,returned:number,
 startedMs:number,finishedMs:number,result:TaskReadResult];
type TaskReadTrace=(page:number,returned:number,result:TaskReadResult)=>void;
let taskRound=0;
let beginTaskTrace:((mode:TaskReadMode,expected:number,scoped:boolean)=>TaskReadTrace)|undefined;
export function beginTaskReadTiming(mode:TaskReadMode,expected:number,scoped:boolean){return beginTaskTrace?.(mode,expected,scoped);}

function desktopFrameTiming(signal:AbortSignal){
 const limit=32;
 const waiting:FrameSample[]=[],ready:FrameSample[]=[],taskReads:TaskReadSample[]=[];
 let dropped=0,frame:number|undefined,timer:ReturnType<typeof setTimeout>|undefined,sending=false;
 const push=(queue:FrameSample[],sample:FrameSample)=>{
  if(queue.length===limit){queue.shift();dropped++;}
  queue.push(sample);
 };
 const schedule=()=>{
  if(signal.aborted||sending||timer!==undefined||(!ready.length&&!taskReads.length))return;
  timer=setTimeout(async()=>{
   timer=undefined;sending=true;
   const frames=ready.splice(0),tasks=taskReads.splice(0),lost=dropped;dropped=0;
   try{
    const response=await connectionFetch('/api/history/diagnostics',{method:'POST',signal,
     headers:{'Content-Type':'application/json'},body:JSON.stringify({frames,...(tasks.length?{taskReads:tasks}:{}),dropped:lost})});
    if(!response.ok)dropped+=frames.length+tasks.length+lost;
   }catch{dropped+=frames.length+tasks.length+lost;}
   finally{sending=false;schedule();}
  },200);
 };
 signal.addEventListener('abort',()=>{
  if(frame!==undefined)cancelAnimationFrame(frame);
  clearTimeout(timer);
 },{once:true});
 const frameTiming=(sequence:number,receiveMs:number)=>{
  if(signal.aborted||document.visibilityState!=='visible')return;
  push(waiting,[sequence,performance.timeOrigin,receiveMs,0,performance.now()]);
  frame??=requestAnimationFrame(()=>{
   frame=undefined;
   const frameMs=performance.now();
   for(const sample of waiting.splice(0)){sample[3]=frameMs;push(ready,sample);}
   schedule();
  });
 };
 const taskTiming=(mode:TaskReadMode,expected:number,scoped:boolean):TaskReadTrace=>{
  const round=++taskRound,startedMs=performance.now();
  return (page,returned,result)=>{
   if(signal.aborted||((result==='page'||result==='adopted')&&round%8!==1))return;
   if(taskReads.length===16){taskReads.shift();dropped++;}
   taskReads.push([performance.timeOrigin,round,mode,scoped?1:0,expected,page,returned,startedMs,performance.now(),result]);
   schedule();
  };
 };
 beginTaskTrace=taskTiming;
 signal.addEventListener('abort',()=>{if(beginTaskTrace===taskTiming)beginTaskTrace=undefined;},{once:true});
 return frameTiming;
}

export class ConnectionEvents extends EventTarget {
 private controller=new AbortController();
 private onStateApplied?:()=>void;
 onerror?:(code:string)=>void;
 constructor(path:string){super();if(mobileView)this.mobile(path);else void this.read(path);}
 close(){this.controller.abort();}
 stateApplied(){this.onStateApplied?.();}
 private mobile(path:string){
  if(path!=='/api/history/events'){queueMicrotask(()=>this.onerror?.('route_not_found'));return;}
  let pending:{superseded:boolean}|undefined,retry:ReturnType<typeof setTimeout>|undefined,retryMs=500;
  const clearRetry=()=>{clearTimeout(retry);retry=undefined;};
  const visible=()=>document.visibilityState!=='hidden';
  this.onStateApplied=()=>{
   if(pending)pending.superseded=true;
   clearRetry();retryMs=500;
   markMobileRecovery('state-applied');
  };
  const forward=(event:Event)=>{
   if(event.type==='unavailable'&&pending)pending.superseded=true;
   this.dispatchEvent(new MessageEvent(event.type,{data:(event as MessageEvent).data}));
  };
  const refresh=async()=>{
   clearRetry();
   if(this.controller.signal.aborted||!mobileConnected()||!visible())return;
   markMobileRecovery('authorized');
   if(pending)return;
   const read={superseded:false};
   pending=read;
   try{
    const value=await mobileCall('history.state');
    if(pending===read&&!read.superseded)this.dispatchEvent(new MessageEvent('state',{data:JSON.stringify(value)}));
   }catch(error){
    if(pending!==read||read.superseded)return;
    const code=error instanceof Error?error.message:'';
    if(['history_protocol_required','mobile_device_denied','route_not_found'].includes(code)){
     this.onerror?.(code);return;
    }
    this.onerror?.(code==='service_not_ready'||code==='state_refresh_delayed'?code:'web_state_unavailable');
    if(visible()){
     retry=setTimeout(refresh,retryMs);
     retryMs=Math.min(retryMs*2,10000);
    }
   }finally{if(pending===read)pending=undefined;}
  };
  const transportStatus=()=>{
   if(!this.controller.signal.aborted)this.onerror?.(mobileConnected()?'service_not_ready':mobileTransportError());
  };
  const connection=()=>{
   if(this.controller.signal.aborted)return;
   if(mobileConnected()){void refresh();return;}
   pending=undefined;clearRetry();retryMs=500;
   transportStatus();
  };
  mobileEvents.addEventListener('state',forward);
  mobileEvents.addEventListener('unavailable',forward);
  mobileEvents.addEventListener('connection',connection);
  mobileEvents.addEventListener('transport-status',transportStatus);
  mobileEvents.addEventListener('foreground',refresh);
  this.controller.signal.addEventListener('abort',()=>{
   pending=undefined;clearRetry();
   mobileEvents.removeEventListener('state',forward);
   mobileEvents.removeEventListener('unavailable',forward);
   mobileEvents.removeEventListener('connection',connection);
   mobileEvents.removeEventListener('transport-status',transportStatus);
   mobileEvents.removeEventListener('foreground',refresh);
  },{once:true});
  queueMicrotask(connection);
 }
 private async read(path:string){
  const timing=new AbortController();
  try{
   const response=await connectionFetch(path,{signal:this.controller.signal}).catch(()=>{throw Error('web_state_unavailable');});
   if(!response.ok){
    const value=await response.json().catch(()=>null);
    throw Error(typeof value?.error==='string'&&/^[a-z][a-z0-9_]{1,70}$/.test(value.error)?value.error:'web_state_unavailable');
   }
   if(!response.body)throw Error('web_state_unavailable');
   const sampleFrame=response.headers.get('X-Homer-Performance-Trace')==='1'?
    desktopFrameTiming(AbortSignal.any([this.controller.signal,timing.signal])):undefined;
   const reader=response.body.pipeThrough(new TextDecoderStream()).getReader();let buffer='';
   while(true){const {done,value}=await reader.read();if(done)throw Error('web_events_closed');buffer+=value;
    let boundary;while((boundary=buffer.indexOf('\n\n'))>=0){const frame=buffer.slice(0,boundary);buffer=buffer.slice(boundary+2);
     const lines=frame.split('\n'),name=lines.find(line=>line.startsWith('event:'))?.slice(6).trim()??'message';
     const data=lines.filter(line=>line.startsWith('data:')).map(line=>line.slice(5).trimStart()).join('\n');
     if(data){
      const sequence=name==='state'&&sampleFrame?Number(lines.find(line=>line.startsWith('id:'))?.slice(3)):0;
      if(sampleFrame&&Number.isSafeInteger(sequence)&&sequence>0&&(sequence%8===1||lines.includes('trace: 1'))){
       const receiveMs=performance.now();
       this.onStateApplied=()=>sampleFrame(sequence,receiveMs);
      }
      try{this.dispatchEvent(new MessageEvent(name,{data}));}
      finally{this.onStateApplied=undefined;}
     }
    }
   }
  }catch(error){if(!this.controller.signal.aborted)this.onerror?.(error instanceof Error?error.message:'web_state_unavailable');}
  finally{timing.abort();}
 }
}
