import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {fixture} from './fixtures/worker-chat-host.js';
import {commitSyntheticMessage} from './fixtures/synthetic-message.js';

test('work_inspect supplies the visible historical attachment path without extracting or granting a new action',async()=>{
 const f=fixture();
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!;
  const sent=commitSyntheticMessage(f.app,threadId,'Previous delivery',[{filename:'answer.txt',content:'实际合成文档内容'}]);
  const [ref]=sent.attachments;
  let checked=false;
  f.setScript(async main=>{
   const inspected=await main.call('work_inspect',{messageId:sent.messageId});
   const [file]=inspected.attachments;
   assert.deepEqual(file,{...ref,filename:'answer.txt',mime:'text/plain',path:f.app.media.originalPath(ref!)});
   assert.equal(readFileSync(file.path,'utf8'),'实际合成文档内容');
   await assert.rejects(main.call('inspect_attachment',ref),/tool_denied/);
   checked=true;
   return {status:'completed',text:'Checked'};
  });
  await f.app.message('Read the previous file','read-historical-file');
  assert.ok(checked);
  assert.ok(f.app.history.revokeMessage(threadId,sent.messageId));
  assert.throws(()=>f.app.readAttachment({messageId:sent.messageId,...ref!}),/media_scope_denied/);
 }finally{await f.close();}
});

test('an unsent re-selection does not shadow the authorized original, and discarded images cannot be read',async()=>{
 const f=fixture();
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!,path=join(f.app.config.workspace,'Image.gif');
  writeFileSync(path,Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7','base64'));
  const [previous]=f.app.selectLocalAttachments({threadId,requestId:'first',paths:[path]});
  f.app.submitMessage({requestId:'first',text:'Use original',attachments:[previous!]});
  await f.app.idle();
  const [recent]=f.app.selectLocalAttachments({threadId,requestId:'next',paths:[path]});
  const original=f.app['agentOriginal'](path);
  assert.deepEqual(original?.ref,{assetId:previous!.assetId,revision:previous!.revision});
  const draft={threadId,requestId:'next',assetId:recent!.assetId,revision:recent!.revision};
  assert.equal(f.app.readDraftImage(draft,true).mime,'image/gif');
  f.app.discardAttachment(draft);
  assert.throws(()=>f.app.readDraftImage(draft,true),/media_scope_denied/);
 }finally{await f.close();}
});
