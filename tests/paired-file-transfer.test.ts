import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,linkSync,mkdirSync,readdirSync,renameSync,symlinkSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PAIRED_CHUNK_BYTES} from '../src/paired-transfer-contract.js';
import {fixture,until} from './fixtures/worker-chat-host.js';
import {openTaskWorker} from './fixtures/open-task-worker.js';
import {commitSyntheticMessage} from './fixtures/synthetic-message.js';

const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');

test('paired file reads require the visible source, preserve attachment identity, and read visible ordinary managed paths',async()=>{
 const f=fixture();
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!,path=join(f.app.config.workspace,'report.md'),destination=pathToFileURL(path).href;
  const hidden=join(dirname(f.app.config.workspace),'outside.txt');
  writeFileSync(path,'old');writeFileSync(hidden,'outside');
  f.app.history.record('visible',threadId,`[Report](${destination}) [Outside](${pathToFileURL(hidden).href})`);
  f.app.history.record('hidden',threadId,`[Report](${destination})`,'completed',null,'internal');
  f.app.history.record('running',threadId,`[Report](${destination})`,'running');
  const source={threadId,messageId:'visible',destination};
  assert.equal(f.app.readPairedFile(source).identity,'current');
  assert.throws(()=>f.app.readPairedFile({...source,messageId:'hidden'}),/scope|not_found/);
  assert.throws(()=>f.app.readPairedFile({...source,messageId:'running'}),/scope/);
  assert.equal(Buffer.from(f.app.readPairedFile({...source,destination:pathToFileURL(hidden).href}).data,'base64').toString(),'outside');
  f.app.config.nativeCodexHome=join(f.app.config.workspace,'protected-home');
  mkdirSync(f.app.config.nativeCodexHome);
  const protectedPath=join(f.app.config.nativeCodexHome,'protected.txt'),protectedLink=pathToFileURL(protectedPath).href;
  writeFileSync(protectedPath,'protected');
  f.app.history.record('protected',threadId,`[Protected](${protectedLink})`);
  assert.equal(Buffer.from(f.app.readPairedFile({threadId,messageId:'protected',destination:protectedLink}).data,'base64').toString(),'protected');
  assert.throws(()=>f.app.readPairedFile({...source,threadId:'foreign'}),/scope/);
  assert.throws(()=>f.app.readPairedFile({...source,desktopFile:true}),/media_request_invalid/);
  const requestId='paired-original';
  const [ref]=f.app.selectLocalAttachments({threadId,requestId,paths:[path]});
  f.app.submitMessage({requestId,text:'Synthetic original',attachments:[ref!]});
  await f.app.idle();
  const messageId=f.app.history.inputs(threadId,[requestId]).get(requestId)!.id;
  const selector={messageId,assetId:ref!.assetId,revision:ref!.revision};
  writeFileSync(path,'current');
  assert.equal(Buffer.from(f.app.readPairedFile(selector).data,'base64').toString(),'current');
  assert.equal(f.app.readPairedFile(selector).sha256,digest(Buffer.from('current')));
  assert.throws(()=>f.app.readAttachment(selector),/media_local_original_requires_desktop/);
  f.app.history.revokeMessage(threadId,'visible');
  assert.throws(()=>f.app.readPairedFile(source),/scope/);
 }finally{await f.close();}
});

test('a published Worker file outside its task directory opens and saves on a paired device',async()=>{
 const f=fixture(),owner={deviceId:'device-a',connectionId:'first'};
 try{
  const {workspace}=f.app.config,directory=join(dirname(workspace),'report');
  const path=join(directory,'report.html'),destination=pathToFileURL(path).href;
  const markdown=pathToFileURL(join(directory,'report.md')).href;
  const bytes=Buffer.from('<!doctype html><link rel="stylesheet" href="theme.css">');
  const reply=`[Report](${destination}) [Notes](${markdown})`;
  mkdirSync(directory);
  writeFileSync(path,bytes);
  writeFileSync(join(directory,'theme.css'),'body { color: green; }');
  writeFileSync(join(directory,'report.md'),'![Image](pixel.png) ![Parent image](../parent.png)');
  const png=Buffer.from([137,80,78,71,13,10,26,10]);
  for(const image of [join(directory,'pixel.png'),join(directory,'unreferenced.png'),join(dirname(directory),'parent.png')])
   writeFileSync(image,png);
  f.setScript(async(main,input)=>{
   if(input==='Publish the report')await openTaskWorker(main,'Publish the report');
   if(input.includes('"kind":"worker_reply"'))return {status:'completed',text:reply,messages:[{itemId:'published',phase:'final_answer',text:reply}]};
   return {status:'completed',text:'',messages:[]};
  });
  await f.app.start();
  await f.app.message('Publish the report','publish-paired-file');
  const worker=()=>f.engines.find(engine=>engine.options.role==='worker'&&engine.finish);
  await until(()=>!!worker());
  worker()!.finish!({status:'completed',text:reply});
  await f.app.idle();
  const threadId=f.app.store.meta('mainThread')!;
  const message=f.app.history.list(threadId).find(entry=>entry.audience==='user'&&entry.text===reply)!;
  assert.ok(message.operationKey?.startsWith('worker-final:'));
  assert.equal(f.app.tasks.version(message.taskId!,message.taskVersion!).workingDirectory,workspace);
  const source={threadId,messageId:message.id,destination},readEpoch=f.app.webReadEpoch;
  assert.deepEqual(f.app.readMessageFile(source,true).bytes,bytes);
  assert.deepEqual(Buffer.from(f.app.readPairedFile(source).data,'base64'),bytes);
  const resource=f.app.readPairedFile({...source,readEpoch,resource:'theme.css'});
  assert.equal(Buffer.from(resource.data,'base64').toString(),'body { color: green; }');
  assert.equal(f.app.readPairedFile({...source,destination:markdown,resource:'pixel.png'}).mime,'image/png');
  assert.equal(f.app.readPairedFile({...source,destination:markdown,resource:'../parent.png'}).mime,'image/png');
  assert.throws(()=>f.app.readPairedFile({...source,destination:markdown,resource:'unreferenced.png'}),/artifact_path_denied/);

  const id=randomUUID();
  const hard=join(directory,'report-hard.html');
  linkSync(path,hard);
  f.app.history.record('aliased-report',threadId,`[Report](${pathToFileURL(hard).href})`);
  const hardSource={...source,messageId:'aliased-report',destination:pathToFileURL(hard).href};
  f.app.pairedTransfer(owner,{action:'download',id,source:hardSource});
  const part=f.app.pairedTransfer(owner,{action:'chunk',id,offset:0});
  assert.deepEqual(Buffer.from((part as {data:string}).data,'base64'),bytes);
  assert.deepEqual(f.app.pairedTransfer(owner,{action:'finish',id}),{sha256:digest(bytes)});
  f.app.pairedTransfer(owner,{action:'download',id,source});
  f.app.history.revokeMessage(threadId,message.id);
  assert.throws(()=>f.app.readPairedFile(source),/scope/);
  assert.throws(()=>f.app.pairedTransfer(owner,{action:'chunk',id,offset:0}),/scope/);
 }finally{await f.close();}
});

test('paired HTML resources reuse desktop type and directory checks under mobile file scope',async()=>{
 const f=fixture();
 try{
  await f.app.start();
  const {workspace}=f.app.config,threadId=f.app.store.meta('mainThread')!;
  const readEpoch=f.app.webReadEpoch;
  const directory=join(workspace,'html'),path=join(directory,'report.html');
  const destination=pathToFileURL(path).href,source={threadId,messageId:'html-source',destination,readEpoch};
  mkdirSync(join(directory,'styles'),{recursive:true});
  writeFileSync(path,'<!doctype html><link rel="stylesheet" href="styles/report.css">');
  f.app.history.record(source.messageId,threadId,`[Report](${destination})`);
  const resources=[
   ['styles/report.css','@import "../theme.css";','text/css'],
   ['styles/../theme.css','body { color: green; }','text/css'],
   ['script.js','document.title = "Synthetic";','application/javascript'],
   ['font.woff2',Buffer.from([0x77,0x4f,0x46,0x32,0x00]),'application/octet-stream'],
   ['pixel.png',Buffer.from([137,80,78,71,13,10,26,10]),'image/png'],
  ] as const;
  for(const [resource,bytes,mime] of resources){
   writeFileSync(join(directory,resource),bytes);
   const result=f.app.readPairedFile({...source,resource});
   const desktop=f.app.readMessageFile({...source,resource});
   assert.equal(result.mime,mime);
   assert.equal(result.mime,desktop.mime);
   assert.deepEqual(Buffer.from(result.data,'base64'),desktop.bytes);
  }
  assert.throws(()=>f.app.readPairedFile({...source,readEpoch:undefined,resource:'theme.css'}),/history_epoch_changed/);
  assert.throws(()=>f.app.readPairedFile({...source,readEpoch:'stale'}),/history_epoch_changed/);
  writeFileSync(join(workspace,'outside.css'),'outside');
  writeFileSync(join(directory,'unsupported.json'),'{}');
  writeFileSync(join(directory,'large.css'),Buffer.alloc(13*1024*1024,0x61));
  linkSync(join(directory,'script.js'),join(directory,'hard.js'));
  if(process.platform!=='win32'){
   symlinkSync(join(directory,'theme.css'),join(directory,'inside.css'));
   assert.equal(Buffer.from(f.app.readPairedFile({...source,resource:'inside.css'}).data,'base64').toString(),'body { color: green; }');
   symlinkSync(join(workspace,'outside.css'),join(directory,'symbolic.css'));
   assert.throws(()=>f.app.readPairedFile({...source,resource:'symbolic.css'}),/artifact_path_denied/);
  }
  f.app.config.nativeCodexHome=join(directory,'protected');
  mkdirSync(f.app.config.nativeCodexHome);
  writeFileSync(join(f.app.config.nativeCodexHome,'protected.css'),'protected');
  for(const resource of ['../outside.css','%2e%2e/outside.css'])
   assert.throws(()=>f.app.readPairedFile({...source,resource}),/artifact_path_denied/);
  assert.equal(Buffer.from(f.app.readPairedFile({...source,resource:'protected/protected.css'}).data,'base64').toString(),'protected');
  for(const resource of ['/theme.css','https://example.invalid/theme.css'])
   assert.throws(()=>f.app.readPairedFile({...source,resource}),/media_request_invalid/);
  assert.equal(Buffer.from(f.app.readPairedFile({...source,resource:'hard.js'}).data,'base64').toString(),'document.title = "Synthetic";');
  assert.throws(()=>f.app.readPairedFile({...source,resource:'unsupported.json'}),/media_preview_unavailable/);
  assert.throws(()=>f.app.readPairedFile({...source,resource:'large.css'}),/mobile_packet_size_limit/);

  const requestId='paired-html', [ref]=f.app.selectLocalAttachments({threadId,requestId,paths:[path]});
  f.app.submitMessage({requestId,text:'HTML attachment',attachments:[ref!]});
  await f.app.idle();
  const messageId=f.app.history.inputs(threadId,[requestId]).get(requestId)!.id;
  const attachment={messageId,readEpoch,assetId:ref!.assetId,revision:ref!.revision,resource:'theme.css'};
  assert.equal(Buffer.from(f.app.readPairedFile(attachment).data,'base64').toString(),'body { color: green; }');
  assert.throws(()=>f.app.readPairedFile({...attachment,revision:attachment.revision+1}),/media_scope_denied/);
  const fixedHtml='<!doctype html><title>Fixed version</title>';
  const fixed=commitSyntheticMessage(f.app,threadId,'Fixed HTML',[{filename:'report.html',mime:'text/html',content:fixedHtml}]);
  const fixedRef={messageId:fixed.messageId,readEpoch,...fixed.attachments[0]!};
  assert.throws(()=>f.app.readPairedFile({...fixedRef,resource:'theme.css'}),/media_request_invalid/);
  // Historical stages may carry a verified desktop original path separately from the stored bytes.
  f.app.store.db.prepare("UPDATE operations SET detailsJson=json_set(detailsJson, '$.inputs', json(?)) WHERE id=?")
   .run(JSON.stringify([{path}]),f.app.media.asset(fixedRef).originOperationKey);
  assert.equal(Buffer.from(f.app.readPairedFile(fixedRef).data,'base64').toString(),fixedHtml);
  assert.equal(Buffer.from(f.app.readPairedFile({...fixedRef,resource:'theme.css'}).data,'base64').toString(),'body { color: green; }');
  f.app.history.revokeMessage(threadId,fixed.messageId);
  assert.throws(()=>f.app.readPairedFile({...fixedRef,resource:'theme.css'}),/scope/);
  f.app.history.revokeMessage(threadId,source.messageId);
  assert.throws(()=>f.app.readPairedFile({...source,resource:'theme.css'}),/scope/);
 }finally{await f.close();}
});

test('paired downloads bind to device and RTC connection and recheck source on every segment',async()=>{
 const f=fixture(),deviceId='device-a',owner={deviceId,connectionId:'first'};
 const other={deviceId,connectionId:'other'},id=randomUUID();
 const call=(action:string,fields={},connection=owner)=>f.app.pairedTransfer(connection,{action,...(action==='receipt'?{}:{id}),...fields}) as any;
 try{
  await f.app.start();
  const bytes=Buffer.alloc(13*1024*1024+31,0x61),threadId=f.app.store.meta('mainThread')!;
  const path=join(f.app.config.workspace,'hash.txt'),destination=pathToFileURL(path).href;
  writeFileSync(path,bytes);
  const messageId='download-message',source={threadId,messageId,destination};
  f.app.history.record(messageId,threadId,`[Download](${destination})`);
  assert.throws(()=>f.app.readPairedFile(source),/mobile_packet_size_limit/);
  const open=call('download',{source});
  assert.deepEqual({name:open.filename,size:open.size},{name:'hash.txt',size:bytes.length});
  assert.throws(()=>call('chunk',{offset:0},other),/mobile_file_transfer_lost/);
  assert.throws(()=>call('download',{source},other),/mobile_file_busy/);
  const hash=createHash('sha256');
  for(let offset=0;offset<bytes.length;offset+=PAIRED_CHUNK_BYTES){
   const part=call('chunk',{offset});
   assert.equal(part.offset,offset);
   hash.update(Buffer.from(part.data,'base64'));
  }
  assert.equal(hash.digest('hex'),digest(bytes));
  assert.equal(call('finish').sha256,digest(bytes));
  call('download',{source});call('chunk',{offset:0});
  writeFileSync(path,Buffer.alloc(bytes.length,0x62));
  assert.throws(()=>call('chunk',{offset:PAIRED_CHUNK_BYTES}),/artifact_changed/);
  call('download',{source});
  f.app.history.revokeMessage(threadId,messageId);
  assert.throws(()=>call('chunk',{offset:0}),/scope/);
  assert.throws(()=>call('finish'),/mobile_file_transfer_lost/);
 }finally{await f.close();}
});

test('paired upload promotes only the complete file and recovers a missing completion reply by original upload ID',async()=>{
 const f=fixture(),owner={deviceId:'device-a',connectionId:'first'},id=randomUUID();
 const bytes=Buffer.alloc(9*1024*1024+17,0x63),sha256=digest(bytes);
 const call=(action:string,fields={},connection=owner)=>f.app.pairedTransfer(connection,{action,...(action==='receipt'?{}:{id}),...fields}) as any;
 try{
  await f.app.start();
  const scope={threadId:f.app.store.meta('mainThread')!,requestId:'incoming',uploadId:'upload-paired'};
  const media=join(f.app.config.runtime,'media');
  call('upload',{...scope,filename:'原始文件.bin',size:bytes.length});
  assert.equal(call('receipt',scope).state,'unconfirmed');
  assert.throws(()=>call('chunk',{offset:1,data:'wrong'}),/mobile_file_offset/);
  assert.deepEqual(readdirSync(media),[]);
  call('upload',{...scope,filename:'原始文件.bin',size:bytes.length});
  for(let offset=0;offset<bytes.length;offset+=PAIRED_CHUNK_BYTES){
   const chunk=bytes.subarray(offset,offset+PAIRED_CHUNK_BYTES);
   assert.equal(call('chunk',{offset,data:chunk.toString('base64')}).offset,offset+chunk.length);
  }
  assert.equal(call('receipt',scope).state,'unconfirmed');
  call('finish'); // Simulate losing the first reply.
  call('close'); // Cancellation racing after commit does not remove the file.
  await f.restart();
  const recovered=call('receipt',scope,{...owner,connectionId:'retry'});
  assert.equal(recovered.sha256,sha256);
  assert.equal(recovered.filename,'原始文件.bin');
  assert.equal(recovered.size,bytes.length);
  assert.equal(readdirSync(media).length,1);
  assert.throws(()=>call('receipt',{...scope,requestId:'another-draft'}),/web_upload_conflict/);
  f.app.submitMessage({requestId:scope.requestId,text:'Use received file',attachments:[recovered]});
  await f.app.idle();
  const messageId=f.app.history.inputs(scope.threadId,[scope.requestId]).get(scope.requestId)!.id;
  const selector={messageId,assetId:recovered.assetId,revision:recovered.revision};
  assert.equal(f.app.readPairedFile(selector).identity,'fixed');
  assert.equal(f.app.readPairedFile(selector).sha256,sha256);
  assert.equal(Buffer.from(f.app.readAttachment(selector).data,'base64').equals(bytes),true);
  const partial={...scope,requestId:'cancelled-draft',uploadId:'cancelled-upload'};
  call('upload',{...partial,filename:'cancelled.bin',size:bytes.length});
  f.app.closePairedTransfers(owner);
  assert.equal(readdirSync(media).length,1);
  assert.equal(call('receipt',partial).state,'unconfirmed');
 }finally{await f.close();}
});

test('startup recovers a staged upload interrupted between filesystem publish and ready receipt',async()=>{
 const f=fixture();
 try{
  await f.app.start();
  const scope={threadId:f.app.store.meta('mainThread')!,requestId:'crashed-draft',uploadId:'crashed-upload'};
  const ref=f.app.media.webIntent({...scope,kind:'file',hash:'a'.repeat(64),filename:'crashed.bin'});
  f.app.store.db.prepare("UPDATE media_assets SET error='media_web_transfer_pending' WHERE id=?").run(ref.assetId);
  const directory=join(f.app.config.runtime,'media'),partial=join(directory,'paired-'+randomUUID()+'.part');
  const unpublished=join(directory,ref.assetId);
  writeFileSync(partial,'abandoned temp');
  renameSync(partial,unpublished);
  writeFileSync(partial,'another abandoned temp');
  await f.restart();
  assert.equal(existsSync(unpublished),false);
  assert.equal(existsSync(partial),false);
  assert.equal(f.app.media.pairedUploadReceipt(scope),undefined);
 }finally{await f.close();}
});
