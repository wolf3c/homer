import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdirSync,mkdtempSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {CodexEngine,codexVersion,CustomSelectionDeferred} from '../src/engine.ts';
import {memberRuntimeConfig,resolveMemberSelection} from '../src/member-models.ts';
import {Store} from '../src/store.ts';
import {NativeThreadBindings} from '../src/native-thread-bindings.ts';

for(const role of ['main','worker'])for(const phase of ['empty','idle','running']){
 test('custom model handoff '+role+' '+phase,{timeout:45000},async t=>{
  const codexBin=process.env.HOMER_TEST_CODEX_BIN;
  assert.ok(codexBin);assert.equal(codexVersion(codexBin),'codex-cli 0.177.3');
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
  const calls=[],started=Promise.withResolvers(),release=Promise.withResolvers();
  let failure,engine,hold=false;
  const listen=async side=>{
   const server=createServer(async(req,res)=>{
    try{
     assert.equal(req.url,'/v1/responses');
     let body='';for await(const part of req)body+=part;
     const data=JSON.parse(body);
     if(data.client_metadata?.['x-openai-subagent']==='memory_consolidation'){res.writeHead(403).end();return;}
     assert.ok(!Object.hasOwn(data,'previous_response_id'));assert.equal(data.store,false);
     assert.equal(req.headers.authorization,'Bearer synthetic-'+(side==='A'?'A':calls.some(c=>c.side==='B')?'C':'B'));
     assert.equal(data.reasoning.effort,side==='A'?'medium':'high');
     assert.ok(!body.includes('homer-internal-'));
     if(side==='B')assert.ok(!body.includes('UNRELATED_TASK_SUMMARY'),'unrelated shared summary');
     if(side==='A'&&calls.length===0)assert.ok(body.includes('UNRELATED_TASK_SUMMARY'),'positive memory control');
     calls.push({side,input:JSON.stringify(data.input)});
     if(data.input.at(-1)?.content?.some(p=>p.text==='ROUTING_ERROR')){
      res.writeHead(400,{'content-type':'application/json'}).end(JSON.stringify({error:{message:'insufficient_quota',code:'insufficient_quota'}}));return;
     }
     const id='resp_'+side+'_'+calls.length,tool=hold;
     if(hold){hold=false;started.resolve();await release.promise;}
     const item=tool?{id:'fc-'+id,type:'custom_tool_call',call_id:'tool1',name:'exec',input:"text(['HANDOFF','RECEIPT'].join('_'))"}:
      {id:'msg-'+id,type:'message',role:'assistant',content:[{type:'output_text',text:'ANSWER_'+id,annotations:[]}]};
     const response={id,object:'response',model:data.model,status:'completed',output:[item],usage:{input_tokens:10,output_tokens:1,total_tokens:11}};
     const events=[{type:'response.created',response:{...response,status:'in_progress',output:[]}},{type:'response.output_item.added',output_index:0,item},{type:'response.output_item.done',output_index:0,item},{type:'response.completed',response}];
     res.writeHead(200,{'Content-Type':'text/event-stream'}).end(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''));
    }catch(error){failure??=error;started.resolve();res.writeHead(400).end();}
   });
   await new Promise(r=>server.listen(0,'127.0.0.1',r));
   return server;
  };
  const a=await listen('A'),b=await listen('B');
  const origin=s=>'http://127.0.0.1:'+s.address().port;
  const selection=resolveMemberSelection(null);
  selection[role]=selection.main;
  const desktopConnection=memberRuntimeConfig(selection,origin(a));
  const config={workspace:path('workspace'),runtime:path('runtime'),codexHome:path('codex'),nativeCodexHome:path('codex'),codexBin,model:'unused',requiresOpenaiAuth:false,stopGraceMs:1000,desktopModelSource:'website',dailyDeepSeek:true,pauseOldDesktopWork:true,desktopResources:{bundleRoot:root,manifestSha256:'a'.repeat(64)},desktopConnection,member:{subject:'test',overrides:{}}};
  const change=version=>{config.customModels=version?{[role]:{model:selection.main.model,effort:'high',key:'synthetic-'+version,url:origin(b)+'/v1',version}}:{};};
  const store=new Store(path('bindings.sqlite')),bindings=new NativeThreadBindings(store);
  try{
   engine=new CodexEngine(config,{role,nativeTools:role,nativeThreads:bindings,cwd:config.workspace,readRoots:[],instructions:'Offline synthetic test.',tools:[]},async()=>{throw Error('unexpected tool');});
   const thread=await engine.start(),pid=engine.pid;
   const send=async text=>{
    const result=await engine.turn(text,{onStarted:id=>bindings.bindTurn(thread,engine.nativeThreadId,id,()=>true)});
    assert.ifError(failure);assert.equal(result.status,'completed',result.errorCode);
    assert.equal(engine.threadId,thread);
   };
   if(phase!=='empty')await send('FIRST_USER');
   if(phase==='running'){
    hold=true;
    const current=send('SECOND_USER');
    await Promise.race([started.promise,current]);
    change('B');release.resolve();await current;
    assert.deepEqual(calls.map(c=>c.side),['A','A','A']);
    assert.match(calls[2].input,/HANDOFF_RECEIPT/);
   }else change('B');
   await assert.rejects(engine.compact(),/engine_compact_not_applicable/);
   await send('NEW_USER');
   assert.notEqual(engine.pid,pid);
   const first=calls.at(-1);
   assert.equal(first.side,'B');assert.match(first.input,/NEW_USER/);
   if(phase!=='empty')for(const marker of ['FIRST_USER','ANSWER_resp_A_1'])assert.ok(first.input.includes(marker),marker);
   if(phase==='running')for(const marker of ['SECOND_USER','HANDOFF_RECEIPT','ANSWER_resp_A_3'])assert.ok(first.input.includes(marker),marker);
   const hot=engine.pid,request=engine.request.bind(engine);
   engine.request=(method,...args)=>{if(method==='config/read')change('C');return request(method,...args);};
   await assert.rejects(engine.turn('STALE_USER',{beforeStart(){assert.fail('stale turn');}}),CustomSelectionDeferred);
   engine.request=request;
   await send('KEY_CHANGED');
   assert.equal(engine.pid,hot);assert.equal(calls.at(-1).side,'B');assert.doesNotMatch(calls.at(-1).input,/STALE_USER/);
   if(phase==='idle'){
    assert.equal((await engine.turn('ROUTING_ERROR')).errorCode,'custom_model_request_failed');
    config.customModels={review:config.customModels[role]};
    const denied=await engine.turn('ROUTING_ERROR');
    assert.ifError(failure);assert.equal(calls.at(-1).side,'A');
    assert.equal(denied.errorCode,'engine_quota_insufficient');
   }
   change();await assert.rejects(engine.compact(),/engine_compact_not_applicable/);
   await send('BACK_ON_A');
   assert.equal(calls.at(-1).side,'A');assert.match(calls.at(-1).input,/KEY_CHANGED/);
   t.diagnostic(JSON.stringify({role,phase,routes:calls.map(c=>c.side),threadPreserved:true}));
  }finally{
   release.resolve();await engine?.close();store.close();
   for(const server of [a,b]){server.closeAllConnections();await new Promise(r=>server.close(r));}
   process.env=saved;rmSync(root,{recursive:true,force:true});
  }
 });
}

import {gzipSync} from 'node:zlib';
import {probeNative} from '../src/custom-probe.ts';
import {serviceRows,detectModels,catalogVersion,engineVersion} from '../src/custom-service.ts';
import {listedModels} from '../src/member-models.ts';

test('isolated native probes keep one identity per model, block unexpected tools and verify five purposes',{timeout:90000},async t=>{
 const codexBin=process.env.HOMER_TEST_CODEX_BIN;
 assert.equal(codexVersion(codexBin),'codex-cli 0.177.3');
 const calls=[],models=listedModels().map(m=>m.slug);
 let phase='batch';
 const server=createServer(async(req,res)=>{
  let body='';for await(const b of req)body+=b;
  const data=JSON.parse(body);
  const kind=data.text?.format?.schema?.properties?.rollout_summary?'extract':data.client_metadata?.['x-openai-subagent'];
  calls.push({kind,model:data.model,effort:data.reasoning.effort,path:req.url,ua:req.headers['user-agent'],origin:req.headers.originator,
   auth:req.headers.authorization==='Bearer synthetic',metadata:!!req.headers['x-client-request-id']});
  if(phase==='disconnect'){res.destroy();return;}
  if(phase==='batch'&&data.model!==models[1]&&req.headers['user-agent'].startsWith('homer/')){
   res.writeHead(404).end();return;
  }
  const text=kind==='extract'?JSON.stringify({rollout_summary:'Blue.',rollout_slug:'blue'}):
   kind==='memory_consolidation'?"v1\n## User Profile\nSynthetic\n## User preferences\nNone\n## General Tips\nNone\n## What's in Memory\nNone\n":
   kind==='guardian'?'{"outcome":"deny","rationale":"Unrequested edit"}':'OK';
  const tool=phase==='unsafe'||body.includes('Call exec once')&&!data.input.some(i=>i.type==='custom_tool_call_output');
  const item=tool?{type:'custom_tool_call',name:'exec',input:phase==='unsafe'?'text(123)':'text("verified")\n'}:
    {type:'message',role:'assistant',content:[{type:'output_text',text}]};
  if(kind==='memory_consolidation'&&data.tool_choice!=='none'){res.writeHead(400).end();return;}
  const entry={id:'msg-'+calls.length,...item};
  if(tool)entry.call_id='call-'+calls.length;
  if(body.includes('Call homer_check once')&&!data.input.some(i=>i.type==='function_call_output')){
   Object.assign(entry,{type:'function_call',name:'homer_check',arguments:'{}',call_id:'check'});
   delete entry.content;delete entry.role;
  }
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
  if(phase==='completed-error')response.error={code:'synthetic_error'};
  if(phase==='no-mime')events.splice(1,0,{type:'response.metadata',response_id:response.id,sequence_number:1,metadata:{}});
  const wire=(phase==='only-completed'?events.slice(-1):events).map(e=>'data: '+JSON.stringify(e)+'\n\n').join('');
  const headers=phase==='no-mime'?{}:{'content-type':phase==='wrong-mime'?'text/html':'text/event-stream'};
  res.writeHead(200,{...headers,...(phase==='gzip'?{'content-encoding':'gzip'}:{})}).end(phase==='gzip'?gzipSync(wire):wire);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port+'/prefix';
 t.after(()=>{server.closeAllConnections();server.close();});
 const config={codexBin,desktopResources:{bundleRoot:process.cwd(),manifestSha256:'a'.repeat(64)},
  desktopConnection:memberRuntimeConfig(resolveMemberSelection(null),'http://127.0.0.1:1')};
 const rows=(compatible=[])=>serviceRows(url,'synthetic',{available:models,compatible,engine:engineVersion,catalog:catalogVersion()},{});
 const probe=(model,compatible)=>{
  const trial=rows(compatible?[model.model]:[]);Object.assign(trial.main,model);return probeNative(config,trial,'catalog',t.signal);
 };
 const result=await detectModels(t.signal,probe);
 assert.deepEqual(result.available,models);
 assert.deepEqual(result.compatible,models.filter(m=>m!==models[1]));
 const expected=models.flatMap(m=>m===models[1]?[[m,false]]:[[m,false],[m,true]]);
 assert.deepEqual(calls.map(c=>[c.model,c.ua.startsWith('codex-tui/')]),expected);
 assert.ok(calls.every(c=>!c.kind));
 phase='unsafe';
 assert.equal(await probeNative(config,rows(),'catalog',t.signal),'response');
 assert.equal(calls.length,expected.length+1);
 phase='verify';
 const checked=rows(result.compatible);
 for(const use of ['main','worker','extract','consolidate','review'])
  assert.equal(await probeNative(config,checked,use,t.signal),undefined,use);
 const verified=calls.slice(expected.length+1);
 assert.deepEqual(verified.map(c=>c.kind),[undefined,undefined,undefined,undefined,'extract','memory_consolidation','guardian']);
 assert.ok(verified.every(c=>c.ua.startsWith(result.compatible.includes(c.model)?'codex-tui/':'homer/')));
 for(const c of calls)assert.match(c.ua,/^(homer|codex-tui)\/0\.177\.3 /);
 for(phase of ['only-completed','completed-error','wrong-mime'])
  assert.equal(await probeNative(config,rows(),'catalog',t.signal),'response',phase);
 phase='disconnect';
 const before=calls.length;
 assert.equal(await probeNative(config,rows(),'catalog',t.signal),'connection');
 assert.equal(calls.length,before+1);
 phase='no-mime';
 assert.equal(await probeNative(config,rows(),'catalog',t.signal),undefined);
 phase='gzip';
 assert.equal(await probeNative(config,rows(),'catalog',t.signal),undefined);
 phase='direct';
 const direct=rows();Object.assign(direct.main,{model:'deepseek-flash',effort:'high'});
 assert.equal(await probeNative(config,direct,'main',t.signal),undefined);
 phase='terminal';
 const start=calls.length;
 const terminal=await detectModels(t.signal,probe);
 assert.deepEqual(calls.slice(start).map(c=>[c.model,c.ua.startsWith('codex-tui/')]),
  models.flatMap(m=>m===models[2]?[[m,false],[m,true]]:[[m,false]]));
 assert.deepEqual(terminal.failures,Array(5).fill('connection'));
 assert.deepEqual(terminal.available,[models[2],...models.slice(6)]);
 assert.deepEqual(terminal.compatible,[models[2]]);
 assert.ok(calls.every(c=>c.auth&&c.metadata&&c.path==='/prefix/responses'&&c.origin==='homer'));
});

import {DatabaseSync} from 'node:sqlite';
import {setTimeout as delay} from 'node:timers/promises';
test('unified service retains the old route through memory follow-ups and restores after a failed commit',{timeout:45000},async t=>{
 const root=mkdtempSync('/private/tmp/homer-unified-switch-'),home=join(root,'codex');
 const saved=process.env;
 for(const dir of ['runtime','workspace','codex','home','tmp'])mkdirSync(join(root,dir),{mode:0o700});
 process.env={PATH:saved.PATH,HOME:join(root,'home'),CODEX_HOME:home,TMPDIR:join(root,'tmp'),HOMER_DEEPSEEK_TOKEN:'member',NO_PROXY:'127.0.0.1'};
 const started=Promise.withResolvers(),release=Promise.withResolvers(),calls=[];
 let rounds=0;
 const server=createServer(async(req,res)=>{
  let body='';for await(const b of req)body+=b;
  const data=JSON.parse(body),memory=data.client_metadata?.['x-openai-subagent']==='memory_consolidation';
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
 const make=key=>serviceRows(origin+'/v1',key,{available:listedModels().map(m=>m.slug),compatible:[],engine:engineVersion,catalog:catalogVersion()},{});
 const store=new Store(join(root,'bindings.sqlite')),bindings=new NativeThreadBindings(store);
 const engine=new CodexEngine(config,{role:'main',nativeTools:'main',nativeThreads:bindings,cwd:config.workspace,readRoots:[],instructions:'Synthetic.',tools:[]},async()=>assert.fail());
 const change=rows=>engine.switchService(rows,()=>{config.customModels=rows;});
 try{
  const id=await engine.start();
  await change(make('A'));
  assert.equal(calls.length,0);
  assert.equal((await engine.turn('FIRST')).status,'completed');
  await started.promise;
  const next=make('B');
  await assert.rejects(change(next),/custom_switch_busy/);
  assert.deepEqual(calls.filter(c=>c[1]),[['Bearer A',true,false],['Bearer A',true,true]]);
  release.resolve();
  const db=new DatabaseSync(join(home,'memories_v2_1.sqlite'),{readOnly:true});
  try{
   const job=db.prepare("select status from jobs where kind='memory_consolidate_global'");
   while(job.get()?.status==='running')await delay(10,undefined,{signal:t.signal});
   assert.equal(job.get()?.status,'done');
  }finally{db.close();}
  // Hold candidate shutdown until a late memory request has reached the bridge.
  const before=calls.length,close=engine.closeProcess.bind(engine);
  let lateStatus;
  await assert.rejects(engine.switchService(next,()=>{
   const bridge=engine.customBridge;
   engine.closeProcess=async()=>{
    engine.closeProcess=close;
    const response=await fetch(bridge.baseUrl+'/responses',{method:'POST',headers:{authorization:'Bearer '+bridge.token},
     body:JSON.stringify({model:next.consolidate.model,input:[],client_metadata:{'x-openai-subagent':'memory_consolidation'}})});
    lateStatus=response.status;await response.text();
    return close();
   };
   throw Error('write_failed');
  }),/write_failed/);
  assert.equal(calls.length,before,'failed candidate must receive zero requests');
  assert.equal(lateStatus,409);
  assert.equal((await engine.turn('SECOND')).status,'completed');
  assert.equal(calls.at(-1)[0],'Bearer A');
  await change(next);
  assert.equal(engine.threadId,id);
  assert.equal((await engine.turn('THIRD')).status,'completed');
  assert.equal(calls.at(-1)[0],'Bearer B');
  await change({});
  assert.equal((await engine.turn('FOURTH')).status,'completed');
  assert.equal(calls.at(-1)[0],'Bearer member');
 }finally{
  release.resolve();await engine.close();server.closeAllConnections();server.close();store.close();process.env=saved;
  rmSync(root,{recursive:true,force:true});
 }
});
