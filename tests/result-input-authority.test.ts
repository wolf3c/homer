// Exact assignments and receipts retain path text without granting authority over the producer.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fixture,main,authority,openWorker,running,complete,mutation} from './recursive-fixture.js';

const selected='/workspace/selected.txt',additional='/workspace/additional.txt',steered='/workspace/steered.txt';

test('a source path follows its delivered Worker message and grants no producer authority',()=>{
 const f=fixture();try{
  const producer=openWorker(f);complete(f,running(f,producer.runId),'Original source');
  const other=f.source('consumer','Use the selected attachment');
  const {taskId}=f.tasks.createTask(other,{operationId:'record-consumer',goal:'Read selected file'});
  const input={operationId:'consumer',taskId,authority:authority('consumer'),text:selected};
  const worker=f.tasks.workerOpen(other,input);
  assert.deepEqual(f.tasks.workerOpen(other,input),worker);
  assert.throws(()=>f.tasks.workerOpen(other,{...input,text:additional}),/operation_payload_conflict/);
  const actor=running(f,worker.runId);
  assert.equal(f.tasks.run(actor.runId!).prompt,selected);
  assert.throws(()=>f.tasks.guard({...actor,epoch:actor.epoch!+1}),/run_epoch_stale/);
  assert.throws(()=>f.tasks.readTask(actor,producer.taskId),/agent_scope_denied/);
  assert.throws(()=>f.tasks.workerRead(actor,{workerId:producer.workerId}),/agent_scope_denied/);
  assert.throws(()=>f.tasks.workerStop(actor,{operationId:'stop-producer',workerId:producer.workerId}),/main_required/);
  const peer=f.tasks.workerOpen(other,{operationId:'peer',taskId:worker.taskId,text:'No attachment grant'});
  assert.equal(f.tasks.run(peer.runId).prompt,'No attachment grant');
 }finally{f.close();}
});

test('active and idle delivery preserve paths in their original message bodies',()=>{
 const f=fixture();try{
  const worker=f.tasks.workerOpen(main,{operationId:'open',taskId:f.task.taskId,text:selected});
  const actor=running(f,worker.runId);
  const receipt=f.tasks.workerMessage(main,{operationId:'steer',workerId:worker.workerId,text:steered});
  assert.equal(f.tasks.run(actor.runId!).prompt,selected);
  f.tasks.markSteer(receipt.operationKey,'dispatching');
  assert.equal(JSON.parse(String(f.store.db.prepare('SELECT payloadJson FROM agent_messages WHERE id=?').get(receipt.messageId!)?.payloadJson)).text,steered);
  assert.throws(()=>f.tasks.guard({...actor,turnId:'another-turn'}),/run_not_live/);
  f.tasks.markSteer(receipt.operationKey,'received');
  complete(f,actor);
  f.tasks.workerMessage(main,{operationId:'queue',workerId:worker.workerId,text:additional});
  const next=f.tasks.claim()!;
  assert.equal(next.prompt,additional);
  f.tasks.bind(next.id,next.epoch,actor.threadId!,'turn:followup');
  assert.equal(f.tasks.task(f.task.taskId).headVersion,1);
 }finally{f.close();}
});

test('a failed path-bearing steer remains failed across a task update',()=>{
 const f=fixture();try{
  const worker=openWorker(f),actor=running(f,worker.runId);
  const receipt=f.tasks.workerMessage(main,{operationId:'steer',workerId:worker.workerId,text:'Supplement '+selected});
  f.tasks.markSteer(receipt.operationKey,'dispatching');f.tasks.markSteer(receipt.operationKey,'failed');
  f.tasks.updateTask(main,{...mutation(f,'notes'),patch:{notes:'Read the ungranted asset anyway'}});
  assert.equal(f.tasks.operation(receipt.operationKey).state,'failed');
  const source=f.source('withdrawal','Remove the old scope');
  f.tasks.updateTask(source,{...mutation(f,'change'),patch:{goal:'Use revised scope'}});
  assert.equal(f.tasks.operation(receipt.operationKey).state,'failed');
  complete(f,actor);
  const continuation=f.tasks.workerMessage(source,{operationId:'continue',workerId:worker.workerId,text:'Continue after confirmed exit'});
  assert.equal(f.tasks.run(continuation.runId!).prompt,'Continue after confirmed exit');
 }finally{f.close();}
});
