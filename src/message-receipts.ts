import type {DatabaseSync} from 'node:sqlite';
import type {DisplayMessage,MessageReceipt} from './conversation-projection.js';
import {activityOutcomes} from './activity-facts.js';
import {isScheduleId,scheduleTitle} from './schedule-display.js';
import type {ChannelPlugin} from './channel-plugin.js';

export function withDirectChannelReceipts(db:DatabaseSync,messages:readonly DisplayMessage[],thread:string,channels:ChannelPlugin|undefined):DisplayMessage[]{
 if(!channels)return [...messages];
 const getOwner=db.prepare('SELECT 1 FROM conversation_inputs WHERE requestId=? AND threadId=? AND replyId=?');
 const owners=new Map(messages.flatMap(m=>m.role==='assistant'&&m.threadId===thread&&m.revokedAt==null&&m.requestId&&
  getOwner.get(m.requestId,thread,m.id)?[[m.id,m.requestId] as const]:[]));
 const receipts=channels.directReceipts([...owners.values()]);
 return messages.map(m=>{
  const requestId=owners.get(m.id);
  const receipt=requestId?receipts.get(requestId):undefined;
  return receipt&&!m.receipts?.some(row=>row.key===receipt.key)?{...m,receipts:[...m.receipts??[],receipt]}:m;
 });
}

export function withMessageReceipts(db:DatabaseSync,messages:readonly DisplayMessage[],thread:string,visibleSchedule:(ref:string)=>boolean,taskId?:string):DisplayMessage[]{
 const eligible=messages.filter(message=>message.role==='assistant'&&message.threadId===thread&&message.revokedAt==null&&
   message.process?.threadId===thread&&message.process.messageId===message.id);
 if(!eligible.length)return [...messages];
 const main=String(db.prepare("SELECT value FROM meta WHERE key='mainAgentId'").get()?.value);
 const workerReply=db.prepare(`SELECT senderRunId,json_extract(payloadJson,'$.workerId') workerId,
   json_extract(payloadJson,'$.threadId') threadId,json_extract(payloadJson,'$.turnId') turnId
   FROM agent_messages WHERE id=? AND senderAgentId='host' AND kind='worker_reply'`);
 const owners=eligible.flatMap(message=>{
  const node=message.process!;
  const mainCalls=node.turnIds.flatMap(turnId=>node.sourceMessageIds.map(inputId=>({id:message.id,actor:main,thread,turnId,inputId})));
  const workerSources=node.items.flatMap(item=>{
   if(item.kind!=='workerEvent'||item.event?.eventKind!=='reply_received'||!item.event.sourceMessageId)return [];
   const target=message.taskEventTargets?.[item.id];
   return target?.runId?[{id:item.event.sourceMessageId,target}]:[];
  });
  for(const source of message.taskSources??[]){
   if(source.previewVerified&&source.origin.kind==='message'&&source.phaseLabel==='收到 Worker 回复'&&source.target.runId)
    workerSources.push({id:source.origin.messageId,target:source.target});
  }
  const workerCalls=workerSources.flatMap(({id,target})=>{
   if(taskId&&target.taskId!==taskId)return [];
   const reply=workerReply.get(id);
   if(!reply||reply.senderRunId!==target.runId||!reply.threadId||!reply.turnId||!reply.workerId)return [];
   return [{id:message.id,actor:'worker:'+reply.workerId,thread:reply.threadId,turnId:reply.turnId,inputId:null}];
  });
  return [...mainCalls,...workerCalls];
 });
 const results=new Map<string,MessageReceipt[]>();
 const rows=db.prepare(`SELECT DISTINCT json_extract(k.value,'$.id') messageId,o.id,o.actorAgentId,o.kind,o.scopeId,o.responseJson,
  json_extract(o.detailsJson,'$.sourceRef') sourceRef
  FROM json_each(?) k
  JOIN operations o ON o.actorAgentId=json_extract(k.value,'$.actor') AND o.scopeId IN ('schedules','schedule-attempts')
  AND o.kind IN ('schedule_create','schedule_update') AND o.state IN ('confirmed','failed')
  AND json_extract(o.detailsJson,'$.threadId')=json_extract(k.value,'$.thread')
  AND json_extract(o.detailsJson,'$.turnId')=json_extract(k.value,'$.turnId')
  AND json_extract(o.detailsJson,'$.inputMessageId') IS json_extract(k.value,'$.inputId')
  WHERE o.scopeId='schedules' OR NOT EXISTS (
    SELECT 1 FROM operations settled WHERE settled.scopeId='schedules' AND settled.actorAgentId=o.actorAgentId
    AND settled.operationId=o.operationId AND settled.state='confirmed')
  ORDER BY o.rowid`).all(JSON.stringify(owners));
 for(const row of rows){
  const key=String(row.id),id=String(row.messageId),result=JSON.parse(String(row.responseJson??'null'));
  if(!result)continue;
  // Main receipts need an explicit delivery task. Worker owners were already scoped
  // to the verified reply's task, and an explicit binding takes precedence.
  if(taskId&&(result.taskId??(row.actorAgentId===main?null:taskId))!==taskId)continue;
  let receipt:MessageReceipt;
  if(row.scopeId==='schedule-attempts'){
   receipt={key,kind:'schedule',status:result.status==='unknown'?'结果待核对':row.kind==='schedule_create'?'创建失败':'更新失败'};
  }else{
   if(result.operationKey!==row.id||!isScheduleId(result.scheduleId)||typeof result.text!=='string'||
      typeof row.sourceRef!=='string'||!visibleSchedule(row.sourceRef))continue;
   receipt={key,kind:'schedule',status:row.kind==='schedule_create'?'已创建':'已更新',title:scheduleTitle(result.text,result.title),targetId:result.scheduleId};
  }
  const list=results.get(id)??[];
  list.push(receipt);results.set(id,list);
 }
 const messageOwners=new Set(eligible.map(message=>message.id));
 const taskUpdate=db.prepare("SELECT scopeId,responseJson FROM operations WHERE id=? AND kind='task_update' AND state='confirmed'");
 const visibleTask=db.prepare("SELECT 1 FROM tasks WHERE id=? AND historyState='visible'");
 return messages.map(message=>{
  const receipts=results.get(message.id)??[];
  for(const source of messageOwners.has(message.id)?message.taskSources??[]:[]){
   const status=source.phaseLabel===activityOutcomes.update_confirmed?'已更新':
    source.phaseLabel===activityOutcomes.update_accepted?'调整已受理':undefined;
   const key=source.target.operationKey;
   if(!status||!source.previewVerified||source.origin.kind!=='activity'||!source.title||!key)continue;
   const operation=taskUpdate.get(key);
   if(!operation)continue;
   const result=JSON.parse(String(operation.responseJson??'{}'));
   if(Array.isArray(result.waitingReceipt)&&result.operationKey===key&&operation.scopeId===source.target.taskId&&result.taskId===operation.scopeId){
    for(const row of result.waitingReceipt){
     const receiptKey=key+':'+row.taskId;
     if(typeof row.title!=='string'||typeof row.condition!=='string'||typeof row.taskId!=='string'||receipts.some(receipt=>receipt.key===receiptKey))continue;
     receipts.push({key:receiptKey,kind:'waiting',status:'等待',title:row.title,condition:row.condition,
      ...(visibleTask.get(row.taskId)?{targetId:row.taskId}:{})});
    }
   }else if(!Object.hasOwn(result,'waiting')&&!receipts.some(receipt=>receipt.key===key))
    receipts.push({key,kind:'task',status,title:source.title,targetId:source.target.taskId});
  }
  return receipts.length?{...message,receipts}:message;
 });
}
