import test from 'node:test';import assert from 'node:assert/strict';import {EventEmitter}from'node:events';import{mkdtempSync,mkdirSync,rmSync}from'node:fs';import{join,resolve}from'node:path';import{tmpdir}from'node:os';import{Homer}from'../src/service.js';import{ChatGPTSelectionUnavailable,CodexEngine,type EngineOptions}from'../src/engine.js';import{NativeAccount}from'../src/native-account.js';
import {memberRuntimeConfig,resolveMemberSelection,type MemberOverrides} from '../src/member-models.js';
import {catalogVersion,engineVersion,serviceRows} from '../src/custom-service.js';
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

for(const mode of ['unavailable','empty'])test('an open Main leaves the original inputs pending until a model selection is confirmed: '+mode,async()=>{
 const {app,internals,close}=chatgptHost();
 try{
  await app.manageNativeAccount({action:'account_state'});
  await internals.nativeControl.request('fixture/model-catalog',{mode});
  await app.start({keepManagementOnFailure:true});
  const main=internals.main,thread=app.store.meta('mainThread'),pid=main.pid;
  assert.equal(main.resumable,false);
  const instanceId=app.store.meta('mainAgentId');
  const sourceRef=JSON.stringify({instanceId,threadId:thread,creatorAgentId:instanceId});
  const schedule=app.schedules.create({title:'Wait for the catalog',text:'Original timed input',trigger:{cron:'0 9 * * *',timeZone:'UTC'},sourceRef});
  const scheduled=app.store.transaction(()=>app.inputs.enqueueScheduled({deliveryId:'cold-model',scheduleId:schedule.id,scheduledAt:Date.now(),text:schedule.text,sourceRef}));
  const scheduledReceipt=()=>app.store.db.prepare('SELECT state,revision FROM agent_receipts WHERE messageId=?').get(scheduled);
  const accepted=app.submitMessage({text:'Wait for the catalog',requestId:'waiting-for-model'});
  await app.idle();
  assert.deepEqual({...scheduledReceipt()},{state:'pending',revision:0});
  assert.equal(app.inputs.list()[0]?.state,'queued');
  assert.equal(app.store.request('waiting-for-model'),undefined);
  assert.equal((await main.request('fixture/inspect',{})).turnStarts,0);
  assert.equal(main.available,true);
  await internals.nativeControl.request('fixture/model-catalog',{mode:'recommended'});
  await app.chatgptModels();
  await app.idle();
  const reply=JSON.parse(app.history.message(accepted.replyId)!.text);
  assert.equal(reply.model,'gpt-6-luna');
  assert.equal((await main.request('fixture/inspect',{})).turnStarts,2);
  assert.equal(scheduledReceipt()?.state,'received');
  assert.equal(app.inputs.list()[0]?.messageId,accepted.queueMessageId);
  assert.equal(main.pid,pid);
  assert.equal(app.store.meta('mainThread'),thread);
 }finally{await close();}
});

for(const scenario of ['user','scheduled','worker answer','early wake'])test('a catalog loss after claim preserves the '+scenario+' input until model recovery',async()=>{
 const {app,internals,close}=chatgptHost();
 try{
  await app.start({keepManagementOnFailure:true});
  const main=internals.main,threadId=app.store.meta('mainThread')!,instanceId=app.store.meta('mainAgentId')!;
  const requestId='post-claim-loss',text='Original text';
  let interactionId:string|undefined;
  if(scenario==='worker answer'){
   const sourceRequestId='worker-original';
   await app.message('Original Worker task',sourceRequestId);
   const actor={agentId:instanceId,threadId,sourceRequestId};
   const task=app.tasks.createTask(actor,{operationId:'worker-task',goal:'Choose a format'});
   const worker=app.tasks.workerOpen(actor,{operationId:'worker-open',taskId:task.taskId,text:'Choose a format'});
   const run=app.tasks.claim(worker.runId)!;
   app.tasks.bind(run.id,run.epoch,'worker-thread','worker-turn');
   interactionId=app.interactions.openQuestion({
    runId:run.id,runEpoch:run.epoch,taskVersion:run.version,threadId:'worker-thread',turnId:'worker-turn',
    requestId:'worker-question',source:'ask_main',kind:'question',details:{question:'Choose a format'},
    authority:{description:'Synthetic Worker test',sourceRequestId,nativeApprovals:false}
   },()=>true).interactionId;
   app.interactions.escalate(interactionId,'Which format?','User choice required');
   await app.idle();
   assert.equal(app.interactions.inspect(interactionId).state,'pending_user');
  }
  const turns=async()=>Number((await main.request('fixture/inspect',{})).turnStarts);
  const before=await turns(),select=main.options.chatgptModel!;
  let id:string,attempts=0;
  const receipt=()=>app.store.db.prepare('SELECT state,revision FROM agent_receipts WHERE messageId=?').get(id);
  main.options.chatgptModel=async allowUnselected=>{
   if(++attempts===1){
    await internals.nativeControl.request('fixture/model-catalog',{mode:'empty'});
    await app.chatgptModels();
    const error=new ChatGPTSelectionUnavailable('engine_model_catalog_unconfirmed');
    if(scenario==='early wake'){
     await internals.nativeControl.request('fixture/model-catalog',{mode:'recommended'});
     await app.chatgptModels();
     assert.equal(receipt()?.state,'offered');
     assert.equal(await turns(),before);
    }
    throw error;
   }
   return select(allowUnselected);
  };
  if(scenario!=='scheduled')id=app.submitMessage({requestId,text,...(interactionId?{interactionId}:{})}).queueMessageId!;
  else{
   const sourceRef=JSON.stringify({threadId,instanceId,creatorAgentId:instanceId});
   const schedule=app.schedules.create({title:'Post-claim loss',text,trigger:{cron:'0 9 * * *',timeZone:'UTC'},sourceRef});
   id=app.store.transaction(()=>app.inputs.enqueueScheduled({deliveryId:requestId,scheduleId:schedule.id,scheduledAt:Date.now(),text:schedule.text,sourceRef}));
   app.recheckScheduledMessages();
  }
  const position=()=>app.store.db.prepare(`SELECT m.seq,coalesce(json_extract(m.payloadJson,'$.queueOrder'),
    json_extract(o.detailsJson,'$.mainQueueOrder'),m.seq) position
    FROM agent_messages m JOIN operations o ON o.id=m.operationKey WHERE m.id=?`).get(id);
  const originalPosition=position();
  assert.ok(originalPosition);
  await app.idle();
  if(scenario!=='early wake'){
   assert.deepEqual({...receipt()},{state:'pending',revision:2});
   assert.equal(attempts,1);
   assert.equal(await turns(),before);
   if(interactionId){
    const answer=app.interactions.inspect(interactionId);
    assert.equal(answer.state,'pending_user');
    assert.equal(answer.responseUserMessageId,requestId);
    assert.equal(answer.responseUserText,text);
    const duplicate=app.submitMessage({requestId,text,interactionId});
    assert.equal(duplicate.fresh,false);
    assert.equal(duplicate.queueMessageId,id);
   }
   await internals.nativeControl.request('fixture/model-catalog',{mode:'recommended'});
   await app.chatgptModels();
   await app.idle();
  }
  assert.equal(receipt()?.state,'received');
  assert.deepEqual(position(),originalPosition);
  assert.equal(attempts,2);
  assert.equal(await turns(),before+1);
  assert.equal(app.store.meta('mainThread'),threadId);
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

test('ChatGPT excludes persistent from selection while retaining valid Astra preferences',async()=>{
 const {c,app,internals,close}=chatgptHost();
 const savedMain={model:'gpt-6.3-astra',effort:'persistent',serviceTier:null};
 const savedWorker={model:'gpt-6.3-astra',effort:'high',serviceTier:null};
 c.chatgpt={main:savedMain,worker:savedWorker};
 let worker:CodexEngine|undefined;
 try{
  await app.manageNativeAccount({action:'account_state'});
  await internals.nativeControl.request('fixture/model-catalog',{mode:'persistent-only'});
  const empty=await app.chatgptModels();
  assert.deepEqual(empty.models,[]);
  assert.deepEqual(empty.unavailable,['main','worker']);
  await internals.nativeControl.request('fixture/model-catalog',{mode:'astra'});
  const settings=await app.chatgptModels();
  assert.deepEqual(settings.models?.[0]?.supportedReasoningEfforts,[{reasoningEffort:'low'},{reasoningEffort:'high'}]);
  assert.equal(settings.models?.[0]?.defaultReasoningEffort,'low');
  assert.deepEqual(settings.unavailable,['main']);
  assert.deepEqual(settings.current,{main:savedMain,worker:savedWorker});
  await assert.rejects(()=>app.applyChatGPTModels({revision:settings.revision,changes:{worker:savedMain}},()=>assert.fail('unsupported write')),/chatgpt_model_selection_unavailable/);

  const nextMain={...savedMain,effort:'low'};
  await app.applyChatGPTModels({revision:settings.revision,changes:{main:nextMain}},overrides=>assert.deepEqual(overrides,{main:nextMain,worker:savedWorker}));
  await app.start({keepManagementOnFailure:true});
  worker=internals.engine({cwd:c.workspace,readRoots:[c.workspace],instructions:'Synthetic only',tools:[],role:'worker'},async()=>({}));
  await worker.start();
  for(const [engine,expected] of [[internals.main,nextMain],[worker,savedWorker]] as const){
   const reply=JSON.parse((await engine.turn('Synthetic selection only')).text);
   assert.equal(reply.model,expected.model);
   assert.equal(reply.effort,expected.effort);
   assert.equal(reply.turnServiceTier,expected.serviceTier);
  }
  const nextWorker={...savedWorker,effort:'low'};
  await app.applyChatGPTModels({revision:settings.revision,changes:{worker:nextWorker}},overrides=>assert.deepEqual(overrides,{main:nextMain,worker:nextWorker}));
  const updated=JSON.parse((await worker.turn('Synthetic updated Worker selection')).text);
  assert.equal(updated.model,nextWorker.model);
  assert.equal(updated.effort,nextWorker.effort);
 }finally{await worker?.close();await close();}
});

test('only a native usage HTTP 401 in the status position permits credential recovery',async()=>{
 const c=config(tmpdir()),engine=new CodexEngine(c,{cwd:c.appData,readRoots:[],instructions:'Synthetic',tools:[],controlOnly:true},async()=>({}));
 const usage='account/rateLimits/read',prefix='failed to fetch codex rate limits: GET https://example.invalid/backend-api/wham/usage failed: ';
 const unauthorized=prefix+'401 Unauthorized; content-type=application/json; body=PRIVATE';
 try{
  await engine.start();
  async function classify(message:string,method=usage,code=-32603){
   await engine.request('synthetic/fail-next',{method,error:{code,message}});
   return engine.request(method,{}).then(()=>assert.fail('expected error'),error=>error.message);
  }
  assert.equal(await classify(unauthorized),'native_usage_unauthorized');
  for(const message of ['401 Unauthorized',prefix+'403 Forbidden',prefix+'429 Too Many Requests',
   prefix+'503 Service Unavailable; body='+unauthorized,prefix+'401 UnauthorizedX; body=PRIVATE',
   'failed to fetch codex rate limits: error sending request']){
   const error=await classify(message);
   assert.notEqual(error,'native_usage_unauthorized');
   assert.doesNotMatch(error,/PRIVATE|example.invalid/);
  }
  assert.notEqual(await classify(unauthorized,'model/list'),'native_usage_unauthorized');
  assert.notEqual(await classify(unauthorized,usage,-32000),'native_usage_unauthorized');
 }finally{await engine.close();rmSync(c.appData,{recursive:true,force:true});}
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
  assert.ok(snapshot.models?.some(row=>row.model==='gpt-6.3-astra'));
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
  const saved=c.member.overrides;
  const customModels=serviceRows('https://custom.invalid','synthetic-secret',{available:['gpt-6-luna'],compatible:[],catalog:catalogVersion(),engine:engineVersion},{});
  assert.equal(app.modelConfig.model,defaults.main.model);
  await app.close({requireAllOwnersConfirmed:true});
  app=new Homer({...c,customModels},async()=>{});
  assert.equal(app.modelConfig.model,'gpt-6-luna');
  assert.ok(!JSON.stringify(app.memberModels()).includes('synthetic-secret'));
  assert.equal(app.memberModels().models?.length,8);
  assert.equal(app.memberModels().models?.some(row=>row.model==='gpt-6.3-astra'),false);
  await app.close({requireAllOwnersConfirmed:true});
  app=new Homer(c,async()=>{});
  assert.equal(app.modelConfig.model,defaults.main.model);assert.equal(c.member.overrides,saved);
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
