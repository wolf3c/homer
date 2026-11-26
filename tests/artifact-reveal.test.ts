// Exercise actual message and byte checks with a fake Finder dispatcher.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {chmodSync,writeFileSync,unlinkSync,symlinkSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {htmlAttachmentFixture} from './canvas-html-publication-fixture.js';
import {revealAttachmentFile} from '../src/artifact-reveal.js';
import type {BrowserTransport} from '../src/browser-preview.js';
import {createWebServer} from '../src/web-server.js';

test('reveal requires a current message grant and uses only the verified current original',async()=>{
 const f=htmlAttachmentFixture(),calls:string[][]=[];
 const options={platform:'darwin',launch:async(command:string,args:string[])=>{calls.push([command,...args]);}};
 try{
  assert.throws(()=>f.app.revealAttachment({messageId:f.replyId,...f.hidden}),/media_scope_denied/);
  const sent=f.send(),reveal=()=>f.app.revealAttachment(sent);
  for(const selector of [{...sent,messageId:'foreign-message'},{...sent,...f.hidden},{...sent,revision:2}])
   assert.throws(()=>f.app.revealAttachment(selector));
  assert.equal(calls.length,0);
  assert.deepEqual(await revealAttachmentFile(reveal(),options),{target:'source',device:'homer-host'});
  assert.deepEqual(calls,[['/usr/bin/open','-R',f.original]]);
  await assert.rejects(()=>revealAttachmentFile(reveal(),{...options,platform:'linux'}),/artifact_reveal_unsupported/);
  await assert.rejects(()=>revealAttachmentFile(reveal(),{...options,launch:async()=>{throw Error('private path');}}),/artifact_reveal_failed/);
  writeFileSync(f.original,'same name, different version');
  assert.deepEqual(reveal(),{path:f.original,target:'source'});
  unlinkSync(f.original);
  assert.throws(reveal);
  symlinkSync(f.protectedFile,f.original);
  assert.throws(reveal,/artifact_path_denied/);
  const op=f.media.asset(sent).originOperationKey!;
  const update=f.store.db.prepare('UPDATE operations SET detailsJson=? WHERE id=?');
  for(const inputs of [null,[],['invalid'],[{path:f.protectedFile}]]){
   update.run(JSON.stringify({inputs,sources:[null]}),op);
   assert.throws(reveal,/artifact_source_unavailable|artifact_path_denied/);
  }
  update.run(JSON.stringify({inputs:[{path:f.original}],sources:[null]}),op);
  unlinkSync(f.original);
  writeFileSync(f.original,'replacement original');
  unlinkSync(sent.path);
  assert.deepEqual(reveal(),{path:f.original,target:'source'});
  f.history.revokeMessage(f.threadId,sent.messageId);
  assert.throws(reveal,/media_scope_denied/);
  assert.equal(calls.length,1);
 }finally{f.close();}
});

test('HTTP reveal requires same-origin POST, empty body and the exact attachment selector',async()=>{
 const f=htmlAttachmentFixture(),sent=f.send();
 const calls:string[][]=[];
 f.bridge.media!.reveal=async input=>revealAttachmentFile(f.app.revealAttachment(input),{
  platform:'darwin',launch:async(command,args)=>{calls.push([command,...args]);},
 });
 const server=await createWebServer({bridge:f.bridge,port:0});
 try{
  const path=server.url+'/api/media/'+sent.messageId+'/'+sent.assetId+'/'+sent.revision+'/reveal';
  const post=(value:unknown,origin=server.url)=>fetch(path,{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(value)});
  assert.equal((await fetch(path)).status,404);
  assert.equal((await fetch(path,{method:'POST',headers:{'Content-Type':'application/json'},body:'{}'})).status,403);
  assert.equal((await post({},'http://foreign.invalid')).status,403);
  for(const value of [{path:f.protectedFile},{filename:'secret'},[],null])assert.equal((await post(value)).status,409);
  assert.equal(calls.length,0);
  const response=await post({});assert.equal(response.status,200);
  assert.deepEqual(await response.json(),{target:'source',device:'homer-host'});
  assert.deepEqual(calls,[['/usr/bin/open','-R',f.original]]);
  f.history.revokeMessage(f.threadId,sent.messageId);
  assert.equal((await post({})).status,409);
  assert.equal(calls.length,1);
 }finally{await server.close();f.close();}
});

test('desktop Preview reveals only the verified original or the authorized relative resource',async()=>{
 const f=htmlAttachmentFixture();
 const calls:unknown[]=[];
 const token='b'.repeat(64);
 const transport:BrowserTransport=async(_actor,action,input)=>{
  assert.equal(action,'reveal-file');calls.push(input.path);return {requested:true};
 };
 f.app.bindBrowserPreview(transport);
 const server=await createWebServer({bridge:f.bridge,port:0,desktopAccessToken:token});
 try{
  const {messageId,assetId,revision,sha256}=f.send();
  const body={threadId:f.threadId,attachment:{messageId,assetId,revision,sha256}};
  const child=join(dirname(f.original),'child.html');
  writeFileSync(child,'<!doctype html><h1>Relative file</h1>');
  const action=(value:unknown,authorized=true)=>fetch(server.url+'/api/preview/message-file/reveal',{
   method:'POST',headers:{Origin:server.url,'Content-Type':'application/json',...(authorized?{'X-Homer-Desktop-Access':token}:{})},
   body:JSON.stringify(value),
  });
  const expectError=async(value:unknown,error:string)=>{
   const response=await action(value);
   assert.equal(response.status,409);
   assert.deepEqual(await response.json(),{error});
  };
  assert.equal((await action(body,false)).status,401);
  assert.equal((await action(body)).status,200);
  assert.equal((await action({...body,resource:'child.html'})).status,200);
  await expectError({...body,resource:'../runtime/private.txt'},'artifact_path_denied');
  await expectError({...body,attachment:{...body.attachment,sha256:'0'.repeat(64)}},'preview_source_mismatch');
  if(process.platform!=='win32'&&process.getuid?.()!==0){
   chmodSync(f.original,0o000);
   try{assert.equal((await action(body)).status,200);calls.pop();}
   finally{chmodSync(f.original,0o600);}
  }
  const changed=Buffer.from(f.bytes);changed[0]=32;writeFileSync(f.original,changed);
  assert.equal((await action(body)).status,200);
  unlinkSync(f.original);
  await expectError(body,'artifact_missing');
  f.history.revokeMessage(f.threadId,messageId);
  await expectError(body,'media_scope_denied');
  assert.deepEqual(calls,[f.original,child,f.original]);
 }finally{await server.close();f.close();}
});

test('a legacy attachment uses its current original only with direct source evidence',async()=>{
 const f=htmlAttachmentFixture();
 try{
  const sent=f.send(),{messageId,assetId,revision}=sent;
  const input={threadId:f.threadId,messageId,destination:'/api/media/'+[messageId,assetId,revision].join('/')};
  writeFileSync(f.original,'<h1>Current</h1>');
  assert.equal(f.app.readMessageFile(input).bytes.toString(),'<h1>Current</h1>');
  assert.equal((await f.app.messageFileInfo(input)).kind,'local');
  assert.equal((await f.bridge.media!.origin!(sent)).files[0]?.localOriginal,true);
  const stage=f.media.asset(sent).originOperationKey!;
  f.store.db.prepare("UPDATE operations SET detailsJson=json_set(detailsJson,'$.destinations',json('[]')) WHERE id=?").run(stage);
  assert.equal((await f.bridge.media!.origin!(sent)).files[0]?.localOriginal,undefined);
  assert.throws(()=>f.app.readMessageFile(input),/artifact_source_unavailable/);
  assert.deepEqual(Buffer.from(f.app.readAttachment(sent).data,'base64'),f.bytes);
 }finally{f.close();}
});
