import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {customModelUrl} from '../src/model-config.ts';
import {customEditor,probeModel,publicModels,unlockModels} from '../src/custom-models.ts';
import {CodexEngine} from '../src/engine.ts';
import {bridgeLayout,customGeneration,customModelBridge} from '../src/custom-model-bridge.ts';
import {createMembershipTools} from '../src/membership-web-tools.ts';
import {upstreamProxy} from '../src/native-history-bridge.ts';

const draft={use:'main',url:'https://example.invalid/v1',model:'gpt-6.1-terra',effort:'medium',key:'test-value'};
const storage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
const completed='data: '+JSON.stringify({type:'response.completed',response:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:'ok'}]}]}})+'\n\n';
const stream=body=>new Response(body,{headers:{'content-type':'text/event-stream'}});
test('only failures on the membership role trigger membership account or catalogue checks',async t=>{
 const engine=new CodexEngine({desktopModelSource:'website',baseUrl:'https://gateway.invalid/v1',model:draft.model,effort:draft.effort},{role:'main'});
 engine.websiteToken='synthetic-member';
 let queries=0,notifications=0;
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  queries++;
  assert.equal(url,'https://gateway.invalid/api/usage/token/');
  assert.equal(options.headers.Authorization,'Bearer synthetic-member');
  return new Response(null,{status:401});
 });
 engine.on('memberModelUnavailable',()=>notifications++);
 for(const customRole of [true,false]){
  engine.customBridge={customRole};
  assert.equal((await engine.modelError({message:'HTTP 401'})).message,customRole?'custom_model_request_failed':'engine_authentication_failed');
  assert.equal((await engine.modelError({message:'model_not_found'})).message,customRole?'custom_model_request_failed':'engine_model_unavailable');
  assert.equal(queries,Number(!customRole));assert.equal(notifications,queries);
 }
});

test('one tested version authorizes one subject, purpose and destination only',async()=>{
 let rows={},count=0;
 const editor=customEditor(storage,()=>structuredClone(rows),async(url,options)=>{
  count++;
  assert.equal(url,draft.url+'/responses');assert.equal(options.redirect,'error');
  assert.equal(options.headers.authorization,'Bearer test-value');
  const body=await new Response(options.body).json();assert.equal(body.store,false);assert.equal(body.stream,true);
  assert.equal(body.input.length,1);assert.equal(body.reasoning.effort,'medium');
  return stream(completed);
 });
 const test=input=>editor.test('A',input,()=>true);
 const save=(use,{version})=>editor.apply('A',{action:'save',use,version});
 const tested=await test(draft);assert.ok(tested.version);
 assert.throws(()=>editor.apply('B',{action:'save',use:'main',...tested}));
 const ticket=await test(draft),first=save('main',ticket);
 assert.throws(()=>save('main',ticket));
 rows=first.rows;
 assert.equal(first.runtime.main.key,draft.key);
 assert.ok(!JSON.stringify(publicModels(first.runtime)).includes(draft.key));
 assert.ok(!JSON.stringify(publicModels(rows)).includes('sealed'));
 assert.ok(unlockModels(storage,'B',rows).main.unavailable);
 assert.ok(unlockModels(storage,'A',{worker:rows.main}).worker.unavailable);
 assert.ok(unlockModels(storage,'A',{main:{...rows.main,url:draft.url+'/other'}}).main.unavailable);
 rows=editor.apply('A',{action:'disable',use:'main',version:ticket.version}).rows;
 const reused={...draft,use:'worker',key:'',source:{use:'main',version:rows.main.version}};
 assert.ok((await test({...reused,url:draft.url+'/other'})).error);assert.equal(count,2);
 const other=save('worker',await test(reused));rows=other.rows;
 assert.equal(other.runtime.worker.key,draft.key);assert.equal(other.runtime.main.key,undefined);
 assert.notEqual(rows.main.sealed,rows.worker.sealed);
 const pending=await test({...reused,use:'review'});
 rows={};assert.throws(()=>save('review',pending));
 assert.deepEqual(editor.apply('A',{action:'reset'}).runtime,{});
});
test('HTTP and HTTPS roots retain their prefix and credentials stay bound to the tested scheme',async()=>{
 assert.equal(customModelUrl('HTTP://Example.invalid:80/api/v1/'),'http://example.invalid/api/v1');
 assert.equal(customModelUrl('http://192.168.1.2:8080/'),'http://192.168.1.2:8080');
 assert.equal(customModelUrl('https://Example.invalid:443/v1/'),draft.url);
 for(const url of ['ftp://example.invalid','http:///example.invalid','http://','http://x:y@example.invalid',
  'https://user@example.invalid','http://example.invalid/?secret','https://example.invalid#abc',
  'http://bad host','http://example.invalid\\path','http://example.invalid:65536','http://example.invalid/'+'a'.repeat(2048)])
  assert.throws(()=>customModelUrl(url));
 const url='http://example.invalid/v1';
 let rows={},calls=0;
 const editor=customEditor(storage,()=>rows,async target=>{
  calls++;assert.equal(target,url+'/responses');return stream(completed);
 });
 const {version}=await editor.test('A',{...draft,url:url+'/'},()=>true);
 rows=editor.apply('A',{action:'save',use:'main',version}).rows;
 assert.equal(unlockModels(storage,'A',rows).main.key,draft.key);
 assert.ok(unlockModels(storage,'A',{main:{...rows.main,url:draft.url}}).main.unavailable);
 assert.ok((await editor.test('A',{...draft,use:'worker',source:{use:'main',version}},()=>true)).error);
 assert.equal(calls,1);
});
test('probe ignores canceled success, rejects redirects, incomplete responses and spoofed errors',async()=>{
 const gate=Promise.withResolvers();
 const editor=customEditor(storage,()=>({}),()=>gate.promise);
 const tested=editor.test('A',draft,()=>true);
 editor.cancel();gate.resolve(stream(completed));assert.ok((await tested).error);
 for(const response of [stream(completed.trim()),stream('data: [DONE]\n\n'),stream('data: {"type":"response.failed"}\n\n'+completed),new Response('secret',{status:401}),new Response('secret',{status:302}),new Response(completed)]){
  const error=await probeModel(draft,'synthetic',new AbortController().signal,async()=>response);
  assert.ok(error);assert.doesNotMatch(error,/secret/);
 }
});
test('custom inference never supplies the credentials for membership tools',async t=>{
 const saved=process.env;
 process.env={HOMER_DEEPSEEK_TOKEN:'only-member'};
 t.after(()=>{process.env=saved;});
 const config={desktopModelSource:'website',dailyDeepSeek:true,desktopConnection:{main:{baseUrl:'https://member.invalid/v1'}},customModels:{main:draft}};
 const requests=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  requests.push([url,options.headers.Authorization]);
  return Response.json({results:[],data:[{id:'homer-tts'}]});
 });
 const tools=createMembershipTools(config);
 assert.equal(await tools.audio.available(),true);
 config.customModels={};await tools.web('web_search',{query:'synthetic'});
 assert.deepEqual(requests,[['https://member.invalid/v1/models','Bearer only-member'],['https://member.invalid/v1/tools/search','Bearer only-member']]);
 delete process.env.HOMER_DEEPSEEK_TOKEN;assert.equal(tools.current(),false);
});
for(const use of ['extract','consolidate'])test('memory bridge follows credential availability without a saved version change: '+use,async t=>{
 const runtime=mkdtempSync(join(tmpdir(),'homer-memory-'));
 const seen=[];
 const server=createServer((req,res)=>{
  seen.push(req.headers.authorization);
  res.writeHead(200,{'content-type':'text/event-stream'}).end(completed);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>{server.closeAllConnections();server.close();rmSync(runtime,{recursive:true,force:true});});
 const url='http://127.0.0.1:'+server.address().port+'/v1';
 const stored=Object.fromEntries(['main',use].map(k=>[k,{...draft,key:undefined,url,version:k,
  sealed:Buffer.from(JSON.stringify({subject:'A',use:k,url,key:draft.key})).toString('base64')}]));
 for(const initial of [true,false]){
  let available=initial;
  const vault={...storage,isEncryptionAvailable:()=>available};
  const config={runtime,dailyDeepSeek:true,member:{subject:'A'},desktopModelSource:'website',
   desktopConnection:{worker:{baseUrl:url}},customModels:unlockModels(vault,'A',stored)};
  let latest=config;
  const start=()=>customModelBridge(latest,'worker','member',{},()=>latest);
  const send=async bridge=>{
   const input=use==='extract'?{model:bridge.settings['memories.extract_model'],text:{format:{schema:{properties:{raw_memory:{}}}}}}
    :{model:bridge.settings['memories.consolidation_model'],client_metadata:{'x-openai-subagent':'memory_consolidation'}};
   const res=await fetch(bridge.baseUrl+'/responses',{method:'POST',headers:{authorization:'Bearer '+bridge.token},body:JSON.stringify({input:[],...input})});
   await res.text();return res.status;
  };
  const old=await start();
  try{
   available=!initial;
   const change=customEditor(vault,()=>structuredClone(stored)).apply('A',{action:'disable',use:'main',version:'main'});
   latest={...config,customModels:change.runtime};
   assert.equal(latest.customModels[use].version,config.customModels[use].version);
   assert.equal(!!latest.customModels[use].key,available);
   assert.equal(await send(old),409);assert.equal(seen.length,0);
   assert.notEqual(bridgeLayout(config,'worker'),bridgeLayout(latest,'worker'));
   assert.notEqual(customGeneration(config,'worker'),customGeneration(latest,'worker'));
  }finally{await old.close();}
  const fresh=await start();
  try{assert.equal(await send(fresh),available?200:503);}
  finally{await fresh.close();}
  assert.deepEqual(seen,available?['Bearer '+draft.key]:[]);
 }
});

test('private bridge fences background key rotation, instance tokens, alias mismatches and proxy selection',async t=>{
 const runtime=mkdtempSync(join(tmpdir(),'homer-custom-'));
 const started=Promise.withResolvers(),finish=Promise.withResolvers(),seen=[];
 const server=createServer(async(req,res)=>{
  let text='';for await(const chunk of req)text+=chunk;
  seen.push({key:req.headers.authorization,body:JSON.parse(text)});
  started.resolve();await finish.promise;
  res.writeHead(200,{'content-type':'text/event-stream'}).end(completed);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>{server.closeAllConnections();server.close();});
 const url='http://127.0.0.1:'+server.address().port+'/v1';
 const config={runtime,model:draft.model,desktopConnection:{main:{baseUrl:url}},customModels:{consolidate:{...draft,effort:'high',version:'v1',url}}};
 const tunnel=createServer(),attempts=[];
 tunnel.on('connect',(req,socket,head)=>{attempts.push([req.url,req.headers.authorization,head.length]);socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');});
 await new Promise(r=>tunnel.listen(0,'127.0.0.1',r));
 t.after(()=>tunnel.close());
 const proxy={HTTP_PROXY:'http://127.0.0.1:'+tunnel.address().port,NO_PROXY:new URL(url).host};
 assert.equal(upstreamProxy(proxy,new URL(url)),undefined);
 assert.equal(upstreamProxy(proxy,new URL('https://example.invalid')),proxy.HTTP_PROXY);
 let latest=config;
 const bridge=await customModelBridge(config,'main','member',proxy,()=>latest);
 t.after(async()=>{await bridge.close();rmSync(runtime,{recursive:true,force:true});});
 const body={input:[],model:bridge.settings['memories.consolidation_model'],client_metadata:{'x-openai-subagent':'memory_consolidation'}};
 const send=(data=body,token=bridge.token)=>fetch(bridge.baseUrl+'/responses',{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(data)});
 assert.equal((await send(body,'wrong')).status,403);
 assert.equal((await send({...body,previous_response_id:'old'})).status,400);
 assert.equal((await send({...body,model:draft.model})).status,400);
 assert.equal((await send({...body,client_metadata:{}})).status,400);
 const old=send();
 await started.promise;
 latest={...config,customModels:{}};
 finish.resolve();assert.equal(await (await old).text(),completed);
 assert.equal((await send()).status,409);
 assert.equal(seen.length,1);assert.equal(seen[0].key,'Bearer test-value');
 assert.equal(seen[0].body.model,draft.model);assert.equal(seen[0].body.reasoning.effort,'high');
 bridge.beginTurn(latest);
 assert.equal((await send()).status,409,'memory routes remain pinned to their original process');
 const role={input:[],model:draft.model};
 assert.equal((await send(role)).status,200);assert.equal(seen[1].key,'Bearer member');
 const probe=(url,env)=>probeModel({...draft,url},draft.key,new AbortController().signal,fetch,env);
 for(const env of [{},proxy])assert.equal(await probe(url,env),undefined);
 assert.deepEqual(seen.slice(2).map(r=>r.key),['Bearer test-value','Bearer test-value']);
 assert.deepEqual(attempts,[]);
 for(const [endpoint,port] of [[draft.url,443],['http://example.invalid/v1',80]]){
  latest={...config,customModels:{main:{...draft,url:endpoint,version:String(port)}}};
  bridge.beginTurn(latest);
  assert.equal((await send({...role,input:[{role:'user',content:'private history'}]})).status,502);
  assert.match(await probe(endpoint,proxy),/无法连接/);
  assert.deepEqual(attempts.splice(0),Array(2).fill(['example.invalid:'+port,undefined,0]));
 }
 await bridge.drain();assert.equal((await send()).status,403);
});
