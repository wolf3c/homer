import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gzipSync} from 'node:zlib';
import {createServer} from 'node:http';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {customModelUrl} from '../src/model-config.ts';
import {customEditor,customVersion,publicModels,unlockModels} from '../src/custom-models.ts';
import {CodexEngine} from '../src/engine.ts';
import {customModelBridge} from '../src/custom-model-bridge.ts';
import {createMembershipTools} from '../src/membership-web-tools.ts';
import {upstreamProxy} from '../src/native-history-bridge.ts';

const draft={use:'main',url:'https://example.invalid/v1',model:'gpt-6.1-terra',effort:'medium',key:'test-value'};
const storage={isEncryptionAvailable:()=>true,encryptString:s=>Buffer.from(s),decryptString:b=>b.toString()};
const completed='data: '+JSON.stringify({type:'response.completed',response:{status:'completed',output:[{type:'message',content:[{type:'output_text',text:'ok'}]}]}})+'\n\n';
import {checkedOutput} from '../src/custom-probe.ts';
import {detectModels,classifyFailure,serviceRows} from '../src/custom-service.ts';
import {customUses} from '../src/model-config.ts';
import {customServiceModels} from '../src/member-models.ts';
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
  engine.customBridge=customRole?{}:undefined;
  assert.equal((await engine.modelError({message:'HTTP 401'})).message,customRole?'custom_model_request_failed':'engine_authentication_failed');
  assert.equal((await engine.modelError({message:'model_not_found'})).message,customRole?'custom_model_request_failed':'engine_model_unavailable');
  assert.equal(queries,Number(!customRole));assert.equal(notifications,queries);
 }
});

test('one credential binds all five selections, subject, address and generation',async()=>{
 let rows={},calls=[];
 const editor=customEditor(storage,()=>structuredClone(rows),async runtime=>{
  calls.push(runtime.choices.main.model);assert.equal(runtime.url,draft.url);assert.equal(runtime.key,draft.key);
 });
 const save=input=>editor.prepare('A',{...draft,expected:customVersion(rows),...input},()=>true);
 const first=await save({});rows=first.rows;
 // The previously shipped eight-model catalog must still unlock without a new probe.
 assert.equal(rows.batch.catalog,'d761cac8cd8bf334d0f78206d928e40167037f53ccb3f148138083e1c6e9d4cc');
 assert.equal(calls.length,8);
 assert.ok(!calls.includes('gpt-6.3-astra'));
 assert.deepEqual(calls,customServiceModels().map(m=>m.slug));
 assert.ok(rows.sealed);assert.equal(rows.key,undefined);
 assert.equal(first.runtime,undefined);
 assert.equal((await save({})).unchanged,true);
 assert.equal((await save({})).rows.version,rows.version);
 assert.ok(!JSON.stringify(publicModels(rows)).includes('sealed'));
 assert.ok(unlockModels(storage,'B',rows).invalid);
 assert.ok(unlockModels(storage,'A',{...rows,url:draft.url+'/other'}).invalid);
 assert.equal(unlockModels(storage,'A',JSON.parse(JSON.stringify(rows))).key,draft.key);
 assert.ok((await save({key:'',url:draft.url+'/other'})).error);
 await assert.rejects(save({expected:'stale'}),/source_changed/);
 calls=[];const changed=await save({key:'',edit:{use:'main',model:draft.model,effort:'high'}});
 assert.deepEqual(calls,[]);assert.equal(changed.rows.choices.main.effort,'high');
 assert.deepEqual((await save({action:'reset'})).rows,{});
});
test('catalog probes fall back once per failed model, never on cancellation or an unconfirmed result',async t=>{
 const models=customServiceModels().map(m=>m.slug);
 const failures=[classifyFailure(404),classifyFailure(401),classifyFailure(403),classifyFailure(429),
  classifyFailure(400,'model_not_found'),classifyFailure(400,'unsupported_reasoning_effort'),classifyFailure(500),'connection'];
 assert.deepEqual(failures,['route','authentication','authentication','limit','model','effort','http','connection']);
 const calls=[];
 const result=await detectModels(t.signal,async({model},compatible)=>{
  const index=models.indexOf(model);
  calls.push([model,compatible]);
  if(!compatible)return {failure:failures[index]};
  if(index===3)return {failure:'limit'};
 });
 for(const m of models)assert.deepEqual(calls.filter(([model])=>model===m),m===models[7]?[[m,false]]:[[m,false],[m,true]]);
 assert.deepEqual(result.available,models.filter((_,i)=>i!==3&&i!==7));
 assert.deepEqual(result.compatible,result.available);
 assert.deepEqual(result.failures.map(f=>f.failure),['limit','connection']);
 const controller=new AbortController();
 await assert.rejects(detectModels(controller.signal,async(_,compatible)=>{
  assert.equal(compatible,false);controller.abort();return {failure:'route',status:404};
 }),{name:'AbortError'});
 const make=available=>serviceRows(draft.url,draft.key,{available},{choices:{main:{model:'removed',effort:'high'}}});
 assert.equal(make(['deepseek-flash']).choices.consolidate.effort,'medium');
 const selected=make(customServiceModels().map(m=>m.slug).reverse());
 assert.equal(selected.choices.main.model,'gpt-6.1-terra');assert.equal(selected.choices.main.effort,'high');
 assert.equal(selected.choices.review.effort,'low');assert.equal(selected.choices.consolidate.effort,'medium');
});
test('old records never route or prefill, and replacement uses explicit membership preferences',async()=>{
 const member={main:{model:'gpt-6-luna',effort:'high'},worker:{model:'gpt-6.1-sol',effort:'medium'}};
 const sealed=Buffer.from(JSON.stringify({subject:'A',use:'main',url:draft.url,key:'old-key'})).toString('base64');
 for(const stored of [{main:{...draft,sealed},worker:{url:'https://another.invalid'}},
   {main:{...draft,sealed,disabled:true}},{main:{...draft,sealed,batch:{available:[draft.model]}}}]){
  const version=customVersion(stored);
  assert.notEqual(version,customVersion({...stored,worker:{version:'changed'}}));
  assert.deepEqual(unlockModels(storage,'A',stored),{invalid:true,version});
  const editor=customEditor(storage,()=>stored,async rows=>{
   assert.equal(rows.key,draft.key);
   assert.deepEqual(Object.keys(rows.choices),['main']);
   assert.deepEqual(rows.batch.available,[rows.choices.main.model]);
  });
  const save=input=>editor.prepare('A',{...draft,expected:version,...input},()=>true,member);
  assert.ok((await save({key:''})).error);
  assert.deepEqual((await save({action:'reset'})).rows,{});
  const first=await save({});
  assert.deepEqual(first.rows.choices.main,member.main);
  assert.deepEqual(first.rows.choices.worker,member.worker);
  assert.equal(unlockModels(storage,'A',first.rows).key,draft.key);
 }
});
test('one unknown catalog response is excluded without replay and the remaining seven are available without further probes',async()=>{
 const calls=[];
 const editor=customEditor(storage,()=>({}),async rows=>{
  calls.push(rows.choices.main.model);
  if(rows.choices.main.model===draft.model)return {failure:'connection',status:200};
 });
 const result=await editor.prepare('A',{...draft,expected:customVersion()},()=>true);
 assert.deepEqual(calls,customServiceModels().map(m=>m.slug));
 assert.equal(result.rows.batch.available.length,7);
 assert.ok(!result.rows.batch.available.includes(draft.model));
 assert.equal(result.summary,'');
});
test('a failed catalog reports distinct causes without model names or raw responses',async()=>{
 const editor=customEditor(storage,()=>({}),async rows=>rows.choices.main.model===draft.model
  ?{failure:'connection',status:200,raw:'secret'}:{failure:'authentication',status:401});
 const result=await editor.prepare('A',{...draft,expected:''},()=>true);
 assert.equal(result.error,'本次无可用模型。响应流终态未确认（HTTP 200），认证被拒（HTTP 401）');
});
test('a repaired same-version record invalidates a replacement probe',async()=>{
 const {rows}=await customEditor(storage,()=>({}),async()=>{}).prepare('A',{...draft,expected:''},()=>true);
 let stored={...rows,sealed:'broken'};
 const {version:expected}=unlockModels(storage,'A',stored);
 assert.notEqual(expected,rows.version);
 const editor=customEditor(storage,()=>stored,async()=>{stored=rows;});
 assert.deepEqual((await editor.prepare('A',{action:'reset',expected},()=>true)).rows,{});
 await assert.rejects(editor.prepare('A',{...draft,expected},()=>true),/source_changed/);
 assert.equal(stored,rows);
});

test('every single listed model can be sealed and unlocked, including Flash at native medium',async()=>{
 for(const {slug} of customServiceModels()){
  let rows={},count=0;
  const editor=customEditor(storage,()=>structuredClone(rows),async trial=>{
   count++;
   if(trial.choices.main.model!==slug)return {failure:'connection',raw:'secret'};
  });
  const save=edit=>editor.prepare('A',{...draft,expected:customVersion(rows),edit},()=>true);
  const result=await save();rows=result.rows;
  assert.doesNotMatch(result.summary,/secret/);
  assert.deepEqual(rows.batch.available,[slug]);
  const restored=unlockModels(storage,'A',JSON.parse(JSON.stringify(rows)));
  for(const use of customUses){
   assert.equal(restored.choices[use].model,slug);
   assert.equal(restored.key,draft.key);
  }
  if(slug==='deepseek-flash'){
   assert.match(result.summary,/记忆整理.*medium 未确认/);
   assert.equal(restored.choices.consolidate.effort,'medium');
   assert.ok((await save({use:'consolidate',model:slug,effort:'medium'})).unchanged);
   await assert.rejects(save({use:'consolidate',model:slug,effort:'high'}),/config_invalid/);
  }
  assert.equal(count,customServiceModels().length);
 }
});
test('paired probes preserve catalog order and drain on cancellation or IPC failure',async()=>{
 const models=customServiceModels().map(m=>m.slug);
 for(const mode of ['success','cancel','failure']){
  let calls=0,active=0,peak=0,stale=false;
  const gate=Promise.withResolvers();
  const editor=customEditor(storage,()=>({}),async(rows,signal)=>{
   calls++;peak=Math.max(peak,++active);
   try{
    if(rows.choices.main.model===models[0]){
     await gate.promise;
     if(mode==='failure')throw Error('unconfirmed');
    }else if(mode!=='success'){
     await new Promise(resolve=>signal.addEventListener('abort',resolve,{once:true}));
     await new Promise(resolve=>setImmediate(resolve));
    }
   }finally{active--;}
  },()=>{stale=true;});
  const result=editor.prepare('A',{...draft,expected:customVersion()},()=>true);
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(calls,2);
  if(mode==='cancel')editor.cancel();
  gate.resolve();
  if(mode==='success')assert.deepEqual((await result).rows.batch.available,models);
  else{
   await assert.rejects(result,mode==='failure'?/unconfirmed/:/abort/i);
   assert.equal(calls,2);assert.equal(stale,false);
  }
  assert.equal(peak,2);assert.equal(active,0);
 }
});
test('editor persists model identities across restart, edits locally and refreshes Homer first',async()=>{
 let rows={},calls=[],needCodex=draft.model;
 const create=()=>customEditor(storage,()=>structuredClone(rows),async runtime=>{
  const model=runtime.choices.main.model,compat=runtime.batch.compatible.includes(model);
  calls.push([model,compat]);
  if(!compat&&model===needCodex)return {failure:'route',status:404};
 });
 const save=input=>create().prepare('A',{...draft,expected:customVersion(rows),...input},()=>true);
 rows=(await save({})).rows;
 assert.deepEqual(unlockModels(storage,'A',rows).batch.compatible,[draft.model]);
 assert.equal(calls.length,customServiceModels().length+1);
 const altered=structuredClone(rows);altered.batch.compatible=[];
 assert.ok(unlockModels(storage,'A',altered).invalid);
 calls=[];
 rows=(await save({key:'',edit:{use:'worker',model:draft.model,effort:'high'}})).rows;
 assert.deepEqual(calls,[]);
 for(const input of [{key:''},{key:'new'},{url:draft.url+'/moved'}]){
  calls=[];needCodex=rows.choices.extract.model;
  rows=(await save(input)).rows;
  for(const {slug} of customServiceModels())assert.deepEqual(calls.filter(([m])=>m===slug),
   slug===needCodex?[[slug,false],[slug,true]]:[[slug,false]]);
  assert.deepEqual(rows.batch.compatible,[needCodex]);
 }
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
 const editor=customEditor(storage,()=>({}),async runtime=>{assert.equal(runtime.url,url);});
 const {rows}=await editor.prepare('A',{...draft,url:url+'/',expected:customVersion()},()=>true);
 assert.equal(unlockModels(storage,'A',rows).key,draft.key);
 assert.ok(unlockModels(storage,'A',{...rows,url:draft.url}).invalid);
});
test('probe ignores canceled success, rejects tools, incomplete responses and spoofed errors',async()=>{
 const gate=Promise.withResolvers();
 const editor=customEditor(storage,()=>({}),()=>gate.promise);
 const tested=editor.prepare('A',{...draft,expected:customVersion()},()=>true);
 editor.cancel();gate.resolve();await assert.rejects(tested);
 const last=completed.replace('"type":"message"', '"type":"message","role":"assistant"');
 assert.throws(()=>checkedOutput(Buffer.from(last)));
 const ok='data: '+JSON.stringify({type:'response.output_item.done',item:JSON.parse(last.slice(5)).response.output[0]})+'\n\n'+last;
 assert.equal(checkedOutput(Buffer.from(ok)).text,'ok');
 for(const data of [ok.trim(),'data: [DONE]\n\n','data: {"type":"response.failed"}\n\n'+ok,
   'data: {"type":"response.metadata","metadata":{},"item":{"type":"function_call"}}\n\n'+ok,
   'data: {"type":"response.unknown","metadata":{}}\n\n'+ok,
   'data: {"type":"response.metadata","metadata":{}}\n\n'+last,
   'data: {"type":"response.output_item.done","item":{"type":"function_call"}}\n\n'+ok,ok+ok,'secret'])
  assert.throws(()=>checkedOutput(Buffer.from(data)));
});
test('probe rejects explicit errors and contradictions in otherwise complete streams',()=>{
 const item={id:'m',type:'message',role:'assistant',content:[{type:'output_text',text:'ok'}]};
 const wire=({error=null,id='r',delta='k',text='ok'}={})=>Buffer.from([
  {type:'response.created',response:{id:'r',status:'in_progress'}},
  {type:'response.output_item.added',item:{...item,content:[]}},
  {type:'response.output_text.delta',delta:'o'},{type:'response.output_text.delta',delta},
  {type:'response.output_text.done',text},{type:'response.output_item.done',item},
  {type:'response.completed',response:{id,status:'completed',error,output:[item]}}
 ].map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''));
 assert.equal(checkedOutput(wire()).text,'ok');
 for(const change of [{error:{code:'failed'}},{error:false},{id:'other'},{delta:'ops'},{text:'no'}])
  assert.throws(()=>checkedOutput(wire(change)),/invalid_probe_response/);
});
test('only a unique and consistent terminal permits an identity fallback',()=>{
 const completed={type:'response.completed',response:{status:'completed',id:'r'}};
 const failed={type:'response.failed',response:{status:'failed',id:'r',error:{}}};
 for(const [expected,...events] of [
  [true,completed],[true,failed],[false,completed,failed],[false,completed,completed],
  [false,{type:'error'}],[false,{type:'error'},completed],[false,{type:'response.metadata',response_id:'other'},completed],
  [false,{...completed,response:{status:'in_progress'}}],[false,{...failed,response:{status:'completed'}}],
  [false,{...completed,response:{status:'completed',error:{}}}]]){
  let terminal=false;
  const bytes=Buffer.from(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''));
  assert.throws(()=>checkedOutput(bytes,()=>{terminal=true;}));
  assert.equal(terminal,expected);
 }
});
test('probe rejects even the former synthetic verification tool',()=>{
 const item={type:'custom_tool_call',name:'exec',call_id:'test',input:'text("verified")'};
 const events=[{type:'response.output_item.done',item},{type:'response.completed',response:{status:'completed',output:[item]}}];
 assert.throws(()=>checkedOutput(Buffer.from(events.map(e=>'data: '+JSON.stringify(e)+'\n\n').join(''))));
});
test('custom inference never supplies the credentials for membership tools',async t=>{
 const saved=process.env;
 process.env={HOMER_DEEPSEEK_TOKEN:'only-member'};
 t.after(()=>{process.env=saved;});
 const config={desktopModelSource:'website',dailyDeepSeek:true,desktopConnection:{main:{baseUrl:'https://member.invalid/v1'}},customModels:{url:draft.url,key:draft.key}};
 const requests=[];
 t.mock.method(globalThis,'fetch',async(url,options)=>{
  requests.push([url,options.headers.Authorization]);
  return Response.json({results:[],data:[{id:'homer-tts'}]});
 });
 const tools=createMembershipTools(config);
 assert.equal(await tools.audio.available(),true);
 await tools.web('web_search',{query:'synthetic'});
 assert.deepEqual(requests,[['https://member.invalid/v1/models','Bearer only-member'],['https://member.invalid/v1/tools/search','Bearer only-member']]);
 delete process.env.HOMER_DEEPSEEK_TOKEN;assert.equal(tools.current(),false);
});
test('private bridge validates tokens, preserves native metadata, drains in-flight work and uses the configured proxy',async t=>{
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
 const config={runtime,model:draft.model,desktopConnection:{main:{baseUrl:url}},customModels:serviceRows(url,draft.key,{available:[draft.model],compatible:[]},{})};
 const tunnel=createServer(),attempts=[];
 tunnel.on('connect',(req,socket,head)=>{attempts.push([req.url,req.headers.authorization,head.length]);socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');});
 await new Promise(r=>tunnel.listen(0,'127.0.0.1',r));
 t.after(()=>tunnel.close());
 const proxy={HTTP_PROXY:'http://127.0.0.1:'+tunnel.address().port,NO_PROXY:new URL(url).host};
 assert.equal(upstreamProxy(proxy,new URL(url)),undefined);
 assert.equal(upstreamProxy(proxy,new URL('https://example.invalid')),proxy.HTTP_PROXY);
 const bridge=await customModelBridge(config,proxy);
 t.after(async()=>{await bridge.close();rmSync(runtime,{recursive:true,force:true});});
 assert.deepEqual(JSON.parse(readFileSync(bridge.catalogPath,'utf8')).models.map(m=>m.slug),customServiceModels().map(m=>m.slug));
 const body={input:[],model:bridge.settings['memories.consolidation_model'],client_metadata:{'x-openai-subagent':'memory_consolidation'}};
 const send=(data=body,token=bridge.token)=>fetch(bridge.baseUrl+'/responses',{method:'POST',headers:{authorization:'Bearer '+token},body:JSON.stringify(data)});
 assert.equal((await send(body,'wrong')).status,403);
 assert.equal((await send({...body,previous_response_id:'old'})).status,400);
 assert.equal((await send({...body,model:'homer-internal-consolidate'})).status,403);
 const request=send({...body,reasoning:{effort:'medium'}});
 await started.promise;
 const drained=bridge.drain();
 finish.resolve();assert.equal(await (await request).text(),completed);
 await drained;
 assert.equal((await send()).status,403);
 assert.deepEqual(seen,[{key:'Bearer test-value',body:{...body,reasoning:{effort:'medium'}}}]);
 const role={input:[],model:draft.model};
 const probe=async(url,env)=>{
  const rows=serviceRows(url,draft.key,{available:customServiceModels().map(m=>m.slug),compatible:[]},{});
  const probeBridge=await customModelBridge({...config,customModels:rows},env);
  try{
   const response=await fetch(probeBridge.baseUrl+'/responses',{method:'POST',headers:{authorization:'Bearer '+probeBridge.token},body:JSON.stringify(role)});
   await response.text();return response.status;
  }finally{await probeBridge.close();}
 };
 for(const env of [{},proxy])assert.equal(await probe(url,env),200);
 assert.deepEqual(seen.slice(1).map(r=>r.key),['Bearer test-value','Bearer test-value']);
 assert.deepEqual(attempts,[]);
 for(const [endpoint,port] of [[draft.url,443],['http://example.invalid/v1',80]]){
  assert.equal(await probe(endpoint,proxy),502);
  assert.deepEqual(attempts.splice(0),[['example.invalid:'+port,undefined,0]]);
 }
});

test('stale probe results survive editor restart and expired versions cannot drive inference',async()=>{
 let rows={},fail=false,count=0;
 const create=()=>customEditor(storage,()=>structuredClone(rows),async()=>{count++;if(fail)return {failure:'route',status:404};},(_,next)=>{rows=next;});
 const input=()=>({...draft,expected:customVersion(rows)});
 const editor=create();
 rows=(await editor.prepare('A',input(),()=>true)).rows;
 const original=structuredClone(rows);
 fail=true;
 assert.equal((await editor.prepare('A',input(),()=>true)).stale,true);
 assert.ok(create().stale('A'));
 assert.equal(unlockModels(storage,'A',rows).key,draft.key);
 const edit={use:'main',model:draft.model,effort:'high'};
 count=0;fail=false;
 await assert.rejects(create().prepare('A',{...input(),edit},()=>true),/config_invalid/);
 assert.equal(count,0);
 rows=(await create().prepare('A',input(),()=>true)).rows;
 assert.equal(create().stale('A'),false);
 for(const key of ['catalog','engine']){
  rows=structuredClone(original);
  const payload=JSON.parse(Buffer.from(rows.sealed,'base64'));
  payload.model.batch[key]=rows.batch[key]='expired';
  rows.sealed=Buffer.from(JSON.stringify(payload)).toString('base64');
  assert.ok(create().stale('A'));
  const expired=unlockModels(storage,'A',rows);assert.ok(expired.unavailable);assert.equal(expired.key,undefined);
  await assert.rejects(create().prepare('A',{...input(),edit},()=>true),/config_invalid/);
  assert.ok(unlockModels(storage,'A',(await create().prepare('A',{...input(),key:''},()=>true)).rows).key);
 }
});

test('business requests use the saved model identity at any effort and never replay failures',async t=>{
 const runtime=mkdtempSync(join(tmpdir(),'homer-ua-')),seen=[];
 const server=createServer(async(req,res)=>{
  let body='';for await(const b of req)body+=b;
  const {model,reasoning}=JSON.parse(body);
  seen.push([model,reasoning.effort,req.headers['user-agent'],req.headers.originator]);
  res.writeHead(404).end();
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port;
 const rows=serviceRows(url,draft.key,{available:customServiceModels().map(m=>m.slug),compatible:[draft.model]},{});
 const config={runtime,model:draft.model,customModels:rows};
 const bridge=await customModelBridge(config,{});
 t.after(async()=>{await bridge.close();server.close();rmSync(runtime,{recursive:true,force:true});});
 const native='homer/0.180.0 (Test OS; arm64) unknown (homer; 0.1.0)';
 const codex='codex-tui/0.180.0 (Test OS; arm64) xterm-256color (codex-tui; 0.180.0)';
 const send=async(model,effort)=>{
  const result=await fetch(bridge.baseUrl+'/responses',{method:'POST',
   headers:{authorization:'Bearer '+bridge.token,'user-agent':native,originator:'homer'},
   body:JSON.stringify({input:[],model,reasoning:{effort}})});
  await result.text();return result.status;
 };
 assert.equal(await send(draft.model,'medium'),404);
 assert.equal(await send(draft.model,'high'),404);
 assert.equal(await send(rows.choices.extract.model,'low'),404);
 assert.equal(await send('unverified','low'),403);
 assert.deepEqual(seen,[[draft.model,'medium',codex,'homer'],[draft.model,'high',codex,'homer'],[rows.choices.extract.model,'low',native,'homer']]);
});

test('only explicit context errors produce an opaque local marker, never upstream detail',async t=>{
 const runtime=mkdtempSync(join(tmpdir(),'homer-context-'));
 const detail=JSON.stringify({error:{code:'context_length_exceeded',message:'private detail'}});
 const cases=[
  [400,detail,true],[400,gzipSync(detail),true],[400,'{"error":{"message":"context_length_exceeded"}}',false],
  [400,'{"error":{"code":"invalid_request_error"}}',false],[400,'{',false],[400,' '.repeat(512*1024)+detail,false],
  [400,gzipSync(' '.repeat(512*1024)+detail),false],[429,detail,false],
 ];
 let index=0;
 const server=createServer((req,res)=>{
  req.resume();
  const [status,data]=cases[index++];
  res.writeHead(status,Buffer.isBuffer(data)?{'content-encoding':'gzip'}:{}).end(data);
 });
 await new Promise(r=>server.listen(0,'127.0.0.1',r));
 const url='http://127.0.0.1:'+server.address().port+'/v1';
 const bridge=await customModelBridge({runtime,customModels:serviceRows(url,draft.key,{available:[draft.model],compatible:[]},{})},{});
 t.after(async()=>{await bridge.close();server.close();rmSync(runtime,{recursive:true,force:true});});
 for(const [status,,matched] of cases){
  const response=await fetch(bridge.baseUrl+'/responses',{method:'POST',headers:{authorization:'Bearer '+bridge.token},body:JSON.stringify({model:draft.model,input:[]})});
  assert.equal(response.status,status);
  assert.equal(await response.text(),matched?bridge.contextError:'');
 }
 assert.equal(index,cases.length);
});

test('unified bridge refuses same-origin and cross-origin redirects without sending credentials or body',async t=>{
 const runtime=mkdtempSync(join(tmpdir(),'homer-redirection-')),landed=[];
 const second=createServer((req,res)=>{landed.push(req.url);res.writeHead(403).end();});
 const first=createServer((req,res)=>{
  if(req.url==='/land'){landed.push(req.url);res.writeHead(403).end();return;}
  res.writeHead(307,{location:req.url.startsWith('/same/')?'/land':'http://127.0.0.1:'+second.address().port+'/land'}).end();
 });
 for(const server of [first,second])await new Promise(r=>server.listen(0,'127.0.0.1',r));
 t.after(()=>{for(const server of [first,second])server.close();rmSync(runtime,{recursive:true,force:true});});
 for(const prefix of ['same','cross']){
  const url='http://127.0.0.1:'+first.address().port+'/'+prefix;
  const rows=serviceRows(url,draft.key,{available:customServiceModels().map(m=>m.slug),compatible:[]},{});
  const config={runtime,model:draft.model,customModels:rows};
  const bridge=await customModelBridge(config,{});
  try{
   const result=await fetch(bridge.baseUrl+'/responses',{method:'POST',headers:{authorization:'Bearer '+bridge.token},
    body:JSON.stringify({model:draft.model,input:[{role:'user',content:'private'}]})});
   assert.equal(result.status,502);assert.equal(result.headers.get('location'),null);await result.text();
  }finally{await bridge.close();}
 }
 assert.deepEqual(landed,[]);
});
