// Real Homer attachment routing and transactions with local synthetic engines.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {dirname,join} from 'node:path';
import {existsSync,readFileSync,writeFileSync} from 'node:fs';
import {fixture,until} from './fixtures/worker-chat-host.js';

function upload(f:ReturnType<typeof fixture>,requestId:string){
 const ref=f.app.media.intent(requestId,'web:'+f.app.store.meta('mainThread'),'file','selected.txt');
 f.app.media.store(ref,Buffer.from('Synthetic source'),'text/plain');
 return ref;
}
function state(f:ReturnType<typeof fixture>){
 const db=f.app.store.db;
 return Object.fromEntries(['tasks','task_versions','runs','agent_messages'].map(table=>[table,db.prepare('SELECT count(*) n FROM '+table).get()!.n]));
}
function running(f:ReturnType<typeof fixture>,workerId:string){
 const run=f.app.tasks.runs().find(run=>run.workerId===workerId&&run.phase==='executing');
 return run&&f.app['workers'].get(run.id);
}
type Opened={taskId:string;workerId:string;runId:string;operationKey:string};

test('Worker attachment input rejects malformed selectors and foreign sources before opening a Worker',async()=>{
 const f=fixture();let checked=false;
 try{
  await f.app.start();
  const requestId='selected-input',ref=upload(f,requestId),other=upload(f,'foreign-unsubmitted-input');
  f.setScript(async(main,text)=>{
   if(text.includes('Inspect the source')){
    const {taskId}=await main.call('task_create',{title:"Inspect",goal:"Inspect"});
    const before=state(f);
    for(const invalid of [{assetId:ref.assetId},{...ref,revision:'1'},{...ref,revision:0},{...ref,path:'/tmp/synthetic'}])
     await assert.rejects(main.call('worker_open',{taskId,attachments:[invalid]}),/invalid_tool_arguments|invalid_attachment/);
    for(const unavailable of [{...ref,revision:2},other])
     await assert.rejects(main.call('worker_open',{taskId,attachments:[unavailable]}),/invalid_tool_arguments/);
    assert.deepEqual(state(f),before);checked=true;
   }
   return {status:'completed',text:'Synthetic reply'};
  });
  f.app.submitMessage({requestId,text:'Inspect the source',attachments:[ref]});
  await f.app.message('Barrier','selection-barrier');assert.ok(checked);
 }finally{await f.close();}
});

for(const scope of ['attachment','source message'] as const)test('Worker attachment reads and export receipts after revoking the '+scope,async()=>{
 const f=fixture();let selected:Opened|undefined,other:Opened|undefined;
 try{
  await f.app.start();
  const requestId='selected-worker-source',ref=upload(f,requestId);
  f.setScript(async(main,text)=>{
   if(text.includes('Inspect the source')){
    const {taskId}=await main.call('task_create',{title:"Inspect selected source",goal:"Inspect selected source"});
    selected=await main.call('worker_open',{taskId,message:'Read '+f.app.media.originalPath(ref)});
    other=await main.call('worker_open',{taskId:selected!.taskId,message:'Check a separate issue'});
   }
   return {status:'completed',text:'Synthetic reply'};
  });
  f.app.submitMessage({requestId,text:'Inspect the source',attachments:[ref]});
  await until(()=>!!selected&&!!other&&!!running(f,selected.workerId)&&!!running(f,other.workerId));
  const receiver=running(f,selected!.workerId)!;
  const path=f.app.media.originalPath(ref);
  const task=f.app.tasks.task(selected!.taskId),source=f.app.history.list(f.app.store.meta('mainThread')!).find(message=>message.role==='user'&&message.requestId===requestId)!;
  const move=f.app.store.db.prepare('UPDATE media_assets SET requestId=? WHERE id=?');
  move.run('foreign-source',ref.assetId);
  assert.throws(()=>f.app.readAttachment({...ref,messageId:source.id}),/media_scope_denied/);
  move.run(requestId,ref.assetId);
  const peer=f.engines.find(engine=>engine.threadId===receiver.engine.threadId)!;
  const exportArgs={path,filename:'a'.repeat(160)+'.txt'},exported=await peer.call('stage_file_result',exportArgs,'retained-export');
  const operation=f.app.tasks.operation(exported.operationKey);
  assert.equal(operation.state,'confirmed');
  if(scope==='attachment')f.app.media.revoke(requestId);
  else assert.ok(f.app.history.revokeMessage(source.threadId,source.id));
  const denied=/^Error: media_scope_denied$/;
  await assert.rejects(peer.call('stage_file_result',{path,filename:'revoked.txt'}),denied);
  assert.deepEqual(await peer.call('stage_file_result',exportArgs,'retained-export'),exported);
  assert.equal(existsSync(join(dirname(exported.path),'revoked.txt')),false);
  assert.deepEqual(f.app.tasks.operation(exported.operationKey),operation);
  assert.equal(readFileSync(exported.path,'utf8'),'Synthetic source');
  assert.deepEqual(f.app.tasks.task(task.id),task);
  assert.equal(f.app.tasks.run(selected!.runId).status,'running');
 }finally{await f.close();}
});

test('an exact accepted Worker receipt survives revocation, but a missing receipt stays uncertain',async()=>{
 const f=fixture();let checked=false;
 try{
  await f.app.start();
  const requestId='selected-receipt-source',ref=upload(f,requestId);
  f.setScript(async(main,text)=>{
   if(text.includes('Inspect the source')){
    const {taskId}=await main.call('task_create',{title:'Selected source',goal:'Inspect selected source'});
    const args={taskId,message:'Read '+f.app.media.originalPath(ref)};
    const accepted=await main.call('worker_open',args,'selected-receipt'),before=state(f);
    f.app.media.revoke(requestId);
    assert.deepEqual(await main.call('worker_open',args,'selected-receipt'),accepted);
    assert.deepEqual(state(f),before);
    await assert.rejects(main.call('worker_open',{...args,message:'Different scope'},'selected-receipt'),/operation_payload_conflict/);
    f.app.store.db.prepare('UPDATE operations SET responseJson=NULL WHERE id=?').run(accepted.operationKey);
    await assert.rejects(main.call('worker_open',args,'selected-receipt'),/operation_uncertain/);
    assert.deepEqual(state(f),before);checked=true;
   }
   return {status:'completed',text:'Synthetic reply'};
  });
  f.app.submitMessage({requestId,text:'Inspect the source',attachments:[ref]});
  await f.app.message('Barrier','selected-receipt-barrier');assert.ok(checked);
 }finally{await f.close();}
});

test('a Worker message commit failure rolls back the Worker and releases only its staged snapshot',async()=>{
 const f=fixture();let checked=false;
 try{
  await f.app.start();
  const path=join(f.app.config.workspace,'selected.txt');writeFileSync(path,'Synthetic local file');
  f.setScript(async(main,text)=>{
   if(text.includes('Inspect the source')){
    const {taskId}=await main.call('task_create',{title:"Inspect",goal:"Inspect"});
    const db=f.app.store.db,before=state(f);
    db.exec("CREATE TEMP TRIGGER reject_worker_input BEFORE INSERT ON agent_messages WHEN NEW.kind='worker_input' BEGIN SELECT RAISE(ABORT,'synthetic_worker_commit_abort'); END");
    try{await assert.rejects(main.call('worker_open',{taskId,message:'Read '+path}),/synthetic_worker_commit_abort/);}
    finally{db.exec('DROP TRIGGER reject_worker_input');}
    assert.deepEqual(state(f),before);
    assert.equal(db.prepare("SELECT 1 FROM operations WHERE kind='attachment_stage'").get(),undefined);
    assert.equal(readFileSync(path,'utf8'),'Synthetic local file');
    const corrected=await main.call('worker_open',{taskId,message:'Read '+path});
    assert.ok(corrected.taskId);
    assert.equal(db.prepare("SELECT count(*) n FROM operations WHERE kind='worker_open'").get()?.n,1);
    checked=true;
   }
   return {status:'completed',text:'Synthetic reply'};
  });
  await f.app.message('Inspect the source','worker-commit-abort');
  await until(()=>checked);
 }finally{await f.close();}
});
