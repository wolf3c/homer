import {readTestConversation} from './fixtures/read-test-conversation.js';
import test from 'node:test';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {readFileSync,rmSync,symlinkSync,unlinkSync,writeFileSync} from 'node:fs';
import {basename,dirname,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {homerWebBridge} from '../src/web-homer.js';
import {parseResourceReference} from '../src/preview-reference.js';
import {commitSyntheticMessage} from './fixtures/synthetic-message.js';
import {fixture,until} from './fixtures/worker-chat-host.js';
import {fixture as webFixture} from './web-service-fixture.js';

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

test('local preview notes reuse the normal attachment and keep the excerpt after the file changes',async()=>{
  const f=webFixture();
  const path=join(f.app.config.workspace,'budget.xlsx'),requestId='annotated-selection';
  try{
    await f.app.start();
    const threadId=f.app.store.meta('mainThread')!;
    const old='synthetic 900';
    writeFileSync(path,old);
    const selected=process.platform==='win32'?path:join(f.app.config.workspace,'alias.xlsx');
    if(selected!==path)symlinkSync(path,selected);
    const [file]=f.app.selectLocalAttachments({threadId,requestId,paths:[selected]});
    assert.equal(f.app.media.originalPath(file!),path);
    const draftAttachment={assetId:file!.assetId,revision:file!.revision};
    const reference=parseResourceReference({kind:'text',
      source:{kind:'message-file',messageId:'local-preview',destination:pathToFileURL(path).href,title:'budget.xlsx',
        sha256:createHash('sha256').update(old).digest('hex'),draftAttachment},
      annotations:[{id:'old-cell',text:'B2 = 900',comment:'check budget',
        anchor:{representation:'office',format:'preview-office-v1',office:'xlsx',sheet:0,sheetId:1,sheetName:'Sheet1',range:'B2'}}]});
    await f.restart();
    writeFileSync(path,'synthetic 901');
    assert.deepEqual(f.app.checkDraftAttachment({threadId,requestId,...draftAttachment,currentLocal:true}),{available:true});
    const [reused]=f.app.selectLocalAttachments({threadId,requestId,paths:[path],reuse:[file!.assetId]});
    assert.deepEqual(reused,file);
    const {taskId,version}=f.app.tasks.createTask({agentId:f.app.store.meta('mainAgentId')!,threadId},
      {operationId:'local-note-task',goal:'Review local note',workingDirectory:f.app.config.workspace});
    const taskReference={taskId,version,title:'Review local note'};
    const input={requestId,text:'Read local original',taskReference,attachments:[draftAttachment],resourceReferences:[reference]};
    assert.throws(()=>f.app.submitPreviewMessage({...input,attachments:[]}),/media_scope_denied/);
    const accepted=await f.app.submitPreviewMessage(input);
    assert.equal(accepted.fresh,true);
    assert.equal((await f.app.submitPreviewMessage(input)).fresh,false);
    await f.app.idle();
    const message=f.app.history.inputs(threadId,[requestId]).get(requestId)!;
    assert.deepEqual(message.attachments,[draftAttachment]);
    assert.deepEqual(message.resourceReferences,[reference]);
    const taskPage=await homerWebBridge(f.app).history!.page({readEpoch:f.app.webReadEpoch,request:{taskId,around:message.id}});
    assert.deepEqual(taskPage.messages.find(row=>row.id===message.id)?.resourceReferences,[reference]);
    assert.ok(f.inputs.at(-1)?.includes(path));
    assert.ok(f.inputs.at(-1)?.includes('B2 = 900'));
    assert.equal(Buffer.from(f.app.readAttachment({messageId:message.id,...draftAttachment,includeOriginal:true}).data,'base64').toString(),'synthetic 901');
  }finally{await f.app.close();rmSync(f.base,{recursive:true,force:true});}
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
    writeFileSync(path,Buffer.concat([bytes,Buffer.from('different')]));
    const replaced=project(),description=replaced.describe[0]!(()=> 'Image #1');
    assert.deepEqual(replaced.attachments,[]);
    assert.match(description,/Keep the original note/);
    assert.doesNotMatch(description,/Image #1|region/);
    unlinkSync(path);
    assert.deepEqual(project().attachments,[]);
    writeFileSync(path,bytes);
    assert.deepEqual(project().attachments,[image]);
    assert.match(project().describe[0]!(()=> 'Image #1'),/Image #1/);
    unlinkSync(path);
    assert.deepEqual(readFileSync(f.app.media.originalPath(image)),bytes);
  }finally{await f.close();}
});

test('selected image annotations verify the original before submission and pin the exact dispatched bytes',async()=>{
 const f=fixture();
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!,requestId='direct-image-notes';
  const path=join(f.app.config.workspace,'direct.gif');
  const bytes=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
  const replacement=Buffer.from(bytes);replacement[13]=15;
  writeFileSync(path,bytes);
  const [image]=f.app.selectLocalAttachments({threadId,requestId,paths:[path]});
  const attachment={assetId:image!.assetId,revision:image!.revision};
  const scope={threadId,requestId,...attachment};
  const resourceReference={kind:'image' as const,source:{kind:'draft-image' as const},image:attachment,width:1,height:1,
   annotations:[{id:'original',region:{x:0,y:0,width:1,height:1},comment:'Keep the source note'}]};
  const input={requestId,text:'Annotate the original',attachments:[attachment],resourceReferences:[resourceReference]};
  assert.equal(f.app.readDraftImage(scope,true).data,bytes.toString('base64'));
  assert.deepEqual(f.app.checkDraftAttachment(scope),{available:true});
  assert.deepEqual(f.app.checkDraftAttachment({...scope,revision:scope.revision+1}),{available:false});
  assert.deepEqual(f.app.checkDraftAttachment({...scope,requestId:'other-request'}),{available:false});
  for(const changed of [replacement,undefined]){
   if(changed)writeFileSync(path,changed);else unlinkSync(path);
   const code=changed?/preview_source_mismatch/:/preview_image_missing/;
   assert.throws(()=>f.app.readDraftImage(scope,true),code);
   assert.deepEqual(f.app.checkDraftAttachment(scope),{available:false});
   assert.throws(()=>f.app.submitMessage(input),code);
   const projected=f.app['previewDispatch'](threadId,input);
   assert.deepEqual(projected.attachments,[]);
   assert.match(projected.describe[0]!(()=> 'Image #1'),/Keep the source note/);
   assert.equal(f.app.history.inputs(threadId,[requestId]).has(requestId),false);
  }
  writeFileSync(path,bytes);
  f.app.submitMessage(input);
  await f.app.idle();
  writeFileSync(path,replacement);
  assert.deepEqual(readFileSync(f.app.media.originalPath(attachment)),bytes);
  assert.equal(f.app.media.view(attachment).local,undefined);
 }finally{await f.close();}
});

test('annotations on an authorized historical desktop attachment can submit the exact image version',async()=>{
 const f=fixture();
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!,originalRequest='historical-direct-image',requestId='historical-image-annotation';
  const path=join(f.app.config.workspace,'history.gif');
  const bytes=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
  writeFileSync(path,bytes);
  const [original]=f.app.selectLocalAttachments({threadId,requestId:originalRequest,paths:[path]});
  f.app.submitMessage({requestId:originalRequest,text:'Share the original',attachments:[original!]});
  await f.app.idle();
  const messageId=f.app.history.inputs(threadId,[originalRequest]).get(originalRequest)!.id;
  const image=await f.app.uploadAttachment({threadId,requestId,uploadId:'feedback-original',filename:'history.gif',data:bytes.toString('base64')});
  const source={kind:'attachment' as const,messageId,assetId:original!.assetId,revision:original!.revision,sha256:original!.sha256!,title:original!.filename};
  const reference={kind:'image' as const,source,image,width:1,height:1,annotations:[{id:'history',region:{x:0,y:0,width:1,height:1},comment:'Change the historical image'}]};
  const input={requestId,text:'New feedback',attachments:[image],resourceReferences:[reference]};
  assert.throws(()=>f.app.submitMessage({...input,resourceReferences:[{...reference,source:{...source,sha256:'f'.repeat(64)}}]}),/preview_source_mismatch/);
  f.app.submitMessage(input);
  await f.app.idle();
  assert.deepEqual(readFileSync(f.app.media.originalPath(image)),bytes);
  assert.match(f.inputs.at(-1)!,/Change the historical image/);
 }finally{await f.close();}
});

test('managed image annotations reject invalid bytes before acceptance and retain just the note after acceptance',async()=>{
 const f=webFixture();
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!;
  const bytes=Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64');
  const replacement=Buffer.from(bytes);replacement[13]=15;
  const [history]=await f.attach('managed-image-source',[{filename:'original.gif',content:bytes}]);
  const localPath=join(f.app.config.workspace,'original.gif'),destination=pathToFileURL(localPath).href;
  f.app.history.record('managed-message-link',threadId,`[Original](<${destination}>)`);
  const sources=[{kind:'draft-image' as const},history!,
   {kind:'message-file' as const,messageId:'managed-message-link',destination,title:'original.gif',sha256:history!.sha256}];
  const hold=f.app.message('stream','hold-managed-images');
  void hold.catch(()=>{});
  const main=f.engines.find(engine=>!engine.worker)!;
  await until(()=>!!main.pending);
  for(const source of sources)for(const changed of [replacement,undefined]){
   const requestId=source.kind+'-'+(changed?'changed':'missing');
   const upload=await f.app.uploadAttachment({threadId,requestId,uploadId:requestId,filename:'feedback.gif',data:bytes.toString('base64')});
   const image={assetId:upload.assetId,revision:upload.revision};
   const path=f.app.media.originalPath(image);
   const invalidate=()=>changed?writeFileSync(path,changed):unlinkSync(path);
   const input={requestId,text:'Process '+requestId,attachments:[image],resourceReferences:[parseResourceReference({
    kind:'image',source,image,width:1,height:1,annotations:[{id:'region',comment:'Keep the user note',region:{x:0,y:0,width:1,height:1}}],
   })]};
   invalidate();
   assert.throws(()=>f.app.submitMessage(input),changed?/media_integrity_failed/:/media_file_missing/);
   assert.equal(f.app.history.inputs(threadId,[requestId]).has(requestId),false);
   writeFileSync(path,bytes);
   f.app.submitMessage(input);
   assert.equal(f.app.history.inputs(threadId,[requestId]).has(requestId),true);
   invalidate();
  }
  main.pending!({status:'completed',text:'Released held request'});
  await hold;
  await f.app.idle();
  assert.equal(f.inputs.length,7);
  for(const [index,text] of f.inputs.entries()){
   if(index===0)continue;
   assert.match(text,/来源不可用/);
   assert.match(text,/Keep the user note/);
   assert.doesNotMatch(text,/Image #|"region"/);
   assert.deepEqual(f.nativeImages[index],[]);
  }
 }finally{await f.app.close();rmSync(f.base,{recursive:true,force:true});}
});

test('web and HTML screenshot failures reject before acceptance and omit only invalid images during dispatch',async()=>{
 const f=webFixture();
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!,url='https://example.com/preview';
  const html='<html><body>Review this section</body></html>';
  const [fixed]=await f.attach('html-screenshot-source',[{filename:'review.html',content:html}]);
  const local={kind:'message-file' as const,messageId:'html-file-source',title:'review.html',
   destination:pathToFileURL(join(f.app.config.workspace,'review.html')).href,sha256:fixed!.sha256};
  f.app.history.record(local.messageId,threadId,`[HTML](<${local.destination}>)`);
  f.app.history.record('web-screenshot-source',threadId,`[Page](${url})`, 'completed',null,'user');
  const sources=[fixed!,local,{kind:'browser' as const,messageId:'web-screenshot-source',url,title:'Page'}];
  const bytes=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGOI6tkCRwzEcQCU8hmhmgeEcAAAAABJRU5ErkJggg==','base64');
  const hold=f.app.message('stream','hold-screenshot-queue');
  void hold.catch(()=>{});
  const main=f.engines.find(engine=>!engine.worker)!;
  await until(()=>!!main.pending);
  const validPaths=[];
  for(const source of sources){
   const requestId='screenshot-'+source.kind;
   const attachments=[];
   for(const id of ['missing','changed','valid']){
    const {assetId,revision}=await f.app.uploadAttachment({threadId,requestId,uploadId:requestId+'-'+id,filename:id+'.png',data:bytes.toString('base64')});
    attachments.push({assetId,revision});
   }
   const paths=attachments.map(ref=>f.app.media.originalPath(ref));
   validPaths.push(paths[2]);
   const annotations=attachments.map((ref,index)=>({
    id:'note-'+index,element:'heading',elementPath:'#part-'+index,comment:'Keep screenshot note '+index,x:0,y:0,
    screenshot:{...ref,width:4,height:4,region:{x:0,y:0,width:1,height:1}},
   }));
   const input={requestId,text:'Process '+requestId,attachments,resourceReferences:[{kind:'web' as const,source,annotations}]};
   unlinkSync(paths[0]!);
   assert.throws(()=>f.app.submitMessage(input),/media_file_missing/);
   writeFileSync(paths[0]!,bytes);
   const replacement=Buffer.from(bytes);replacement[replacement.length-1]=replacement[replacement.length-1]!^1;
   writeFileSync(paths[1]!,replacement);
   assert.throws(()=>f.app.submitMessage(input),/media_integrity_failed/);
   assert.equal(f.app.history.inputs(threadId,[requestId]).has(requestId),false);
   writeFileSync(paths[1]!,bytes);
   f.app.submitMessage(input);
   unlinkSync(paths[0]!);
   writeFileSync(paths[1]!,replacement);
  }
  main.pending!({status:'completed',text:'Released held request'});
  await hold;await f.app.idle();
  assert.equal(f.inputs.length,4);
  for(const [index,text] of f.inputs.slice(1).entries()){
   assert.match(text,/批注截图不可用/);
   assert.match(text,/Keep screenshot note 0/);
   assert.match(text,/Keep screenshot note 1/);
   assert.match(text,/Keep screenshot note 2/);
   assert.equal((text.match(/截图附件：Image #1/g)??[]).length,1);
   assert.doesNotMatch(text,/"number":[12],/);
   assert.match(text,/"number":3,/);
   assert.deepEqual(f.nativeImages[index+1],[{path:validPaths[index]}]);
  }
 }finally{await f.app.close();rmSync(f.base,{recursive:true,force:true});}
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
