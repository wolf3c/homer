import {Clock3} from 'lucide-react';
import {useCallback,useEffect,useLayoutEffect,useRef,useState,type ReactNode,type RefObject} from 'react';
import type {HistoryPage,HistoryPageRequest} from '../src/web-history-pages';
import type {OverviewTask,OverviewWorker,TaskDetail} from '../src/task-overview';
import type {MessageQuote} from '../src/web-history';
import {taskName} from '../src/task-presentation';
import {publicActivityName} from '../src/activity-facts';
import {beginTaskReadTiming,connectionFetch,type TaskReadMode as ReadMode} from './web-connection-client';
import {locateSourceQuote} from './message-source-selection';
import {TaskRunningIcon} from './task-running-icon';
import './task-conversation.css';

type Anchor={id?:string;offset:number;scrollTop?:number;bottom:boolean;viewportTop?:number;keepScreenPosition?:boolean};
type Direction='before'|'after';
type VersionKind='task'|'global';
const edgeThreshold=300, scanLimit=3, wheelIdleMs=180;
export type TaskConversationWindow={
 pages:HistoryPage[]; before:string|null; revision:number; details:boolean; detached?:boolean; task:OverviewTask;
 anchor?:Anchor; continueBefore?:boolean; recoveryRequired?:boolean;
 waiting?:TaskDetail['waiting'];
 versionKind?:VersionKind; summaryTitleRevision?:number; taskObserved?:number; globalObserved?:number; forceGlobal?:boolean;
};
type Props={
 cache:TaskConversationWindow; threadId:string; readEpoch:string; revision:number; taskRevision?:number; taskTitleRevision?:number; overviewRevision?:number; connected:boolean; hostStateFrame:number;
 onOpenTask?:(taskId:string,trigger:HTMLElement)=>void;
 onTask:(task:OverviewTask)=>void; onOriginal:(id:string,quote?:MessageQuote)=>void;
 render:(page:Pick<HistoryPage,'messages'|'artifacts'>,view:RefObject<HTMLDivElement|null>,locate:(id:string,quote?:MessageQuote)=>void,task:OverviewTask,refresh:()=>void,onScroll:()=>void,onRows:()=>void)=>ReactNode;
};

const messageRow=(view:HTMLElement,id:string)=>view.querySelector<HTMLElement>('[data-conversation-message="'+CSS.escape(id)+'"]');
const endedWorkerStatus:Record<string,string>={succeeded:'已完成',failed:'失败',cancelled:'已取消',interrupted:'已中断'};
function workerStatus(task:OverviewTask,worker:OverviewWorker,verified:boolean){
 if(task.historyState==='archived')return '已归档';
 const {isExecuting,run}=worker;
 if(!verified||typeof isExecuting!=='boolean'||run.phase==='uncertain')return '状态待确认';
 if(run.stopRequestedAt!=null&&run.phase!=='ended')return '停止中';
 if(isExecuting)return '运行中';
 if(run.status==='queued')return task.state==='paused'?'已暂停':'排队中';
 if(run.phase==='ended')return endedWorkerStatus[run.status]??'状态待确认';
 if(run.status==='running'&&run.phase==='starting')return '启动中';
 if(run.status==='running'&&run.phase==='rpc_wait')return '等待中';
 return '状态待确认';
}
function capture(view:HTMLElement,remaining?:ReadonlySet<string>):Anchor{
 const {top,bottom}=view.getBoundingClientRect();
 const rows=Array.from(view.querySelectorAll<HTMLElement>('[data-conversation-message]'));
 const index=rows.findIndex(element=>element.getBoundingClientRect().bottom>top&&element.getBoundingClientRect().top<bottom);
 let row:HTMLElement|undefined=index<0?undefined:rows[index];
 if(row&&remaining&&!remaining.has(row.dataset.conversationMessage!)){
  row=undefined;
  for(let distance=1;distance<rows.length&&!row;distance++){
   row=[rows[index+distance],rows[index-distance]].find(element=>element&&remaining.has(element.dataset.conversationMessage!));
  }
 }
 return {id:row?.dataset.conversationMessage,offset:row?row.getBoundingClientRect().top-top:view.scrollTop,scrollTop:view.scrollTop,
  bottom:view.scrollHeight-view.clientHeight-view.scrollTop<4,viewportTop:top};
}

export function TaskConversation({cache,threadId,readEpoch,revision,taskRevision,taskTitleRevision=0,overviewRevision,connected,hostStateFrame,onTask,onOriginal,onOpenTask,render}:Props){
 const {task,details}=cache;
 const view=useRef<HTMLDivElement>(null), request=useRef<{controller:AbortController;mode:ReadMode}|null>(null);
 const detailsRequest=useRef<{controller:AbortController;pending:boolean}|null>(null);
 const pendingAnchor=useRef<Anchor|null>(cache.anchor??{bottom:true,offset:0});
 const failedRead=useRef<{mode:ReadMode;target?:{id:string;quote?:MessageQuote}}|null>(null);
 const resumeRead=useRef<typeof failedRead.current>(null);
 const pendingTarget=useRef<{id:string;quote?:MessageQuote}|null>(null);
 const [frame,update]=useState(0),[reading,setReading]=useState<ReadMode|null>(null),[notice,setNotice]=useState(''),[detailNotice,setDetailNotice]=useState('');
 const [detailVerified,setDetailVerified]=useState(false);
 const busy=reading!==null;
 const [attempt,retry]=useState(0);
 const failedVersion=useRef<{kind:VersionKind;revision:number}|undefined>(undefined);
 const previousScrollTop=useRef(0),touchStartY=useRef<number|undefined>(undefined);
 const lastWheel=useRef({at:-Infinity,direction:undefined as Direction|undefined});
 const deliberateUp=useRef(false);
 const historyAction=useRef<HTMLButtonElement|null>(null), restoreActionFocus=useRef(false);
 const bindHistoryAction=useCallback((button:HTMLButtonElement|null)=>{
  if(!button&&historyAction.current===document.activeElement)restoreActionFocus.current=true;
  historyAction.current=button;
 },[]);
 useLayoutEffect(()=>{
  if(!restoreActionFocus.current)return;
  restoreActionFocus.current=false;
  if(document.activeElement===document.body)(historyAction.current??view.current)?.focus({preventScroll:true});
 });
 const latest=useRef({onOriginal,onTask,revision,taskRevision,taskTitleRevision});
 latest.current={onOriginal,onTask,revision,taskRevision,taskTitleRevision};
 const versionKind=():VersionKind=>!cache.forceGlobal&&latest.current.taskRevision!==undefined?'task':'global';
 const observed=(kind:VersionKind)=>kind==='task'?
  Math.max(cache.taskObserved??-1,latest.current.taskRevision??-1):Math.max(cache.globalObserved??-1,latest.current.revision);
 const needsRefresh=()=>!cache.pages.length||cache.versionKind!==versionKind()||cache.revision<observed(versionKind());
 useLayoutEffect(()=>{
  cache.globalObserved=observed('global');
  cache.taskObserved=observed('task');
 },[cache,revision,taskRevision]);
 const bump=()=>update(value=>value+1);
 const taskId=task.id;
 const read=useCallback(async (query:HistoryPageRequest, signal:AbortSignal)=>{
  const response=await connectionFetch('/api/history/page',{method:'POST',headers:{'Content-Type':'application/json'},signal,
    body:JSON.stringify({readEpoch,request:{...query,taskId}})});
  const page=await response.json();
  if(!response.ok)throw Error(page.error);
  if(page.threadId!==threadId||page.scope?.taskId!==taskId||!page.scope?.range)throw Error('history_scope_changed');
  return page as HistoryPage;
 },[readEpoch,threadId,taskId]);
 const refreshTask=useCallback(function refresh(){
  if(!connected)return;
  const readingDetails=cache.details;
  if(detailsRequest.current){
   if(readingDetails){detailsRequest.current.pending=true;return;}
   detailsRequest.current.controller.abort();
  }
  const controller=new AbortController();
  const titleRevision=latest.current.taskTitleRevision;
  const current={controller,pending:false};detailsRequest.current=current;
  void connectionFetch('/api/tasks/'+encodeURIComponent(taskId)+'/summary',{signal:controller.signal}).then(async response=>{
   const result:TaskDetail=await response.json();
   if(controller.signal.aborted)return;
   if(!response.ok||result.overview?.id!==taskId)throw Error('task_overview_unavailable');
   cache.task=result.overview;cache.waiting=result.waiting;cache.summaryTitleRevision=titleRevision;latest.current.onTask(result.overview);setDetailNotice('');setDetailVerified(readingDetails);bump();
  }).catch(()=>{
   if(controller.signal.aborted)return;
   setDetailVerified(false);setDetailNotice('事项资料暂未刷新，当前显示上次记录。');
  }).finally(()=>{
   if(detailsRequest.current!==current)return;
   detailsRequest.current=null;
   if(current.pending)refresh();
  });
 },[cache,taskId,connected]);
 useLayoutEffect(()=>{
  setDetailVerified(false);
  return ()=>{detailsRequest.current?.controller.abort();detailsRequest.current=null;};
 },[cache,taskId,readEpoch,connected,details]);
 useEffect(()=>{if(!cache.details)refreshTask();},[cache,refreshTask,overviewRevision??revision,readEpoch]);
 useEffect(()=>{if(details)refreshTask();},[details,refreshTask,revision,readEpoch,hostStateFrame]);
 useLayoutEffect(()=>()=>request.current?.controller.abort(),[cache,readEpoch]);
 useLayoutEffect(()=>{if(!connected)cancelRead();},[connected]);
 function cancelRead(){
  if(!request.current)return;
  request.current.controller.abort();request.current=null;setReading(null);
 }
 function saveAnchor(){
  if(view.current?.clientHeight)cache.anchor=capture(view.current);
 }
 function readingAnchor(remaining?:ReadonlySet<string>){
  return view.current?.clientHeight?capture(view.current,remaining):pendingAnchor.current??cache.anchor;
 }
 function preserveNoticeAnchor(){
  const anchor=readingAnchor();
  if(anchor)pendingAnchor.current={...anchor,keepScreenPosition:true};
 }
 function nearEdge(direction:Direction){
  const container=view.current;
  if(!container||container.clientHeight===0)return false;
  const {scrollTop,scrollHeight,clientHeight}=container;
  return (direction==='before'?scrollTop:scrollHeight-clientHeight-scrollTop)<=edgeThreshold;
 }
 function readEdge(direction:Direction,deliberate=false){
  if(failedRead.current||cache.recoveryRequired||!nearEdge(direction))return;
  if(direction==='before'&&cache.before&&(deliberate||!cache.continueBefore)){
   deliberateUp.current=false;scan('before');
  }
  if(direction==='after'&&cache.detached)scan('after');
 }
 function onScroll(){
  const top=view.current?.scrollTop??0, previous=previousScrollTop.current;
  previousScrollTop.current=top;
  saveAnchor();
  if(top!==previous)readEdge(top<previous?'before':'after',top<previous&&deliberateUp.current);
 }
 function scan(mode:ReadMode,target?:{id:string;quote?:MessageQuote}){
  const replacesWindow=mode==='latest'||mode==='around';
  if(!connected||cache.recoveryRequired&&!replacesWindow||mode==='before'&&!cache.before||mode==='after'&&!cache.detached)return;
  const active=request.current;
  if(active){
   if((active.mode!=='before'&&active.mode!=='after')||!replacesWindow)return;
   active.controller.abort();
  }
  const kind=versionKind(), startedRevision=observed(kind);
  const continuesWindow=mode==='before'||mode==='after';
  if(continuesWindow&&needsRefresh()){
   resumeRead.current={mode,target};scan('refresh');return;
  }
  failedVersion.current=undefined;
  const controller=new AbortController();request.current={controller,mode};setReading(mode);
  if(mode!=='refresh'){resumeRead.current=null;failedRead.current=null;setNotice('');}
  const signal=controller.signal,trace=beginTaskReadTiming(mode,startedRevision,kind==='task');
  let pageNumber=0,lastReturned=-1;
  let readRevision:number|undefined;
  function checkRevision(value:number){
   if(kind!==versionKind()||value<observed(kind)||readRevision!==undefined&&value!==readRevision)
    throw Error('history_revision_changed');
  }
  const readPage=async(query:HistoryPageRequest,continuation=continuesWindow)=>{
   signal.throwIfAborted();
   pageNumber++;
   const page=await read(query,signal);
   signal.throwIfAborted();
   if(request.current?.controller!==controller)throw Error('history_scope_changed');
   const scoped=page.taskRevision;
   if(!Number.isSafeInteger(page.revision)||page.revision<0)throw Error('history_revision_invalid');
   cache.globalObserved=Math.max(cache.globalObserved??-1,page.revision);
   if(kind==='task'&&(!Number.isSafeInteger(scoped)||scoped!<0||scoped!>page.revision)){
    cache.forceGlobal=true;throw Error('history_revision_changed');
   }
   const value=kind==='task'?scoped!:page.revision;
   lastReturned=value;trace?.(pageNumber,value,'page');
   if(kind==='task')cache.taskObserved=Math.max(cache.taskObserved??-1,value);
   checkRevision(value);
   if(continuation&&readRevision===undefined&&value!==cache.revision)
    throw Error('history_revision_changed');
   readRevision=value;return page;
  };
  const expired=(error:unknown)=>error instanceof Error&&['history_cursor_expired','history_cursor_invalid'].includes(error.message);
  void (async()=>{
   let pages:HistoryPage[], before=cache.before, continueBefore=cache.continueBefore, detached=!!cache.detached;
   let focus=target, recovered=false;
   try{
    if(mode==='around'&&target){
     const page=await readPage({around:target.id});
     pages=[page];before=page.before;continueBefore=false;detached=true;
    }else if(mode==='latest'||!cache.pages.length){
     const page=await readPage({});
     pages=[page];before=page.before;continueBefore=false;detached=false;
    }else if(mode==='before'){
     const older:HistoryPage[]=[], seen=new Set<string>();
     while(older.length<scanLimit&&before){
      seen.add(before);
      const page=await readPage({before});
      before=page.before;
      if(before&&seen.has(before))throw Error('history_cursor_invalid');
      older.unshift(page);
      if(page.messages.length)break;
     }
     continueBefore=!!before&&older.length===scanLimit&&!older[0].messages.length;
     pages=[...older,...cache.pages];
    }else{
     pages=mode==='refresh'?[]:[...cache.pages];
     if(mode==='refresh')for(const old of cache.pages)pages.push(await readPage({range:old.scope!.range}));
     if(mode==='after'||!detached){
      let after:string|null=pages.at(-1)!.scope!.tail;
      const seen=new Set<string>();
      while(after){
       seen.add(after);
       const page=await readPage({after});
       if(page.scope!.tail!==after)pages.push(page);
       if(page.after&&seen.has(page.after))throw Error('history_cursor_invalid');
       after=page.after;
       if(mode==='after'&&(page.messages.length||seen.size===scanLimit))break;
      }
      detached=!!after;
     }
    }
   }catch(error){
    if((mode!=='before'&&mode!=='after'&&mode!=='refresh')||!expired(error))throw error;
    trace?.(pageNumber,lastReturned,'expired');
    signal.throwIfAborted();
    const id=readingAnchor()?.id;
    if(!id)throw Error('history_window_unavailable');
    readRevision=undefined;
    try{
     const page=await readPage({around:id},false);
     pages=[page];before=page.before;continueBefore=false;detached=true;
     recovered=true;focus=undefined;
    }catch(recoveryError){
     if(recoveryError instanceof Error&&recoveryError.message==='history_revision_changed')throw recoveryError;
     throw Error('history_window_unavailable');
    }
   }
   signal.throwIfAborted();
   const nextRevision=readRevision!;
   checkRevision(nextRevision);
   if(!focus){
    const remaining=new Set(pages.flatMap(page=>page.messages.map(message=>message.id)));
    const anchor=readingAnchor(remaining);
    if(anchor)pendingAnchor.current={...anchor,keepScreenPosition:anchor.keepScreenPosition||mode==='refresh'&&!!notice,
     bottom:mode==='refresh'&&!cache.detached&&!recovered&&anchor.bottom};
   }
   if(focus)pendingTarget.current=focus;
   if(replacesWindow)cache.recoveryRequired=false;
   if(mode==='latest')pendingAnchor.current={bottom:true,offset:0};
   cache.pages=pages;cache.before=before;cache.continueBefore=continueBefore;cache.detached=detached;
   cache.versionKind=kind;cache.revision=nextRevision;
   trace?.(pageNumber,nextRevision,'adopted');
   failedRead.current=null;setNotice('');bump();
  })().catch(error=>{
   if(signal.aborted){trace?.(pageNumber,lastReturned,'cancelled');return;}
   const superseded=kind!==versionKind()||observed(kind)>startedRevision;
   trace?.(pageNumber,lastReturned,superseded?'superseded':'failed');
   if(superseded){
    if(mode!=='refresh')resumeRead.current={mode,target};
    return;
   }
   if(mode==='around'&&target&&error.message==='history_message_outside_task'){latest.current.onOriginal(target.id,target.quote);return;}
   if(mode==='around'&&error.message==='history_message_not_found'){
    setNotice('原消息已不可读，引用摘录已保留。');return;
   }
   failedVersion.current={kind,revision:startedRevision};
   if((mode==='refresh'||mode==='before'||mode==='after')&&['history_window_unavailable','mobile_packet_size_limit'].includes(error.message)){
    preserveNoticeAnchor();
    failedRead.current=null;setNotice('');
    cache.recoveryRequired=true;bump();return;
   }
   if(!notice||mode!=='refresh')preserveNoticeAnchor();
   failedRead.current={mode,target};setNotice('暂时无法读取事项消息，请重试。');
  }).finally(()=>{
   if(request.current?.controller!==controller)return;
   request.current=null;
   if(!signal.aborted)setReading(null);
  });
 }
 useEffect(()=>{
  if(cache.details||!connected||busy)return;
  const kind=versionKind();
  if(failedVersion.current?.kind===kind&&failedVersion.current.revision===observed(kind))return;
  const resume=resumeRead.current;
  if(resume?.mode!=='latest'&&resume?.mode!=='around'){
   if(cache.recoveryRequired)return;
   if(needsRefresh()){scan('refresh');return;}
  }
  if(resume){resumeRead.current=null;scan(resume.mode,resume.target);}
 },[cache,read,revision,taskRevision,connected,attempt,frame,busy]);
 const ordered=new Map<string,HistoryPage['messages'][number]>();
 for(const page of cache.pages)for(const message of page.messages){ordered.delete(message.id);ordered.set(message.id,message);}
 const owners=new Map(cache.pages.flatMap(page=>page.messages.map(message=>[message.id,page] as const)));
 const artifactMap=new Map(cache.pages.flatMap(page=>(page.artifacts??[]).filter(file=>owners.get(file.messageId)===page)).map(file=>[file.id,file]));
 const titleReads=useRef(new Map<string,{revision:number;title:string}>());
 const staleTitles=[...ordered.values()].filter(message=>(owners.get(message.id)?.taskTitleRevision??0)<taskTitleRevision);
 const foreignTitleIds=[...new Set(staleTitles.flatMap(message=>(message.associatedTasks??[])
  .filter(link=>link.taskId!==task.id).map(link=>link.taskId)))].sort().join(',');
 useEffect(()=>{
  if(!connected||details||!foreignTitleIds)return;
  const controller=new AbortController();
  void (async()=>{
   for(const id of foreignTitleIds.split(',')){
    if(controller.signal.aborted)return;
    if(titleReads.current.get(id)?.revision===taskTitleRevision)continue;
    try{
     const response=await connectionFetch('/api/tasks/'+encodeURIComponent(id)+'/summary',{signal:controller.signal});
     if(!response.ok)continue;
     const {overview}=await response.json() as TaskDetail;
     if(controller.signal.aborted||overview?.id!==id)continue;
     titleReads.current.set(id,{revision:taskTitleRevision,title:taskName(overview).text});
     update(value=>value+1);
    }catch{/* Keep the previously verified title when the summary is unavailable. */}
   }
  })();
  return ()=>controller.abort();
 },[connected,details,foreignTitleIds,taskTitleRevision]);
 const messages=[...ordered.values()].map(message=>{
  const pageRevision=owners.get(message.id)?.taskTitleRevision??0;
  if(taskTitleRevision<=pageRevision)return message;
  // Task history restricts task receipts to the current task. A rename which
  // changes whether a receipt can be shown takes the normal history refresh path.
  const refreshed=(cache.summaryTitleRevision??0)>pageRevision;
  const receiptTitle=refreshed?publicActivityName(task.title):undefined;
  return {...message,
   createdTasks:receiptTitle?message.createdTasks?.map(entry=>({...entry,title:receiptTitle})):message.createdTasks,
   receipts:receiptTitle?message.receipts?.map(entry=>entry.kind==='task'&&entry.targetId===task.id?{...entry,title:receiptTitle}:entry):message.receipts,
   associatedTasks:message.associatedTasks?.map(link=>{
   const read=titleReads.current.get(link.taskId);
   const title=link.taskId===task.id&&refreshed?taskName(task).text:read&&read.revision>pageRevision?read.title:link.title;
   return title===link.title?link:{...link,title};
  })};
 });
 useEffect(()=>{
  if(!cache.details&&!cache.detached&&cache.pages.length>0&&!messages.length)readEdge('before');
 },[cache,read,connected,revision,frame,busy]);
 function focusSource(target:{id:string;quote?:MessageQuote}){
  const container=view.current,row=container&&messageRow(container,target.id);
  if(!row||!container)return;
  container.scrollTop+=row.getBoundingClientRect().top-container.getBoundingClientRect().top-container.clientHeight/3;
  previousScrollTop.current=container.scrollTop;saveAnchor();
  row.focus({preventScroll:true});
  if(target.quote)void locateSourceQuote(target.quote,container).then(range=>{
   if(!range||!row.isConnected||document.activeElement!==row)return;
   const selection=window.getSelection();selection?.removeAllRanges();selection?.addRange(range);
  }).catch(()=>{});
 }
 function positionRows(){
  const container=view.current,anchor=pendingAnchor.current,target=pendingTarget.current;
  if(!container?.clientHeight)return;
  pendingAnchor.current=null;pendingTarget.current=null;
  if(target)focusSource(target);
  else if(anchor){
   const row=anchor.id?messageRow(container,anchor.id):undefined;
   if(anchor.bottom)container.scrollTop=container.scrollHeight;
   else if(row){
    const top=(anchor.keepScreenPosition?anchor.viewportTop:undefined)??container.getBoundingClientRect().top;
    container.scrollTop+=row.getBoundingClientRect().top-top-anchor.offset;
   }
   else if(anchor.scrollTop!==undefined)container.scrollTop=anchor.scrollTop;
   previousScrollTop.current=container.scrollTop;saveAnchor();
  }
 }
 function locate(id:string,quote?:MessageQuote){
  if(request.current?.mode==='around')cancelRead();
  pendingTarget.current=null;
  if(view.current&&messageRow(view.current,id))focusSource({id,quote});
  else scan('around',{id,quote});
 }
 const paging=reading==='before'||reading==='after';
 const historyNotice=notice||(cache.recoveryRequired?'当前历史范围无法读取，请返回最新。':'');
 const canContinueBefore=cache.continueBefore&&!cache.recoveryRequired&&!failedRead.current;
 const showReturnLatest=cache.detached||cache.recoveryRequired;
 const inReader=(target:EventTarget)=>view.current?.contains(target as Node);
 return <section className="task-conversation" data-task-conversation={taskId}
  onWheelCapture={event=>{
   if(!event.deltaY||event.ctrlKey||!inReader(event.target))return;
   const direction=event.deltaY<0?'before':'after', previous=lastWheel.current;
   lastWheel.current={at:event.timeStamp,direction};
   if(direction==='after')deliberateUp.current=false;
   else if(previous.direction!==direction||event.timeStamp-previous.at>wheelIdleMs)deliberateUp.current=!request.current;
   readEdge(direction,deliberateUp.current);
  }}
  onTouchStartCapture={event=>{touchStartY.current=inReader(event.target)&&event.touches.length===1?event.touches[0].clientY:undefined;}}
  onTouchMoveCapture={event=>{
   const start=touchStartY.current;
   if(start===undefined||event.touches.length!==1)return;
   const delta=event.touches[0].clientY-start;
   if(Math.abs(delta)>8){
    touchStartY.current=undefined;deliberateUp.current=delta>0&&!request.current;
    readEdge(delta>0?'before':'after',deliberateUp.current);
   }
  }}
  onKeyDownCapture={event=>{
   const target=event.target;
   const message=target instanceof HTMLElement&&target.hasAttribute('data-conversation-message')&&inReader(target);
   if(event.repeat||target!==view.current&&!message)return;
   if(['ArrowUp','PageUp','Home'].includes(event.key)||event.key===' '&&event.shiftKey){
    deliberateUp.current=!request.current;readEdge('before',deliberateUp.current);
   }
   if(['ArrowDown','PageDown','End'].includes(event.key)||event.key===' '&&!event.shiftKey){deliberateUp.current=false;readEdge('after');}
  }}>
  <header className="task-conversation-toolbar"><span>{details?'事项详情':'事项对话'}</span>
   <button type="button" onClick={()=>{
    if(!details){saveAnchor();cancelRead();}
    else{pendingAnchor.current=cache.anchor??{bottom:true,offset:0};retry(n=>n+1);}
    failedVersion.current=undefined;cache.details=!details;bump();
   }}>{details?'返回对话':'事项详情'}</button>
  </header>
  {details?<div className="task-conversation-info"><h2>{taskName(task).text}</h2>
   {detailNotice&&<p role="status">{detailNotice} <button type="button" onClick={refreshTask}>重试</button></p>}
   {cache.waiting&&<div className="task-waiting">
    {cache.waiting.state!=='waiting'&&<p className="task-waiting-status">{
     {paused:'等待已暂停',ready:'等待条件已齐',queued:'续办已安排',uncertain:'续办结果待核对'}[cache.waiting.state]}</p>}
    {!!cache.waiting.items.length&&<ul aria-label="等待的事项">{cache.waiting.items.map(item=><li key={item.taskId}>
     <Clock3 size={15} aria-label="等待"/>
     <span>{item.visible&&onOpenTask?<button type="button" onClick={event=>onOpenTask(item.taskId,event.currentTarget)}>{item.title}</button>:<strong>{item.title}</strong>}
     <span className="task-waiting-condition"> · {item.condition}{item.reviewPending?' · 待核对':''}</span></span>
    </li>)}</ul>}
   </div>}
   <h3>事项内容</h3><p>{task.goal??'暂无事项内容'}</p>
   <h3>笔记</h3><p>{task.notes||'暂无笔记'}</p>
   <h3>Worker</h3>{task.workers.length?<ul className="task-detail-workers" role="list">{task.workers.map((worker,index)=>{
    const label='Worker '+(index+1);
    const [latest,...earlier]=worker.assignments?.slice().reverse()??[];
    const status=workerStatus(task,worker,connected&&detailVerified);
    const indicator=status==='运行中'
     ?<span className="task-worker-status task-worker-running" role="img" aria-label={status} title={status}><TaskRunningIcon/></span>
     :<span className={status==='已完成'?'task-worker-status sr-only':'task-worker-status'}>{status}</span>;
    return <li key={worker.id}><span className="task-worker-heading">{label}</span>
     {latest||worker.workTitle?<ol className="task-worker-timeline" role="list" aria-label={label+' 分工，最新在前'}>
      <li aria-current="true"><strong>{latest?.title??worker.workTitle}</strong>{indicator}</li>
      {earlier.map(({messageId,title})=><li key={messageId}>{title}</li>)}
     </ol>:<span>暂无工作标题{indicator}</span>}
    </li>;
   })}</ul>:<p>暂无 Worker</p>}
  </div>:<>
   {(canContinueBefore||showReturnLatest)&&<div className="task-conversation-history">
    {canContinueBefore&&<button type="button" ref={bindHistoryAction} aria-disabled={busy||!connected} onClick={()=>{if(!busy)scan('before');}}>继续查找</button>}
    {showReturnLatest&&<button type="button" disabled={busy&&!paging||!connected} onClick={()=>scan('latest')}>返回最新</button>}
   </div>}
   {historyNotice&&<div className="task-history-notice" role="status">{historyNotice} {failedRead.current&&<button type="button" ref={bindHistoryAction} disabled={busy||!connected} onClick={()=>{if(failedRead.current)scan(failedRead.current.mode,failedRead.current.target);}}>重试</button>}</div>}
   {paging&&!!messages.length&&<p className="task-history-notice" role="status">{reading==='before'?'正在读取更早消息…':'正在读取较新消息…'}</p>}
   {!messages.length&&<p className="task-history-empty" role="status">{busy?'正在读取事项消息…':cache.before?'这段历史暂无匹配。':connected?'暂无可确认归属的消息。':'连接恢复后可读取事项消息。'}</p>}
   {render({messages,artifacts:[...artifactMap.values()]},view,locate,task,refreshTask,onScroll,positionRows)}
  </>}
 </section>;
}
