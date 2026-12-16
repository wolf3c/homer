import './fixtures/synthetic-home.mjs';
// Production adapter with a synthetic Node peer and fresh private SQLite files only.
import{test,type TestContext}from'node:test';
import assert from'node:assert/strict';
import{mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync,realpathSync}from'node:fs';
import{join,resolve}from'node:path';
import{DatabaseSync}from'node:sqlite';
import{CodexEngine,type EngineOptions}from'../src/engine.js';
import{Store}from'../src/store.js';
import{NativeThreadBindings}from'../src/native-thread-bindings.js';
import type{Config}from'../src/config.js';
const logical='binding-root',child='binding-child';
type Call={method:string;threadId?:string;mode?:string;basePath?:string;name?:string};
function fixture(t:TestContext,{mode='disabled',state={},registerRoot=true}:{mode?:'enabled'|'disabled';state?:Record<string,unknown>;registerRoot?:boolean}={}){
 const parent=resolve('.codex/scratch/engine-thread-bindings');mkdirSync(parent,{recursive:true});
 const root=realpathSync(mkdtempSync(join(parent,'case-'))),home=join(root,'codex');
 for(const name of['codex','runtime','workspace'])mkdirSync(join(root,name),{mode:0o700});
 writeFileSync(join(home,'fixture.json'),JSON.stringify({sourceId:logical,sourceProvider:'openai',...state}));
 const nativePath=join(home,'state_5.sqlite'),seed=new DatabaseSync(nativePath);
 seed.exec('CREATE TABLE threads(id TEXT PRIMARY KEY,model_provider TEXT,memory_mode TEXT,history TEXT)');
 seed.prepare('INSERT INTO threads VALUES(?,?,?,?)').run(logical,'openai',mode,'synthetic retained context');seed.close();
 const store=new Store(join(root,'homer.sqlite')),bindings=new NativeThreadBindings(store),engines:CodexEngine[]=[];
 if(registerRoot)bindings.publish(logical,logical,{nativeId:logical,provider:'openai',parentNativeId:null},()=>true);
 const config:Config={codexBin:resolve('tests/fixtures/thread-binding-app-server.mjs'),codexHome:home,nativeCodexHome:home,workspace:join(root,'workspace'),runtime:join(root,'runtime'),model:'synthetic-binding-model',baseUrl:'http://127.0.0.1:9/v1',requiresOpenaiAuth:false,fast:false,serviceTier:null,stopGraceMs:100};
 const create=(role:'main'|'worker'='worker',options:Partial<EngineOptions>={})=>{const engine=new CodexEngine(config,{role,threadId:logical,cwd:config.workspace,readRoots:[],instructions:'Synthetic binding protocol.',tools:[],nativeThreads:bindings,...options},async()=>{throw Error('unexpected_model_tool');});engines.push(engine);return engine;};
 const rows=()=>{const db=new DatabaseSync(nativePath,{readOnly:true});try{return db.prepare('SELECT * FROM threads ORDER BY id').all();}finally{db.close();}};
 const parentRow=()=>rows().find(value=>value.id===logical);
 const forkKey='nativeThreadForkPending:v1:'+logical;
 const original=parentRow(),meta=()=>JSON.stringify(store.db.prepare('SELECT key,value FROM meta WHERE key<>? ORDER BY key').all(forkKey)),originalMeta=meta();
 const forkPending=()=>store.meta(forkKey)!==undefined;
 const calls=():Call[]=>existsSync(join(home,'calls.jsonl'))?readFileSync(join(home,'calls.jsonl'),'utf8').trim().split('\n').filter(Boolean).map(line=>JSON.parse(line)):[];
 const unchanged=(expectedPending=false)=>{assert.equal(forkPending(),expectedPending);assert.equal(bindings.current(logical)?.nativeId,logical);assert.equal(bindings.segment(child),undefined);assert.equal(meta(),originalMeta);assert.deepEqual(parentRow(),original);assert.equal(calls().filter(value=>value.method==='turn/start').length,0);};
 t.after(async()=>{let stopped=true;for(const engine of engines)if(!await engine.close())stopped=false;store.close();if(stopped)rmSync(root,{recursive:true,force:true});assert.equal(stopped,true,'synthetic peer must stop before deleting private native state');});
 return{home,config,bindings,create,rows,parentRow,original,calls,unchanged,forkPending,release:()=>writeFileSync(join(home,'release-fork'),'1')};
}
async function pending(home:string){for(let attempt=0;attempt<300;attempt++){if(existsSync(join(home,'fork-pending')))return;await new Promise(resolve=>setTimeout(resolve,5));}throw Error('synthetic_fork_marker_timeout');}

test('a named new main publishes only after its native name is saved and does not rename on resume',async t=>{
 const f=fixture(t,{registerRoot:false}),engine=f.create('main',{threadId:undefined,initialThreadName:'荷马主对话'});
 assert.equal(await engine.start(),'binding-clean');
 assert.equal(f.bindings.current('binding-clean')?.nativeId,'binding-clean');
 assert.equal(await engine.close(),true);
 assert.equal(await f.create('main',{threadId:'binding-clean',initialThreadName:'荷马主对话'}).start(),'binding-clean');
 assert.deepEqual(f.calls().filter(call=>call.method.startsWith('thread/')&&!call.method.includes('background')),[
  {method:'thread/start'},{method:'thread/name/set',threadId:'binding-clean',name:'荷马主对话'},
  {method:'thread/read',threadId:'binding-clean'},{method:'thread/resume',threadId:'binding-clean'},
 ]);
});

test('a failed empty replacement name never publishes the new native segment',async t=>{
 const f=fixture(t,{registerRoot:false,state:{rejectName:true}});
 f.bindings.publish(logical,logical,{nativeId:logical,provider:'homer',parentNativeId:null},()=>true);
 const engine=f.create('main',{initialThreadName:'荷马主对话'});
 await assert.rejects(engine.start(logical),/engine_rpc_failed/);
 assert.equal(f.calls().filter(call=>call.method==='thread/name/set').length,1);
 assert.equal(f.bindings.current(logical)?.nativeId,logical);
 assert.equal(f.bindings.segment('binding-clean'),undefined);
});

test('failure to save a new main name leaves its native binding unpublished',async t=>{
 const f=fixture(t,{registerRoot:false,state:{rejectName:true}});
 const engine=f.create('main',{threadId:undefined,initialThreadName:'荷马主对话'});
 await assert.rejects(engine.start(),/engine_rpc_failed/);
 assert.equal(f.bindings.current('binding-clean'),undefined);
 assert.equal(f.calls().filter(call=>call.method==='thread/name/set').length,1);
});

test('a name reply without a success result does not publish a binding',async t=>{
 const f=fixture(t,{registerRoot:false,state:{missingNameResult:true}});
 await assert.rejects(f.create('main',{threadId:undefined,initialThreadName:'荷马主对话'}).start(),/engine_initial_thread_name_unconfirmed/);
 assert.equal(f.bindings.current('binding-clean'),undefined);
 assert.equal(f.calls().filter(call=>call.method==='thread/name/set').length,1);
});

test('a name acknowledgement cannot publish after the startup owner changes',async t=>{
 const f=fixture(t,{registerRoot:false,state:{holdName:true}});
 let current=true;
 const engine=f.create('main',{threadId:undefined,initialThreadName:'荷马主对话',isCurrent:()=>current});
 const start=engine.start();
 const rejected=assert.rejects(start,/native_thread_owner_changed/);
 await pending(f.home);
 assert.equal(f.bindings.current('binding-clean'),undefined);
 current=false;
 f.release();
 await rejected;
 assert.equal(f.bindings.current('binding-clean'),undefined);
 assert.equal(f.calls().filter(call=>call.method==='thread/name/set').length,1);
});

test('a name acknowledgement cannot publish after the startup model changes',async t=>{
 const f=fixture(t,{registerRoot:false,state:{holdName:true}});
 const engine=f.create('main',{threadId:undefined,initialThreadName:'荷马主对话'});
 const rejected=assert.rejects(engine.start(),/native_thread_owner_changed/);
 await pending(f.home);
 f.config.model='synthetic-replacement-model';
 f.release();
 await rejected;
 assert.equal(f.bindings.current('binding-clean'),undefined);
});

test('a named main can change model and resume the same thread in another working directory',async t=>{
 const f=fixture(t,{registerRoot:false});
 const engine=f.create('main',{threadId:undefined,initialThreadName:'荷马主对话'});
 const id=await engine.start();
 assert.equal((await engine.turn('first synthetic round')).status,'completed');
 f.config.model='synthetic-replacement-model';
 const cwd=join(f.config.workspace,'another-project');
 mkdirSync(cwd);
 assert.equal((await engine.turn('next synthetic round',{cwd})).status,'completed');
 assert.equal(engine.threadId,id);
 assert.equal(f.calls().findLast(call=>call.method==='thread/resume')?.threadId,id);
 assert.equal(f.calls().filter(call=>call.method==='thread/name/set').length,1);
});

test('tool migration creates a clean segment and cold resumes it under the original logical ID',async t=>{
 const f=fixture(t),engine=f.create('main',{nativeTools:'main',threadMigration:{handoff:'synthetic handoff',commit:()=>{}}});
 assert.equal(await engine.start(),logical);
 assert.equal(engine.nativeThreadId,'binding-clean');
 assert.equal(f.bindings.current(logical)?.nativeId,'binding-clean');
 assert.equal(f.calls().filter(call=>call.method==='thread/fork').length,0);
 assert.equal(f.calls().find(call=>call.method==='thread/inject_items')?.threadId,'binding-clean');
 assert.equal(f.calls().filter(call=>call.method==='turn/start').length,0);
 assert.deepEqual(f.parentRow(),f.original);
 assert.deepEqual(await engine.refreshCapabilities(true),{pending:false});
 assert.equal(f.calls().filter(call=>call.method==='thread/start').length,1);
 assert.equal(f.calls().findLast(call=>call.method==='thread/resume')?.threadId,'binding-clean');
 assert.equal(await engine.close(),true);
 assert.equal(await f.create('main').start(),logical);
 assert.equal(f.calls().findLast(call=>call.method==='thread/resume')?.threadId,'binding-clean');
});

test('an unconfirmed fork blocks tool migration even to the same target provider',async t=>{
 const f=fixture(t);
 f.bindings.beginFork(logical,logical,'homer',()=>true);
 await assert.rejects(f.create('worker',{threadMigration:{handoff:'synthetic handoff',commit:()=>{}}}).start(),/native_thread_fork_unconfirmed/);
 assert.equal(f.calls().filter(call=>call.method==='thread/start').length,0);
 f.unchanged(true);
});

test('a migration with a failed injection does not publish or update the tool fingerprint',async t=>{
 const f=fixture(t,{state:{rejectInjection:true}});let committed=false;
 const engine=f.create('worker',{threadMigration:{handoff:'synthetic handoff',commit:()=>{committed=true;}}});
 await assert.rejects(engine.start());
 assert.equal(committed,false);
 assert.equal(f.bindings.segment('binding-clean'),undefined);
 f.unchanged();
});

test('a failed legacy fingerprint commit rolls back both the old root and the clean binding',async t=>{
 const f=fixture(t,{registerRoot:false});
 const engine=f.create('worker',{threadMigration:{handoff:'synthetic handoff',commit:()=>{throw Error('synthetic_fingerprint_conflict');}}});
 await assert.rejects(engine.start(),/synthetic_fingerprint_conflict/);
 assert.equal(f.bindings.segment(logical),undefined);
 assert.equal(f.bindings.segment('binding-clean'),undefined);
 assert.equal(f.bindings.current(logical),undefined);
 assert.deepEqual(f.parentRow(),f.original);
});

for(const role of['main','worker'] as const)for(const mode of['enabled','disabled'] as const)test(role+' provider fork preserves native '+mode+' mode and stable logical identity across cold resume',async t=>{
 const f=fixture(t,{mode}),engine=f.create(role);
 assert.equal(await engine.start(),logical);assert.equal(engine.threadId,logical);assert.equal(engine.nativeThreadId,child);assert.equal(f.forkPending(),false);
 assert.deepEqual(f.bindings.current(logical),{logicalId:logical,nativeId:child,provider:'homer',parentNativeId:logical});
 assert.deepEqual(f.parentRow(),f.original);assert.equal(f.rows().find(value=>value.id===child)?.memory_mode,mode);assert.equal(f.rows().find(value=>value.id===child)?.history,f.original?.history);
 assert.equal(f.calls().filter(value=>value.method==='turn/start').length,0);assert.deepEqual(f.calls().filter(value=>value.method==='thread/memoryMode/set'),[{method:'thread/memoryMode/set',threadId:child,mode}]);
 const read=await engine.request('thread/read',{threadId:logical,includeTurns:false});assert.equal(read.thread.id,logical);assert.equal(read.thread.modelProvider,'homer');assert.equal(f.calls().filter(value=>value.method==='thread/read').at(-1)?.threadId,child);
 assert.equal(await engine.close(),true);const prior=f.calls().length,next=f.create(role);assert.equal(await next.start(),logical);assert.equal(next.nativeThreadId,child);
 assert.equal(f.calls().slice(prior).filter(value=>value.method==='thread/fork').length,0);assert.equal(f.calls().slice(prior).find(value=>value.method==='thread/resume')?.threadId,child);
 assert.equal(f.rows().find(value=>value.id===child)?.memory_mode,mode);assert.deepEqual(f.parentRow(),f.original);assert.equal(f.calls().filter(value=>value.method==='turn/start').length,0);
});

test('onStarted stores the accepted native segment while public RPC identity remains logical',async t=>{
 const f=fixture(t),engine=f.create();await engine.start();assert.equal(f.calls().filter(value=>value.method==='turn/start').length,0);
 let accepted:string|undefined;const result=await engine.turn('synthetic explicit local turn',{onStarted:turnId=>{accepted=turnId;f.bindings.bindTurn(logical,engine.nativeThreadId!,turnId,()=>engine.turnId===turnId);}});
 assert.equal(result.status,'completed');assert.equal(result.text,'synthetic binding reply');assert.equal(accepted,'bound-turn');assert.deepEqual(f.bindings.turn(logical,'bound-turn'),{logicalId:logical,nativeId:child,turnId:'bound-turn'});assert.equal(f.calls().find(value=>value.method==='turn/start')?.threadId,child);
});

for(const revoke of['owner','can-fork','source-config'])test('a delayed fork ACK cannot publish after '+revoke+' revocation while the head remains unchanged',async t=>{
 const f=fixture(t,{state:{holdFork:true}});let current=true,canFork=true;
 const engine=f.create('worker',{isCurrent:()=>current,canFork:()=>canFork});const started=engine.start();const rejected=assert.rejects(started,/native_thread_owner_changed/);
 await pending(f.home);assert.ok(f.rows().some(value=>value.id===child),'native fork must exist while its receipt is held');assert.equal(f.bindings.current(logical)?.nativeId,logical);
 if(revoke==='owner')current=false;else if(revoke==='can-fork')canFork=false;else f.config.baseUrl='http://127.0.0.1:10/v1';
 f.release();await rejected;f.unchanged(true);assert.equal(f.calls().filter(value=>value.method==='thread/memoryMode/set').length,0);
});

test('close cancels a pending fork receipt without publishing its native child',async t=>{
 const f=fixture(t,{state:{holdFork:true}}),engine=f.create();const rejected=assert.rejects(engine.start(),/engine_closed|engine_disconnected/);
 await pending(f.home);assert.ok(f.rows().some(value=>value.id===child),'native fork must exist before cancellation');assert.equal(await engine.close(),true);f.release();await rejected;f.unchanged(true);
});

test('lost native fork receipt keeps original binding and blocks a second fork on cold startup',async t=>{
 const f=fixture(t,{state:{holdFork:true}}),engine=f.create();
 const rejected=assert.rejects(engine.start(),/engine_closed|engine_disconnected/);
 await pending(f.home);
 assert.ok(f.rows().some(row=>row.id===child));assert.equal(f.forkPending(),true);
 assert.equal(await engine.close(),true);
 await rejected;
 assert.equal(f.bindings.current(logical)?.nativeId,logical);
 await assert.rejects(f.create('main').start(),/^Error: native_thread_fork_unconfirmed$/);
 assert.equal(f.calls().filter(call=>call.method==='thread/fork').length,1);
 assert.equal(f.calls().filter(call=>call.method==='turn/start').length,0);
 assert.equal(f.bindings.segment(child),undefined);
 f.config.baseUrl=undefined;
 assert.equal(await f.create('main').start(),logical);
 assert.equal(f.calls().findLast(call=>call.method==='thread/resume')?.threadId,logical);
 assert.equal(f.forkPending(),true);
});

for(const routing of ['default','managed','other-origin','missing','error'] as const)test('cold Codex resume uses the generic bridge only for a verified default workspace: '+routing,async t=>{
 const workspaceRouting=routing==='missing'?undefined:{
  chatgptAccountId:'synthetic-workspace',
  backendOrigin:routing==='other-origin'?'https://workspace.example.invalid':'https://chatgpt.com',
  accountRoutingOverride:routing==='managed'?'us':'NO_CONSTRAINT'
 };
 const f=fixture(t,{state:{account:routing==='error'?'error':{account:{type:'chatgpt'},workspaceRouting}}});
 Object.assign(f.config,{desktopModelSource:'codex',pauseOldDesktopWork:true,desktopResources:{bundleRoot:f.config.workspace,manifestSha256:'0'.repeat(64)}});
 assert.equal(await f.create('main').start(),logical);
 assert.equal(f.calls().filter(call=>call.method==='account/read').length,1);
 assert.equal(f.calls().find(call=>call.method==='thread/resume')?.basePath,routing==='default'?'/backend-api/codex':'/');
 assert.equal(f.calls().filter(call=>call.method==='thread/fork').length,0);
});

for(const fault of['thread-provider','top-provider','parent','same-id','missing-id','empty-id'])test('malformed native fork evidence is fenced before publication: '+fault,async t=>{
 const f=fixture(t,{state:{fault}}),engine=f.create();await assert.rejects(engine.start(),/engine_native_provider_mismatch|engine_resume_thread_mismatch|native_memory_thread_invalid/);f.unchanged(true);
});

for(const projection of['missing','invalid','ignored'])test('fork mode projection '+projection+' cannot publish a native segment',async t=>{
 const f=fixture(t,{state:{projection}}),engine=f.create();await assert.rejects(engine.start(),/native_memory_mode_missing|native_memory_mode_invalid|native_memory_mode_mismatch/);f.unchanged(true);
});

for(const source of['missing','invalid'])test('source memory projection '+source+' prevents native fork even when native thread metadata exists',async t=>{
 const f=fixture(t),db=new DatabaseSync(join(f.home,'state_5.sqlite'));if(source==='missing')db.prepare('DELETE FROM threads WHERE id=?').run(logical);else db.prepare('UPDATE threads SET memory_mode=? WHERE id=?').run('unknown',logical);db.close();const before=f.parentRow();
 const engine=f.create();await assert.rejects(engine.start(),source==='missing'?/^Error: native_memory_mode_missing$/:/^Error: native_memory_mode_invalid$/);
 assert.equal(f.bindings.current(logical)?.nativeId,logical);assert.equal(f.bindings.segment(child),undefined);assert.deepEqual(f.parentRow(),before);assert.equal(f.calls().filter(value=>value.method==='thread/fork').length,0);assert.equal(f.calls().filter(value=>value.method==='turn/start').length,0);
});

for(const readFault of['provider','unknown-provider','id'])test('saved native route evidence is checked before fork: '+readFault,async t=>{
 const f=fixture(t,{state:{readFault}}),engine=f.create();await assert.rejects(engine.start(),/^Error: engine_native_provider_mismatch$/);f.unchanged();assert.equal(f.calls().filter(value=>value.method==='thread/fork').length,0);
});
