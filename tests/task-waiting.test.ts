import {homerWebBridge} from '../src/web-homer.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,main,mutation,openWorker,running,complete,processReplies} from './recursive-fixture.js';
import {fixture as hostFixture,until} from './fixtures/worker-chat-host.js';
import {waitingDispatch} from '../src/task-waiting.js';

function scenario(){
 const f=fixture(),a=f.task.taskId;
 const b=f.tasks.createTask(main,{operationId:'B',goal:'Hand back the write window'}).taskId;
 const c=f.tasks.createTask(main,{operationId:'C',goal:'Pass the review'}).taskId;
 const register=()=>f.tasks.updateWaiting(main,{...mutation(f,'register',a),waiting:{nextStep:'Verify the synthetic patch',dependencies:[
  {taskId:b,condition:'Window handed back'},{taskId:c,condition:'Independent review passed'}
 ]}});
 const report=(taskId:string,op:string,text:string)=>complete(f,running(f,openWorker(f,op,taskId).runId),text).messageId as string;
 let reviewNumber=0;
 const review=(waitingId:string,taskId:string,reviewedMessageId:string,messageId?:string|null,seen=true)=>f.tasks.updateWaiting(
  {...main,waitingReads:new Set(seen?[reviewedMessageId]:[])},{...mutation(f,'review:'+ ++reviewNumber,a),
   waitingId,waitingEvidence:{taskId,reviewedMessageId,messageId}});
 return {f,a,b,c,register,report,review};
}

test('Waiting verifies order and explicit read, preserves progress, and reuses the dispatch across entries',()=>{
 const {f,a,b,c,register,report,review}=scenario();
 try{
  const prior=openWorker(f,'original-A',a);
  complete(f,running(f,prior.runId),'Original Worker is idle');
  const progress=report(b,'b-progress','I expect to free the window soon');
  const handback=report(b,'b-yes','The window has been handed back');
  const failed=report(c,'c-no','Review finished but failed');
  const registered=register(),id=registered.waiting!.waitingId;
  assert.equal(registered.dependencyEvidence[0]!.nextReport!.messageId,progress);
  assert.equal(f.tasks.workerRead(main,{workerId:registered.dependencyEvidence[0]!.nextReport!.workerId,messageId:progress}).messages[0]!.text,'I expect to free the window soon');
  const outOfOrder=review(id,b,handback,handback);
  assert.equal(outOfOrder.state,'blocked');
  assert.equal(outOfOrder.dependencyEvidence[0]!.nextReport!.messageId,progress);
  assert.throws(()=>review(id,b,progress,undefined,false),/waiting_evidence_not_read/);
  assert.throws(()=>review(id,b,progress,handback),/invalid_tool_arguments/);
  review(id,b,progress);
  review(id,b,handback,handback);
  review(id,c,failed,null);
  assert.throws(()=>f.tasks.workerMessage(main,{operationId:'early',workerId:prior.workerId,text:'Resume',waitingId:id}),/waiting_conditions_unconfirmed/);
  const passed=report(c,'c-yes','Review now passed');
  review(id,c,passed,passed);
  const automatic={...main,sourceRequestId:undefined,waitingTaskIds:new Set([a])};
  assert.throws(()=>f.tasks.workerMessage(automatic,{operationId:'omit',workerId:prior.workerId,text:'Resume'}),/invalid_tool_arguments/);
  assert.throws(()=>f.tasks.workerOpen(automatic,{operationId:'omit-open',taskId:a}),/invalid_tool_arguments/);
  const request={operationId:'resume',workerId:prior.workerId,text:'Resume',waitingId:id};
  const queued=f.tasks.workerMessage(automatic,request);
  assert.equal(queued.state,'queued');
  assert.equal(f.tasks.run(queued.runId).sourceRequestId,main.sourceRequestId);
  f.tasks.reconcile();
  assert.equal(f.tasks.run(queued.runId).status,'queued');
  assert.equal(f.tasks.workerOpen(automatic,{operationId:'cross-entry',taskId:a,waitingId:id}).operationKey,queued.operationKey);
  const run=f.tasks.claim(queued.runId)!;
  f.tasks.guardStarting(run.id,run.epoch);
  f.tasks.bind(run.id,run.epoch,run.threadId!,'synthetic-resume');
  assert.equal(f.tasks.workerMessage(automatic,request).state,'sent');
  assert.equal(f.tasks.workerOpen(automatic,{operationId:'cross-sent',taskId:a,waitingId:id}).operationKey,queued.operationKey);
  assert.equal(f.tasks.runs(a).length,2);
  assert.ok(f.tasks.listTasks(main).tasks.every(task=>!Object.hasOwn(task,'waitingJson')));
 }finally{f.close();}
});

test('Waiting rechecks before native send and recovers newly ready work once',()=>{
 const {f,a,b,c,register,report,review}=scenario();
 try{
  const bYes=report(b,'b-yes','Window is free'),cYes=report(c,'c-yes','Review passed');
  const id=register().waiting!.waitingId;
  review(id,b,bYes,bYes);review(id,c,cYes,cYes);
  const first=f.tasks.workerOpen(main,{operationId:'first',taskId:a,waitingId:id});
  const starting=f.tasks.claim(first.runId)!;
  const revoked=report(b,'b-no','I took back the window');
  assert.throws(()=>f.tasks.guardStarting(starting.id,starting.epoch),/waiting_evidence_pending/);
  f.tasks.failRun(starting.id,starting.epoch,'waiting_evidence_pending');
  assert.equal(waitingDispatch(f.store.db,first.operationKey).state,'not_sent');
  assert.throws(()=>f.tasks.workerMessage(main,{operationId:'new-before-review',workerId:first.workerId,text:'Resume',waitingId:id}),/waiting_evidence_pending/);
  review(id,b,revoked,null);
  assert.throws(()=>f.tasks.workerMessage(main,{operationId:'new-after-revoke',workerId:first.workerId,text:'Resume',waitingId:id}),/waiting_conditions_unconfirmed/);
  const bAgain=report(b,'b-yes-again','Re-released the write window');
  processReplies(f);
  f.tasks.queueWaitingReviews([a]);
  f.tasks.queueWaitingReviews([a]);
  assert.equal(f.store.db.prepare("SELECT count(*) n FROM operations WHERE operationId LIKE 'waiting-review:%'").get()!.n,1);
  review(id,b,bAgain,bAgain);
  f.tasks.queueWaitingReviews([a]); // Reopening after confirmation and before dispatch.
  f.tasks.queueWaitingReviews([a]);
  assert.equal(f.store.db.prepare("SELECT count(*) n FROM operations WHERE operationId LIKE 'waiting-dispatch:%'").get()!.n,1);
  const retried=f.tasks.workerMessage(main,{operationId:'retry',workerId:first.workerId,text:'Resume',waitingId:id});
  assert.equal(retried.state,'queued');
  assert.notEqual(retried.operationKey,first.operationKey);
 }finally{f.close();}
});

test('Waiting exposes unknown effects through the original receipt and blocks clear/re-register replay',()=>{
 const {f,a,b,c,register,report,review}=scenario();
 try{
  const bYes=report(b,'b-yes','Window is free'),cYes=report(c,'c-yes','Review passed');
  const id=register().waiting!.waitingId;
  review(id,b,bYes,bYes);review(id,c,cYes,cYes);
  const first=f.tasks.workerOpen(main,{operationId:'first',taskId:a,waitingId:id});
  const starting=f.tasks.claim(first.runId)!;
  f.tasks.endSegment(starting.id,starting.epoch,{status:'unconfirmed',text:'',errorCode:'synthetic_disconnect'},false);
  const retry=f.tasks.workerMessage(main,{operationId:'retry',workerId:first.workerId,text:'Resume',waitingId:id});
  assert.equal(retry.operationKey,first.operationKey);
  assert.equal(retry.state,'uncertain');
  f.tasks.updateWaiting(main,{...mutation(f,'clear',a),waiting:null,waitingId:id});
  assert.throws(()=>f.tasks.updateWaiting(main,{...mutation(f,'register-again',a),waiting:{nextStep:'Same work',dependencies:[{taskId:b,condition:'Window free'}]}}),/operation_uncertain/);
  assert.equal(f.tasks.runs(a).length,1);
 }finally{f.close();}
});

test('real Homer inbox registers, waits through failed review, dispatches once, and verifies its Worker result',async()=>{
 const f=hostFixture();
 let a='',b='',c='',waitingId='', workerB='',workerC='',dispatches=0,reports=0;
 const errors:unknown[]=[];
 f.setScript(async(mainEngine,body)=>{
  try{
   if(body==='register waiting'){
    a=(await mainEngine.call('task_create',{title:'A',goal:'Verify the synthetic patch'})).taskId;
    b=(await mainEngine.call('task_create',{title:'B',goal:'Hand back the window'})).taskId;
    c=(await mainEngine.call('task_create',{title:'C',goal:'Review the patch'})).taskId;
    waitingId=(await mainEngine.call('task_update',{taskId:a,waiting:{nextStep:'Verify the synthetic patch',dependencies:[
     {taskId:b,condition:'Window handed back'},{taskId:c,condition:'Review explicitly passed'}
    ]}})).waiting.waitingId;
    workerB=(await mainEngine.call('worker_open',{taskId:b})).workerId;
    workerC=(await mainEngine.call('worker_open',{taskId:c})).workerId;
    return {status:'completed',text:'Registered.'};
   }
   if(body==='repeat review'){
    await mainEngine.call('worker_message',{workerId:workerC,message:'Review again'});
    return {status:'completed',text:'Review arranged.'};
   }
   if(body.startsWith('[内部协作输入 · Worker 回报]')){
    reports++;
    const facts=JSON.parse(body.split('\n')[1]!);
    const view=facts.waitingContinuations?.find((item:{waitingId:string})=>item.waitingId===waitingId);
    if(facts.taskId===a&&view){
     assert.ok(body.includes('Patch verified'));
     await mainEngine.call('task_update',{taskId:a,waiting:null,waitingId});
    }else if(view){
     const accepted=body.endsWith('Window handed back')||body.endsWith('Review passed');
     const dependency=view.dependencies.find((dep:{taskId:string})=>dep.taskId===facts.taskId);
     assert.equal(dependency.nextReport.messageId,facts.messageId);
     await mainEngine.call('task_update',{taskId:a,waitingId,waitingEvidence:{taskId:facts.taskId,reviewedMessageId:facts.messageId,...(accepted?{messageId:facts.messageId}:{})}});
     if(body.endsWith('Review passed')){
      const accepted=await mainEngine.call('worker_open',{taskId:a,waitingId});
      assert.equal(accepted.state,'queued');
      const replay=await mainEngine.call('worker_message',{workerId:accepted.workerId,waitingId,message:'Verify the synthetic patch'});
      assert.equal(replay.operationKey,accepted.operationKey);
      dispatches++;
     }
    }
   }
  }catch(error){errors.push(error);}
  return {status:'completed',text:''};
 });
 const engine=(workerId:string)=>f.engines.findLast(peer=>peer.options.role==='worker'&&peer.finish&&peer.input?.includes('"workerId":"'+workerId+'"'));
 try{
  await f.app.start();await f.app.message('register waiting','waiting-source');
  await until(()=>!!engine(workerB)&&!!engine(workerC));
  const bridge=homerWebBridge(f.app),state=await bridge.history!.state();
  const receipt=state.messages.flatMap(message=>message.receipts??[]).filter(row=>row.kind==='waiting');
  assert.deepEqual(receipt.map(row=>[row.title,row.condition,row.targetId]),[['B','Window handed back',b],['C','Review explicitly passed',c]]);
  const summary=await bridge.taskOverview!.summary!(a);
  assert.equal(summary.waiting?.items.length,2);
  engine(workerB)!.finish!({status:'completed',text:'Window handed back'});
  await until(()=>reports>=1);
  engine(workerC)!.finish!({status:'completed',text:'Review finished but failed'});
  await f.app.idle();
  assert.equal(f.app.tasks.runs(a).length,0);
  await f.app.message('repeat review','review-again');
  await until(()=>!!engine(workerC)&&f.app.tasks.worker(workerC).run.phase==='executing');
  engine(workerC)!.finish!({status:'completed',text:'Review passed'});
  await until(()=>dispatches===1||errors.length>0);
  assert.deepEqual(errors,[]);
  const resumed=f.app.tasks.runs(a)[0]!;
  await until(()=>!!engine(resumed.workerId));
  assert.equal(resumed.sourceRequestId,'waiting-source');
  assert.match(engine(resumed.workerId)!.input!,/Verify the synthetic patch/);
  engine(resumed.workerId)!.finish!({status:'completed',text:'Patch verified'});
  await f.app.idle();
  assert.deepEqual(errors,[]);
  assert.equal(f.app.tasks.runs(a).length,1);
  assert.equal(f.app.tasks.waitingContext(a,true).length,0);
  const after=(await bridge.history!.state()).messages.flatMap(message=>message.receipts??[]).filter(row=>row.kind==='waiting');
  assert.deepEqual(after,receipt,'historical waiting rows remain after clear');
  assert.equal((await bridge.taskOverview!.summary!(a)).waiting,undefined);
 }finally{await f.close();}
});

test('Waiting denies bodyless confirmations and preserves an explicit stop without scheduling a retry',()=>{
 const {f,a,b,c,register,report,review}=scenario();
 try{
  const empty=report(b,'b-empty','\n\t'),bYes=report(b,'b-yes','Window is free'),cYes=report(c,'c-yes','Review passed');
  const id=register().waiting!.waitingId;
  assert.throws(()=>review(id,b,empty,empty),/waiting_evidence_missing/);
  review(id,b,empty);
  review(id,b,bYes,bYes);review(id,c,cYes,cYes);
  const queued=f.tasks.workerOpen(main,{operationId:'first',taskId:a,waitingId:id});
  const stop=f.tasks.workerStop(main,{operationId:'stop',workerId:queued.workerId});
  f.tasks.confirmStop(stop.operationKey,true);
  const receipt=f.tasks.inspectOperation(main,'first',a).operations[0]!.response;
  assert.equal(receipt.state,'not_sent');
  assert.equal(receipt.stopRequested,true);
  f.tasks.queueWaitingReviews([a]);
  assert.equal(f.store.db.prepare("SELECT count(*) n FROM operations WHERE kind='waiting_review'").get()!.n,0);
  assert.throws(()=>f.tasks.workerMessage({...main,sourceRequestId:undefined},{operationId:'background',workerId:queued.workerId,text:'Resume',waitingId:id}),/worker_stop_requested/);
  assert.equal(f.tasks.workerMessage(main,{operationId:'explicit-resume',workerId:queued.workerId,text:'Resume',waitingId:id}).state,'queued');
 }finally{f.close();}
});

for(const what of ['authorization','dependency version','directory'] as const)test('Waiting beforeStart rejects changed '+what,()=>{
 const {f,a,b,c,register,report,review}=scenario();
 try{
  const bYes=report(b,'b-yes','Window is free'),cYes=report(c,'c-yes','Review passed');
  const id=register().waiting!.waitingId;
  review(id,b,bYes,bYes);review(id,c,cYes,cYes);
  const queued=f.tasks.workerOpen(main,{operationId:'first',taskId:a,waitingId:id});
  const claimed=f.tasks.claim(queued.runId)!;
  if(what==='authorization')f.store.db.prepare("UPDATE conversation_messages SET revokedAt=1 WHERE requestId=? AND role='user'").run(main.sourceRequestId!);
  if(what==='dependency version')f.tasks.updateTask(main,{...mutation(f,'new-goal',b),patch:{goal:'A new prerequisite version'}});
  if(what==='directory')f.store.db.prepare("UPDATE runs SET workingDirectory=? WHERE id=?").run(f.dir,claimed.id);
  assert.throws(()=>f.tasks.guardStarting(claimed.id,claimed.epoch),/task_authority_source_denied|waiting_conditions_unconfirmed|task_working_directory_invalid/);
  f.tasks.failRun(claimed.id,claimed.epoch,'synthetic_before_start');
  assert.equal(waitingDispatch(f.store.db,queued.operationKey).state,'not_sent');
 }finally{f.close();}
});

test('real Homer reopens paused Waiting and restores a confirmed but undispatched next step on restart',async()=>{
 const f=hostFixture();
 let a='',b='',waitingId='', workerB='',reviewed=false,dispatched=false,pausedReport=false;
 const errors:unknown[]=[];
 f.setScript(async(mainEngine,body)=>{
  try{
   if(body==='start paused waiting'){
    a=(await mainEngine.call('task_create',{title:'A',goal:'Verify the patch'})).taskId;
    b=(await mainEngine.call('task_create',{title:'B',goal:'Hand back the window'})).taskId;
    waitingId=(await mainEngine.call('task_update',{taskId:a,waiting:{nextStep:'Verify the patch',dependencies:[
     {taskId:b,condition:'Window handed back'}
    ]}})).waiting.waitingId;
    await mainEngine.call('task_update',{taskId:a,action:'pause'});
    workerB=(await mainEngine.call('worker_open',{taskId:b})).workerId;
    return {status:'completed',text:'Paused.'};
   }
   if(body==='resume the waiting task'){
    assert.equal((await mainEngine.call('task_update',{taskId:a,action:'resume'})).state,'open');
    return {status:'completed',text:'Resumed.'};
   }
   if(body.startsWith('[内部协作输入 · Worker 回报]')&&body.endsWith('Window handed back')){
    const source=JSON.parse(body.split('\n')[1]!);
    assert.equal(source.waitingContinuations,undefined);
    pausedReport=true;
   }
   if(body.startsWith('[内部协作输入 · Waiting 补查]')){
    const view=JSON.parse(body.split('\n')[1]!).waitingContinuations[0];
    const ref=view.dependencies[0].nextReport;
    if(ref){
     const original=await mainEngine.call('worker_read',{workerId:ref.workerId,messageId:ref.messageId});
     assert.equal(original.messages[0].text,'Window handed back');
     await mainEngine.call('task_update',{taskId:a,waitingId,waitingEvidence:{taskId:b,reviewedMessageId:ref.messageId,messageId:ref.messageId}});
     // Simulate interruption after the durable review commit, before Main finalization can enqueue the next wake.
     f.app.tasks.queueWaitingReviews=()=>{};
     reviewed=true;
    }else{
     assert.equal(view.dependencies[0].confirmation.messageId!=null,true);
     const action=await mainEngine.call('worker_open',{taskId:a,waitingId});
     assert.equal(action.state,'queued');
     dispatched=true;
    }
   }
  }catch(error){errors.push(error);}
  return {status:'completed',text:''};
 });
 try{
  await f.app.start();
  await f.app.message('start paused waiting','paused-source');
  await until(()=>f.engines.some(peer=>peer.input?.includes(workerB)&&peer.finish));
  f.engines.find(peer=>peer.input?.includes(workerB)&&peer.finish)!.finish!({status:'completed',text:'Window handed back'});
  await f.app.idle();
  assert.equal(pausedReport,true);
  await f.app.message('resume the waiting task','resume-source');
  await until(()=>reviewed||errors.length>0);
  await f.app.idle();
  assert.deepEqual(errors,[]);
  assert.equal(f.app.tasks.runs(a).length,0);
  await f.restart();
  await until(()=>dispatched||errors.length>0);
  assert.deepEqual(errors,[]);
  assert.equal(f.app.tasks.runs(a).length,1);
  assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM operations WHERE operationId LIKE 'waiting-review:%'").get()!.n,1);
  assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM operations WHERE operationId LIKE 'waiting-dispatch:%'").get()!.n,1);
 }finally{await f.close();}
});
