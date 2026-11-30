import {readTestConversation} from './fixtures/read-test-conversation.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import {unlinkSync,writeFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {commitSyntheticMessage} from './fixtures/synthetic-message.js';
import {fixture} from './fixtures/worker-chat-host.js';

test('a native final retains its current file link without creating an attachment across restart',async()=>{
  const f=fixture();
  const path=join(f.app.config.workspace,'note.txt');
  const final=`Original reply. [Selected file](<${pathToFileURL(path).href}>)`;
  writeFileSync(path,'selected bytes');
  let replyId='',turns=0;
  try{
    f.setScript(async main=>{
      turns++;
      const commentary='Progress before the reply';
      const messages=[{itemId:'progress',phase:'commentary',text:commentary},{itemId:'final',phase:'final_answer',text:final}];
      for(const item of messages)main.emit('agentMessage',{threadId:main.threadId,turnId:main.turnId,...item,completed:true});
      assert.equal(f.app.history.message(replyId)?.status,'running');
      assert.equal(f.app.readCommittedMessage(replyId,{requestId:'original-input'}),undefined);
      assert.equal(f.app.history.message(replyId)?.attachments,undefined);
      return {status:'completed',text:commentary+'\n\n'+final,messages};
    });
    await f.app.start();
    const threadId=f.app.store.meta('mainThread')!;
    const input={requestId:'original-input',text:'Reply with the selected file'};
    replyId=f.app.submitMessage(input).replyId;
    await f.app.idle();
    const message=f.app.history.message(replyId)!;
    assert.equal(message.text,final);
    assert.equal(message.requestId,input.requestId);
    assert.equal(message.attachments,undefined);
    assert.match(JSON.stringify(readTestConversation(f.app)),/Progress before the reply/);
    const replyOrder=(messages:readonly {requestId?:string|null;id:string;role:string;process?:unknown}[])=>messages
      .filter(message=>message.requestId==='original-input')
      .map(message=>message.role==='user'?'user':message.process?'process':message.id);
    const visible=f.app.webHistoryPages().read(threadId,{}).messages;
    assert.deepEqual(replyOrder(visible),['user','process',replyId]);
    assert.equal(visible.some(row=>row.process?.items.some(item=>item.kind==='commentary'&&item.phase==='final_answer')),false);
    const selector={threadId,messageId:replyId,destination:pathToFileURL(path).href};
    writeFileSync(path,'current bytes');
    await f.restart();
    const restarted=f.app.webHistoryPages().read(threadId,{}).messages;
    assert.deepEqual(replyOrder(restarted),['user','process',replyId]);
    assert.equal(restarted.some(row=>row.process?.items.some(item=>item.kind==='commentary'&&item.phase==='final_answer')),false);
    assert.equal(f.app.history.message(replyId)!.text,final);
    assert.match(await f.app.message(input.text,input.requestId),/^重复请求的历史回执/);
    assert.equal(turns,1);
    assert.equal(f.app.readMessageFile(selector).bytes.toString(),'current bytes');
    assert.equal(Buffer.from(f.app.readPairedFile(selector).data,'base64').toString(),'current bytes');
    unlinkSync(path);
    assert.throws(()=>f.app.readMessageFile(selector),/artifact_missing/);
    f.app.history.revokeMessage(threadId,replyId);
    assert.throws(()=>f.app.readMessageFile(selector),/message_file_scope_denied/);
  }finally{await f.close();}
});

test('confirmed historical replies retain their exact attachment grants across restart',async()=>{
  const f=fixture();
  try{
    await f.app.start();
    const threadId=f.app.store.meta('mainThread')!;
    const requestId='historical-request';
    const {replyId}=f.app.history.accept(threadId,{requestId,text:'Historical request'});
    const {messageId,attachments}=commitSyntheticMessage(f.app,threadId,'Historical reply',[{filename:'historical.txt',content:'Historical bytes'}],requestId);
    const additional=commitSyntheticMessage(f.app,threadId,'Additional historical reply',[],requestId).messageId;
    assert.equal(messageId,replyId);
    await f.restart();
    assert.deepEqual(f.app.webHistoryPages().read(threadId,{}).messages.filter(message=>message.requestId===requestId).map(message=>message.text),
      ['Historical request','Historical reply','Additional historical reply']);
    assert.equal(f.app.readCommittedMessage(messageId,{requestId})?.text,'Historical reply');
    assert.equal(f.app.readCommittedMessage(additional,{requestId})?.text,'Additional historical reply');
    assert.equal(Buffer.from(f.app.readAttachment({messageId,...attachments[0]!}).data,'base64').toString(),'Historical bytes');
    assert.throws(()=>f.app.readAttachment({messageId:additional,...attachments[0]!}),/media_scope_denied/);
  }finally{await f.close();}
});

test('a native final commit rollback abandons the file stage and leaves no publishable reply',async()=>{
  const f=fixture();
  try{
    await f.app.start();
    const threadId=f.app.store.meta('mainThread')!;
    const {messageId,attachments}=commitSyntheticMessage(f.app,threadId,'Previously attached',
      [{filename:'note.txt',content:'Only one copy'}]);
    const {assetId,revision}=attachments[0]!;
    const text=`Only one reply. [File](/api/media/${messageId}/${assetId}/${revision})`;
    f.setScript(async()=>({status:'completed',text,messages:[{itemId:'answer',phase:'final_answer',text}]}));
    const db=f.app.store.db;
    db.exec("CREATE TEMP TRIGGER block_final_attachment BEFORE INSERT ON conversation_attachments BEGIN SELECT RAISE(ABORT,'synthetic_commit_failure'); END");
    await assert.rejects(f.app.message('Reply once','final-rollback'),/synthetic_commit_failure/);
    assert.equal(db.prepare("SELECT count(*) n FROM operations WHERE kind='attachment_stage' AND state='failed'").get()?.n,1);
    assert.equal(db.prepare("SELECT count(*) n FROM operations WHERE kind='request_final'").get()?.n,0);
    assert.equal(db.prepare('SELECT count(*) n FROM conversation_attachments').get()?.n,1);
    assert.equal(readTestConversation(f.app).messages.some(message=>message.text===text),false);
    await f.restart();
    await assert.rejects(f.app.message('Reply once','final-rollback'),/request_interrupted_use_new_id/);
    assert.equal(await f.app.message('Reply once','new-final'),text);
    const saved=f.app.history.list(f.app.store.meta('mainThread')!).filter(message=>message.text===text);
    assert.equal(saved.length,1);assert.equal(saved[0]?.attachments?.length,1);
  }finally{await f.close();}
});

test('a path alias cannot attach a protected runtime file',async()=>{
  const f=fixture();
  try{
    const runtime=f.app.config.runtime,filename='synthetic-protected.txt';
    const path=join(runtime,filename),alias=join(dirname(runtime),basename(runtime).toUpperCase(),filename);
    writeFileSync(path,'Synthetic private host data');
    const text=`Protected. [Original](<${pathToFileURL(path).href}>) [Alias](<${pathToFileURL(alias).href}>)`;
    f.setScript(async()=>({status:'completed',text,messages:[{itemId:'answer',phase:'final_answer',text}]}));
    await f.app.start();
    assert.equal(await f.app.message('Try the test alias','check-runtime-alias'),text);
    const message=f.app.history.list(f.app.store.meta('mainThread')!).find(row=>row.text===text)!;
    for(const file of [path,alias])assert.throws(()=>f.app.readMessageFile({threadId:message.threadId,messageId:message.id,destination:pathToFileURL(file).href}),/artifact_path_denied|artifact_missing/);
    assert.equal(f.app.store.db.prepare("SELECT count(*) n FROM conversation_attachments").get()!.n,0);
  }finally{await f.close();}
});

test('desktop-selected originals survive message and host restart without creating a stored copy',async()=>{
  const f=fixture();
  const filename='电子原件.txt',path=join(f.app.config.workspace,filename);
  try{
    await f.app.start();
    writeFileSync(path,'selected bytes');
    const threadId=f.app.store.meta('mainThread')!,requestId='native-selection';
    const [file]=f.app.selectLocalAttachments({threadId,requestId,paths:[path]});
    assert.equal(file!.local,true);
    assert.equal(f.app.media.originalPath(file!),path);
    const {readdirSync}=await import('node:fs');
    assert.deepEqual(readdirSync(join(f.app.config.runtime,'media')),[]);
    f.app.submitMessage({requestId,text:'Read local original',attachments:[file!]});
    await f.app.idle();
    assert.match(f.inputs.at(-1)!,new RegExp(filename));
    const messageId=f.app.history.inputs(threadId,[requestId]).get(requestId)!.id;
    await f.restart();
    writeFileSync(path,'current bytes');
    assert.throws(()=>f.app.readAttachment({messageId,...file!}),/media_local_original_requires_desktop/);
    assert.equal(Buffer.from(f.app.readAttachment({messageId,...file!,includeOriginal:true}).data,'base64').toString(),'current bytes');
    assert.deepEqual(readdirSync(join(f.app.config.runtime,'media')),[]);
    unlinkSync(path);
    assert.throws(()=>f.app.readAttachment({messageId,...file!,includeOriginal:true}),/artifact_missing/);
  }finally{await f.close();}
});

test('uploads provide an original path to Main and preserve exact draft image bytes',async()=>{
  const f=fixture();
  try{
    await f.app.start();
    const threadId=f.app.store.meta('mainThread')!,requestId='original-upload';
    const upload=async(filename:string,bytes:Buffer)=>f.app.uploadAttachment({threadId,requestId,uploadId:filename.replace('.','-'),filename,data:bytes.toString('base64')});
    const note=await upload('note.txt',Buffer.from('read me on demand'));
    const gif=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
    const image=await upload('pixel.gif',gif);
    const draft=f.app.readDraftImage({threadId,requestId,...image});
    assert.equal(draft.mime,'image/gif');
    assert.equal(draft.data,gif.toString('base64'));
    f.app.submitMessage({requestId,text:'Read originals',attachments:[note,image]});
    await f.app.idle();
    assert.match(f.inputs.at(-1)!,new RegExp(note.assetId));
    assert.doesNotMatch(f.inputs.at(-1)!,/inspect_attachment|第 1 张图/);
    assert.equal(f.app.store.db.prepare('SELECT count(*) n FROM media_derivatives').get()?.n,0);
  }finally{await f.close();}
});

test('dispatch checks the exact local image revision attached to a queued annotation',async()=>{
  const f=fixture();
  try{
    await f.app.start();
    const threadId=f.app.store.meta('mainThread')!,requestId='queued-local-image';
    const path=join(f.app.config.workspace,'annotated.png');
    const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGOI6tkCRwzEcQCU8hmhmgeEcAAAAABJRU5ErkJggg==','base64');
    writeFileSync(path,bytes);
    const destination=pathToFileURL(path).href;
    f.app.history.record('local-image-source',threadId,`[Original](<${destination}>)`);
    const {createHash}=await import('node:crypto');
    const source={kind:'message-file' as const,messageId:'local-image-source',destination,title:'annotated.png',sha256:createHash('sha256').update(bytes).digest('hex')};
    const image=f.app.useLocalAnnotationImage({threadId,requestId,source});
    const resourceReference={kind:'image' as const,source,image,width:4,height:4,annotations:[{id:'note',comment:'Keep the original note',region:{x:1,y:1,width:2,height:2}}]};
    const input={requestId,text:'Review',attachments:[image],resourceReference};
    const project=()=>f.app['previewDispatch'](threadId,input);
    assert.deepEqual(project().attachments,[image]);
    assert.match(project().describe[0]!(()=> 'Image #1'),/Image #1/);
    const originalDescription=project().describe[0]!(()=> 'Image #1');
    writeFileSync(path,Buffer.concat([bytes,Buffer.from('different')]));
    const replaced=project(),description=replaced.describe[0]!(()=> 'Image #1');
    assert.deepEqual(replaced.attachments,[]);
    assert.match(description,/Keep the original note/);
    assert.doesNotMatch(description,/Image #1|region/);

    unlinkSync(path);
    const missing=project();
    assert.deepEqual(missing.attachments,[image]);
    assert.equal(f.app.media.originalPath(missing.attachments![0]!),path);
    assert.equal(missing.describe[0]!(()=> 'Image #1'),originalDescription);
    assert.deepEqual(f.app['previewDispatch'](threadId,{requestId,text:'Review',attachments:[image]}).attachments,[image]);
  }finally{await f.close();}
});

test('channel reads verify the original bytes of confirmed membership audio',async()=>{
  const f=fixture();
  try{
    await f.app.start();
    const threadId=f.app.store.meta('mainThread')!,receipt='audio-00000000-0000-4000-8000-000000000001';
    const path=join(f.app.config.workspace,receipt+'.mp3'),bytes=Buffer.from([0xff,0xfb,0x90,0x64,1]);
    const {createHash}=await import('node:crypto');
    const sha256=createHash('sha256').update(bytes).digest('hex');
    f.app.store.db.prepare(`INSERT INTO operations(id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson,responseJson)
      VALUES(?,'host',?,'fixture','membership_audio','fixture','confirmed','{}',?)`)
      .run(receipt,'membership_audio:'+threadId,JSON.stringify({path,bytes:bytes.length,sha256}));
    writeFileSync(path,bytes);
    assert.deepEqual(Buffer.from(f.app.readChannelFile(path).data,'base64'),bytes);
    bytes[4]=2;
    writeFileSync(path,bytes);
    assert.throws(()=>f.app.readChannelFile(path),/membership_audio_receipt_unavailable/);
  }finally{await f.close();}
});
