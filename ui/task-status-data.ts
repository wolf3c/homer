import {useCallback,useLayoutEffect,useRef,useState} from 'react';
import type {TaskOverview} from '../src/task-overview';
import {connectionFetch} from './web-connection-client';

type ReadMode='refresh'|'append';
const readDelay=2000;

export function useTaskStatusData(
 archived:boolean, connected:boolean, refreshKey:unknown,
 canAppend:()=>boolean, beforeCommit:(page:TaskOverview)=>void, readEpoch?:string, knownRevision?:number, keepDepth=true,
){
 const options=useRef({canAppend,beforeCommit,knownRevision,refreshKey,keepDepth});
 options.current={canAppend,beforeCommit,knownRevision,refreshKey,keepDepth};
 const [data,setData]=useState<TaskOverview|null>(null);
 const [failure,setFailure]=useState<ReadMode|null>(null);
 const [reading,setReading]=useState<ReadMode|null>(null);
 const [stale,setStale]=useState(true);
 const [notice,setNotice]=useState<ReadMode|null>(null);
 const [lastSuccess,setLastSuccess]=useState<{key:unknown}>();
 const life=useRef({
  data:null as TaskOverview|null, active:false, dirty:false, preferAppend:false,
  failure:null as ReadMode|null, controller:null as AbortController|null,
  timer:undefined as ReturnType<typeof setTimeout>|undefined,lastRefresh:0,lastFailure:0,
 });

 const wake=useCallback(function wake(){
  const current=life.current;
  if(!current.active||document.hidden||current.controller)return;
  const tailVisible=current.failure!=='refresh'&&!!current.data&&(current.data.nextRecentCursor??current.data.nextCursor)!==undefined&&options.current.canAppend();
  const mode:ReadMode=current.dirty&&!(current.preferAppend&&tailVisible)?'refresh':'append';
  if(mode==='append'&&!tailVisible){clearTimeout(current.timer);return;}
  clearTimeout(current.timer);
  const lastRead=Math.max(mode==='refresh'?current.lastRefresh:0,current.failure?current.lastFailure:0);
  const wait=Math.max(0,readDelay-(Date.now()-lastRead));
  current.timer=setTimeout(async()=>{
   if(!current.active||document.hidden||current.controller)return;
   const previous=current.data;
   if(mode==='append'&&!options.current.canAppend()){wake();return;}
   if(mode==='refresh')current.dirty=false;
   current.preferAppend=false;
   const requestedKey=options.current.refreshKey;
   const controller=new AbortController();
   current.controller=controller;
   setReading(mode);
   let invalidated=false;
   async function read(before?:number|string):Promise<TaskOverview>{
    const path=readEpoch?'/api/tasks/list/visible/recent'+(before===undefined?'':'/before/'+before)
     :!archived&&before===undefined?'/api/tasks'
      : `/api/tasks/list/${archived?'archived':'visible'}${before===undefined?'':'/before/'+before}`;
    const timeout=setTimeout(()=>controller.abort('task_status_timeout'),15000);
    try{
     const response=await connectionFetch(path,{signal:controller.signal});
     if(!response.ok){
      if(readEpoch&&response.status===409){
       const error=(await response.json().catch(()=>null))?.error;
       invalidated=error==='task_overview_cursor_stale'||error==='history_epoch_changed';
      }
      throw Error('task_status_read_failed');
     }
     const page:TaskOverview=await response.json();
     if(!Array.isArray(page.tasks)||page.nextCursor!==undefined&&
        (!Number.isSafeInteger(page.nextCursor)||page.nextCursor<1||
         (typeof before==='number'&&page.nextCursor>=before)))throw Error('task_status_invalid_page');
     if(readEpoch&&(page.nextCursor!==undefined||typeof page.readEpoch!=='string'||!Number.isSafeInteger(page.revision)||
        page.nextRecentCursor!==undefined&&(!/^[A-Za-z0-9_-]{1,256}$/.test(page.nextRecentCursor)||page.nextRecentCursor===before)))throw Error('task_status_invalid_page');
     controller.signal.throwIfAborted();
     return page;
    }finally{clearTimeout(timeout);}
   }
   try{
    const tasks=new Map(mode==='append'?previous!.tasks.map(task=>[task.id,task]):[]);
    const oldTail=mode==='refresh'&&!readEpoch?previous?.tasks.at(-1)?.creationOrder:undefined;
    const oldCount=mode==='refresh'&&readEpoch?previous?.tasks.length:undefined;
    let page=await read(mode==='append'?previous!.nextRecentCursor??previous!.nextCursor:undefined);
    const revision=mode==='append'?previous?.revision:page.revision;
    for(;;){
     if(readEpoch&&(page.readEpoch!==readEpoch||page.revision!==revision||page.revision!<Math.max(options.current.knownRevision??0,previous?.revision??0))){
      invalidated=true;
      throw Error('task_overview_cursor_stale');
     }
     for(const task of page.tasks)tasks.set(task.id,task);
     if(readEpoch){
      if(!page.nextRecentCursor||oldCount===undefined||tasks.size>=oldCount)break;
      page=await read(page.nextRecentCursor);
     }else{
      if(!options.current.keepDepth||oldTail===undefined||page.nextCursor===undefined||page.nextCursor<=oldTail)break;
      page=await read(page.nextCursor);
     }
    }
    if(current.controller!==controller)return;
    const next={...page,tasks:[...tasks.values()]};
    // A response for the previous refresh must not remove the last known list.
    if(!next.tasks.length&&next.nextCursor===undefined&&next.nextRecentCursor===undefined&&
       !Object.is(requestedKey,options.current.refreshKey)){
     invalidated=true;
     current.dirty=true;
     return;
    }
    options.current.beforeCommit(next);
    current.data=next;
    setData(next);
    current.failure=null;
    setFailure(null);
    setNotice(null);
    if(mode==='refresh'){
     current.preferAppend=true;
     setStale(false);
     setLastSuccess({key:requestedKey});
    }
   }catch{
    if(current.controller!==controller)return;
    if(invalidated){
     current.failure=null;
     current.dirty=true;
     setFailure(null);
    }else{
     current.failure=mode;
     current.lastFailure=Date.now();
     setFailure(mode);
     if(mode==='refresh'){current.dirty=true;setStale(true);}
    }
   }finally{
    if(current.controller===controller){
     current.controller=null;
     if(mode==='refresh')current.lastRefresh=Date.now();
     setReading(null);
     if(invalidated||current.failure)wake();
     // The component checks the tail again after the new rows are laid out.
    }
   }
  },wait);
 },[archived,readEpoch]);

 useLayoutEffect(()=>{
  const current=life.current;
  function stop(){
   clearTimeout(current.timer);
   current.controller?.abort();
   current.controller=null;
   current.preferAppend=false;
  }
  function resume(){
   current.failure=null;
   current.lastRefresh=0;
   current.lastFailure=0;
   current.dirty=true;
   setFailure(null);
   wake();
  }
  function visibility(){
   if(document.hidden){stop();setStale(true);setReading(null);}
   else resume();
  }
  current.active=connected;
  setReading(null);
  setStale(true);
  if(current.active)resume();
  if(current.active)document.addEventListener('visibilitychange',visibility);
  return()=>{
   current.active=false;
   stop();
   document.removeEventListener('visibilitychange',visibility);
  };
 },[connected,wake]);

 useLayoutEffect(()=>{
  life.current.dirty=true;
  wake();
 },[refreshKey,wake]);

 const issue=connected?failure:'refresh';
 useLayoutEffect(()=>{
  if(!issue)return;
  const timer=setTimeout(()=>setNotice(issue),readDelay*2);
  return()=>clearTimeout(timer);
 },[issue]);

 const confirmedEmpty=connected&&!stale&&!failure&&lastSuccess!==undefined&&Object.is(lastSuccess.key,refreshKey)&&
  data?.tasks.length===0&&data.nextCursor===undefined&&data.nextRecentCursor===undefined;
 return {data,reading,failure,notice,stale:stale||!connected,confirmedEmpty,wake};
}
