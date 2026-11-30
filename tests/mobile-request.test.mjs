import {test} from 'node:test';import assert from 'node:assert/strict';
import {build} from 'esbuild';
const source=await build({entryPoints:['ui/mobile-request.ts'],bundle:true,write:false,format:'cjs',platform:'browser',plugins:[{name:'synthetic-channel',setup(build){build.onResolve({filter:/^\.\/mobile-connection\.js$/},()=>({path:'channel',namespace:'synthetic'}));build.onLoad({filter:/.*/,namespace:'synthetic'},()=>({contents:'export const mobileCall=(op,input)=>globalThis.__call(op,input);'}));}}]});
function fixture(answer={}){const calls=[],module={exports:{}};Function('globalThis','module','exports',source.outputFiles[0].text)({__call:async(op,input)=>{calls.push({op,input});return typeof answer==='function'?answer():answer;}},module,module.exports);return {fetch:module.exports.mobileFetch,calls};}
test('a location decision uses the paired interaction route',async()=>{
 const f=fixture({fresh:true}),input={requestId:'mobile-location-test',text:'记住此站点'};
 const result=await f.fetch(new Request('https://localhost/api/interactions/location-card',{method:'POST',body:JSON.stringify(input)}));
 assert.equal(result.status,202);
 assert.deepEqual(f.calls,[{op:'interactions.respond',input:{id:'location-card',input}}]);
});
test('desktop file metadata and system actions have no mobile route',async()=>{
 const f=fixture();
 for(const suffix of ['/info','/reveal','/open']){
  const result=await f.fetch(new Request('https://localhost/api/preview/message-file'+suffix,{method:'POST',body:'{}'}));
  assert.deepEqual(await result.json(),{error:'route_not_found'});
 }
 assert.deepEqual(f.calls,[]);
});
test('Markdown resources keep the relative URL through the device media transport',async()=>{
 const f=fixture({mime:'image/png',data:'AAH/'}),resource='../图%20表.png?size=1#part';
 const response=await f.fetch(new Request('https://localhost/api/media/message-one/asset-00000000-0000-0000-0000-000000000000/3/resource/'+encodeURIComponent(resource)));
 assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/png');assert.deepEqual(new Uint8Array(await response.arrayBuffer()),new Uint8Array([0,1,255]));
 assert.deepEqual(f.calls,[{op:'media.read',input:{messageId:'message-one',assetId:'asset-00000000-0000-0000-0000-000000000000',revision:3,resource}}]);
});
test('mobile chat adapter preserves request identity and denies management paths before RTC',async()=>{
 const f=fixture({requestId:'same-request'}),response=await f.fetch(new Request('https://localhost/api/messages',{method:'POST',body:JSON.stringify({requestId:'same-request',text:'synthetic'})}));
 assert.equal(response.status,202);assert.deepEqual(f.calls,[{op:'messages.submit',input:{requestId:'same-request',text:'synthetic'}}]);
 for(const path of ['/api/update/approve','/api/mobile/state','/api/media/message-one/asset-00000000-0000-0000-0000-000000000000/3/reveal','/api/files/result-one/reveal','/api/channels/telegram'])assert.equal((await f.fetch(new Request('https://localhost'+path))).status,409);
 assert.equal(f.calls.length,1);
});
test('mobile reads decode the existing binary artifact bytes and revision selectors',async()=>{
 const f=fixture({filename:'synthetic.bin',mime:'application/octet-stream',data:Buffer.from([0,5,255,7]).toString('base64'),sha256:'synthetic'});
 const response=await f.fetch(new Request('https://localhost/api/media/message-one/asset-00000000-0000-0000-0000-000000000000/3'));
 assert.deepEqual(new Uint8Array(await response.arrayBuffer()),new Uint8Array([0,5,255,7]));
 assert.equal(response.headers.get('x-homer-artifact-hash'),'synthetic');
 assert.deepEqual(f.calls,[{op:'media.read',input:{messageId:'message-one',assetId:'asset-00000000-0000-0000-0000-000000000000',revision:3}}]);
});
test('voice playback forwards only the voice preview selector without changing exact file download',async()=>{
 const f=fixture({mime:'audio/wav',data:Buffer.from([0,5,255,7]).toString('base64')});
 const path='https://localhost/api/media/message-one/asset-00000000-0000-0000-0000-000000000000/3';
 const response=await f.fetch(new Request(path+'?preview=voice'));
 assert.equal(response.headers.get('content-type'),'audio/wav');
 assert.deepEqual(f.calls,[{op:'media.read',input:{messageId:'message-one',assetId:'asset-00000000-0000-0000-0000-000000000000',revision:3,preview:'voice'}}]);
 for(const suffix of ['?preview=html','/origin?preview=voice','?preview=voice&preview=voice','?preview=voice&path=/etc/hosts'])assert.equal((await f.fetch(new Request(path+suffix))).status,409);
 assert.equal(f.calls.length,1);
});
test('aborted reads do not become successful or generic error responses',async()=>{
 const f=fixture(),controller=new AbortController();controller.abort();
 await assert.rejects(f.fetch(new Request('https://localhost/api/history/state',{signal:controller.signal})),{name:'AbortError'});
 assert.equal(f.calls.length,0);
});

test('aborting an in-flight read rejects promptly while the original operation is not replayed',async()=>{
 let complete;const f=fixture(()=>new Promise(resolve=>{complete=resolve;})),controller=new AbortController();
 const response=f.fetch(new Request('https://localhost/api/history/state',{signal:controller.signal}));controller.abort();
 await assert.rejects(response,{name:'AbortError'});assert.equal(f.calls.length,1);complete({});
});

test('restored draft images use the same scoped preview operation over RTC',async()=>{
 const f=fixture({mime:'image/png',data:Buffer.from([0,5,255,7]).toString('base64')});
 const scope={threadId:'thread',requestId:'draft',assetId:'asset-00000000-0000-0000-0000-000000000000',revision:1};
 const response=await f.fetch(new Request('https://localhost/api/uploads/preview',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(scope)}));
 assert.equal(response.status,200);assert.equal(response.headers.get('content-type'),'image/png');
 assert.deepEqual(new Uint8Array(await response.arrayBuffer()),new Uint8Array([0,5,255,7]));
 assert.deepEqual(f.calls,[{op:'media.preview',input:scope}]);
});
test('mobile conversation and execution selectors retain exact Task and Worker identities',async()=>{
 const f=fixture();
 for(const path of ['/api/tasks/t/execution/r','/api/tasks/t/workers/w','/api/tasks/t/workers/w/after/20','/api/tasks/t/workers/w/messages/m/24000'])assert.equal((await f.fetch(new Request('https://localhost'+path))).status,200);
 assert.deepEqual(f.calls,[{op:'tasks.execution',input:{taskId:'t',runId:'r',before:undefined}},{op:'tasks.detail',input:{id:'t',workerId:'w'}},{op:'tasks.detail',input:{id:'t',workerId:'w',after:20}},{op:'tasks.detail',input:{id:'t',workerId:'w',messageId:'m',offset:24000}}]);
 assert.equal((await f.fetch(new Request('https://localhost/api/tasks/t/workers/w?after=20'))).status,409);assert.equal(f.calls.length,4);
});

test('history list uses scoped pages on the paired device transport',async()=>{
 const f=fixture();assert.equal((await f.fetch(new Request('https://localhost/api/tasks/list/archived/before/20'))).status,200);
 assert.equal((await f.fetch(new Request('https://localhost/api/tasks/list/needsUser'))).status,409);
 assert.deepEqual(f.calls,[{op:'tasks.list',input:{view:'archived',before:20}}]);
});

test('schedule center uses the same authenticated read operation over device transport',async()=>{
 const f=fixture({}),list={readEpoch:'epoch',view:'list',offset:20},detail={readEpoch:'epoch',view:'detail',scheduleId:'schedule-00000000-0000-4000-8000-000000000001'};
 for(const input of [list,detail]){
  const response=await f.fetch(new Request('https://localhost/api/schedules/read',{method:'POST',body:JSON.stringify(input)}));
  assert.equal(response.status,200);
 }
 assert.deepEqual(f.calls,[{op:'schedules.read',input:list},{op:'schedules.read',input:detail}]);
});

test('recent list and ID location use the same paired read operation as legacy pages',async()=>{
 const f=fixture();
 for(const path of ['visible/recent','visible/recent/before/dGVzdA','around/task-id']){
  assert.equal((await f.fetch(new Request('https://localhost/api/tasks/list/'+path))).status,200);
 }
 assert.deepEqual(f.calls,[
  {op:'tasks.list',input:{recent:true}},{op:'tasks.list',input:{recent:true,cursor:'dGVzdA'}},{op:'tasks.list',input:{around:'task-id'}},
 ]);
 const stale=fixture(()=>{throw Error('task_overview_cursor_stale');});
 const response=await stale.fetch(new Request('https://localhost/api/tasks/list/visible/recent/before/dGVzdA'));
 assert.equal(response.status,409);
 assert.deepEqual(await response.json(),{error:'task_overview_cursor_stale'});
});
