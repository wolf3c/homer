import assert from 'node:assert/strict';
import {test} from 'node:test';
import {createHash} from 'node:crypto';
import {readFileSync,realpathSync,renameSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {annotationPdf} from './fixtures/annotation-pdf.js';
import {commitSyntheticMessage} from './fixtures/synthetic-message.js';
import {fixture,until} from './fixtures/worker-chat-host.js';
import type {AttachmentRef} from '../src/media-store.js';
import {parseResourceReference,pdfRegionExcerpt,type PreviewTextAnnotation} from '../src/preview-reference.js';
import {validatePdfNotes} from '../src/preview-office-validation.js';
import {createWebServer} from '../src/web-server.js';
import {homerWebBridge} from '../src/web-homer.js';
import {conversationInput} from '../src/web-history.js';

const bytes=annotationPdf(),sha256=createHash('sha256').update(bytes).digest('hex');
const text:PreviewTextAnnotation={id:'selected',text:'Repeated label',comment:'文字备注',pdf:{format:'preview-pdf-v1',page:0,start:0,end:14}};
const region:PreviewTextAnnotation={id:'region',text:pdfRegionExcerpt(1),comment:'图片备注',
 pdf:{format:'preview-pdf-v1',page:1,region:{x:.2,y:.3,width:.3,height:.2}}};
const title='synthetic.pdf';
test('PDF position is strict and stays on a versioned text reference',async()=>{
 const source={kind:'message-file',messageId:'source',destination:'/tmp/synthetic.pdf',title,sha256};
 const ref={kind:'text',source,annotations:[text,region]};
 assert.deepEqual(parseResourceReference(ref),ref);
 assert.throws(()=>parseResourceReference({...ref,source:{...source,sha256:undefined}}),/invalid_resource_reference/);
 assert.throws(()=>parseResourceReference({...ref,annotations:[text,{...region,text:'Forged excerpt'}]}),/invalid_resource_reference/);
 assert.throws(()=>parseResourceReference({...ref,annotations:[{...region,pdf:{...region.pdf,region:{x:.9,y:0,width:.2,height:1}}}]}),/invalid_resource_reference/);
 await validatePdfNotes(bytes,[text,region]);
 await assert.rejects(validatePdfNotes(bytes,[{...text,text:'Another phrase'}]),/preview_source_mismatch/);
 await assert.rejects(validatePdfNotes(bytes,[{...region,pdf:{...region.pdf!,page:2}}]),/preview_source_mismatch/);
});

test('PDF saves and submits through authorized sources, and persists positions on history restart',async()=>{
 const f=fixture();
 let server:Awaited<ReturnType<typeof createWebServer>>|undefined;
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!,path=join(realpathSync(f.app.config.workspace),title);
  const destination=pathToFileURL(path).href,token='a'.repeat(64);
  writeFileSync(path,bytes);
  const messageId=commitSyntheticMessage(f.app,threadId,'[PDF]('+destination+')').messageId;
  const fixed=commitSyntheticMessage(f.app,threadId,'Fixed PDF',[{filename:title,mime:'application/pdf',content:bytes}]);
  const source={kind:'message-file',messageId,destination,title,sha256};
  const reference={kind:'text',source,annotations:[text,region]};
  const fixedReference={...reference,source:{kind:'attachment',messageId:fixed.messageId,...fixed.attachments[0],title,sha256}};
  server=await createWebServer({bridge:homerWebBridge(f.app),port:0,desktopAccessToken:token});
  const post=(route:string,value:unknown,desktop=true)=>fetch(server!.url+route,{method:'POST',
   headers:{Origin:server!.url,'Content-Type':'application/json',...(desktop?{'X-Homer-Desktop-Access':token}:{})},body:JSON.stringify(value)});
  assert.equal((await post('/api/preview/pdf-annotation',{threadId,reference},false)).status,401);
  assert.equal((await post('/api/preview/pdf-annotation',{threadId,reference})).status,200);
  assert.equal((await post('/api/preview/pdf-annotation',{threadId,reference:fixedReference})).status,200);
  assert.equal(f.app.readMessageFile({threadId,...source}).sha256,sha256);
  const fixedInput=conversationInput({requestId:'pdf-fixed',text:'Review fixed PDF',resourceReferences:[fixedReference]});
  const input=conversationInput({requestId:'pdf-message',text:'Review PDF',resourceReferences:[reference]});
  assert.equal((await post('/api/messages',input)).status,202);
  assert.equal((await post('/api/messages',fixedInput)).status,202);
  writeFileSync(path,annotationPdf('Changed label'));
  assert.equal((await post('/api/preview/pdf-annotation',{threadId,reference})).status,409);
  f.app.history.revokeMessage(threadId,messageId);
  assert.equal((await post('/api/preview/pdf-annotation',{threadId,reference})).status,409);
  await server.close();server=undefined;
  await f.restart();
  for(const sent of [input,fixedInput]){
   assert.deepEqual(f.app.history.list(threadId).find(message=>message.requestId===sent.requestId)?.resourceReferences,sent.resourceReferences);
  }
 }finally{await server?.close();await f.close();}
});

test('System-picked PDF snapshots outlive the source and dispatch only the authorized bytes',async()=>{
 const f=fixture();
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!,path=join(realpathSync(f.app.config.workspace),title);
  const destination=pathToFileURL(path).href,changed=annotationPdf('Changed label');
  writeFileSync(path,bytes);
  const prepare=(requestId:string)=>({threadId,requestId,paths:[path],pdf:{sha256,annotations:[text,region]}});
  const [ordinary]=f.app.selectLocalAttachments({threadId,requestId:'snapshot',paths:[path]});
  const [snapshot]=await f.app.selectLocalPdfAttachment(prepare('snapshot'));
  assert.equal(ordinary!.local,true);
  assert.equal(snapshot!.local,undefined);
  const {assetId,revision}=snapshot!,binding={assetId,revision};
  assert.equal((await f.app.selectLocalPdfAttachment({...prepare('snapshot'),pdf:{...prepare('snapshot').pdf,attachment:binding}}))[0]!.assetId,assetId);
  await assert.rejects(f.app.selectLocalPdfAttachment({...prepare('other-request'),pdf:{...prepare('other-request').pdf,attachment:binding}}),/media_scope_denied/);
  const [missing]=await f.app.selectLocalPdfAttachment(prepare('missing-snapshot'));
  const [discarded]=await f.app.selectLocalPdfAttachment(prepare('discarded-snapshot'));
  const [queued]=await f.app.selectLocalPdfAttachment(prepare('queued-snapshot'));
  const request=(requestId:string,attachment:AttachmentRef,additional:AttachmentRef[]=[])=>conversationInput({
   requestId,text:'Review saved PDF',attachments:[...additional,attachment],
   resourceReferences:[{kind:'text',source:{kind:'message-file',title,destination,messageId:'local-preview',sha256,draftAttachment:attachment},annotations:[text,region]}],
  });
  const restore=(requestId:string,attachment:{assetId:string;revision:number},owner=threadId)=>
   f.app.checkDraftAttachment({threadId:owner,requestId,...attachment,currentLocal:true});

  renameSync(path,path+'.moved');
  await f.restart();
  assert.deepEqual(restore('snapshot',binding),{available:true});
  assert.deepEqual(restore('snapshot',ordinary!),{available:false});
  assert.deepEqual(restore('other-request',binding),{available:false});
  assert.deepEqual(restore('snapshot',binding,'other-thread'),{available:false});
  assert.throws(()=>f.app.readAttachment({...binding,messageId:'unrelated-message'}));

  writeFileSync(path,changed);
  await assert.rejects(f.app.selectLocalPdfAttachment(prepare('new-draft')),/preview_source_mismatch/);
  const accepted=await f.app.submitPreviewMessage(request('snapshot',binding,[ordinary!]));
  assert.equal(accepted.fresh,true);
  await f.app.idle();
  const modelFiles=(prompt:string)=>JSON.parse(prompt.split('交付既有附件版本可用 markdownUrl。]\n')[1]!);
  const prompt=f.inputs.at(-1)!;
  const [ordinaryFile,snapshotFile]=modelFiles(prompt);
  assert.equal(ordinaryFile.filename,title);
  assert.equal(snapshotFile.filename,title);
  assert.equal(ordinaryFile.path,path);
  assert.deepEqual(readFileSync(ordinaryFile.path),changed);
  assert.notEqual(snapshotFile.path,path);
  assert.deepEqual(readFileSync(snapshotFile.path),bytes);
  assert.notEqual(snapshotFile.markdownUrl,ordinaryFile.markdownUrl);
  const referenceText=prompt.split('[用户整体补充要求]')[0]!;
  assert.ok(referenceText.includes('PDF 批注附件（按 markdownUrl 匹配）：'+snapshotFile.markdownUrl+'\n'));
  assert.ok(!referenceText.includes(ordinaryFile.markdownUrl));
  assert.match(referenceText,/图片备注/);
  const messageId=f.app.history.list(threadId).find(message=>message.requestId==='snapshot')!.id;
  const sent={...binding,messageId};
  assert.equal(f.app.readAttachment(sent).sha256,sha256);
  assert.deepEqual(Buffer.from(f.app.readPairedFile(sent).data,'base64'),bytes);
  f.app.history.revokeMessage(threadId,messageId);
  assert.throws(()=>f.app.readAttachment(sent));
  assert.throws(()=>f.app.readPairedFile(sent));

  const missingBinding={assetId:missing!.assetId,revision:missing!.revision};
  const missingPath=f.app.media.originalPath(missingBinding);
  renameSync(missingPath,missingPath+'.moved');
  assert.deepEqual(restore('missing-snapshot',missingBinding),{available:false});
  await assert.rejects(async()=>f.app.submitPreviewMessage(request('missing-snapshot',missingBinding)),/media_file_missing/);
  f.app.discardAttachment({threadId,requestId:'discarded-snapshot',assetId:discarded!.assetId,revision:discarded!.revision});
  assert.deepEqual(restore('discarded-snapshot',discarded!),{available:false});
  await assert.rejects(async()=>f.app.submitPreviewMessage(request('discarded-snapshot',discarded!)),/media_scope_denied/);
  let release!:()=>void;
  const blocked=new Promise<void>(resolve=>{release=resolve;});
  f.setScript(async(_engine,input)=>{
   if(input==='Hold dispatch')await blocked;
   return {status:'completed',text:'Synthetic reply'};
  });
  const hold=f.app.message('Hold dispatch','hold-pdf');
  try{
   await until(()=>f.inputs.at(-1)==='Hold dispatch');
   const queuedRef={assetId:queued!.assetId,revision:queued!.revision};
   assert.equal((await f.app.submitPreviewMessage(request('queued-snapshot',queuedRef))).fresh,true);
   const queuedPath=f.app.media.originalPath(queuedRef);
   renameSync(queuedPath,queuedPath+'.moved');
  }finally{release();await hold;}
  await f.app.idle();
  const lost=f.inputs.at(-1)!;
  assert.match(lost,/来源不可用/);
  assert.match(lost,/文字备注.*图片备注/);
  assert.doesNotMatch(lost,/Repeated label|PDF 批注附件|交付既有附件版本/);
 }finally{await f.close();}
});
