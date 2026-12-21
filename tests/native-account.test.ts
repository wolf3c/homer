import test from 'node:test';
import assert from 'node:assert/strict';
import {NativeAccount} from '../src/native-account.js';
function fixture(timeoutMs=600000){let account:any=null,started=0,cancelFailure=false;const calls:any[]=[];const manager=new NativeAccount(async(method,params)=>{calls.push({method,params});if(method==='account/read')return {account};if(method==='account/login/start')return {type:'chatgpt',loginId:'synthetic-login-'+ ++started,authUrl:'https://auth.openai.com/oauth/authorize?state=SYNTHETIC'};if(method==='account/login/cancel'){if(cancelFailure)throw Error('SYNTHETIC_PRIVATE_SERVER_BODY');return {status:'canceled'};}if(method==='account/logout'){account=null;return {};}throw Error('unexpected_rpc');},{timeoutMs});return {manager,calls,get started(){return started;},setAccount(value:any){account=value;},setCancelFailure(value:boolean){cancelFailure=value;}};}
test('native login requires account/read confirmation, suppresses duplicate starts and exposes no account PII',async()=>{const f=fixture();try{const a=await f.manager.start();assert.equal(a.phase,'waiting');assert.equal(a.connected,false);assert.equal(f.manager.pending,true);await f.manager.start();assert.equal(f.started,1);f.manager.completed({loginId:'synthetic-login-1',success:true});assert.equal((await f.manager.state()).connected,false);assert.equal((await f.manager.state()).phase,'unconfirmed');f.setAccount({type:'chatgpt',email:'synthetic-private@example.invalid',planType:'plus'});const s=await f.manager.state();assert.equal(s.connected,true);assert.equal(s.phase,'idle');assert.equal(s.authUrl,undefined);assert.equal(JSON.stringify(s).includes('synthetic-private'),false);assert.equal(f.manager.pending,false);}finally{await f.manager.close();}});
test('cancel fences late completion and a new attempt ignores previous login notification',async()=>{const f=fixture();try{await f.manager.start();assert.equal((await f.manager.cancel('synthetic-login-1')).phase,'cancelled');f.manager.completed({loginId:'synthetic-login-1',success:true});assert.equal((await f.manager.state()).phase,'cancelled');await f.manager.start();f.manager.completed({loginId:'synthetic-login-1',success:true});assert.equal((await f.manager.state()).phase,'waiting');await assert.rejects(f.manager.cancel('stale'),/native_account_login_conflict/);}finally{await f.manager.close();}});
test('failed native notification is sanitized and never a successful account',async()=>{const f=fixture();try{await f.manager.start();f.manager.completed({loginId:'synthetic-login-1',success:false,error:'SYNTHETIC_PRIVATE_SERVER_BODY'});const s=await f.manager.state();assert.equal(s.phase,'failed');assert.equal(s.connected,false);assert.equal(s.authUrl,undefined);assert.equal(JSON.stringify(s).includes('PRIVATE'),false);assert.equal(f.manager.pending,false);}finally{await f.manager.close();}});
test('native login times out, calls native cancel once and ignores late completion',async()=>{const f=fixture(20);try{await f.manager.start();await new Promise(r=>setTimeout(r,45));f.manager.completed({loginId:'synthetic-login-1',success:true});const s=await f.manager.state();assert.equal(s.phase,'timed_out');assert.equal(s.connected,false);assert.equal(f.manager.pending,false);assert.equal(f.calls.filter(c=>c.method==='account/login/cancel').length,1);}finally{await f.manager.close();}});
test('unconfirmed cancel retains the handoff fence and does not automatically retry',async()=>{const f=fixture();try{await f.manager.start();f.setCancelFailure(true);const s=await f.manager.cancel('synthetic-login-1');assert.equal(s.phase,'cancel_unconfirmed');assert.equal(s.authUrl,undefined);assert.equal(f.manager.pending,true);await f.manager.state();assert.equal(f.calls.filter(c=>c.method==='account/login/cancel').length,1);f.setCancelFailure(false);assert.equal((await f.manager.cancel('synthetic-login-1')).phase,'cancelled');}finally{await f.manager.close();}});
test('restart status and refresh reuse native account, logout requires native state verification',async()=>{const f=fixture();try{f.setAccount({type:'chatgpt'});assert.equal((await f.manager.state(true)).connected,true);assert.equal(f.calls[0].params.refreshToken,true);assert.equal((await f.manager.start()).connected,true);assert.equal(f.started,0);assert.equal((await f.manager.logout()).connected,false);assert.ok(f.calls.some(c=>c.method==='account/logout'));assert.ok(f.calls.every(c=>c.params?.type!=='chatgptAuthTokens'));}finally{await f.manager.close();}});
test('completion before start reply is matched and verified; unknown status or wrong auth type does not authorize',async()=>{let manager:NativeAccount;manager=new NativeAccount(async(method)=>{if(method==='account/read')return {account:null};if(method==='account/login/start'){manager.completed({loginId:'early',success:true});return {type:'chatgpt',loginId:'early',authUrl:'https://auth.openai.com/oauth/authorize?state=SYNTHETIC'};}return {status:'canceled'};});try{assert.equal((await manager.start()).phase,'unconfirmed');assert.equal((await manager.state()).connected,false);}finally{await manager.close();}const f=fixture();try{f.setAccount({type:'apiKey'});await assert.rejects(f.manager.start(),/native_account_other_auth_present/);assert.equal(f.started,0);}finally{await f.manager.close();}});
test('native draft identity is stable across metadata changes and specific to confirmed ChatGPT users',async()=>{
 let reply={account:{type:'chatgpt',planType:'free'},userId:'PRIVATE_ID_A'};
 const manager=new NativeAccount(async()=>reply);
 try{
  const first=await manager.state();assert.match(first.chatgptIdentity??'',/^[a-f0-9]{64}$/);
  assert.doesNotMatch(JSON.stringify(first),/PRIVATE_ID|planType/);
  reply.account.planType='plus';assert.equal((await manager.state()).chatgptIdentity,first.chatgptIdentity);
  reply.userId='PRIVATE_ID_B';assert.notEqual((await manager.state()).chatgptIdentity,first.chatgptIdentity);
  reply.account.type='apiKey';assert.equal((await manager.state()).chatgptIdentity,undefined);
 }finally{await manager.close();}
});
test('native read failure clears stale success and keeps raw errors private',async()=>{let fail=false;const m=new NativeAccount(async()=>{if(fail)throw Error('PRIVATE_TOKEN_SAMPLE');return {account:{type:'chatgpt',email:'PRIVATE_EMAIL'}};});try{assert.equal((await m.state()).connected,true);fail=true;const s=await m.state();assert.equal(s.connected,false);assert.equal(s.account,'unknown');assert.equal(JSON.stringify(s).includes('PRIVATE'),false);}finally{await m.close();}});

test('an unknown start outcome holds the handoff fence until the host stops the control process',async()=>{const m=new NativeAccount(async method=>{if(method==='account/read')return{account:null};throw Error('PRIVATE_START_FAILURE');});await assert.rejects(m.start(),/^Error: native_account_login_start_unconfirmed$/);assert.equal(m.pending,true);m.disconnected();assert.equal(m.pending,false);await m.close();});
test('invalid native browser URL is never exposed and cancels the known operation',async()=>{let cancelled=false;const m=new NativeAccount(async method=>method==='account/read'?{account:null}:method==='account/login/start'?{type:'chatgpt',loginId:'bad-url',authUrl:'javascript:PRIVATE_BAD_URL'}:(cancelled=true,{status:'canceled'}));try{await assert.rejects(m.start(),/native_account_login_start_unconfirmed/);assert.equal(cancelled,true);assert.equal(m.pending,false);assert.equal((await m.state()).authUrl,undefined);}finally{await m.close();}});
test('logout is not reported successful when native account/read remains connected',async()=>{const m=new NativeAccount(async()=>({account:{type:'chatgpt'}}));try{const state=await m.logout();assert.equal(state.connected,true);assert.equal(state.phase,'logout_unconfirmed');}finally{await m.close();}});

function speedFeatures(fast=true,ultra=true){
 return {data:[{name:'fast_mode',enabled:fast},{name:'ultrafast_mode',enabled:ultra}],nextCursor:null};
}

test('model settings reads all pages through the native connection and projects only allowed public metadata',async()=>{
 const calls:{method:string;params:any}[]=[];
 const model=(name:string,hidden=false)=>({model:name,id:'catalog-'+name,displayName:name,hidden,description:'PRIVATE_DESCRIPTION',defaultReasoningEffort:'medium',supportedReasoningEfforts:[{reasoningEffort:'medium',description:'native depth'}],serviceTiers:[{id:'priority',name:'Fast',description:'native'},{id:'ultrafast',name:'Ultrafast',description:'native'}],privateField:'PRIVATE_VALUE'});
 const manager=new NativeAccount(async(method,params)=>{
  calls.push({method,params});
  if(method==='account/read')return {account:{type:'chatgpt',planType:'promax',email:'PRIVATE_EMAIL'}};
  if(method==='experimentalFeature/list')return speedFeatures(false,true);
  if(method==='model/list')return params.cursor?{data:[model('second')],nextCursor:null}:{data:[model('first'),model('hidden',true)],nextCursor:'page-two'};
  throw Error('Unexpected RPC');
 });
 try{
  assert.equal(typeof manager.models,'function');const models=await manager.models();
  assert.deepEqual(models.map(m=>m.model),['first','second']);assert.deepEqual(models[0]!.serviceTiers,[{id:'ultrafast',name:'Ultrafast'}]);
  assert.equal(JSON.stringify(models).includes('PRIVATE'),false);
  assert.deepEqual(calls.filter(c=>c.method==='experimentalFeature/list').map(c=>c.params),[{}]);
  assert.deepEqual(calls.filter(c=>c.method==='model/list').map(c=>c.params),[{includeHidden:false},{includeHidden:false,cursor:'page-two'}]);
  assert.equal(calls.some(c=>c.method.startsWith('thread/')||c.method.startsWith('turn/')),false);
 }finally{await manager.close();}
});
test('speed candidates follow independent native flags and the refreshed model, regardless of plan',async()=>{
 const tiers=[{id:'priority',name:'Fast'},{id:'ultrafast',name:'Ultrafast'}];
 let planType='pro',features=speedFeatures(),serviceTiers=tiers;
 const manager=new NativeAccount(async method=>{
  if(method==='account/read')return {account:{type:'chatgpt',planType},userId:'u',workspaceRouting:{chatgptAccountId:'w'}};
  if(method==='experimentalFeature/list')return features;
  if(method==='model/list')return {data:[{model:'native-model',hidden:false,defaultReasoningEffort:'high',supportedReasoningEfforts:[],serviceTiers}]};
  throw Error('unexpected_rpc');
 });
 const speeds=async()=>(await manager.models())[0]!.serviceTiers.map(t=>t.id);
 try{
  assert.deepEqual(await speeds(),['priority','ultrafast']);
  const revision=manager.modelRevision;
  planType='unknown';
  assert.notEqual((await manager.state()).modelRevision,revision);
  assert.equal(manager.cachedModels,undefined);
  assert.deepEqual(await speeds(),['priority','ultrafast']);
  serviceTiers=tiers.slice(0,1);
  assert.deepEqual(await speeds(),['priority']);
  serviceTiers=tiers;
  assert.deepEqual(await speeds(),['priority','ultrafast']);
  features=speedFeatures(false,true);
  assert.deepEqual(await speeds(),['ultrafast']);
  features=speedFeatures(true,false);
  assert.deepEqual(await speeds(),['priority']);
  features=speedFeatures(false,false);
  assert.deepEqual(await speeds(),[]);
 }finally{await manager.close();}
});
test('unconfirmed native features cannot reuse a cached directory',async()=>{
 const {data}=speedFeatures();
 let features:unknown={data};
 const manager=new NativeAccount(async method=>{
  if(method==='account/read')return {account:{type:'chatgpt'},userId:'u',workspaceRouting:{chatgptAccountId:'w'}};
  if(method==='experimentalFeature/list')return features;
  return {data:[]};
 });
 try{
  for(const invalid of [null,{data,nextCursor:'partial'},{data:[data[0]]},{data:[...data,data[0]]},{data:[data[0],{name:'ultrafast_mode',enabled:'false'}]}]){
   features={data};await manager.models();
   features=invalid;
   await assert.rejects(manager.modelCatalog(true),/native_models_unconfirmed/);
   assert.equal(manager.cachedModels,undefined);
  }
 }finally{await manager.close();}
});
test('model discovery rejects repeated pagination and unknown account instead of returning a partial catalog',async()=>{
 let account:any={type:'chatgpt',planType:'promax'};
 const manager=new NativeAccount(async method=>method==='account/read'?{account}:method==='experimentalFeature/list'?speedFeatures():{data:[],nextCursor:'again'});
 try{assert.equal(typeof manager.models,'function');await assert.rejects(manager.models(),/native_models_unconfirmed/);account=null;await assert.rejects(manager.models(),/native_account_not_connected/);}finally{await manager.close();}
});

test('usage reads windows and credits from the same Codex bucket in one request',async()=>{
 const calls:string[]=[];
 const manager=new NativeAccount(async(method,params)=>{
  calls.push(method);
  if(method==='account/read')return {account:{type:'chatgpt'},workspaceRouting:{chatgptAccountId:'workspace-private'}};
  assert.deepEqual(params,{excludeResetCreditDetails:true});
  return {accountId:'workspace-private',rateLimitsByLimitId:{codex:{primary:null,secondary:{usedPercent:100,windowDurationMins:10080,resetsAt:1800000000},credits:{hasCredits:false,unlimited:false,balance:'-1.250',privateField:'private'}}},rateLimits:{primary:{usedPercent:25,windowDurationMins:300},credits:{hasCredits:true,unlimited:true,balance:'123'}},rateLimitResetCredits:{balance:'999'}};
 });
 try{
  assert.deepEqual(await Promise.all([manager.usage(),manager.usage()]),Array(2).fill({windows:[{remainingPercent:0,windowDurationMins:10080,resetsAt:1800000000}],credits:{hasCredits:false,unlimited:false,balance:'-1.250'}}));
  assert.deepEqual(calls,['account/read','account/rateLimits/read']);
 }finally{await manager.close();}
});

const usageAccount={account:{type:'chatgpt',planType:'plus'},userId:'A',workspaceRouting:{chatgptAccountId:'shared'}};
const usageResult={accountId:'shared',rateLimits:{primary:{usedPercent:28}}};

test('concurrent usage callers share one scoped refresh and one retry only',async()=>{
 for(const outcome of ['success','401 again','refresh failed','unknown','new user','new workspace','wrong response','network']){
  let refreshes=0,reads=0;
  const manager=new NativeAccount(async(method,params)=>{
   if(method==='account/read'){
    if(outcome==='unknown')return {...usageAccount,userId:null};
    if(!params.refreshToken)return usageAccount;
    refreshes++;
    if(outcome==='refresh failed')throw Error('PRIVATE');
    if(outcome==='new user')return {...usageAccount,userId:'B'};
    if(outcome==='new workspace')return {...usageAccount,workspaceRouting:{chatgptAccountId:'other'}};
    return usageAccount;
   }
   reads++;
   if(outcome==='network')throw Error('engine_rate_limited');
   if(reads===1||outcome==='401 again')throw Error('native_usage_unauthorized');
   return outcome==='wrong response'?{...usageResult,accountId:'other'}:usageResult;
  });
  const result=manager.usage();
  assert.equal(result,manager.usage());
  if(outcome==='success')assert.equal((await result).windows[0]?.remainingPercent,72);
  else await assert.rejects(result,/^Error: native_account_usage_unavailable$/,outcome);
  assert.equal(refreshes,['network','unknown'].includes(outcome)?0:1,outcome);
  assert.equal(reads,['success','401 again','wrong response'].includes(outcome)?2:1,outcome);
  await manager.close();
 }
});

test('state detecting another user in the same workspace invalidates pending usage before notifying',async()=>{
 let userId='A',release!:(value:unknown)=>void,next:ReturnType<NativeAccount['usage']>|undefined;
 const manager=new NativeAccount(async method=>{
  if(method==='account/read')return {...usageAccount,userId};
  if(userId==='A')return new Promise(resolve=>{release=resolve;});
  return {...usageResult,rateLimits:{primary:{usedPercent:90}}};
 },{onModelScopeChanged:()=>{next=manager.usage();}});
 await manager.state();
 const old=assert.rejects(manager.usage(),/native_account_usage_unavailable/);
 await new Promise(resolve=>setImmediate(resolve));
 userId='B';await manager.state();
 release(usageResult);await old;
 assert.equal((await next)?.windows[0]?.remainingPercent,10);
 await manager.close();
});

test('usage deadline covers startup, queued refresh and a late refresh response',{timeout:3000},async t=>{
 for(const stage of ['startup','queue','refresh']){
  const deadline=new AbortController();
  const timeout=t.mock.method(AbortSignal,'timeout',(ms:number)=>{assert.equal(ms,12000);return deadline.signal;});
  let release!:()=>void,refreshes=0,reads=0;
  const blocked=new Promise<void>(resolve=>{release=resolve;});
  const manager=new NativeAccount(async(method,params,signal)=>{
   if(method==='account/read'){
    if(params.refreshToken)refreshes++;
    if(stage==='startup'||stage==='queue'&&!signal||params.refreshToken)await blocked;
    return usageAccount;
   }
   if(++reads===1)throw Error('native_usage_unauthorized');
   return usageResult;
  });
  const queued=stage==='queue'?manager.state():undefined;
  const rejected=assert.rejects(manager.usage(),/native_account_usage_unavailable/);
  await new Promise(resolve=>setImmediate(resolve));
  deadline.abort();await rejected;
  timeout.mock.restore();
  release();await queued;await manager.close();
  assert.equal(refreshes,stage==='refresh'?1:0,stage);
  assert.equal(reads,stage==='startup'?0:1,stage);
 }
});

test('a pending login suppresses refresh and logout cancels a refresh already sent',async()=>{
 let account:any={account:null},refreshes=0,reads=0,release!:()=>void;
 const manager=new NativeAccount(async(method,params)=>{
  if(method==='account/login/start')return {type:'chatgpt',loginId:'test',authUrl:'https://example.invalid/login'};
  if(method==='account/login/cancel')return {status:'canceled'};
  if(method==='account/logout'){account={account:null};return {};}
  if(method==='account/read'){
   if(params.refreshToken){refreshes++;await new Promise<void>(resolve=>{release=resolve;});}
   return account;
  }
  reads++;throw Error('native_usage_unauthorized');
 });
 await manager.start();
 account=usageAccount;
 await assert.rejects(manager.usage(),/native_account_usage_unavailable/);
 assert.equal(refreshes,0);
 await manager.cancel('test');
 const rejected=assert.rejects(manager.usage(),/native_account_usage_unavailable/);
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(refreshes,1);
 const logout=manager.logout();
 release();await rejected;
 assert.equal((await logout).account,'none');
 assert.equal(reads,2);
 await manager.close();
});

test('usage discards an in-flight snapshot after the native account changes',async()=>{
 let respond!:(value:unknown)=>void,started!:()=>void;
 const requested=new Promise<void>(resolve=>{started=resolve;});
 const reply=new Promise(resolve=>{respond=resolve;});
 const manager=new NativeAccount(async method=>{
  if(method==='account/read')return {account:{type:'chatgpt',planType:'plus'}};
  started();return reply;
 });
 try{
  const pending=manager.usage();
  const rejected=assert.rejects(pending,/native_account_usage_unavailable/);
  await requested;
  manager.invalidateUsage();
  respond({rateLimits:{primary:{usedPercent:25},credits:{hasCredits:true,unlimited:false,balance:'25'}}});
  await rejected;
 }finally{await manager.close();}
});

test('usage separates a valid empty snapshot from API-key auth and a mismatched workspace',async()=>{
 let account={type:'chatgpt'},response:unknown={rateLimits:{primary:null,secondary:null}},reads=0;
 const manager=new NativeAccount(async method=>{
  if(method==='account/read')return {account,workspaceRouting:{chatgptAccountId:'expected'}};
  reads++;return response;
 });
 try{
  assert.deepEqual(await manager.usage(),{windows:[],credits:null});
  response={rateLimits:{limitId:'model-only',primary:{usedPercent:80},credits:{hasCredits:true,unlimited:false,balance:'42'}}};
  assert.deepEqual(await manager.usage(),{windows:[],credits:null});
  response={accountId:'different',rateLimits:{primary:{usedPercent:25}}};
  await assert.rejects(manager.usage(),/native_account_usage_unavailable/);
  account={type:'apiKey'};
  await assert.rejects(manager.usage(),/native_account_usage_unavailable/);
  assert.equal(reads,3);
 }finally{await manager.close();}
});

test('usage preserves legacy credit strings without windows and ignores invalid or foreign balances',async()=>{
 const credits={hasCredits:true,unlimited:false,balance:'0'};
 let response:unknown={rateLimits:{credits}};
 const manager=new NativeAccount(async method=>method==='account/read'?{account:{type:'chatgpt'}}:response);
 try{
  assert.deepEqual(await manager.usage(),{windows:[],credits});
  response={rateLimits:{credits},rateLimitsByLimitId:{codex:{},model:{credits}}};
  assert.deepEqual(await manager.usage(),{windows:[],credits:null});
  for(const balance of [undefined,null,0,'',' ',' 0 ','0\n','0x1','Infinity','1e3','<b>25</b>']){
   response={rateLimits:{limitId:'codex',credits:{...credits,balance}}};
   assert.deepEqual(await manager.usage(),{windows:[],credits:{...credits,balance:null}});
  }
 }finally{await manager.close();}
});

for(const scope of ['user','workspace'] as const)test('account state observes a silent '+scope+' switch and discards a late model directory',async()=>{
 let user='user-a',workspace='workspace-a',release!:()=>void,started!:()=>void;
 const ready=new Promise<void>(resolve=>{started=resolve;});
 let hold=false;
 const manager=new NativeAccount(async(method)=>{
  if(method==='account/read')return {account:{type:'chatgpt',planType:'free'},userId:user,workspaceRouting:{chatgptAccountId:workspace}};
  if(method==='experimentalFeature/list')return speedFeatures();
  const captured=scope==='user'?user:workspace;
  if(hold){hold=false;const wait=new Promise<void>(resolve=>{release=resolve;});started();await wait;}
  return {data:[{model:captured,hidden:false,isDefault:true,defaultReasoningEffort:'low',supportedReasoningEfforts:[]}]};
 });
 try{
  assert.equal((await manager.modelCatalog()).models?.[0]?.model,scope+'-a');
  hold=true;
  const first=manager.modelCatalog(true);await ready;
  if(scope==='user')user='user-b';
  else workspace='workspace-b';
  assert.equal((await manager.state()).connected,true);
  assert.equal(manager.cachedModels,undefined);
  const second=await manager.modelCatalog();
  release();
  await assert.rejects(first,/native_models_unconfirmed/);
  assert.equal(second.models?.[0]?.model,scope+'-b');
  assert.equal((await manager.modelCatalog()).models?.[0]?.model,scope+'-b');
 }finally{await manager.close();}
});

test('model revision is available only for an identified ChatGPT user and workspace',async()=>{
 const account={account:{type:'chatgpt'},userId:'user-a',workspaceRouting:{chatgptAccountId:''}};
 const manager=new NativeAccount(async()=>account);
 try{
  assert.equal((await manager.state()).modelRevision,undefined);
  account.workspaceRouting.chatgptAccountId='workspace-a';
  const first=await manager.state();assert.equal(first.modelRevision,manager.modelRevision);
  account.workspaceRouting.chatgptAccountId='workspace-b';
  assert.notEqual((await manager.state()).modelRevision,first.modelRevision);
  account.userId='';
  assert.equal((await manager.state()).modelRevision,undefined);
 }finally{await manager.close();}
});
test('model fallback requires the same account, workspace and speed permissions',async()=>{
 let account={userId:'fixture-user',workspace:'workspace-a'},fast=true,fail=false;
 const manager=new NativeAccount(async(method)=>{
  if(method==='account/read')return {account:{type:'chatgpt',planType:'free'},userId:account.userId,workspaceRouting:{chatgptAccountId:account.workspace}};
  if(method==='experimentalFeature/list')return speedFeatures(fast);
  if(fail)throw Error('synthetic unavailable');
  return {data:[{model:'fixture-model',hidden:false,isDefault:true,defaultReasoningEffort:'low',supportedReasoningEfforts:[],serviceTiers:[{id:'priority',name:'Fast'}]}]};
 });
 try{
  assert.equal((await manager.modelCatalog()).models?.[0]?.serviceTiers[0]?.id,'priority');
  fail=true;manager.disconnected();
  const fallback=await manager.modelCatalog();
  assert.equal(fallback.stale,true);
  assert.equal(fallback.models?.[0]?.model,'fixture-model');
  fast=false;
  assert.equal((await manager.modelCatalog(true)).models,undefined);
  fail=false;assert.deepEqual((await manager.modelCatalog(true)).models?.[0]?.serviceTiers,[]);
  fail=true;account={...account,workspace:'workspace-b'};
  assert.equal((await manager.modelCatalog(true)).models,undefined);
  fail=false;await manager.modelCatalog(true);
  fail=true;account={...account,userId:'other-user'};
  assert.equal((await manager.modelCatalog(true)).models,undefined);
 }finally{await manager.close();}
});
