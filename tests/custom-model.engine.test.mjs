import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {CodexEngine,codexVersion} from '../src/engine.ts';
import {memberRuntimeConfig,resolveMemberSelection} from '../src/member-models.ts';
import {Store} from '../src/store.ts';
import {NativeThreadBindings} from '../src/native-thread-bindings.ts';

for(const role of ['main','worker'])for(const phase of ['empty','idle','tools','smaller window']){
 test('custom model cold restart '+role+' '+phase,{timeout:45000},async t=>{
  const codexBin=process.env.HOMER_TEST_CODEX_BIN;
  assert.ok(codexBin);assert.equal(codexVersion(codexBin),'codex-cli 0.180.0');
  const root=mkdtempSync('/private/tmp/homer-handoff-');
  const saved=process.env;
  const path=name=>join(root,name);
  for(const d of ['runtime','workspace','codex','home','tmp'])mkdirSync(path(d),{mode:0o700});
  process.env={PATH:saved.PATH,HOME:path('home'),CODEX_HOME:path('codex'),TMPDIR:path('tmp'),HOMER_DEEPSEEK_TOKEN:'synthetic-A',NO_PROXY:'127.0.0.1'};
  for(const folder of ['memories','memories_v2']){
   mkdirSync(path('codex/'+folder));
   writeFileSync(path('codex/'+folder+'/memory_summary.md'),'# Separate task\nUNRELATED_TASK_SUMMARY\n');
  }
  writeFileSync(path('codex/config.toml'),'[features]\nplugins=false\n[memories]\ngenerate_memories=false\n');
  const smaller=phase==='smaller window';
  const calls=[];
  let failure,engine,toolTurn=false;
  const listen=async side=>{
   const server=createServer(async(req,res)=>{
    try{
     assert.equal(req.url,'/v1/responses');
     let body='';for await(const part of req)body+=part;
     const data=JSON.parse(body);
     if(data.client_metadata?.['x-openai-subagent']==='memory_consolidation'){res.writeHead(403).end();return;}
     assert.ok(!Object.hasOwn(data,'previous_response_id'));assert.equal(data.store,false);
     assert.equal(req.headers.authorization,'Bearer synthetic-'+(side==='A'?'A':calls.some(c=>c.side==='B')?'C':'B'));
     if(!smaller||side==='A')assert.equal(data.reasoning.effort,side==='A'?'medium':'high');
     assert.ok(!body.includes('homer-internal-'));
     if(side==='B')assert.ok(!body.includes('UNRELATED_TASK_SUMMARY'),'unrelated shared summary');
     if(side==='A'&&calls.length===0)assert.ok(body.includes('UNRELATED_TASK_SUMMARY'),'positive memory control');
     calls.push({side,input:JSON.stringify(data.input)});
     if(smaller&&side==='B'||data.input.at(-1)?.content?.some(p=>p.text==='CONTEXT_ERROR')){
      res.writeHead(400,{'content-type':'application/json'}).end(JSON.stringify({error:{message:'private detail',code:'context_length_exceeded'}}));return;
     }
     if(data.input.at(-1)?.content?.some(p=>p.text==='ROUTING_ERROR')){
      res.writeHead(400,{'content-type':'application/json'}).end(JSON.stringify({error:{message:'insufficient_quota',code:'insufficient_quota'}}));return;
     }
     const id='resp_'+side+'_'+calls.length,tool=toolTurn;
     toolTurn=false;
     const item=tool?{id:'fc-'+id,type:'custom_tool_call',call_id:'tool1',name:'exec',input:"text(['HANDOFF','RECEIPT'].join('_'))"}:
      {id:'msg-'+id,type:'message',role:'assistant',content:[{type:'output_text',text:'ANSWER_'+id,annotations:[]}]};
     const inputTokens=smaller?299999:10;
     const response={id,object:'response',model:data.model,status:'completed',output:[item],usage:{input_tokens:inputTokens,output_tokens:1,total_tokens:inputTokens+1}};
     const events=[{type:'response.created',response:{...response,status:'in_progress',output:[]}},{type:'response.output_item.added',output_index:0,item},{type:'response.output_item.done',output_index:0,item},{type:'response.completed',response}];
     res.writeHead(200,{'Content-Type':'text/event-stream'}).end(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''));
    }catch(error){failure??=error;res.writeHead(400).end();}
   });
   await new Promise(r=>server.listen(0,'127.0.0.1',r));
   return server;
  };
  const a=await listen('A'),b=await listen('B');
  const origin=s=>'http://127.0.0.1:'+s.address().port;
  const selection=resolveMemberSelection(null);
  selection[role]=selection.main;
  const desktopConnection=memberRuntimeConfig(selection,origin(a));
  if(smaller)desktopConnection[role].context={contextWindow:500000,autoCompactTokenLimit:450000,autoCompactTokenLimitScope:'total'};
  const config={workspace:path('workspace'),runtime:path('runtime'),codexHome:path('codex'),nativeCodexHome:path('codex'),codexBin,model:'unused',requiresOpenaiAuth:false,stopGraceMs:1000,desktopModelSource:'website',dailyDeepSeek:true,pauseOldDesktopWork:true,desktopResources:{bundleRoot:root,manifestSha256:'a'.repeat(64)},desktopConnection,member:{subject:'test',overrides:{}}};
  const store=new Store(path('bindings.sqlite')),bindings=new NativeThreadBindings(store);
  const create=(threadId,customModels)=>{
   return new CodexEngine({...config,customModels},{role,threadId,initialThreadName:'Synthetic',nativeTools:role,nativeThreads:bindings,cwd:config.workspace,readRoots:[],instructions:'Offline synthetic test.',tools:[]},async()=>{throw Error('unexpected tool');});
  };
  try{
   if(phase==='empty'){
    for(const locked of [{invalid:true},{unavailable:true}]){
     engine=create(undefined,locked);
     await assert.rejects(engine.start(),/engine_model_unavailable/);
     assert.equal(await engine.close(),true);
     assert.equal(calls.length,0);
    }
   }
   engine=create();
   const thread=await engine.start();
   const restart=async key=>{
    assert.equal(await engine.close(),true);
    const batch={available:[selection.main.model],compatible:[],engine:engineVersion,catalog:catalogVersion()};
    const custom=key?serviceRows(origin(b)+'/v1','synthetic-'+key,batch,{},undefined,{[role]:{model:selection.main.model,effort:'high'}}):undefined;
    engine=create(thread,custom);
    assert.equal(await engine.start(),thread);
   };
   const send=async text=>{
    const result=await engine.turn(text,{onStarted:id=>bindings.bindTurn(thread,engine.nativeThreadId,id,()=>true)});
    assert.ifError(failure);assert.equal(result.status,'completed',result.errorCode);
    assert.equal(engine.threadId,thread);
   };
   if(smaller){
    assert.equal(engine.config.context.contextWindow,500000);
    await send('FIRST_USER'+' a'.repeat(300000)+'END_USER');
    toolTurn=true;
    await send('SECOND_USER');
    await restart('B');
    assert.equal(engine.config.context.contextWindow,272000);
    const result=await engine.turn('NEW_USER');
    assert.ifError(failure);
    assert.equal(result.errorCode,'custom_model_context_exceeded');
    assert.deepEqual(calls.map(c=>c.side),['A','A','A','B']);
    assert.doesNotMatch(calls[3].input,/NEW_USER/);
    await restart();
    await send('BACK_ON_A');
    assert.deepEqual(calls.map(c=>c.side),['A','A','A','B','A']);
    for(const marker of ['FIRST_USER','END_USER','ANSWER_resp_A_1','SECOND_USER','HANDOFF_RECEIPT','ANSWER_resp_A_3']){
     assert.ok(calls[3].input.includes(marker),marker);
     assert.ok(calls[4].input.includes(marker),marker);
    }
    return;
   }
   if(phase!=='empty')await send('FIRST_USER');
   if(phase==='tools'){
    toolTurn=true;
    await send('SECOND_USER');
    assert.deepEqual(calls.map(c=>c.side),['A','A','A']);
    assert.match(calls[2].input,/HANDOFF_RECEIPT/);
   }
   await restart('B');
   await send('NEW_USER');
   const first=calls.at(-1);
   assert.equal(first.side,'B');assert.match(first.input,/NEW_USER/);
   if(phase!=='empty')for(const marker of ['FIRST_USER','ANSWER_resp_A_1'])assert.ok(first.input.includes(marker),marker);
   if(phase==='tools')for(const marker of ['SECOND_USER','HANDOFF_RECEIPT','ANSWER_resp_A_3'])assert.ok(first.input.includes(marker),marker);
   await restart('C');
   await send('KEY_CHANGED');
   assert.equal(calls.at(-1).side,'B');assert.match(calls.at(-1).input,/NEW_USER/);
   if(phase==='idle'){
    const before=calls.length;
    assert.equal((await engine.turn('CONTEXT_ERROR')).errorCode,'custom_model_context_exceeded');
    assert.equal(calls.length,before+1);
    assert.equal((await engine.turn('ROUTING_ERROR')).errorCode,'custom_model_request_failed');
   }
   await restart();
   if(phase==='idle'){
    const denied=await engine.turn('ROUTING_ERROR');
    assert.ifError(failure);assert.equal(calls.at(-1).side,'A');
    assert.equal(denied.errorCode,'engine_quota_insufficient');
   }
   await send('BACK_ON_A');
   assert.equal(calls.at(-1).side,'A');assert.match(calls.at(-1).input,/KEY_CHANGED/);
   t.diagnostic(JSON.stringify({role,phase,routes:calls.map(c=>c.side),threadPreserved:true}));
  }finally{
   await engine?.close();store.close();
   for(const server of [a,b]){server.closeAllConnections();await new Promise(r=>server.close(r));}
   process.env=saved;rmSync(root,{recursive:true,force:true});
  }
 });
}

import {gzipSync} from 'node:zlib';
import {startHostStateTiming} from '../src/host-state-timing.ts';
import {customEditor,customVersion,unlockModels} from '../src/custom-models.ts';
import {probeNative} from '../src/custom-probe.ts';
import {serviceRows,detectModels,catalogVersion,engineVersion} from '../src/custom-service.ts';
import {customServiceModels} from '../src/member-models.ts';

test('isolated native probes keep one identity per model, block unexpected tools and drain paired requests',{timeout:120000},async t=>{
 const codexBin=process.env.HOMER_TEST_CODEX_BIN;
 assert.equal(codexVersion(codexBin),'codex-cli 0.180.0');
 const calls=[],models=customServiceModels().map(m=>m.slug);
 let phase='batch',waiting=0;
 const arrived=Promise.withResolvers();
 const server=createServer(async(req,res)=>{
  let body='';for await(const b of req)body+=b;
  const data=JSON.parse(body);
  const kind=data.text?.format?.schema?.properties?.rollout_summary?'extract':data.client_metadata?.['x-openai-subagent'];
  calls.push({kind,model:data.model,effort:data.reasoning.effort,path:req.url,ua:req.headers['user-agent'],origin:req.headers.originator,
   auth:req.headers.authorization==='Bearer synthetic',metadata:!!req.headers['x-client-request-id']});
  if(phase==='timeout'||phase==='cancel'){
   res.writeHead(404);res.write('sensitive-body');
   if(++waiting===2)arrived.resolve();
   return;
  }
  if(phase==='interrupted'){
   res.writeHead(404);res.write('partial');setImmediate(()=>res.destroy());return;
  }
  if(phase==='disconnect'){res.destroy();return;}
  if(phase==='batch'&&data.model!==models[1]&&req.headers['user-agent'].startsWith('homer/')){
   res.writeHead(404).end();return;
  }
  const entry={id:'msg-'+calls.length,...(phase==='unsafe'?
   {type:'custom_tool_call',name:'exec',input:'text("verified")',call_id:'test'}:
   {type:'message',role:'assistant',content:[{type:'output_text',text:'OK'}]})};
  const response={id:'resp-'+calls.length,object:'response',model:data.model,status:'completed',output:[entry]};
  const events=[{type:'response.created',response:{...response,status:'in_progress',output:[]}},
   {type:'response.output_item.done',output_index:0,item:entry},{type:'response.completed',response}];
  if(phase==='terminal'&&models.slice(0,6).includes(data.model)&&req.headers['user-agent'].startsWith('homer/')){
   const status=new Map([[models[3],201],[models[4],202],[models[5],204]]).get(data.model);
   if(status){
    res.writeHead(status,{'content-type':'application/json'}).end(status===204?undefined:'{"status":"queued"}');
    return;
   }
   events.length=1;
   if(data.model===models[1]){
    events.push({type:'response.output_text.delta',delta:'partial'});
    res.useChunkedEncodingByDefault=false;
    res.setHeader('connection','close');
   }
   if(data.model===models[2])events.push({type:'response.failed',response:{id:response.id,status:'failed',error:{code:'synthetic'}}});
  }
  if(phase==='event-name'){
   if(data.model===models[0])events.splice(1,2,{type:'response.failed',response:{id:response.id,status:'failed'}});
   for(const e of events)e.name=e.type;
   if(data.model===models[0])events.at(-1).name='response.in_progress';
   if(data.model===models[1])events.at(-1).name='response.failed';
  }
  if(phase==='completed-error')response.error={code:'synthetic_error'};
  if(phase==='no-mime')events.splice(1,0,{type:'response.metadata',response_id:response.id,sequence_number:1,metadata:{}});
  const wire=(phase==='only-completed'?events.slice(-1):events).map(({name,...e})=>
   (name?'event: '+name+'\n':'')+'data: '+JSON.stringify(e)+'\n\n').join('');
  const headers=phase==='no-mime'?{}:{'content-type':phase==='wrong-mime'?'text/html':'text/event-stream'};
  res.writeHead(200,{...headers,...(phase==='gzip'?{'content-encoding':'gzip'}:{})}).end(phase==='gzip'?gzipSync(wire):wire);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port+'/prefix';
 t.after(()=>{server.closeAllConnections();server.close();});
 const config={codexBin,desktopResources:{bundleRoot:process.cwd(),manifestSha256:'a'.repeat(64)},
  desktopConnection:memberRuntimeConfig(resolveMemberSelection(null),'http://127.0.0.1:1')};
 const rows=(main=resolveMemberSelection(null).main,compatible=false)=>({url,key:'synthetic',choices:{main},
  batch:{available:[main.model],compatible:compatible?[main.model]:[],engine:engineVersion,catalog:catalogVersion()}});
 const probe=(model,compatible)=>probeNative(config,rows(model,compatible),t.signal);
 const result=await detectModels(t.signal,probe);
 assert.deepEqual(result.available,models);
 assert.deepEqual(result.compatible,models.filter(m=>m!==models[1]));
 const expected=models.flatMap(m=>m===models[1]?[[m,false]]:[[m,false],[m,true]]);
 const ordered=items=>items.map(c=>[c.model,c.ua.startsWith('codex-tui/')]).sort(([a],[b])=>models.indexOf(a)-models.indexOf(b));
 assert.deepEqual(ordered(calls),expected);
 assert.ok(calls.every(c=>!c.kind));
 phase='unsafe';
 assert.deepEqual(await probeNative(config,rows(),t.signal),{failure:'response',status:200});
 assert.equal(calls.length,expected.length+1);
 for(const c of calls)assert.match(c.ua,/^(homer|codex-tui)\/0\.180\.0 /);
 for(phase of ['only-completed','completed-error','wrong-mime'])
  assert.deepEqual(await probeNative(config,rows(),t.signal),{failure:phase==='completed-error'?'connection':'response',status:200},phase);
 phase='disconnect';
 const before=calls.length;
 assert.deepEqual(await probeNative(config,rows(),t.signal),{failure:'connection',status:undefined});
 assert.equal(calls.length,before+1);
 phase='interrupted';
 assert.deepEqual(await probeNative(config,rows(),t.signal),{failure:'connection',status:404});
 phase='no-mime';
 assert.equal(await probeNative(config,rows(),t.signal),undefined);
 phase='gzip';
 assert.equal(await probeNative(config,rows(),t.signal),undefined);
 phase='direct';
 const direct=rows({model:'deepseek-flash',effort:'high'});
 assert.equal(await probeNative(config,direct,t.signal),undefined);
 phase='terminal';
 const start=calls.length;
 const terminal=await detectModels(t.signal,probe);
 assert.deepEqual(ordered(calls.slice(start)),
  models.flatMap(m=>m===models[2]?[[m,false],[m,true]]:[[m,false]]));
 assert.deepEqual(terminal.failures.map(f=>f.failure),Array(5).fill('connection'));
 assert.deepEqual(terminal.available,[models[2],...models.slice(6)]);
 assert.deepEqual(terminal.compatible,[models[2]]);
 phase='event-name';
 const beforeNames=calls.length;
 const named=await detectModels(t.signal,probe);
 assert.deepEqual(ordered(calls.slice(beforeNames)).map(([model])=>model),models);
 assert.deepEqual(named.available,models.slice(2));
 assert.deepEqual(named.failures.map(f=>f.failure),['connection','connection']);
 const traces=[];
 startHostStateTiming(row=>{if(row.event==='custom_probe')traces.push(row);});
 t.after(()=>startHostStateTiming(undefined));
 phase='cancel';
 const cancel=new AbortController(),baseline=calls.length;
 const signal=AbortSignal.any([cancel.signal,t.signal]);
 let active=0;
 const canceled=assert.rejects(detectModels(signal,async selection=>{
  active++;
  try{return await probeNative(config,rows(selection),signal);}
  finally{active--;}
 }),{name:'AbortError'});
 await arrived.promise;
 assert.equal(active,2);
 cancel.abort();
 await canceled;
 assert.equal(active,0);
 assert.equal(calls.length,baseline+2);
 phase='timeout';
 const started=Date.now();
 assert.deepEqual(await probeNative(config,rows(),t.signal,'test-id'),{failure:'connection',status:404});
 assert.ok(Date.now()-started>=29900);
 assert.equal(calls.length,baseline+3);
 assert.deepEqual(traces.map(r=>[r.requestId,r.request,r.status,r.terminal]),[['test-id',1,404,'unknown']]);
 assert.doesNotMatch(JSON.stringify(traces),/sensitive-body|synthetic|127\.0\.0\.1|Bearer/);
 assert.ok(calls.every(c=>c.auth&&c.metadata&&c.path==='/prefix/responses'&&c.origin==='homer'));
});

import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
test('cold restart twice before the first turn preserves a named segment and uses only the persisted route',{timeout:45000},async t=>{
 const root=mkdtempSync('/private/tmp/homer-unified-switch-'),home=join(root,'codex');
 const saved=process.env;
 for(const dir of ['runtime','workspace','codex','home','tmp'])mkdirSync(join(root,dir),{mode:0o700});
 process.env={PATH:saved.PATH,HOME:join(root,'home'),CODEX_HOME:home,TMPDIR:join(root,'tmp'),HOMER_DEEPSEEK_TOKEN:'member',NO_PROXY:'127.0.0.1'};
 const started=Promise.withResolvers(),release=Promise.withResolvers(),calls=[];
 let rounds=0;
 const routed=[];
 const server=createServer(async(req,res)=>{
  let body='';for await(const b of req)body+=b;
  const data=JSON.parse(body),memory=data.client_metadata?.['x-openai-subagent']==='memory_consolidation';
  routed.push([data.model,data.reasoning?.effort,memory]);
  calls.push([req.headers.authorization,memory,body.includes('old-receipt')]);
  const id=randomId();
  if(memory&&++rounds===2){
   started.resolve();await release.promise;
   writeFileSync(join(home,'memories_v2','memory_summary.md'),"v1\n## User Profile\nSynthetic\n## User preferences\nNone\n## General Tips\nNone\n## What's in Memory\nNone\n");
  }
  const item=memory&&rounds===1?{type:'custom_tool_call',id,call_id:id,name:'exec',input:'text(["old","receipt"].join("-"))'}:
   {type:'message',role:'assistant',id,content:[{type:'output_text',text:'OK',annotations:[]}]};
  const response={id,object:'response',model:data.model,status:'completed',output:[item]};
  res.writeHead(200,{'content-type':'text/event-stream'}).end([{type:'response.created',response:{...response,status:'in_progress',output:[]}},
   {type:'response.output_item.done',output_index:0,item},{type:'response.completed',response}].map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''));
 });
 function randomId(){return 'synthetic-'+calls.length;}
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const origin='http://127.0.0.1:'+server.address().port;
 const config={workspace:join(root,'workspace'),runtime:join(root,'runtime'),codexHome:home,nativeCodexHome:home,codexBin:saved.HOMER_TEST_CODEX_BIN,
  model:'unused',requiresOpenaiAuth:false,stopGraceMs:1000,desktopModelSource:'website',dailyDeepSeek:true,pauseOldDesktopWork:true,
  desktopResources:{bundleRoot:root,manifestSha256:'a'.repeat(64)},desktopConnection:memberRuntimeConfig(resolveMemberSelection(null),origin),member:{subject:'synthetic',overrides:{}}};
 const make=key=>serviceRows(origin+'/v1',key,{available:customServiceModels().map(m=>m.slug),compatible:[],engine:engineVersion,catalog:catalogVersion()},{});
 const store=new Store(join(root,'bindings.sqlite')),bindings=new NativeThreadBindings(store);
 const create=threadId=>new CodexEngine(config,{threadId,initialThreadName:'荷马主对话',role:'main',nativeTools:'main',nativeThreads:bindings,cwd:config.workspace,readRoots:[],instructions:'Synthetic.',tools:[]},async()=>assert.fail());
 let engine=create();
 try{
  const id=await engine.start();
  assert.equal(engine.canRestart,false);
  assert.equal(await engine.close(),true);
  config.customModels=make('A');
  engine=create(id);
  assert.equal(await engine.start(),id);
  const segment=engine.nativeThreadId;
  assert.equal(segment,id);
  assert.equal(await engine.close(),true);
  engine=create(id);
  assert.equal(await engine.start(),id);
  assert.equal(engine.nativeThreadId,segment);
  assert.equal(calls.length,0);
  assert.equal((await engine.turn('FIRST')).status,'completed');
  await started.promise;
  const storage={isEncryptionAvailable:()=>true,encryptString:value=>Buffer.from(value),decryptString:b=>b.toString()};
  const editor=customEditor(storage,()=>({}),async trial=>trial.choices.main.model==='deepseek-flash'?undefined:{failure:'connection'});
  const {rows}=await editor.prepare('synthetic',{expected:customVersion(),url:origin+'/v1',key:'B'},()=>true);
  const next=unlockModels(storage,'synthetic',JSON.parse(JSON.stringify(rows)));
  assert.equal(config.customModels.key,"A");
  assert.deepEqual(calls.filter(c=>c[1]),[['Bearer A',true,false],['Bearer A',true,true]]);
  release.resolve();
  const db=new DatabaseSync(join(home,'memories_v2_1.sqlite'),{readOnly:true});
  try{
   const job=db.prepare("select status from jobs where kind='memory_consolidate_global'");
   while(job.get()?.status==='running')await delay(10,undefined,{signal:t.signal});
   assert.equal(job.get()?.status,'done');
  }finally{db.close();}
  const before=calls.length;
  assert.equal(await engine.close(),true);
  // Failed save: the untouched profile still selects A.
  engine=create(id);
  assert.equal(await engine.start(),id);
  assert.equal(calls.length,before);
  assert.equal((await engine.turn('SECOND')).status,'completed');
  assert.equal(calls.at(-1)[0],'Bearer A');
  assert.equal(await engine.close(),true);
  config.customModels=next;
  engine=create(id);
  await engine.start();
  assert.equal(engine.threadId,id);
  assert.equal((await engine.turn('THIRD')).status,'completed');
  assert.equal(calls.at(-1)[0],'Bearer B');
  assert.ok(routed.some(([model,effort,memory])=>!memory&&model==='deepseek-flash'&&effort==='high'));
  assert.equal(await engine.close(),true);
  delete config.customModels;
  engine=create(id);
  assert.equal(await engine.start(),id);
  assert.equal((await engine.turn('FOURTH')).status,'completed');
  assert.equal(calls.at(-1)[0],'Bearer member');
 }finally{
  release.resolve();await engine.close();server.closeAllConnections();server.close();store.close();process.env=saved;
  rmSync(root,{recursive:true,force:true});
 }
});

import {fork} from 'node:child_process';
import {once} from 'node:events';
for(const cancel of [false,true])test('ordinary host stop drains two active catalog engines, prior cancel='+cancel,{timeout:45000},async t=>{
 const root=mkdtempSync('/private/tmp/homer-probe-stop-'),home=join(root,'codex');
 for(const dir of ['runtime','workspace','codex','home','tmp'])mkdirSync(join(root,dir),{mode:0o700});
 const calls=[],events=[];
 const server=createServer((req,res)=>{
  req.resume();calls.push(res);
  res.writeHead(404);res.write('pending');
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port;
 // Source tests run under Node, outside the packaged desktop image decoder.
 const preload=`import {registerHooks} from 'node:module';
 registerHooks({resolve(id,context,next){
  if(context.parentURL?.endsWith('/dev-host.ts')&&id==='./media-decode.js')
   return {shortCircuit:true,url:'data:text/javascript,export function configureDesktopImageDecoder(){}'};
  return next(id,context);
 }});`;
 const child=fork('src/dev-host.ts',[],{execArgv:['--import','tsx','--import','data:text/javascript,'+encodeURIComponent(preload)],env:{PATH:process.env.PATH,HOME:join(root,'home'),
  CODEX_HOME:home,TMPDIR:join(root,'tmp'),NO_PROXY:'127.0.0.1',TSX_DISABLE_CACHE:'1'}});
 const exit=once(child,'exit');
 child.on('message',m=>{
  if(m.kind==='desktop_stopped')m.openRequests=calls.filter(res=>!res.destroyed).length;
  events.push(m);
 });
 try{
  child.send({kind:'init',desktop:true,config:{workspace:join(root,'workspace'),runtime:join(root,'runtime'),codexHome:home,
   nativeCodexHome:home,codexBin:process.env.HOMER_TEST_CODEX_BIN,desktopResources:{bundleRoot:process.cwd(),manifestSha256:'a'.repeat(64)},
   model:'unused',requiresOpenaiAuth:false,stopGraceMs:1000,desktopAdopted:true,desktopProfile:root,pauseOldDesktopWork:true,
   desktopModelSource:'website',dailyDeepSeek:true,desktopConnection:memberRuntimeConfig(resolveMemberSelection(null),url),
   member:{subject:'synthetic',overrides:{}}}});
  const until=async ready=>{
   const end=Date.now()+8000;
   while(!ready()){
    assert.ok(child.connected&&Date.now()<end,JSON.stringify(events.map(m=>[m.kind,m.error,m.code])));
    await delay(10,undefined,{signal:t.signal});
   }
  };
  await until(()=>events.some(m=>m.kind==='management_ready'));
  for(const {slug:model,default_reasoning_level:effort} of customServiceModels().slice(0,2)){
   const rows={url,key:'synthetic',choices:{main:{model,effort}},batch:{available:[model],compatible:[],engine:engineVersion,catalog:catalogVersion()}};
   child.send({kind:'desktop_account',method:'apply-member-model',id:model,input:{subject:'synthetic',custom:{probe:{rows}}}});
  }
  await until(()=>calls.length===2);
  const start=Date.now();
  if(cancel)child.send({kind:'desktop_account',method:'apply-member-model',id:'cancel',input:{subject:'synthetic',custom:{probe:{cancel:true}}}});
  child.send({kind:'stop'});
  assert.deepEqual(await exit,[0,null]);
  t.diagnostic('Host stopped in '+(Date.now()-start)+' ms');
  assert.ok(Date.now()-start<20000);
  assert.ok(calls.every(res=>res.destroyed));
  assert.deepEqual(events.filter(m=>m.kind==='desktop_stopped').map(m=>[m.confirmed,m.openRequests]),[[true,0]]);
  assert.ok(!events.some(m=>m.kind==='fatal'||m.kind==='web_result'&&m.id!=='cancel'));
 }finally{
  server.closeAllConnections();server.close();
  if(child.connected)child.send({kind:'stop'});
  await exit;
  rmSync(root,{recursive:true,force:true});
 }
});
