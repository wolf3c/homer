import test from 'node:test';import assert from 'node:assert/strict';import {EventEmitter}from'node:events';import{mkdtempSync,mkdirSync,rmSync}from'node:fs';import{join,resolve}from'node:path';import{tmpdir}from'node:os';import{Homer}from'../src/service.js';import{CodexEngine,type EngineOptions}from'../src/engine.js';import{NativeAccount}from'../src/native-account.js';
import {memberRuntimeConfig,resolveMemberSelection,type MemberOverrides} from '../src/member-models.js';
const scratch=resolve('.codex/scratch/native-account-browser-login');mkdirSync(scratch,{recursive:true});
function config(parent=scratch){const dir=mkdtempSync(join(parent,'service-'));mkdirSync(join(dir,'runtime'));mkdirSync(join(dir,'workspace'));return{appData:dir,codexHome:join(dir,'legacy-native'),nativeCodexHome:join(dir,'legacy-native'),codexBin:resolve('tests/fixtures/native-account-app-server.mjs'),runtime:join(dir,'runtime'),workspace:join(dir,'workspace'),model:'synthetic',requiresOpenaiAuth:false,stopGraceMs:100};}
test('control child without memory relays account notification before thread filtering, restart reads native storage, logout confirms empty state',async()=>{const c=config();c.codexHome=c.nativeCodexHome=join(c.appData,'codex');mkdirSync(c.codexHome,{recursive:true});const start=async()=>{const e=new CodexEngine(c,{cwd:c.appData,readRoots:[],instructions:'Synthetic only',tools:[],controlOnly:true},async()=>({}));const m=new NativeAccount((method,params)=>e.request(method,params));e.on('accountLoginCompleted',v=>m.completed(v));assert.equal(await e.start(),"");assert.equal(e.threadId,undefined);await assert.rejects(e.turn("Synthetic forbidden turn"),/engine_not_started/);return{e,m};};let p=await start();try{assert.equal((await p.m.start()).phase,'waiting');await p.e.request('synthetic/complete',{success:true});assert.equal((await p.m.state()).connected,true);await p.m.close();assert.equal(await p.e.close(),true);p=await start();const restored=await p.m.state();assert.equal(restored.connected,true);assert.equal(JSON.stringify(restored).includes('PRIVATE'),false);assert.equal((await p.m.logout()).connected,false);}finally{await p.m.close();await p.e.close();}});
test('Homer owns one control child, user-only account mutations and login handoff fence retain original main thread',async()=>{const c=Object.assign(config(),{supportsWebSocket:true,context:{contextWindow:272000,autoCompactTokenLimit:244800,autoCompactTokenLimitScope:'total' as const},webSearch:true,effort:'high'});class Main extends EventEmitter{threadId='synthetic-original-main';resumable=true;async start(){return this.threadId;}async turn(){return{status:'completed',text:'Synthetic'};}async close(){return true;}async interrupt(){return true;}}
 const app=new Homer(c,async()=>{},(_options:EngineOptions)=>new Main());try{await app.start();const thread=app.store.meta('mainThread'),tools=app.store.meta('mainToolsHash');await assert.rejects(()=>app.manageNativeAccount({action:'account_login'}),/native_account_user_action_required/);assert.equal(app.upgradeStatus().safe,true);const started=await app.manageNativeAccount({action:'account_login',approve:true});assert.equal(started.phase,'waiting');assert.equal(app.upgradeStatus().safe,false);const state=await app.manageNativeAccount({action:'account_state'});assert.equal(state.phase,'waiting');const manager=(app as any).nativeControl;assert.equal(manager.config.supportsWebSocket,undefined);assert.equal(manager.config.webSearch,undefined);assert.equal(manager.supportsWebSocket,false);await manager.request('synthetic/complete',{success:true});assert.equal((await app.manageNativeAccount({action:'account_state'})).connected,true);assert.equal(app.upgradeStatus().safe,true);assert.equal(app.store.meta('mainThread'),thread);assert.equal(app.store.meta('mainToolsHash'),tools);assert.equal(app.store.db.prepare("SELECT count(*) n FROM meta WHERE key='lease:native-control'").get()!.n,1);}finally{await app.close();}});

test('Main startup adopts prior login changes and preserves changes arriving during startup', async t => {
 for (const duringStartup of [false, true]) {
  await t.test(duringStartup ? 'new change during startup' : 'login completed before startup', async () => {
   const c = config();
   const forces: boolean[] = [];
   let app: Homer;
   class Main extends EventEmitter {
    async start() {
     if (duringStartup) {
      const control = (app as any).nativeControl as CodexEngine;
      await control.request('synthetic/complete', {success: true});
     }
     return 'synthetic-original-main';
    }
    async refreshCapabilities(force: boolean) {
     forces.push(force);
     return {pending: false};
    }
    async interrupt() { return true; }
    async close() { return true; }
   }
   app = new Homer(c, async () => {}, () => new Main() as any);
   try {
    await app.manageNativeAccount({action: 'account_login', approve: true});
    const control = (app as any).nativeControl as CodexEngine;
    await control.request('synthetic/complete', {success: true});
    assert.equal((await app.manageNativeAccount({action: 'account_state'})).connected, true);
    await app.start({keepManagementOnFailure: true});
    await (app as any).refreshMainCapabilities();
    await (app as any).refreshMainCapabilities();
    assert.deepEqual(forces, [duringStartup, false]);
    assert.equal(app.store.meta('mainThread'), 'synthetic-original-main');
   } finally { await app.close(); }
  });
 }
});

test('live ChatGPT save validates both roles and commits memory only after the profile write succeeds',async()=>{
 const c=Object.assign(config(),{chatgpt:undefined as import('../src/model-config.js').ChatGPTModelOverrides|undefined,model:'synthetic-hot-text',desktopModelSource:'codex' as const,desktopResources:{bundleRoot:'synthetic',manifestSha256:'a'.repeat(64)},pauseOldDesktopWork:true,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs')});
 const app=new Homer(c,async()=>{}),roles={main:{model:'synthetic-hot-image',effort:'low',serviceTier:'ultrafast'},worker:{model:'synthetic-hot-text',effort:'high',serviceTier:null}};
 try{
  const before=c.chatgpt,{revision}=await app.chatgptModels();let saved;
  await assert.rejects(()=>app.applyChatGPTModels({revision,changes:roles},()=>{throw Error('PRIVATE_DISK_FAILURE');}),/chatgpt_model_save_failed/);assert.equal(c.chatgpt,before);
  await assert.rejects(()=>app.applyChatGPTModels({revision,changes:{...roles,extra:{}}},()=>{throw Error('unexpected_write');}),/chatgpt_model_config_invalid/);
  await app.applyChatGPTModels({revision,changes:roles},value=>{assert.equal(c.chatgpt,before);saved=value;});assert.deepEqual(saved,roles);assert.deepEqual(c.chatgpt,roles);assert.equal(app.store.meta('mainThread'),undefined);
  await app.applyChatGPTModels({revision,changes:{worker:null}},value=>{saved=value;});
  assert.deepEqual(saved,{main:roles.main});
  assert.deepEqual(c.chatgpt,{main:roles.main});
 }finally{await app.close();rmSync(c.appData,{recursive:true,force:true});}
});

function chatgptHost(sink:ConstructorParameters<typeof Homer>[1]=async()=>{}){
 const c=Object.assign(config(tmpdir()),{
  chatgpt:undefined as import('../src/model-config.js').ChatGPTModelOverrides|undefined,
  model:'synthetic-hot-text',desktopModelSource:'codex' as const,desktopResources:{bundleRoot:'synthetic',manifestSha256:'a'.repeat(64)},
  pauseOldDesktopWork:true,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),
 });
 const app=new Homer(c,sink);
 const internals=app as unknown as {nativeControl:CodexEngine;engine:(options:EngineOptions,handle:()=>Promise<unknown>)=>CodexEngine;main:CodexEngine};
 return {c,app,internals,close:async()=>{await app.close();rmSync(c.appData,{recursive:true,force:true});}};
}

test('empty Main stays available after a known pre-send directory failure and accepts the next input',async()=>{
 const {app,internals,close}=chatgptHost();
 try{
  await app.manageNativeAccount({action:'account_state'});
  await internals.nativeControl.request('fixture/model-catalog',{mode:'unavailable'});
  await app.start({keepManagementOnFailure:true});
  const main=internals.main,thread=app.store.meta('mainThread'),pid=main.pid;
  assert.equal(main.resumable,false);
  assert.match(await app.message('Model catalog is unavailable','first-rejected'),/模型列表暂时无法确认/);
  assert.equal(app.inputs.list()[0]?.state,'failed');
  assert.equal((await main.request('fixture/inspect',{})).turnStarts,0);
  assert.equal(main.available,true);
  await internals.nativeControl.request('fixture/model-catalog',{mode:'recommended'});
  const reply=JSON.parse(await app.message('Next explicit request','next-input'));
  assert.equal(reply.model,'gpt-6-luna');
  assert.equal((await main.request('fixture/inspect',{})).turnStarts,1);
  assert.equal(main.pid,pid);
  assert.equal(app.store.meta('mainThread'),thread);
 }finally{await close();}
});

test('first login account change replaces only the empty native Main and preserves the Homer conversation',async()=>{
 const {app,internals,close}=chatgptHost();
 try{
  await app.start({keepManagementOnFailure:true});
  const main=internals.main,logical=main.threadId,native=main.nativeThreadId,pid=main.pid;
  assert.equal(main.resumable,false);
  await internals.nativeControl.request('fixture/account-switch',{userId:'fixture-next-user',catalogMode:'recommended'});
  const reply=JSON.parse(await app.message('First input after account change','first-input'));
  assert.equal(reply.model,'gpt-6-luna');
  assert.equal(reply.threadMethod,'thread/start');
  const receipt=await main.request('fixture/inspect',{});
  assert.equal(receipt.userId,'fixture-next-user');
  assert.equal(receipt.turnStarts,1);
  assert.notEqual(main.pid,pid);
  assert.notEqual(main.nativeThreadId,native);
  assert.equal(app.store.meta('mainThread'),logical);
  assert.equal(main.threadId,logical);
  assert.equal(app['nativeThreads'].current(logical!)?.nativeId,main.nativeThreadId);
 }finally{await close();}
});

test('an unconfirmed first turn does not qualify for empty Main replacement',async()=>{
 const {app,internals,close}=chatgptHost();
 try{
  await app.start({keepManagementOnFailure:true});
  const main=internals.main,native=main.nativeThreadId;
  await main.request('fixture/lose-turn-receipt',{});
  assert.match(await app.message('Unknown turn receipt','unknown-input'),/Homer 未完成/);
  assert.equal(app.inputs.list()[0]?.state,'uncertain');
  await internals.nativeControl.request('fixture/account-switch',{userId:'fixture-next-user',catalogMode:'recommended'});
  await assert.rejects(()=>app.message('Must never overlap','next-input'),/main_engine_unavailable/);
  assert.equal(main.nativeThreadId,native);
 }finally{await close();}
});

test('ChatGPT capabilities use the active model until completion and the saved model once idle',async()=>{
 let started!:()=>void;
 const firstStart=new Promise<void>(resolve=>{started=resolve;});
 const {c,app,internals,close}=chatgptHost(async event=>{if(event.type==='main_start')started();});
 const text={model:'synthetic-hot-text',effort:'medium',serviceTier:null};
 const image={model:'synthetic-hot-image',effort:'medium',serviceTier:null};
 c.chatgpt={main:text};
 try{
  await app.start({keepManagementOnFailure:true});
  const main=internals.main,settings=await app.chatgptModels();
  await main.request('fixture/hold-turn',{});
  const pending=app.message('Held turn','held-input');pending.catch(()=>{});
  await Promise.race([firstStart,pending.then(()=>assert.fail('turn finished before the fixture released it'))]);
  await app.applyChatGPTModels({revision:settings.revision,changes:{main:image}},()=>{});
  const active=await app.capabilities();
  assert.equal(active.model,text.model);
  assert.equal(active.catalogImageInput,false);
  await main.request('fixture/release-turn',{});
  assert.equal(JSON.parse(await pending).model,text.model);
  const idle=await app.capabilities();
  assert.equal(idle.model,image.model);
  assert.equal(idle.catalogImageInput,true);
  assert.equal(JSON.parse(await app.message('New explicit turn','new-input')).model,image.model);
 }finally{await close();}
});

test('Homer and Worker execute directory defaults and preserve explicit overrides through repair',async()=>{
 const {c,app,internals,close}=chatgptHost();
 let worker:CodexEngine|undefined;
 try{
  await app.chatgptModels();
  await internals.nativeControl.request('fixture/model-catalog',{mode:'recommended'});
  const settings=await app.chatgptModels();
  const mainDefault={model:'gpt-6-luna',effort:'medium',serviceTier:null};
  const workerDefault={model:'gpt-6-luna',effort:'low',serviceTier:null};
  assert.deepEqual(settings.current,{main:mainDefault,worker:workerDefault});
  assert.deepEqual(settings.inherited,{main:true,worker:true});
  assert.equal(settings.models?.[1]?.isDefault,true);
  await app.start({keepManagementOnFailure:true});
  const main=internals.main;
  worker=internals.engine({cwd:c.workspace,readRoots:[c.workspace],instructions:'Synthetic only',tools:[],role:'worker'},async()=>({}));
  await worker.start();
  const assertTurn=async(engine:CodexEngine,expected:typeof mainDefault)=>{
   const response=await engine.turn('Synthetic selection only');
   const turn=JSON.parse(response.text);
   assert.equal(turn.model,expected.model);
   assert.equal(turn.effort,expected.effort);
   assert.equal(turn.turnServiceTier,null);
   return turn;
  };
  assert.equal((await assertTurn(main,mainDefault)).threadMethod,'thread/start');
  await assertTurn(worker,workerDefault);
  await app.applyChatGPTModels({revision:settings.revision,changes:{worker:workerDefault}},overrides=>assert.deepEqual(overrides,{worker:workerDefault}));
  assert.deepEqual((await app.chatgptModels()).inherited,{main:true,worker:false});
  await internals.nativeControl.request('fixture/model-catalog',{mode:'unavailable'});
  assert.equal((await app.chatgptModels()).error,'native_models_unconfirmed');
  const reads=(await internals.nativeControl.request('fixture/inspect',{})).catalogReads;
  await assertTurn(main,mainDefault);
  await assertTurn(main,mainDefault);
  assert.equal((await internals.nativeControl.request('fixture/inspect',{})).catalogReads,reads);
  await assert.rejects(()=>app.applyChatGPTModels({revision:settings.revision,changes:{worker:null}},()=>assert.fail('stale write')),/native_models_unconfirmed/);
  await internals.nativeControl.request('fixture/model-catalog',{mode:'empty'});
  assert.equal((await app.chatgptModels()).error,'native_models_unconfirmed');
  await assert.rejects(()=>main.turn('No selectable model'),/engine_model_catalog_unconfirmed/);
  await internals.nativeControl.request('fixture/model-catalog',{mode:'regular'});
  const changed=await app.chatgptModels();
  assert.deepEqual(changed.unavailable,['worker']);
  assert.deepEqual(changed.current.worker,workerDefault);
  await assert.rejects(()=>worker!.turn('Invalid saved model'),/engine_model_unavailable/);
  await app.applyChatGPTModels({revision:changed.revision,changes:{worker:null}},overrides=>assert.deepEqual(overrides,{}));
  await assertTurn(worker,{model:'synthetic-hot-text',effort:'high',serviceTier:null});
 }finally{
  await worker?.close();await close();
 }
});

test('quota shares the native control child and reports native account invalidation',async()=>{
 const c=config(tmpdir()),changes:string[]=[];
 let app:Homer|undefined;
 try{
  app=new Homer(c,async()=>{});
  app.onStateChange(reason=>{if(reason)changes.push(reason);});
  await app.manageNativeAccount({action:'account_login',approve:true});
  const control=(app as any).nativeControl as CodexEngine;
  await control.request('synthetic/complete',{success:true});
  assert.deepEqual(await app.manageNativeAccount({action:'account_usage'}),{windows:[{remainingPercent:63,windowDurationMins:10080,resetsAt:null}],credits:{hasCredits:true,unlimited:false,balance:'25.50'}});
  await control.request('synthetic/hold-usage',{});
  await assert.rejects(app.manageNativeAccount({action:'account_usage'}),/native_account_usage_unavailable/);
  assert.equal(control['pending'].size,0);
  assert.deepEqual(changes,['native-account-changed']);
  assert.equal(await control.close(),true);
  assert.deepEqual(changes,['native-account-changed','native-account-disconnected']);
  assert.equal(control.threadId,undefined);
 }finally{await app?.close();rmSync(c.appData,{recursive:true,force:true});}
});

test('member row repair preserves unrelated overrides and publishes only after saving',async()=>{
 const defaults=resolveMemberSelection(null);
 const c=Object.assign(config(tmpdir()),{
  desktopModelSource:'website' as const,dailyDeepSeek:true,
  desktopResources:{bundleRoot:'synthetic',manifestSha256:'a'.repeat(64)},pauseOldDesktopWork:true,
  desktopConnection:memberRuntimeConfig(defaults,'https://fixture.invalid'),
  member:{subject:'synthetic',overrides:{main:{...defaults.main},worker:{model:'retired-model',effort:'high'}} as MemberOverrides},
 });
 let app:Homer|undefined;
 try{
  app=new Homer(c,async()=>{});
  const snapshot=app.memberModels();
  assert.deepEqual(snapshot.inherited,{main:false,worker:false});
  assert.deepEqual(snapshot.unavailable,['worker']);
  assert.equal(snapshot.current.worker.model,'retired-model');
  assert.deepEqual(snapshot.models?.find(row=>row.model==='deepseek-flash')?.supportedReasoningEfforts.map(level=>level.reasoningEffort),['none','low','high','max']);
  assert.ok(snapshot.models?.every(row=>row.serviceTiers.length===0));
  const original=c.member.overrides,edit={role:'main',selection:null};
  assert.throws(()=>app!.applyMemberModel(edit,()=>{throw Error('fixture_disk_failure');}),/chatgpt_model_save_failed/);
  assert.equal(c.member.overrides,original);
  assert.deepEqual(app.applyMemberModel(edit,value=>{
   assert.equal(c.member.overrides,original);
   assert.deepEqual(value,{worker:original.worker});
  }).inherited,{main:true,worker:false});
  const repaired={model:'deepseek-flash',effort:'none',serviceTier:null};
  const result=app.applyMemberModel({role:'worker',selection:repaired},()=>{});
  assert.deepEqual(result.current.worker,repaired);
  assert.deepEqual(result.unavailable,[]);
  assert.deepEqual(result.current.main,snapshot.defaults.main);
 }finally{await app?.close();rmSync(c.appData,{recursive:true,force:true});}
});
for(const stage of ['before spawn','after spawn','close before retry'] as const)test('second account change during empty Main reconnect keeps Main recoverable '+stage,async()=>{
 const {app,internals,close}=chatgptHost();
 let resume!:()=>void,observed!:()=>void,pause=true;
 const hold=new Promise<void>(resolve=>{resume=resolve;});
 const entered=new Promise<void>(resolve=>{observed=resolve;});
 const waitOnce=async()=>{if(pause){pause=false;observed();await hold;}};
 try{
  await app.start({keepManagementOnFailure:true});
  const main=internals.main,logical=main.threadId!,original=main.nativeThreadId,pid=main.pid;
  if(stage!=='after spawn'){
   const prepare=main.options.prepareProjectContext;
   main.options.prepareProjectContext=async(cwd,signal)=>{await waitOnce();return prepare?.(cwd,signal)??[];};
  }else{
   const request=main.request.bind(main);
   main.request=async(method,params,signal)=>{
    if(method==='config/read'&&main.pid!==pid)await waitOnce();
    return request(method,params,signal);
   };
  }
  await internals.nativeControl.request('fixture/account-switch',{userId:'fixture-b',catalogMode:'recommended'});
  const during=app.message('Request while reconnecting','during-reconnect');
  await Promise.race([entered,during.then(()=>assert.fail('reconnect did not await the test fence'))]);
  await internals.nativeControl.request('fixture/account-switch',{userId:'fixture-c',catalogMode:'recommended'});
  resume();
  assert.match(await during,/未能核实账号状态/);
  assert.equal(app.inputs.list()[0]?.state,'failed');
  await assert.rejects(()=>main.request('fixture/inspect',{}),/engine_disconnected/);
  assert.equal(app['nativeThreads'].current(logical)?.nativeId,original);
  assert.equal(app.store.meta('mainThread'),logical);
  if(stage==='close before retry'){await app.close({requireAllOwnersConfirmed:true});return;}
  const later=JSON.parse(await app.message('Next explicit request','after-reconnect'));
  const receipt=await main.request('fixture/inspect',{});
  assert.equal(later.model,'gpt-6-luna');
  assert.equal(receipt.userId,'fixture-c');
  assert.equal(receipt.turnStarts,1);
  assert.notEqual(main.nativeThreadId,original);
  assert.equal(app.store.meta('mainThread'),logical);
 }finally{resume();await close();}
});
