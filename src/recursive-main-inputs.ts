import {replaceConversationReferences} from './conversation-message-tasks.js';
import type {AttachmentRef} from './media-store.js';
import {webScreenshotIds} from './preview-reference.js';
import { createHash, randomUUID } from 'node:crypto';
import {validatePreviewIntent} from './user-intent.js';
import {mainInputProcessingSql} from './main-process.js';
import type { AgentMessage, RecursiveTasks } from './recursive-tasks.js';
import {quoteContent} from './message-quote.js';
import { recursiveHash } from './recursive-tasks.js';
import {scheduleMessageBody} from './schedule-reference.js';
import type {ScheduleDelivery} from './schedules.js';
import { matchesLegacyTaskHash, conversationInput, encodeConversationReferences, type ConversationHistory, type ConversationInput, type ConversationAcceptance, type ConversationReceipt, type ConversationMessage } from './web-history.js';
// The canonical text already binds the schedule ID and label. The separate
// display field must not change hashes that older hosts use to claim the queue.
function withoutQuoteDisplay<T extends Pick<ConversationInput,'quote'|'quotes'>>(input:T){
 return {...input,...(input.quote?{quote:quoteContent(input.quote)}:{}),...(input.quotes?{quotes:input.quotes.map(quoteContent)}:{})};
}
function inputHash({scheduleReference:_reference,skills,...input}:ConversationInput){return recursiveHash(withoutQuoteDisplay({...input,...(skills?.length?{skills}:{})}));}
type InterruptTarget = {
  generationId: string;
  messageId: string;
};
type InputPayload = {
  requestId: string;
  source: string;
  inputHash: string;
  inputRevision: number;
  pairedOffice?:true;
  queueOrder?: number;
  interrupt?: InterruptTarget;
  interruptState?: 'requested' | 'confirmed' | 'failed' | 'uncertain';
  terminal?: 'completed' | 'failed' | 'interrupted' | 'cancelled' | 'uncertain';
};
type Row = {
  kind:string;
  taskId:string|null;
  taskVersion:number|null;
  senderAgentId:string;
  senderRunId:string|null;
  id: string;
  seq: number;
  payloadJson: string;
  receiptState: string;
  revision: number;
  offeredTurnId: string | null;
  replyId: string;
  threadId: string;
  detailsJson: string | null;
  hasRequest: number;
  hasOriginal?:number;
  businessMember?:number;
};
const workerSource = `LEFT JOIN operations o ON o.id=m.operationKey`;
const mainThread = "(SELECT value FROM meta WHERE key='mainThread')";
const inputRows = `SELECT m.id,m.seq,m.kind,m.taskId,m.taskVersion,m.senderAgentId,m.senderRunId,
  CASE WHEN m.kind='user_input' THEN m.payloadJson ELSE '{}' END payloadJson,
  r.state AS receiptState,r.revision,r.offeredTurnId,i.replyId,CASE WHEN m.kind='user_input' THEN i.threadId WHEN m.kind='scheduled_message' THEN json_extract(m.payloadJson,'$.threadId') ELSE ${mainThread} END threadId,o.detailsJson,
  (m.kind='user_input' AND EXISTS(SELECT 1 FROM requests q WHERE q.id=json_extract(m.payloadJson,'$.requestId'))) AS hasRequest
  FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id
  LEFT JOIN conversation_inputs i ON i.requestId=CASE WHEN m.kind='user_input' THEN json_extract(m.payloadJson,'$.requestId') END
  ${workerSource}`;
const recoveryRows = `FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id
  ${workerSource}
  WHERE m.recipientAgentId=? AND ${mainThread}=? AND m.senderAgentId='host' AND m.kind NOT IN ('user_input','scheduled_message') AND m.targetRunId IS NULL
    AND r.state IN ('received','uncertain')
    AND EXISTS(SELECT 1 FROM meta p,json_each(p.value,'$.sourceMessageIds') source
      WHERE p.key GLOB 'publicMainNode:v1:*' AND json_extract(p.value,'$.threadId')=${mainThread}
        AND json_extract(p.value,'$.sourceKind')='worker' AND json_extract(p.value,'$.state')='worked'
        AND json_extract(p.value,'$.status') IN ('failed','interrupted','unknown') AND source.value=m.id)`;
export const INPUT_ID_BATCH_LIMIT=160;

export type SubmittedImage=AttachmentRef & {sources:number[]};
export type QueuedInput = {
  origin:'user';
  messageId: string;
  seq: number;
  revision: number;
  inputRevision: number;
  pairedOffice?:true;
  input: ConversationInput;
  replyId: string;
  state: 'queued' | 'processing' | 'completed' | 'failed' | 'interrupted' | 'cancelled' | 'uncertain';
  source: string;
  editable?:boolean;
  preparation?:'ready'|'preparing'|'failed';
  generationId?: string;
  interruptState?: InputPayload['interruptState'];
  interruptTarget?: InterruptTarget;
};
export type WorkerInput={origin:'worker';messageId:string;seq:number;revision:number;state:QueuedInput['state'];source:string;editable:false;kind:string;taskId:string|null;taskVersion:number|null;senderAgentId:string;runId:string|null;payload:unknown;text:string;};
export type ScheduledInput=Omit<WorkerInput,'origin'|'source'>&{origin:'scheduled';source:'scheduled'};
export type InternalInput=WorkerInput|ScheduledInput;
export type MainInput=QueuedInput|InternalInput;
export const MAIN_INBOX_CAPACITY={backgroundMessages:512,messages:1024,backgroundBytes:4*1024*1024,bytes:8*1024*1024};
export type MainInputLifecycle = {
  // Runs inside the claim transaction after the exact revision is fenced.
  // Only claim adopts the actual revision; enqueue merely records its source.
  claim(input: ConversationInput, threadId: string, source?: string): void;
  readiness?(input:ConversationInput,source?:string):'ready'|'preparing'|'failed';
  accepted?(input:ConversationInput,threadId:string):void;
  edited?(input:ConversationInput,threadId:string):void;
  cancelled?(requestId:string):void;
  mutation?(scope:QueueScope):void;
};
export type QueueScope={threadId?:string;readEpoch?:string};
export type QueueChange=QueueScope&{requestId:string;operationId:string;expectedRevision:number};
export type QueueMove=(QueueChange&{beforeRequestId:string|null;view?:never}|{messageId:string;requestId?:never;operationId:string;expectedRevision:number;beforeMessageId:string|null;view?:'business'})&{threadId:string;readEpoch:string;expectedOrderVersion:string};
export type DispatchInput=QueuedInput&{movable:boolean;position?:number;segmentStartRequestId?:string;nextRequestId?:string|null;moveUpBeforeRequestId?:string;moveDownBeforeRequestId?:string|null};
export type MainDispatchInput=MainInput&{movable:boolean;position?:number;firstMessageId?:string;nextMessageId?:string|null;previousMessageId?:string;moveDownBeforeMessageId?:string|null;receiptState?:'pending'|'offered'|'received'|'uncertain';unavailable?:true};
export type QueueOperationResult={requestId?:string;state:string;revision:number;inputRevision?:number;action?:'move';messageId?:string;orderVersion?:string;changed?:{requestId?:string;messageId?:string;revision:number}[];noOp?:true};
const rank="coalesce(CASE WHEN m.kind='user_input' THEN json_extract(m.payloadJson,'$.queueOrder') ELSE json_extract(o.detailsJson,'$.mainQueueOrder') END,m.seq)";
const dispatchOrder=rank+',m.seq';
const activeUserSource="coalesce(json_extract(m.payloadJson,'$.source'),'')<>'first_launch'";
const hasOriginal=`EXISTS(SELECT 1 FROM conversation_messages c WHERE c.requestId=i.requestId AND c.threadId=i.threadId
  AND c.role='user' AND c.audience='user' AND c.revokedAt IS NULL AND NOT EXISTS(SELECT 1 FROM conversation_messages other
    WHERE other.threadId=c.threadId AND other.requestId=c.requestId AND other.role='user' AND other.id<>c.id))`;
const taskVersionInMain=`EXISTS(SELECT 1 FROM task_versions v JOIN operations source ON source.id=v.triggerOpId
  WHERE v.taskId=m.taskId AND v.version=m.taskVersion AND source.actorAgentId=m.recipientAgentId
    AND source.state='confirmed' AND json_extract(source.detailsJson,'$.threadId')=${mainThread})`;
// Reading a pending notice requires its original producer scope, not a received turn.
const businessMember=`CASE WHEN o.state='confirmed' AND json_valid(o.detailsJson) AND json_valid(coalesce(o.responseJson,'null'))
 AND json_valid(m.payloadJson) THEN CASE m.kind
 WHEN 'user_input' THEN m.senderAgentId='user:'||m.recipientAgentId AND ${activeUserSource}
   AND o.kind='user_accept' AND o.actorAgentId=m.senderAgentId AND o.scopeId=i.requestId
   AND json_extract(o.responseJson,'$.messageId')=m.id AND json_extract(o.responseJson,'$.replyId')=i.replyId
 WHEN 'scheduled_message' THEN o.actorAgentId='host' AND o.kind='schedule_delivery' AND o.scopeId='scheduled-deliveries'
   AND o.operationId=json_extract(m.payloadJson,'$.deliveryId') AND json_extract(o.responseJson,'$.messageId')=m.id
   AND json_extract(m.payloadJson,'$.instanceId')=m.recipientAgentId AND json_extract(o.detailsJson,'$.threadId')=${mainThread}
 WHEN 'archive_request' THEN o.actorAgentId=m.recipientAgentId AND o.kind='archive_request' AND o.scopeId=m.taskId
   AND json_extract(o.detailsJson,'$.threadId')=${mainThread} AND json_extract(o.responseJson,'$.messageId')=m.id
   AND json_extract(o.responseJson,'$.state')='queued' AND json_type(m.payloadJson,'$.revision')='integer'
   AND EXISTS(SELECT 1 FROM task_versions v WHERE v.taskId=m.taskId AND v.version=m.taskVersion)
 WHEN 'task_archived' THEN o.actorAgentId=m.recipientAgentId AND o.kind='archive_work' AND o.scopeId=m.taskId
   AND json_extract(o.detailsJson,'$.threadId')=${mainThread} AND json_extract(o.responseJson,'$.state')='archived'
   AND json_extract(o.responseJson,'$.taskId')=m.taskId AND json_extract(o.responseJson,'$.version')=m.taskVersion
   AND json_extract(o.responseJson,'$.revision')=json_extract(m.payloadJson,'$.revision')
   AND EXISTS(SELECT 1 FROM task_versions v WHERE v.taskId=m.taskId AND v.version=m.taskVersion)
 WHEN 'waiting_review' THEN o.actorAgentId='host' AND o.kind='waiting_review' AND o.scopeId=m.taskId
   AND json_extract(o.detailsJson,'$.threadId')=${mainThread} AND json_extract(o.responseJson,'$.messageId')=m.id
   AND json_type(m.payloadJson,'$.waitingId')='text'
 WHEN 'worker_reply' THEN o.actorAgentId='host' AND o.kind='worker_return' AND o.scopeId=m.taskId
   AND json_extract(o.responseJson,'$.messageId')=m.id AND ${taskVersionInMain}
   AND EXISTS(SELECT 1 FROM runs w WHERE w.id=m.senderRunId AND w.taskId=m.taskId AND w.version=m.taskVersion
     AND json_extract(m.payloadJson,'$.runId')=w.id AND json_extract(m.payloadJson,'$.epoch')=m.senderEpoch
     AND m.senderEpoch BETWEEN 0 AND w.epoch
     AND (w.sourceRequestId IS NULL OR EXISTS(SELECT 1 FROM conversation_inputs c WHERE c.requestId=w.sourceRequestId AND c.threadId=${mainThread})))
 WHEN 'interaction_required' THEN o.actorAgentId='host' AND o.kind='interaction_notice' AND o.scopeId=m.taskId
   AND ${taskVersionInMain} AND EXISTS(SELECT 1 FROM runs w
     JOIN worker_interactions x ON x.runId=w.id AND x.id=json_extract(m.payloadJson,'$.interactionId')
     WHERE w.id=m.senderRunId AND w.taskId=m.taskId AND w.version=m.taskVersion
       AND o.operationId='interaction:'||x.id AND x.taskVersion=m.taskVersion
       AND x.runEpoch=m.senderEpoch AND m.senderEpoch BETWEEN 0 AND w.epoch
       AND x.threadId=json_extract(m.payloadJson,'$.threadId') AND x.turnId=json_extract(m.payloadJson,'$.turnId')
       AND json_extract(m.payloadJson,'$.runId')=w.id AND json_extract(m.payloadJson,'$.workerId')=w.workerId
       AND (json_extract(x.details,'$.historyThreadId') IS NULL OR json_extract(x.details,'$.historyThreadId')=${mainThread})
       AND (json_extract(x.authority,'$.sourceRequestId') IS NULL OR EXISTS(SELECT 1 FROM conversation_inputs c
         WHERE c.requestId=json_extract(x.authority,'$.sourceRequestId') AND c.threadId=${mainThread})))
 ELSE 0 END ELSE 0 END`;
export class MainInputClaimError extends Error{
  constructor(readonly messageId:string,readonly requestId:string,readonly revision:number,cause:unknown){
    super(cause instanceof Error&&/^[a-z][a-z0-9_]{1,70}$/.test(cause.message)?cause.message:'queue_claim_failed');
  }
}
// A projection and transaction API over the SAME agent_messages/receipts inbox.
// Message body and quotes remain in conversation_messages. No second queue table.
export class MainInputs {
  private readonly pausedActiveMessages:Set<string>;
  private readonly schedulePausedThroughRow:number;
  private restoredInterruptThroughSeq=0;
  constructor(readonly tasks: RecursiveTasks, readonly history: ConversationHistory, private validateQuotes?: (input: ConversationInput) => void, private lifecycle?: MainInputLifecycle, private dispatchPolicy?:{pausedThroughSeq:number;userPausedThroughSeq?:number;pausedThroughProcessSeq?:number;resumeWorkers?:boolean;resumeScheduled?:boolean;schedulePausedThroughRow?:number;legacyScheduleBoundary?:boolean}) {
    if(dispatchPolicy&&[dispatchPolicy.pausedThroughSeq,dispatchPolicy.userPausedThroughSeq??0,dispatchPolicy.pausedThroughProcessSeq??0,dispatchPolicy.schedulePausedThroughRow??0].some(seq=>!Number.isSafeInteger(seq)||seq<0))throw Error('queue_pause_boundary_invalid');
    this.schedulePausedThroughRow=dispatchPolicy?.schedulePausedThroughRow??(dispatchPolicy?.resumeScheduled===false?Number(this.db.prepare('SELECT coalesce(max(rowid),0) n FROM schedules').get()!.n):0);
    this.pausedActiveMessages=new Set(dispatchPolicy?this.db.prepare("SELECT r.messageId FROM agent_receipts r JOIN agent_messages m ON m.id=r.messageId WHERE r.recipientAgentId=? AND m.seq<=? AND r.state IN ('offered','received')").all(this.agent,dispatchPolicy.pausedThroughSeq).map(row=>String(row.messageId)):[]);
  }
  private get store() { return this.tasks.store; }
  private get db() { return this.store.db; }
  private get agent() { return this.store.meta('mainAgentId')!; }
  private admit(bytes:number,background=false){
    const row=this.db.prepare(`SELECT count(*) n,coalesce(sum(length(cast(CASE WHEN m.kind='user_input' THEN coalesce((SELECT text FROM conversation_messages c WHERE c.requestId=json_extract(m.payloadJson,'$.requestId') AND c.role='user'),'') ELSE m.payloadJson END AS BLOB))),0) bytes
      FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id WHERE r.recipientAgentId=?
        AND (r.state IN ('pending','offered','uncertain') OR r.state='received' AND ${mainInputProcessingSql()})`).get(this.agent)!;
    if(Number(row.n)>=(background?MAIN_INBOX_CAPACITY.backgroundMessages:MAIN_INBOX_CAPACITY.messages)||Number(row.bytes)+bytes>(background?MAIN_INBOX_CAPACITY.backgroundBytes:MAIN_INBOX_CAPACITY.bytes))throw Error('main_inbox_capacity');
  }
  // The scheduler owns this transaction; a duplicate must succeed even at capacity.
  enqueueScheduled(delivery:ScheduleDelivery):string{
    const {title:_title,...deliveryIdentity}=delivery;
    const operationId=delivery.deliveryId,hash=recursiveHash(deliveryIdentity);
    const prior=this.db.prepare("SELECT payloadHash,responseJson FROM operations WHERE actorAgentId='host' AND scopeId='scheduled-deliveries' AND operationId=?").get(operationId);
    if(prior){if(prior.payloadHash!==hash)throw Error('schedule_delivery_conflict');return JSON.parse(String(prior.responseJson)).messageId;}
    const threadId=this.store.meta('mainThread');if(!threadId)throw Error('queue_thread_missing');
    const payload=JSON.stringify({...delivery,threadId,instanceId:this.agent});this.admit(Buffer.byteLength(payload),true);
    const key='schedule-delivery:'+operationId,messageId='scheduled-message:'+operationId;
    // Include claims that can return to pending with their original order.
    const first=this.dispatchRows()[0];
    const details={threadId,mainQueueOrder:first?this.order(first)-1:undefined};
    this.db.prepare("INSERT INTO operations(id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson,responseJson) VALUES(?,'host','scheduled-deliveries',?,'schedule_delivery',?,'confirmed',?,?)").run(key,operationId,hash,JSON.stringify(details),JSON.stringify({messageId}));
    this.db.prepare("INSERT INTO agent_messages(id,senderAgentId,recipientAgentId,kind,operationKey,payloadJson) VALUES(?,'host',?,'scheduled_message',?,?)").run(messageId,this.agent,key,payload);
    this.db.prepare("INSERT INTO agent_receipts(messageId,recipientAgentId,state) VALUES(?,?,'pending')").run(messageId,this.agent);
    return messageId;
  }
  private row(requestId: string) { return this.db.prepare(inputRows+" WHERE m.kind='user_input' AND m.recipientAgentId=? AND json_extract(m.payloadJson,'$.requestId')=?").get(this.agent, requestId) as Row | undefined; }
  private payload(row: Row): InputPayload { return JSON.parse(row.payloadJson); }
  confirmedReplyStatus(requestId: string, replyId: string) {
    const row = this.row(requestId);
    if (row?.replyId === replyId && ['received', 'rejected'].includes(row.receiptState))
      return this.payload(row).terminal;
  }
  private rowEditable(row:Row,view?:'business'){
    if(row.receiptState!=='pending'||row.offeredTurnId||row.hasRequest)return false;
    if(view==='business'){
      if(row.kind==='user_input'&&!row.hasOriginal)return false;
      // The producer turn is not the archive notice's own dispatch claim.
      if(row.kind==='task_archived')return true;
    }
    const details=JSON.parse(row.detailsJson??'{}');
    return !details.turnId&&
      !(details.interactionId&&this.db.prepare('SELECT 1 FROM worker_interactions WHERE id=? AND responseUserMessageId=?').get(details.interactionId,this.payload(row).requestId));
  }
  private current(row: Row, message?: ConversationMessage): QueuedInput {
    const p = this.payload(row);
    message ??= this.history.inputs(row.threadId, [p.requestId]).get(p.requestId);
    if (!message) throw Error('queue_input_missing');
    const details = JSON.parse(row.detailsJson ?? '{}');
    const input = conversationInput({ requestId: p.requestId, text: message.text,skills:message.skills,taskReferences:message.taskReferences,scheduleReference:message.scheduleReference,...(message.attachments?{attachments:message.attachments}:{}),...(message.resourceReference?{resourceReference:message.resourceReference}:{}),...(message.resourceReferences?{resourceReferences:message.resourceReferences}:{}), ...(message.quotes ? { quotes: message.quotes } : message.quote ? { quote: message.quote } : {}), ...(details.interactionId ? { interactionId: details.interactionId } : {}) });
    return { origin:'user',messageId: row.id, seq: row.seq, revision: row.revision, inputRevision: p.inputRevision, input, replyId: row.replyId, source: p.source,...(p.pairedOffice?{pairedOffice:true as const}:{}),editable:this.rowEditable(row),...(row.receiptState==='pending'?{preparation:this.preparation(input,p.source)}:{}), state: p.terminal ?? (row.receiptState === 'pending' ? 'queued' : ['offered', 'received'].includes(row.receiptState) ? 'processing' : row.receiptState === 'uncertain' ? 'uncertain' : 'failed'), ...(row.offeredTurnId ? { generationId: row.offeredTurnId } : {}), ...(p.interruptState ? { interruptState: p.interruptState, interruptTarget: p.interrupt } : {}) };
  }
  list(): QueuedInput[] {
    const rows=this.db.prepare(inputRows+" WHERE m.kind='user_input' AND m.recipientAgentId=? ORDER BY m.seq").all(this.agent) as Row[];
    const threads=new Map<string,string[]>();
    for(const row of rows){const ids=threads.get(row.threadId)??[];ids.push(this.payload(row).requestId);threads.set(row.threadId,ids);}
    const messages=new Map([...threads].map(([threadId,ids])=>[threadId,this.history.inputs(threadId,ids)]));
    return rows.map(row=>this.current(row,messages.get(row.threadId)?.get(this.payload(row).requestId)));
  }
  byRequestIds(ids:readonly string[]):QueuedInput[]{
    if(ids.length>INPUT_ID_BATCH_LIMIT)throw Error('input_ids_limit');
    if(!ids.length)return [];
    const rows=this.db.prepare(inputRows+` WHERE m.kind='user_input' AND m.recipientAgentId=? AND json_extract(m.payloadJson,'$.requestId') IN (${ids.map(()=>'?').join(',')}) ORDER BY m.seq`).all(this.agent,...ids) as Row[];
    const threads=new Map<string,string[]>();for(const row of rows){const list=threads.get(row.threadId)??[];list.push(this.payload(row).requestId);threads.set(row.threadId,list);}
    const messages=new Map([...threads].map(([thread,ids])=>[thread,this.history.inputs(thread,ids)]));
    return rows.map(row=>this.current(row,messages.get(row.threadId)?.get(this.payload(row).requestId)));
  }
  activePage(after=0,tolerateMissing=false){
    if(!Number.isSafeInteger(after)||after<0)throw Error('input_cursor_invalid');
    const rows=this.db.prepare(inputRows.replace('FROM agent_messages m','FROM web_active_inputs w CROSS JOIN agent_messages m ON m.id=w.messageId')+" WHERE w.seq>? AND m.kind='user_input' AND m.recipientAgentId=? ORDER BY w.seq LIMIT 81").all(after,this.agent) as Row[];
    const items=rows.slice(0,80).flatMap(row=>{
      try{return [this.current(row)];}
      catch(error){if(!tolerateMissing||!(error instanceof Error)||error.message!=='queue_input_missing')throw error;return [];}
    });
    return {items,after:rows.length>80?rows[79]!.seq:null};
  }
  private order(row:Row){return row.kind==='user_input'?this.payload(row).queueOrder??row.seq:JSON.parse(row.detailsJson??'{}').mainQueueOrder??row.seq;}
  private workerCurrent(row:Row,body?:string):InternalInput{
    const payload=JSON.parse(body??String(this.db.prepare('SELECT payloadJson FROM agent_messages WHERE id=?').get(row.id)!.payloadJson));
    const fields=Object(payload) as Record<string,unknown>;
    let text=typeof fields.text==='string'?fields.text:typeof fields.question==='string'?fields.question:JSON.stringify(payload,null,2);
    return {...(row.kind==='scheduled_message'?{origin:'scheduled' as const,source:'scheduled' as const}:{origin:'worker' as const,source:'worker'}),messageId:row.id,seq:row.seq,revision:row.revision,state:row.receiptState==='pending'?'queued':['offered','received'].includes(row.receiptState)?'processing':'uncertain',editable:false,kind:row.kind,taskId:row.taskId,taskVersion:row.taskVersion,senderAgentId:row.senderAgentId,runId:row.senderRunId??(row.senderAgentId==='host'&&typeof fields.runId==='string'?fields.runId:null),payload,text};
  }
  private rowByMessage(messageId:string){return this.db.prepare(inputRows+' WHERE m.id=? AND m.recipientAgentId=? AND m.targetRunId IS NULL').get(messageId,this.agent) as Row|undefined;}
  private dispatchRows(view:'all'|'head'|'active'|'business'='all'){
    const sql=(view==='business'?inputRows.replace('SELECT m.id',`SELECT ${hasOriginal} AS hasOriginal,${businessMember} AS businessMember,m.id`):inputRows)
      .replace('FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id','FROM agent_receipts r CROSS JOIN agent_messages m ON m.id=r.messageId');
    const state=view==='head'?"r.state='pending'":view==='active'?`(r.state='offered' OR r.state='received' AND ${mainInputProcessingSql()})`:`(r.state IN ('pending','offered','uncertain') OR r.state='received' AND ${mainInputProcessingSql()})`;
    const paused=view==='head'&&this.dispatchPolicy!==undefined;
    const cutoff=this.dispatchPolicy?.pausedThroughSeq??0;
    const resumeUser=` OR (m.seq>? AND m.kind='user_input' AND r.offeredTurnId IS NULL AND hasRequest=0
      AND json_extract(m.payloadJson,'$.source')='local' AND json_extract(m.payloadJson,'$.interrupt') IS NULL
      AND json_extract(o.detailsJson,'$.interactionId') IS NULL AND json_extract(o.detailsJson,'$.turnId') IS NULL)`;
    const resumeScheduled=this.dispatchPolicy?.resumeScheduled!==false?" OR (m.kind='scheduled_message' AND m.senderAgentId='host' AND r.offeredTurnId IS NULL AND json_extract(m.payloadJson,'$.instanceId')=m.recipientAgentId)":'';
    const eligible=paused?" AND (m.seq>?"+resumeUser+resumeScheduled+(this.dispatchPolicy?.resumeWorkers?" OR m.kind<>'user_input'":'')+")":'';
    const userCutoff=this.dispatchPolicy?.userPausedThroughSeq??cutoff;
    // Preserve the pre-v10 pause ordering for hits from schedules present at the upgrade.
    const legacySchedule=this.dispatchPolicy?.legacyScheduleBoundary?` OR EXISTS(SELECT 1 FROM operations accepted
      JOIN agent_messages original ON original.operationKey=accepted.id
      WHERE accepted.actorAgentId='user:'||m.recipientAgentId AND accepted.operationId='accept' AND accepted.kind='user_accept'
        AND accepted.scopeId=CASE WHEN json_valid(json_extract(m.payloadJson,'$.sourceRef'))
          THEN json_extract(json_extract(m.payloadJson,'$.sourceRef'),'$.authority.sourceRequestId') END
        AND original.kind='user_input' AND original.recipientAgentId=m.recipientAgentId AND original.seq>?)`:'';
    const scheduledOwner=paused&&this.dispatchPolicy?.resumeScheduled===false&&!this.dispatchPolicy.resumeWorkers
      ?` AND (m.kind<>'scheduled_message' OR EXISTS(SELECT 1 FROM schedules s WHERE s.id=json_extract(m.payloadJson,'$.scheduleId') AND (s.rowid>?${legacySchedule})))`:'';
    const activeSource=view==='head'?` AND (m.kind<>'user_input' OR (${activeUserSource} AND
      (m.seq>? OR json_extract(m.payloadJson,'$.interrupt') IS NULL OR json_extract(m.payloadJson,'$.interruptState')='confirmed')))`:'';
    const query=sql+" WHERE r.recipientAgentId=? AND "+state+` AND m.recipientAgentId=r.recipientAgentId AND m.targetRunId IS NULL AND (m.kind='user_input' OR m.senderAgentId='host') AND (CASE WHEN m.kind='user_input' THEN i.threadId WHEN m.kind='scheduled_message' THEN json_extract(m.payloadJson,'$.threadId') ELSE ${mainThread} END)=?`+eligible+scheduledOwner+activeSource+' ORDER BY '+dispatchOrder;
    const args=[this.agent,this.store.meta('mainThread')!,...(paused?[cutoff,userCutoff]:[]),...(scheduledOwner?[this.schedulePausedThroughRow,...(legacySchedule?[userCutoff]:[])]:[]),...(view==='head'?[this.restoredInterruptThroughSeq]:[])];
    if(view==='head'){
      const head=this.db.prepare(query+' LIMIT 1').get(...args) as Row|undefined;
      return head?[head]:[];
    }
    const rows=this.db.prepare(query).all(...args) as Row[];
    // Ignore only owners inherited at startup. A newly claimed old message still owns dispatch.
    return view==='active'&&this.dispatchPolicy?rows.filter(row=>!this.pausedActiveMessages.has(row.id)):rows;
  }
  // Only an original, unclaimed input may cross a settings restart. A deferred
  // claim retains its revision but restores the request and reply to queued.
  restartableInputs(validSchedule:(sourceRef:string)=>boolean,validChannel?:(requestId:string)=>boolean){
    if(!this.store.meta('mainThread')||this.dispatchPolicy)return [];
    return this.dispatchRows('business').filter(row=>{
      if(!row.businessMember||!this.rowEditable(row,'business'))return false;
      if(row.kind==='scheduled_message')return validSchedule(Object(this.workerCurrent(row).payload).sourceRef);
      if(row.kind!=='user_input')return false;
      const payload=this.payload(row);
      if(!payload.source||payload.terminal||payload.interrupt&&payload.interruptState!=='confirmed')return false;
      if(payload.source==='channel_plugin'&&!validChannel?.(payload.requestId))return false;
      const message=this.history.inputs(row.threadId,[payload.requestId]).get(payload.requestId);
      if(message?.status!=='queued')return false;
      const current=this.current(row,message),reply=this.history.message(row.replyId);
      return !current.input.interactionId&&reply?.status==='queued'&&reply.threadId===row.threadId&&reply.text===''&&
        (inputHash(current.input)===payload.inputHash||matchesLegacyTaskHash(current.input,payload.inputHash,inputHash));
    }).map(row=>row.id);
  }
  private dispatchSnapshot(view?:'business',allRows=this.dispatchRows(view??'all')){
    const rows=allRows.filter(row=>view==='business'?row.businessMember:row.kind!=='archive_request');
    const movable=rows.map(row=>this.rowEditable(row,view));
    const ranked=rows.map((row,index)=>[row.id,row.revision,row.receiptState,this.order(row),movable[index]]);
    const orderVersion=recursiveHash(view==='business'?['business',ranked]:ranked);
    return {rows,movable,orderVersion,totalWaiting:rows.filter(row=>row.receiptState==='pending').length};
  }
  resumeWorkerMessages(userSeq:number){if(this.dispatchPolicy&&userSeq>this.dispatchPolicy.pausedThroughSeq)this.dispatchPolicy.resumeWorkers=true;}
  dispatchSummary(view?:'business'){
    if(view==='business')return this.dispatchSummaries().business;
    return this.legacyDispatchSummary(this.dispatchSnapshot());
  }
  dispatchSummaries(){
    const allRows=this.dispatchRows('business');
    const legacy=this.legacyDispatchSummary(this.dispatchSnapshot(undefined,allRows));
    const {orderVersion,totalWaiting}=this.dispatchSnapshot('business',allRows);
    return {legacy,business:{orderVersion,totalWaiting,...(legacy.awaitingUser?{awaitingUser:true as const}:{})}};
  }
  private legacyDispatchSummary({rows,orderVersion,totalWaiting}:ReturnType<MainInputs['dispatchSnapshot']>){
    const awaitingUser=this.dispatchPolicy&&!this.dispatchPolicy.resumeWorkers&&rows.some(row=>row.kind!=='user_input'&&row.receiptState==='pending'&&row.seq<=this.dispatchPolicy!.pausedThroughSeq)
      ||rows.some(row=>row.kind!=='user_input'&&row.receiptState==='uncertain')&&!!this.db.prepare(`SELECT 1 ${recoveryRows} AND r.state='uncertain' LIMIT 1`).get(this.agent,this.store.meta('mainThread')!);
    const unscoped=Number(this.db.prepare(`SELECT count(*) total FROM agent_receipts r CROSS JOIN agent_messages m ON m.id=r.messageId
      ${workerSource}
      WHERE r.recipientAgentId=(SELECT value FROM meta WHERE key='mainAgentId') AND m.recipientAgentId=r.recipientAgentId AND m.kind NOT IN ('user_input','scheduled_message','archive_request') AND m.targetRunId IS NULL
        AND r.state IN ('pending','offered','received','uncertain','blocked') AND ${mainThread} IS NULL`).get()!.total);
    return {orderVersion,totalWaiting,...(awaitingUser?{awaitingUser:true as const}:{}),...(unscoped?{unscoped}:{})};
  }
  dispatchPage(cursor?:string,readEpoch?:string):{items:DispatchInput[];orderVersion:string;totalWaiting:number;nextCursor:string|null};
  dispatchPage(cursor:string|undefined,readEpoch:string,sources:'all'|'business'):{items:MainDispatchInput[];orderVersion:string;totalWaiting:number;nextCursor:string|null};
  dispatchPage(cursor?:string,readEpoch='',sources?:'all'|'business'){
    const business=sources==='business';
    const {rows,movable,orderVersion,totalWaiting}=this.dispatchSnapshot(business?'business':undefined),threadId=this.store.meta('mainThread')!;
    if(sources===undefined&&rows.some(row=>row.kind!=='user_input'))throw Error('queue_sources_required');
    let start=0;
    if(cursor){
      let value;try{if(cursor.length>1000)throw Error();value=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));}catch{throw Error('queue_cursor_invalid');}
      if(value?.v!==1||value.threadId!==threadId||value.readEpoch!==readEpoch||value.orderVersion!==orderVersion||value.sources!==sources)throw Error('queue_cursor_expired');
      const index=rows.findIndex(row=>row.id===value.last);if(index<0)throw Error('queue_cursor_expired');start=index+1;
    }
    const end=Math.min(start+80,rows.length),selected=rows.slice(start,end);
    const messages=this.history.inputs(threadId,selected.filter(row=>row.kind==='user_input'&&(!business||row.hasOriginal)).map(row=>this.payload(row).requestId),business);
    const workerIds=selected.filter(row=>row.kind!=='user_input').map(row=>row.id);
    const bodies=new Map(workerIds.length?this.db.prepare(`SELECT id,payloadJson FROM agent_messages WHERE id IN (${workerIds.map(()=>'?').join(',')})`).all(...workerIds).map(row=>[String(row.id),String(row.payloadJson)]):[]);
    let position=rows.slice(0,start).filter(row=>row.receiptState==='pending').length;
    const pending=rows.filter(row=>row.receiptState==='pending');
    const positions=new Map(pending.map((row,index)=>[row.id,index]));
    const items=selected.map((row,offset)=>{
      const index=start+offset,body=bodies.get(row.id);
      const unavailable=business&&row.kind==='user_input'&&!row.hasOriginal;
      const item=row.kind!=='user_input'?this.workerCurrent(row,body):unavailable
        ?this.unavailableUser(row):this.current(row,messages.get(this.payload(row).requestId));
      const at=positions.get(row.id)??-1;
      const shared={...item,movable:movable[index]!,
        ...(business?{receiptState:row.receiptState as NonNullable<MainDispatchInput['receiptState']>}:{}),
        ...(unavailable?{unavailable:true as const}:{}),
        ...(row.receiptState==='pending'?{position:++position,firstMessageId:pending[0]?.id,nextMessageId:pending[at+1]?.id??null,previousMessageId:pending[at-1]?.id,moveDownBeforeMessageId:pending[at+2]?.id??null}:{})};
      if(sources!==undefined||item.origin==='worker')return shared;
      return {...shared,segmentStartRequestId:pending[0]?this.payload(pending[0]).requestId:undefined,nextRequestId:pending[at+1]?this.payload(pending[at+1]!).requestId:null,moveUpBeforeRequestId:pending[at-1]?this.payload(pending[at-1]!).requestId:undefined,moveDownBeforeRequestId:pending[at+2]?this.payload(pending[at+2]!).requestId:null};
    });
    const nextCursor=end<rows.length?Buffer.from(JSON.stringify({v:1,threadId,readEpoch,orderVersion,last:rows[end-1]!.id,...(sources?{sources}:{})})).toString('base64url'):null;
    return {items,orderVersion,totalWaiting,nextCursor};
  }
  private unavailableUser(row:Row):QueuedInput{
    const {requestId,inputRevision,source,terminal}=this.payload(row);
    const state=terminal??(row.receiptState==='pending'?'queued':row.receiptState==='uncertain'?'uncertain':'processing');
    return {origin:'user',messageId:row.id,seq:row.seq,revision:row.revision,inputRevision,source,
      input:{requestId,text:''},replyId:row.replyId,state,editable:false};
  }
  operationReceipt(scopeId:string,operationId:string){
    const row=this.db.prepare("SELECT responseJson FROM operations WHERE actorAgentId=? AND scopeId=? AND operationId=? AND kind='user_queue_change'").get('user:'+this.agent,scopeId,operationId);
    return row?JSON.parse(String(row.responseJson)) as QueueOperationResult:undefined;
  }
  recoveryMessages(after=0,messageId?:string){
    // User recovery may inspect pre-start history; this never offers pending work.
    const rows=this.db.prepare(`SELECT m.* ${recoveryRows} AND m.seq>? ${messageId?'AND m.id=?':''}
      ORDER BY m.seq LIMIT 80`).all(this.agent,this.store.meta('mainThread')!,after,...(messageId?[messageId]:[])) as AgentMessage[];
    return rows.map(row=>({...row,payload:JSON.parse(row.payloadJson)}));
  }
  recoveryQueue(){
    return this.db.prepare(`SELECT m.id,m.seq ${recoveryRows} AND r.state='uncertain' ORDER BY m.seq`).all(this.agent,this.store.meta('mainThread')!) as {id:string;seq:number}[];
  }
  messageBelongs(messageId:string){return this.rowByMessage(messageId)?.threadId===this.store.meta('mainThread');}
  private scope(row:Row,input:QueueScope){
    const thread=this.store.meta('mainThread');
    if(row.threadId!==thread||(input.threadId!==undefined&&input.threadId!==thread))throw Error('queue_thread_conflict');
    this.lifecycle?.mutation?.(input);
  }
  move(input:QueueMove){
    const byMessage='messageId' in input,scopeId=byMessage?input.messageId:input.requestId;
    return this.mutate(scopeId,input.operationId,{action:'move',...input},row=>{
      this.scope(row,input);
      const businessRows=input.view?this.dispatchRows('business'):undefined;
      if(businessRows&&!businessRows.some(item=>item.id===row.id&&item.businessMember))throw Error('queue_input_not_found');
      if(row.receiptState!=='pending')throw Error('queue_input_processing');
      if(row.revision!==input.expectedRevision)throw Error('queue_revision_conflict');
      if(!input.view&&!this.rowEditable(row))throw Error('queue_input_locked');
      const {rows,movable,orderVersion}=this.dispatchSnapshot(input.view,businessRows);if(input.expectedOrderVersion!==orderVersion)throw Error('queue_order_conflict');
      if(!byMessage&&rows.some(item=>item.kind!=='user_input'))throw Error('queue_sources_required');
      const pending=rows.filter(item=>item.receiptState==='pending'),anchor=byMessage?input.beforeMessageId:input.beforeRequestId;
      const identity=(item:Row)=>byMessage?item.id:this.payload(item).requestId;
      if(!pending.some(item=>item.id===row.id))throw Error('queue_input_not_movable');
      const canMove=input.view?new Set(rows.filter((_,index)=>movable[index]).map(item=>item.id)):undefined;
      if(canMove&&!canMove.has(row.id))throw Error('queue_input_locked');
      if(anchor!==null&&!pending.some(item=>identity(item)===anchor))throw Error('queue_anchor_invalid');
      const reordered=pending.filter(item=>item.id!==row.id);
      const insert=anchor===identity(row)?pending.findIndex(item=>item.id===row.id):anchor===null?reordered.length:reordered.findIndex(item=>identity(item)===anchor);
      reordered.splice(insert,0,row);
      if(reordered.some((item,index)=>item.id!==pending[index]!.id&&!(canMove?canMove.has(item.id):this.rowEditable(item))))throw Error('queue_input_locked');
      const changed:{messageId:string;requestId?:string;revision:number}[]=[];
      for(let n=0;n<pending.length;n++){
        const item=reordered[n]!;if(item.id===pending[n]!.id)continue;const slot=this.order(pending[n]!);
        if(item.kind==='user_input')this.db.prepare('UPDATE agent_messages SET payloadJson=? WHERE id=?').run(JSON.stringify({...this.payload(item),queueOrder:slot}),item.id);
        else this.db.prepare("UPDATE operations SET detailsJson=json_set(detailsJson,'$.mainQueueOrder',?) WHERE id=(SELECT operationKey FROM agent_messages WHERE id=?)").run(slot,item.id);
        this.db.prepare('UPDATE agent_receipts SET revision=revision+1 WHERE messageId=?').run(item.id);
        changed.push({messageId:item.id,...(item.kind==='user_input'?{requestId:this.payload(item).requestId}:{}),revision:item.revision+1});
      }
      let updatedOrderVersion=orderVersion;
      if(changed.length){
        if(businessRows){
          // Equal ranks use seq as a tie breaker, so a permutation may not fit existing slots.
          let nextBusiness=0;
          const expected=businessRows.filter(item=>item.receiptState==='pending')
            .map(item=>item.businessMember?reordered[nextBusiness++]!.id:item.id);
          const updated=this.dispatchRows('business');
          const actual=updated.filter(item=>item.receiptState==='pending').map(item=>item.id);
          if(actual.length!==expected.length||actual.some((id,index)=>id!==expected[index]))throw Error('queue_order_conflict');
          updatedOrderVersion=this.dispatchSnapshot('business',updated).orderVersion;
        }else updatedOrderVersion=this.dispatchSummary().orderVersion;
      }
      return {...(!byMessage?{requestId:input.requestId}:{}),action:'move' as const,messageId:row.id,state:'queued',revision:row.revision+(changed.some(item=>item.messageId===row.id)?1:0),orderVersion:updatedOrderVersion,changed,...(!changed.length?{noOp:true as const}:{})};
    },byMessage);
  }
  pendingInterrupts(){
    const cutoff=Math.max(this.restoredInterruptThroughSeq,this.dispatchPolicy?.pausedThroughSeq??0);
    return (this.db.prepare(inputRows+" WHERE m.kind='user_input' AND m.recipientAgentId=? AND r.state='pending' AND json_extract(m.payloadJson,'$.interruptState')='requested' AND "+activeUserSource+' AND m.seq>? ORDER BY m.seq').all(this.agent,cutoff) as Row[]).map(row=>this.current(row));
  }
  interruptIdsForGeneration(generationId:string){
    return this.db.prepare(`SELECT m.id FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id AND r.recipientAgentId=m.recipientAgentId
      WHERE m.kind='user_input' AND m.recipientAgentId=? AND json_extract(m.payloadJson,'$.interrupt.generationId')=?
        AND json_extract(m.payloadJson,'$.interruptState') IN ('requested','failed','uncertain') ORDER BY m.seq`)
      .all(this.agent,generationId).map(row=>String(row.id));
  }
  preparation(input:ConversationInput,source='local'){return this.lifecycle?.readiness?.(input,source)??'ready';}
  // Keep the same candidate for observation and transactional claim.
  private candidate():Row|undefined {
    return this.dispatchRows('head')[0];
  }
  runnableHead():QueuedInput|undefined;
  runnableHead(sources:'all'):MainInput|undefined;
  runnableHead(sources?:'all'){
    const row=this.candidate();if(!row)return;
    if(row.kind!=='user_input'){if(sources!=='all')throw Error('queue_sources_required');return this.workerCurrent(row);}
    const head=this.current(row);return head.preparation==='preparing'?undefined:head;
  }
  runnable(){return !!this.runnableHead('all');}
  accept(value: ConversationInput, acceptance?: ConversationAcceptance, interrupt?: InterruptTarget): ConversationReceipt & {
    queueMessageId?: string;
    queueState?: string;
    revision?: number;
  } {
    const input = conversationInput(value), thread = this.store.meta('mainThread');
    if(input.taskReferences&&(acceptance?.source!==undefined||!this.validateQuotes))throw Error('task_reference_scope_denied');
    if(input.scheduleReference&&(acceptance?.source!==undefined||!this.validateQuotes))throw Error('schedule_reference_unavailable');
    // Typed native answers belong to the live native callback, never this inbox.
    if(input.questionAnswers)throw Error('interaction_response_kind');
    if (!thread)
      throw Error('queue_thread_missing');
    let queueMessageId: string | undefined;
    const receipt = this.history.accept(thread, input, {
      source: acceptance?.source,optionId:acceptance?.optionId,validateFresh:()=>{validatePreviewIntent(input);this.validateQuotes?.(input);}, persist: receipt => {
        if (receipt.fresh) {
          this.admit(Buffer.byteLength(input.text));
          const key = 'op-' + randomUUID(), messageId = 'message-' + randomUUID();
          const payload: InputPayload = { requestId: input.requestId, source: acceptance?.source ?? 'local', inputHash: inputHash(input), inputRevision: 1, ...(acceptance?.pairedOffice?{pairedOffice:true as const}:{}), ...(interrupt ? { interrupt, interruptState: 'requested' } : {}) };
          this.db.prepare("INSERT INTO operations(id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson,responseJson,revision) VALUES(?,?,?,?,?,?,'confirmed',?,?,0)").run(key, 'user:' + this.agent, input.requestId, 'accept', 'user_accept', inputHash(input), JSON.stringify(input.interactionId ? { interactionId: input.interactionId,...(acceptance?.optionId?{optionId:acceptance.optionId}:{}) } : {}), JSON.stringify({ messageId, replyId: receipt.replyId }));
          this.db.prepare("INSERT INTO agent_messages(id,senderAgentId,recipientAgentId,kind,operationKey,payloadJson) VALUES(?,?,?,'user_input',?,?)").run(messageId, 'user:' + this.agent, this.agent, key, JSON.stringify(payload));
          this.db.prepare("INSERT INTO agent_receipts(messageId,recipientAgentId,state) VALUES(?,?,'pending')").run(messageId, this.agent);
          this.db.prepare("UPDATE conversation_messages SET status='queued' WHERE requestId=? AND threadId=?").run(input.requestId, thread);
          queueMessageId = messageId;
          this.lifecycle?.accepted?.(input,thread);
        }
        else {
          const previous = this.row(input.requestId);
          queueMessageId = previous?.id;
          // A retry cannot upgrade an ordinary send into an interrupt.
          if (interrupt && previous && JSON.stringify(this.payload(previous).interrupt) !== JSON.stringify(interrupt))
            throw Error('queue_interrupt_payload_conflict');
        }
        return acceptance?.persist(receipt);
      }
    });
    const row = this.row(input.requestId);
    return { ...receipt, ...(queueMessageId ? { queueMessageId, queueState: row ? this.current(row).state : 'uncertain', revision: row?.revision } : {}) };
  }
  private mutate<T>(requestId: string, operationId: string, payload: unknown, fn: (row: Row, p: InputPayload) => T,byMessage=false, legacyMatch?:(hash:string)=>boolean): T {
    if (!/^[\w:.-]{1,150}$/.test(operationId))
      throw Error('queue_operation_invalid');
    return this.store.transaction(() => {
      const existing = this.db.prepare('SELECT payloadHash,responseJson FROM operations WHERE actorAgentId=? AND scopeId=? AND operationId=?').get('user:' + this.agent, requestId, operationId);
      if (existing) {
        if (existing.payloadHash !== recursiveHash(payload) && !legacyMatch?.(String(existing.payloadHash)))
          throw Error('queue_operation_conflict');
        return JSON.parse(String(existing.responseJson));
      }
      const row = byMessage?this.rowByMessage(requestId):this.row(requestId);
      if (!row)
        throw Error('queue_input_not_found');
      const response = fn(row, this.payload(row));
      this.db.prepare("INSERT INTO operations(id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson,responseJson,revision) VALUES(?,?,?,?,?,?,'confirmed','{}',?,0)").run('op-' + randomUUID(), 'user:' + this.agent, requestId, operationId, 'user_queue_change', recursiveHash(payload), JSON.stringify(response));
      return response;
    });
  }
  private editable(row: Row, expectedRevision: number) {
    if (row.receiptState !== 'pending')
      throw Error('queue_input_processing'); if (row.revision !== expectedRevision)
      throw Error('queue_revision_conflict');
    if(!this.current(row).editable)throw Error('queue_input_locked');
  }
  edit(input: QueueScope & {
    requestId: string;
    operationId: string;
    expectedRevision: number;
    input: ConversationInput;
  }) {
    let updated = conversationInput(input.input);
    if(updated.questionAnswers)throw Error('interaction_response_kind');
    if (updated.requestId !== input.requestId)
      throw Error('queue_request_id_conflict');
    const payload={...input,input:withoutQuoteDisplay(updated)};
    return this.mutate(input.requestId, input.operationId, payload, (row, p) => {
      this.scope(row,input);
      this.editable(row, input.expectedRevision);
      const previous=this.current(row).input;
      if(updated.skills===undefined&&previous.skills)updated={...updated,skills:previous.skills};
      const sameQuotes=JSON.stringify(withoutQuoteDisplay(updated).quotes??withoutQuoteDisplay(updated).quote)===JSON.stringify(withoutQuoteDisplay(previous).quotes??withoutQuoteDisplay(previous).quote);
      if(sameQuotes){
        if(updated.quote&&previous.quote?.whole)updated.quote={...updated.quote,whole:true};
        if(updated.quotes&&previous.quotes)updated.quotes=updated.quotes.map((quote,index)=>previous.quotes?.[index]?.whole?{...quote,whole:true}:quote);
      }
      const {taskReferences}=previous;
      if(updated.taskReferences&&recursiveHash(updated.taskReferences)!==recursiveHash(taskReferences??null))throw Error('task_reference_changed');
      if(taskReferences)updated=conversationInput({...updated,taskReferences});
      const scheduleReference=previous.scheduleReference;
      if(updated.scheduleReference&&recursiveHash(updated.scheduleReference)!==recursiveHash(scheduleReference??null))throw Error('invalid_schedule_reference');
      if(scheduleReference&&scheduleMessageBody(updated.text,scheduleReference)!==undefined)updated={...updated,scheduleReference};
      validatePreviewIntent(updated);
      if(updated.interactionId!==previous.interactionId)throw Error('queue_interaction_conflict');
      if((updated.resourceReference||updated.resourceReferences)&&JSON.stringify([updated.resourceReference,updated.resourceReferences])!==JSON.stringify([previous.resourceReference,previous.resourceReferences]))throw Error('queue_quote_validation_required');
      if (this.validateQuotes)
        this.validateQuotes({...updated,taskReferences:undefined,scheduleReference:undefined,resourceReference:undefined,resourceReferences:undefined});
      else if (updated.quotes?.length || updated.quote) {
        if (!sameQuotes)
          throw Error('queue_quote_validation_required');
      }
      const thread = this.store.meta('mainThread')!;
      const oldRefs=this.current(row).input.attachments??[];
      // Queued edits can remove the image. The image cannot be left in the
      // message after its web reference is removed and become an ordinary attachment.
      const webImages=webScreenshotIds(previous);
      const retainedWebImages=webScreenshotIds(updated);
      if(updated.attachments?.some(ref=>webImages.has(ref.assetId)&&!retainedWebImages.has(ref.assetId)))throw Error('queue_quote_validation_required');
      // Editors may keep/remove the exact scoped assets; adding assets requires intake.
      if(updated.attachments?.some(ref=>!oldRefs.some(old=>old.assetId===ref.assetId&&old.revision===ref.revision)))throw Error('media_scope_denied');
      const userMessage=this.db.prepare("SELECT id FROM conversation_messages WHERE requestId=? AND threadId=? AND role='user'").get(p.requestId,thread);
      if(!userMessage)throw Error('queue_message_not_found');
      this.db.prepare('DELETE FROM conversation_attachments WHERE messageId=?').run(String(userMessage.id));
      if(updated.attachments?.length)this.db.prepare('INSERT INTO conversation_attachments VALUES(?,?)').run(String(userMessage.id),JSON.stringify(updated.attachments));
      const originals=this.history.validateQuotes(thread,updated);
      const user=this.db.prepare("UPDATE conversation_messages SET text=?,quote=?,scheduleReferenceJson=? WHERE requestId=? AND threadId=? AND role='user' RETURNING id").get(updated.text, encodeConversationReferences(updated), updated.scheduleReference?JSON.stringify(updated.scheduleReference):null,p.requestId, thread);
      if(user)replaceConversationReferences(this.db,String(user.id),updated.taskReferences,originals);
      this.db.prepare('UPDATE agent_messages SET payloadJson=? WHERE id=?').run(JSON.stringify({ ...p, inputHash: inputHash(updated), inputRevision: p.inputRevision + 1 }), row.id);
      this.db.prepare('UPDATE operations SET detailsJson=? WHERE id=(SELECT operationKey FROM agent_messages WHERE id=?)').run(JSON.stringify(updated.interactionId ? { interactionId: updated.interactionId } : {}), row.id);
      this.db.prepare('UPDATE agent_receipts SET revision=revision+1 WHERE messageId=? AND state=\'pending\'').run(row.id);
      this.lifecycle?.edited?.(updated,thread);
      return { requestId: p.requestId, state: 'queued', revision: row.revision + 1, inputRevision: p.inputRevision + 1 };
    },false,hash=>matchesLegacyTaskHash(payload.input,hash,legacy=>recursiveHash({...payload,input:legacy})));
  }
  cancel(input: QueueScope & {
    requestId: string;
    operationId: string;
    expectedRevision: number;
  }) {
    return this.mutate(input.requestId, input.operationId, input, (row, p) => {
      this.scope(row,input);
      this.editable(row, input.expectedRevision);
      this.cancelPending(row,p);
      return { requestId: p.requestId, state: 'cancelled', revision: row.revision + 1 };
    });
  }
  private cancelPending(row:Row,p:InputPayload){
    this.db.prepare("UPDATE agent_receipts SET state='rejected',revision=revision+1 WHERE messageId=? AND state='pending'").run(row.id);
    this.db.prepare('UPDATE agent_messages SET payloadJson=? WHERE id=?').run(JSON.stringify({ ...p, terminal: 'cancelled' }), row.id);
    this.db.prepare("UPDATE conversation_messages SET status='cancelled' WHERE requestId=? AND threadId=?").run(p.requestId,row.threadId);
    this.lifecycle?.cancelled?.(p.requestId);
  }
  retireFirstLaunch(){
    this.store.transaction(()=>{
      const rows=this.db.prepare(inputRows+` WHERE r.recipientAgentId=? AND m.recipientAgentId=r.recipientAgentId
        AND r.state='pending' AND m.kind='user_input' AND m.senderAgentId=? AND i.threadId=?
        AND json_extract(m.payloadJson,'$.source')='first_launch'
        AND EXISTS(SELECT 1 FROM conversation_messages c WHERE c.id=i.replyId AND c.status='queued')
        AND EXISTS(SELECT 1 FROM conversation_messages c WHERE c.requestId=i.requestId AND c.threadId=i.threadId AND c.role='user' AND c.status='queued')`)
        .all(this.agent,'user:'+this.agent,this.store.meta('mainThread')!) as Row[];
      for(const row of rows){
        const payload=this.payload(row);
        if(!payload.terminal&&this.rowEditable(row))this.cancelPending(row,payload);
      }
    });
  }
  claim(suspended:{messageId:string;revision:number;generationId:string}[],sources:'all'):MainInput|undefined;
  claim(suspended?:{messageId:string;revision:number;generationId:string}[]):QueuedInput|undefined;
  claim(suspended:{messageId:string;revision:number;generationId:string}[]=[],sources?:'all'):MainInput|undefined {
    let selected:Row|undefined;
    try{return this.store.transaction(() => {
      const processFence=this.dispatchPolicy?" AND json_extract(value,'$.seq')>?":"";
      if(this.db.prepare("SELECT 1 FROM meta WHERE key GLOB 'publicMainNode:v1:*' AND json_extract(value,'$.threadId')=(SELECT value FROM meta WHERE key='mainThread') AND json_extract(value,'$.state')='working'"+processFence+' LIMIT 1').get(...(this.dispatchPolicy?[this.dispatchPolicy.pausedThroughProcessSeq??0]:[])))return;
      const active=this.dispatchRows('active');
      if(active.some(row=>!suspended.some(owner=>row.receiptState==='received'&&row.id===owner.messageId&&row.revision===owner.revision&&row.offeredTurnId===owner.generationId)))return;
      const row = this.candidate();
      if (!row)
        return;
      if(row.kind!=='user_input'){
        if(sources!=='all')throw Error('queue_sources_required');
        const current=this.workerCurrent(row);
        const changed=this.db.prepare("UPDATE agent_receipts SET state='offered',revision=revision+1 WHERE messageId=? AND recipientAgentId=? AND state='pending' AND revision=?").run(row.id,this.agent,row.revision);
        return changed.changes?{...current,state:'processing' as const,revision:row.revision+1}:undefined;
      }
      selected=row;
      const p = this.payload(row), current = this.current(row);
      const preparation=current.preparation;
      if(preparation==='preparing')return;
      if(preparation==='failed')throw Error('media_preparation_failed');
      if (inputHash(current.input) !== p.inputHash && !matchesLegacyTaskHash(current.input,p.inputHash,inputHash))
        throw Error('queue_input_hash_conflict');
      const change = this.db.prepare("UPDATE agent_receipts SET state='offered',revision=revision+1 WHERE messageId=? AND state='pending' AND revision=?").run(row.id, row.revision);
      if (!change.changes)
        return;
      this.db.prepare("UPDATE conversation_messages SET status='processing' WHERE requestId=? AND role='user'").run(p.requestId);
      this.db.prepare("UPDATE conversation_messages SET status='running' WHERE id=? AND operationKey IS NULL").run(current.replyId);
      const hash=createHash('sha256').update(current.input.text).digest('hex');
      const previous=this.store.request(p.requestId);
      if(previous)throw Error(previous.hash===hash?'request_interrupted_use_new_id':'request_id_conflict');
      this.store.startRequest(p.requestId,hash);
      this.lifecycle?.claim(current.input, this.store.meta('mainThread')!,current.source);
      const claimed={...current,state:'processing' as const,editable:false,revision:row.revision+1};
      delete claimed.preparation;return claimed;
    });}catch(error){if(selected)throw new MainInputClaimError(selected.id,this.payload(selected).requestId,selected.revision,error);throw error;}
  }
  // Only the caller that has not attempted a native turn may release its claim.
  settleUnstartedInternal(input:InternalInput,state:'pending'|'rejected'){
    const result=this.db.prepare(`UPDATE agent_receipts AS old SET state=CASE WHEN ?='pending' AND EXISTS (
        SELECT 1 FROM agent_messages original JOIN agent_messages newer ON newer.taskId=original.taskId
        JOIN agent_receipts receipt ON receipt.messageId=newer.id AND receipt.recipientAgentId=old.recipientAgentId
        WHERE original.id=old.messageId AND original.kind='worker_compaction_notice' AND original.senderAgentId='host'
          AND newer.seq>original.seq AND newer.kind=original.kind AND newer.senderAgentId='host'
          AND newer.senderRunId=original.senderRunId AND newer.senderEpoch=original.senderEpoch
          AND json_extract(newer.payloadJson,'$.turnId')=json_extract(original.payloadJson,'$.turnId')
          AND receipt.state='pending'
      ) THEN 'rejected' ELSE ? END,revision=revision+1
      WHERE messageId=? AND recipientAgentId=? AND state='offered' AND revision=? AND offeredTurnId IS NULL`)
      .run(state,state,input.messageId,this.agent,input.revision);
    if(!result.changes)throw Error('queue_revision_conflict');
  }
  deferClaim(input:QueuedInput,reason:'channel-preparing'|'model-selection'='channel-preparing'){
    this.store.transaction(()=>{
      const row=this.row(input.input.requestId),request=this.store.request(input.input.requestId),reply=this.history.message(input.replyId);
      const details=JSON.parse(row?.detailsJson??'{}');
      const mayDefer=reason==='model-selection'
        ?details.interactionId===input.input.interactionId
        :row&&this.payload(row).source==='channel_plugin'&&details.interactionId===undefined;
      if(row&&row.id===input.messageId&&row.replyId===input.replyId&&row.revision===input.revision&&row.receiptState==='offered'&&row.offeredTurnId===null&&
        mayDefer&&details.turnId===undefined&&
        request?.state==='started'&&request.response===null&&request.hash===createHash('sha256').update(input.input.text).digest('hex')&&
        reply?.status==='running'&&reply.text===''&&(reply.attachments?.length??0)===0){
        this.db.prepare("UPDATE agent_receipts SET state='pending',revision=revision+1 WHERE messageId=?").run(row.id);
        // Keep the accepted input, its deduplication record and any recorded user answer.
        this.db.prepare('DELETE FROM requests WHERE id=?').run(input.input.requestId);
        this.db.prepare("UPDATE conversation_messages SET status='queued' WHERE requestId=? AND role='user'").run(input.input.requestId);
        this.db.prepare("UPDATE conversation_messages SET status='queued' WHERE id=?").run(input.replyId);
        return;
      }
      throw Error('queue_defer_denied');
    });
  }
  failClaim(error:MainInputClaimError){
    return this.store.transaction(()=>{
      const row=this.row(error.requestId);if(!row||row.id!==error.messageId||row.revision!==error.revision||row.receiptState!=='pending')throw Error('queue_revision_conflict');
      const p=this.payload(row);
      this.db.prepare("UPDATE agent_receipts SET state='rejected',revision=revision+1 WHERE messageId=?").run(row.id);
      this.db.prepare('UPDATE agent_messages SET payloadJson=? WHERE id=?').run(JSON.stringify({...p,terminal:'failed'}),row.id);
      this.db.prepare("UPDATE conversation_messages SET status='failed',text=CASE WHEN role='assistant' THEN ? ELSE text END WHERE requestId=?").run(error.message==='media_preparation_failed'?'附件准备失败，整条消息未执行。可查看各附件状态后重新发送可读材料。':'消息未开始处理：来源校验未完成。未自动重跑，可检查状态后另发消息。',p.requestId);
      const reply=this.history.message(row.replyId);
      if(reply)this.history.record('input-outcome:'+reply.id,this.store.meta('mainThread')!,String(reply.text),'failed',p.requestId);
      this.lifecycle?.cancelled?.(p.requestId);
      return reply?.id;
    });
  }
  started(messageId: string, revision: number, generationId: string, turnId: string) { return this.store.transaction(() => this.startedInTransaction(messageId, revision, generationId, turnId)); }
  submittedImage(requestId:string,ref:AttachmentRef){
    const row=this.row(requestId);
    if(row?.receiptState!=='received'||!row.detailsJson)return;
    const {submittedImages}=JSON.parse(row.detailsJson) as {submittedImages?:SubmittedImage[]};
    return submittedImages?.find(image=>image.assetId===ref.assetId&&image.revision===ref.revision);
  }
  startedInTransaction(messageId: string, revision: number, generationId: string, turnId: string, submittedImages:SubmittedImage[]=[]) {
    if (!this.db.isTransaction) throw Error('queue_transaction_required');
      const r = this.db.prepare("SELECT m.payloadJson,r.revision,r.state,r.offeredTurnId,json_extract(o.detailsJson,'$.turnId') nativeTurnId FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id JOIN operations o ON o.id=m.operationKey WHERE m.id=? AND m.recipientAgentId=? AND m.kind='user_input'").get(messageId, this.agent);
      if (!r || r.revision !== revision)
        throw Error('queue_revision_conflict');
      if(r.state==='received'&&r.offeredTurnId===generationId&&r.nativeTurnId===turnId)return;
      if(r.state!=='offered')throw Error('queue_native_identity_conflict');
      this.db.prepare("UPDATE agent_receipts SET state='received',offeredTurnId=? WHERE messageId=?").run(generationId, messageId);
      // Native turnId is a transport reference only; it is never user identity.
      this.db.prepare(`UPDATE operations SET detailsJson=json_set(detailsJson,'$.turnId',?,'$.submittedImages',json(?))
        WHERE id=(SELECT operationKey FROM agent_messages WHERE id=?)`).run(turnId,JSON.stringify(submittedImages),messageId);
  }
  finish(messageId: string, revision: number, state: 'completed' | 'failed' | 'interrupted') { return this.store.transaction(() => this.finishInTransaction(messageId,revision,state)); }
  finishInTransaction(messageId: string, revision: number, state: 'completed' | 'failed' | 'interrupted') {
    if (!this.db.isTransaction) throw Error('queue_transaction_required');
      const row = this.db.prepare("SELECT m.id,m.payloadJson,r.revision FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id WHERE m.id=? AND m.recipientAgentId=? AND r.state IN ('offered','received')").get(messageId, this.agent); if (!row || row.revision !== revision)
        throw Error('queue_state_or_revision_conflict'); const p = JSON.parse(String(row.payloadJson)); this.db.prepare("UPDATE agent_receipts SET state=CASE WHEN state='received' THEN 'received' ELSE 'rejected' END,revision=revision+1 WHERE messageId=?").run(messageId); this.db.prepare('UPDATE agent_messages SET payloadJson=? WHERE id=?').run(JSON.stringify({ ...p, terminal: state }), messageId); this.db.prepare("UPDATE conversation_messages SET status=? WHERE requestId=? AND role='user'").run(state, p.requestId);
  }
  uncertain(messageId:string,revision:number) { return this.store.transaction(() => this.uncertainInTransaction(messageId,revision)); }
  uncertainInTransaction(messageId:string,revision:number) {
    if (!this.db.isTransaction) throw Error('queue_transaction_required');
      const changed=this.db.prepare("UPDATE agent_receipts SET state=CASE WHEN state='received' THEN 'received' ELSE 'uncertain' END,revision=revision+1 WHERE messageId=? AND revision=? AND state IN ('offered','received')").run(messageId,revision);
      if(changed.changes){
        this.db.prepare("UPDATE agent_messages SET payloadJson=json_set(payloadJson,'$.terminal','uncertain') WHERE id=?").run(messageId);
        this.db.prepare("UPDATE conversation_messages SET status='interrupted' WHERE requestId=(SELECT json_extract(payloadJson,'$.requestId') FROM agent_messages WHERE id=?) AND operationKey IS NULL AND status IN ('queued','processing','running')").run(messageId);
      }
      return !!changed.changes;
  }
  interruptReceipt(messageId: string, state: 'confirmed' | 'failed' | 'uncertain') { this.store.transaction(() => this.interruptReceiptInTransaction(messageId, state)); }
  private interruptReceiptInTransaction(messageId: string, state: 'confirmed' | 'failed' | 'uncertain') {
    const row = this.db.prepare("SELECT payloadJson FROM agent_messages WHERE id=? AND recipientAgentId=? AND kind='user_input'").get(messageId, this.agent);
    if (!row)
      throw Error('queue_input_not_found');
    const p: InputPayload = JSON.parse(String(row.payloadJson));
    if (!p.interrupt)
      throw Error('queue_interrupt_not_requested');
    if (p.interruptState === 'confirmed')
      return;
    if (state === 'confirmed') {
      const target = this.db.prepare("SELECT m.payloadJson,r.state,r.offeredTurnId FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id JOIN conversation_inputs i ON i.requestId=json_extract(m.payloadJson,'$.requestId') WHERE m.kind='user_input' AND m.recipientAgentId=? AND i.replyId=?").get(this.agent, p.interrupt.messageId);
      if (!target || target.offeredTurnId !== p.interrupt.generationId || target.state !== 'received' || JSON.parse(String(target.payloadJson)).terminal !== 'interrupted')
        throw Error('queue_interrupt_target_not_ended');
    }
    this.db.prepare('UPDATE agent_messages SET payloadJson=? WHERE id=?').run(JSON.stringify({ ...p, interruptState: state }), messageId);
  }
  reconcile(preserveRestoredInterrupts=false) {
    this.store.transaction(() => {
      // The recovered host can continue an input with a confirmed stop. An
      // older unresolved stop remains pending and cannot target the new owner.
      if(preserveRestoredInterrupts)this.restoredInterruptThroughSeq=Number(this.db.prepare('SELECT coalesce(max(seq),0) n FROM agent_messages').get()!.n);
      this.db.prepare("UPDATE agent_receipts SET state='uncertain',revision=revision+1 WHERE recipientAgentId=? AND state='offered'").run(this.agent);
      const active = this.list().filter(r => r.state === 'processing' || r.state === 'uncertain');
      for (const item of active) {
        if(item.state==='processing')this.db.prepare("UPDATE agent_messages SET payloadJson=json_set(payloadJson,'$.terminal','uncertain') WHERE id=?").run(item.messageId);
        // An older generic recovery may already have made the receipt uncertain.
        // Synchronize only unfinished history; preserve terminal facts and the receipt.
        this.db.prepare("UPDATE conversation_messages SET status='interrupted' WHERE requestId=? AND threadId=? AND status IN ('queued','processing','running')").run(item.input.requestId,this.store.meta('mainThread')!);
      }
    });
  }
}
