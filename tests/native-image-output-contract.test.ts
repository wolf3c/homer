import {crc32} from 'node:zlib';
import{test}from'node:test';import assert from'node:assert/strict';import{mkdtempSync,mkdirSync,readdirSync,realpathSync,rmSync,writeFileSync}from'node:fs';import{join}from'node:path';import{tmpdir}from'node:os';import{CodexEngine}from'../src/engine.js';
const png='iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGOI6tkCRwzEcQCU8hmhmgeEcAAAAABJRU5ErkJggg==';
function fixture(){const dir=mkdtempSync(join(realpathSync(tmpdir()),'homer-native-image-'));const config={workspace:dir,runtime:join(dir,'runtime'),codexHome:join(dir,'codex'),nativeCodexHome:join(dir,'codex'),codexBin:'/synthetic',model:'synthetic',requiresOpenaiAuth:false,stopGraceMs:100};const engine=new CodexEngine(config,{cwd:dir,readRoots:[],tools:[],instructions:'Synthetic',nativeTools:'worker'},async()=>({})) as any;engine.threadId='owned';engine.turnId='current';engine.active={text:'',nativeImageCount:0};return{dir,engine,event:(thread='owned',turn='current',result=png)=>JSON.stringify({method:'item/completed',params:{threadId:thread,turnId:turn,item:{type:'imageGeneration',id:'native-image',status:'completed',result,savedPath:'/never-read-native-files-or-credentials'}}}),close:()=>rmSync(dir,{recursive:true,force:true})};}
test('completed native image bytes are saved only for the current live thread and turn',async()=>{const f=fixture();try{await f.engine.receive(f.event('other'));await f.engine.receive(f.event('owned','old'));assert.equal(readdirSync(f.dir).length,0);await f.engine.receive(f.event());assert.equal(readdirSync(f.dir).filter(n=>n.endsWith('.png')).length,1);f.engine.active=undefined;await f.engine.receive(f.event('owned','current','invalid'));assert.equal(readdirSync(f.dir).length,1);}finally{f.close();}});
test('image output persistence failure is explicit and cannot end the active model turn',async()=>{const f=fixture();try{const active=f.engine.active;await f.engine.receive(f.event('owned','current','invalid'));assert.equal(f.engine.active,active);assert.equal(active.nativeOutputError,'native_image_output_invalid');assert.equal(readdirSync(f.dir).length,0);}finally{f.close();}});
test('large image notifications require the live native scope and retain the global frame ceiling',async()=>{const f=fixture();try{const original=Buffer.from(png,'base64'),chunk=Buffer.alloc(2*1024*1024+12,120);chunk.writeUInt32BE(chunk.length-12);chunk.write('tEXtComment\0',4);chunk.writeUInt32BE(crc32(chunk.subarray(4,-4)),chunk.length-4);const data=Buffer.concat([original.subarray(0,-12),chunk,original.subarray(-12)]).toString('base64');for(const [thread,turn]of[['other','current'],['owned','old']])await assert.rejects(()=>f.engine.receive(f.event(thread,turn,data)),/engine_message_too_large/);await f.engine.receive(f.event('owned','current',data));assert.equal(readdirSync(f.dir).filter(n=>n.endsWith('.png')).length,1);await assert.rejects(()=>f.engine.receive('x'.repeat(32*1024*1024+1)),/engine_message_too_large/);}finally{f.close();}});
test('native image replay is idempotent and at least twelve distinct items persist in one turn',async()=>{
 const f=fixture();try{
  const files:unknown[]=[];f.engine.on('nativeGeneratedFile',(file:unknown)=>files.push(file));
  await f.engine.receive(f.event());await f.engine.receive(f.event());assert.equal(readdirSync(f.dir).length,1);
  for(let i=1;i<12;i++){const e=JSON.parse(f.event());e.params.item.id='image-'+i;await f.engine.receive(JSON.stringify(e));await f.engine.receive(JSON.stringify(e));}
  assert.equal(readdirSync(f.dir).length,12);assert.equal(files.length,12);assert.equal(f.engine.active.nativeOutputError,undefined);
  const invalid=JSON.parse(f.event('owned','current','invalid'));invalid.params.item.id='invalid-after-twelve';await f.engine.receive(JSON.stringify(invalid));
  assert.equal(f.engine.active.nativeOutputError,'native_image_output_invalid');assert.equal(readdirSync(f.dir).length,12);
 }finally{f.close();}
});

test('a trusted savedPath delivers a valid original with no second write',async()=>{
 const f=fixture();
 try{
  const image=join(f.dir,'codex','generated_images','fixture.png');
  mkdirSync(join(f.dir,'codex','generated_images'),{recursive:true});
  writeFileSync(image,Buffer.from(png,'base64'));
  const event=JSON.parse(f.event('owned','current','not needed'));
  event.params.item.savedPath=image;
  const files:{path:string}[]=[];
  f.engine.on('nativeGeneratedFile',(file:{path:string})=>files.push(file));
  await f.engine.receive(JSON.stringify(event));
  assert.deepEqual(files.map(file=>file.path),[image]);
  assert.deepEqual(readdirSync(f.dir),['codex']);
 }finally{f.close();}
});

test('local display collects only validated saved paths and never writes inline image bytes',async()=>{
 const f=fixture();
 try{
  f.engine.active.savedImagePathsOnly=true;
  const first=JSON.parse(f.event());
  await f.engine.receive(JSON.stringify(first));
  assert.deepEqual(readdirSync(f.dir),[]);
  assert.equal(f.engine.active.nativeOutputError,'native_image_output_invalid');
  const directory=join(f.dir,'codex','generated_images');
  mkdirSync(directory,{recursive:true});
  const images=['one.png','two.png'].map(name=>join(directory,name));
  for(const [index,file] of images.entries()){
   writeFileSync(file,Buffer.from(png,'base64'));
   const event=JSON.parse(f.event('owned','current',''));
   Object.assign(event.params.item,{id:'saved-'+index,savedPath:file});
   await f.engine.receive(JSON.stringify(event));
   await f.engine.receive(JSON.stringify(event));
  }
  assert.deepEqual(f.engine.active.nativeOutputPaths,images);
  assert.deepEqual(readdirSync(f.dir),['codex']);
 }finally{f.close();}
});
