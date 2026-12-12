// Raw Worker originals, a user-visible answer and task archival have separate owners.
import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,readFileSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fixture as hostFixture} from './fixtures/worker-chat-host.js';
import {RecursiveTools} from '../src/recursive-tools.js';
import {fixture,main,authority,openWorker,running,complete,mutation} from './recursive-fixture.js';
import {htmlAttachmentFixture} from './canvas-html-publication-fixture.js';
import {homerWebBridge} from '../src/web-homer.js';
import {createWebChat} from '../src/web-chat.js';

test('Worker text keeps exact original paragraphs without sending or archiving the task',()=>{
 const f=fixture();
 try{
  const worker=openWorker(f),actor=running(f,worker.runId),raw='Unknown date.\n\nExact second paragraph.',reply=complete(f,actor,raw);
  assert.equal(f.tasks.workerRead(main,{workerId:worker.workerId,messageId:reply.messageId}).messages[0]!.text,raw);
  assert.equal(f.tasks.task(f.task.taskId).historyState,'visible');
  assert.equal(f.history.list(main.threadId!).some(message=>message.text===raw),false);
  for(const table of ['results','deliveries'])assert.equal(f.store.db.prepare('SELECT name FROM sqlite_master WHERE name=?').get(table),undefined);
 }finally{f.close();}
});

test('one user-visible attachment message records the exact task version without archiving the task',()=>{
 const f=htmlAttachmentFixture();
 try{
  const actor=f.app.mainActor(),created=f.app.tasks.createTask(actor,{
   operationId:'create-authorized',goal:'Review files',authority:authority(actor.sourceRequestId),
  });
  const scope={taskId:created.taskId,taskVersion:1};
  const receipt=f.send([{path:f.original}],'send-once',scope);
  assert.deepEqual(f.send([{path:f.original}],'send-once',scope),receipt);
  assert.equal(receipt.messageId,f.replyId);
  const message=f.history.message(receipt.messageId)!;
  assert.equal(message.taskId,created.taskId);
  assert.equal(message.taskVersion,1);
  assert.equal(message.requestId,actor.sourceRequestId);
  assert.deepEqual(f.media.readAttachment(message.attachments![0]!).bytes,f.bytes);
  assert.equal(f.app.tasks.task(created.taskId).historyState,'visible');
  assert.throws(()=>f.app.readAttachment({...receipt,messageId:'foreign'}),/media_scope_denied/);
 }finally{f.close();}
});

test('public tool validation exposes schema paths without echoing private property names or values',async()=>{
 const f=fixture();
 try{
  const api=new RecursiveTools(f.tasks,{wake(){},stop:async r=>r,steer:async r=>r});
  await assert.rejects(()=>api.call(main,'worker_open',{message:'Check scope',taskId:f.task.taskId,private_argument_name:'PRIVATE_VALUE'},'invalid'),error=>{
   assert.equal((error as Error).message,'invalid_tool_arguments');assert.doesNotMatch(JSON.stringify(error),/private_argument_name|PRIVATE_VALUE/);return true;
  });
  assert.equal(f.store.db.prepare("SELECT 1 FROM operations WHERE kind='send_user_message'").get(),undefined);
  assert.equal(f.tasks.runs().length,0);
 }finally{f.close();}
});

test('new requirements preserve the version and text of a previously committed answer',()=>{
 const f=fixture();
 try{
  const id=f.store.transaction(()=>f.history.commitAssistant({
   threadId:main.threadId!,taskId:f.task.taskId,taskVersion:1,text:'Earlier answer',operationKey:'earlier-answer',
  }));
  const source=f.source('changed','Change the requirements');
  f.tasks.updateTask(source,{...mutation(f,'change'),patch:{goal:'New requirements'}});
  assert.equal(f.tasks.task(f.task.taskId).headVersion,2);
  assert.equal(f.history.message(id)?.taskVersion,1);
  assert.equal(f.history.message(id)?.text,'Earlier answer');
 }finally{f.close();}
});


test('archive receipt is bound to the original submission, native turn and archive write',()=>{
 const f=fixture();
 try{
  const actor={agentId:main.agentId,threadId:main.threadId},input=mutation(f,'click-archive');
  const skill={name:'homer-archive-task',path:join(f.dir,'SKILL.md')};
  const status=(request=input)=>f.tasks.archiveRequestStatus(actor,request);
  assert.deepEqual(status(),{state:'absent'});
  const {messageId}=f.tasks.requestArchiveFromWeb(actor,input,skill);
  assert.deepEqual(status(),{state:'queued',messageId});
  const other={...input,operationId:'other-client'};
  assert.equal(f.tasks.requestArchiveFromWeb(actor,other,skill).messageId,messageId);
  assert.deepEqual(status(other),{state:'queued',messageId});
  assert.throws(()=>status({...other,expectedRevision:input.expectedRevision+1}),/operation_payload_conflict/);
  assert.throws(()=>f.tasks.archiveRequestStatus({...actor,threadId:'foreign'},input),/history_source_required/);
  assert.equal(f.inputs.claim([],'all')!.messageId,messageId);
  assert.deepEqual(status(),{state:'offered',messageId});
  const turnId='archive-turn',processId='archive-process';
  f.store.transaction(()=>{
   f.processes.start({id:processId,threadId:actor.threadId!,sourceKind:'worker',sourceMessageIds:[messageId],messageId:processId},turnId);
   f.tasks.receiveMainMessagesInTransaction([messageId],turnId);
  });
  assert.deepEqual(status(),{state:'received',messageId});
  f.tasks.archiveHistory({...actor,inputMessageId:messageId,turnId,mainProcessId:processId},mutation(f,'actual-archive'),true);
  assert.deepEqual(status(other),{state:'archived',messageId});
  f.tasks.archiveHistory(actor,mutation(f,'restore'),false);
  assert.deepEqual(status(),{state:'archived',messageId});
  assert.equal(f.store.db.prepare("SELECT count(*) n FROM agent_messages WHERE kind='archive_request'").get()!.n,1);
 }finally{f.close();}
});

test('unknown archive delivery reuses the original; a confirmed no-write round allows a new request',()=>{
 const f=fixture();
 try{
  const actor={agentId:main.agentId,threadId:main.threadId},input=mutation(f,'first-archive');
  const skill={name:'homer-archive-task',path:join(f.dir,'SKILL.md')};
  const {messageId}=f.tasks.requestArchiveFromWeb(actor,input,skill);
  f.store.db.prepare("UPDATE agent_receipts SET state='uncertain' WHERE messageId=?").run(messageId);
  assert.deepEqual(f.tasks.archiveRequestStatus(actor,input),{state:'uncertain',messageId});
  assert.equal(f.tasks.requestArchiveFromWeb(actor,{...input,operationId:'another-client'},skill).messageId,messageId);
  f.store.db.prepare("UPDATE agent_receipts SET state='offered' WHERE messageId=?").run(messageId);
  const turnId='archive-turn',processId='archive-process';
  f.store.transaction(()=>{
   f.processes.start({id:processId,threadId:actor.threadId!,sourceKind:'worker',sourceMessageIds:[messageId],messageId:processId},turnId);
   f.tasks.receiveMainMessagesInTransaction([messageId],turnId);
  });
  f.processes.finish(processId,'completed','turn:'+turnId+':terminal:completed');
  assert.deepEqual(f.tasks.archiveRequestStatus(actor,input),{state:'not_archived',messageId});
  assert.notEqual(f.tasks.requestArchiveFromWeb(actor,{...input,operationId:'explicit-retry'},skill).messageId,messageId);
 }finally{f.close();}
});

test('a direct archive does not settle a separately queued button request',()=>{
 const f=fixture();
 try{
  const actor={agentId:main.agentId,threadId:main.threadId},input=mutation(f,'first-archive');
  const skill={name:'homer-archive-task',path:join(f.dir,'SKILL.md')};
  const {messageId}=f.tasks.requestArchiveFromWeb(actor,input,skill);
  f.tasks.archiveFromWeb(actor,{...input,operationId:'direct-archive'});
  assert.deepEqual(f.tasks.archiveRequestStatus(actor,input),{state:'queued',messageId});
  f.store.db.prepare("UPDATE agent_receipts SET state='rejected' WHERE messageId=?").run(messageId);
  assert.deepEqual(f.tasks.archiveRequestStatus(actor,input),{state:'failed',messageId});
 }finally{f.close();}
});

test('the archive button delivers a hidden request before actually archiving',async()=>{
 const f=hostFixture();
 let allowArchive!:()=>void;
 const readyToArchive=new Promise<void>(resolve=>{allowArchive=resolve;});
 let enteredArchive!:()=>void;
 const entered=new Promise<void>(resolve=>{enteredArchive=resolve;});
 try{
  let taskId='',requestTurns=0,notices=0;
  const bridge=homerWebBridge(f.app),chat=createWebChat(bridge);
  const title='Keep the source';
  const preview=join(f.app.config.workspace,'preview.txt'),source=join(f.app.config.workspace,'source.txt');
  writeFileSync(source,'Editable original');writeFileSync(preview,'Temporary preview');
  f.setScript(async(main,text)=>{
   if(text===title){
    taskId=(await main.call('task_create',{title,goal:title})).taskId;
    return {status:'completed',text:'Recorded'};
   }
   if(text.includes('[宿主核验的用户归档请求')){
    requestTurns++;
    assert.match(text,/请使用 \$homer-archive-task Skill 归档事项『Keep the source』/);
    assert.ok(text.includes('（Task ID：'+taskId+'）。'));
    assert.deepEqual(main.skills,[{name:'homer-archive-task',path:join(f.app.config.codexHome,'skills/homer-archive-task/SKILL.md')}]);
    assert.equal(f.app.tasks.task(taskId).historyState,'visible');
    enteredArchive();
    await readyToArchive;
    unlinkSync(preview);
    await main.call('archive_work',{taskId});
   }
   if(text.includes('[宿主归档通知]')){
    notices++;
    assert.equal(main.skills,undefined);
   }
   return {status:'completed',text:''};
  });
  await f.app.start();
  await f.app.message(title,'original');
  await f.app.idle();
  const main=f.engines[0]!;
  const requestNative=main.request.bind(main);
  main.request=async method=>{assert.notEqual(method,'skills/list');return requestNative(method);};
  const request={taskId,expectedRevision:f.app.tasks.task(taskId).revision,operationId:'click',
    threadId:f.app.store.meta('mainThread')!,readEpoch:f.app.webReadEpoch};
  await assert.rejects(()=>chat('tasks.archiveRequest',{...request,readEpoch:'stale'}),/history_epoch_changed/);
  await assert.rejects(()=>chat('tasks.archiveRequest',{...request,threadId:'foreign'}),/queue_thread_conflict/);
  await assert.rejects(()=>chat('tasks.archiveRequest',{...request,skill:{name:'forged'}}),/task_archive_invalid/);
  await assert.rejects(()=>chat('tasks.archiveRequest',{...request,expectedRevision:request.expectedRevision+1}),/task_revision_conflict/);
  const lookup=async({...input}=request)=>{
   const {threadId,readEpoch,...archive}=input;
   return (await chat('history.receipts',{requestIds:[],threadId,readEpoch,archives:[archive]}) as {archives:unknown[]}).archives[0];
  };
  await assert.rejects(()=>lookup({...request,threadId:'foreign'}),/queue_thread_conflict/);
  assert.deepEqual(await lookup(),{state:'absent'});
  const queued=f.app.inputs.dispatchPage(undefined,f.app.webReadEpoch,'all');
  const receipt=await chat('tasks.archiveRequest',request);
  assert.equal((receipt as {state:string}).state,'queued');
  const accepted=receipt as {messageId:string};
  assert.deepEqual(await chat('tasks.archiveRequest',request),receipt);
  assert.deepEqual(f.app.inputs.dispatchPage(undefined,f.app.webReadEpoch,'all'),queued);
  assert.equal((await bridge.taskOverview!.list()).tasks[0]?.id,taskId);
  assert.equal(existsSync(preview),true);
  await entered;
  assert.deepEqual(await lookup(),{state:'received',messageId:accepted.messageId});
  const {items}=await bridge.history!.dispatchQueue!({threadId:request.threadId,readEpoch:request.readEpoch,sources:'business'});
  assert.equal(items.filter(item=>item.origin==='worker').find(item=>item.messageId===accepted.messageId)?.text,'归档〈Keep the source〉');
  assert.doesNotMatch(JSON.stringify(items),/请使用|SKILL.md/);
  const visibleSource=async()=> (await bridge.history!.page({readEpoch:request.readEpoch,request:{limit:20}})).messages.find(message=>message.archiveSource?.messageId===accepted.messageId);
  assert.equal((await visibleSource())?.archiveSource?.taskId,taskId);
  const other={...request,operationId:'second-client'};
  assert.deepEqual(await chat('tasks.archiveRequest',other),receipt);
  allowArchive();
  await f.app.idle();
  assert.equal(requestTurns,1);assert.equal(notices,1);
  assert.equal(existsSync(preview),false);
  assert.equal(readFileSync(source,'utf8'),'Editable original');
  assert.equal((await bridge.taskOverview!.list({view:'archived'})).tasks[0]?.id,taskId);
  const processId=f.app.store.db.prepare(`SELECT json_extract(value,'$.messageId') id FROM meta
    WHERE key GLOB 'publicMainNode:v1:*' AND ? IN (SELECT value FROM json_each(meta.value,'$.sourceMessageIds'))`)
    .get((receipt as {messageId:string}).messageId)?.id;
  assert.ok(processId);
  assert.equal(f.app.history.message(String(processId))?.audience,'internal');
  assert.equal((await visibleSource())?.archiveSource?.messageId,accepted.messageId);
  assert.deepEqual(await chat('tasks.archiveRequest',request),receipt);
  assert.deepEqual(await lookup(other),{state:'archived',messageId:accepted.messageId});
 }finally{allowArchive();await f.close();}
});

test('Homer can report a blocker without exposing the internal archive request',async()=>{
 const f=hostFixture();
 try{
  let taskId='';
  const bridge=homerWebBridge(f.app),chat=createWebChat(bridge);
  const explanation='仍在等待合同审批，事项暂未归档。';
  f.setScript(async(main,text)=>{
   if(text.includes('[宿主核验的用户归档请求'))return {status:'completed',text:explanation,messages:[{itemId:'blocked-final',phase:'final_answer',text:explanation}]};
   taskId=(await main.call('task_create',{title:'Wait for the contract',goal:text})).taskId;
   return {status:'completed',text:'Recorded'};
  });
  await f.app.start();
  await f.app.message('Wait for the contract','original');
  await f.app.idle();
  const threadId=f.app.store.meta('mainThread')!;
  await chat('tasks.archiveRequest',{taskId,expectedRevision:f.app.tasks.task(taskId).revision,
    operationId:'blocked',threadId,readEpoch:f.app.webReadEpoch});
  await f.app.idle();
  assert.equal(f.app.tasks.task(taskId).historyState,'visible');
  assert.equal(f.app.history.list(threadId).some(message=>message.audience==='user'&&message.text===explanation),true);
  assert.equal(f.app.history.list(threadId).some(message=>message.text.includes('请使用 $homer-archive-task')),false);
  const history=await bridge.history!.page({readEpoch:f.app.webReadEpoch,request:{limit:20}});
  const reply=history.messages.find(message=>message.text===explanation);
  assert.ok(reply);
  assert.equal(Object.hasOwn(reply,'taskSourceUnresolved'),false);
  assert.doesNotMatch(JSON.stringify(history),/请使用 \$homer-archive-task/);
 }finally{await f.close();}
});

test('the old direct archive preserves the fact notice without a review failure status',async()=>{
 const f=hostFixture();
 try{
  let taskId='',noticeTurns=0;
  const bridge=homerWebBridge(f.app),chat=createWebChat(bridge);
  f.setScript(async(main,text)=>{
   if(text==='Keep this unassigned'){
    taskId=(await main.call('task_create',{title:text,goal:text})).taskId;
   }else if(text.includes('[宿主归档通知]')){
    noticeTurns++;
    assert.equal(main.skills,undefined);
    return {status:'failed',text:''};
   }
   return {status:'completed',text:'Recorded'};
  });
  await f.app.start();
  await f.app.message('Keep this unassigned','original');
  await f.app.idle();
  const request={taskId,expectedRevision:f.app.tasks.task(taskId).revision,operationId:'click',
    threadId:f.app.store.meta('mainThread')!,readEpoch:f.app.webReadEpoch};
  const receipt=await chat('tasks.archive',request);
  assert.equal((receipt as {state:string}).state,'archived');
  await f.app.idle();
  assert.deepEqual(await chat('tasks.archive',request),receipt);
  const archived=(await bridge.taskOverview!.list({view:'archived'})).tasks[0];
  assert.equal(archived?.id,taskId);
  assert.equal(archived?.archiveReviewIssue,undefined);
  assert.equal(noticeTurns,1);
 }finally{await f.close();}
});
