import test from 'node:test';
import assert from 'node:assert/strict';
import {overviewFixture} from './task-overview-fixture.js';
import {readTaskOverview,readTaskDetail} from '../src/task-overview.js';
import {MainProcessHistory} from '../src/main-process.js';
import {WebHistoryPages} from '../src/web-history-pages.js';

test('overview revision tracks committed projection changes independently of progress',()=>{
 const f=overviewFixture();try{
  const {db}=f.store,processes=new MainProcessHistory(db);
  const reader=new WebHistoryPages(f.history,processes,f.inputs);
  const worker=f.open('revision'),run=f.tasks.claim(worker.runId)!;
  f.tasks.bind(run.id,run.epoch,'thread:worker','turn:worker');
  const initial=reader.taskOverviewRevision;
  const {queueMessageId:userSource}=f.inputs.accept({requestId:'revision-user',text:'Ordinary user request'});
  assert.ok(userSource);
  const userNode={id:'projection-user',threadId:f.actor.threadId,sourceKind:'user' as const,sourceMessageIds:[userSource],messageId:'user-reply'};
  processes.start(userNode,'user-turn');
  assert.equal(reader.taskOverviewRevision,initial);
  processes.finish(userNode.id,'completed','user-end');
  assert.equal(reader.taskOverviewRevision,initial);
  f.tasks.charge(run.id,run.epoch,100);
  assert.equal(reader.taskOverviewRevision,initial);
  db.prepare(`INSERT INTO worker_interactions(id,identity,fingerprint,runId,threadId,turnId,requestId,source,kind,details,authority,state,createdAt,updatedAt,runEpoch,taskVersion)
    VALUES('revision-question','identity','fingerprint',?,'thread:worker','turn:worker','request','ask_main','question','{}','{}','pending_user',100,100,?,?)`).run(run.id,run.epoch,run.version);
  const pending=reader.taskOverviewRevision;
  const answer=db.prepare("UPDATE worker_interactions SET responseUserMessageId='answer' WHERE id='revision-question'");
  db.exec('SAVEPOINT overview_revision_test');
  answer.run();
  assert.ok(reader.taskOverviewRevision>pending);
  db.exec('ROLLBACK TO overview_revision_test; RELEASE overview_revision_test');
  assert.equal(reader.taskOverviewRevision,pending);
  answer.run();
  assert.ok(reader.taskOverviewRevision>pending);
  assert.equal(readTaskOverview(db).tasks[0]!.workers[0]!.pendingMainQuestions,1);

  const reply=f.tasks.endSegment(run.id,run.epoch,{status:'completed',text:'Worker reply'},true)!;
  db.prepare("UPDATE agent_receipts SET state='received' WHERE messageId=?").run(reply.messageId);
  const node={id:'projection-owner',threadId:f.actor.threadId,sourceKind:'worker' as const,sourceMessageIds:[reply.messageId],messageId:'visible-reply'};
  const beforeStart=reader.taskOverviewRevision;
  processes.start(node,'main-turn');
  assert.ok(reader.taskOverviewRevision>beforeStart);
  assert.equal(readTaskOverview(db).tasks[0]!.workers[0]!.pendingMain,2);
  const working=reader.taskOverviewRevision;
  processes.finish(node.id,'failed');
  assert.equal(reader.taskOverviewRevision,working);
  assert.equal(readTaskOverview(db).tasks[0]!.workers[0]!.pendingMain,2);
  const key='publicMainNode:v1:'+node.id;
  db.prepare("UPDATE meta SET value=json_set(value,'$.sourceMessageIds',json_array(?,?)) WHERE key=?").run(userSource,reply.messageId,key);
  assert.equal(reader.taskOverviewRevision,working);
  db.prepare("UPDATE meta SET value=json_set(value,'$.sourceMessageIds',json_array(?)) WHERE key=?").run(userSource,key);
  assert.ok(reader.taskOverviewRevision>working);
  assert.equal(readTaskOverview(db).tasks[0]!.workers[0]!.pendingMain,1);
  db.prepare("UPDATE meta SET value=json_set(value,'$.sourceMessageIds',json_array(?)) WHERE key=?").run(reply.messageId,key);
  const beforeFinish=reader.taskOverviewRevision;
  processes.finish(node.id,'completed','main-end');
  assert.ok(reader.taskOverviewRevision>beforeFinish);
  assert.equal(readTaskOverview(db).tasks[0]!.workers[0]!.pendingMain,1);

  f.tasks.archiveHistory(f.actor,{operationId:'revision-archive',taskId:f.taskId,expectedRevision:f.tasks.task(f.taskId).revision},true);
  const archived=reader.taskOverviewRevision;
  const operation=db.prepare("SELECT id FROM operations WHERE operationId='revision-archive'").get()!;
  db.prepare("UPDATE operations SET detailsJson=json_set(detailsJson,'$.reviewIssue','failed') WHERE id=?").run(String(operation.id));
  assert.ok(reader.taskOverviewRevision>archived);
  assert.equal(readTaskOverview(db,{view:'archived'}).tasks[0]!.archiveReviewIssue,'failed');
 }finally{f.close();}
});

test('projection reads two real sessions without inventing Tasks or requiring formal results',()=>{
 const f=overviewFixture();try{
  const a=f.open('page'),b=f.open('build');
  for(const worker of [a,b]){const run=f.tasks.claim(worker.runId)!;f.tasks.bind(run.id,run.epoch,'thread:'+worker.workerId,'turn:'+run.id);}
  f.store.db.exec('PRAGMA query_only=ON');const before=f.store.db.prepare('SELECT total_changes() n').get();
  let data=readTaskOverview(f.store.db);assert.equal(data.tasks.length,1);assert.equal(data.tasks[0]!.id,f.taskId);assert.deepEqual(data.tasks[0]!.workers.map(w=>w.id),[a.workerId,b.workerId]);
  assert.equal(readTaskDetail(f.store.db,f.taskId).runs.length,2);assert.deepEqual(f.store.db.prepare('SELECT total_changes() n').get(),before);
  f.store.db.exec('PRAGMA query_only=OFF');
  for(const worker of [a,b]){const run=f.tasks.run(worker.runId);f.tasks.endSegment(run.id,run.epoch,{status:'completed',text:'Answer '+worker.workerId},true);}
  data=readTaskOverview(f.store.db);assert.equal(data.tasks[0]!.state,'open');assert.equal(data.tasks[0]!.workers.reduce((n,w)=>n+w.pendingMain,0),2);
 }finally{f.close();}
});

test('same-session followup replaces its latest Run projection and preserves historical version and thread',()=>{
 const f=overviewFixture();try{
  const a=f.open('page'),run=f.tasks.claim(a.runId)!;f.tasks.bind(run.id,run.epoch,'thread:page','turn:first');const reply=f.tasks.endSegment(run.id,run.epoch,{status:'completed',text:'First reply'},true)!;
  f.tasks.workerMessage(f.actor,{operationId:'followup',workerId:a.workerId,text:'Check the missing point'});
  const next=f.tasks.claim()!;assert.notEqual(next.id,run.id);f.tasks.bind(next.id,next.epoch,'thread:page','turn:next');
  const task=readTaskOverview(f.store.db).tasks[0]!;assert.equal(task.workers.length,1);assert.equal(task.workers[0]!.id,a.workerId);assert.equal(task.workers[0]!.run.id,next.id);
  assert.equal(task.workers[0]!.pendingMain,0,'an earlier reply does not make the active follow-up wait for Main');assert.equal(task.workers[0]!.run.phase,'executing');
  assert.equal(f.store.db.prepare('SELECT state FROM agent_receipts WHERE messageId=?').get(reply.messageId)!.state,'pending','the earlier receipt is retained');
  const detail=readTaskDetail(f.store.db,f.taskId);assert.deepEqual(detail.runs.map(r=>r.workerId),[a.workerId,a.workerId]);assert.equal(detail.runs[1]!.threadId,'thread:page');assert.equal(detail.runs[1]!.version,1);
 }finally{f.close();}
});

for(const terminal of ['completed','failed'] as const)test('pending questions retain exact Run ownership after '+terminal,()=>{
 const f=overviewFixture();try{
  const a=f.open('page'),run=f.tasks.claim(a.runId)!;f.tasks.bind(run.id,run.epoch,'thread:page','turn:page');
  f.store.db.prepare(`INSERT INTO worker_interactions(id,identity,fingerprint,runId,threadId,turnId,requestId,source,kind,details,authority,state,createdAt,updatedAt,runEpoch,taskVersion) VALUES('question','identity','fingerprint',?,'thread:page','turn:page','request','ask_main','question','{}','{}','pending_user',100,100,?,?)`).run(run.id,run.epoch,run.version);
  let row=readTaskOverview(f.store.db).tasks[0]!;
  assert.ok(!('pendingUsers' in row.workers[0]!));
  assert.throws(()=>readTaskOverview(f.store.db,{view:'needsUser' as 'visible'}),/task_overview_invalid/);
  f.store.db.prepare("UPDATE worker_interactions SET responseUserMessageId='already-replied'").run();
  assert.equal(readTaskOverview(f.store.db).tasks[0]!.workers[0]!.pendingMain,1);
  for(const [column,value] of [['runEpoch',99],['taskVersion',99],['threadId','unrelated'],['turnId','unrelated']] as const){
   const before=f.store.db.prepare(`SELECT ${column} AS value FROM worker_interactions`).get()!.value;
   f.store.db.prepare(`UPDATE worker_interactions SET ${column}=?`).run(value);row=readTaskOverview(f.store.db).tasks[0]!;assert.equal(row.workers[0]!.pendingMain,0,column);
   f.store.db.prepare(`UPDATE worker_interactions SET ${column}=?`).run(before??null);
  }
  f.tasks.recordWorkerTerminal(run.id,run.epoch,{status:terminal,text:'Waiting for the answer'});
  f.tasks.confirmWorkerExit(run.id,undefined);
  f.tasks.reconcile();
  assert.equal(readTaskOverview(f.store.db).tasks[0]!.workers[0]!.pendingMainQuestions,1);
  f.store.db.prepare('UPDATE worker_interactions SET runEpoch=?').run(f.tasks.run(run.id).epoch);
  assert.equal(readTaskOverview(f.store.db).tasks[0]!.workers[0]!.pendingMainQuestions,undefined);
  f.store.db.prepare("UPDATE worker_interactions SET state='expired'").run();
  assert.deepEqual(readTaskDetail(f.store.db,f.taskId).recovery!.interactions.map(row=>({...row})),[{id:'question',runId:run.id,taskVersion:run.version,kind:'question',state:'expired'}]);
 }finally{f.close();}
});

test('overview stays batched and excludes message bodies and historical execution payloads',()=>{
 const f=overviewFixture();try{
  const a=f.tasks.workerOpen(f.actor,{taskId:f.taskId,operationId:'open-page',text:'Page',workTitle:'First stage'});
  const b=f.tasks.workerOpen(f.actor,{taskId:f.taskId,operationId:'open-build',text:'Build',workTitle:'Separate stage'});
  const run=f.tasks.claim(a.runId)!;f.tasks.bind(run.id,run.epoch,'thread:page','turn:page');f.tasks.endSegment(run.id,run.epoch,{status:'completed',text:'large reply'.repeat(10000)},true);
  f.tasks.workerMessage(f.actor,{operationId:'new-stage',workerId:a.workerId,text:'Later',workTitle:'Second stage'});
  const statements:string[]=[],db={prepare(sql:string){statements.push(sql);return f.store.db.prepare(sql);}} as typeof f.store.db;
  f.store.db.exec('PRAGMA query_only=ON');const before=f.store.db.prepare('SELECT total_changes() n').get();const data=readTaskOverview(db);
  assert.equal(statements.length,5);assert.equal(statements.filter(sql=>sql.includes('$.workTitle')).length,1);
  assert.ok(statements.every(sql=>/^SELECT/.test(sql)));assert.ok(statements.every(sql=>!/(payloadJson|checkpointJson|filePath)/.test(sql.replaceAll(/json_(?:extract|type)\(m\.payloadJson,'\$\.workTitle'\)/g,''))));
  assert.deepEqual(data.tasks[0]!.workers.map(worker=>[worker.id,worker.assignments?.map(item=>item.title)]),[[a.workerId,['First stage','Second stage']],[b.workerId,['Separate stage']]]);
  assert.deepEqual(f.store.db.prepare('SELECT total_changes() n').get(),before);
  assert.throws(()=>readTaskDetail(f.store.db,'unknown'),/task_not_found/);assert.throws(()=>readTaskDetail(f.store.db,'../outside'),/task_not_found/);
 }finally{f.close();}
});

test('overview counts a pending reply from the latest Worker run under its original goal version',()=>{
 const f=overviewFixture();try{
  const w=f.open('page'),run=f.tasks.claim(w.runId)!;
  f.tasks.bind(run.id,run.epoch,'thread:page','turn:original');
  f.tasks.updateTask(f.actor,{operationId:'revise',taskId:f.taskId,expectedRevision:f.tasks.task(f.taskId).revision,patch:{goal:'Revise future work'}});
  const reply=f.tasks.endSegment(run.id,run.epoch,{status:'completed',text:'Original observation'},true)!;
  const task=readTaskOverview(f.store.db).tasks[0]!;
  assert.equal(task.headVersion,2);assert.equal(task.workers[0]!.run.version,1);
  assert.equal(task.workers[0]!.pendingMain,1);
  f.store.db.prepare('UPDATE agent_messages SET taskVersion=? WHERE id=?').run(task.headVersion,reply.messageId);
  assert.equal(readTaskOverview(f.store.db).tasks[0]!.workers[0]!.pendingMain,0,'a message must still match the emitting run');
 }finally{f.close();}
});

test('archive pages and detail preserve Worker history without restoring the matter',()=>{
 const f=overviewFixture();try{
  const w=f.open('archive example'),run=f.tasks.claim(w.runId)!;
  f.tasks.bind(run.id,run.epoch,'archive-thread','archive-turn');
  f.tasks.endSegment(run.id,run.epoch,{status:'completed',text:'Original reply'},true);
  f.store.db.prepare("UPDATE tasks SET historyState='archived' WHERE id=?").run(f.taskId);
  f.store.db.exec('PRAGMA query_only=ON');
  assert.deepEqual(readTaskOverview(f.store.db).tasks,[]);
  assert.equal(readTaskOverview(f.store.db,{view:'archived'}).tasks[0]?.workers[0]?.id,w.workerId);
  assert.equal(readTaskDetail(f.store.db,f.taskId,{workerId:w.workerId}).conversation!.messages.at(-1)?.text,'Original reply');
 }finally{f.close();}
});

test('the list omits display-only flags while detail retains uncertain operations and receipts',()=>{
 const f=overviewFixture();try{
  const w=f.open('check'),run=f.tasks.claim(w.runId)!;f.tasks.bind(run.id,run.epoch,'thread:check','turn:check');
  const reply=f.tasks.endSegment(run.id,run.epoch,{status:'completed',text:'Synthetic answer'},true)!;
  f.store.db.prepare("UPDATE operations SET state='uncertain' WHERE operationId=?").run('open:check');
  f.store.db.prepare("UPDATE agent_receipts SET state='uncertain' WHERE messageId=?").run(reply.messageId);
  const task=readTaskOverview(f.store.db).tasks[0]!;
  assert.ok(!('uncertainOperation' in task));
  assert.ok(!('uncertainReceipt' in task));
  const {recovery}=readTaskDetail(f.store.db,f.taskId);
  assert.ok(recovery!.operations.some(op=>op.kind==='worker_open'&&op.state==='uncertain'));
  assert.equal(recovery!.receipts[0]?.messageId,reply.messageId);
 }finally{f.close();}
});

test('recent pages rank all historical starts, fence changed cursors and locate the current group by ID',async()=>{
 const f=overviewFixture();try{
  const {db}=f.store,reader=new WebHistoryPages(f.history,new MainProcessHistory(db),f.inputs);
  const {homerWebBridge}=await import('../src/web-homer.js');
  const app={store:f.store,webReadEpoch:'epoch:recent',webHistoryPages:()=>reader,registerWebSurface(){}};
  const list=homerWebBridge(app as unknown as import('../src/service.js').Homer).taskOverview!.list;
  db.prepare('UPDATE tasks SET createdAt=1 WHERE id=?').run(f.taskId);
  const worker=f.open('first'),run=f.tasks.claim(worker.runId)!;
  f.tasks.failRun(run.id,run.epoch,'engine_spawn_failed');
  db.prepare('UPDATE runs SET startedAt=100 WHERE id=?').run(run.id);
  const retry=f.tasks.workerMessage(f.actor,{operationId:'projection:retry',workerId:worker.workerId,text:'Retry'});
  assert.equal(f.tasks.run(retry.runId!).startedAt,null);
  const ids=Array.from({length:24},(_,i)=>f.tasks.createTask(f.actor,{operationId:'recent:'+i,goal:'Recent '+i}).taskId);
  db.prepare('UPDATE tasks SET createdAt=100 WHERE id<>?').run(f.taskId);
  const first=await list({recent:true});
  assert.deepEqual(first.tasks.map(t=>t.id),ids.slice(4).reverse());
  assert.ok(first.nextRecentCursor);
  app.webReadEpoch='epoch:reconnected';
  await assert.rejects(list({recent:true,cursor:first.nextRecentCursor}),{message:'history_epoch_changed'});
  app.webReadEpoch='epoch:recent';
  const next=await list({recent:true,cursor:first.nextRecentCursor});
  assert.deepEqual(next.tasks.map(t=>t.id),[...ids.slice(0,4).reverse(),f.taskId]);
  assert.equal(next.revision,first.revision);
  assert.equal((await list({around:f.taskId})).tasks[0]?.id,f.taskId);
  db.prepare('UPDATE runs SET startedAt=101 WHERE id=?').run(retry.runId!);
  await assert.rejects(list({recent:true,cursor:first.nextRecentCursor}),{message:'task_overview_cursor_stale'});
  assert.equal((await list({recent:true})).tasks[0]?.id,f.taskId);
  db.prepare("UPDATE tasks SET historyState='archived' WHERE id IN (?,?)").run(f.taskId,ids[0]!);
  assert.deepEqual((await list({view:'archived'})).tasks.map(t=>t.id),[ids[0],f.taskId]);
  const located=await list({around:f.taskId});
  assert.deepEqual(located.tasks.map(t=>t.historyState),['archived']);
  assert.equal(located.readEpoch,'epoch:recent');
 }finally{f.close();}
});
