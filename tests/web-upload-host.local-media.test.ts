import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {mkdirSync,mkdtempSync,rmSync,readFileSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {Homer} from '../src/service.js';
import {ffmpegPath,mediaProcess} from '../src/media-decode.js';
import {imageDimensions} from '../src/media-policy.js';
import type {EngineImage,TurnResult} from '../src/engine.js';
import type {AttachmentRef} from '../src/media-store.js';

// Requirement-derived fixture: scratch DB, injected Engine, localhost HTTP only.
// No account, Keychain, actual model or external channel is constructed.
test('Web image input and final file links retain source dimensions and accurate capabilities',async()=>{
 assert.ok(ffmpegPath);
 const bytes=await mediaProcess(ffmpegPath,['-v','error','-filter_threads','1','-f','lavfi','-i','color=c=blue:s=4096x256','-frames:v','1','-f','image2pipe','-vcodec','png','-threads','1','pipe:1'],Buffer.alloc(0),1024*1024);
 const parent=resolve('.codex/scratch/web-upload-host');mkdirSync(parent,{recursive:true});const root=mkdtempSync(join(parent,'image-resolution-'));
 const requestId='synthetic-resolution-request',path=join(root,'workspace','prepared.png');
 let turnSequence=0;let fixtureError:unknown;let seenText='',seenImage:Buffer|undefined,upload:AttachmentRef;
 class Engine extends EventEmitter{
  threadId='synthetic-resolution-main';turnId?:string;async start(){return this.threadId;}async imageCapability(){return false;}
  async turn(text:string,options?:{images?:EngineImage[];onStarted?:(id:string)=>void}):Promise<TurnResult>{
   this.turnId='synthetic-resolution-turn-'+ ++turnSequence;options?.onStarted?.(this.turnId);
   try{
    if(!options?.images?.length)return {status:'completed',text:'合成图片已检查'};
    seenText=text;const input=options.images[0]!;assert.ok('path' in input);seenImage=readFileSync(input.path);
    writeFileSync(path,bytes);
    const reply=`合成图片已附上。[查看原图](<${pathToFileURL(path).href}>)`;
    return {status:'completed',text:reply,messages:[{itemId:'answer',phase:'final_answer',text:reply}]};
   }catch(error){fixtureError=error;throw error;}
  }
  async close(){return true;}async interrupt(){return true;}
 }
 mkdirSync(join(root,'runtime'),{recursive:true});
 const app=new Homer({runtime:join(root,'runtime'),workspace:join(root,'workspace'),codexHome:join(root,'empty-home'),nativeCodexHome:join(root,'empty-home'),codexBin:'/usr/bin/false',requiresOpenaiAuth:false,model:'synthetic-only',stopGraceMs:100},async()=>{},()=>new Engine());
 try{
  await app.start();const capabilities=JSON.parse(JSON.stringify(await app.capabilities()));
  assert.equal(capabilities.limits.nativeImagesPerTurn,null);assert.equal(capabilities.limits.attachmentsPerMessage,null);
  assert.equal(capabilities.catalogImageInput,false);assert.equal(capabilities.imageInput,true);
  upload=await app.uploadAttachment({threadId:'synthetic-resolution-main',requestId,uploadId:'synthetic-resolution-upload',filename:'synthetic.png',data:bytes.toString('base64')});
  assert.deepEqual(app.media.read(requestId,upload).bytes,bytes);
  const {replyId}=app.submitMessage({requestId,text:'检查合成图片',attachments:[upload]});await app.idle();
  assert.ifError(fixtureError);
  assert.equal(app.history.message(replyId)?.attachments,undefined);
  assert.deepEqual(app.readMessageFile({threadId:'synthetic-resolution-main',messageId:replyId,destination:pathToFileURL(path).href}).bytes,bytes);
  assert.ok(seenImage);assert.deepEqual(imageDimensions(seenImage,'image/png'),{width:4096,height:256});
  assert.doesNotMatch(seenText,/2048|inspect_attachment/);assert.deepEqual(seenImage,bytes);assert.equal(app.store.meta('mainThread'),'synthetic-resolution-main');
  const brokenScope={threadId:'synthetic-resolution-main',requestId:'incomplete-preview'};
  const broken=await app.uploadAttachment({...brokenScope,uploadId:'broken-image',filename:'broken.png',data:bytes.subarray(0,8).toString('base64')});
  assert.equal(broken.state,'ready');assert.equal(app.readDraftImage({...brokenScope,...broken}).data,bytes.subarray(0,8).toString('base64'));
  assert.deepEqual(readFileSync(app.media.originalPath(broken)),bytes.subarray(0,8));
 }finally{await app.close();rmSync(root,{recursive:true,force:true});}
});

test('request-sourced screenshots keep their native ordinal and enforce the original source for export',async()=>{
 const {fixture,until}=await import('./fixtures/worker-chat-host.js');
 const f=fixture();
 let unblock:(()=>void)|undefined;
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!;
  const bytes=await mediaProcess(ffmpegPath!,['-v','error','-f','lavfi','-i','color=c=blue:s=64x32','-frames:v','1','-threads','1','-f','image2pipe','-vcodec','png','pipe:1'],Buffer.alloc(0),1024*1024);
  const upload=async(requestId:string)=>{
   const {assetId,revision}=await f.app.uploadAttachment({threadId,requestId,uploadId:requestId,filename:'viewport.png',data:bytes.toString('base64')});
   return {assetId,revision};
  };
  const source={kind:'browser' as const,requestId:'web-origin',url:'https://example.com/',title:'Example'};
  const input=(requestId:string,image:AttachmentRef,comment:string)=>({requestId,text:'Read annotation',attachments:[image],resourceReference:{kind:'web' as const,source,annotations:[{id:'note',element:'Heading',elementPath:'h1',comment,x:1,y:1,screenshot:{...image,width:64,height:32,region:{x:1,y:1,width:2,height:2}}}]}});
  await f.app.message('Open a source page','web-origin');
  const image=await upload('web-screenshot');
  f.setScript(async(main,text)=>{
   if(text.includes('Inspect authorized screenshot')){
    const {taskId}=await main.call('task_create',{title:'Inspect screenshot',goal:'Inspect screenshot'});
    await main.call('worker_open',{taskId,message:'Read '+f.app.media.originalPath(image)});
   }
   if(text==='Hold queue')await new Promise<void>(resolve=>{unblock=resolve;});
   return {status:'completed',text:'Synthetic reply'};
  });
  f.app.submitMessage(input('web-screenshot',image,'Inspect authorized screenshot'));
  await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
  const worker=f.engines.find(engine=>engine.options.role==='worker')!;
  const path=f.app.media.originalPath(image);
  const granted=await worker.call('stage_file_result',{path,filename:'viewport.png'});
  assert.deepEqual(readFileSync(granted.path),bytes);
  assert.match(f.inputs.find(text=>text.includes('Inspect authorized screenshot'))!,/Image #1/);

  const queued=await upload('web-queued');
  const holding=f.app.message('Hold queue','web-queue-hold');
  await until(()=>!!unblock);
  f.app.submitMessage(input('web-queued',queued,'Keep queued screenshot note'));
  rmSync(f.app.media.originalPath(queued));
  unblock!();
  await holding;
  await until(()=>f.inputs.some(text=>text.includes('Keep queued screenshot note')&&text.includes('Image #1')));
  assert(f.app.history.revokeMessage(threadId,f.app.history.inputs(threadId,['web-origin']).get('web-origin')!.id));
  await assert.rejects(worker.call('stage_file_result',{path,filename:'revoked.png'}),/preview_source_mismatch|media_scope_denied/);
 }finally{unblock?.();await f.close();}
});
