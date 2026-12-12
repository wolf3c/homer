import {useEffect,useEffectEvent,useId,useLayoutEffect,useMemo,useRef,useState} from 'react';
import {ArchiveIcon,ListTodoIcon,ChevronRightIcon,BotIcon,MessageCirclePlus} from 'lucide-react';
import {Collapsible} from '@base-ui/react/collapsible';
import type {QueueReceipts,TaskArchiveRequestReceipt,TaskArchiveStatus,WebState} from '../src/web-contract';
import type {OverviewTask,TaskDetail,TaskOverview} from '../src/task-overview';
import type {TaskReference} from '../src/web-history';
import {connectionFetch} from './web-connection-client';
import {queuePost,queueStorage,saveQueueStorage} from './queue-operations';
import {taskName} from '../src/task-presentation';
import {cn} from './vendor/task-status/utils';
import {useTaskStatusData} from './task-status-data';
import {Popover,PopoverTrigger,PopoverContent} from './vendor/task-status/popover';
import {ghostButton} from './vendor/task-status/surfaces';
import {createPortal} from 'react-dom';
import './vendor/task-status/components.css';
import {TaskRunningIcon} from './task-running-icon';
import './task-status.css';
import emptyNotebook from './task-status-empty.webp';
function archiveReason(reason:string){
 switch(reason){
  case 'interaction_unresolved':return '仍有待答问题或待审批操作。';
  case 'run_not_closed':return 'Worker 执行尚未结束。';
  case 'operation_unresolved':
  case 'worker_effect_unconfirmed':
  case 'main_effect_unconfirmed':return '仍有操作结果待确认。';
  case 'archive_source_unavailable':return '暂时无法核实归档复核所需的原委托。';
  case 'archive_review_skill_unavailable':return '归档复核 Skill 暂不可用。';
  case 'main_engine_unavailable':return 'Homer 暂不可用。';
  default:return '仍有事项记录待处理。';
 }
}
function animateArchiveIcon(button:HTMLButtonElement){
 const icon=button.querySelector('svg');
 if(!icon?.animate||window.matchMedia('(prefers-reduced-motion: reduce)').matches)return;
 const source=icon.getBoundingClientRect();
 const target=document.querySelector('.preview-main-panel .composer')?.getBoundingClientRect();
 const viewport=window.visualViewport;
 const left=viewport?.offsetLeft??0,top=viewport?.offsetTop??0;
 const width=viewport?.width??document.documentElement.clientWidth;
 const height=viewport?.height??document.documentElement.clientHeight;
 const x=source.left+source.width/2,y=source.top+source.height/2;
 const clamp=(value:number,start:number,size:number)=>Math.max(start+16,Math.min(start+size-16,value));
 const hasTarget=target&&target.width>0&&target.height>0;
 const dx=clamp(hasTarget?target.left+target.width*.62:x-140,left,width)-x;
 const dy=clamp(hasTarget?target.top+8:y+106,top,height)-y;
 const copy=icon.cloneNode(true) as SVGSVGElement;
 copy.classList.add('task-archive-flight');
 Object.assign(copy.style,{left:source.left+'px',top:source.top+'px',width:source.width+'px',height:source.height+'px',color:getComputedStyle(icon).color});
 const transform=(progress:number)=>`translate(${dx*progress}px, ${dy*progress}px) scale(${1-.3*progress})`;
 const flight=copy.animate([
  {transform:transform(0),opacity:1},
  {transform:transform(.75),opacity:1,offset:.75},
  {transform:transform(1),opacity:0},
 ],{duration:240,easing:'linear',fill:'forwards'});
 const hideSource=icon.animate({opacity:[0,0]},{duration:240,fill:'both'});
 const finish=()=>{copy.remove();hideSource.cancel();};
 void flight.finished.then(finish,finish);
 document.body.append(copy);
}
function TaskStatusRow({label,workerCount,running,archived,active,onReference,onOpen,archive}:{
 label:string;workerCount:number;running:boolean;archived:boolean;active:boolean;onReference?:()=>void;onOpen?:(trigger:HTMLElement)=>void;
 archive?:{reason:string|null;pending:boolean;activate:(button:HTMLButtonElement)=>void};
}){
 const archiveReasonId=useId();
 const Row=onOpen?'button':'div';
 const openProps=onOpen?{
  type:'button' as const,
  'aria-label':label,
  'aria-current':active?true:undefined,
  'aria-description':[running?'运行中':'',workerCount>0?workerCount+' 个 Worker':''].filter(Boolean).join('，')||undefined,
  onClick:(event:React.MouseEvent<HTMLElement>)=>onOpen(event.currentTarget),
 }:{};
 return <div className="status-task-entry" data-reference={onReference?'available':undefined} data-workers={workerCount>0?'present':undefined} data-top-action={running||archive?'present':undefined}>
 <Row data-slot="task-status-row" data-item-row="true" className="status-task-row" title={label} {...openProps}>
  <span className={onOpen||!archived?'status-task-title status-task-title-truncated':'status-task-title'}>{label}</span>
  {running&&<span className="status-task-running" role="img" aria-label="运行中" title="运行中">
   <TaskRunningIcon/>
  </span>}
  {workerCount>0&&<span className="status-task-workers" role="img" aria-label={workerCount+' 个 Worker'} title={workerCount+' 个 Worker'}><BotIcon size={16} aria-hidden="true"/>{workerCount}</span>}
 </Row>
 {archive&&<button type="button" className="status-task-archive" aria-label={(archive.pending?'正在归档：':'归档事项：')+label}
  title={archive.reason??(archive.pending?'正在归档…':'归档事项')} disabled={!!archive.reason&&!archive.pending}
  aria-disabled={archive.pending||undefined} aria-describedby={archive.reason?archiveReasonId:undefined} onClick={event=>archive.activate(event.currentTarget)}><ArchiveIcon size={16} aria-hidden/></button>}
 {archive?.reason&&<span id={archiveReasonId} className="sr-only">{archive.reason}</span>}
 {onReference&&<button type="button" className="status-task-reference" aria-label={'引用事项：'+label} title="引用到对话" onClick={onReference}><MessageCirclePlus size={16} aria-hidden/></button>}
 </div>;
}
type TaskLocation={taskId:string;threadId:string;readEpoch?:string};
type ListProps={activeTaskId?:string;connected:boolean;refreshKey:unknown;running?:ReadonlySet<string>;onReference?:(value:TaskReference)=>void;location?:TaskLocation;onLocated?:()=>void;onOpen?:(task:OverviewTask,trigger:HTMLElement)=>void};
type TaskRead=ReturnType<typeof useTaskStatusData>;
type ArchivePending={revision:number;operationId:string};
type ArchiveRowState={revision:number;state:TaskArchiveStatus['state']};
function currentArchiveState(task:OverviewTask,states:ReadonlyMap<string,ArchiveRowState>|undefined){
 const match=states?.get(task.id);return match?.revision===task.revision?match.state:undefined;
}
const archiveActive=(state:TaskArchiveStatus['state']|undefined)=>state==='queued'||state==='offered'||state==='received'||state==='uncertain'||state==='archived';
const archiveFeedback:Partial<Record<TaskArchiveStatus['state'],string>>={
 absent:'归档请求尚未确认，可再次点击核对。',uncertain:'归档结果待核对。',
 not_archived:'已处理，未归档。',failed:'归档请求未完成。',
};
function TaskSection({archived,activeTaskId,connected,read,tasks,tail,running,onReference,onOpen,onArchive,archiving,archiveStates,showEmpty}:{
 archived:boolean;activeTaskId?:string;connected:boolean;read:TaskRead;tasks:OverviewTask[];tail:React.RefObject<HTMLDivElement|null>;
 running?:ReadonlySet<string>;onReference?:ListProps['onReference'];onOpen?:ListProps['onOpen'];
 onArchive?:(task:OverviewTask,button:HTMLButtonElement)=>void;archiving?:ReadonlySet<string>;archiveStates?:ReadonlyMap<string,ArchiveRowState>;showEmpty?:boolean;
}){
 const {notice,stale}=read;
 return <section tabIndex={-1} aria-label={archived?'已归档事项':'当前事项'}>
  {showEmpty&&<div className="status-empty">
   <img src={emptyNotebook} alt="" width={219} height={118}/>
   <h2>暂无事项</h2>
   <p>在对话里告诉荷马你想办的事。</p>
  </div>}
  <div className="flex flex-col gap-1">{tasks.map(task=>{
   const title=taskName(task).text;
   const archiveState=currentArchiveState(task,archiveStates);
   const executing=!archived&&connected&&(running?running.has(task.id):!stale&&task.hasExecutingWorker===true);
   const archive=onArchive&&!archived&&!stale&&!executing&&task.archiveBlocker!==undefined?{
    reason:task.archiveBlocker?archiveReason(task.archiveBlocker):null,pending:archiving?.has(task.id)===true||archiveActive(archiveState),activate:(button:HTMLButtonElement)=>onArchive(task,button),
   }:undefined;
   return <section key={task.id} id={'task-'+encodeURIComponent(task.id)} data-todo-id={task.id} aria-label={title} tabIndex={-1}>
    <TaskStatusRow label={title} workerCount={task.workers.length} running={executing} archived={archived} active={task.id===activeTaskId} archive={archive} onOpen={onOpen?trigger=>onOpen(task,trigger):undefined}
     onReference={onReference&&!stale?()=>onReference({taskId:task.id,version:task.headVersion,title}):undefined}/>
    {!archived&&archiveState&&archiveFeedback[archiveState]&&<p className="status-archive-notice" role="status">{archiveFeedback[archiveState]}</p>}
    {archived&&task.archiveReviewIssue&&<p className="status-archive-notice" role="status">{task.archiveReviewIssue==='failed'?'归档复核失败，事项已归档。':'归档复核结果待确认。'}</p>}
   </section>;
  })}</div>
  <div ref={tail} className="status-list-tail" aria-hidden="true"/>
  <p className="status-list-notice" role="status">{notice==='refresh'
   ?tasks.length?'显示上次记录。':archived?'暂时无法显示已归档事项。':'暂时无法显示事项。'
   :notice==='append'?'更多事项暂未加载。':''}</p>
 </section>;
}

function TaskList({activeTaskId,connected,refreshKey,running,onReference,onOpen,location,onLocated,archiveScope,archiveOwner,archiveQueueVersion,recentEpoch,overviewRevision}:ListProps&{archiveScope?:{threadId:string;readEpoch:string};archiveOwner?:string;archiveQueueVersion?:string;recentEpoch?:string;overviewRevision?:number}){
 const [archived,setArchived]=useState(false);
 const list=useRef<HTMLDivElement>(null);
 const beforeArchive=useRef<ReturnType<typeof readAnchor>>(null);
 const archiveGroup=useRef<HTMLDivElement>(null),archiveToggle=useRef<HTMLButtonElement>(null);
 const currentTail=useRef<HTMLDivElement>(null),archiveTail=useRef<HTMLDivElement>(null);
 const anchor=useRef<ReturnType<typeof readAnchor>>(null);
 const [target,setTarget]=useState<{taskId:string;view:'visible'|'archived';data:TaskOverview}|null>(null);
 const [locationError,setLocationError]=useState(false);
 const locationAnchor=useRef<ReturnType<typeof readAnchor>>(null);
 const locateFocus=useRef<string|undefined>(undefined);
 const archiveRequests=useRef(new Set<string>());
 const [archiving,setArchiving]=useState<ReadonlySet<string>>(()=>new Set());
 const [archiveRefresh,setArchiveRefresh]=useState(0);
 const archiveKey=archiveScope&&archiveOwner?'homer-archive:'+archiveOwner+':'+archiveScope.threadId:undefined;
 const [archiveStates,setArchiveStates]=useState<ReadonlyMap<string,ArchiveRowState>>(()=>new Map());
 const uncertainArchiveRequests=useRef(new Map<string,ArchivePending>(archiveKey?queueStorage<[string,ArchivePending][]>(archiveKey):undefined));
 const persistArchives=()=>{if(archiveKey)saveQueueStorage(archiveKey,[...uncertainArchiveRequests.current]);};
 const archiveThread=archiveScope?.threadId,archiveEpoch=archiveScope?.readEpoch;
 useEffect(()=>{
  if(!archiveKey||!connected||!archiveThread||!archiveEpoch)return;
  const pending=[...uncertainArchiveRequests.current].filter(([id])=>!archiveRequests.current.has(id));
  if(!pending.length)return;
  const controller=new AbortController();
  void Promise.all(Array.from({length:Math.ceil(pending.length/80)},(_,i)=>{
   const batch=pending.slice(i*80,(i+1)*80);
   return queuePost<QueueReceipts>('/api/history/receipts',{requestIds:[],threadId:archiveThread,readEpoch:archiveEpoch,
    archives:batch.map(([taskId,item])=>({taskId,expectedRevision:item.revision,operationId:item.operationId}))},controller.signal)
    .then(result=>batch.map(([id,item],index)=>({id,item,state:result.archives?.[index]?.state})));
  })).then(results=>{
   if(controller.signal.aborted)return;
   const confirmed=results.flat().filter(row=>row.state&&uncertainArchiveRequests.current.get(row.id)===row.item);
   if(!confirmed.length)return;
   for(const {id,state} of confirmed)if(state==='archived'||state==='failed'||state==='not_archived')uncertainArchiveRequests.current.delete(id);
   persistArchives();
   setArchiveStates(previous=>{
    const next=new Map(previous);
    for(const {id,item,state} of confirmed)next.set(id,{revision:item.revision,state:state!});
    return next;
   });
  }).catch(()=>{});
  return ()=>controller.abort();
 },[archiveKey,archiveThread,archiveEpoch,connected,archiveRefresh,archiveQueueVersion,overviewRevision]);
 const latestOverviewRevision=useRef(0);
 const listRefreshKey=useMemo(()=>({refreshKey,archiveRefresh}),[refreshKey,archiveRefresh]);

 function isVisible(tail:HTMLElement|null){
  const root=list.current;
  if(!root||!tail)return false;
  const clip=root.getBoundingClientRect(),row=tail.getBoundingClientRect();
  return row.height>0&&row.bottom>clip.top&&row.top<clip.bottom;
 }

 function readAnchor(preferArchive=false){
  const root=list.current;
  if(!root)return null;
  const rows=Array.from(root.querySelectorAll<HTMLElement>('[data-todo-id]'));
  const row=(preferArchive&&rows.find(row=>archiveGroup.current?.contains(row)&&isVisible(row)))
   ||(preferArchive&&isVisible(archiveToggle.current)&&archiveToggle.current)
   ||rows.find(isVisible);
  return {id:row?.dataset.todoId,archiveToggle:row===archiveToggle.current,inArchive:!!row&&!!archiveGroup.current?.contains(row),
   top:row?.getBoundingClientRect().top??0,scrollTop:root.scrollTop};
 }

 function restoreAnchor(saved:NonNullable<ReturnType<typeof readAnchor>>,restoreTop=false){
  const root=list.current;
  if(!root)return;
  const row=saved.archiveToggle?archiveToggle.current
   :Array.from(root.querySelectorAll<HTMLElement>('[data-todo-id]')).find(row=>row.dataset.todoId===saved.id&&!!archiveGroup.current?.contains(row)===saved.inArchive);
  if(row&&saved.scrollTop!==0)root.scrollTop+=row.getBoundingClientRect().top-saved.top;
  else if(restoreTop)root.scrollTop=saved.scrollTop;
 }

 function captureAnchor(){
  if(!target&&!anchor.current&&list.current?.scrollTop)anchor.current=readAnchor(archived);
 }

 const current=useTaskStatusData(false,connected,listRefreshKey,()=>{
  const focus=document.activeElement;
  const archiveFocused=focus instanceof HTMLElement&&archiveGroup.current?.contains(focus)&&isVisible(focus);
  return !target&&!archiveFocused&&!(archived&&isVisible(archiveToggle.current))&&isVisible(currentTail.current);
 },captureAnchor,recentEpoch,overviewRevision);
 latestOverviewRevision.current=Math.max(overviewRevision??0,current.data?.revision??0);
 const history=useTaskStatusData(true,connected,listRefreshKey,()=>archived&&!target&&isVisible(archiveTail.current),page=>{
  captureAnchor();
  if(!page.tasks.length&&page.nextCursor===undefined&&archiveGroup.current?.contains(document.activeElement)){
   list.current?.focus({preventScroll:true});
  }
 },undefined,undefined,archived);
 const archiveAvailable=!!history.data?.tasks.length||history.data?.nextCursor!==undefined;
 useLayoutEffect(()=>{if(archived&&!archiveAvailable)setArchived(false);},[archived,archiveAvailable]);
 const wakeCurrent=current.wake,wakeHistory=history.wake;
 const currentReady=!!(current.data||current.failure);

 function focusTask(taskId:string){
  const row=document.getElementById('task-'+encodeURIComponent(taskId));
  if(!row||!list.current?.contains(row))return false;
  row.scrollIntoView({block:'nearest'});
  row.focus({preventScroll:true});
  return true;
 }

 useEffect(()=>{
  if(!location)return;
  setLocationError(false);
  if(connected&&focusTask(location.taskId)){onLocated?.();return;}
  if(!connected){setLocationError(true);onLocated?.();return;}
  if(!currentReady)return;
  const controller=new AbortController();
  const signal=controller.signal;
  async function read<T>(path:string){
   const response=await connectionFetch(path,{signal});
   if(!response.ok)throw Error('task_location_unavailable');
   return await response.json() as T;
  }
  const timeout=setTimeout(()=>controller.abort('task_location_timeout'),15000);
  void(async()=>{
   try{
    const taskId=location.taskId;
    let data:TaskOverview;
    if(recentEpoch){
     data=await read<TaskOverview>('/api/tasks/list/around/'+encodeURIComponent(taskId));
     if(data.readEpoch!==recentEpoch||!Number.isSafeInteger(data.revision)||data.revision!<latestOverviewRevision.current)
      throw Error('task_location_unavailable');
    }else{
     const {historyState,creationOrder}=await read<TaskDetail>('/api/tasks/'+encodeURIComponent(taskId)+'/summary');
     if(!historyState||!creationOrder||!Number.isSafeInteger(creationOrder+1))throw Error('task_location_unavailable');
     data=await read<TaskOverview>('/api/tasks/list/'+historyState+'/before/'+(creationOrder+1));
    }
    const view=data.tasks.find(task=>task.id===taskId)?.historyState;
    if(signal.aborted||!view)throw Error('task_location_unavailable');
    if(!target)locationAnchor.current=readAnchor(archived);
    locateFocus.current=taskId;
    setTarget({taskId,view,data});
   }catch{if(!signal.aborted||signal.reason==='task_location_timeout')setLocationError(true);}
   finally{clearTimeout(timeout);if(!signal.aborted||signal.reason==='task_location_timeout')onLocated?.();}
  })();
  return()=>{clearTimeout(timeout);controller.abort();};
 },[connected,currentReady,location,recentEpoch]);

 useLayoutEffect(()=>{
  if(locateFocus.current&&focusTask(locateFocus.current))locateFocus.current=undefined;
  if(!target&&locationAnchor.current){
   restoreAnchor(locationAnchor.current,true);
   locationAnchor.current=null;
  }
 },[target]);

 useLayoutEffect(()=>{
  const root=list.current;
  if(!root)return;
  const observer=new IntersectionObserver(entries=>{
   for(const entry of entries)if(entry.isIntersecting){
    if(entry.target===currentTail.current)wakeCurrent();
    else wakeHistory();
   }
  },{root});
  if(currentTail.current)observer.observe(currentTail.current);
  if(archiveTail.current)observer.observe(archiveTail.current);
  return()=>observer.disconnect();
 },[archived,wakeCurrent,wakeHistory]);

 useLayoutEffect(()=>{
  const saved=anchor.current;anchor.current=null;
  if(saved&&list.current?.scrollTop===saved.scrollTop)restoreAnchor(saved,!!recentEpoch);
  wakeCurrent();
  wakeHistory();
 },[current.data,history.data,current.reading,history.reading,archived,wakeCurrent,wakeHistory,recentEpoch]);

 useLayoutEffect(()=>{
  if(!archived&&beforeArchive.current){
   restoreAnchor(beforeArchive.current,true);
   beforeArchive.current=null;
  }
 },[archived]);

 const visibleTargetId=target?.view==='visible'?target.taskId:undefined;
 useEffect(()=>{
  if(!connected||!visibleTargetId)return;
  const controller=new AbortController();
  void connectionFetch('/api/tasks/'+encodeURIComponent(visibleTargetId)+'/summary',{signal:controller.signal})
   .then(async response=>{
    if(!response.ok)return;
    const detail:TaskDetail=await response.json();
    if(!controller.signal.aborted&&detail.historyState==='archived')
     setTarget(value=>value?.taskId===visibleTargetId&&value.view==='visible'?null:value);
   }).catch(()=>{});
  return()=>controller.abort();
 },[connected,visibleTargetId,overviewRevision,archiveRefresh]);

 async function archiveTask(task:OverviewTask,button:HTMLButtonElement){
  if(!archiveScope||!connected||task.archiveBlocker!==null||archiveRequests.current.has(task.id)||archiveActive(currentArchiveState(task,archiveStates)))return;
  const requests=archiveRequests.current;
  const uncertain=uncertainArchiveRequests.current;
  const previous=uncertain.get(task.id);
  const operationId=previous?.revision===task.revision?previous.operationId:crypto.randomUUID();
  uncertain.set(task.id,{revision:task.revision,operationId});
  persistArchives();
  requests.add(task.id);
  setArchiving(new Set(requests));
  try{animateArchiveIcon(button);}catch{/* Animation is independent of request submission. */}
  try{
   const response=await connectionFetch('/api/tasks/archive-request',{
    method:'POST',headers:{'Content-Type':'application/json'},signal:AbortSignal.timeout(15000),
    body:JSON.stringify({...archiveScope,taskId:task.id,expectedRevision:task.revision,operationId}),
   });
   if(response.ok){
    const result:TaskArchiveRequestReceipt=await response.json();
    if(result.state==='queued'){
     if(archiveKey)setArchiveStates(previous=>new Map(previous).set(task.id,{revision:task.revision,state:'queued'}));
     else uncertain.delete(task.id);
    }
   }else if(response.status<500){
    const failure=await response.json().catch(()=>null);
    if(failure?.error!=='web_receipt_unconfirmed'){
     uncertain.delete(task.id);
     if(archiveKey)setArchiveStates(previous=>new Map(previous).set(task.id,{revision:task.revision,state:'failed'}));
    }
   }
  }catch{/* Keep the original operation ID if the response was lost. */}
  finally{
   requests.delete(task.id);
   persistArchives();
   setArchiving(new Set(requests));
   setArchiveRefresh(value=>value+1);
  }
 }
 const onArchive=archiveScope?archiveTask:undefined;
 const currentTasks=current.data?.tasks??[],archivedTasks=archived?history.data?.tasks??[]:[];
 const currentRevisions=new Map(currentTasks.map(task=>[task.id,task.revision]));
 const archivedRevisions=new Map(archivedTasks.map(task=>[task.id,task.revision]));
 return <div className="status-list" ref={list} role="region" aria-label="事项列表" tabIndex={0}
  data-empty={!target&&current.confirmedEmpty&&history.confirmedEmpty||undefined}
  onFocusCapture={wakeCurrent} onBlurCapture={wakeCurrent} onScroll={wakeCurrent}>
  {locationError&&<p role="status">暂时无法定位所引用的事项。</p>}
  {target?<><button type="button" className={ghostButton+' min-h-11 px-2 text-xs'} onClick={()=>{setTarget(null);list.current?.focus({preventScroll:true});}}>返回事项列表</button>
   <TaskSection activeTaskId={activeTaskId} archived={target.view==='archived'} connected={connected} read={{...current,notice:!connected&&current.notice==='refresh'?'refresh':null,stale:!connected}}
    tasks={target.data.tasks} tail={currentTail}
    running={running} onReference={onReference} onOpen={onOpen} onArchive={onArchive} archiving={archiving} archiveStates={archiveStates}/>
  </>:<>
  <TaskSection activeTaskId={activeTaskId} archived={false} connected={connected} read={current} tail={currentTail} running={running} onReference={onReference} onOpen={onOpen}
   showEmpty={current.confirmedEmpty&&(archiveAvailable||history.confirmedEmpty)} onArchive={onArchive} archiving={archiving} archiveStates={archiveStates} tasks={currentTasks.filter(task=>task.revision>=(archivedRevisions.get(task.id)??-1))}/>
  {!archiveAvailable&&<p className="status-list-notice" role="status">
   {history.notice==='refresh'&&(current.notice!=='refresh'||currentTasks.length>0)?'暂时无法显示已归档事项。':''}
  </p>}
  {archiveAvailable&&<div ref={archiveGroup}>
   <Collapsible.Root open={archived} onOpenChange={value=>{if(value)beforeArchive.current=readAnchor();setArchived(value);}}>
    <Collapsible.Trigger ref={archiveToggle} className={ghostButton+' status-archive-toggle min-h-11 w-full gap-1 px-1.5 text-xs'}>
     已归档<ChevronRightIcon aria-hidden="true" className={cn('size-3',archived&&'rotate-90')}/>
    </Collapsible.Trigger>
    <Collapsible.Panel>{archived&&<TaskSection activeTaskId={activeTaskId} archived connected={connected} read={history} tail={archiveTail} onReference={onReference} onOpen={onOpen}
     tasks={archivedTasks.filter(task=>task.revision>(currentRevisions.get(task.id)??-1))}/>}</Collapsible.Panel>
   </Collapsible.Root>
  </div>}</>}
 </div>;
}
export function TaskStatusPopover({state,activeTaskId,connected,refreshKey,asideContainer,wide,collisionBoundary,pinned,onPinnedChange,previewModal,onBeforeLayoutChange,onReference,onOpen,location,onLocated}:Omit<ListProps,'running'|'onReference'> & {state:WebState;asideContainer:HTMLElement|null;wide:boolean;collisionBoundary?:Element;pinned:boolean;onPinnedChange:(open:boolean)=>void;previewModal:boolean;onBeforeLayoutChange:()=>void;onReference?:(value:TaskReference)=>boolean}){
 const [popupOpen,setPopupOpen]=useState(false);
 const open=wide?pinned:popupOpen&&!previewModal;
 const focusComposer=useRef(false);
 const presentedLocation=useRef<TaskLocation|undefined>(undefined);
 useLayoutEffect(()=>{if(wide||previewModal)setPopupOpen(false);},[wide,previewModal]);
 useLayoutEffect(()=>{setPopupOpen(false);},[state.threadId,state.history?.readEpoch]);
 const scopedLocation=location?.threadId===state.threadId&&location.readEpoch===state.history?.readEpoch?location:undefined;
 const clearLocation=()=>{if(scopedLocation)onLocated?.();};
 const togglePinned=()=>{onBeforeLayoutChange();if(pinned)clearLocation();onPinnedChange(!pinned);};
 const presentLocation=useEffectEvent(()=>{
  if(previewModal)return;
  if(scopedLocation){
   if(!wide)setPopupOpen(true);
   else if(scopedLocation!==presentedLocation.current)onPinnedChange(true);
   else if(!pinned)onLocated?.();
  }
  presentedLocation.current=scopedLocation;
 });
 useLayoutEffect(()=>{presentLocation();},[scopedLocation,wide,previewModal]);
 const running=useMemo(()=>state.runningTaskIds&&new Set(state.runningTaskIds),[state.runningTaskIds]);
 const count=connected?running?.size:undefined;
 const title=count===undefined?(running?'工作状态，运行数量待核实':'工作状态'):count?'工作状态，'+count+' 项事项运行中':'工作状态，无运行中事项';
 const recentEpoch=state.features?.taskRecentOrder===1?state.history?.readEpoch:undefined;
 const content=<TaskList activeTaskId={activeTaskId} key={(state.businessQueue?.owner??'')+':'+state.threadId+':'+(state.history?.readEpoch??'legacy')+':'+(recentEpoch?'recent':'created')}
  connected={connected} refreshKey={state.taskOverviewRevision??refreshKey} recentEpoch={recentEpoch} overviewRevision={state.taskOverviewRevision}
  archiveOwner={state.businessQueue?.owner} archiveQueueVersion={state.businessQueue?.orderVersion}
  archiveScope={state.features?.taskArchive===2&&state.history&&state.threadId?{threadId:state.threadId,readEpoch:state.history.readEpoch}:undefined}
  running={running} onOpen={onOpen&&((task,trigger)=>{if(!wide)setPopupOpen(false);onOpen(task,wide?trigger:document.getElementById('task-status-trigger')??trigger);})} location={scopedLocation} onLocated={onLocated} onReference={onReference&&((ref)=>{
   if(onReference(ref)&&!wide){focusComposer.current=true;setPopupOpen(false);}
  })}/>;
 return <><div className="homer-task-status"><Popover open={!wide&&open} onOpenChange={value=>{if(!wide){if(!value)clearLocation();setPopupOpen(value);}}}><PopoverTrigger asChild>
  <button id="task-status-trigger" type="button" className={ghostButton+' status-entry'} aria-label={title} title={title} aria-expanded={open} aria-controls="task-status-panel" aria-haspopup={wide?undefined:'dialog'} onClick={wide?togglePinned:undefined}>
   <span className="status-entry-icon" aria-hidden="true">
    <ListTodoIcon size={18}/>
    {!!count&&<span className="status-entry-count">{count>99?'99+':count}</span>}
   </span>
  </button>
  </PopoverTrigger>
  {!wide&&<PopoverContent id="task-status-panel" className="homer-task-status status-popover w-[min(24rem,calc(100vw-2rem))] rounded-2xl p-3 shadow-none motion-reduce:animate-none" align="end" side="bottom" sideOffset={12} collisionPadding={12}
   collisionBoundary={collisionBoundary} style={collisionBoundary?{maxWidth:'var(--radix-popover-content-available-width)'}:undefined}
   aria-label="工作状态卡片" aria-describedby={undefined} onEscapeKeyDown={event=>event.stopPropagation()} onCloseAutoFocus={event=>{if(focusComposer.current||previewModal){focusComposer.current=false;event.preventDefault();}}}>{content}</PopoverContent>}
 </Popover></div>
 {wide&&pinned&&asideContainer&&createPortal(<aside id="task-status-panel" className="homer-task-status status-aside" aria-label="工作状态卡片">{content}</aside>,asideContainer)}</>;
}
