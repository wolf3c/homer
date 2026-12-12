import {createHash} from 'node:crypto';
import {backfillConversationTaskRoots,refillQuestionMembershipEdges,taskMembershipEdges} from './conversation-message-tasks.js';
import type {WebInteraction,WebState,WebSendScope} from './web-contract.js';
import {projectAuthorization} from './main-native-approvals.js';
import {readTaskConversation} from './task-conversation.js';
import {decodeConversationReferences} from './web-history.js';
import {conversationUserText} from './user-intent.js';
import type {DatabaseSync} from 'node:sqlite';
import {activityOutcomes,publicActivityName} from './activity-facts.js';
import {hasMessageBody} from './message-quote.js';
import type {WebHistoryPages} from './web-history-pages.js';
import type {DisplayMessage,TaskMessageSource} from './conversation-projection.js';
import {historyMessageParts} from './conversation-projection.js';
import {taskName} from './task-presentation.js';

function withAssociatedTasks(db:DatabaseSync,messages:DisplayMessage[],threadId:string):DisplayMessage[]{
 const ids=[...new Set(messages.filter(m=>m.role==='assistant'&&m.threadId===threadId&&m.revokedAt==null&&m.status!=='cancelled').map(m=>m.id))];
 if(!ids.length)return messages;
 const rows=db.prepare(`SELECT r.messageId,r.taskId,t.title,v.goal FROM json_each(?) page
   CROSS JOIN conversation_message_tasks r ON r.messageId=page.value
   JOIN tasks t ON t.id=r.taskId
   JOIN task_versions v ON v.taskId=t.id AND v.version=t.headVersion
   ORDER BY r.rowid`).all(JSON.stringify(ids)) as {messageId:string;taskId:string;title:string|null;goal:string}[];
 const byMessage=new Map<string,NonNullable<DisplayMessage['associatedTasks']>>();
 for(const {messageId,taskId,...task} of rows){
  if(!/^[\w:-]{1,100}$/.test(taskId))continue;
  const tasks=byMessage.get(messageId)??[];
  tasks.push({taskId,title:taskName(task).text});byMessage.set(messageId,tasks);
 }
 return messages.map(message=>{
  const tasks=byMessage.get(message.id);
  return tasks?{...message,associatedTasks:tasks}:message;
 });
}

export function withCreatedTasks(db:DatabaseSync,messages:readonly DisplayMessage[],threadId:string):DisplayMessage[]{
 const candidates=messages.flatMap(message=>{
  const node=message.process;
  if(message.role!=='assistant'||message.revokedAt!=null||message.threadId!==threadId||node?.threadId!==threadId||
     node.sourceKind!=='user'||node.messageId!==message.id||!message.requestId)return [];
  return node.items.flatMap(item=>{
   if(item.kind!=='tool'||item.status!=='completed')return [];
   const activity=item.activity,target=activity?.target;
   if(activity?.action!=='create_task'||activity.outcome!=='created'||
      !target?.operationKey||target.version!==1||target.runId)return [];
   return [{message,node,target,key:target.operationKey}];
  });
 });
 if(!candidates.length)return [...messages];
 // Start with receipt keys on this page. The request index includes owners on
 // other pages, even if they have no copy of the activity.
 const owners=db.prepare(`
   SELECT o.id AS operationKey,t.id AS taskId,t.title,p.id AS nodeId,p.messageId,
     c.requestId,c.replyId,p.replyId AS nodeReplyId,
     i.id AS inputId,json_extract(o.detailsJson,'$.turnId') AS turnId
   FROM json_each(?) k
   CROSS JOIN operations o ON o.id=k.value
   JOIN task_versions v ON v.taskId=json_extract(o.responseJson,'$.taskId')
     AND v.version=1 AND v.triggerOpId=o.id AND v.sourceRequestId=json_extract(o.detailsJson,'$.sourceRequestId')
   JOIN tasks t ON t.id=v.taskId
   JOIN conversation_inputs c ON c.requestId=v.sourceRequestId AND c.threadId=?
   JOIN agent_messages i ON i.id=json_extract(o.detailsJson,'$.inputMessageId')
     AND i.kind='user_input' AND i.recipientAgentId=o.actorAgentId AND i.targetRunId IS NULL
     AND i.senderAgentId='user:'||o.actorAgentId AND json_extract(i.payloadJson,'$.requestId')=c.requestId
   JOIN operations accepted ON accepted.id=i.operationKey AND accepted.kind='user_accept'
     AND accepted.state='confirmed' AND accepted.actorAgentId=i.senderAgentId AND accepted.scopeId=c.requestId
     AND json_extract(accepted.responseJson,'$.messageId')=i.id AND json_extract(accepted.responseJson,'$.replyId')=c.replyId
   JOIN conversation_messages reply ON reply.id=c.replyId AND reply.threadId=c.threadId
     AND reply.requestId=c.requestId AND reply.role='assistant' AND reply.revokedAt IS NULL
   JOIN web_process_ids p ON p.threadId=c.threadId AND p.requestId=c.requestId AND p.sourceKind='user' AND p.position IS NOT NULL
   JOIN meta n ON n.key='publicMainNode:v1:'||p.id
   WHERE o.kind='task_create' AND o.state='confirmed' AND o.scopeId='tasks'
     AND o.actorAgentId=(SELECT value FROM meta WHERE key='mainAgentId')
     AND json_extract(o.responseJson,'$.operationKey')=o.id AND json_extract(o.responseJson,'$.version')=1
     AND json_extract(o.detailsJson,'$.threadId')=c.threadId
     AND (SELECT u.audience='user' AND u.revokedAt IS NULL FROM conversation_messages u
       WHERE u.requestId=c.requestId AND u.threadId=c.threadId AND u.role='user' ORDER BY u.rowid DESC LIMIT 1)
     AND EXISTS(SELECT 1 FROM json_each(n.value,'$.turnIds') turn WHERE turn.value=json_extract(o.detailsJson,'$.turnId'))
   GROUP BY o.id HAVING count(*)=1`
 ).all(JSON.stringify([...new Set(candidates.map(({key})=>key))]),threadId);
 const byOperation=new Map(owners.map(owner=>[owner.operationKey,owner]));
 const createdByMessage=new Map<string,Map<string,{taskId:string;title:string}>>();
 for(const {message,node,target,key} of candidates){
  const owner=byOperation.get(key);
  if(!owner||owner.taskId!==target.taskId||owner.messageId!==message.id||owner.nodeId!==node.id||
     owner.requestId!==message.requestId||owner.nodeReplyId!==owner.replyId||owner.replyId!==node.replyMessageId||
     typeof owner.inputId!=='string'||!node.sourceMessageIds.includes(owner.inputId)||
     typeof owner.turnId!=='string'||!node.turnIds.includes(owner.turnId))continue;
  const title=publicActivityName(owner.title);
  if(!title)continue;
  let created=createdByMessage.get(message.id);
  if(!created)createdByMessage.set(message.id,created=new Map());
  created.set(target.taskId,{taskId:target.taskId,title});
 }
 return messages.map(message=>{
  const created=createdByMessage.get(message.id);
  return created?{...message,createdTasks:[...created.values()]}:message;
 });
}

function withFollowupTaskSources(db:DatabaseSync,messages:DisplayMessage[],threadId:string):DisplayMessage[]{
 const visible=messages.filter(message=>message.role==='assistant'&&message.threadId===threadId&&message.revokedAt==null&&message.requestId&&
  (hasMessageBody(message)||message.attachments?.length));
 const candidates=visible.filter(message=>message.process?.sourceKind==='user'&&message.process.threadId===threadId&&message.process.messageId===message.id);
 const files=visible.filter(message=>!message.process&&message.audience==='user'&&message.status==='completed'&&
  message.operationKey==='request-final:'+message.id);
 const publications=new Map<string,{processId:string;inputId:string}>();
 if(files.length){
  const fileRequests=new Map(files.map(message=>[message.id,message.requestId]));
  for(const row of db.prepare(`
   SELECT o.operationId AS processId,json_extract(o.detailsJson,'$.inputMessageId') AS inputId,
     json_extract(o.detailsJson,'$.requestId') AS requestId,json_extract(o.responseJson,'$.messageId') AS replyId
   FROM json_each(?) k CROSS JOIN operations o ON o.id=k.value
   WHERE o.kind='request_final' AND o.actorAgentId='host' AND o.scopeId='user-messages' AND o.state='confirmed'
     AND o.id='request-final:'||json_extract(o.responseJson,'$.messageId')
     AND EXISTS(SELECT 1 FROM meta n,json_each(n.value,'$.turnIds') turn
       WHERE n.key='publicMainNode:v1:'||o.operationId AND turn.value=json_extract(o.detailsJson,'$.turnId'))
  `).all(JSON.stringify(files.map(message=>message.operationKey)))){
   if(typeof row.replyId==='string'&&typeof row.processId==='string'&&typeof row.inputId==='string'&&
      typeof row.requestId==='string'&&fileRequests.get(row.replyId)===row.requestId){
    publications.set(row.replyId,{processId:row.processId,inputId:row.inputId});
   }
  }
 }
 const inputIds=[...new Set([...candidates.flatMap(message=>message.process!.sourceMessageIds),...[...publications.values()].map(source=>source.inputId)])];
 if(!inputIds.length)return messages;
 const owners=db.prepare(`
   SELECT p.id AS processId,p.messageId,c.replyId,i.id AS inputId,o.id AS operationKey,t.id AS taskId,t.title,r.version,r.id AS runId
   FROM operations o
   JOIN agent_messages i ON i.id=json_extract(o.detailsJson,'$.inputMessageId') AND i.kind='user_input'
     AND i.targetRunId IS NULL AND i.recipientAgentId=o.actorAgentId AND i.senderAgentId='user:'||o.actorAgentId
   JOIN conversation_inputs c ON c.requestId=json_extract(o.detailsJson,'$.sourceRequestId')
     AND c.threadId=json_extract(o.detailsJson,'$.threadId') AND c.requestId=json_extract(i.payloadJson,'$.requestId')
   JOIN operations accepted ON accepted.id=i.operationKey AND accepted.kind='user_accept'
     AND accepted.state='confirmed' AND accepted.actorAgentId=i.senderAgentId AND accepted.scopeId=c.requestId
     AND json_extract(accepted.responseJson,'$.messageId')=i.id AND json_extract(accepted.responseJson,'$.replyId')=c.replyId
   JOIN conversation_messages reply ON reply.id=c.replyId AND reply.threadId=c.threadId AND reply.requestId=c.requestId
     AND reply.role='assistant' AND reply.revokedAt IS NULL
   JOIN web_process_ids p ON p.threadId=c.threadId AND p.requestId=c.requestId AND p.replyId=c.replyId
     AND p.sourceKind='user' AND p.position IS NOT NULL
   JOIN meta n ON n.key='publicMainNode:v1:'||p.id
   JOIN conversation_messages anchor ON anchor.id=p.messageId AND anchor.threadId=c.threadId
     AND anchor.role='assistant' AND anchor.revokedAt IS NULL
   JOIN agent_messages w ON w.id=json_extract(o.responseJson,'$.messageId') AND w.operationKey=o.id
     AND w.kind='worker_input' AND w.senderAgentId=o.actorAgentId AND w.taskId=o.scopeId
   JOIN runs r ON r.id=w.targetRunId AND r.id=json_extract(o.responseJson,'$.runId')
     AND r.taskId=w.taskId AND r.version=w.taskVersion AND r.sourceRequestId=c.requestId
     AND r.workerId=json_extract(o.responseJson,'$.workerId') AND w.recipientAgentId='worker:'||r.workerId
   JOIN task_versions v ON v.taskId=r.taskId AND v.version=r.version
     AND (v.sourceRequestId IS NULL OR EXISTS(SELECT 1 FROM conversation_inputs source
       WHERE source.requestId=v.sourceRequestId AND source.threadId=c.threadId))
   JOIN tasks t ON t.id=v.taskId
   WHERE o.actorAgentId=(SELECT value FROM meta WHERE key='mainAgentId')
     AND o.kind='worker_message' AND o.state='confirmed' AND c.threadId=?
     AND json_extract(o.detailsJson,'$.inputMessageId') IN (SELECT value FROM json_each(?))
     AND json_extract(o.responseJson,'$.route')='followup' AND json_extract(o.responseJson,'$.state')='queued'
     AND json_extract(o.responseJson,'$.operationKey')=o.id AND json_extract(o.responseJson,'$.taskId')=r.taskId
     AND json_extract(o.responseJson,'$.version')=r.version
     AND (SELECT u.audience='user' AND u.revokedAt IS NULL AND u.status!='cancelled'
       FROM conversation_messages u WHERE u.requestId=c.requestId AND u.threadId=c.threadId AND u.role='user'
       ORDER BY u.rowid DESC LIMIT 1)
     AND EXISTS(SELECT 1 FROM json_each(n.value,'$.sourceMessageIds') input WHERE input.value=i.id)
     AND EXISTS(SELECT 1 FROM json_each(n.value,'$.turnIds') turn WHERE turn.value=json_extract(o.detailsJson,'$.turnId'))
   GROUP BY o.id HAVING count(*)=1 ORDER BY w.seq
 `).all(threadId,JSON.stringify(inputIds)) as {processId:string;messageId:string;replyId:string;inputId:string;operationKey:string;taskId:string;title:string;version:number;runId:string}[];
 const pageOwners=new Map(candidates.map(message=>[message.id,message.process!.id]));
 const sources=new Map<string,TaskMessageSource[]>();
 for(const owner of owners){
  const {processId,messageId,replyId,inputId,operationKey,taskId,version,runId}=owner,title=publicActivityName(owner.title);
  const publication=publications.get(replyId);
  const displayId=publication?.processId===processId&&publication.inputId===inputId?replyId
   :pageOwners.get(messageId)===processId?messageId:undefined;
  if(!displayId||!title)continue;
  const list=sources.get(displayId)??[];
  list.push({key:JSON.stringify([threadId,displayId,operationKey]),target:{taskId,version,runId},title,icon:'CornerDownRight',
   origin:{kind:'message',messageId:displayId,processId},phaseLabel:activityOutcomes.continue_queued,owner:'main',previewVerified:true});
  sources.set(displayId,list);
 }
 return messages.map(message=>{
  const followups=sources.get(message.id);
  return followups?{...message,taskSources:[...(message.taskSources??[]),...followups]}:message;
 });
}

// Read-only page enrichment. Inputs are the already-authorized persisted page,
// never arbitrary caller IDs or an inbox listing. No inspect/ACK/file grants.
export type TaskSourceDiagnostic=(kind:'message'|'notice'|'activity',sourceId:string,reason:
 'task_version_unverified'|'run_mismatch'|'notice_unverified'|'compaction_unverified'|'operation_unverified')=>void;
export function withTaskSources(db:DatabaseSync,messages:readonly DisplayMessage[],threadId:string,includeCoveredSources=false,report?:TaskSourceDiagnostic):DisplayMessage[]{
 const batch=(sql:string,keys:readonly string[])=>{
  const out:Record<string,any>[]=[];
  for(let at=0;at<keys.length;at+=200){const part=keys.slice(at,at+200);out.push(...db.prepare(sql.replace('$keys',part.map(()=>'?').join(','))).all(...part));}
  return out;
 };
 const eligible=messages.filter(m=>m.role==='assistant'&&m.threadId===threadId&&(hasMessageBody(m)||m.attachments?.length||m.process?.threadId===threadId&&(m.process.sourceKind==='worker'&&m.process.turnIds.length>0||
  m.process.items.some(item=>item.kind==='tool'&&item.activity?.action==='update_task'))));
 const formal=eligible.filter(m=>m.operationKey&&typeof m.taskId==='string'&&m.taskId&&typeof m.taskVersion==='number'&&Number.isSafeInteger(m.taskVersion)&&m.taskVersion>0);
 const main=db.prepare("SELECT value FROM meta WHERE key='mainAgentId'").get()?.value;
 const inputReceipt=`FROM agent_messages i JOIN agent_receipts ir ON ir.messageId=i.id AND ir.recipientAgentId=i.recipientAgentId
   JOIN operations io ON io.id=i.operationKey
   WHERE i.id=json_extract(o.detailsJson,'$.inputMessageId') AND i.targetRunId IS NULL`;
 const userInput=`i.kind='user_input' AND i.senderAgentId='user:'||i.recipientAgentId
   AND io.kind='user_accept' AND io.actorAgentId=i.senderAgentId AND io.state='confirmed'
   AND io.scopeId=json_extract(o.detailsJson,'$.sourceRequestId') AND io.scopeId=json_extract(i.payloadJson,'$.requestId')
   AND json_extract(io.responseJson,'$.messageId')=i.id
   AND json_extract(io.detailsJson,'$.turnId')=json_extract(o.detailsJson,'$.turnId')
   AND EXISTS(SELECT 1 FROM conversation_inputs c WHERE c.requestId=io.scopeId AND c.threadId=json_extract(o.detailsJson,'$.threadId')
     AND c.replyId=json_extract(io.responseJson,'$.replyId'))`;
 const hostInput=`i.senderAgentId='host' AND io.state='confirmed'
   AND ir.state IN ('received','processed') AND coalesce(ir.offeredTurnId,ir.processedBy)=json_extract(o.detailsJson,'$.turnId')
   AND CASE i.kind
    WHEN 'scheduled_message' THEN io.actorAgentId='host' AND io.kind='schedule_delivery' AND io.scopeId='scheduled-deliveries'
      AND io.operationId=json_extract(i.payloadJson,'$.deliveryId') AND json_extract(io.responseJson,'$.messageId')=i.id
      AND json_extract(i.payloadJson,'$.instanceId')=i.recipientAgentId
      AND json_extract(i.payloadJson,'$.threadId')=json_extract(o.detailsJson,'$.threadId')
      AND json_extract(io.detailsJson,'$.threadId')=json_extract(o.detailsJson,'$.threadId')
    WHEN 'archive_request' THEN io.actorAgentId=i.recipientAgentId AND io.kind='archive_request' AND io.scopeId=i.taskId
      AND i.senderRunId IS NULL AND i.senderEpoch IS NULL AND i.taskId=o.scopeId
      AND json_extract(io.detailsJson,'$.threadId')=json_extract(o.detailsJson,'$.threadId')
      AND json_extract(io.responseJson,'$.state')='queued' AND json_extract(io.responseJson,'$.messageId')=i.id
      AND json_extract(i.payloadJson,'$.revision')=json_extract(o.detailsJson,'$.expectedRevision')
    WHEN 'task_archived' THEN io.actorAgentId=i.recipientAgentId AND io.kind='archive_work' AND io.scopeId=i.taskId
      AND json_extract(io.detailsJson,'$.threadId')=json_extract(o.detailsJson,'$.threadId')
      AND json_extract(io.responseJson,'$.state')='archived' AND json_extract(io.responseJson,'$.taskId')=i.taskId
      AND json_extract(io.responseJson,'$.version')=i.taskVersion
      AND json_extract(io.responseJson,'$.revision')=json_extract(i.payloadJson,'$.revision')
    ELSE io.actorAgentId='host' AND io.scopeId=i.taskId AND EXISTS(SELECT 1 FROM runs r
      WHERE r.id=i.senderRunId AND r.taskId=i.taskId AND r.version=i.taskVersion AND i.senderEpoch<=r.epoch)
      AND (i.kind='worker_reply' AND io.kind='worker_return' AND json_extract(io.responseJson,'$.messageId')=i.id
        OR i.kind='interaction_required' AND io.kind='interaction_notice'
          AND io.operationId='interaction:'||json_extract(i.payloadJson,'$.interactionId'))
   END`;
 const sourceIds=[...new Set(eligible.flatMap(m=>m.process?.threadId===threadId&&m.process.sourceKind==='worker'&&m.process.turnIds.length?m.process.sourceMessageIds:[]))];
 const compaction="(m.kind='worker_compaction_notice' OR o.kind='worker_compaction_notice')";
 const notices=new Map(batch(`SELECT m.id,m.taskId,m.taskVersion,m.senderAgentId,m.senderRunId,m.senderEpoch,m.kind,o.actorAgentId,o.kind AS operationKind,o.state AS operationState,o.scopeId,
   coalesce(ar.offeredTurnId,ar.processedBy) AS receivedTurnId,ar.state AS receiptState,
   CASE WHEN ${compaction} AND json_valid(m.payloadJson) AND json_valid(o.responseJson) AND json_valid(o.detailsJson) THEN
     CASE WHEN json_extract(o.responseJson,'$.messageId')=m.id
       AND json_extract(m.payloadJson,'$.runId')=m.senderRunId
       AND json_type(m.payloadJson,'$.epoch')='integer' AND json_extract(m.payloadJson,'$.epoch')=m.senderEpoch AND m.senderEpoch>=0
       AND json_type(m.payloadJson,'$.threadId')='text' AND json_extract(m.payloadJson,'$.threadId')<>''
       AND json_type(m.payloadJson,'$.turnId')='text' AND json_extract(m.payloadJson,'$.turnId')<>''
       AND o.operationId='worker-compaction:'||m.senderRunId||':'||m.senderEpoch||':'||json_extract(m.payloadJson,'$.turnId')||
         CASE WHEN json_type(o.detailsJson,'$.initialCompactions') IS NULL AND json_type(o.detailsJson,'$.initialTokenBand') IS NULL THEN ''
           WHEN json_type(o.detailsJson,'$.initialCompactions')='integer' AND json_type(o.detailsJson,'$.initialTokenBand')='integer'
             AND (json_extract(o.detailsJson,'$.initialCompactions')=0 OR
               (json_extract(o.detailsJson,'$.initialCompactions')>=5 AND json_extract(o.detailsJson,'$.initialCompactions')%2=1))
             AND (json_extract(o.detailsJson,'$.initialTokenBand')=0 OR json_extract(o.detailsJson,'$.initialTokenBand')>=10)
             AND (json_extract(o.detailsJson,'$.initialCompactions')>0 OR json_extract(o.detailsJson,'$.initialTokenBand')>0)
             AND json_type(m.payloadJson,'$.compactions')='integer' AND json_extract(m.payloadJson,'$.compactions')>=json_extract(o.detailsJson,'$.initialCompactions')
             AND (json_extract(o.detailsJson,'$.initialTokenBand')=0 OR
               (json_type(m.payloadJson,'$.tokens')='integer' AND json_extract(m.payloadJson,'$.tokens')/1000000>=json_extract(o.detailsJson,'$.initialTokenBand')))
           THEN ':'||json_extract(o.detailsJson,'$.initialCompactions')||':'||json_extract(o.detailsJson,'$.initialTokenBand') END
     THEN json_extract(m.payloadJson,'$.workerId') END END AS compactionWorkerId,
   CASE WHEN NOT ${compaction} AND o.kind='worker_return' THEN json_extract(o.responseJson,'$.messageId')=m.id
     AND json_extract(m.payloadJson,'$.runId')=m.senderRunId AND json_extract(m.payloadJson,'$.epoch')=m.senderEpoch END AS replyMatches,
   CASE WHEN o.kind='archive_request' AND json_extract(o.responseJson,'$.state')='queued' AND json_extract(o.responseJson,'$.messageId')=m.id
     THEN json_extract(o.detailsJson,'$.threadId') END AS archiveRequestThread,
   CASE WHEN NOT ${compaction} AND o.kind='archive_work' THEN json_extract(o.detailsJson,'$.threadId') END AS archiveThread,
   CASE WHEN NOT ${compaction} AND o.kind='archive_work' THEN
     json_extract(o.responseJson,'$.operationKey')=o.id AND json_extract(o.responseJson,'$.taskId')=m.taskId
     AND json_extract(o.responseJson,'$.state')='archived' AND json_extract(m.payloadJson,'$.historyState')='archived'
     AND json_extract(o.responseJson,'$.version')=m.taskVersion
     AND json_type(m.payloadJson,'$.revision')='integer' AND json_extract(m.payloadJson,'$.revision')>0
     AND json_extract(o.responseJson,'$.revision')=json_extract(m.payloadJson,'$.revision')
     AND (EXISTS(SELECT 1 ${inputReceipt} AND i.recipientAgentId=m.recipientAgentId AND ((${userInput}) OR (${hostInput})))
       OR json_extract(o.detailsJson,'$.origin')='work_status' AND o.operationId GLOB 'work-status:*')
   END AS archiveMatches
   FROM agent_messages m JOIN agent_receipts ar ON ar.messageId=m.id AND ar.recipientAgentId=m.recipientAgentId
   JOIN operations o ON o.id=m.operationKey WHERE m.id IN ($keys) AND m.targetRunId IS NULL AND m.recipientAgentId=(SELECT value FROM meta WHERE key='mainAgentId')`,sourceIds).map(row=>[row.id,row]));
 const interactionNoticeIds=[...notices.values()].filter(n=>n.kind==='interaction_required'&&n.operationKind==='interaction_notice').map(n=>n.id);
 const interactions=new Map((interactionNoticeIds.length&&db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='worker_interactions'").get()?batch(`
   SELECT m.id,coalesce(c.threadId,(SELECT value FROM meta WHERE key='mainThread')) threadId,json_extract(w.details,'$.historyThreadId') AS historyThread
   FROM agent_messages m JOIN operations o ON o.id=m.operationKey
   JOIN worker_interactions w ON w.id=json_extract(m.payloadJson,'$.interactionId')
   JOIN runs r ON r.id=m.senderRunId
   LEFT JOIN conversation_inputs c ON c.requestId=json_extract(w.authority,'$.sourceRequestId')
   WHERE m.id IN ($keys) AND o.id='interaction:'||w.id AND o.operationId=o.id
     AND w.runId=r.id AND json_extract(m.payloadJson,'$.runId')=r.id AND json_extract(m.payloadJson,'$.workerId')=r.workerId
     AND w.runEpoch=m.senderEpoch AND w.taskVersion=m.taskVersion
     AND w.threadId=json_extract(m.payloadJson,'$.threadId') AND w.turnId=json_extract(m.payloadJson,'$.turnId')
     AND (json_extract(w.authority,'$.sourceRequestId') IS NULL OR c.requestId IS NOT NULL)`,interactionNoticeIds):[]).map(row=>[row.id,row]));
 const taskActions=(node:DisplayMessage['process'])=>node?.threadId===threadId?node.items.flatMap(item=>{
  if(item.kind!=='tool'||!item.activity?.target||item.activity.action.startsWith('inspect_'))return [];
  return [{item,activity:item.activity,target:item.activity.target}];
 }):[];
 const actions=eligible.flatMap(m=>taskActions(m.process));
 const titleEvents=new Map(eligible.flatMap(message=>{
  const node=message.process;
  if(includeCoveredSources||node?.threadId!==threadId)return [];
  const items=node.items.flatMap(item=>item.kind==='workerEvent'&&item.event?.title&&(
   item.event.eventKind==='delegated'&&item.event.bodySource==='description'||
   node.sourceKind==='worker'&&item.event.eventKind==='reply_received'&&item.event.sourceMessageId&&node.sourceMessageIds.includes(item.event.sourceMessageId)
  )?[{id:item.id,event:item.event}]:[]);
  return items.length?[[message.id,items] as const]:[];
 }));
 const titleSnapshots=[...titleEvents.values()].flatMap(items=>items.map(({event})=>event));
 const operations=new Map(batch(`SELECT o.id,o.actorAgentId,o.scopeId,o.kind,o.state,json_extract(o.responseJson,'$.taskId') AS responseTaskId,
   json_extract(o.responseJson,'$.version') AS responseVersion,
   CASE WHEN o.kind='worker_open' THEN json_extract(o.responseJson,'$.runId') END AS responseRunId,
   json_extract(o.detailsJson,'$.threadId') AS threadId,json_extract(o.detailsJson,'$.turnId') AS turnId,
   json_extract(o.detailsJson,'$.inputMessageId') AS inputMessageId,
   CASE WHEN o.kind='task_control' THEN
     json_extract(o.responseJson,'$.operationKey')=o.id
     AND CASE json_extract(o.detailsJson,'$.action')
       WHEN 'pause' THEN json_extract(o.responseJson,'$.state')='paused'
       WHEN 'resume' THEN json_extract(o.responseJson,'$.state')='open'
     END
     AND EXISTS(SELECT 1 ${inputReceipt} AND i.recipientAgentId=o.actorAgentId AND (
       (${userInput}) OR (${hostInput})
     )) END AS updateMatches
   FROM operations o WHERE o.id IN ($keys)`,[...new Set([...actions.map(({target})=>target.operationKey),
    ...titleSnapshots.map(event=>event.operationKey)].filter((key):key is string=>!!key))]).map(o=>[o.id,o]));
 const runIds=[...new Set([...notices.values()].flatMap(n=>typeof n.senderRunId==='string'?[n.senderRunId]:[]).concat([...actions.map(({target})=>target.runId),...titleSnapshots.map(event=>event.runId)].filter((id):id is string=>!!id)))];
 const runs=new Map(batch('SELECT id,taskId,version,epoch,workerId FROM runs WHERE id IN ($keys)',runIds).map(r=>[r.id,r]));
 const targets=[...notices.values()].map(n=>[n.taskId,n.taskVersion]).concat(actions.map(({target})=>[target.taskId,target.version]),formal.map(m=>[m.taskId,m.taskVersion]),titleSnapshots.map(event=>[event.taskId,event.version]));
 const keys=[...new Set(targets.filter(([id,version])=>typeof id==='string'&&Number.isSafeInteger(version)).map(pair=>JSON.stringify(pair)))];
 const versions=new Map<string,Record<string,any>>();
 for(let at=0;at<keys.length;at+=200){
  const rows=db.prepare(`SELECT v.taskId,v.version,t.title,c.id AS sourceMessageId FROM json_each(?) k JOIN task_versions v ON v.taskId=json_extract(k.value,'$[0]') AND v.version=json_extract(k.value,'$[1]') JOIN tasks t ON t.id=v.taskId LEFT JOIN conversation_inputs i ON i.requestId=v.sourceRequestId AND i.threadId=? LEFT JOIN conversation_messages c ON c.threadId=i.threadId AND c.requestId=i.requestId AND c.role='user' WHERE v.sourceRequestId IS NULL OR i.requestId IS NOT NULL`).all('['+keys.slice(at,at+200).join(',')+']',threadId);
  for(const row of rows){const key=JSON.stringify([row.taskId,row.version]),old=versions.get(key);versions.set(key,old?{...old,sourceMessageId:null}:row);}
 }
 type Node=NonNullable<DisplayMessage['process']>;
 const receivedIn=(notice:Record<string,any>,node:Node)=>
  ['received','processed'].includes(notice.receiptState)&&node.turnIds.includes(notice.receivedTurnId);
 const confirmedReply=(notice:Record<string,any>,node:Node)=>
  notice.kind==='worker_reply'&&notice.senderAgentId==='host'&&notice.actorAgentId==='host'&&
  notice.operationKind==='worker_return'&&notice.operationState==='confirmed'&&notice.replyMatches===1&&receivedIn(notice,node);
 const operationIn=(operation:Record<string,any>,node:Node)=>
  operation.state==='confirmed'&&operation.actorAgentId===main&&operation.threadId===threadId&&
  node.turnIds.includes(operation.turnId)&&node.sourceMessageIds.includes(operation.inputMessageId);
 const confirmedOpen=(operation:Record<string,any>,node:Node,{taskId,version,runId}:TaskMessageSource['target'])=>
  !!runId&&operation.kind==='worker_open'&&operationIn(operation,node)&&operation.scopeId===taskId&&
  operation.responseTaskId===taskId&&operation.responseVersion===version&&operation.responseRunId===runId;
 const out=new Map<string,TaskMessageSource[]>(),seen=new Set<string>();
 const archiveSources=new Map<string,NonNullable<DisplayMessage['archiveSource']>>();
 const push=(id:string,source:TaskMessageSource)=>{
  const kind=source.origin.kind==='activity'?'activity':source.origin.processId&&source.origin.messageId!==id?'notice':'message';
  const sourceId=source.origin.kind==='activity'?source.target.operationKey??source.key:source.origin.messageId;
  const v=versions.get(JSON.stringify([source.target.taskId,source.target.version]));if(!v){report?.(kind,sourceId,'task_version_unverified');return;}
  const run=source.target.runId?runs.get(source.target.runId):undefined;
  if(source.target.runId&&(!run||run.taskId!==source.target.taskId||run.version!==source.target.version)){report?.(kind,sourceId,'run_mismatch');return;}
  if(seen.has(source.key))return;seen.add(source.key);
  const list=out.get(id)??[];list.push({...source,title:publicActivityName(v.title)??'',...(v.sourceMessageId?{originalRequestMessageId:v.sourceMessageId}:{})});out.set(id,list);
 };
 for(const message of formal){
  const node=message.process?.threadId===threadId?message.process:undefined;
  push(message.id,{key:JSON.stringify([threadId,message.id,'message']),target:{taskId:message.taskId!,version:message.taskVersion!},title:'',icon:'Inbox',origin:{kind:'message',messageId:message.id,...(node?{processId:node.id}:{})},phaseLabel:'事项相关回复',owner:'main',previewVerified:true});
 }
 for(const message of eligible){
  const node=message.process?.threadId===threadId?message.process:undefined;
  const events=node?.items.flatMap(i=>i.kind==='workerEvent'&&i.event?[i.event]:[])??[];
  const eventMessages=new Set(events.map(e=>e.sourceMessageId)),eventOperations=new Set(events.map(e=>e.operationKey));
  if(node?.sourceKind==='worker'&&node.turnIds.length)for(const id of node.sourceMessageIds){
   const notice=notices.get(id),run=notice?.senderRunId?runs.get(notice.senderRunId):undefined;
   const trusted=notice&&notice.senderAgentId==='host'&&notice.operationState==='confirmed'&&notice.scopeId===notice.taskId;
   if(notice?.kind==='waiting_review'&&notice.operationKind==='waiting_review')continue;
   const runMatches=notice&&run&&run.taskId===notice.taskId&&run.version===notice.taskVersion&&notice.senderEpoch!=null&&notice.senderEpoch<=run.epoch;
   if(notice?.kind==='worker_compaction_notice'||notice?.operationKind==='worker_compaction_notice'){
    const verified=trusted&&notice.kind==='worker_compaction_notice'&&notice.operationKind==='worker_compaction_notice'&&notice.actorAgentId==='host'&&
      runMatches&&notice.compactionWorkerId===run.workerId&&receivedIn(notice,node)&&versions.has(JSON.stringify([notice.taskId,notice.taskVersion]));
    if(!verified)report?.('notice',id,'compaction_unverified');
    continue;
   }
   if(eventMessages.has(id)&&!includeCoveredSources)continue;
   if(notice?.kind==='archive_request'&&notice.senderAgentId==='host'){
    const version=versions.get(JSON.stringify([notice.taskId,notice.taskVersion]));
    if(trusted&&notice.actorAgentId===main&&notice.senderRunId==null&&notice.senderEpoch==null&&
       notice.archiveRequestThread===threadId&&receivedIn(notice,node)&&version){
     archiveSources.set(message.id,{messageId:id,taskId:notice.taskId,title:publicActivityName(version.title)??'事项名称暂不可用'});
    }
    continue;
   }
   if(!trusted){report?.('notice',id,'notice_unverified');continue;}
   const received=typeof notice.receivedTurnId==='string'&&node.turnIds.includes(notice.receivedTurnId);
   if(includeCoveredSources&&!received)continue;
   const interaction=interactions.get(id);
   const verified=notice.operationKind==='interaction_notice'
    ? notice.actorAgentId==='host'&&notice.kind==='interaction_required'&&received&&runMatches&&interaction?.threadId===threadId&&(interaction.historyThread==null||interaction.historyThread===threadId)
    : notice.operationKind==='archive_work'
     ? notice.actorAgentId===main&&notice.kind==='task_archived'&&notice.senderRunId==null&&notice.senderEpoch==null&&received&&notice.archiveThread===threadId&&notice.archiveMatches
     : notice.actorAgentId==='host'&&(notice.kind==='worker_reply'
       ? ['worker_return','notify'].includes(notice.operationKind)&&runMatches
       : notice.operationKind==='notify'&&notice.kind!=='task_archived'&&(notice.kind!=='interaction_required'||notice.senderRunId==null));
   if(!verified){report?.('notice',id,'notice_unverified');continue;}
   const previewVerified=notice.kind==='worker_reply'?confirmedReply(notice,node):receivedIn(notice,node);
   push(message.id,{key:JSON.stringify([threadId,node.id,id]),target:{taskId:notice.taskId,version:notice.taskVersion,...(run?{runId:run.id}:{})},title:'',icon:notice.kind==='worker_reply'?'MessagesSquare':'Inbox',origin:{kind:'message',processId:node.id,messageId:id},phaseLabel:notice.kind==='worker_reply'?'收到 Worker 回复':notice.kind==='task_archived'?'事项已归档':'Homer 协作事项',owner:'main',...(previewVerified?{previewVerified:true}:{})});
  }
  if(!node)continue;
  for(const {item,activity,target} of taskActions(node)){
   const operation=operations.get(target.operationKey);
   const sourceId=target.operationKey??JSON.stringify([node.id,item.id]);
   if(eventOperations.has(target.operationKey??null)&&!includeCoveredSources)continue;
   if(!operation||includeCoveredSources&&operation.state!=='confirmed'||operation.actorAgentId!==main||!(operation.scopeId===target.taskId||['task_create','worker_open'].includes(operation.kind)&&operation.responseTaskId===target.taskId)){report?.('activity',sourceId,'operation_unverified');continue;}
   const verified=operation.kind==='task_control'
    ? activity.action==='update_task'&&activity.outcome==='update_confirmed'&&item.status==='completed'&&operation.state==='confirmed'
      &&operation.responseTaskId===target.taskId&&operation.responseVersion===target.version&&!target.runId
      &&operation.threadId===threadId&&typeof operation.turnId==='string'&&node.turnIds.includes(operation.turnId)
      &&(!item.turnId||item.turnId===operation.turnId)&&node.sourceMessageIds.includes(operation.inputMessageId)&&operation.updateMatches
    : ({create_task:['task_create','worker_open'],update_task:['task_update'],stop_task:['worker_stop']} as Record<string,string[]>)[activity.action]?.includes(operation.kind);
   if(!verified){report?.('activity',sourceId,'operation_unverified');continue;}
   const previewVerified=operation.kind==='worker_open'?confirmedOpen(operation,node,target)
    : operationIn(operation,node)&&(!item.turnId||item.turnId===operation.turnId)&&operation.responseTaskId===target.taskId&&
      (operation.kind==='worker_stop'||operation.responseVersion===target.version);
   push(message.id,{key:JSON.stringify([threadId,node.id,item.id]),target,title:'',icon:activity.action==='create_task'?'Send':'CornerDownRight',origin:{kind:'activity',processId:node.id,itemId:item.id},phaseLabel:activityOutcomes[activity.outcome],owner:'main',...(previewVerified?{previewVerified:true}:{})});
  }
 }
 return messages.map(message=>{
  const node=message.process;
  const eventTargets=titleEvents.get(message.id)?.flatMap(({id,event})=>{
   const {taskId,version,runId}=event;
   if(!node||!taskId||!version||!runId||!versions.has(JSON.stringify([taskId,version])))return [];
   const run=runs.get(runId);
   if(!run||run.taskId!==taskId||run.version!==version)return [];
   if(event.eventKind==='delegated'){
    const operation=operations.get(event.operationKey);
    if(!operation||!confirmedOpen(operation,node,{taskId,version,runId}))return [];
   }else{
    const notice=notices.get(event.sourceMessageId);
    if(!notice||!confirmedReply(notice,node)||notice.scopeId!==taskId||notice.taskId!==taskId||
       notice.taskVersion!==version||notice.senderRunId!==runId||notice.senderEpoch==null||notice.senderEpoch>run.epoch)return [];
   }
   return [[id,{taskId,version,runId}]] as const;
  });
  return {...message,...(archiveSources.has(message.id)?{archiveSource:archiveSources.get(message.id)}:{}),...(out.has(message.id)?{taskSources:out.get(message.id)}:{}),
   ...(eventTargets?.length?{taskEventTargets:Object.fromEntries(eventTargets)}:{})};
 });
}
import {withDirectChannelReceipts,withMessageReceipts} from './message-receipts.js';
import { readTaskOverview, readTaskDetail, readTaskSummary } from './task-overview.js';
import { businessOptions,projectQuestions } from './question-schema.js';
import {revealAttachmentFile} from './artifact-reveal.js';
import type { Homer } from "./service.js";
import { CONVERSATION_VIEW,type WebBridge,type DispatchQueuePage,type WebArtifact,type MessageAttachment,type WebApproval } from "./web-contract.js";

const explicitQuestionReceipt=`EXISTS(
    SELECT 1 FROM operations a JOIN agent_messages m ON m.operationKey=a.id
    WHERE a.kind='user_accept' AND a.state='confirmed' AND a.scopeId=c.requestId
      AND a.actorAgentId='user:'||(SELECT value FROM meta WHERE key='mainAgentId')
      AND m.kind='user_input' AND m.senderAgentId=a.actorAgentId
      AND m.recipientAgentId=(SELECT value FROM meta WHERE key='mainAgentId')
      AND json_extract(m.payloadJson,'$.requestId')=c.requestId
      AND json_extract(a.responseJson,'$.messageId')=m.id
      AND json_extract(a.responseJson,'$.replyId')=c.replyId
      AND json_extract(a.detailsJson,'$.interactionId')=w.id)`;

const interactionTask=`(SELECT r.taskId FROM runs r WHERE r.id=CASE WHEN w.runId LIKE 'main-native:worker-native:%' THEN substr(w.runId,27) ELSE w.runId END
    AND (w.runId LIKE 'main-native:worker-native:%' OR r.version=w.taskVersion AND r.threadId=w.threadId AND r.turnId=w.turnId))`;

// Enrich only the authorized page. User decisions stay on their original message;
// the projection cannot grant authority or release an interaction callback.
function verifiedInteractionResponses(db:DatabaseSync,requests:readonly string[],threadId:string){
 if(!requests.length)return [];
 const rows=db.prepare(`SELECT w.id,w.kind,w.source,w.runId,w.userQuestion,w.responseUserText,u.text userText,u.quote userQuote,
  json_extract(w.details,'$.approval') approval,json_extract(w.details,'$.method') method,
  json_extract(w.details,'$.params.questions') questions,w.decision,w.state,w.deliveredAt,w.code,
  ${interactionTask} taskId,source.requestId sourceRequestId,c.requestId,c.replyId,u.id userId
  FROM worker_interactions w
  JOIN conversation_inputs c ON c.requestId=w.responseUserMessageId AND c.threadId=?
  JOIN conversation_messages u ON u.threadId=c.threadId AND u.requestId=c.requestId AND u.role='user'
  LEFT JOIN conversation_inputs source ON source.requestId=json_extract(w.authority,'$.sourceRequestId') AND source.threadId=c.threadId
  WHERE w.responseUserMessageId IN (${requests.map(()=>'?').join(',')})
  AND (source.requestId IS NOT NULL
    OR ((json_extract(w.authority,'$.sourceRequestId') IS NULL OR json_extract(w.details,'$.method')='homer_preview_location')
      AND json_extract(w.details,'$.historyThreadId')=c.threadId)
    OR (json_extract(w.authority,'$.sourceRequestId') IS NULL AND w.source='ask_main'
      AND c.threadId=(SELECT value FROM meta WHERE key='mainThread')
      AND EXISTS(SELECT 1 FROM runs r WHERE r.id=w.runId AND r.threadId=w.threadId AND r.turnId=w.turnId AND r.version=w.taskVersion)))
  AND (w.source!='ask_main' OR w.kind!='question' OR ${explicitQuestionReceipt})
  AND (json_type(w.details,'$.historyThreadId') IS NULL OR json_extract(w.details,'$.historyThreadId')=c.threadId)`)
  .all(threadId,...requests) as {id:string;kind:'authorization'|'question';source:string;runId:string;userQuestion:string|null;responseUserText:string;userText:string;userQuote:string|null;approval:string|null;method:string|null;questions:string|null;decision:string|null;state:string;deliveredAt:number|null;code:string|null;taskId:string|null;sourceRequestId:string|null;requestId:string;replyId:string;userId:string}[];
 const byRequest=new Map<string,typeof rows[number]|null>();
 for(const row of rows)byRequest.set(row.requestId,byRequest.has(row.requestId)?null:row);
 return [...byRequest.values()].filter((row):row is typeof rows[number]=>{
  if(!row)return false;
  if(row.userText===row.responseUserText)return true;
  if(row.kind!=='question'||row.source!=='ask_main'||!row.userQuote)return false;
  try{return conversationUserText({text:row.userText,...decodeConversationReferences(row.userQuote)})===row.responseUserText;}
  catch{return false;}
 });
}

export function recordWorkerHistoryRelations(db:DatabaseSync,threadId:string,messages:DisplayMessage[],repair=false){
 const insert=db.prepare(`INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId)
   ${repair?'SELECT taskId,messageId FROM temp.question_membership_repair WHERE taskId=? AND messageId=?':'VALUES(?,?)'}`);
 const workerAnswers=messages.filter(m=>m.process?.sourceKind==='worker'&&m.role==='assistant'&&m.audience==='user'
   &&m.revokedAt==null&&m.status!=='cancelled'&&m.process.state==='worked'
   &&!['unknown','failed','interrupted'].includes(m.process.status??''));
 for(const message of withTaskSources(db,workerAnswers,threadId,true))
  for(const source of message.taskSources??[])
   if(source.previewVerified&&source.origin.kind==='message'&&source.origin.processId===message.process?.id)
    insert.run(source.target.taskId,message.id);
}

export function backfillWorkerHistoryRelations(db:DatabaseSync,repair=false){
 const thread=db.prepare("SELECT value FROM meta WHERE key='mainThread'").get()?.value;
 if(typeof thread!=='string'||!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='conversation_message_tasks'").get())return;
 const select=db.prepare(`SELECT n.key,n.value,m.* FROM meta n JOIN conversation_messages m ON m.id=json_extract(n.value,'$.messageId')
   WHERE n.key GLOB 'publicMainNode:v1:*' AND n.key>? AND m.threadId=?
     AND json_extract(n.value,'$.sourceKind')='worker' AND json_extract(n.value,'$.threadId')=m.threadId
     AND m.role='assistant' AND m.audience='user' AND m.revokedAt IS NULL AND m.status!='cancelled'
   ${repair?'AND m.id IN (SELECT messageId FROM temp.question_membership_repair)':''}
   ORDER BY n.key LIMIT 100`);
 let after='';
 for(;;){
  const rows=select.all(after,thread);
  if(!rows.length)break;
  recordWorkerHistoryRelations(db,thread,rows.map(({key:_key,value,...message})=>
   ({...message,process:JSON.parse(String(value))}) as DisplayMessage),repair);
  after=String(rows.at(-1)!.key);
 }
}

export function recordInteractionTaskRelations(db:DatabaseSync,threadId:string,requests:readonly string[],repair=false){
 const insert=db.prepare(`INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId)
   SELECT ?,id FROM conversation_messages WHERE id=? AND threadId=?
   ${repair?'AND (?,id) IN (SELECT taskId,messageId FROM temp.question_membership_repair)':''}`);
 const sourceTasks=db.prepare(`SELECT r.taskId FROM conversation_message_tasks r
   JOIN conversation_messages u ON u.id=r.messageId WHERE u.threadId=? AND u.requestId=?
     AND u.role='user' AND u.audience='user' AND u.revokedAt IS NULL AND u.status!='cancelled'`);
 for(const row of verifiedInteractionResponses(db,requests,threadId)){
  if(row.state==='pending_main'||row.state==='pending_user')continue;
  const tasks=row.taskId?[row.taskId]:row.sourceRequestId
    ?sourceTasks.all(threadId,row.sourceRequestId).map(task=>String(task.taskId)):[];
  for(const taskId of tasks){
   for(const id of [row.userId,row.replyId,'input-outcome:'+row.replyId])
    insert.run(taskId,id,threadId,...(repair?[taskId]:[]));
  }
 }
}

export function backfillInteractionTaskRelations(db:DatabaseSync,repair=false){
 const thread=db.prepare("SELECT value FROM meta WHERE key='mainThread'").get()?.value;
 if(typeof thread!=='string'||db.prepare("SELECT count(*) n FROM sqlite_schema WHERE name IN ('worker_interactions','conversation_message_tasks')").get()?.n!==2)return;
 const requests=db.prepare(`SELECT DISTINCT w.responseUserMessageId id FROM worker_interactions w
   WHERE w.responseUserMessageId IS NOT NULL AND w.state NOT IN ('pending_main','pending_user')
   ${repair?`AND EXISTS(SELECT 1 FROM conversation_inputs c WHERE c.requestId=w.responseUserMessageId
      AND (EXISTS(SELECT 1 FROM conversation_messages u
        JOIN temp.question_membership_repair t ON t.messageId=u.id
        WHERE u.threadId=c.threadId AND u.requestId=c.requestId AND u.role='user')
       OR EXISTS(SELECT 1 FROM temp.question_membership_repair t WHERE t.messageId IN (c.replyId,'input-outcome:'||c.replyId))))`:''}`).all().map(row=>String(row.id));
 for(let offset=0;offset<requests.length;offset+=200)
  recordInteractionTaskRelations(db,thread,requests.slice(offset,offset+200),repair);
}

export function repairImplicitQuestionTaskRelations(db:DatabaseSync) {
 if(!db.prepare("SELECT 1 FROM sqlite_schema WHERE name='worker_interactions'").get())return;
 db.exec(`CREATE TEMP TABLE question_membership_repair(
   taskId TEXT NOT NULL,messageId TEXT NOT NULL,PRIMARY KEY(taskId,messageId)
 ) WITHOUT ROWID;
 CREATE INDEX temp.question_membership_repair_message ON question_membership_repair(messageId)`);
 try{
  // Include historical approval inheritance when finding stale rows. Refill
  // rechecks active approval sources through backfillInteractionTaskRelations.
  const affected=db.prepare(`WITH RECURSIVE ${taskMembershipEdges(true)},
   inheritedReceipts(original,userId,threadId,replyId) AS MATERIALIZED (
    SELECT source.id,u.id,c.threadId,c.replyId
    FROM worker_interactions w
    CROSS JOIN conversation_inputs c ON c.requestId=w.responseUserMessageId
    CROSS JOIN conversation_messages u ON u.threadId=c.threadId AND u.requestId=c.requestId AND u.role='user'
    CROSS JOIN conversation_messages source ON source.threadId=c.threadId AND source.role='user'
      AND source.requestId=json_extract(w.authority,'$.sourceRequestId')
    WHERE w.state NOT IN ('pending_main','pending_user') AND ${interactionTask} IS NULL
      AND (json_type(w.details,'$.historyThreadId') IS NULL OR json_extract(w.details,'$.historyThreadId')=c.threadId)
   ), historyEdges(original,derived) AS MATERIALIZED (
    SELECT original,derived FROM edges
    UNION ALL SELECT original,userId FROM inheritedReceipts
    UNION ALL SELECT q.original,m.id FROM inheritedReceipts q
     CROSS JOIN conversation_messages m ON m.id=q.replyId AND m.threadId=q.threadId
    UNION ALL SELECT q.original,m.id FROM inheritedReceipts q
     CROSS JOIN conversation_messages m ON m.id='input-outcome:'||q.replyId AND m.threadId=q.threadId
   ),
   seeds(taskId,userId,threadId,replyId) AS (
    SELECT coalesce(r.taskId,original.taskId),u.id,c.threadId,c.replyId
    FROM worker_interactions w
    JOIN conversation_inputs c ON c.requestId=w.responseUserMessageId
    JOIN conversation_messages u ON u.requestId=c.requestId AND u.threadId=c.threadId AND u.role='user'
    LEFT JOIN runs r ON r.id=w.runId AND r.version=w.taskVersion AND r.threadId=w.threadId AND r.turnId=w.turnId
    LEFT JOIN conversation_messages source ON r.taskId IS NULL AND source.threadId=c.threadId AND source.role='user'
      AND source.requestId=json_extract(w.authority,'$.sourceRequestId')
    LEFT JOIN conversation_message_tasks original ON original.messageId=source.id
    WHERE w.source='ask_main' AND w.kind='question' AND NOT ${explicitQuestionReceipt}
      AND coalesce(r.taskId,original.taskId) IS NOT NULL
   ), affected(taskId,messageId) AS (
    SELECT s.taskId,m.id FROM seeds s CROSS JOIN conversation_messages m ON m.threadId=s.threadId
      AND m.id IN (s.userId,s.replyId,'input-outcome:'||s.replyId)
    UNION SELECT a.taskId,e.derived FROM affected a JOIN historyEdges e ON e.original=a.messageId
   )
   INSERT INTO temp.question_membership_repair(taskId,messageId)
   SELECT r.taskId,r.messageId FROM affected a JOIN conversation_message_tasks r
     ON r.taskId=a.taskId AND r.messageId=a.messageId WHERE r.deliveryTaskVersion IS NULL`).run();
  if(!affected.changes)return;
  db.exec('DELETE FROM conversation_message_tasks WHERE (taskId,messageId) IN (SELECT taskId,messageId FROM temp.question_membership_repair)');
  backfillConversationTaskRoots(db,true);
  backfillWorkerHistoryRelations(db,true);
  // A restored quote may itself be the independent source for an explicit answer.
  // Each pass only inserts members from the finite repair set.
  const changes=db.prepare('SELECT total_changes() AS count');
  let previous;
  do{
   previous=changes.get()?.count;
   refillQuestionMembershipEdges(db);
   backfillInteractionTaskRelations(db,true);
  }while(changes.get()?.count!==previous);
 }finally{db.exec('DROP TABLE temp.question_membership_repair');}
}

function visibleApprovalSource(db:DatabaseSync,threadId:string,requestId?:string|null){
 if(!requestId)return undefined;
 const rows=db.prepare(`SELECT id FROM conversation_messages
   WHERE threadId=? AND requestId=? AND role='user' AND audience='user'
     AND revokedAt IS NULL AND status='completed' LIMIT 2`).all(threadId,requestId);
 return rows.length===1?String(rows[0]!.id):undefined;
}

export function withInteractionResponses(db:DatabaseSync,messages:readonly DisplayMessage[],threadId:string):DisplayMessage[]{
 const requests=[...new Set(messages.flatMap(m=>m.threadId===threadId&&m.requestId?[m.requestId]:[]))];
 const cards=new Map<string,NonNullable<DisplayMessage['interaction']>>(),hidden=new Set<string>();
 const text=(value:unknown):value is string=>typeof value==='string'&&!!value.trim();
 for(const row of verifiedInteractionResponses(db,requests,threadId)){
  const approval:WebApproval|undefined=row.approval?JSON.parse(row.approval):undefined;
  const card:NonNullable<DisplayMessage['interaction']>={id:row.id,kind:row.kind,title:row.userQuestion??'',answers:row.userText.trim()?[{text:row.userText}]:[]};
  if(row.kind==='authorization'){
   const sourceMessageId=row.sourceRequestId!==row.requestId?visibleApprovalSource(db,threadId,row.sourceRequestId):undefined;
   if(sourceMessageId)card.sourceMessageId=sourceMessageId;
   card.title=text(approval?.title)?approval.title:'';
   const description=[approval?.context,approval?.explanation];
   if(row.deliveredAt!==null)description.push(approval?.rememberLocation?'决定已交给原网页。':'原回调已确认收到决定。');
   else if(row.code==='interaction_send_unconfirmed'||row.code==='interaction_send_failed')description.push('决定的回传结果未确认。');
   else if(row.state==='expired'||row.state==='cancelled'&&row.code!=='interaction_user_cancelled')description.push('原请求已失效。');
   else if(row.state==='pending_user'&&!row.runId.startsWith('main-native:'))description.push('已接收决定，等待荷马回复原请求。');
   else description.push('已接收决定，等待原回调确认。');
   // Commands and permission paths have no separate object field in old records.
   if(['item/commandExecution/requestApproval','item/permissions/requestApproval'].includes(row.method??''))description.push(approval?.details);
   const parts=[...new Set(description.filter(text))].filter(value=>value!==card.title&&value!==approval?.scope);
   if(parts.length)card.description=parts.join('\n');
   if(text(approval?.scope))card.scope=approval.scope;
   card.answers=[{text:({'允许本次操作':'你已允许本次操作','记住此站点':'你已选择记住此站点','拒绝本次操作':'你已拒绝本次操作','取消本次请求':'你已取消本次请求'} as Record<string,string>)[row.responseUserText]??row.responseUserText}];
  }else if(row.source==='ask_main'){
   card.mainQuestion=true;
  }else if(row.runId.startsWith('main-native:')&&row.method==='item/tool/requestUserInput'){
   const questions=projectQuestions('question',{questions:row.questions?JSON.parse(row.questions):undefined});
   const answers=row.decision?JSON.parse(row.decision).answers:undefined;
   if(questions&&answers&&typeof answers==='object'&&!Array.isArray(answers)&&Object.keys(answers).length===questions.length&&questions.every(q=>Array.isArray(answers[q.id])&&answers[q.id].length&&answers[q.id].every(text))){
    card.title=questions.length===1?questions[0]!.question:'';
    card.answers=questions.map(q=>({...(!card.title?{question:q.question}:{}),text:answers[q.id].join('\n')}));
   }else card.unavailable=true;
  }
  if(!card.title&&!card.answers.some(a=>a.question))card.unavailable=true;
  cards.set(row.userId,card);
  const reply=messages.find(m=>m.id===row.replyId);
  if(row.runId.startsWith('main-native:')&&reply?.role==='assistant'&&reply.status==='completed'&&!reply.process&&!reply.attachments?.length&&!reply.media?.length&&[
   '已批准本次操作，等待执行结果。','已拒绝本次操作。','已记录取消，等待原生处理。','已提交本轮补充。'
  ].includes(reply.text))hidden.add(row.replyId);
 }
 return messages.filter(m=>!hidden.has(m.id)).map(m=>cards.has(m.id)?{...m,interaction:cards.get(m.id)}:m);
}

export function homerWebBridge(app: Homer,{draftUpload=true,reportTaskSource}:{draftUpload?:boolean;reportTaskSource?:TaskSourceDiagnostic}={}): WebBridge {
  app.registerWebSurface(draftUpload);
  const files=(messages:readonly import('./web-history.js').ConversationMessage[]):WebArtifact[]=>messages.flatMap(message=>{
    if(message.role!=='assistant'||message.audience!=='user'||message.revokedAt!=null||message.status!=='completed')return [];
    const destinations=message.attachments?.length?app.finalAttachmentDestinations(message.id):[];
    return (message.attachments??[]).flatMap((ref,index)=>{
      const asset=app.media.asset(ref);
      if(!app.media.originalAvailable(asset)||!asset.hash)return [];
      return [{...ref,id:JSON.stringify([message.id,ref.assetId,ref.revision]),messageId:message.id,
        title:asset.filename,sha256:asset.hash,size:asset.size,...(asset.sourcePath?{localOriginal:true as const}:{}),...(destinations[index]?{destination:destinations[index]}:{})}];
    });
  });
  const taskFiles=(id:string)=>{
    const thread=app.store.meta('mainThread')!;
    const rows=app.store.db.prepare(`SELECT m.id FROM conversation_message_tasks relation JOIN conversation_messages m ON m.id=relation.messageId
      WHERE m.threadId=? AND relation.taskId=? AND EXISTS(SELECT 1 FROM conversation_attachments a WHERE a.messageId=m.id) AND m.role='assistant' AND m.audience='user' AND m.revokedAt IS NULL AND m.status='completed'
      ORDER BY m.rowid DESC LIMIT 81`).all(thread,id);
    return {artifacts:files(app.history.byIds(thread,rows.slice(0,80).map(row=>String(row.id)))),moreArtifacts:rows.length>80};
  };
  const origin=async(input:MessageAttachment&{includeOriginal?:boolean})=>{
    const message=app.attachmentMessage(input);
    const asset=app.media.asset(input);
    return {message,files:files([message]),...(input.includeOriginal&&asset.sourcePath&&app.media.originalAvailable(asset)?{originalPath:asset.sourcePath}:{})};
  };
  const pageReader=()=>app.webHistoryPages();
  const addReceipts=(messages:DisplayMessage[],thread:string,taskId?:string)=>withMessageReceipts(app.store.db,
    withCreatedTasks(app.store.db,messages,thread),thread,ref=>app.visibleScheduleSource(ref),taskId);
  const epoch=(value:string)=>{if(value!==app.webReadEpoch)throw Error('history_epoch_changed');};
  const withMedia=(message:DisplayMessage)=>({...message,
    ...(message.attachments?{media:message.attachments.map(ref=>app.media.view(ref))}:{}),
    ...(message.source?.attachments?{source:{...message.source,media:message.source.attachments.map(ref=>app.media.view(ref))}}:{})});
  const withMessageSkills=(messages:DisplayMessage[],threadId:string,desktop:boolean)=>{
    if(!desktop)return messages;
    const visibleUsers=messages.filter(message=>message.role==='user'&&!message.interaction&&message.audience==='user'&&
      message.revokedAt==null&&message.status!=='cancelled'&&message.text.includes('$'));
    const references=new Map(app.history.byIds(threadId,visibleUsers.map(message=>message.id),true)
      .filter(message=>message.skills?.length).map(message=>[message.id,message.skills!]));
    return messages.map(message=>references.has(message.id)?{...message,skills:references.get(message.id)}:message);
  };
  const mainMessages=(messages:DisplayMessage[],thread:string)=>{
    const db=app.store.db;
    const projected=withInteractionResponses(db,addReceipts(withFollowupTaskSources(db,withTaskSources(db,messages,thread,false,reportTaskSource),thread),thread),thread);
    return withAssociatedTasks(db,withDirectChannelReceipts(db,projected,thread,app.channels),thread);
  };
  const favoriteScope=({threadId,readEpoch}:WebSendScope)=>{
    epoch(readEpoch);
    if(!threadId||threadId!==app.store.meta('mainThread'))throw Error('favorite_scope_changed');
    return threadId;
  };
  const favoriteMessages=(threadId:string,candidates:ReturnType<WebHistoryPages['favoriteCandidates']>)=>{
    const messages=withInteractionResponses(app.store.db,pageReader().favoriteProjection(threadId,candidates),threadId);
    const byId=new Map(messages.map(message=>[message.id,message]));
    return candidates.flatMap<{messageId:string;favorite:0|1;message?:DisplayMessage}>(row=>{
      const message=byId.get(row.messageId);
      if(!message)return [];
      if(row.revokedAt!=null)return [{...row,message:undefined}];
      if(message.revokedAt!=null||message.status!=='completed'||message.interaction||
        message.role==='assistant'&&!hasMessageBody(message)&&!message.source&&!files([message]).some(file=>!file.destination))return [];
      return [{...row,message}];
    });
  };
  const favoriteStatus=(threadId:string,ids:string[])=>Object.fromEntries(
    favoriteMessages(threadId,pageReader().favoriteCandidates(threadId,{ids:[...new Set(ids)]}))
      .flatMap(row=>row.message?[[row.messageId,Boolean(row.favorite)]]:[]));
  // Worker events already contain their immutable, explicitly public snapshot.
  const page=(request:import('./web-history-pages.js').HistoryPageRequest={},desktop=false)=>{
    const result=pageReader().read(app.store.meta('mainThread')!,request);
    const artifacts=files(result.messages);
    const requests=[...new Set(result.messages.flatMap(m=>m.requestId?[m.requestId]:[]))];
    let inactiveMore=false;
    const inactiveInteractions=requests.flatMap(source=>{const rows=app.store.db.prepare(`WITH cancelled AS (
      SELECT id,rowid position FROM worker_interactions WHERE json_extract(authority,'$.sourceRequestId')=? AND state='cancelled' ORDER BY rowid LIMIT 81),expired AS (
      SELECT id,rowid position FROM worker_interactions WHERE json_extract(authority,'$.sourceRequestId')=? AND state='expired' ORDER BY rowid LIMIT 81)
      SELECT id FROM (SELECT * FROM cancelled UNION ALL SELECT * FROM expired) ORDER BY position LIMIT 81`).all(source,source);if(rows.length>80)inactiveMore=true;return rows.slice(0,80);}).flatMap(({id})=>{
      const item=app.interactions.inspect(String(id));if(typeof item.details.historyThreadId==='string'&&item.details.historyThreadId!==result.threadId)return [];
      const process=result.messages.find(m=>m.process?.threadId===item.threadId&&m.process.turnIds.includes(item.turnId))?.process;
      const user=result.messages.find(m=>m.role==='user'&&m.requestId===item.authority.sourceRequestId);
      if(!process&&!user)return [];
      return [{id:item.id,kind:item.kind,state:item.state as 'cancelled'|'expired',...(item.code?{code:item.code}:{}),sourceRequestId:item.authority.sourceRequestId,...(process?{processId:process.id}:{messageId:user!.id})}];
    });
    const messages=mainMessages(result.messages,result.threadId).map(withMedia);
    return {...result,artifacts,inactiveInteractions,inactiveMore,messages:withMessageSkills(messages,result.threadId,desktop)};
  };
  const queuePage=(after=0,tolerateMissing=false)=>{const page=pageReader().queuePage(after,tolerateMissing);return {...page,items:page.items.map(item=>({...item,user:{...item.user,...(item.user.attachments?{media:item.user.attachments.map(ref=>app.media.view(ref))}:{})}}))};};
  type ApprovalRecord=ReturnType<Homer['interactions']['inspect']>;
  const approvalSource=(item:ApprovalRecord,threadId:string)=>{
    const db=app.store.db;
    const sourceMessageId=visibleApprovalSource(db,threadId,item.authority.sourceRequestId);
    const legacyWorkerPrefix='main-native:worker-native:';
    const legacyWorker=item.runId.startsWith(legacyWorkerPrefix);
    const main=!legacyWorker&&item.runId.startsWith('main-native:');
    const tasks=main?(sourceMessageId?db.prepare(`SELECT t.id,t.title,t.historyState FROM conversation_message_tasks m
      JOIN tasks t ON t.id=m.taskId WHERE m.messageId=? LIMIT 2`).all(sourceMessageId):[]):
      db.prepare(`SELECT t.id,t.title,t.historyState FROM runs r JOIN tasks t ON t.id=r.taskId
        WHERE r.id=? AND (?=1 OR r.epoch=? AND r.version=?) AND r.threadId=? AND r.turnId=?
          AND r.status='running' AND r.stopRequestedAt IS NULL AND t.headVersion=r.version`)
        .all(legacyWorker?item.runId.slice(legacyWorkerPrefix.length):item.runId,Number(legacyWorker),item.runEpoch??null,item.taskVersion??null,item.threadId,item.turnId);
    const task=tasks.length===1&&tasks[0]?.historyState==='visible'?tasks[0]:undefined;
    return {id:item.id,sourceMessageId,taskId:task?String(task.id):undefined,workTitle:task?String(task.title):main?'主对话':undefined};
  };
  const approvalView=(item:ApprovalRecord,source:ReturnType<typeof approvalSource>):WebInteraction=>({
    ...source,runId:item.runId,kind:'authorization',question:item.userQuestion??'需要你确认',reason:item.escalationReason,
    ...(item.details.approval?{approval:projectAuthorization(item.details)}:{}),
    ...(item.details.method==='mcpServer/elicitation/request'&&(item.details.params as any)?._meta?.codex_approval_kind==='mcp_tool_call'?{canCancel:true as const}:{}),
  });
  const userApprovals=(threadId:string)=>app.interactions.userApprovals(threadId).map(item=>({item,source:approvalSource(item,threadId)}));
  const interactionPage=(after=0,approvals=userApprovals(app.store.meta('mainThread')!))=>{
    if(!Number.isSafeInteger(after)||after<0)throw Error('history_cursor_invalid');
    const byId=new Map(approvals.map(({item,source})=>[item.id,source]));
    const rows=app.store.db.prepare(`SELECT id,rowid position FROM worker_interactions
      WHERE state='pending_user' AND responseUserMessageId IS NULL AND json_extract(details,'$.standardElicitation') IS NULL
        AND (kind='question' OR id IN (SELECT value FROM json_each(?))) AND rowid>? ORDER BY rowid LIMIT 81`)
      .all(JSON.stringify([...byId.keys()]),after),selected=rows.slice(0,80);
    const facts=new Map(selected.length?app.store.db.prepare(`SELECT i.id,t.id taskId,t.title,(SELECT id FROM conversation_messages c WHERE c.threadId=? AND c.requestId=json_extract(i.authority,'$.sourceRequestId') AND c.role='user' ORDER BY c.rowid DESC LIMIT 1) sourceMessageId
      FROM worker_interactions i LEFT JOIN runs r ON r.id=CASE WHEN i.runId LIKE 'main-native:worker-native:%' THEN substr(i.runId,27) ELSE i.runId END LEFT JOIN tasks t ON t.id=r.taskId WHERE i.kind='question' AND i.id IN (${selected.map(()=>'?').join(',')})`).all(app.store.meta('mainThread')!,...selected.map(row=>String(row.id))).map(row=>[String(row.id),row]):[]);
    return {items:selected.map(({id})=>app.interactions.inspect(String(id))).map(item=>{
      const source=byId.get(item.id);
      if(source)return approvalView(item,source);
      const fact=facts.get(item.id);
      return {id:item.id,runId:item.runId,kind:item.kind,...(fact?.taskId?{taskId:String(fact.taskId)}:{}),
        workTitle:String(fact?.title??(item.runId.startsWith('main-native:worker-native:')?'后台原生请求':item.runId.startsWith('main-native:')?'主对话':'后台工作')),
        sourceRequestId:item.authority.sourceRequestId,...(fact?.sourceMessageId?{sourceMessageId:String(fact.sourceMessageId)}:{}),
        ...(item.source==='ask_main'&&item.kind==='question'?{mainQuestion:true as const,...(item.details.userOptions?{options:businessOptions(item.details.userOptions)}:{})}:{}),
        question:item.userQuestion??'请补充完成这项工作所需的信息。',reason:item.escalationReason,
        questions:item.runId.startsWith('main-native:')?projectQuestions(item.kind,item.details):undefined};
    }),after:rows.length>80?Number(selected.at(-1)!.position):null};
  };
  return {
    favorites:{
      status:async input=>favoriteStatus(favoriteScope(input),input.ids),
      page:async (input,desktop=false)=>{
        const threadId=favoriteScope(input),rows=pageReader().favoriteCandidates(threadId,{after:input.after,before:input.before});
        const candidates=rows.slice(0,40),edge=candidates.at(-1),backwards=input.before!==undefined;
        const cursor=rows.length>40&&edge?{position:edge.position,role:edge.role,messageId:edge.messageId}:null;
        if(backwards)candidates.reverse();
        const visible=favoriteMessages(threadId,candidates),messages=mainMessages(visible.flatMap(row=>row.message?[row.message]:[]),threadId);
        const byId=new Map(withMessageSkills(messages,threadId,desktop).map(message=>[message.id,withMedia(message)]));
        return {
          items:visible.map(({messageId})=>({messageId,...(byId.has(messageId)?{message:byId.get(messageId)!}:{})})),
          artifacts:files(messages),
          after:backwards?null:cursor,
          ...(backwards?{before:cursor}:{}),
        };
      },
      set:async input=>{
        const threadId=favoriteScope(input),{messageId,favorite}=input,db=app.store.db;
        if(!favorite){
          db.prepare('DELETE FROM conversation_favorites WHERE messageId=(SELECT id FROM conversation_messages WHERE id=? AND threadId=?)').run(messageId,threadId);
          return {favorite};
        }
        const reader=pageReader();
        return app.store.transaction(()=>{
          const [row]=reader.favoriteCandidates(threadId,{ids:[messageId]});
          if(!row||!favoriteMessages(threadId,[row])[0]?.message)throw Error('favorite_message_unavailable');
          db.prepare('INSERT OR IGNORE INTO conversation_favorites(messageId) VALUES(?)').run(messageId);
          return {favorite};
        });
      },
    },
    history:{
      page:async (input,desktop=false)=>{
        epoch(input.readEpoch);
        if(!input.request.taskId){
          const {favoriteOrigin,around,messageLink}=input.request;
          if(favoriteOrigin&&(!around||!Object.hasOwn(favoriteStatus(app.store.meta('mainThread')!,[around]),around)))
            throw Error('favorite_message_unavailable');
          const result=page(input.request,desktop);
          if(messageLink&&!result.messages.some(message=>message.id===around&&historyMessageParts(message).length))
            throw Error('history_message_not_found');
          return result;
        }
        const db=app.store.db,thread=app.store.meta('mainThread')!;
        const result=readTaskConversation(db,pageReader(),thread,input.readEpoch,input.request,{
          responses:requests=>verifiedInteractionResponses(db,requests,thread).filter(row=>!['pending_user','pending_main'].includes(row.state)),
          related:messages=>addReceipts(withTaskSources(db,messages,thread,true,reportTaskSource),thread,input.request.taskId),
          message:id=>app.history.message(id),
        });
        const messages=withInteractionResponses(app.store.db,result.messages,result.threadId).map(message=>({...message,
          ...(message.attachments?{media:message.attachments.map(ref=>app.media.view(ref))}:{}),
          ...(message.source?.attachments?{source:{...message.source,media:message.source.attachments.map(ref=>app.media.view(ref))}}:{})}));
        if(input.request.around&&!messages.some(message=>message.id===input.request.around))throw Error('history_message_not_found');
        return {...result,taskTitleRevision:pageReader().taskTitleRevision,
          messages:withAssociatedTasks(db,withMessageSkills(messages,thread,desktop),thread),artifacts:files(messages)};
      },
      process:async input=>{
        epoch(input.readEpoch);const thread=app.store.meta('mainThread')!,node=pageReader().process(input.id,thread);
        const activityLinks:Record<string,import('./activity-facts.js').ActivityLink>={};
        // Opening the process reads facts only. Resolve navigation/file grants
        // for one explicitly selected activity, never every completed call.
        const item=input.itemId===undefined?undefined:node.items.find(item=>item.id===input.itemId);
        if(input.itemId!==undefined&&!item)throw Error('history_activity_not_found');
        if(item){
          const target=item.kind==='tool'?item.activity?.target:item.kind==='worker'?{taskId:item.taskId,version:item.version,...(item.runId?{runId:item.runId}:{})}:undefined;
          const link=target?app.tasks.activityLink(target,thread):undefined;if(link)activityLinks[item.id]=link;
        }
        return {...node,activityLinks};
      },
      resolve:async input=>{
        epoch(input.readEpoch);const thread=app.store.meta('mainThread')!;
        const message=app.store.db.prepare('SELECT id,requestId FROM conversation_messages WHERE threadId=? AND id=?').get(thread,input.id);if(!message)throw Error('history_message_not_found');
        const requestId=message.requestId??app.store.db.prepare('SELECT requestId FROM web_process_ids WHERE threadId=? AND messageId=?').get(thread,input.id)?.requestId;
        const user=requestId?app.store.db.prepare("SELECT id FROM conversation_messages WHERE threadId=? AND requestId=? AND role='user' ORDER BY rowid DESC LIMIT 1").get(thread,requestId):undefined;
        return {messageId:String(message.id),...(user?{sourceMessageId:String(user.id)}:{})};
      },
      queue:async(after,readEpoch)=>{if(readEpoch!==undefined)epoch(readEpoch);const result=queuePage(after);return {...result,threadId:app.store.meta('mainThread')!,readEpoch:app.webReadEpoch,revision:pageReader().revision};},
      dispatchQueue:async<S extends import('./web-contract.js').QueueSourceView|undefined=undefined>({cursor,readEpoch,sources,threadId}:{cursor?:string;readEpoch:string;threadId?:string;sources?:S})=>{
        epoch(readEpoch);if(sources==='business'&&threadId!==app.store.meta('mainThread'))throw Error('queue_thread_conflict');
        const result=pageReader().dispatchQueue(cursor,readEpoch,sources);
        return {...result,view:'dispatch-v1',...(sources?{sources}:{}),threadId:app.store.meta('mainThread')!,readEpoch,revision:pageReader().revision,items:result.items.map(item=>('user' in item&&item.user)?{...item,user:{...item.user,...(item.user.attachments?{media:item.user.attachments.map(ref=>app.media.view(ref))}:{})}}:item)} as DispatchQueuePage<S>;
      },
      interactions:async(after,readEpoch,id)=>{
        if(readEpoch!==undefined)epoch(readEpoch);
        const threadId=app.store.meta('mainThread')!;
        const approvals=userApprovals(threadId);
        const target=approvals.find(({item})=>item.id===id);
        const approval=target?approvalView(target.item,target.source):undefined;
        let cursor:number|undefined;
        if(id!==undefined){
          const row=target?app.store.db.prepare('SELECT rowid AS position FROM worker_interactions WHERE id=?').get(id):
            app.store.db.prepare(`SELECT w.rowid AS position FROM worker_interactions w
            WHERE w.id=? AND w.kind='question' AND coalesce(json_extract(w.details,'$.historyThreadId'),?)=?
              AND (json_extract(w.details,'$.historyThreadId')=?
                OR EXISTS(SELECT 1 FROM runs r WHERE r.id=w.runId AND r.threadId=w.threadId AND r.turnId=w.turnId))`)
            .get(id,threadId,threadId,threadId);
          if(!row||!target&&!app.interactions.actionable(id))throw Error('interaction_not_live');
          const current=interactionPage(after,approvals);
          if(current.items.some(item=>item.id===id))return {...current,approval,threadId,readEpoch:app.webReadEpoch,revision:pageReader().revision};
          cursor=Number(row.position)-1;
        }
        return {...interactionPage(cursor??after,approvals),approval,cursor,threadId,readEpoch:app.webReadEpoch,revision:pageReader().revision};
      },
      receipts:async({requestIds,operations,archives,threadId,readEpoch,interactionId})=>{
        if(!Array.isArray(requestIds)||requestIds.length>80||requestIds.some(id=>typeof id!=='string'||! /^[\w:-]{1,100}$/.test(id)))throw Error('receipt_ids_invalid');
        if(readEpoch!==undefined)epoch(readEpoch);
        if(threadId!==undefined&&threadId!==app.store.meta('mainThread'))throw Error('queue_thread_conflict');
        if(operations!==undefined&&(!Array.isArray(operations)||operations.length>80||operations.some(op=>!op||((typeof op.requestId!=='string'||!/^[\w:-]{1,100}$/.test(op.requestId))&&(typeof op.messageId!=='string'||!/^[\w:-]{1,100}$/.test(op.messageId)))||(op.requestId!==undefined&&op.messageId!==undefined)||typeof op.operationId!=='string'||!/^[\w:.-]{1,150}$/.test(op.operationId))))throw Error('queue_operation_invalid');
        if(archives!==undefined&&(!threadId||!readEpoch||!Array.isArray(archives)||archives.length>80||archives.some(item=>!item||typeof item.taskId!=='string'||!/^[\w:-]{1,100}$/.test(item.taskId)||typeof item.operationId!=='string'||!/^[\w:.-]{1,150}$/.test(item.operationId)||!Number.isSafeInteger(item.expectedRevision)||item.expectedRevision<0||Object.keys(item).some(key=>!['taskId','operationId','expectedRevision'].includes(key)))))throw Error('task_archive_invalid');
        const archiveStatuses=archives?.map(item=>app.archiveRequestStatusFromWeb({...item,threadId:threadId!,readEpoch:readEpoch!}));
        if(interactionId!==undefined&&(!threadId||!readEpoch||typeof interactionId!=='string'||!/^[-\w]{1,100}$/.test(interactionId)))throw Error('receipt_ids_invalid');
        const thread=app.store.meta('mainThread')!;
        const acceptedRequestIds=interactionId===undefined
          ?requestIds.filter(id=>!!app.store.db.prepare('SELECT 1 FROM conversation_inputs WHERE threadId=? AND requestId=?').get(thread,id))
          :requestIds.filter(id=>!!app.store.db.prepare(`SELECT 1 FROM worker_interactions w
              JOIN conversation_inputs c ON c.requestId=w.responseUserMessageId
              WHERE w.id=? AND w.kind='authorization' AND w.responseUserMessageId=? AND c.threadId=?
                AND coalesce(json_extract(w.details,'$.historyThreadId'),w.threadId)=c.threadId`).get(interactionId,id,thread));
        const states=new Map(app.inputs.byRequestIds(acceptedRequestIds).map(item=>[item.input.requestId,item]));
        return {acceptedRequestIds,...(archiveStatuses?{archives:archiveStatuses}:{}),statuses:requestIds.map(requestId=>{const item=states.get(requestId);return {requestId,state:item?.state??(acceptedRequestIds.includes(requestId)?'accepted':'unconfirmed'),...(item?{revision:item.revision,inputRevision:item.inputRevision,editable:item.editable===true}:{})};}),...(operations?{operations:operations.map(op=>{
          const scopeId=op.messageId??op.requestId,belongs=op.messageId?app.inputs.messageBelongs(op.messageId):app.store.db.prepare('SELECT 1 FROM conversation_inputs WHERE threadId=? AND requestId=?').get(thread,op.requestId!),result=belongs?app.inputs.operationReceipt(scopeId!,op.operationId):undefined;
          return {...op,committed:!!result,...(result?{result}:{})};
        })}:{})};
      },
      state:async (desktop=false)=>{
        const build=():Awaited<ReturnType<NonNullable<WebBridge['history']>['state']>>=>{
        const recent=page({},desktop),threadId=recent.threadId,queue=queuePage(0,true);
        const {legacy:queueDispatch,business}=app.inputs.dispatchSummaries();
        const {messages:_messages,queue:_queue,artifacts,inactiveInteractions,...pageInfo}=recent;
        const approvals=userApprovals(threadId);
        const pending=interactionPage(0,approvals),interactions=pending.items;
        const firstApproval=approvals[0];
        const pendingApprovals={items:approvals.map(({source})=>source),first:firstApproval?approvalView(firstApproval.item,firstApproval.source):undefined};
        const elicitationInteractions:WebInteraction[]=app.store.db.prepare(`SELECT w.id,w.runId,t.id taskId,t.title FROM worker_interactions w
          LEFT JOIN runs r ON r.id=w.runId LEFT JOIN tasks t ON t.id=r.taskId
          WHERE w.state='pending_user' AND json_extract(w.details,'$.standardElicitation')=1
            AND json_extract(w.details,'$.historyThreadId')=? ORDER BY w.rowid`).all(threadId).flatMap(({id,runId,taskId,title})=>{
          const view=app.interactions.elicitation(String(id));
          const workTitle=typeof title==='string'?title:String(runId).startsWith('main-native:')?'主对话':'后台工作';
          return view?[{id:String(id),runId:String(runId),workTitle,...(typeof taskId==='string'?{taskId}:{}),kind:'authorization',question:'MCP 服务请求用户决定',reason:null,...view}]:[];
        });
        const recentDecision=app.store.db.prepare(`SELECT id,state,deliveredAt,code,coalesce(json_extract(decision,'$.action'),
          CASE responseUserText WHEN '允许本次操作' THEN 'approve'
          WHEN '拒绝本次操作' THEN 'deny' WHEN '取消本次请求' THEN 'cancel' END) action
          FROM worker_interactions WHERE json_extract(details,'$.standardElicitation')=1
            AND json_extract(details,'$.historyThreadId')=? AND (decision IS NOT NULL OR responseUserMessageId IS NOT NULL) AND updatedAt>=?
          ORDER BY updatedAt DESC LIMIT 1`).get(threadId,Date.now()-5*60*1000);
        const action=recentDecision?.action;
        const elicitationReceipt:WebState['elicitationReceipt']=(action==='approve'||action==='deny'||action==='cancel')?{id:String(recentDecision?.id),action,
          state:recentDecision?.deliveredAt!=null?'resolved' as const:
            recentDecision?.state==='pending_user'?'awaiting_main' as const:
            recentDecision?.code==='interaction_send_unconfirmed'||recentDecision?.code==='interaction_send_failed'?'uncertain' as const:
            recentDecision?.state==='expired'||recentDecision?.state==='cancelled'&&recentDecision.code!=='interaction_user_cancelled'?'expired' as const:'submitted' as const}:undefined;
        const current=app.conversationControlState();
        const activity=current.mainActivity;
        if(activity?.source==='internal'){
          const receipt=recent.messages.find(message=>message.process?.id===activity.processId)?.process;
          if(receipt)activity.finalText=app.liveReceiptText(receipt);
        }
        return {...current,threadId,messages:recent.messages,queue:queue.items,artifacts,inactiveInteractions,work:[],interactions,pendingApprovals,elicitationInteractions,elicitationReceipt,conversationView:CONVERSATION_VIEW,acceptedRequestIds:[],processNodes:[],taskOverviewRevision:pageReader().taskOverviewRevision,taskTitleRevision:pageReader().taskTitleRevision,taskHistoryRevisions:pageReader().taskRevisions(),
        composerSkillContext:createHash('sha256').update(app.store.meta('mainWorkingDirectory')??'').digest('hex'),
        favoriteVisibilityRevision:pageReader().favoriteVisibilityRevision,queueDispatch,businessQueue:{...business,owner:createHash('sha256').update(app.store.meta('mainAgentId')??threadId).digest('hex')},runningTaskIds:app.runningTaskIds?.(),features:{historyMessageLink:1,composerSkills:1,messageFavorites:1,pairedFile:1,pairedHtml:1,pairedOffice:1,pdfAnnotations:1,pairedTransfer:1,draftUpload,taskOverview:true,taskRecentOrder:1,taskConversation:1,taskArchive:2,taskReference:1,scheduleReference:1,workerEventCards:1,queueDispatch:1,queueSources:1,nativeQuestionAnswers:1,previewReferences:1,previewReferenceCollections:2},upgrade:{phase:'running'},
        history:{protocol:3,readEpoch:app.webReadEpoch,page:pageInfo,moreQueue:queue.after,moreInteractions:pending.after}};
        };
        return app.receptionTimings?app.receptionTimings.measure('state_history',build):build();
      },
    },
    openPreview:input=>app.openBrowserPreview(input),
    pairedTransfer:(owner,input)=>app.pairedTransfer(owner,input),
    closePairedTransfers:owner=>app.closePairedTransfers(owner),
    readPairedFile:input=>app.readPairedFile(input),
    readMessageFile:input=>app.readMessageFile(input,true),
    messageFileInfo:(input,reveal)=>app.messageFileInfo(input,reveal),
    schedules:async input=>app.readSchedules(input),
    onStateChange: listener=>app.onStateChange(listener),
    taskOverview:{
      ...(app.requestArchiveFromWeb?{archiveRequest:async input=>app.requestArchiveFromWeb(input)}:{}),
      ...(app.archiveTaskFromWeb?{archive:async input=>app.archiveTaskFromWeb(input)}:{}),
      list:async page=>{
        const scope=page?.recent||page?.around?{readEpoch:app.webReadEpoch,revision:pageReader().taskOverviewRevision}:undefined;
        const overview=readTaskOverview(app.store.db,page,undefined,scope);
        for(const task of overview.tasks){
          if(task.historyState==='visible'&&task.workers.some(worker=>app.isWorkerExecuting?.(worker.run)===true))task.hasExecutingWorker=true;
        }
        const candidates=overview.tasks.filter(task=>task.historyState==='visible');
        if(candidates.length&&app.taskArchiveBlockers){
          const blockers=app.taskArchiveBlockers(candidates.map(task=>task.id));
          for(const task of candidates)task.archiveBlocker=blockers.get(task.id);
        }
        return overview;
      },
      summary:async id=>{
        const detail=readTaskSummary(app.store.db,id);
        if(detail.overview?.historyState==='visible'&&app.isWorkerExecuting){
          for(const worker of detail.overview.workers)worker.isExecuting=app.isWorkerExecuting(worker.run);
        }
        const sources=app.store.db.prepare(`SELECT v.taskId,c.id,c.threadId FROM tasks t JOIN task_versions v ON v.taskId=t.id AND v.version=t.headVersion JOIN conversation_inputs input ON input.requestId=v.sourceRequestId JOIN conversation_messages c ON c.threadId=input.threadId AND c.requestId=input.requestId AND c.role='user' WHERE t.id=?`).all(id);
        const source=sources.length===1?sources[0]:undefined;
        return {...detail,requirements:detail.requirements!.map(r=>({...r,...(source?{sourceMessageId:String(source.id),threadId:String(source.threadId)}:{})})),...taskFiles(id)};
      },
      detail:async(id,query?:import('./task-overview.js').WorkerConversationQuery)=>{
        const detail=readTaskDetail(app.store.db,id,query);
        if(query)return detail;
        if(detail.historyState!=='archived')return {...detail,...taskFiles(id)};
        const thread=app.store.meta('mainThread')!;
        const rows=app.store.db.prepare(`SELECT m.id,m.role,substr(m.text,1,80) AS excerpt
          FROM conversation_message_tasks relation JOIN conversation_messages m ON m.id=relation.messageId
          WHERE m.threadId=? AND relation.taskId=? AND m.role IN ('user','assistant')
            AND m.audience='user' AND m.revokedAt IS NULL AND m.status!='cancelled'
          ORDER BY m.rowid DESC LIMIT 81`).all(thread,id) as NonNullable<typeof detail.publicMessages>;
        return {...detail,...taskFiles(id),publicMessages:rows.slice(0,80),moreMessages:rows.length>80};
      },
      origin:async(id,messageId)=>{
        if(!/^[\w:-]{1,100}$/.test(id)||!/^[\w:-]{1,100}$/.test(messageId))throw Error('task_origin_not_found');
        const source=app.store.db.prepare('SELECT 1 FROM conversation_message_tasks WHERE messageId=? AND taskId=?').get(messageId,id);
        const message=app.history.message(messageId);
        if(!source||!message||message.threadId!==app.store.meta('mainThread')||message.revokedAt!=null||
          message.audience!=='user'||message.status==='cancelled')throw Error('task_origin_not_found');
        return {message,files:files([message])};
      }
    },
    savePdfReference:input=>app.savePdfReference(input),
    readPreviewOriginal:input=>app.readPreviewOriginal(input),
    media:{read:async input=>app.readAttachment(input),origin,reveal:input=>revealAttachmentFile(app.revealAttachment(input)),...(draftUpload?{upload:(input:import('./web-upload.js').WebUpload)=>app.uploadAttachment(input),discard:async(input:unknown)=>app.discardAttachment(input),selectLocal:async(input:unknown)=>input&&typeof input==='object'&&'pdf'in input?app.selectLocalPdfAttachment(input):app.selectLocalAttachments(input),useLocalAnnotationImage:async(input:unknown)=>app.useLocalAnnotationImage(input),previewDraft:async(input:unknown,desktop?:boolean)=>app.readDraftImage(input,desktop),checkDraft:async(input:unknown)=>app.checkDraftAttachment(input)}:{})},
    composerSkills:async input=>{
      epoch(input.readEpoch);
      if(input.threadId!==app.store.meta('mainThread'))throw Error('queue_thread_conflict');
      return app.composerSkillCandidates(input.id);
    },
    mainControl:async (input,paired)=>app.controlPreviewMain(input,paired),
    submit: async (input,scope,paired) => {
      const check=()=>{if(scope){epoch(scope.readEpoch);if(scope.threadId!==app.store.meta('mainThread'))throw Error('queue_thread_conflict');}};
      check();
      return app.submitPreviewMessage(input,undefined,check,paired);
    },
    queue:{edit:async input=>app.editQueued(input),cancel:async input=>app.cancelQueued(input),move:async input=>app.moveQueued(input),interrupt:async(input,target,paired)=>app.submitPreviewMessage(input,target,undefined,paired)},
    respondElicitation: (id, input) => {
      if(app.interactions.inspect(id).details.historyThreadId!==app.store.meta('mainThread'))throw Error('interaction_scope_denied');
      return app.respondMcpElicitation(id,input);
    },
    respond: async (id, input, paired) => 'optionId' in input?app.submitBusinessOption(id,input):app.submitPreviewMessage({ ...input, interactionId: id },undefined,undefined,paired),
  };
}
