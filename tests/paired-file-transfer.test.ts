import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash,randomUUID} from 'node:crypto';
import {existsSync,mkdirSync,readdirSync,renameSync,writeFileSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {PAIRED_CHUNK_BYTES} from '../src/paired-transfer-contract.js';
import {fixture} from './fixtures/worker-chat-host.js';

const digest=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');

test('paired file reads require the visible source, preserve attachment identity, and respect managed paths',async()=>{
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
  assert.throws(()=>f.app.readPairedFile({...source,destination:pathToFileURL(hidden).href}),/artifact_path_denied/);
  f.app.config.nativeCodexHome=join(f.app.config.workspace,'protected-home');
  mkdirSync(f.app.config.nativeCodexHome);
  const protectedPath=join(f.app.config.nativeCodexHome,'protected.txt'),protectedLink=pathToFileURL(protectedPath).href;
  writeFileSync(protectedPath,'protected');
  f.app.history.record('protected',threadId,`[Protected](${protectedLink})`);
  assert.throws(()=>f.app.readPairedFile({threadId,messageId:'protected',destination:protectedLink}),/artifact_path_denied/);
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
