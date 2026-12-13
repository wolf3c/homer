import './fixtures/synthetic-home.mjs';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {chmodSync,mkdtempSync,readFileSync,readdirSync,rmSync,symlinkSync,unlinkSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import {crc32} from 'node:zlib';
import sharp from 'sharp';
import {annotateImage,createMarkup} from '../src/create-markup.js';
import {callEngineMcp} from './fixtures/host-mcp-call.js';
import {openTaskWorker} from './fixtures/open-task-worker.js';
import {until} from './fixtures/worker-chat-host.js';
import {fixture} from './web-service-fixture.js';

const hash=(bytes:Buffer)=>createHash('sha256').update(bytes).digest('hex');
const region={x:2,y:3,width:8,height:9};
const sample=(background:string)=>sharp({create:{width:64,height:40,channels:3,background}});
const pixel=async(path:string|Buffer,left:number,top:number)=>[...await sharp(path).ensureAlpha()
  .extract({left,top,width:1,height:1}).raw().toBuffer()];
const red=[225,29,72,255];

test('markup and annotated copies share outlines, labels and oriented pixel coordinates',async t=>{
  const cwd=mkdtempSync(resolve('.codex/scratch/markup-')),path=join(cwd,'original');
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const rectangles=[{x:2.8,y:3.7,width:6.9,height:8.1},{x:10,y:24,width:54,height:16,label:'1<&'}];
  const layer=await createMarkup({width:64,height:40,rectangles:[region,rectangles[1]]},cwd,()=>{});
  assert.deepEqual(await pixel(layer.path,0,0),[0,0,0,0]);
  for(const orientation of [2,6]){
    const original=await sample('blue').composite([{input:await sample('yellow').resize(16,16).png().toBuffer(),left:0,top:0}])
      .withMetadata({orientation}).jpeg().toBuffer();
    writeFileSync(path,original);
    const display=await sharp(original).autoOrient().png().toBuffer({resolveWithObject:true});
    const {width,height}=display.info;
    const result=await annotateImage({path,rectangles:[rectangles[0],{...rectangles[1],width:width-10,height:height-24}]},cwd,readFileSync);
    assert.equal(hash(readFileSync(result.path)),result.sha256);
    assert.deepEqual(readFileSync(path),original);
    const expected=await sharp(display.data).ensureAlpha().raw().toBuffer();
    const output=await sharp(result.path).ensureAlpha().raw().toBuffer({resolveWithObject:true});
    assert.deepEqual([output.info.width,output.info.height],[width,height]);
    for(const [x,y] of [[2,3],[9,11],[width-1,height-1]] as const)assert.deepEqual(await pixel(result.path,x,y),red);
    for(const [x,y] of [[0,0],[4,5],[width-3,5],[4,height-3]] as const){
      const i=(y*width+x)*4;
      assert.deepEqual(output.data.subarray(i,i+4),expected.subarray(i,i+4));
    }
    if(orientation===2)assert.deepEqual(output.data,await sharp(display.data).composite([{input:layer.path}]).raw().toBuffer());
  }
});

test('reject malformed, animated and oversized input, invalid regions and changed sources without output',async t=>{
  const cwd=mkdtempSync(resolve('.codex/scratch/markup-')),path=join(cwd,'source');
  t.after(()=>rmSync(cwd,{recursive:true,force:true}));
  const png=await sample('blue').png().toBuffer();
  const control=Buffer.alloc(20);
  control.writeUInt32BE(8);control.write('acTL',4);control.writeUInt32BE(2,8);
  control.writeUInt32BE(crc32(control.subarray(4,16)),16);
  const apng=Buffer.concat([png.subarray(0,33),control,png.subarray(33)]);
  const animated=await sharp(Buffer.concat([Buffer.alloc(1200),Buffer.alloc(1200,255)]),
    {raw:{width:20,height:40,channels:3,pageHeight:20}}).webp().toBuffer();
  const args={path,rectangles:[region]};
  for(const input of [apng,animated,png.subarray(0,50),Buffer.alloc(21*1024*1024),
    await sample('blue').resize(8193,20,{fit:'fill'}).png().toBuffer()]){
    await assert.rejects(annotateImage(args,cwd,()=>input),/media_decode_failed|media_size_limit/);
  }
  for(const rectangles of [[],Array(101).fill(region),...[{x:-1},{y:NaN},{height:Infinity},{width:0},{x:56.1},{label:'a'.repeat(101)}].map(v=>[region,{...region,...v}])])
    await assert.rejects(annotateImage({path,rectangles},cwd,()=>png),/invalid_tool_arguments|markup_rectangle_outside_canvas/);
  let reads=0;
  await assert.rejects(annotateImage(args,cwd,()=>++reads===1?png:Buffer.alloc(0)),/artifact_changed/);
  assert.deepEqual(readdirSync(cwd),[]);
});

test('Main and Worker use the current authorized original, deliver the copy and reject stale paths',async t=>{
  const f=fixture(),{app}=f,threadId='synthetic-main',cwd=app.config.workspace;
  t.after(async()=>{await app.close();rmSync(f.base,{recursive:true,force:true});});
  await app.start();
  const main=f.engines.find(engine=>!engine.worker)!;
  const turn=main.turn.bind(main);
  let prompt='';
  main.turn=(text,options)=>{prompt=text;return turn('stream',options);};
  const a=await sample('yellow').png().toBuffer(),b=await sample('blue').png().toBuffer();
  const outside=join(f.base,'outside.png'),alias=join(cwd,'alias.png'),local=join(cwd,'local.webp');
  writeFileSync(outside,a);symlinkSync(outside,alias);writeFileSync(local,await sample('blue').webp().toBuffer());
  const draw=(path:string,peer=main)=>callEngineMcp(peer,'annotate_image',{path,rectangles:[region]});
  let old='';
  for(const swap of [false,true]){
    const requestId='images-'+swap;
    const upload=async(uploadId:string,data:Buffer,filename='same.png')=>{
      const {assetId,revision}=await app.uploadAttachment({requestId,threadId,uploadId:requestId+uploadId,filename,data:data.toString('base64')});
      return {assetId,revision};
    };
    const A=await upload('left',a),B=await upload('right',b),pdf=await upload('pdf',Buffer.from('%PDF-1.4\n%%EOF'),'test.pdf');
    const note=(image:typeof A,comment:string)=>({kind:'image' as const,source:{kind:'draft-image' as const},image,
      width:64,height:40,annotations:[{id:comment,region,comment}]});
    const {replyId}=app.submitMessage({requestId,text:'check '+outside,attachments:swap?[B,pdf,A]:[A,pdf,B],
      resourceReferences:swap?[note(A,'first'),note(B,'second')]:[note(B,'second')]});
    await until(()=>!!main.pending);
    const path=app.media.originalPath(B),other=app.media.originalPath(A);
    assert.deepEqual(f.nativeImages.at(-1), (swap?[path,other]:[other,path]).map(path=>({path})));
    assert.deepEqual(prompt.match(/Image #\d/g),swap?['Image #2','Image #1']:['Image #2']);
    assert.deepEqual(readFileSync(path),b);
    if(old)await assert.rejects(draw(old),/media_scope_denied/);
    old=path;
    await assert.rejects(draw(outside),/media_scope_denied/);
    await assert.rejects(draw(alias),/artifact_path_denied/);
    const result=await draw(path);
    assert.deepEqual(await pixel(result.path,2,3),red);
    assert.deepEqual(await pixel(result.path,0,0),[0,0,255,255]);
    assert.deepEqual(readFileSync(path),b);
    if(!swap){
      app.store.db.prepare("UPDATE operations SET detailsJson=json_remove(detailsJson,'$.submittedImages') WHERE kind='user_accept' AND scopeId=?").run(requestId);
      await assert.rejects(draw(path),/media_scope_denied/);
      assert.equal((await draw(local)).mime,'image/png');
      chmodSync(cwd,0o500);
      try{await assert.rejects(draw(local),/artifact_path_denied|native_image_output_unconfirmed/);}
      finally{chmodSync(cwd,0o700);}
    }else{
      await openTaskWorker(main,'check',JSON.stringify({path,region,outside}));
      await until(()=>f.engines.some(engine=>engine.worker&&!!engine.pending));
      const worker=f.engines.find(engine=>engine.worker)!;
      assert.equal((await draw(path,worker)).sha256,result.sha256);
      await assert.rejects(draw(outside,worker),/media_scope_denied/);
      app.media.revoke(requestId);
      await assert.rejects(draw(path,worker),/media_scope_denied/);
      await assert.rejects(draw(path),/media_scope_denied/);
    }
    const destination=pathToFileURL(result.path).href,text='[copy](<'+destination+'>)';
    const final={itemId:'copy',phase:'final_answer' as const,text};
    main.emit('agentMessage',{threadId,turnId:main.turnId,...final,completed:true});
    main.pending!({status:'completed',text,messages:[final]});main.pending=undefined;
    await until(()=>app.history.message(replyId)?.status==='completed');
    assert.equal(hash(app.readMessageFile({threadId,messageId:replyId,destination}).bytes),result.sha256);
    await assert.rejects(draw(path),/tool_scope_denied|interaction_/);
    if(!swap){
      const follow=app.message('Image #2 '+path,'no-images');
      await until(()=>!!main.pending);
      assert.deepEqual(f.nativeImages.at(-1),[]);
      await assert.rejects(draw(path),/media_scope_denied/);
      main.pending!({status:'completed',text:'done'});main.pending=undefined;
      await follow;
    }
  }
});

test('a revoked preview is filtered before dispatch and its retained attachment cannot be annotated',async t=>{
  const f=fixture(),{app}=f,threadId='synthetic-main',requestId='filtered';
  t.after(async()=>{await app.close();rmSync(f.base,{recursive:true,force:true});});
  await app.start();
  const main=f.engines.find(engine=>!engine.worker)!;
  const bytes=await sample('blue').png().toBuffer();
  const [source]=await f.attach('upstream',[{filename:'original.png',content:bytes}]);
  const upload=async(uploadId:string)=>{
    const {assetId,revision}=await app.uploadAttachment({requestId,threadId,uploadId,filename:'same.png',data:bytes.toString('base64')});
    return {assetId,revision};
  };
  const image=await upload('filtered'),kept=await upload('kept');
  const hold=app.message('stream','hold');
  await until(()=>!!main.pending);
  const turn=main.turn.bind(main);
  let prompt='';
  main.turn=(text,options)=>{prompt=text;return turn('stream',options);};
  const note={kind:'image' as const,width:64,height:40,annotations:[{id:'note',comment:'check',region}]};
  app.submitMessage({requestId,text:'check',attachments:[image,kept],resourceReferences:[
    {...note,source:source!,image},{...note,source:{kind:'draft-image'},image:kept}]});
  assert.equal(app.history.revokeMessage(threadId,source!.messageId),true);
  main.pending!({status:'completed',text:'done'});main.pending=undefined;
  await hold;
  await until(()=>!!main.pending);
  assert.match(prompt,/来源不可用/);
  assert.deepEqual(prompt.match(/Image #\d/g),['Image #1']);
  assert.deepEqual(f.nativeImages.at(-1),[{path:app.media.originalPath(kept)}]);
  const path=app.media.originalPath(image);
  assert.deepEqual(readFileSync(path),bytes);
  assert.ok(app.history.inputs(threadId,[requestId]).get(requestId)?.attachments?.some(r=>r.assetId===image.assetId));
  await assert.rejects(callEngineMcp(main,'annotate_image',{path,rectangles:[region]}),/media_scope_denied/);
  await openTaskWorker(main,'check',JSON.stringify({path,region}));
  await until(()=>f.engines.some(engine=>engine.worker&&!!engine.pending));
  const worker=f.engines.find(engine=>engine.worker)!;
  await assert.rejects(callEngineMcp(worker,'annotate_image',{path,rectangles:[region]}),/media_scope_denied|preview_source_mismatch/);
  assert.ok(!readdirSync(app.config.workspace).some(file=>file.startsWith('markup-')));
});

for(const mixed of [false,true])test('restoring a filtered source cannot authorize Main, Worker or the reply turn'+(mixed?' when a second source was sent':''),async t=>{
  const f=fixture(),{app}=f,threadId='synthetic-main',requestId='restore';
  t.after(async()=>{await app.close();rmSync(f.base,{recursive:true,force:true});});
  await app.start();
  const main=f.engines.find(engine=>!engine.worker)!;
  const bytes=await sample('blue').png().toBuffer(),local=join(app.config.workspace,'old.png');
  writeFileSync(local,bytes);
  const [old]=app.selectLocalAttachments({threadId,requestId:'old',paths:[local]});
  app.submitMessage({requestId:'old',text:'Original',attachments:[old!]});
  await app.idle();
  const messageId=app.history.inputs(threadId,['old']).get('old')!.id;
  const source={kind:'attachment' as const,messageId,assetId:old!.assetId,revision:old!.revision,sha256:hash(bytes),title:'old.png'};
  const [second]=await f.attach('second',[{filename:'other.png',content:bytes}]);
  const {assetId,revision}=await app.uploadAttachment({threadId,requestId,uploadId:'copy',filename:'copy.png',data:bytes.toString('base64')});
  const image={assetId,revision},path=app.media.originalPath(image);
  const hold=app.message('stream','hold');
  await until(()=>!!main.pending);
  const turn=main.turn.bind(main);
  let prompt='';
  main.turn=(text,options)=>{prompt=text;return turn('stream',options);};
  const note={kind:'image' as const,source,image,width:64,height:40,annotations:[{id:'one',region,comment:'check'}]};
  app.submitMessage({requestId,text:'Inspect',attachments:[image],resourceReferences:mixed?[note,{...note,source:second!}]:[note]});
  unlinkSync(local);
  main.pending!({status:'completed',text:'ready'});main.pending=undefined;
  await hold;
  await until(()=>!!main.pending);
  assert.match(prompt,/来源不可用/);
  assert.deepEqual(f.nativeImages.at(-1),mixed?[{path}]:[]);
  const draw=(peer:typeof main)=>callEngineMcp(peer,'annotate_image',{path,rectangles:[region]});
  const check=async(peer:typeof main)=>{
    if(mixed)assert.equal((await draw(peer)).mime,'image/png');
    else await assert.rejects(draw(peer),/media_scope_denied/);
  };
  if(mixed)await check(main);
  writeFileSync(local,bytes);
  await check(main);
  await openTaskWorker(main,'inspect',JSON.stringify({path,region}));
  await until(()=>f.engines.some(engine=>engine.worker&&!!engine.pending));
  const worker=f.engines.find(engine=>engine.worker)!;
  main.pending!({status:'completed',text:'Working'});main.pending=undefined;
  await until(()=>app.history.inputs(threadId,[requestId]).get(requestId)?.status==='completed');
  await check(worker);
  worker.pending!({status:'completed',text:'Review the image'});
  await until(()=>!!main.pending);
  assert.match(prompt,/worker_reply/);
  await check(main);
  if(mixed){
    assert.equal(app.history.revokeMessage(threadId,second!.messageId),true);
    await assert.rejects(draw(main),/media_scope_denied/);
  }else assert.ok(!readdirSync(app.config.workspace).some(file=>file.startsWith('markup-')));
});
