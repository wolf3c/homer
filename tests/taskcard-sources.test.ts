import {test} from 'node:test';import assert from 'node:assert/strict';
import {backfillWorkerHistoryRelations,homerWebBridge,recordWorkerHistoryRelations,withCreatedTasks,withTaskSources,type TaskSourceDiagnostic} from '../src/web-homer.js';import {MainProcessHistory,type ProcessNode} from '../src/main-process.js';import {chatFixture} from './task-chat-fixture.js';import type {DisplayMessage} from '../src/conversation-projection.js';
import type {Homer} from '../src/service.js';
import {WorkerInteractions} from '../src/worker-interactions.js';
import {WebHistoryPages} from '../src/web-history-pages.js';
const node=(ids:string[],items:ProcessNode['items']=[]):ProcessNode=>({id:'process',threadId:'thread:main',seq:1,revision:1,sourceKind:'worker',sourceMessageIds:ids,messageId:'public',state:'worked',status:'completed',turnIds:['turn'],items});
const message=(process:ProcessNode,text='Public conclusion'):DisplayMessage=>({id:'public',threadId:'thread:main',requestId:null,role:'assistant',text,status:'completed',createdAt:2,process});
function observe(db:Parameters<typeof withTaskSources>[0],input:DisplayMessage,thread='thread:main',covered=false){
 const diagnostics:Parameters<TaskSourceDiagnostic>[]=[];
 const reply=withTaskSources(db,[input],thread,covered,(...entry)=>diagnostics.push(entry))[0]!;
 assert.equal(Object.hasOwn(reply,'taskSourceUnresolved'),false);
 return {...reply,diagnostics};
}

test('deferring an unstarted compaction reminder retains only the newer pending reminder',()=>{
 const f=chatFixture();try{
  const task=f.create(),worker=f.tasks.workerOpen(f.actor,{operationId:'open',taskId:task.taskId}),run=f.start(worker.workerId);
  const first=f.tasks.notifyWorkerCompaction(run,5)!;
  const offered=f.inputs.claim([], 'all')!;
  assert.equal(offered.origin,'worker');
  assert.equal(offered.messageId,first);
  const newer=f.tasks.notifyWorkerCompaction(run,7)!;
  assert.notEqual(newer,first);
  assert.equal(f.tasks.notifyWorkerCompaction(run,9),newer);
  if(offered.origin!=='worker')throw Error('expected worker reminder');
  f.inputs.settleUnstartedInternal(offered,'pending');
  const latest=f.inputs.claim([], 'all')!;
  assert.equal(latest.messageId,newer);
  assert.ok(latest.origin==='worker'&&latest.text.includes('9 次'));
  assert.equal(f.inputs.claim([], 'all'),undefined);
 }finally{f.close();}
});

test('token-only and compression thresholds share one pending notice and verify its receipt',()=>{
 const f=chatFixture();try{
  const task=f.create(),worker=f.tasks.workerOpen(f.actor,{operationId:'open',taskId:task.taskId}),run=f.start(worker.workerId);
  assert.equal(f.tasks.notifyWorkerCompaction(run,0,9_999_999),undefined);
  const notice=f.tasks.notifyWorkerCompaction(run,0,10_000_000)!;
  assert.equal(f.tasks.notifyWorkerCompaction(run,0,10_999_999),undefined);
  assert.equal(f.tasks.notifyWorkerCompaction(run,5,13_000_000),notice);
  const active=f.inputs.claim([], 'all')!;
  assert.ok(active.origin==='worker'&&active.text.includes('13000000 token')&&active.text.includes('5 次'));
  assert.equal(f.inputs.claim([], 'all'),undefined);
  f.consumeMain(notice);
  const process=new MainProcessHistory(f.store.db).headers(['consumer:'+notice])[0]!;
  assert.deepEqual(observe(f.store.db,message(process,'')).diagnostics,[]);
  assert.equal(f.tasks.notifyWorkerCompaction(run,6,13_900_000),undefined);
  const next=f.tasks.notifyWorkerCompaction(run,6,14_000_000)!;
  assert.notEqual(next,notice);
 }finally{f.close();}
});

test('an uncertain worker reminder retains its original snapshot after recovery',()=>{
 const f=chatFixture();try{
  const task=f.create(),worker=f.tasks.workerOpen(f.actor,{operationId:'open',taskId:task.taskId}),run=f.start(worker.workerId);
  const first=f.tasks.notifyWorkerCompaction(run,5,10_000_000)!;
  assert.equal(f.inputs.claim([], 'all')?.messageId,first);
  f.inputs.reconcile();
  const next=f.tasks.notifyWorkerCompaction(run,7,11_000_000)!;
  assert.notEqual(next,first);
  const prior=f.store.db.prepare(`SELECT r.state,json_extract(m.payloadJson,'$.tokens') tokens
   FROM agent_messages m JOIN agent_receipts r ON r.messageId=m.id WHERE m.id=?`).get(first);
  assert.equal(prior?.state,'uncertain');
  assert.equal(prior?.tokens,10_000_000);
  assert.equal(f.inputs.claim([], 'all')?.messageId,next);
  assert.equal(f.inputs.claim([], 'all'),undefined);
 }finally{f.close();}
});

test('compaction verifies the original receipt and never adds an association',()=>{
 const f=chatFixture();try{
  const task=f.create(),worker=f.tasks.workerOpen(f.actor,{operationId:'open',taskId:task.taskId}),run=f.start(worker.workerId);
  const notice=f.tasks.notifyWorkerCompaction(run,5)!;
  assert.equal(f.tasks.notifyWorkerCompaction(run,7),notice);
  f.consumeMain(notice);
  const other=f.create('Other proven task','other'),second=f.tasks.workerOpen(f.actor,{operationId:'open-other',taskId:other.taskId}),secondRun=f.start(second.workerId);
  const reply=f.tasks.endSegment(secondRun.id,secondRun.epoch,{status:'completed',text:'PRIVATE_REPLY'},true)!;
  f.consumeMain(reply.messageId);
  const db=f.store.db,history=new MainProcessHistory(db),process=history.headers(['consumer:'+notice])[0]!;
  const otherTurn=history.headers(['consumer:'+reply.messageId])[0]!.turnIds[0]!;
  const alone=message(process,'');
  const mixed={...message({...process,sourceMessageIds:[notice,reply.messageId],turnIds:[...process.turnIds,otherTurn]}),audience:'user' as const};
  const key=String(db.prepare('SELECT operationKey FROM agent_messages WHERE id=?').get(notice)!.operationKey);
  db.prepare("UPDATE runs SET epoch=epoch+1,turnId='later' WHERE id=?").run(run.id);
  const check=(expected:Parameters<TaskSourceDiagnostic>[]=[])=>{
   for(const covered of [false,true]){
    const result=observe(db,alone,f.actor.threadId!,covered);
    assert.equal(result.taskSources,undefined);
    assert.deepEqual(result.diagnostics,expected);
    const combined=observe(db,mixed,f.actor.threadId!,covered);
    assert.deepEqual(combined.taskSources?.map(source=>source.target.taskId),[other.taskId]);
    assert.deepEqual(combined.diagnostics,expected);
   }
  };
  check();
  db.exec('SAVEPOINT legacy_compaction');
  db.prepare("UPDATE operations SET operationId=substr(operationId,1,length(operationId)-4),detailsJson='{}' WHERE id=?").run(key);
  db.prepare("UPDATE agent_messages SET payloadJson=json_remove(payloadJson,'$.compactions') WHERE id=?").run(notice);
  check();
  db.exec('ROLLBACK TO legacy_compaction; RELEASE legacy_compaction');
  db.prepare("INSERT INTO conversation_messages(id,threadId,role,text,status,createdAt) VALUES(?,?,?,?,?,?)").run(mixed.id,mixed.threadId,mixed.role,mixed.text,mixed.status,mixed.createdAt);
  recordWorkerHistoryRelations(db,f.actor.threadId!,[mixed]);
  assert.deepEqual(db.prepare('SELECT taskId FROM conversation_message_tasks WHERE messageId=?').all(mixed.id).map(row=>row.taskId),[other.taskId]);
  for(const [sql,id,reason] of [
   ["UPDATE operations SET responseJson='{' WHERE id=?",key],
   ["UPDATE operations SET responseJson=json_object('messageId','wrong') WHERE id=?",key],
   ["UPDATE operations SET detailsJson=json_object('initialCompactions',7) WHERE id=?",key],
   ["UPDATE agent_messages SET payloadJson=json_set(payloadJson,'$.compactions',4) WHERE id=?",notice],
   ["UPDATE operations SET kind='archive_work', detailsJson='{' WHERE id=?",key],
   ["UPDATE agent_messages SET kind='archive_request' WHERE id=?",notice],
   ["UPDATE agent_messages SET payloadJson='{' WHERE id=?",notice],
   ["UPDATE agent_messages SET payloadJson=json_set(payloadJson,'$.workerId','wrong') WHERE id=?",notice],
   ["UPDATE agent_messages SET taskVersion=999 WHERE id=?",notice],
   ["UPDATE agent_messages SET senderRunId=NULL WHERE id=?",notice],
   ["UPDATE agent_receipts SET offeredTurnId='wrong' WHERE messageId=?",notice],
   ["DELETE FROM agent_receipts WHERE messageId=?",notice,'notice_unverified'],
  ] as const){
   db.exec('SAVEPOINT bad_compaction');
   db.prepare(sql).run(id);
   check([['notice',notice,reason??'compaction_unverified']]);
   db.exec('ROLLBACK TO bad_compaction; RELEASE bad_compaction');
  }
 }finally{f.close();}
});
function setup(){const f=chatFixture(),task=f.create('Inspect synthetic evidence');const worker=f.tasks.workerOpen(f.actor,{operationId:'open',taskId:task.taskId,text:'PRIVATE_INSTRUCTION'}),run=f.start(worker.workerId),reply=f.tasks.endSegment(run.id,run.epoch,{status:'completed',text:'PRIVATE_REPLY'},true)!;return {...f,task,worker,run,reply,project:(m:DisplayMessage,thread='thread:main')=>withTaskSources(f.store.db,[m],thread)[0]!};}
test('only consumed authenticated scoped replies become sources, with immutable version and no raw body',()=>{
 const f=setup();try{
  const input=message(node([f.reply.messageId])),source=f.project(input);assert.equal(source.taskSources?.length,1);assert.equal(source.taskSources![0]!.previewVerified,undefined);assert.equal(source.taskSources![0]!.phaseLabel,'收到 Worker 回复');assert.ok(source.taskSources![0]!.originalRequestMessageId);assert.doesNotMatch(JSON.stringify(source),/PRIVATE/);
  f.store.db.prepare("UPDATE agent_receipts SET state='rejected' WHERE messageId=?").run(f.reply.messageId);assert.deepEqual(f.project(input).taskSources,source.taskSources);
  assert.equal(f.project({...input,process:{...input.process!,turnIds:[]}}).taskSources,undefined);assert.equal(f.project(input,'other').taskSources,undefined);assert.deepEqual(f.project({...input,text:''}).taskSources,source.taskSources);assert.equal(f.project(message(node([]))).taskSources,undefined);
  f.tasks.updateTask(f.actor,{operationId:'next',taskId:f.task.taskId,expectedRevision:1,patch:{goal:'Changed scope'}});assert.equal(f.project(input).taskSources![0]!.target.version,1);
  for(const column of ['senderAgentId','senderRunId','recipientAgentId']){const previous=f.store.db.prepare(`SELECT ${column} value FROM agent_messages WHERE id=?`).get(f.reply.messageId)!.value;f.store.db.prepare(`UPDATE agent_messages SET ${column}=? WHERE id=?`).run(column==='senderRunId'?null:'forged',f.reply.messageId);assert.equal(f.project(input).taskSources,undefined);f.store.db.prepare(`UPDATE agent_messages SET ${column}=? WHERE id=?`).run(previous??null,f.reply.messageId);}
 }finally{f.close();}
});
test('an acknowledged Worker process has its authenticated title before any public answer',()=>{
 const f=setup();try{
  f.store.db.prepare('UPDATE tasks SET title=? WHERE id=?').run('关于荷马显示版本号',f.task.taskId);
  const input=message({...node([f.reply.messageId]),state:'working',status:'running'},'');
  const source=f.project(input);
  assert.equal(source.taskSources?.[0]?.title,'关于荷马显示版本号');
  assert.doesNotMatch(JSON.stringify(source),/PRIVATE/);
  assert.equal(f.project({...input,process:{...input.process!,turnIds:[]}}).taskSources,undefined);
  assert.equal(f.project({...input,process:{...input.process!,threadId:'other'}}).taskSources,undefined);
  f.store.db.prepare("UPDATE agent_messages SET senderAgentId='forged' WHERE id=?").run(f.reply.messageId);
  assert.equal(f.project(input).taskSources,undefined);
 }finally{f.close();}
});
test('terminal headers preserve exact public action and drop a MiB raw body; action kinds cannot be forged',()=>{
 const f=setup();try{
  const args={operationId:'notes',taskId:f.task.taskId,expectedRevision:1,patch:{notes:'PRIVATE_NOTES'}},receipt=f.tasks.updateTask(f.actor,args),activity=f.tasks.captureActivity(f.actor,'task_update',args,receipt)!;
  const n={...node([],[{id:'tool',seq:1,revision:1,kind:'tool',status:'completed',label:'调整任务',activity,content:{private:'x'.repeat(1024*1024)}} as any]),sourceKind:'user' as const};f.store.setMeta('publicMainNode:v1:process',JSON.stringify(n));const header=new MainProcessHistory(f.store.db).headers(['process'])[0]!;
  assert.equal(header.items.length,1);assert.equal((header.items[0] as any).content,undefined);assert.ok(JSON.stringify(header).length<2000);assert.equal(f.project(message(header)).taskSources?.[0]?.target.taskId,f.task.taskId);
  (header.items[0] as any).activity.action='prepare_delivery';assert.equal(f.project(message(header)).taskSources,undefined);
 }finally{f.close();}
});
test('a reply remains a plain conversation fact and matching event cards suppress only the same occurrence',()=>{
 const f=setup();try{
  assert.equal(f.tasks.workerRead(f.actor,{workerId:f.worker.workerId}).messages.at(-1)?.text,'PRIVATE_REPLY');assert.equal(f.tasks.task(f.task.taskId).state,'open');
  const event={schemaVersion:1 as const,eventKind:'reply_received' as const,title:'Worker',body:'Public short preview',bodySource:'reply' as const,taskId:f.task.taskId,version:1,runId:f.run.id,sourceMessageId:f.reply.messageId,operationKey:null,observedAtMs:1,failureStage:null,errorCode:null};
  const n=node([f.reply.messageId],[{id:'e',kind:'workerEvent',seq:1,revision:1,eventKey:'e',event}]);assert.equal(f.project(message(n)).taskSources,undefined);
  (n.items[0] as any).event={...event,sourceMessageId:'unrelated'};assert.equal(f.project(message(n)).taskSources?.length,1);
 }finally{f.close();}
});
test('Worker title targets require exact same-process delegation and received reply facts',()=>{
 const f=setup();try{
  const {db}=f.store,{taskId}=f.task,runId=f.run.id;
  const target={taskId,version:1,runId};
  const event={schemaVersion:1 as const,title:'Worker',body:'Public preview',...target,observedAtMs:1,failureStage:null,errorCode:null};
  const delegation={id:'dispatch',kind:'workerEvent' as const,seq:1,revision:1,eventKey:'dispatch:'+f.worker.operationKey,event:{...event,eventKind:'delegated' as const,bodySource:'description' as const,sourceMessageId:null,operationKey:f.worker.operationKey}};
  const dispatch=node([f.actor.inputMessageId!],[delegation]);
  dispatch.turnIds=[f.actor.turnId!];
  assert.deepEqual(f.project(message(dispatch)).taskEventTargets,{dispatch:target});
  assert.equal(f.project(message(dispatch)).taskSources,undefined);
  assert.equal(f.project(message({...dispatch,turnIds:['other']})).taskEventTargets,undefined);
  assert.equal(f.project(message({...dispatch,sourceMessageIds:[]})).taskEventTargets,undefined);
  assert.equal(f.project(message({...dispatch,threadId:'other'})).taskEventTargets,undefined);
  db.prepare("UPDATE operations SET state='uncertain' WHERE id=?").run(f.worker.operationKey);
  assert.equal(f.project(message(dispatch)).taskEventTargets,undefined);

  const reply={id:'reply',kind:'workerEvent' as const,seq:1,revision:1,eventKey:'worker-reply:'+f.reply.messageId,event:{...event,eventKind:'reply_received' as const,bodySource:'reply' as const,sourceMessageId:f.reply.messageId,operationKey:null}};
  const process=node([f.reply.messageId],[reply]);
  assert.equal(f.project(message(process)).taskEventTargets,undefined);
  f.consumeMain(f.reply.messageId);
  process.turnIds=[String(db.prepare('SELECT offeredTurnId FROM agent_receipts WHERE messageId=?').get(f.reply.messageId)!.offeredTurnId)];
  const legacy={...process,items:[]};
  assert.equal(f.project(message(legacy)).taskSources?.[0]?.previewVerified,true);
  assert.equal(f.project(message({...legacy,turnIds:['other']})).taskSources?.[0]?.previewVerified,undefined);
  const conflict={...reply,id:'conflict',eventKey:'conflict',event:{...reply.event,version:2}};
  assert.deepEqual(f.project(message({...process,items:[conflict,reply]})).taskEventTargets,{reply:target});
  assert.equal(f.project(message({...process,turnIds:['other']})).taskEventTargets,undefined);
  assert.equal(f.project(message({...process,items:[{...reply,event:{...reply.event,runId:null}}]})).taskEventTargets,undefined);
  assert.equal(f.project(message(process)).taskSources,undefined);
  const payload=String(db.prepare('SELECT payloadJson FROM agent_messages WHERE id=?').get(f.reply.messageId)!.payloadJson);
  db.prepare("UPDATE agent_messages SET payloadJson=json_set(payloadJson,'$.runId','wrong-run') WHERE id=?").run(f.reply.messageId);
  assert.equal(f.project(message(process)).taskEventTargets,undefined);
  db.prepare('UPDATE agent_messages SET payloadJson=? WHERE id=?').run(payload,f.reply.messageId);
  db.prepare("UPDATE agent_receipts SET state='rejected' WHERE messageId=?").run(f.reply.messageId);
  assert.equal(f.project(message(process)).taskEventTargets,undefined);
  assert.equal(f.project(message(legacy)).taskSources?.[0]?.previewVerified,undefined);
 }finally{f.close();}
});

test('verified sources distinguish a literal title from an unavailable public name',()=>{
 const f=setup();try{
  const input=message(node([f.reply.messageId])),rename=f.store.db.prepare('UPDATE tasks SET title=? WHERE id=?');
  rename.run('后台工作',f.task.taskId);
  assert.equal(f.project(input).taskSources?.[0]?.title,'后台工作');
  rename.run('file:synthetic',f.task.taskId);
  const source=f.project(input).taskSources?.[0];
  assert.equal(source?.target.taskId,f.task.taskId);
  assert.equal(source?.title,'');
 }finally{f.close();}
});
test('creation provenance authenticates the actual returned Task and never a neighbouring Task',()=>{
 const f=chatFixture();try{
  const task=f.create(),activity=f.tasks.captureActivity(f.actor,'task_create',{},task)!;const n={...node([],[{id:'create',kind:'tool' as const,seq:1,revision:1,label:'创建任务',status:'completed' as const,activity}]),sourceKind:'user' as const};
  assert.equal(withTaskSources(f.store.db,[message(n)],'thread:main')[0]!.taskSources?.[0]?.target.taskId,task.taskId);
  const other=f.create('Another task','another');activity.target={...activity.target!,taskId:other.taskId};assert.equal(withTaskSources(f.store.db,[message(n)],'thread:main')[0]!.taskSources,undefined);
 }finally{f.close();}
});

test('confirmed queued follow-ups name only their original public Main reply',async()=>{
 const f=chatFixture();try{
  const title='同名事项',open=(operationId:string)=>{
   const {taskId}=f.tasks.createTask(f.actor,{operationId,title,goal:'Initial task'});
   const {workerId}=f.tasks.workerOpen(f.actor,{operationId:'open:'+operationId,taskId});
   const run=f.start(workerId);f.tasks.endSegment(run.id,run.epoch,{status:'completed',text:'Original result'},true);
   return {taskId,workerId};
  };
  const thread=f.actor.threadId!,request='followup',input=f.source(request),turn='turn:'+request;
  const first=open('first'),second=open('second');
  const actor={...f.actor,sourceRequestId:request,inputMessageId:input.messageId,turnId:turn};
  const db=f.store.db,processes=new MainProcessHistory(db),owner='original-followup';
  const interactions=new WorkerInteractions(db),reader=new WebHistoryPages(f.history,processes,f.inputs);
  const bridge=homerWebBridge({...f,interactions,webReadEpoch:'followup-epoch',webHistoryPages:()=>reader,
    finalAttachmentDestinations:()=>[],registerWebSurface(){}} as unknown as Homer);
  const start=(id:string,turnId=turn)=>{
   processes.start({id,threadId:thread,sourceKind:'user',sourceMessageIds:[input.messageId],messageId:id,replyMessageId:input.replyId,replyPolicy:'explicitFinal'},turnId);
   f.history.record(id,thread,'','running',null,'internal');
  };
  const read=(query:Parameters<WebHistoryPages['read']>[1]={})=>bridge.history!.page({readEpoch:'followup-epoch',request:query});
  const at=async()=> (await read({around:owner,limit:1})).messages.find(message=>message.id===owner);
  start(owner);
  assert.equal((await at())?.taskSources,undefined);
  processes.agent(owner,{turnId:turn,itemId:'answer',phase:'final_answer',text:'已安排继续处理。',completed:false});
  assert.equal((await at())?.taskSources,undefined);
  const before=reader.revision;
  const send=(workerId:string,operationId:string)=>f.tasks.workerMessage(actor,{operationId,workerId,text:'PRIVATE_FOLLOWUP'});
  const receipt=send(first.workerId,'send-first'),other=send(second.workerId,'send-second');
  assert.ok(reader.revision>before);
  assert.equal(receipt.route,'followup');assert.equal(other.route,'followup');
  const expected=[receipt,other].map(({taskId,version,runId})=>({taskId,version,runId}));
  const sources=async()=> (await at())?.taskSources?.map(({target})=>target);
  assert.deepEqual(await sources(),expected);
  assert.deepEqual((await at())?.taskSources?.map(source=>[source.title,source.previewVerified]),[[title,true],[title,true]]);
  assert.doesNotMatch(JSON.stringify(await at()),/PRIVATE_FOLLOWUP/);
  assert.equal((await at())?.createdTasks,undefined);
  assert.equal(f.tasks.run(receipt.runId).status,'queued');
  const mismatch: [string,string][]=[
   ["state='uncertain'",receipt.operationKey],
   ["responseJson=json_set(responseJson,'$.route','blocked','$.state','blocked')",receipt.operationKey],
   ["detailsJson=json_set(detailsJson,'$.turnId','wrong-turn')",receipt.operationKey],
   ["detailsJson=json_set(detailsJson,'$.threadId','other-thread')",receipt.operationKey],
   ["responseJson=json_set(responseJson,'$.runId','"+other.runId+"')",receipt.operationKey],
  ];
  for(const [patch,key] of mismatch){
   db.exec('SAVEPOINT changed_followup');try{
    db.prepare('UPDATE operations SET '+patch+' WHERE id=?').run(key);
    assert.deepEqual(await sources(),expected.slice(1),patch);
   }finally{db.exec('ROLLBACK TO changed_followup; RELEASE changed_followup');}
  }
  const failedRun=f.start(first.workerId);
  f.tasks.endSegment(failedRun.id,failedRun.epoch,{status:'failed',text:''},true);
  assert.equal(f.tasks.run(receipt.runId).status,'failed');
  assert.deepEqual(await sources(),expected);
  db.exec('SAVEPOINT mismatched_worker');try{
   db.prepare("UPDATE agent_messages SET recipientAgentId='worker:unrelated' WHERE operationKey=?").run(receipt.operationKey);
   assert.deepEqual(await sources(),expected.slice(1));
  }finally{db.exec('ROLLBACK TO mismatched_worker; RELEASE mismatched_worker');}
  processes.agent(owner,{turnId:turn,itemId:'answer',phase:'final_answer',text:'已安排继续处理。',completed:true});
  processes.finish(owner,'completed','terminal-followup');
  start('different-turn','different-turn');
  const latest=await read({limit:1});assert.ok(latest.before);
  assert.equal(latest.messages.find(message=>message.id==='different-turn')?.taskSources,undefined);
  const older=await read({before:latest.before,limit:1});
  assert.deepEqual(older.messages.find(message=>message.id===owner)?.taskSources?.map(({target})=>target),expected);
  const preview=await read({taskId:first.taskId,limit:20});
  assert.equal(preview.messages.filter(message=>message.id===owner).length,1);
  assert.ok(preview.messages.every(message=>message.id!=='different-turn'));
  const userId=f.history.inputs(thread,[request]).get(request)!.id;
  for(const id of [userId,input.replyId]){
   db.exec('SAVEPOINT revoked_followup');try{
    assert.equal(f.history.revokeMessage(thread,id),true);
    assert.equal(await sources(),undefined);
   }finally{db.exec('ROLLBACK TO revoked_followup; RELEASE revoked_followup');}
  }
  db.exec('SAVEPOINT published_followup');try{
   const operationKey='request-final:'+input.replyId;
   db.prepare("UPDATE conversation_messages SET operationKey=?,text='已附上公开成果。',status='completed' WHERE id=?").run(operationKey,input.replyId);
   db.prepare(`INSERT INTO operations(id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson,responseJson)
    VALUES(?,'host','user-messages',?,'request_final','synthetic','confirmed',?,?)`)
    .run(operationKey,owner,JSON.stringify({requestId:request,inputMessageId:input.messageId,turnId:turn}),JSON.stringify({messageId:input.replyId}));
   assert.equal(await sources(),undefined);
   const published=async()=> (await read({around:input.replyId,limit:1})).messages.find(message=>message.id===input.replyId);
   const originalPrepare=db.prepare,prepare=originalPrepare.bind(db);
   let publicationPlan='',followupPlan='';
   db.prepare=sql=>{
    if(sql.includes('SELECT o.operationId AS processId')){
     publicationPlan=prepare('EXPLAIN QUERY PLAN '+sql).all(JSON.stringify([operationKey])).map(row=>row.detail).join('\n');
    }else if(sql.includes('SELECT p.id AS processId,p.messageId,c.replyId,i.id AS inputId')){
     followupPlan=prepare('EXPLAIN QUERY PLAN '+sql).all(thread,JSON.stringify([input.messageId])).map(row=>row.detail).join('\n');
    }
    return prepare(sql);
   };
   try{assert.deepEqual((await published())?.taskSources?.map(({target})=>target),expected);}
   finally{db.prepare=originalPrepare;}
   assert.match(publicationPlan,/SEARCH o USING INDEX [^\n]+ \(id=\?\)/);
   assert.match(followupPlan,/SEARCH o USING INDEX confirmed_worker_message_input \(actorAgentId=\? AND <expr>=\?\)/);
   db.prepare("UPDATE operations SET detailsJson=json_set(detailsJson,'$.turnId','foreign-turn') WHERE id=?").run(operationKey);
   assert.equal((await published())?.taskSources,undefined);
  }finally{db.exec('ROLLBACK TO published_followup; RELEASE published_followup');}
  start('conflicting-owner');
  assert.equal(await sources(),undefined);
 }finally{f.close();}
});

test('created task entries use the sole persisted owner across history pages',()=>{
 const f=chatFixture();try{
  const thread=f.actor.threadId!,request=f.actor.sourceRequestId!,input=f.actor.inputMessageId!,turn=f.actor.turnId!;
  const replyId=f.inputs.byRequestIds([request])[0]!.replyId;
  new WorkerInteractions(f.store.db);
  const processes=new MainProcessHistory(f.store.db),reader=new WebHistoryPages(f.history,processes,f.inputs);
  const db=f.store.db,owner='creation-owner';
  const start=(id:string,turnId=turn,replyMessageId=replyId)=>{
   processes.start({id,threadId:thread,sourceKind:'user',sourceMessageIds:[input],messageId:id,replyMessageId,replyPolicy:'explicitFinal'},turnId);
   f.history.record(id,thread,'','running',null,'internal');
  };
  start(owner);
  const create=(operationId:string)=>f.tasks.createTask(f.actor,{operationId,title:'Same name',goal:'Private requirements'});
  const first=create('first'),second=create('second');
  const activity=(receipt:typeof first,id:string,extra:Partial<ProcessNode['items'][number]>={}):ProcessNode['items'][number]=>({
   id,kind:'tool',seq:1,revision:1,label:'创建任务',status:'completed',turnId:turn,activity:f.tasks.captureActivity(f.actor,'task_create',{},receipt)!,...extra
  } as ProcessNode['items'][number]);
  const key='publicMainNode:v1:'+owner;
  const persisted=JSON.parse(f.store.meta(key)!);
  const write=(items:ProcessNode['items'],extra={})=>f.store.setMeta(key,JSON.stringify({...persisted,items,...extra}));
  const read=(request:Parameters<WebHistoryPages['read']>[1]={})=>{
   const {messages}=reader.read(thread,request);
   return withCreatedTasks(db,messages,thread).find(message=>message.id===owner);
  };
  assert.equal(read()?.createdTasks,undefined);
  write([activity(first,'running',{status:'running'})]);
  assert.equal(read()?.createdTasks,undefined);
  const worker=f.tasks.workerOpen(f.actor,{operationId:'open-created',taskId:first.taskId,text:'delegate'});
  const delegated={...activity(first,'delegated'),activity:{...f.tasks.captureActivity(f.actor,'task_create',{},first)!,target:{taskId:first.taskId,version:1,operationKey:worker.operationKey}}};
  const items=[delegated,activity(first,'first'),activity(first,'duplicate'),activity(second,'second')];
  write(items);
  const expected=[first,second].map(({taskId})=>({taskId,title:'Same name'}));
  assert.equal(read()?.text,'');
  assert.deepEqual(read()?.createdTasks,expected);
  db.prepare("UPDATE operations SET state='accepted' WHERE id=?").run(second.operationKey);
  assert.deepEqual(read()?.createdTasks,expected.slice(0,1));
  db.prepare("UPDATE operations SET state='confirmed' WHERE id=?").run(second.operationKey);
  db.prepare("UPDATE task_versions SET triggerOpId=? WHERE taskId=?").run(worker.operationKey,first.taskId);
  assert.deepEqual(read()?.createdTasks,expected.slice(1));
  db.prepare("UPDATE task_versions SET triggerOpId=? WHERE taskId=?").run(first.operationKey,first.taskId);
  processes.finish(owner,'completed','end-created');
  write(items,{state:'worked',status:'completed',endEventId:'end-created'});
  start('different-turn','another-turn');
  const latest=reader.read(thread,{limit:1});
  assert.ok(latest.before);
  assert.deepEqual(read({before:latest.before!,limit:1})?.createdTasks,expected);
  assert.deepEqual(read({around:owner,limit:1})?.createdTasks,expected);
  const userId=f.history.inputs(thread,[request]).get(request)!.id;
  const revoked=[owner,userId].map(id=>{
   assert.equal(f.history.revokeMessage(thread,id),true);
   const projected=read({around:owner,limit:1})?.createdTasks;
   db.prepare('UPDATE conversation_messages SET revokedAt=NULL WHERE id=?').run(id);
   return projected;
  });
  assert.deepEqual(revoked,[undefined,undefined],'revoking either the process or its original user message suppresses the entries');
  assert.deepEqual(read({around:owner,limit:1})?.createdTasks,expected);
  start('conflicting-owner');
  const conflict=reader.read(thread,{limit:1});
  assert.ok(conflict.messages.some(message=>message.id==='conflicting-owner'));
  assert.equal(read({around:owner,limit:1})?.createdTasks,undefined);
 }finally{f.close();}
});

test('formal text and attachment replies keep their stored task version without a process',()=>{
 const f=chatFixture();try{
  const task=f.create();f.store.db.prepare('UPDATE tasks SET title=? WHERE id=?').run('正式事项',task.taskId);
  const originals=['Public reply',''].map((text,index)=>{
   const id=f.store.transaction(()=>f.history.commitAssistant({threadId:f.actor.threadId!,text,taskId:task.taskId,taskVersion:1,operationKey:'send:formal-'+index,attachments:text?[]:[{assetId:'asset-demo',revision:1} as any]}));
   return f.history.message(id)!;
  });
  f.tasks.updateTask(f.actor,{operationId:'next',taskId:task.taskId,expectedRevision:1,patch:{goal:'Next version'}});
  const before=JSON.stringify(originals),projected=withTaskSources(f.store.db,originals,f.actor.threadId!);
  for(const [index,result] of projected.entries()){
   assert.equal(result.taskSources?.length,1);assert.equal(result.taskSources![0]!.title,'正式事项');
   assert.deepEqual(result.taskSources![0]!.target,{taskId:task.taskId,version:1});
   assert.deepEqual(result.taskSources![0]!.origin,{kind:'message',messageId:originals[index]!.id});
   assert.equal(result.text,originals[index]!.text);assert.deepEqual(result.attachments,originals[index]!.attachments);
   assert.equal(result.process,undefined);assert.equal(Object.hasOwn(result,'taskSourceUnresolved'),false);
  }
  assert.equal(JSON.stringify(originals),before);
 }finally{f.close();}
});
test('formal titles require complete same-thread task bindings and never infer an unbound reply',()=>{
 const f=chatFixture();try{
  const task=f.create(),id=f.store.transaction(()=>f.history.commitAssistant({threadId:f.actor.threadId!,text:'Public reply',taskId:task.taskId,taskVersion:1,operationKey:'send:bound'}));
  const raw=f.history.message(id)!;
  const project=(patch:object={})=>withTaskSources(f.store.db,[{...raw,...patch}],f.actor.threadId!)[0]!;
  for(const patch of [{taskId:null,taskVersion:null},{taskVersion:null},{taskId:null},{taskVersion:0},{taskVersion:-1},{taskVersion:1.5},{taskVersion:99},{taskId:'missing'},{operationKey:null},{threadId:'other'}]){
   assert.equal(project(patch).taskSources,undefined,JSON.stringify(patch));
  }
  assert.ok(project().taskSources);
  f.store.db.prepare("DELETE FROM conversation_messages WHERE role='user'").run();
  assert.ok(project().taskSources);assert.equal(project().taskSources![0]!.originalRequestMessageId,undefined);
  f.store.db.prepare("UPDATE conversation_inputs SET threadId='other' WHERE requestId=?").run(f.authority.sourceRequestId);
  assert.equal(project().taskSources,undefined);
 }finally{f.close();}
});

test('formal replies batch distinct task versions and deduplicate repeated lookup keys',()=>{
 const f=chatFixture();try{
  const tasks=Array.from({length:201},(_,i)=>f.create('Synthetic task '+i,'batch-'+i));
  const messages=tasks.flatMap(task=>[0,1].map(index=>{
   const id=f.store.transaction(()=>f.history.commitAssistant({threadId:f.actor.threadId!,text:'Public reply',taskId:task.taskId,taskVersion:1,operationKey:'send:'+task.taskId+':'+index}));
   return f.history.message(id)!;
  }));
  const prepare=f.store.db.prepare.bind(f.store.db);let versionQueries=0;
  f.store.db.prepare=((sql:string)=>{if(sql.includes('JOIN task_versions'))versionQueries++;return prepare(sql);}) as typeof prepare;
  const result=withTaskSources(f.store.db,messages,f.actor.threadId!);
  assert.equal(result.length,402);assert.equal(versionQueries,2);
  for(let i=0;i<result.length;i++)assert.deepEqual(result[i]!.taskSources?.map(s=>[s.target.taskId,s.target.version]),[[tasks[Math.floor(i/2)]!.taskId,1]]);
 }finally{f.close();}
});

test('interaction notices require the persisted interaction, execution and receiving round',()=>{
 const f=chatFixture();try{
  const task=f.create(),worker=f.tasks.workerOpen(f.actor,{operationId:'open',taskId:task.taskId,text:'Synthetic input'}),run=f.start(worker.workerId);
  const db=f.store.db,interactions=new WorkerInteractions(db,{persisted:id=>f.tasks.queueInteraction(id)});
  const {id}=interactions.open({runId:run.id,threadId:run.threadId!,turnId:run.turnId!,requestId:'question',source:'ask_main',kind:'question',
   runEpoch:run.epoch,taskVersion:run.version,details:{question:'PRIVATE_QUESTION'},authority:{...f.authority,nativeApprovals:false}},()=>true);
  const key='interaction:'+id,notice=String(db.prepare('SELECT id FROM agent_messages WHERE operationKey=?').get(key)!.id);
  f.consumeMain(notice);
  const process=new MainProcessHistory(db).headers(['consumer:'+notice])[0]!;
  const project=(n=process)=>observe(db,message(n,''),f.actor.threadId!);
  assert.deepEqual(project().taskSources?.[0]?.target,{taskId:task.taskId,version:run.version,runId:run.id});
  assert.equal(project().diagnostics.length,0);
  assert.doesNotMatch(JSON.stringify(project()),/PRIVATE_QUESTION/);
  const rejected=()=>{assert.equal(project().taskSources,undefined);assert.equal(project().diagnostics.length,1);};
  for(const sql of [
   "UPDATE operations SET operationId='other' WHERE id=?",
   "UPDATE operations SET kind='notify' WHERE id=?",
   "UPDATE operations SET kind='worker_return' WHERE id=?",
   "UPDATE agent_messages SET payloadJson=json_set(payloadJson,'$.workerId','other') WHERE operationKey=?",
   "UPDATE agent_messages SET payloadJson=json_set(payloadJson,'$.turnId','other') WHERE operationKey=?",
   "UPDATE agent_messages SET senderEpoch=senderEpoch-1 WHERE operationKey=?",
   "UPDATE agent_messages SET senderRunId=NULL WHERE operationKey=?",
   "UPDATE worker_interactions SET taskVersion=taskVersion+1 WHERE 'interaction:'||id=?",
   "UPDATE worker_interactions SET authority=json_set(authority,'$.sourceRequestId','elsewhere') WHERE 'interaction:'||id=?",
   "UPDATE conversation_inputs SET threadId='other' WHERE requestId=(SELECT json_extract(authority,'$.sourceRequestId') FROM worker_interactions WHERE 'interaction:'||id=?)",
   "DELETE FROM worker_interactions WHERE 'interaction:'||id=?",
   "UPDATE agent_receipts SET offeredTurnId='other' WHERE messageId=(SELECT id FROM agent_messages WHERE operationKey=?)",
   "DELETE FROM agent_receipts WHERE messageId=(SELECT id FROM agent_messages WHERE operationKey=?)",
  ]){
   db.exec('SAVEPOINT bad_source');db.prepare(sql).run(key);rejected();db.exec('ROLLBACK TO bad_source; RELEASE bad_source');
  }
  db.prepare("UPDATE agent_receipts SET processedBy=offeredTurnId,offeredTurnId=NULL,state='processed' WHERE messageId=?").run(notice);
  assert.equal(project().diagnostics.length,0);
  assert.equal(project({...process,sourceMessageIds:['missing']}).diagnostics.length,1);
 }finally{f.close();}
});

test('archive notices bind the committed revision and the original user trigger, including after restore',()=>{
 const f=chatFixture();try{
  const task=f.create();
  const trigger=f.source('archive-request'),actor={...f.actor,sourceRequestId:'archive-request',inputMessageId:trigger.messageId,turnId:'turn:archive-request'};
  const archived=f.tasks.archiveHistory(actor,{operationId:'archive',taskId:task.taskId,expectedRevision:f.tasks.task(task.taskId).revision},true);
  const db=f.store.db,key=archived.operationKey,notice=String(db.prepare('SELECT id FROM agent_messages WHERE operationKey=?').get(key)!.id);
  f.consumeMain(notice);
  const process=new MainProcessHistory(db).headers(['consumer:'+notice])[0]!;
  const project=()=>observe(db,message(process,''),f.actor.threadId!);
  const source=project().taskSources?.[0];
  assert.equal(source?.phaseLabel,'事项已归档');
  assert.equal(project().diagnostics.length,0);
  f.tasks.archiveHistory(actor,{operationId:'restore',taskId:task.taskId,expectedRevision:f.tasks.task(task.taskId).revision},false);
  assert.deepEqual(project().taskSources?.[0],source);
  for(const sql of [
   "UPDATE operations SET actorAgentId='host' WHERE id=?",
   "UPDATE operations SET responseJson=json_set(responseJson,'$.revision',999) WHERE id=?",
   "UPDATE agent_messages SET taskVersion=999 WHERE operationKey=?",
   "UPDATE operations SET detailsJson=json_set(detailsJson,'$.inputMessageId','other') WHERE id=?",
   "UPDATE operations SET detailsJson=json_set(detailsJson,'$.turnId','other') WHERE id=?",
   "UPDATE conversation_inputs SET threadId='other' WHERE requestId=json_extract((SELECT detailsJson FROM operations WHERE id=?),'$.sourceRequestId')",
   "UPDATE agent_receipts SET offeredTurnId='other' WHERE messageId=(SELECT id FROM agent_messages WHERE operationKey=?)",
  ]){
   db.exec('SAVEPOINT bad_source');db.prepare(sql).run(key);
   assert.equal(project().taskSources,undefined,sql);assert.equal(project().diagnostics.length,1,sql);
   db.exec('ROLLBACK TO bad_source; RELEASE bad_source');
  }
  db.prepare("UPDATE operations SET actorAgentId='host',kind='notify',detailsJson='{}',responseJson=NULL WHERE id=?").run(key);
  db.prepare("UPDATE agent_receipts SET offeredTurnId=NULL WHERE messageId=?").run(notice);
  assert.equal(project().taskSources,undefined);
  assert.equal(project().diagnostics.length,1);
 }finally{f.close();}
});

test('pause and resume use exact confirmed operation and input identities from terminal headers',()=>{
 const f=chatFixture();try{
  const db=f.store.db,task=f.create(),actor={...f.actor,turnId:'turn:'+f.authority.sourceRequestId};
  const receipt=(operationId:string)=>({operationId,taskId:task.taskId,expectedRevision:f.tasks.task(task.taskId).revision});
  const worker=f.tasks.workerOpen(actor,{operationId:'open',taskId:task.taskId,text:'Synthetic input'});
  const stop=f.tasks.workerStop(actor,{operationId:'stop',workerId:worker.workerId});
  assert.deepEqual(stop.targets,[worker.runId]);
  f.tasks.confirmStop(stop.operationKey,true);
  const paused=f.tasks.controlTask(actor,{...receipt('pause'),action:'pause'});
  f.consumeMain(String(db.prepare("SELECT id FROM agent_messages WHERE senderRunId=? AND kind='worker_reply'").get(worker.runId)!.id));
  const restart=f.source('resume-source'),resumeActor={...actor,sourceRequestId:'resume-source',inputMessageId:restart.messageId,turnId:'turn:resume-source'};
  const resumed=f.tasks.controlTask(resumeActor,{...receipt('resume'),action:'resume'});
  const processes=new MainProcessHistory(db);
  for(const result of [paused,resumed]){
   const source=result===resumed?resumeActor:actor,process={...node([source.inputMessageId!]),sourceKind:'user' as const,turnIds:[source.turnId]};
   const activity=f.tasks.captureActivity(actor,'task_update',{taskId:task.taskId},result)!;
   const item={id:'activity',kind:'tool' as const,seq:1,revision:1,status:'completed' as const,label:'调整任务',turnId:source.turnId,activity};
   f.store.setMeta('publicMainNode:v1:process',JSON.stringify({...process,items:[item]}));
   const header=processes.headers(['process'])[0]!;
   const project=(n=header)=>observe(db,message(n),actor.threadId!);
   assert.deepEqual(project().taskSources?.[0]?.target,activity.target);
   assert.equal(project().diagnostics.length,0);
   assert.doesNotMatch(JSON.stringify(project()),/PRIVATE_NOTES/);
   assert.equal(project({...header,turnIds:['other']}).diagnostics.length,1);
   assert.equal(project({...header,sourceMessageIds:['other']}).diagnostics.length,1);
   const target={...activity.target!,version:activity.target!.version===1?2:1};
   assert.equal(project({...header,items:[{...item,activity:{...activity,target}}]}).diagnostics.length,1);
   for(const sql of [
    "UPDATE operations SET state='uncertain' WHERE id=?",
    "UPDATE operations SET actorAgentId='host' WHERE id=?",
    "UPDATE operations SET detailsJson=json_set(detailsJson,'$.threadId','other') WHERE id=?",
    "UPDATE operations SET responseJson=json_set(responseJson,'$.state','uncertain') WHERE id=?",
    "UPDATE conversation_inputs SET threadId='other' WHERE requestId=json_extract((SELECT detailsJson FROM operations WHERE id=?),'$.sourceRequestId')",
   ]){
    db.exec('SAVEPOINT bad_source');db.prepare(sql).run(activity.target!.operationKey!);
    assert.equal(project().taskSources,undefined,sql);assert.equal(project().diagnostics.length,1,sql);
    db.exec('ROLLBACK TO bad_source; RELEASE bad_source');
   }
  }
 }finally{f.close();}
});

test('an archive on a Worker reply keeps its source across restore and rejects unrelated turns and runs',()=>{
 const f=setup();try{
  const db=f.store.db,input=f.reply.messageId;
  f.consumeMain(input);
  const head=f.source('new-head-source');
  f.tasks.updateTask({...f.actor,sourceRequestId:'new-head-source',inputMessageId:head.messageId,turnId:'turn:new-head-source'},
   {operationId:'new-head',taskId:f.task.taskId,expectedRevision:f.tasks.task(f.task.taskId).revision,patch:{goal:'Confirm the same finding'}});
  const turn=new MainProcessHistory(db).headers(['consumer:'+input])[0]!.turnIds[0]!;
  const actor={...f.actor,sourceRequestId:undefined,inputMessageId:input,turnId:turn};
  const archive=f.tasks.archiveHistory(actor,{operationId:'archive',taskId:f.task.taskId,expectedRevision:f.tasks.task(f.task.taskId).revision},true);
  assert.equal(archive.state,'archived');
  const notice=String(db.prepare('SELECT id FROM agent_messages WHERE operationKey=?').get(archive.operationKey)!.id);f.consumeMain(notice);
  const process=new MainProcessHistory(db).headers(['consumer:'+notice])[0]!;
  const project=()=>observe(db,message(process));assert.equal(project().taskSources?.[0]?.phaseLabel,'事项已归档');assert.equal(project().taskSources?.[0]?.target.version,2);
  const restore=f.source('restore-source');
  f.tasks.archiveHistory({...f.actor,sourceRequestId:'restore-source',inputMessageId:restore.messageId,turnId:'turn:restore-source'},{operationId:'restore',taskId:f.task.taskId,expectedRevision:f.tasks.task(f.task.taskId).revision},false);
  assert.equal(project().taskSources?.[0]?.phaseLabel,'事项已归档');
  for(const sql of ["UPDATE conversation_inputs SET threadId='other' WHERE requestId=?", "DELETE FROM conversation_inputs WHERE requestId=?"]){
   db.exec('SAVEPOINT bad_source');db.prepare(sql).run(f.authority.sourceRequestId);
   assert.equal(project().taskSources?.[0]?.phaseLabel,'事项已归档');
   assert.equal(project().diagnostics.length,0);
   db.exec('ROLLBACK TO bad_source; RELEASE bad_source');
  }
  for(const sql of ["UPDATE agent_receipts SET offeredTurnId='other' WHERE messageId=?","UPDATE agent_messages SET senderRunId=NULL WHERE id=?","UPDATE agent_messages SET taskVersion=999 WHERE id=?"]){
   db.exec('SAVEPOINT bad');db.prepare(sql).run(input);assert.equal(project().taskSources,undefined);assert.equal(project().diagnostics.length,1);db.exec('ROLLBACK TO bad; RELEASE bad');
  }
 }finally{f.close();}
});

test('a scheduled round binds task control to its delivery receipt',()=>{
 const f=chatFixture();try{
  const db=f.store.db,task=f.create();
  const notice=f.store.transaction(()=>f.inputs.enqueueScheduled({deliveryId:'delivery',scheduleId:'schedule',scheduledAt:1,text:'Synthetic schedule',sourceRef:'synthetic'}));
  f.consumeMain(notice);
  const process=new MainProcessHistory(db).headers(['consumer:'+notice])[0]!;
  process.sourceKind='scheduled';
  const actor={...f.actor,sourceRequestId:undefined,inputMessageId:notice,turnId:process.turnIds[0]!};
  const result=f.tasks.controlTask(actor,{operationId:'pause',taskId:task.taskId,expectedRevision:1,action:'pause'});
  const activity=f.tasks.captureActivity(actor,'task_update',{taskId:task.taskId},result)!;
  process.items.push({id:'pause',kind:'tool',seq:1,revision:1,status:'completed',label:'调整任务',activity});
  const project=()=>observe(db,message(process),actor.threadId!);
  assert.deepEqual(project().taskSources?.[0]?.target,activity.target);
  assert.equal(project().diagnostics.length,0);
  db.prepare("UPDATE agent_messages SET payloadJson=json_set(payloadJson,'$.threadId','other') WHERE id=?").run(notice);
  assert.equal(project().taskSources,undefined);
  assert.equal(project().diagnostics.length,1);
 }finally{f.close();}
});

test('an archive review can project task control bound to the Main archive operation',()=>{
 const f=chatFixture();try{
  const db=f.store.db,archived=f.create(),target=f.create('Independent target','other-target');
  const archive=f.tasks.archiveFromWeb({agentId:f.actor.agentId,threadId:f.actor.threadId},
   {operationId:'work-status:archive',taskId:archived.taskId,expectedRevision:1});
  const notice=String(db.prepare('SELECT id FROM agent_messages WHERE operationKey=?').get(archive.operationKey)!.id);
  f.consumeMain(notice);
  const process=new MainProcessHistory(db).headers(['consumer:'+notice])[0]!;
  const actor={...f.actor,sourceRequestId:undefined,inputMessageId:notice,turnId:process.turnIds[0]!};
  const result=f.tasks.controlTask(actor,{operationId:'pause',taskId:target.taskId,expectedRevision:1,action:'pause'});
  const activity=f.tasks.captureActivity(actor,'task_update',{taskId:target.taskId},result)!;
  process.items.push({id:'pause',kind:'tool',seq:1,revision:1,status:'completed',label:'调整任务',activity});
  const project=()=>observe(db,message(process),actor.threadId!);
  assert.ok(project().taskSources?.some(source=>source.target.taskId===target.taskId));
  assert.equal(project().diagnostics.length,0);
  db.prepare("UPDATE operations SET actorAgentId='host' WHERE id=?").run(archive.operationKey);
  assert.equal(project().taskSources,undefined);
  assert.deepEqual(project().diagnostics,[
   ['notice',notice,'notice_unverified'],['activity',result.operationKey,'operation_unverified'],
  ]);
 }finally{f.close();}
});

test('legacy Worker answers with verified receipts are backfilled into normal task pages',async()=>{
 const f=setup();try{
  const thread='thread:main',messageId='consumer:'+f.reply.messageId;
  f.consumeMain(f.reply.messageId);
  f.history.record(messageId,thread,'Public legacy answer','running');
  assert.equal(f.history.message(messageId)?.operationKey,null);
  backfillWorkerHistoryRelations(f.store.db);
  const processes=new MainProcessHistory(f.store.db);
  const interactions=new WorkerInteractions(f.store.db);
  const reader=new WebHistoryPages(f.history,processes,f.inputs);
  const host={...f,processes,interactions,webReadEpoch:'epoch',webHistoryPages:()=>reader,registerWebSurface(){},finalAttachmentDestinations:()=>[]} as unknown as Homer;
  const page=homerWebBridge(host).history!.page;
  const recent=await page({readEpoch:'epoch',request:{taskId:f.task.taskId}});
  const exact=await page({readEpoch:'epoch',request:{taskId:f.task.taskId,around:messageId}});
  assert.equal(recent.messages.find(message=>message.id===messageId)?.text,'Public legacy answer');
  assert.equal(exact.messages.find(message=>message.id===messageId)?.text,'Public legacy answer');
 }finally{f.close();}
});

test('main, task views and favorites read confirmed message membership',async()=>{
 const f=chatFixture();try{
  const {db}=f.store,threadId=f.actor.threadId!,readEpoch='membership';
  const a=f.tasks.createTask(f.actor,{operationId:'first',title:'同名事项',goal:'first'}).taskId;
  const b=f.tasks.createTask(f.actor,{operationId:'second',title:'同名事项',goal:'second'}).taskId;
  const interactions=new WorkerInteractions(db),processes=new MainProcessHistory(db),reader=new WebHistoryPages(f.history,processes,f.inputs);
  const bridge=homerWebBridge({...f,interactions,webReadEpoch:readEpoch,webHistoryPages:()=>reader,
   finalAttachmentDestinations:()=>[],registerWebSurface(){}} as unknown as Homer);
  const input=f.source('membership'),turn='turn:membership',id='public-node';
  processes.start({id,threadId,sourceKind:'user',sourceMessageIds:[input.messageId],messageId:id,replyMessageId:input.replyId},turn);
  f.history.record(id,threadId,'','running',null,'internal');
  processes.agent(id,{turnId:turn,itemId:'answer',phase:'final_answer',text:'Public answer',completed:true});
  processes.finish(id,'completed','membership-terminal');
  f.history.finish(id,'Public answer','completed');
  const read=async()=> (await bridge.history!.page({readEpoch,request:{around:id,limit:1}})).messages.find(m=>m.id===id);
  const taskRead=async(taskId:string)=> (await bridge.history!.page({readEpoch,request:{taskId,around:id,limit:1}})).messages.find(m=>m.id===id);
  const scope={threadId,readEpoch};
  const favorite=async()=> (await bridge.favorites!.page(scope)).items.find(m=>m.messageId===id)?.message;
  assert.equal((await read())?.id,id);
  assert.equal((await read())?.associatedTasks,undefined);
  assert.equal(db.prepare('SELECT 1 FROM conversation_message_tasks WHERE messageId=?').get(id),undefined);
  await bridge.favorites!.set({...scope,messageId:id,favorite:true});
  const userId=f.history.inputs(threadId,['membership']).get('membership')!.id;
  await bridge.favorites!.set({...scope,messageId:userId,favorite:true});
  const revision=reader.favoriteVisibilityRevision,member=db.prepare('INSERT INTO conversation_message_tasks VALUES(?,?,NULL)');
  member.run(a,input.replyId);member.run(b,userId);
  assert.equal(reader.favoriteVisibilityRevision,revision);
  member.run(a,id);member.run(b,id);
  assert.equal(reader.favoriteVisibilityRevision,revision+2);
  const expected=[{taskId:a,title:'同名事项'},{taskId:b,title:'同名事项'}];
  const byId=(rows:typeof expected)=>rows?.slice().sort((a,b)=>a.taskId.localeCompare(b.taskId));
  assert.deepEqual(byId((await read())!.associatedTasks!),byId(expected));
  assert.deepEqual(byId((await favorite())!.associatedTasks!),byId(expected));
  assert.deepEqual(byId((await taskRead(a))!.associatedTasks!),byId(expected));
  assert.deepEqual(byId((await taskRead(b))!.associatedTasks!),byId(expected));
  const beforeRename=reader.taskRevision(a);
  const renamed='macOS 和 Windows 安装检查';
  db.prepare('UPDATE tasks SET title=? WHERE id=?').run(renamed,a);
  assert.equal(reader.favoriteVisibilityRevision,revision+3);
  assert.equal(reader.taskRevision(a),beforeRename,'renaming only must not invalidate task history');
  const beforeRemoval=reader.taskRevision(a);
  const unrelated=reader.taskRevision('unrelated');
  assert.deepEqual((await favorite())?.associatedTasks?.find(m=>m.taskId===a),{taskId:a,title:renamed});
  db.prepare('DELETE FROM conversation_message_tasks WHERE taskId=? AND messageId=?').run(b,id);
  assert.equal(reader.favoriteVisibilityRevision,revision+4);
  assert.ok(reader.taskRevision(a)>beforeRemoval,'a surviving member must refresh its other titles');
  assert.equal(reader.taskRevision('unrelated'),unrelated);
  assert.deepEqual((await taskRead(a))?.associatedTasks,[{taskId:a,title:renamed}]);
  await assert.rejects(()=>taskRead(b),/history_message_outside_task/);
  assert.deepEqual((await favorite())?.associatedTasks,[{taskId:a,title:renamed}]);
  member.run('missing-task',id);
  assert.deepEqual((await read())?.associatedTasks,[{taskId:a,title:renamed}]);
  assert.deepEqual((await favorite())?.associatedTasks,[{taskId:a,title:renamed}]);
  f.history.record('private-thread-message','other-thread','Private');
  member.run(a,'private-thread-message');
  await assert.rejects(()=>bridge.history!.page({readEpoch,request:{around:'private-thread-message',limit:1}}),/history_message_not_found/);
  await assert.rejects(()=>bridge.favorites!.page({...scope,threadId:'other-thread'}),/favorite_scope_changed/);
  const beforeHiddenReceipt=reader.taskRevision(a);
  db.prepare('UPDATE tasks SET title=? WHERE id=?').run('\t\u00a0',a);
  assert.ok(reader.taskRevision(a)>beforeHiddenReceipt,'a name rejected in receipts can change history shape');
  const beforeGoal=reader.favoriteVisibilityRevision;
  f.tasks.updateTask(f.actor,{operationId:'change-current-goal',taskId:a,expectedRevision:1,patch:{goal:'New fallback title'}});
  assert.equal(reader.favoriteVisibilityRevision,beforeGoal+1);
  assert.deepEqual((await favorite())?.associatedTasks,[{taskId:a,title:'New fallback title'}]);
 }finally{f.close();}
});

for(const kind of ['outcome','reserved','native','published'])test(`late confirmed worker steer associates the actual ${kind} reply`,()=>{
 const f=chatFixture();try{
  const task=f.create(),worker=f.tasks.workerOpen(f.actor,{operationId:'open-late',taskId:task.taskId}),run=f.start(worker.workerId);
  const input=f.source('late'),actor={...f.actor,inputMessageId:input.messageId,sourceRequestId:'late',turnId:'turn:late'};
  const owner='late-process',threadId=actor.threadId!;
  if(kind==='native'||kind==='published'){
   const processes=new MainProcessHistory(f.store.db);
   processes.start({id:owner,threadId,sourceKind:'user',sourceMessageIds:[input.messageId],messageId:owner,replyMessageId:input.replyId,replyPolicy:'explicitFinal'},actor.turnId!);
   f.history.record(owner,threadId,'','running',null,'internal');
   processes.agent(owner,{turnId:actor.turnId!,itemId:'answer',phase:'final_answer',text:'Outcome',completed:true});
   processes.finish(owner,'completed','late-terminal');
   assert.equal(f.history.finish(owner,'Outcome','completed'),true);
  }
  const receipt=f.tasks.workerMessage(actor,{operationId:'late-steer',workerId:worker.workerId,text:'Continue'});
  assert.equal(receipt.route,'steer');
  const id=kind==='outcome'?'input-outcome:'+input.replyId:kind==='native'?owner:input.replyId;
  if(kind==='published'){
   const key='request-final:'+input.replyId;
   assert.equal(f.history.finish(input.replyId,'Published','completed',undefined,{operationKey:key,taskId:null,taskVersion:null}),true);
   f.store.db.prepare("INSERT INTO operations VALUES(?,'host','user-messages',?,'request_final','fixture','confirmed',?,?,0)")
    .run(key,owner,JSON.stringify({requestId:'late',inputMessageId:input.messageId,turnId:actor.turnId}),JSON.stringify({messageId:input.replyId}));
  }else{
   assert.equal(f.history.finish(input.replyId,'Outcome','completed'),true);
   if(kind==='outcome')f.history.record(id,threadId,'Outcome','completed','late');
  }
  f.tasks.markSteer(receipt.operationKey,'dispatching');
  const membership=f.store.db.prepare('SELECT taskId FROM conversation_message_tasks WHERE messageId=?');
  assert.equal(membership.get(id),undefined);
  f.tasks.markSteer(receipt.operationKey,'received');
  assert.equal(membership.get(id)?.taskId,run.taskId);
  if(kind==='outcome'||kind==='native')assert.equal(membership.get(input.replyId),undefined);
 }finally{f.close();}
});
