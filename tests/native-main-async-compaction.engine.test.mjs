// Fixed native engine, synthetic credentials and loopback Responses only.
import './fixtures/synthetic-home.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {connect} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {HttpsProxyAgent} from 'https-proxy-agent';
import {Agent,ProxyAgent} from 'undici';
import {WebSocketServer} from 'ws';
import {CodexEngine,codexVersion} from '../src/engine.ts';

import {Homer} from '../src/service.ts';
import {memberRuntimeConfig,resolveMemberSelection} from '../src/member-models.ts';
import {catalogVersion,engineVersion,serviceRows} from '../src/custom-service.ts';

const routes=[['codex'],['codex','custom'],['codex','member'],['member','codex'],['custom','codex'],['member','custom'],['custom','member']];
for(const [from,to] of routes)test(to?'manual compaction before switching '+from+' to '+to:'fixed native Main keeps foreground WebSocket during background HTTP compaction',{timeout:30000},async t=>{
 const manual=!!to;
 const binary=process.env.HOMER_TEST_CODEX_BIN;
 assert.ok(binary,'HOMER_TEST_CODEX_BIN must select the fixed binary');
 assert.equal(codexVersion(binary),'codex-cli 0.180.0');
 const root=mkdtempSync(join(tmpdir(),'homer-main-async-'));
 for(const path of ['codex','workspace','runtime','tmp'])mkdirSync(join(root,path));
 const keys=['HOMER_DEEPSEEK_TOKEN','HTTP_PROXY','HTTPS_PROXY','ALL_PROXY','NO_PROXY','http_proxy','https_proxy','all_proxy','no_proxy','TMPDIR'];
 const prior=Object.fromEntries(keys.map(key=>[key,process.env[key]]));
 for(const key of keys)delete process.env[key];
 Object.assign(process.env,{HTTPS_PROXY:'http://127.0.0.1:1',NO_PROXY:'127.0.0.1',TMPDIR:join(root,'tmp')});

 const requests=[],transports=[];
 let app,engine,threadId,sequence=0,rejectUpgrade=false,disconnectForeground=false,releaseCompaction;
 const sockets=new WebSocketServer({noServer:true,perMessageDeflate:false});
 function reply(data,transport){
  const id='synthetic-'+ ++sequence;
  if(data.generate===false)return [{type:'response.completed',response:{id,status:'completed',output:[],usage:{input_tokens:0,output_tokens:0,total_tokens:0}}}];
  const encrypted=data.input.some(item=>item.type==='compaction_trigger');
  const compact=encrypted||JSON.parse(data.client_metadata?.['x-codex-turn-metadata']??'{}').request_kind==='compaction';
  const replayed=data.input.some(item=>item.type==='compaction'&&item.encrypted_content==='synthetic-cipher')||
   JSON.stringify(data.input).includes('Synthetic handoff.');
  const rootRequest=!data.client_metadata?.['x-openai-subagent'];
  const firstRootRequest=rootRequest&&requests.length===0;
  if(rootRequest)requests.push({transport,compact,replayed});
  const inputTokens=firstRootRequest?(manual&&from==='codex'?299999:70500):10;
  const item=encrypted?{id:'cmp-'+id,type:'compaction',encrypted_content:'synthetic-cipher'}:
   {id:'msg-'+id,type:'message',role:'assistant',content:[{type:'output_text',text:compact?'Synthetic handoff.':'synthetic done',annotations:[]}]};
  const response={id,object:'response',model:data.model,status:'completed',output:[item],usage:{input_tokens:inputTokens,output_tokens:1,total_tokens:inputTokens+1}};
  return [{type:'response.created',response:{...response,status:'in_progress',output:[]}},{type:'response.output_item.done',output_index:0,item},{type:'response.completed',response}];
 }
 const server=createServer(async(req,res)=>{
  if(req.method!=='POST'||!req.url.endsWith('/responses')){res.writeHead(404).end();return;}
  let body='';for await(const chunk of req)body+=chunk;
  const provider=requests.length<2?from:to;
  if(manual&&provider!=='codex'&&req.headers.authorization!==(provider==='custom'?'Bearer synthetic-B':'Bearer synthetic-A')){res.writeHead(403).end();return;}
  const data=JSON.parse(body),events=reply(data,'http');
  res.writeHead(200,{'Content-Type':'text/event-stream','x-codex-turn-state':'synthetic-turn-state'});
  if(!manual&&!releaseCompaction&&data.input.some(item=>item.type==='compaction_trigger')){
   res.flushHeaders();
   await new Promise(resolve=>{releaseCompaction=resolve;});
  }
  res.end(events.map(event=>'event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n').join(''));
 });
 sockets.on('headers',headers=>headers.push('x-codex-turn-state: synthetic-turn-state'));
 server.on('upgrade',(req,socket,head)=>{
  if(rejectUpgrade){socket.end('HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');return;}
  sockets.handleUpgrade(req,socket,head,ws=>ws.on('message',raw=>{
   const data=JSON.parse(raw.toString());
   if(disconnectForeground&&data.generate!==false&&!data.client_metadata?.['x-openai-subagent']){
    rejectUpgrade=true;ws.terminate();return;
   }
   for(const event of reply(data,'websocket'))ws.send(JSON.stringify(event));
  }));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const port=server.address().port,origin='http://127.0.0.1:'+port,local=new Agent();
 // Cold resume uses Homer's production history bridge. Route both upstream
 // transports back to the synthetic provider, including failed handshakes.
 t.mock.method(HttpsProxyAgent.prototype,'connect',async()=>connect(port,'127.0.0.1'));
 t.mock.method(ProxyAgent.prototype,'dispatch',(options,handler)=>local.dispatch({...options,origin},handler));

 const codexHome=join(root,'codex'),workspace=join(root,'workspace');
 writeFileSync(join(codexHome,'auth.json'),'{"OPENAI_API_KEY":"synthetic-offline-key"}',{mode:0o600});
 writeFileSync(join(codexHome,'config.toml'),[
  'openai_base_url='+JSON.stringify(origin),'chatgpt_base_url='+JSON.stringify(origin),
  manual?'model_context_window=500000':'model_context_window=100000',manual?'model_auto_compact_token_limit=450000':'model_auto_compact_token_limit=85000','model_post_turn_compact_threshold_percent=0','web_search="disabled"',
  '[features]','plugins=false','apps=false','remote_models=false','enable_request_compression=false',
  '[memories]','generate_memories=false','use_memories=false','',
 ].join('\n'));
 const base={workspace,runtime:join(root,'runtime'),codexHome,nativeCodexHome:codexHome,codexBin:binary,model:'gpt-6.1-terra',requiresOpenaiAuth:true,stopGraceMs:1000,desktopModelSource:'codex',pauseOldDesktopWork:true,desktopResources:{bundleRoot:root,manifestSha256:'a'.repeat(64)}};
 if(manual)process.env.HOMER_DEEPSEEK_TOKEN='synthetic-A';
 function settings(provider){
  if(provider==='codex')return base;
  const selection=resolveMemberSelection(null),model=selection.main.model;
  const customModels=provider==='custom'?serviceRows(origin+'/v1','synthetic-B',{available:[model],compatible:[],engine:engineVersion,catalog:catalogVersion()},{}):undefined;
  return {...base,desktopModelSource:'website',dailyDeepSeek:true,member:{subject:'test',overrides:{}},
   desktopConnection:memberRuntimeConfig(selection,origin),customModels};
 }
 const config=settings(from);
 async function open(){
  engine=new CodexEngine(config,{nativeTools:'main',threadId,cwd:workspace,readRoots:[],instructions:'Synthetic Main.',tools:[]},async()=>{throw Error('unexpected tool');});
  engine.on('modelTransport',transport=>{if(transport)transports.push(transport);});
  if(manual){
   app=new Homer(config,async()=>{},()=>engine);
   await app.start();
   return engine.threadId;
  }
  return engine.start();
 }
 async function turn(text){assert.equal((await engine.turn(text)).status,'completed');}
 async function waitFor(check,message){
  for(let i=0;i<100&&!check();i++)await new Promise(resolve=>setTimeout(resolve,20));
  assert.ok(check(),message);
 }
 try{
  threadId=await open();
  if(manual){
   await turn('Synthetic seed.'+' a'.repeat(from==='codex'?300000:70000)+' end.');
   assert.equal(await app.compactMainForSwitch(),true);
   assert.deepEqual(requests.map(r=>r.compact),[false,true]);
   const bindings=app.nativeThreads;
   await engine.close();
   engine=new CodexEngine(settings(to),{role:'main',nativeTools:'main',nativeThreads:bindings,threadId,
    cwd:workspace,readRoots:[],instructions:'Synthetic Main.',tools:[]},async()=>{throw Error('unexpected tool');});
   assert.equal(await engine.start(),threadId);
   if(to!=='codex')assert.equal(engine.config.context.contextWindow,272000);
   if(from==='codex'||to==='codex')assert.equal(bindings.current(threadId).parentNativeId,threadId);
   else assert.equal(engine.nativeThreadId,threadId);
   await turn('Synthetic continuation.');
   assert.equal(requests.length,3);
   assert.equal(requests[2].compact,false);assert.equal(requests[2].replayed,true);
   return;
  }
  await turn('Synthetic seed.');
  await waitFor(()=>releaseCompaction,'Main reached the native background threshold');
  assert.ok(requests.some(request=>request.transport==='http'&&request.compact));
  await turn('Synthetic overlap.');
  assert.deepEqual(transports,['websocket']);
  releaseCompaction();
  for(let i=0;i<5&&!requests.some(request=>request.replayed);i++)await turn('Synthetic compaction checkpoint.');
  assert.ok(requests.some(request=>request.transport==='websocket'&&request.replayed));
  assert.deepEqual(transports,['websocket']);

  assert.equal(await engine.close(),true);
  assert.equal(await open(),threadId);
  await turn('Synthetic cold resume.');
  assert.deepEqual(requests.at(-1),{transport:'websocket',compact:false,replayed:true});
  disconnectForeground=true;
  await turn('Synthetic foreground fallback.');
  assert.equal(requests.at(-1).transport,'http');
  await waitFor(()=>engine.modelTransport==='http','Foreground HTTP updated connection state');
  assert.deepEqual(transports,['websocket','websocket','http']);
 }finally{
  releaseCompaction?.();await engine?.close();await app?.close();for(const ws of sockets.clients)ws.terminate();
  sockets.close();server.closeAllConnections();await new Promise(resolve=>server.close(resolve));await local.destroy();
  for(const [key,value] of Object.entries(prior))if(value===undefined)delete process.env[key];else process.env[key]=value;
  rmSync(root,{recursive:true,force:true});
 }
});
