import {test} from 'node:test';import assert from 'node:assert/strict';
import {join} from 'node:path';
import {chatFixture} from './task-chat-fixture.js';import {homerWebBridge} from '../src/web-homer.js';import {Homer} from '../src/service.js';
import {WorkerInteractions} from '../src/worker-interactions.js';
import {MediaStore,type AttachmentRef} from '../src/media-store.js';
function setup(){
 const f=chatFixture(),media=new MediaStore(f.store.db,join(f.dir,'media'));
 const host=Object.assign(Object.create(Homer.prototype),f,{media,interactions:new WorkerInteractions(f.store.db),registerWebSurface(){}}) as Homer;
 const send=(taskId:string,text:string,attachments:AttachmentRef[]=[])=>f.store.transaction(()=>{
  const operationKey='send:'+taskId;
  const id=f.history.commitAssistant({threadId:'thread:main',taskId,taskVersion:1,text,attachments,operationKey});
  return id;
 });
 return {f,media,send,bridge:homerWebBridge(host)};
}
test('exact task source and committed text are readable without unbounded history or file grants',async()=>{
 const {f,send,bridge}=setup();try{
  const task=f.create();f.history.list=()=>{throw Error('unbounded_history_forbidden');};const original=f.store.db.prepare("SELECT id FROM conversation_messages WHERE role='user'").get()!;
  const overview=bridge.taskOverview!,before=await overview.summary!(task.taskId);
  assert.equal(before.requirements?.[0]?.sourceMessageId,original.id);
  assert.equal(before.requirements?.[0]?.threadId,'thread:main');
  assert.equal((await overview.origin!(task.taskId,String(original.id))).message.text,'Investigate without edits');
  const messageId=send(task.taskId,'合成纯文字答复'),out=await overview.origin!(task.taskId,messageId);
  assert.equal(out.message.id,messageId);assert.equal(out.message.text,'合成纯文字答复');assert.deepEqual(out.files,[]);
  assert.deepEqual((await overview.summary!(task.taskId)).artifacts,[]);
  const neighbor=f.history.add('thread:main','邻居不可泄漏');
  await assert.rejects(()=>overview.origin!(task.taskId,neighbor),/task_origin_not_found/);
  await assert.rejects(()=>overview.origin!('wrong-task',messageId),/task_origin_not_found/);
  assert.ok(f.history.revokeMessage('thread:main',messageId));
  await assert.rejects(()=>overview.origin!(task.taskId,messageId),/task_origin_not_found/);
 }finally{f.close();}
});
test('file origins retain exact message authorization and reject unattached, revoked and unrelated files',async()=>{
 const {f,media,send,bridge}=setup();try{
  const {taskId}=f.create(),overview=bridge.taskOverview!,access=bridge.media!;
  const ref=media.snapshot('stage',{filename:'readability.md',kind:'file',mime:'text/markdown',bytes:Buffer.from('# Synthetic file')});
  const sibling=media.snapshot('stage',{filename:'unattached.md',kind:'file',mime:'text/markdown',bytes:Buffer.from('# Private file')});
  assert.deepEqual((await overview.summary!(taskId)).artifacts,[]);
  await assert.rejects(()=>access.read({messageId:'unrelated',...ref}),/media_scope_denied/);
  const messageId=send(taskId,'合成文件答复',[ref]),selector={messageId,...ref};
  const projected=(await overview.summary!(taskId)).artifacts!;
  assert.equal(projected.length,1);
  assert.deepEqual((await overview.origin!(taskId,messageId)).files,projected);
  assert.deepEqual((await access.origin!(selector)).files,projected);
  assert.deepEqual((await overview.detail(taskId)).artifacts,projected);
  const file=await access.read(selector);
  assert.equal(file.filename,'readability.md');assert.equal(Buffer.from(file.data,'base64').toString(),'# Synthetic file');
  await assert.rejects(()=>access.read({messageId,...sibling}),/media_scope_denied/);
  assert.ok(f.history.revokeMessage('thread:main',messageId));
  assert.deepEqual((await overview.summary!(taskId)).artifacts,[]);
  await assert.rejects(()=>access.read(selector),/media_scope_denied/);
 }finally{f.close();}
});

test('archived history includes both registration and later delegation, scoped to their original messages',async()=>{
 const {f,bridge}=setup();try{
  const {taskId}=f.tasks.createTask(f.actor,{operationId:'register',goal:'Record this for later'});
  const requestId='source:start',later=f.source(requestId,'Start work on the registered task');
  const actor={...f.actor,sourceRequestId:requestId,inputMessageId:later.messageId,turnId:'turn:'+requestId};
  const worker=f.tasks.workerOpen(actor,{operationId:'dispatch',taskId});
  const run=f.start(worker.workerId),reply=f.tasks.endSegment(run.id,run.epoch,{status:'completed',text:'Done'},true)!;
  f.consumeMain(reply.messageId);
  const archived=f.tasks.archiveHistory(actor,{operationId:'archive',taskId,expectedRevision:f.tasks.task(taskId).revision},true);
  assert.equal(archived.state,'archived');
  const overview=bridge.taskOverview!,messages=(await overview.detail(taskId)).publicMessages!;
  assert.deepEqual(messages.map(row=>row.excerpt),['Start work on the registered task','Investigate without edits']);
  assert.equal((await overview.origin!(taskId,messages[0]!.id)).message.requestId,requestId);
  f.history.revokeMessage('thread:main',messages[0]!.id);
  assert.equal((await overview.detail(taskId)).publicMessages!.length,1);
  await assert.rejects(()=>overview.origin!(taskId,messages[0]!.id),/task_origin_not_found/);
 }finally{f.close();}
});

test('a request reply retains its legacy task version and stays outside task subscription pages',()=>{
 const {f}=setup();
 try{
  const task=f.create();
  const [reply,formal]=f.store.transaction(()=>{
   const direct=Array.from({length:65},(_,index)=>f.history.commitAssistant({threadId:'thread:main',requestId:'source:test',
    taskId:task.taskId,taskVersion:1,text:'direct reply',operationKey:'direct-synthetic:'+index}));
   const publication=f.history.commitAssistant({threadId:'thread:main',taskId:task.taskId,taskVersion:1,text:'formal delivery',operationKey:'formal'});
   f.store.db.prepare(`INSERT INTO operations(id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson)
     VALUES('formal','host','user-messages','formal','send_user_message','test','confirmed','{}')`).run();
   return [direct[0]!,publication];
  });
  assert.equal(f.history.message(reply)?.taskVersion,1);
  const host=Object.assign(Object.create(Homer.prototype),f) as Homer;
  const page=host.listCommittedMessages({taskId:task.taskId});
  assert.deepEqual(page.items.map(item=>item.messageId),[formal]);
  assert.equal(page.after,null);
 }finally{f.close();}
});

test('late operation confirmation links only the original user and the process that consumed its turn',()=>{
 const {f}=setup();
 try{
  const process=f.store.db.prepare('SELECT replyId FROM conversation_inputs WHERE requestId=?').get('source:test')!;
  for(const id of ['source-node','neighbor-node'])f.history.record(id,'thread:main','Synthetic answer');
  const turn='turn:source:test';
  for(const [id,turnIds] of [['source-node',[turn]],['neighbor-node',['neighbor-turn']]] as const)
   f.store.setMeta('publicMainNode:v1:'+id,JSON.stringify({id,messageId:id,threadId:'thread:main',
    sourceKind:'user',replyMessageId:process.replyId,sourceMessageIds:[f.actor.inputMessageId],turnIds}));
  f.actor.mainProcessId='source-node';
  const task=f.create();
  const rows=f.store.db.prepare(`SELECT m.role,m.id FROM conversation_message_tasks r
   JOIN conversation_messages m ON m.id=r.messageId WHERE r.taskId=? ORDER BY m.rowid`).all(task.taskId);
  assert.deepEqual(rows.map(row=>row.role),['user','assistant']);
  assert.equal(rows[1]?.id,'source-node');
 }finally{f.close();}
});
