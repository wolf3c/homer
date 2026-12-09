import {test} from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {PassThrough,Writable} from 'node:stream';
import {readFileSync} from 'node:fs';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import vm from 'node:vm';

const tick=()=>new Promise(resolve=>setImmediate(resolve));
async function fixture({missingThread=false,managementCode}={}){
 const events=[],sent=[],pending=[],children=[],locks=[],faults=[];
 const input=new PassThrough(),output=new Writable({write(_b,_e,done){done();}}),proc=new EventEmitter();
 Object.assign(proc,{env:{},argv:[],execPath:process.execPath});
 let stop,account,power;
 class Journal{
  pending(){return pending;} rejected(){return [];} bindContract(){} bindThread(thread){this.thread=thread;} close(){locks.push('journal-closed');}
 }
 const modules={
  'node:child_process':{fork(){const child=new EventEmitter();child.connected=true;child.pid=421;child.send=value=>sent.push(value);children.push(child);return child;}},
  'node:fs':{existsSync:()=>false,readFileSync(){throw Error('unexpected_source_read');},mkdirSync(){},rmSync(){throw Error('unexpected_cleanup');}},
  './dev-ingress.mjs':{IngressJournal:Journal},
  './state-refresh-timings.mjs':{StateRefreshTimings:class{}},
  './trusted-build.mjs':{verifyBuild(){}},
  './dev-build.mjs':Object.fromEntries(['sourceSnapshot','buildCandidate','buildUiCandidate','backendHash','uiHash','trustedHash','candidateGuard'].map(name=>[name,()=>{throw Error('unexpected_build');}])),
 };
 const dynamic={
  'file:///fixture/dist/desktop-management.js':{desktopManagementAllowed:()=>false},
  'file:///fixture/dist/processes.js':{acquireLock:()=>()=>locks.push('gateway-released')},
  'file:///fixture/dist/desktop-fault-log.js':{writeDesktopFault:(runtime,file,record)=>faults.push({runtime,file,record}),safeDesktopFatalCode:()=>'other'},
 };
 const deadlines=[];
 const context=vm.createContext({process:proc,console,Buffer,setTimeout:(fn,ms)=>{
  if(ms===15000){const timer={fn};deadlines.push(timer);return timer;}
  return setTimeout(fn,ms);
 },clearTimeout,setInterval,clearInterval,performance});
 const synthetic=async exports=>{const m=new vm.SyntheticModule(Object.keys(exports),function(){for(const [k,v]of Object.entries(exports))this.setExport(k,v);},{context});await m.link(()=>{});await m.evaluate();return m;};
 const entry=new vm.SourceTextModule(readFileSync('scripts/dev.mjs','utf8'),{context,initializeImportMeta:meta=>{meta.url='file:///fixture/scripts/dev.mjs';},importModuleDynamically:name=>{assert.ok(dynamic[name],name);return synthetic(dynamic[name]);}});
 await entry.link(name=>synthetic(modules[name]??createRequire(new URL('../scripts/dev.mjs',import.meta.url))(name)));await entry.evaluate();
 const build={directory:'/fixture',config:{runtime:'/fixture/runtime',appData:'/fixture/profile'},boundary:'fixture',schema:'schema',toolsHash:'tools',thread:missingThread?undefined:'original-thread',hash:'build',version:'0.1.0',uiHash:'ui'};
 const done=entry.namespace.runDev({root:'/fixture',input,output,fixedBuild:build,desktop:{bindAccount:fn=>{account=fn;},bindPower:fn=>{power=fn;},bindUpdateStop:fn=>{stop=fn;},onEvent:event=>events.push(event)}});
 await tick();assert.equal(children.length,1);
 const child=children[0];
 if(managementCode){
  child.emit('message',{kind:'management_ready',stateInvalidationProtocol:1,webHistoryProtocol:3});await tick();
  child.emit('message',{kind:'chat_unavailable',code:managementCode});
 }else child.emit('message',{kind:'ready',thread:build.thread});
 await tick();
 return {done,events,sent,pending,children,locks,stop,account,power,input,child,deadlines,faults,cleanup:async()=>{input.write('/quit\n');child.emit('exit',0,null);await done;input.destroy();}};
}
if(!vm.SourceTextModule){
 test('desktop update stop contracts run with VM modules',()=>{
  const env={...process.env};delete env.NODE_TEST_CONTEXT;
  const output=execFileSync(process.execPath,['--import','tsx','--experimental-vm-modules','--test',fileURLToPath(import.meta.url)],{stdio:'pipe',env}).toString();
  assert.match(output,/# tests [1-9]\d*/);
 });
}else{
 for(const confirmed of [true,false])test(`ordinary desktop stop only suppresses the account disconnect after confirmation (${confirmed})`,async()=>{
  const f=await fixture();
  try{
   f.input.write('/quit\n');await tick();
   assert.equal(f.sent.at(-1).kind,'stop');
   f.child.emit('message',{kind:'desktop_stopped',confirmed});
   f.child.emit('exit',0,null);
   assert.equal((await f.done).stoppedConfirmed,confirmed);
   assert.equal(f.events.some(event=>event.kind==='native-account-disconnected'),!confirmed);
  }finally{await f.cleanup();}
 });
 for(const [gatewayStop,hostStopSignal,exitSignal] of [[false,'SIGTERM',null],[false,null,'SIGKILL'],[true,null,null]])
  test(`desktop records shutdown intent and signals separately (${gatewayStop}, ${hostStopSignal??exitSignal})`,async()=>{
   const f=await fixture();try{
    if(gatewayStop){f.input.write('/quit\n');await tick();}
    if(!exitSignal)f.child.emit('message',{kind:'desktop_stopped',confirmed:true,signal:hostStopSignal});
    f.child.emit('exit',exitSignal?null:0,exitSignal);await f.done;
    assert.equal(f.faults.length,1);
    const [{runtime,file,record}]=f.faults;
    assert.equal(runtime,'/fixture/runtime');
    assert.equal(file,'host-exit');
    assert.equal(record.pid,421);
    assert.equal(record.version,'0.1.0');
    assert.equal(record.phase,gatewayStop?'stopping':'running');
    assert.equal(record.gatewayStopRequested,gatewayStop);
    assert.equal(record.hostCleanupConfirmed,exitSignal?null:true);
    assert.equal(record.hostStopSignal,hostStopSignal);
    assert.equal(record.signal,exitSignal);
    assert.equal(record.exitCode,exitSignal?null:0);
    assert.ok(record.startedAt<=record.at);
   }finally{await f.cleanup();}
  });
 test('desktop forwards channel management to the host and returns its receipt',async()=>{
  const f=await fixture();
  try{
   const input={action:'state',input:false},receipt={bindings:[]};
   const pending=f.account('channel-manage',input);
   const request=f.sent.at(-1);
   f.child.emit('message',{kind:'web_result',id:request.id,value:receipt});
   assert.deepEqual(await pending,receipt);
   assert.equal(request.kind,'desktop_account');
   assert.equal(request.method,'channel-manage');
   assert.deepEqual(request.input,input);
  }finally{await f.cleanup();}
 });
 test('desktop power forwards only owner facts and bounded resume/ack controls to the existing host',async()=>{
  const f=await fixture();try{
   assert.equal(typeof f.power,'function');
   const facts={runtimeAvailable:true,executing:true,displayRequired:false,nextScheduledAt:null,channels:[]};
   f.child.emit('message',{kind:'power_acquire',id:3,facts});await tick();
   assert.deepEqual(JSON.parse(JSON.stringify(f.events.at(-1))),{kind:'power_acquire',id:3,facts});
   await f.power('ack',{id:3});assert.deepEqual(JSON.parse(JSON.stringify(f.sent.at(-1))),{kind:'desktop_power_ack',id:3});
   const recheck=f.power('resume'),request=f.sent.at(-1);assert.equal(request.kind,'desktop_power');assert.equal(request.method,'resume');
   f.child.emit('message',{kind:'web_result',id:request.id,value:true});await recheck;
   const passive=f.power('resume',{afterSleep:false}),passiveRequest=f.sent.at(-1);assert.equal(passiveRequest.input.afterSleep,false);
   f.child.emit('message',{kind:'web_result',id:passiveRequest.id,value:true});await passive;
   await assert.rejects(()=>f.power('resume',{afterSleep:'forged'}),/desktop_power_forbidden/);
   await assert.rejects(()=>f.power('shell',{command:'unsafe'}),/desktop_power_forbidden/);
  }finally{await f.cleanup();}
 });
 test('explicit stop work uses the existing handoff without an idle probe',async()=>{
  const f=await fixture();try{
   f.stop(true);await tick();
   assert.equal(f.sent.some(m=>m.kind==='probe'),false);
   assert.equal(f.sent.at(-1).kind,'prepare');
   assert.equal(f.sent.at(-1).stopWork,true);
   f.child.emit('message',{kind:'handoff',thread:'original-thread'});
   f.child.emit('message',{kind:'desktop_stopped',confirmed:true});
   f.child.emit('exit',0,null);
   assert.equal((await f.done).updateStopped,true);
  }finally{await f.cleanup();}
 });
 test('fresh signed-out desktop sends an update receipt only after confirming there is no main thread',async()=>{
  const f=await fixture({missingThread:true,managementCode:'desktop_account_required'});
  try{
   f.stop(true);await tick();
   assert.deepEqual(JSON.parse(JSON.stringify(f.sent.at(-1))),{kind:'prepare',stopWork:true,withoutThread:true});
   f.child.emit('message',{kind:'handoff',thread:null});
   f.child.emit('message',{kind:'desktop_stopped',confirmed:true});await tick();
   assert.deepEqual(f.locks,[]);
   f.child.emit('exit',0,null);
   assert.equal((await f.done).updateStopped,true);
   assert.deepEqual(f.locks,['journal-closed','gateway-released']);
  }finally{await f.cleanup();}
 });
 for(const [name,thread,confirmed] of [['missing',undefined,true],['new', 'new-thread',true],['unconfirmed',null,false]])test(`fresh desktop update keeps the owner when the handoff is ${name}`,async()=>{
  const f=await fixture({missingThread:true,managementCode:'desktop_account_required'});
  try{
   f.stop(true);await tick();assert.equal(f.sent.at(-1).kind,'prepare');
   f.child.emit('message',{kind:'handoff',thread});
   f.child.emit('message',{kind:'desktop_stopped',confirmed});
   f.child.emit('exit',0,null);await tick();
   assert.deepEqual(f.locks,[]);
  }finally{await f.cleanup();}
 });
 for(const name of ['saved thread','startup error','pending work'])test(`management update keeps the owner when there is ${name}`,async()=>{
  const f=await fixture({missingThread:name!=='saved thread',managementCode:name==='startup error'?'desktop_chat_unavailable':'desktop_account_required'});
  try{
   if(name==='pending work')f.pending.push({id:'pending'});
   f.stop(true);await tick();
   assert.equal(f.events.at(-1).kind,'update-busy');
   assert.equal(f.sent.some(message=>message.kind==='prepare'),false);
   assert.deepEqual(f.locks,[]);
  }finally{await f.cleanup();}
 });
 test('management update can retry after the host refuses a handoff',async()=>{
  const f=await fixture({missingThread:true,managementCode:'desktop_account_required'});
  try{
   f.stop(true);await tick();assert.equal(f.sent.at(-1).kind,'prepare');
   f.child.emit('message',{kind:'busy'});await tick();
   assert.equal(f.events.at(-1).kind,'update-busy');
   f.stop(true);await tick();
   assert.equal(f.sent.filter(message=>message.kind==='prepare'&&message.withoutThread).length,2);
  }finally{await f.cleanup();}
 });
 test('a timed-out write keeps blocking explicit update until the original result arrives',async()=>{
  const f=await fixture();
  try{
   const result=assert.rejects(f.account('apply-models',{}),/desktop_account_unconfirmed/);
   const request=f.sent.at(-1);
   f.deadlines.at(-1).fn();
   await result;
   f.stop(true);await tick();
   assert.equal(f.events.at(-1).kind,'update-busy');
   assert.equal(f.sent.some(message=>message.kind==='prepare'),false);
   f.child.emit('message',{kind:'web_result',id:request.id,value:true});await tick();
   f.stop(true);await tick();
   assert.equal(f.sent.at(-1).kind,'prepare');
   assert.equal(f.sent.filter(message=>message.kind==='desktop_account').length,1);
  }finally{await f.cleanup();}
 });
 test('explicit update leaves unaccepted ingress in the journal and does not send prepare',async()=>{
  const f=await fixture();
  try{
   const input={id:'unaccepted',input:{text:'synthetic'}};
   f.pending.push(input);f.stop(true);await tick();
   assert.equal(f.events.at(-1).kind,'update-busy');
   assert.equal(f.sent.some(message=>message.kind==='prepare'),false);
   assert.deepEqual(f.pending,[input]);
  }finally{await f.cleanup();}
 });
 test('safe desktop update freezes ingress and releases gateway only after confirmed host exit, without relaunch',async()=>{
  const f=await fixture();try{
   assert.equal(typeof f.stop,'function','missing safe update-stop binding');f.stop();
   const probe=f.sent.at(-1);assert.equal(probe.kind,'probe');f.child.emit('message',{kind:'upgrade_probe',id:probe.id,safe:true});await tick();
   assert.equal(f.sent.at(-1).kind,'prepare');assert.deepEqual(f.locks,[]);
   f.child.emit('message',{kind:'handoff',thread:'original-thread'});f.child.emit('message',{kind:'desktop_stopped',confirmed:true});await tick();assert.deepEqual(f.locks,[]);
   f.child.emit('exit',0,null);const result=await f.done;assert.equal(result.updateStopped,true);assert.equal(result.stoppedConfirmed,true);assert.equal(f.children.length,1);assert.deepEqual(f.locks,['journal-closed','gateway-released']);
  }finally{await f.cleanup();}
 });
 for(const busy of ['owner','pending','final-check'])test('update '+busy+' remains busy without stopping the owner',async()=>{
  const f=await fixture();try{
   assert.equal(typeof f.stop,'function','missing safe update-stop binding');f.stop();const probe=f.sent.at(-1);
   if(busy==='pending')f.pending.push({id:'unknown'});
   f.child.emit('message',{kind:'upgrade_probe',id:probe.id,safe:busy!=='owner'});await tick();
   if(busy==='final-check')f.child.emit('message',{kind:'busy'});await tick();
   assert.equal(f.events.at(-1).kind,'update-busy');assert.deepEqual(f.locks,[]);assert.equal(f.children.length,1);assert.equal(f.sent.some(m=>m.kind==='stop'),false);
  }finally{await f.cleanup();}
 });
 test('ordinary stop or missing owner confirmation cannot become a successful update stop',async()=>{
  const f=await fixture();try{
   assert.equal(typeof f.stop,'function','missing safe update-stop binding');f.stop();const probe=f.sent.at(-1);f.child.emit('message',{kind:'upgrade_probe',id:probe.id,safe:true});await tick();
   f.child.emit('message',{kind:'handoff',thread:'original-thread'});f.child.emit('exit',0,null);await tick();
   assert.equal(f.events.some(m=>m.kind==='update-stopped'),false);assert.equal(f.children.length,1);assert.deepEqual(f.locks,[]);
  }finally{await f.cleanup();}
 });
 test('missing handoff identity is never accepted as an update stop',async()=>{
  const f=await fixture({missingThread:true});try{
   f.stop();const probe=f.sent.at(-1);f.child.emit('message',{kind:'upgrade_probe',id:probe.id,safe:true});await tick();
   f.child.emit('message',{kind:'handoff'});f.child.emit('message',{kind:'desktop_stopped',confirmed:true});f.child.emit('exit',0,null);await tick();
   assert.deepEqual(f.locks,[],'unknown thread must retain the owner');assert.equal(f.children.length,1);
  }finally{await f.cleanup();}
 });

 for(const kind of ['pending','in-flight','account-write'])test('existing '+kind+' blocks update before probing, without clearing work',async()=>{
  const f=await fixture();try{
   if(kind==='pending')f.pending.push({id:'unknown'});
   if(kind==='in-flight')f.input.write('/status\n');
   if(kind==='account-write')void f.account('connect').catch(()=>{});
   await tick();f.stop();assert.equal(f.events.at(-1).kind,'update-busy');assert.equal(f.sent.some(m=>m.kind==='probe'),false);assert.deepEqual(f.locks,[]);
  }finally{await f.cleanup();}
 });
 test('prepare freeze rejects new account actions until an explicit busy response restores the owner',async()=>{
  const f=await fixture();try{
   f.stop();const probe=f.sent.at(-1);f.child.emit('message',{kind:'upgrade_probe',id:probe.id,safe:true});await tick();
   await assert.rejects(f.account('connect'),/desktop_account_unavailable/);assert.equal(f.sent.at(-1).kind,'prepare');
   f.child.emit('message',{kind:'busy'});await tick();f.stop();assert.equal(f.sent.at(-1).kind,'probe');assert.deepEqual(f.locks,[]);
  }finally{await f.cleanup();}
 });

}
