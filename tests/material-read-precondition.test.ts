import {openTaskWorker} from './fixtures/open-task-worker.js';
// Local synthetic Worker sessions exercise attachment reads and exact byte export.
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFileSync,unlinkSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fixture,until} from './fixtures/worker-chat-host.js';

const exactBytes=Buffer.from([0,255,128,13,10,0,42]);

async function setup(){
 const f=fixture();let opened:{taskId:string;runId:string}|undefined;
 try{
  await f.app.start();
  const files=['first.txt','second.bin'].map(filename=>{
   const path=join(f.app.config.workspace,filename);writeFileSync(path,filename==='second.bin'?exactBytes:'Synthetic '+filename);return {path};
  });
  f.setScript(async(main,text)=>{
   if(text==='Inspect files'){
    opened=await openTaskWorker(main,'Inspect only the selected files','Inspect '+files.map(file=>file.path).join(' and '),{workingDirectory:f.app.config.workspace});
   }
   return {status:'completed',text:'Synthetic reply'};
  });
  await f.app.message('Inspect files','inspect-local-files');
  await until(()=>!!opened&&f.app.tasks.run(opened.runId).phase==='executing');
  const peer=f.engines.find(engine=>engine.options.role==='worker')!,run=f.app.tasks.run(opened!.runId);
  return {...f,peer,run,files};
 }catch(error){await f.close();throw error;}
}

test('a missing source fails without changing the running task, and healthy attachment export needs no read checkpoint',async()=>{
 const f=await setup();
 try{
  const [missing,available]=f.files,task=f.app.tasks.task(f.run.taskId);
  unlinkSync(missing!.path);
  await assert.rejects(f.peer.call('stage_file_result',{filename:'missing.txt',path:missing!.path}),/artifact_missing/);
  assert.deepEqual(f.app.tasks.task(task.id),task);
  assert.equal(f.app.tasks.run(f.run.id).status,'running');
  const exportArgs={filename:'actual.bin',path:available!.path};
  const receipt=await f.peer.call('stage_file_result',exportArgs,'exact-export');
  assert.deepEqual(readFileSync(receipt.path),exactBytes);
  assert.equal(receipt.sha256,createHash('sha256').update(exactBytes).digest('hex'));
  assert.deepEqual(await f.peer.call('stage_file_result',exportArgs,'exact-export'),receipt);
  await assert.rejects(f.peer.call('stage_file_result',{...exportArgs,filename:'changed.txt'},'exact-export'),/operation_payload_conflict/);
  writeFileSync(missing!.path,'Replaced original');
  const repaired=await f.peer.call('stage_file_result',{filename:'restored.txt',path:missing!.path});
  assert.equal(readFileSync(repaired.path,'utf8'),'Replaced original');
 }finally{await f.close();}
});

test('the Worker file boundary rejects obsolete writer arguments and cannot export on a stopped turn',async()=>{
 const f=await setup();
 try{
  const [ref]=f.files;
  await assert.rejects(f.peer.call('read_material',{}),/worker_tool_denied/);
  await assert.rejects(f.peer.call('write_markdown',{filename:'old.md',content:'# Synthetic'}),/worker_tool_denied/);
  await assert.rejects(f.peer.call('stage_file_result',{filename:'forged.txt',dataBase64:'dGV4dA=='}),/invalid_tool_arguments/);
  await assert.rejects(f.peer.call('stage_file_result',{filename:'traversal/../bad.txt',...ref}),/artifact_path_denied/);
  assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM operations WHERE kind='write_file' AND state='confirmed'").get()?.n,0);
  assert.ok(await f.app['stopOwnedWorker'](f.run.id));
  await assert.rejects(f.peer.call('stage_file_result',{filename:'late.txt',...ref}),/tool_scope_denied|run_not_live|run_epoch_stale/);
  assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM operations WHERE kind='write_file' AND state='confirmed'").get()?.n,0);
 }finally{await f.close();}
});
