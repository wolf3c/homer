import type {DatabaseSync} from 'node:sqlite';

export type WaitingInput = {nextStep:string;dependencies:{taskId:string;condition:string}[]};
export type WaitingEvidence = {taskId:string;reviewedMessageId:string;messageId?:string|null};
export type Waiting = Omit<WaitingInput,'dependencies'> & {
 id:string; taskVersion:number; sourceRequestId:string; dispatchOperationKey?:string;
 dependencies:(WaitingInput['dependencies'][number]&{reviewedThroughSeq:number;confirmedMessageId?:string})[];
};
type ReportReference = {taskId:string;taskVersion:number;messageId:string;workerId:string;seq:number};
type WaitingTask = {id:string;title:string;headVersion:number;state:'open'|'paused';historyState:'visible'|'archived';waitingJson:string|null};
type Dispatch = Record<string,unknown> & {operationKey:string;state:'queued'|'sent'|'uncertain'|'not_sent'};
const visibleOpen="state='open' AND historyState='visible' AND waitingJson IS NOT NULL";
// A confirmation is a reference to the same original body exposed by worker_read.
const report = `FROM agent_messages m
 JOIN runs r ON r.id=m.senderRunId AND r.taskId=m.taskId AND r.version=m.taskVersion
 JOIN operations o ON o.id=m.operationKey AND o.scopeId=m.taskId
 WHERE m.taskId=? AND m.taskVersion=? AND m.kind='worker_reply' AND m.senderAgentId='host'
 AND m.recipientAgentId=(SELECT value FROM meta WHERE key='mainAgentId')
 AND o.actorAgentId='host' AND o.kind='worker_return' AND o.state='confirmed'
 AND json_extract(o.responseJson,'$.messageId')=m.id
 AND json_extract(m.payloadJson,'$.runId')=r.id AND json_extract(m.payloadJson,'$.workerId')=r.workerId
 AND json_extract(m.payloadJson,'$.epoch')=m.senderEpoch AND m.senderEpoch BETWEEN 0 AND r.epoch
`;
const nonempty=(value:unknown)=>typeof value==='string'&&!!value.trim();
const refs='SELECT m.taskId,m.taskVersion,m.id AS messageId,r.workerId,m.seq ';

export function waitingTask(db:DatabaseSync,taskId:string){
 return db.prepare('SELECT id,title,headVersion,state,historyState,waitingJson FROM tasks WHERE id=?').get(taskId) as WaitingTask|undefined;
}
export function currentWaiting(task:WaitingTask|undefined){
 if(!task?.waitingJson)return null;
 const waiting=JSON.parse(task.waitingJson) as Waiting;
 return waiting.taskVersion===task.headVersion?waiting:null;
}
export function waitingTasks(db:DatabaseSync,prerequisite?:string){
 return db.prepare(`SELECT id,title,headVersion,state,historyState,waitingJson FROM tasks WHERE ${visibleOpen}
 ${prerequisite===undefined?'':"AND (id=? OR EXISTS (SELECT 1 FROM json_each(waitingJson,'$.dependencies') d WHERE json_extract(d.value,'$.taskId')=?))"} ORDER BY id`)
   .all(...(prerequisite===undefined?[]:[prerequisite,prerequisite])) as WaitingTask[];
}
export function dependencyEvidence(db:DatabaseSync,waiting:Waiting){
 return waiting.dependencies.map(({taskId,reviewedThroughSeq,confirmedMessageId})=>{
  const task=waitingTask(db,taskId);
  if(!task)throw Error('task_not_found');
  const args=[task.id,task.headVersion] as const;
  const nextReport=db.prepare(refs+report+' AND m.seq>? ORDER BY m.seq LIMIT 1').get(...args,reviewedThroughSeq) as ReportReference|undefined;
  const confirmation=task.historyState==='visible'&&confirmedMessageId
    ? db.prepare(refs+report+' AND m.id=? AND m.seq<=?').get(...args,confirmedMessageId,reviewedThroughSeq) as ReportReference|undefined
    : undefined;
  return {taskId,title:task.title,taskVersion:task.headVersion,state:task.state,historyState:task.historyState,
   nextReport:nextReport??null,confirmation:confirmation&&canConfirmReport(db,confirmation.messageId)?confirmation:null};
 });
}
export function canConfirmReport(db:DatabaseSync,messageId:string){
 return nonempty(db.prepare("SELECT json_extract(payloadJson,'$.text') text FROM agent_messages WHERE id=?").get(messageId)?.text);
}
export function waitingDispatch(db:DatabaseSync,key:string):Dispatch {
 const row=db.prepare(`SELECT o.state operationState,o.responseJson,o.scopeId,m.id messageId,m.taskId,m.taskVersion,r.workerId,r.id runId,r.status,r.phase,r.checkpointJson,r.stopRequestedAt,a.state receipt,a.offeredRunId,a.offeredTurnId
  FROM operations o LEFT JOIN agent_messages m ON m.operationKey=o.id AND m.kind='worker_input'
  LEFT JOIN runs r ON r.id=m.targetRunId LEFT JOIN agent_receipts a ON a.messageId=m.id AND a.recipientAgentId=m.recipientAgentId
  WHERE o.id=? AND o.kind IN ('worker_message','worker_open')`).get(key);
 const response=JSON.parse(String(row?.responseJson??'{}')) as Record<string,unknown>;
 if(!row||row.operationState!=='confirmed'||response.operationKey!==key||typeof response.waitingId!=='string'||
    response.taskId!==row.scopeId||response.taskId!==row.taskId||response.version!==row.taskVersion||response.runId!==row.runId||
    response.workerId!==row.workerId||response.messageId!==row.messageId)
  return {operationKey:key,state:'uncertain'};
 const state=(row.receipt==='received'||row.receipt==='processed')&&row.offeredRunId===row.runId&&typeof row.offeredTurnId==='string'?'sent'
  :row.receipt==='pending'&&row.status==='queued'||row.receipt==='offered'&&row.phase==='starting'?'queued'
  :row?.receipt==='rejected'&&row?.offeredTurnId===null&&row?.phase==='ended'&&JSON.parse(String(row.checkpointJson??'{}')).waitingNotSent===1?'not_sent'
  :'uncertain';
 return {...response,operationKey:key,state,...(row?.stopRequestedAt==null?{}:{stopRequested:true})};
}
export function waitingProjection(db:DatabaseSync,taskId:string){
 const task=waitingTask(db,taskId),waiting=currentWaiting(task);
 if(!waiting||!task)return null;
 const evidence=dependencyEvidence(db,waiting);
 const dispatch=waiting.dispatchOperationKey?waitingDispatch(db,waiting.dispatchOperationKey):undefined;
 return {waitingId:waiting.id,waitingTask:{taskId,title:task.title,version:task.headVersion,state:task.state},nextStep:waiting.nextStep,
  dependencies:waiting.dependencies.map(({condition},i)=>({...evidence[i]!,requiredCondition:condition})),
  ...(dispatch?{dispatchReceipt:dispatch}:{})};
}
export type WaitingProjection=NonNullable<ReturnType<typeof waitingProjection>>;
