import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {fork,spawnSync} from 'node:child_process';
import {createRequire} from 'node:module';
import {loadConfig,effectiveModelConfig,type Config} from '../src/config.js';
import {deepseekProfile} from '../src/deepseek-model.js';
import {CHATGPT_MODEL_DEFAULTS,chatgptModelApplication,resolveChatGPTModels} from '../src/model-config.js';
import {CodexEngine,type EngineOptions} from '../src/engine.js';
import {NativeThreadBindings} from '../src/native-thread-bindings.js';
import {Store} from '../src/store.js';

const scratch=resolve('.codex/scratch/homer-main-medium-20261027/model-config-tests');
test('daily desktop uses website roles only and has no model endpoint before login',()=>{
 const original={workspace:'/synthetic/work',runtime:'/synthetic/runtime',codexHome:'/synthetic/codex',codexBin:'/synthetic/codex-bin',model:'original-model',baseUrl:'https://old.invalid/v1',requiresOpenaiAuth:true,stopGraceMs:3000,desktopResources:{bundleRoot:'/synthetic/app',manifestSha256:'a'.repeat(64)},dailyDeepSeek:true,pauseOldDesktopWork:true} as Config;
 const inactive=effectiveModelConfig(original);
 assert.equal(inactive.baseUrl,undefined);
 assert.equal(inactive.keyEnv,'HOMER_DEEPSEEK_TOKEN');assert.equal(inactive.requiresOpenaiAuth,false);
 assert.equal(original.baseUrl,'https://old.invalid/v1');assert.equal(original.requiresOpenaiAuth,true);
 assert.throws(()=>effectiveModelConfig({...original,desktopResources:undefined}),/daily_deepseek_desktop_required/);
 const role={baseUrl:'https://models.super-tree.com/v1',model:'deepseek-flash',context:{contextWindow:512000,autoCompactTokenLimit:400000,autoCompactTokenLimitScope:'total'},effort:'max',fast:false} as const;
 const effective=effectiveModelConfig({...original,desktopConnection:{main:role,worker:role}});
 assert.equal(effective.workspace,original.workspace);assert.equal(effective.codexHome,original.codexHome);
 assert.equal(effective.model,'deepseek-flash');assert.equal(effective.effort,'max');assert.equal(effective.fast,false);
 assert.equal(effective.baseUrl,'https://models.super-tree.com/v1');
});
mkdirSync(scratch,{recursive:true});
function fixture(){
  const dir=mkdtempSync(join(scratch,'case-'));
  const raw={appData:join(dir,'data'),nativeCodexHome:join(dir,'home'),codexBin:process.execPath,workspace:join(dir,'workspace'),runtime:join(dir,'runtime'),codexHome:join(dir,'home')};
  for(const path of [raw.workspace,raw.runtime,raw.codexHome])mkdirSync(path);
  const path=join(dir,'config.json');
  return {dir,raw,read(extra:Record<string,unknown>={}){writeFileSync(path,JSON.stringify({...raw,...extra}));return loadConfig(path);},close(){rmSync(dir,{recursive:true,force:true});}};
}

// Exercise the user-facing startup projections with real Homer processes and
// the local protocol fixture, on both first start and same-thread restart.
const loader=createRequire(import.meta.url).resolve('tsx/esm');
const syntheticImports=['--import',new URL('./fixtures/core-system-proxy.mjs',import.meta.url).href,'--import',loader];
for(const effort of [undefined,'low'] as const)for(const entry of ['cli','dev-host'] as const){
  test(`${entry} announces effective main effort ${effort??'medium'} on new and restored startup`,async()=>{
    const f=fixture();
    const config:Config={...f.raw,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),model:'gpt-6.1-sol',requiresOpenaiAuth:false,stopGraceMs:100,...(effort?{effort}:{})};
    const env={PATH:process.env.PATH,HOME:join(f.dir,'host-home'),LANG:'en_US.UTF-8'};
    const path=join(f.dir,'startup.json');writeFileSync(path,JSON.stringify(config));
    try{
      for(const restoring of [false,true]){
        if(entry==='cli'){
          const run=spawnSync(process.execPath,[...syntheticImports,resolve('src/cli.ts'),'--config',path,'--json','--message','Synthetic startup check'],{env,encoding:'utf8',timeout:10000});
          assert.equal(run.status,0,run.stderr+run.stdout);
          const messages=run.stdout.trim().split('\n').map(line=>JSON.parse(line));
          assert.ok(messages.some(m=>m.type==='progress'&&m.text.includes(`gpt-6.1-sol，${effort??'medium'}，Fast 请求开启`)));
          assert.ok(messages.some(m=>m.type==='progress'&&m.text.includes(restoring?'已恢复原主对话':'已建立首次主对话')));
          const actual=JSON.parse(messages.find(m=>m.type==='reply').text);
          assert.equal(actual.effort,effort??'medium');assert.equal(actual.threadMethod,restoring?'thread/resume':'thread/start');
        }else{
          const child=fork(resolve('src/dev-host.ts'),[],{execArgv:syntheticImports,env,stdio:['ignore','ignore','pipe','ipc']});
          const exited=new Promise<number|null>(accept=>child.once('exit',accept));
          let timer:ReturnType<typeof setTimeout>|undefined;
          try{
            const ready=await new Promise<any>((accept,reject)=>{
              timer=setTimeout(()=>reject(Error('synthetic_host_start_timeout')),10000);
              child.on('error',reject);
              child.on('exit',code=>reject(Error('synthetic_host_exit:'+code)));
              child.on('message',(m:any)=>{
                if(m.kind==='output')child.send({kind:'written',id:m.id});
                if(m.kind==='fatal')reject(Error(m.code));
                if(m.kind==='ready')accept(m);
              });
              child.send({kind:'init',config});
            });
            assert.equal(ready.effort,effort??'medium');assert.equal(ready.restoring,restoring);assert.equal(ready.model,config.model);
          }finally{
            if(timer)clearTimeout(timer);
            if(child.connected)child.send({kind:'stop'});
            const stopTimer=setTimeout(()=>child.kill('SIGKILL'),5000);
            try{assert.equal(await exited,0);}finally{clearTimeout(stopTimer);}
          }
        }
      }
    }finally{f.close();}
  });
}
const envKeys=['HOMER_MODEL','HOMER_EFFORT','HOMER_FAST','HOMER_CODEX_BASE_URL','HOMER_CODEX_KEY_ENV','HOMER_CODEX_BIN','HOMER_CODEX_HOME','HOMER_DATA_HOME','HOMER_NATIVE_CODEX_HOME'];
test('DeepSeek startup rejects missing catalog metadata and closes its child before returning',async()=>{
 const f=fixture();
 const engine=new CodexEngine({...f.raw,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),model:'deepseek-flash',baseUrl:'http://127.0.0.1:9999/v1',requiresOpenaiAuth:false,stopGraceMs:100},{cwd:f.raw.workspace,readRoots:[],instructions:'Synthetic metadata check',tools:[]},async()=>({}));
 const request=engine['request'].bind(engine);
 engine['request']=async(method:string,params:any)=>method==='model/list'?{data:[]}:request(method,params);
 try{await assert.rejects(()=>engine.start(),/engine_deepseek_catalog_mismatch/);assert.equal(engine['exited'],true);}
 finally{await engine.close();f.close();}
});
function cleanEnvironment(work:()=>void){
  const saved=envKeys.map(key=>[key,process.env[key]] as const);
  try{for(const key of envKeys)delete process.env[key];work();}
  finally{for(const [key,value]of saved)if(value===undefined)delete process.env[key];else process.env[key]=value;}
}

test('product defaults leave effort unset for GPT 6.1 role defaults and native authentication without an API key',()=>cleanEnvironment(()=>{
  const f=fixture();try{
    const config=f.read();
    assert.equal(config.model,'gpt-6.1-sol');assert.equal(config.effort,undefined);
    assert.equal(config.fast,undefined); // Main/Worker defaults resolve at execution, after explicit overrides.
    assert.equal(config.baseUrl,undefined);assert.equal(config.keyEnv,undefined);assert.equal(config.requiresOpenaiAuth,true);
  }finally{f.close();}
}));

test('DeepSeek loaded configuration enforces the scope-specific compaction contract',()=>cleanEnvironment(()=>{
 const f=fixture();try{
  const connection={model:'deepseek-flash',baseUrl:'http://127.0.0.1:9999/v1'};
  assert.equal(deepseekProfile(f.read(connection))?.autoCompactTokenLimit,244800);
  assert.equal(deepseekProfile(f.read({...connection,deepseek:{contextWindow:100000}}))?.autoCompactTokenLimit,90000);
  assert.equal(deepseekProfile(f.read({...connection,deepseek:{autoCompactTokenLimit:244800}}))?.autoCompactTokenLimit,244800);
  assert.throws(()=>f.read({...connection,deepseek:{autoCompactTokenLimit:244801}}),/invalid_model_auto_compact_token_limit/);
  assert.equal(deepseekProfile(f.read({...connection,deepseek:{autoCompactTokenLimitScope:'body_after_prefix',autoCompactTokenLimit:250000}}))?.autoCompactTokenLimit,250000);
 }finally{f.close();}
}));

test('Fast accepts explicit booleans and environment wins over local configuration',()=>cleanEnvironment(()=>{
  const f=fixture();try{
    for(const fast of [true,false])assert.equal(f.read({fast}).fast,fast);
    process.env.HOMER_FAST='false';assert.equal(f.read({fast:true}).fast,false);
    process.env.HOMER_FAST='true';assert.equal(f.read({fast:false}).fast,true);
    for(const invalid of ['false',0,null])assert.throws(()=>f.read({fast:invalid}),/invalid_fast/);
    for(const invalid of ['','0','1','TRUE','yes']){
      process.env.HOMER_FAST=invalid;assert.throws(()=>f.read(),/invalid_fast/);
    }
  }finally{f.close();}
}));

for(const role of [undefined,'main','worker'] as const)for(const resume of [false,true])for(const fast of [undefined,true,false]){
  test(`${role} ${resume?'resume':'new'} requests Fast ${fast??'by default'} on every turn`,async()=>{
    const f=fixture();
    const config:Config={...f.raw,nativeCodexHome:f.raw.codexHome,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),model:'gpt-6.1-sol',...(fast===undefined?{}:{fast}),requiresOpenaiAuth:false,stopGraceMs:100};
    const engine=new CodexEngine(config,{role,cwd:f.raw.workspace,readRoots:[],instructions:'Synthetic protocol fixture',tools:[],nativeTools:role,...(resume?{threadId:'synthetic-model-thread'}:{})},async()=>({}));
    try{
      await engine.start();
      for(let turn=0;turn<2;turn++){
        const result=JSON.parse((await engine.turn('Synthetic protocol check')).text);
        assert.equal(result.threadMethod,resume?'thread/resume':'thread/start');
        assert.equal(result.threadServiceTier,(fast??true)?'priority':null);
        assert.equal(result.turnServiceTier,(fast??true)?'priority':null);
        assert.equal(result.model,'gpt-6.1-sol');assert.equal(result.effort,role==='worker'?'high':'medium');
      }
    }finally{await engine.close();f.close();}
  });
}

test('a model whose native catalog explicitly excludes Fast fails before a turn',async()=>{
  const f=fixture();
  const engine=new CodexEngine({...f.raw,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),model:'synthetic-standard-only',requiresOpenaiAuth:false,stopGraceMs:100},{cwd:f.raw.workspace,readRoots:[],instructions:'Synthetic protocol fixture',tools:[]},async()=>({}));
  try{await assert.rejects(()=>engine.start(),/engine_fast_unavailable/);}finally{await engine.close();f.close();}
});

test('explicitly disabling Fast allows a standard-only model without changing its selection',async()=>{
  const f=fixture();
  const engine=new CodexEngine({...f.raw,fast:false,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),model:'synthetic-standard-only',requiresOpenaiAuth:false,stopGraceMs:100},{cwd:f.raw.workspace,readRoots:[],instructions:'Synthetic protocol fixture',tools:[]},async()=>({}));
  try{
    await engine.start();const result=JSON.parse((await engine.turn('Synthetic protocol check')).text);
    assert.equal(result.model,'synthetic-standard-only');assert.equal(result.turnServiceTier,null);
  }finally{await engine.close();f.close();}
});

test('explicit local connection and reasoning settings override product defaults',()=>cleanEnvironment(()=>{
  const f=fixture();try{
    const config=f.read({model:'explicit-model',effort:'low',baseUrl:'https://provider.example/v1',keyEnv:'SYNTHETIC_MODEL_KEY',requiresOpenaiAuth:false});
    assert.equal(config.model,'explicit-model');assert.equal(config.effort,'low');
    assert.equal(config.baseUrl,'https://provider.example/v1');assert.equal(config.keyEnv,'SYNTHETIC_MODEL_KEY');assert.equal(config.requiresOpenaiAuth,false);
    assert.equal(Object.hasOwn(config,'key'),false);
  }finally{f.close();}
}));

test('explicit environment overrides local values without changing the local authentication choice',()=>cleanEnvironment(()=>{
  const f=fixture();try{
    process.env.HOMER_MODEL='environment-model';process.env.HOMER_EFFORT='high';
    process.env.HOMER_CODEX_BASE_URL='https://environment.example/v1';process.env.HOMER_CODEX_KEY_ENV='SYNTHETIC_ENV_KEY';
    const config=f.read({model:'local-model',effort:'low',baseUrl:'https://local.example/v1',keyEnv:'SYNTHETIC_LOCAL_KEY',requiresOpenaiAuth:false});
    assert.equal(config.model,'environment-model');assert.equal(config.effort,'high');
    assert.equal(config.baseUrl,'https://environment.example/v1');assert.equal(config.keyEnv,'SYNTHETIC_ENV_KEY');assert.equal(config.requiresOpenaiAuth,false);
  }finally{f.close();}
}));

test('invalid effort, credential-bearing URLs and invalid key references retain existing validation',()=>cleanEnvironment(()=>{
  const f=fixture();try{
    for(const effort of ['unsupported','',false,0])assert.throws(()=>f.read({effort}),/invalid_effort/);
    process.env.HOMER_EFFORT='unsupported';assert.throws(()=>f.read({effort:'medium'}),/invalid_effort/);delete process.env.HOMER_EFFORT;
    assert.throws(()=>f.read({baseUrl:'https://user:password@provider.example/v1'}),/invalid_provider_url/);
    assert.throws(()=>f.read({keyEnv:'not a variable name'}),/invalid_key_env/);
  }finally{f.close();}
}));

for(const role of [undefined,'main','worker'] as const)for(const resume of [false,true])for(const effort of [undefined,'low','medium','high','xhigh','max','ultra'] as const){
  test(role+' engine '+(resume?'resume':'new')+' transmits '+(effort??'role default')+' on every turn',async()=>{
    const f=fixture();
    const config:Config={...f.raw,codexBin:resolve('tests/fixtures/mock-app-server.mjs'),model:'effort-check',...(effort?{effort}:{}),requiresOpenaiAuth:false,stopGraceMs:100};
    const options:EngineOptions={role,cwd:f.raw.workspace,readRoots:[],instructions:'Synthetic model configuration check',tools:[],...(resume?{threadId:'mock-thread'}:{})};
    const engine=new CodexEngine(config,options,async()=>({}));
    try{
      assert.equal(await engine.start(),'mock-thread');
      assert.equal((await engine.turn('first')).text,effort??(role==='worker'?'high':'medium'));
      assert.equal((await engine.turn('second')).text,effort??(role==='worker'?'high':'medium'));
    }finally{await engine.close();f.close();}
  });
}
test('website connection resolves each role without changing data and native-account binding',()=>{
 const original={workspace:'/synthetic/work',runtime:'/synthetic/runtime',codexHome:'/synthetic/codex',codexBin:'/synthetic/codex-bin',model:'original-model',requiresOpenaiAuth:true,stopGraceMs:3000,desktopResources:{bundleRoot:'/synthetic/app',manifestSha256:'a'.repeat(64)},dailyDeepSeek:true,pauseOldDesktopWork:true,desktopConnection:{main:{baseUrl:'https://gateway.example.invalid/v1',model:'deepseek-flash',context:{contextWindow:512000,autoCompactTokenLimit:400000,autoCompactTokenLimitScope:'total'},effort:'max',fast:false},worker:{baseUrl:'https://gateway.example.invalid/v1',model:'deepseek-flash',context:{contextWindow:512000,autoCompactTokenLimit:400000,autoCompactTokenLimitScope:'total'},effort:'max',fast:false}}} as Config;
 const before=JSON.stringify(original);
 for(const role of ['main','worker'] as const){
  const effective=effectiveModelConfig(original,role);
  assert.equal(effective.model,'deepseek-flash');assert.equal(effective.baseUrl,original.desktopConnection![role].baseUrl);
  assert.equal(effective.effort,'max');assert.equal(effective.fast,false);assert.equal(effective.requiresOpenaiAuth,false);
 }
 assert.equal(JSON.stringify(original),before);
});

test('membership projections use independently delivered context settings over local tuning',()=>{
 const base={workspace:'/synthetic/work',runtime:'/synthetic/runtime',codexHome:'/synthetic/home',codexBin:'/synthetic/bin',model:'original',requiresOpenaiAuth:true,stopGraceMs:3000,desktopResources:{bundleRoot:'/synthetic/app',manifestSha256:'a'.repeat(64)},pauseOldDesktopWork:true,dailyDeepSeek:true,deepseek:{contextWindow:272000,autoCompactTokenLimit:244800}} as Config;
 const role={baseUrl:'https://gateway.example.invalid/v1',model:'deepseek-flash',context:{contextWindow:512000,autoCompactTokenLimit:400000,autoCompactTokenLimitScope:'total'},effort:'max',fast:false} as const;
 const main={...role,context:{contextWindow:512000,autoCompactTokenLimit:400000,autoCompactTokenLimitScope:'total' as const}};
 const worker={...role,context:{contextWindow:600000,autoCompactTokenLimit:450000,autoCompactTokenLimitScope:'total' as const}};
 const config={...base,desktopConnection:{main,worker}};
 for(const name of ['main','worker'] as const){
  const effective=effectiveModelConfig(config,name);
  assert.deepEqual(effective.context,config.desktopConnection[name].context);
  assert.equal(deepseekProfile(effective),undefined);
 }
 const native=effectiveModelConfig({...config,desktopModelSource:'codex'});
 assert.equal(native.model,'gpt-6.1-terra');assert.equal(native.effort,'medium');assert.equal(native.fast,false);
});

test('ChatGPT role overrides reach execution while the other role keeps its desktop defaults',()=>{
 const base={workspace:'/synthetic/work',runtime:'/synthetic/runtime',codexHome:'/synthetic/home',codexBin:'/synthetic/bin',model:'original',requiresOpenaiAuth:true,stopGraceMs:100,desktopModelSource:'codex',desktopResources:{bundleRoot:'synthetic',manifestSha256:'a'.repeat(64)},pauseOldDesktopWork:true} as Config;
 const config={...base,chatgpt:{main:{model:'custom-model',effort:'medium',serviceTier:'ultrafast'}}};
 const main=effectiveModelConfig(config),worker=effectiveModelConfig(config,'worker');
 assert.deepEqual([main.model,main.effort,main.serviceTier],['custom-model','medium','ultrafast']);
 assert.deepEqual([worker.model,worker.effort,worker.serviceTier],['gpt-6.1-sol','high',null]);
 const standard=effectiveModelConfig({...base,chatgpt:{main:{model:'custom-model',effort:'low',serviceTier:null}}});
 assert.equal(standard.serviceTier,null);assert.equal(standard.fast,false);
 assert.deepEqual([effectiveModelConfig(base).model,effectiveModelConfig(base).effort,effectiveModelConfig(base).serviceTier],['gpt-6.1-terra','medium',null]);
 const saved={main:{model:'gpt-6.1-terra',effort:'high',serviceTier:'priority'},worker:{model:'gpt-6.1-terra',effort:'xhigh',serviceTier:null}};
 for(const role of ['main','worker'] as const){const actual=effectiveModelConfig({...base,chatgpt:saved},role);assert.deepEqual({model:actual.model,effort:actual.effort,serviceTier:actual.serviceTier},saved[role]);}
});
test('ChatGPT overrides reject malformed roles and fields instead of silently using defaults',()=>{
 const base={workspace:'/synthetic/work',runtime:'/synthetic/runtime',codexHome:'/synthetic/home',codexBin:'/synthetic/bin',model:'original',requiresOpenaiAuth:true,stopGraceMs:100,desktopModelSource:'codex',desktopResources:{bundleRoot:'synthetic',manifestSha256:'a'.repeat(64)},pauseOldDesktopWork:true} as Config;
 for(const chatgpt of [{other:{}},{main:{model:'m',effort:'high'}},{main:{model:'m',effort:'high',serviceTier:null,extra:true}},{main:{model:'m',effort:'high',serviceTier:false}}])assert.throws(()=>effectiveModelConfig({...base,chatgpt} as Config),/chatgpt_model_config_invalid/);
 const original={...base,desktopModelSource:undefined,chatgpt:{main:{model:'custom',effort:'low',serviceTier:'ultrafast'}}} as Config;
 assert.equal(effectiveModelConfig(original).model,'original');
});

test('ChatGPT application requires an account revision and accepts only explicit row changes',()=>{
 const changes={worker:CHATGPT_MODEL_DEFAULTS.worker};
 assert.equal(chatgptModelApplication(changes),undefined);
 assert.deepEqual(chatgptModelApplication({revision:2,changes}),{revision:2,changes});
 assert.deepEqual(chatgptModelApplication({revision:2,changes:{main:null}}),{revision:2,changes:{main:null}});
 for(const input of [{revision:-1,changes},{revision:2,changes:{main:undefined}},{revision:2,changes:{extra:null}}])
  assert.throws(()=>chatgptModelApplication(input),/chatgpt_model_config_invalid/);
});

test('ChatGPT defaults apply only supported reasoning efforts and preserve role independence',()=>{
 const model=(model:string,isDefault=false)=>({model,isDefault,displayName:model,defaultReasoningEffort:'low',supportedReasoningEfforts:[{reasoningEffort:'low'}],serviceTiers:[]});
 const terra=model('gpt-6.1-terra'),recommendation=model('gpt-6-luna',true),other=model('alternate');
 const {defaults,current}=resolveChatGPTModels(undefined,[other,recommendation,terra]);
 assert.deepEqual(current,defaults);
 assert.deepEqual(defaults,{
  main:{model:terra.model,effort:'low',serviceTier:null},
  worker:{model:recommendation.model,effort:'low',serviceTier:null},
 });
 assert.equal(resolveChatGPTModels(undefined,[other]).current.worker?.model,other.model);
 assert.deepEqual(resolveChatGPTModels(undefined,[{...other,defaultReasoningEffort:'high'}]).unavailable,['main','worker']);
});

for(const role of ['main','worker'] as const)for(const resume of [false,true])for(const serviceTier of [null,'priority','ultrafast'])test(`ChatGPT ${role}/${resume?'resume':'new'}/${serviceTier??'standard'} replaces inherited thread settings`,async()=>{
 const f=fixture();
 const engine=new CodexEngine({...f.raw,nativeCodexHome:f.raw.codexHome,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),model:'original',requiresOpenaiAuth:true,stopGraceMs:100,desktopModelSource:'codex',pauseOldDesktopWork:true,desktopResources:{bundleRoot:'synthetic',manifestSha256:'a'.repeat(64)},chatgpt:{[role]:{model:'synthetic-ultrafast',effort:'low',serviceTier}}},{role,cwd:f.raw.workspace,readRoots:[],instructions:'Synthetic protocol only',tools:[],...(resume?{threadId:'synthetic-model-thread'}:{})},async()=>({}));
 try{
  assert.equal(await engine.start(),'synthetic-model-thread');
  const result=JSON.parse((await engine.turn('Synthetic turn')).text);
  assert.deepEqual(result.threadSettings,{threadId:'synthetic-model-thread',model:'synthetic-ultrafast',effort:'low',serviceTier});
  assert.equal(result.threadServiceTier,serviceTier);assert.equal(result.turnServiceTier,serviceTier);assert.equal(result.effort,'low');
 }finally{await engine.close();f.close();}
});

test('ChatGPT refuses Ultrafast before creating a thread when the native catalog excludes the tier',async()=>{
 const f=fixture();const engine=new CodexEngine({...f.raw,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),model:'original',requiresOpenaiAuth:true,stopGraceMs:100,desktopModelSource:'codex',pauseOldDesktopWork:true,desktopResources:{bundleRoot:'synthetic',manifestSha256:'a'.repeat(64)},chatgpt:{main:{model:'synthetic-no-ultra',effort:'high',serviceTier:'ultrafast'}}},{cwd:f.raw.workspace,readRoots:[],instructions:'Synthetic tier denial',tools:[]},async()=>({}));
 try{await assert.rejects(engine.start(),/engine_fast_unavailable/);assert.equal(engine.threadId,undefined);}finally{await engine.close();f.close();}
});

test('ChatGPT threads default async compaction only for a host Main without a native preference',async()=>{
 const f=fixture();
 const config:Config={...f.raw,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),model:'synthetic-hot-text',requiresOpenaiAuth:true,stopGraceMs:100,desktopModelSource:'codex',pauseOldDesktopWork:true,desktopResources:{bundleRoot:'synthetic',manifestSha256:'a'.repeat(64)}};
 const nativeOptions={cwd:f.raw.workspace,readRoots:[],instructions:'Synthetic compaction configuration',tools:[]};
 const customConfig={...config,desktopModelSource:undefined,baseUrl:'http://127.0.0.1:1/v1'};
 const store=new Store(join(f.dir,'bindings.sqlite')),nativeThreads=new NativeThreadBindings(store);
 const cases:{threadId?:string;fork?:boolean;worker?:boolean;custom?:boolean;controlOnly?:boolean;features?:Record<string,unknown>;policy?:Record<string,boolean>;policyUnavailable?:boolean;expected:unknown[]}[]=[
  {expected:[{enabled:true},true]},
  {threadId:'synthetic-model-thread',expected:[{enabled:true},true]},
  {fork:true,expected:[{enabled:true},true]},
  {worker:true,expected:[undefined,undefined]},
  {custom:true,expected:[undefined,undefined]},
  {controlOnly:true,expected:[undefined,undefined]},
  ...[false,true,{enabled:false},{model_async_compact_threshold_percent:42}].map(async_compaction=>({features:{async_compaction},expected:[undefined,undefined]})),
  {features:{async_compaction_root_only:false},expected:[undefined,undefined]},
  {features:{async_compaction_root_only:true},expected:[{enabled:true},undefined]},
  {policy:{async_compaction:false},expected:[undefined,undefined]},
  {policy:{async_compaction:true},expected:[undefined,undefined]},
  {policy:{async_compaction_root_only:false},expected:[undefined,undefined]},
  {policy:{async_compaction_root_only:true},expected:[{enabled:true},undefined]},
  {policyUnavailable:true,expected:[undefined,undefined]},
 ];
 try{
  for(const scenario of cases){
   const role=scenario.worker?'worker':'main';
   let threadId=scenario.threadId;
   if(scenario.fork){
    const seed=new CodexEngine(customConfig,nativeOptions,async()=>({}));
    try{threadId=await seed.start();}finally{await seed.close();}
   }
   const engine=new CodexEngine(scenario.custom?customConfig:config,{...nativeOptions,nativeTools:role,role,controlOnly:scenario.controlOnly,threadId,nativeThreads},async()=>({}));
   const request=engine.request.bind(engine);
   engine.request=async(method,params)=>{
    if(method==='configRequirements/read'){
     if(scenario.policyUnavailable)throw Error('synthetic_requirements_unavailable');
     return {requirements:scenario.policy?{featureRequirements:scenario.policy}:null};
    }
    if(method==='config/read'){
     const result=await request(method,params);
     if(scenario.features)Object.assign(result.config.features,scenario.features);
     if(scenario.policyUnavailable){
      result.config.approvals_reviewer='user';
      result.layers[0].config.approvals_reviewer='user';
     }
     return result;
    }
    return request(method,params);
   };
   try{
    await engine.start();
    const {threadConfig,threadMethod}=await request('fixture/inspect',{});
    assert.equal(threadMethod,scenario.controlOnly?undefined:scenario.fork?'thread/fork':threadId?'thread/resume':'thread/start');
    assert.deepEqual([threadConfig?.['features.async_compaction'],threadConfig?.['features.async_compaction_root_only']],scenario.expected,JSON.stringify(scenario));
   }finally{await engine.close();}
  }
 }finally{store.close();f.close();}
});

for(const model of ['synthetic-page-two','synthetic-page-standard'])test(`paginated native metadata preserves image capability and tier validation: ${model}`,async()=>{
 const f=fixture();const engine=new CodexEngine({...f.raw,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),model,requiresOpenaiAuth:false,stopGraceMs:100},{cwd:f.raw.workspace,readRoots:[],instructions:'Synthetic paginated catalog',tools:[]},async()=>({}));
 try{if(model==='synthetic-page-standard')await assert.rejects(engine.start(),/engine_fast_unavailable/);else{await engine.start();assert.equal(await engine.imageCapability(),true);}}finally{await engine.close();f.close();}
});

for(const role of ['main','worker'] as const)test(`live ${role} model settings keep the active turn and take effect on the next turn in the same thread`,async()=>{
 const f=fixture(),config:Config={...f.raw,model:'synthetic-hot-text',codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),requiresOpenaiAuth:true,stopGraceMs:100,desktopModelSource:'codex',desktopResources:{bundleRoot:'synthetic',manifestSha256:'a'.repeat(64)},pauseOldDesktopWork:true,chatgpt:{main:{model:'synthetic-hot-text',effort:'high',serviceTier:'priority'},worker:{model:'synthetic-hot-text',effort:'xhigh',serviceTier:null}}};
 const engine=new CodexEngine(config,{role,cwd:f.raw.workspace,readRoots:[],instructions:'Synthetic live settings',tools:[]},async()=>({}));
 try{
  const thread=await engine.start(),pid=engine.pid;assert.equal(await engine.imageCapability(),false);
  const first=JSON.parse((await engine.turn('Synthetic first turn',{onStarted:()=>{config.chatgpt={...config.chatgpt,[role]:{model:'synthetic-hot-image',effort:'low',serviceTier:'ultrafast'}};assert.equal(engine.config.model,'synthetic-hot-text');}})).text);
  assert.equal(first.model,'synthetic-hot-text');assert.equal(first.effort,role==='main'?'high':'xhigh');assert.equal(first.turnServiceTier,role==='main'?'priority':null);
  assert.equal(await engine.imageCapability(),true);
  const next=JSON.parse((await engine.turn('Synthetic next turn')).text);
  assert.equal(next.model,'synthetic-hot-image');assert.equal(next.effort,'low');assert.equal(next.turnServiceTier,'ultrafast');assert.equal(next.threadSettings.model,'synthetic-hot-image');
  assert.equal(next.threadStarts,1);assert.equal(next.settingsUpdates,2);assert.equal(engine.threadId,thread);assert.equal(engine.pid,pid);
  config.chatgpt={...config.chatgpt,[role]:{model:'synthetic-hot-image',effort:'medium',serviceTier:null}};
  const standard=JSON.parse((await engine.turn('Synthetic standard turn')).text);assert.equal(standard.turnServiceTier,null);assert.equal(standard.threadSettings.serviceTier,null);assert.equal(standard.effort,'medium');
 }finally{await engine.close();f.close();}
});

test('failed native settings update keeps the previous snapshot and retries before the next turn',async()=>{
 const f=fixture(),config:Config={...f.raw,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),model:'synthetic-hot-text',requiresOpenaiAuth:true,stopGraceMs:100,desktopModelSource:'codex',desktopResources:{bundleRoot:'synthetic',manifestSha256:'a'.repeat(64)},pauseOldDesktopWork:true,chatgpt:{main:{model:'synthetic-hot-text',effort:'high',serviceTier:'priority'}}};
 const engine=new CodexEngine(config,{cwd:f.raw.workspace,readRoots:[],instructions:'Synthetic settings retry',tools:[]},async()=>({}));
 try{
  const thread=await engine.start(),pid=engine.pid,previous=engine.config.model,request=engine.request.bind(engine);let failed=false;
  config.chatgpt={main:{model:'synthetic-hot-image',effort:'low',serviceTier:null}};
  engine.request=async(method,params)=>{if(method==='thread/settings/update'&&!failed){failed=true;throw Error('synthetic_settings_failure');}return request(method,params);};
  await assert.rejects(engine.turn('Synthetic rejected turn'),/synthetic_settings_failure/);assert.equal(engine.config.model,previous);
  const next=JSON.parse((await engine.turn('Synthetic retried turn')).text);assert.equal(next.model,'synthetic-hot-image');assert.equal(next.effort,'low');assert.equal(next.turnServiceTier,null);assert.equal(next.settingsUpdates,2);assert.equal(engine.threadId,thread);assert.equal(engine.pid,pid);
 }finally{await engine.close();f.close();}
});


test('membership WS follows independent role snapshots and cannot leak into ChatGPT',()=>{
 const selected={baseUrl:'https://gateway.example.invalid/v1',model:'synthetic',effort:'high',fast:false,context:{contextWindow:128000,autoCompactTokenLimit:100000,autoCompactTokenLimitScope:'total'}};
 const base={workspace:'/synthetic/work',runtime:'/synthetic/runtime',codexHome:'/synthetic/codex',codexBin:'/synthetic/bin',model:'old',requiresOpenaiAuth:false,stopGraceMs:3000,desktopResources:{bundleRoot:'/synthetic/app',manifestSha256:'0'.repeat(64)},pauseOldDesktopWork:true,dailyDeepSeek:true,desktopModelSource:'website',supportsWebSocket:true,desktopConnection:{main:{...selected,supportsWebSocket:true},worker:{...selected,supportsWebSocket:false}}} as Config;
 assert.equal(effectiveModelConfig(base,'main').supportsWebSocket,true);assert.equal(effectiveModelConfig(base,'worker').supportsWebSocket,false);
 assert.equal(effectiveModelConfig({...base,desktopConnection:undefined},'main').supportsWebSocket,false);
 assert.equal(effectiveModelConfig({...base,desktopModelSource:'codex'},'main').supportsWebSocket,undefined);
});

test('member role overrides preserve connection flags and leave the other role untouched',()=>{
 const context={contextWindow:272000,autoCompactTokenLimit:244800,autoCompactTokenLimitScope:'total' as const};
 const main={model:'gpt-6.1-terra',effort:'medium',fast:false as const,baseUrl:'https://fixture.invalid/v1',webSearch:true,supportsWebSocket:true,context};
 const config:Config={
  workspace:'/fixture/workspace',runtime:'/fixture/runtime',codexHome:'/fixture/codex',codexBin:'/fixture/bin/codex',
  model:main.model,requiresOpenaiAuth:false,stopGraceMs:100,
  desktopModelSource:'website',desktopResources:{bundleRoot:'fixture',manifestSha256:'a'.repeat(64)},dailyDeepSeek:true,pauseOldDesktopWork:true,
  desktopConnection:{main,worker:{...main,effort:'high',webSearch:false,supportsWebSocket:false}},
  member:{subject:'fixture',overrides:{main:{model:'deepseek-flash',effort:'none'}}},
 };
 const selected=effectiveModelConfig(config,'main'),worker=effectiveModelConfig(config,'worker');
 assert.deepEqual([selected.model,selected.effort,selected.fast,selected.webSearch,selected.supportsWebSocket,selected.baseUrl],['deepseek-flash','none',false,true,true,main.baseUrl]);
 assert.deepEqual([worker.model,worker.effort,worker.webSearch,worker.supportsWebSocket],['gpt-6.1-terra','high',false,false]);
});

for(const role of ['main','worker'] as const)test(`desktop ${role} switches native execution without overwriting explicit Codex settings`,async()=>{
 const f=fixture();
 const base:Config={...f.raw,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),model:'synthetic-permissions',requiresOpenaiAuth:false,stopGraceMs:100};
 const options={role,cwd:f.raw.workspace,readRoots:[],instructions:'Synthetic permissions',tools:[]};
 try{
  for(const [operationMode,resume,mismatch] of [
   ['full-access',false,false],['full-access',true,false],['approve-for-me',true,false],['full-access',true,true],
  ] as const){
   const engine=new CodexEngine({...base,operationMode},{...options,...(resume?{threadId:'synthetic-model-thread'}:{})},async()=>({}));
   const request=engine['nativeRequest'].bind(engine);
   engine['nativeRequest']=async(method,input,signal)=>{
    const result=await request(method,input,signal);
    const params=input as Record<string,unknown>;
    if(method==='config/read'){
     const permissions={default_permissions:':read-only',approval_policy:'on-request',approvals_reviewer:'user'};
     Object.assign(result.config,permissions);
     Object.assign(result.layers[0].config,permissions);
    }
    if(method==='thread/start'||method==='thread/resume'){
     if(params.permissions===':read-only')result.activePermissionProfile={id:':read-only'};
     assert.equal(params.sandbox,operationMode==='full-access'?'danger-full-access':undefined);
     assert.equal(params.permissions,operationMode==='approve-for-me'?':read-only':undefined);
     assert.equal(params.approvalPolicy,operationMode==='full-access'?'never':'on-request');
     if(operationMode==='full-access')result.sandbox={type:mismatch?'readOnly':'dangerFullAccess'};
    }
    return result;
   };
   try{
    if(mismatch)await assert.rejects(engine.start(),/engine_operation_mode_mismatch/);
    else assert.equal(await engine.start(),'synthetic-model-thread');
   }finally{await engine.close();}
  }
 }finally{f.close();}
});

for(const scenario of [
 {name:'cold resume',fork:false,sandbox:'read-only',type:'readOnly'},
 {name:'provider fork',fork:true,sandbox:'read-only',type:'readOnly'},
 ...(process.platform==='win32'?[]:[{name:'trusted workspace',fork:false,sandbox:'workspace-write',type:'workspaceWrite',trust:'trusted'} as const,{name:'untrusted workspace',fork:false,sandbox:'workspace-write',type:'workspaceWrite',trust:'untrusted'} as const]),
 {name:'managed named profile',fork:true,permissions:':read-only',type:'readOnly',managed:true},
 {name:'unexpected inherited sandbox',fork:false,sandbox:'read-only',type:'dangerFullAccess',mismatch:true},
] as const)test(`Approve for me replaces the saved Full access policy: ${scenario.name}`,async()=>{
 const f=fixture(),store=new Store(join(f.dir,'bindings.sqlite')),nativeThreads=new NativeThreadBindings(store);
 const base:Config={...f.raw,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),model:'synthetic-permissions',requiresOpenaiAuth:false,stopGraceMs:100};
 const options={cwd:f.raw.workspace,readRoots:[],instructions:'Synthetic permissions',tools:[],nativeThreads};
 const seed=new CodexEngine(base,options,async()=>({}));
 try{
  let threadId:string;
  try{threadId=await seed.start();}finally{await seed.close();}
  const engine=new CodexEngine({...base,operationMode:'approve-for-me',...(scenario.fork?{baseUrl:'http://127.0.0.1:1/v1'}:{})},{...options,threadId},async()=>({}));
  const request=engine['nativeRequest'].bind(engine),calls:string[]=[];
  const approval='managed' in scenario?'never':'trust' in scenario&&scenario.trust==='untrusted'?'untrusted':'on-request';
  engine['nativeRequest']=async(method,input,signal)=>{
   const params=input as Record<string,unknown>;
   assert.notEqual(method,'thread/start');
   if(method==='configRequirements/read'){
    calls.push('requirements');
    return {requirements:'managed' in scenario?{allowedApprovalPolicies:['never'],defaultPermissions:':read-only'}:null};
   }
   const result=await request(method,input,signal);
   if(method==='config/read'&&'trust' in scenario){
    result.config.projects={[f.raw.workspace]:{trust_level:scenario.trust}};
    result.config.sandbox_workspace_write={network_access:true};
   }
   if(method==='thread/resume'||method==='thread/fork'){
    calls.push(method);
    assert.equal(params.sandbox,'sandbox' in scenario?scenario.sandbox:undefined);
    assert.equal(params.permissions,'permissions' in scenario?scenario.permissions:undefined);
    assert.equal(params.approvalPolicy,approval);
    return {...result,activePermissionProfile:'permissions' in scenario?{id:scenario.permissions}:undefined,
      sandbox:{type:scenario.type,networkAccess:'trust' in scenario}};
   }
   return result;
  };
  try{
   if('mismatch' in scenario){
    await assert.rejects(engine.start(),/engine_operation_mode_mismatch/);
    assert.equal(engine.threadId,undefined);
   }else assert.equal(await engine.start(),threadId);
   assert.deepEqual(calls,['requirements',scenario.fork?'thread/fork':'thread/resume']);
  }finally{await engine.close();}
 }finally{store.close();f.close();}
});
