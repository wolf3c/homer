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
