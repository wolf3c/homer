import {test} from 'node:test';
import assert from 'node:assert/strict';
import {DesktopChannels} from '../src/desktop-channels.ts';
import {desktopManagementAllowed} from '../src/desktop-management.ts';
import {readFileSync,writeFileSync,mkdirSync,mkdtempSync,rmSync,existsSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {createRequire} from 'node:module';
import {EventEmitter} from 'node:events';
import {transpileModule,ModuleKind} from 'typescript';
test('desktop before readiness exposes state only; removed capability APIs stay removed',()=>{
 assert.equal(desktopManagementAllowed('history.state'),true);
 for(const method of ['state','capabilities.state','capabilities.manage','submit','history.page','queue.move','media.upload','respond']){
  for(const action of ['account_state','account_login','mcp_save'])assert.equal(desktopManagementAllowed(method,{action,approve:true}),false);
 }
});
test('desktop private IPC reuses native state/login/cancel and exposes no web account mutation',async()=>{
 const calls=[],sent=[],startup=[],process=new EventEmitter();
 Object.assign(process,{connected:true,env:{},send:(value,callback)=>{sent.push(value);callback();},disconnect(){}});
 let state={account:'none',connected:false,phase:'idle'};
 class Homer{
  constructor(config){startup.push('store-opened');this.config=config;this.modelConfig=config;this.store={event:(...args)=>startup.push(args)};this.schedules={start(){}};}
  onStateChange(){}
  onDesktopNotification(){}
  bindDesktopPowerProtection(){return ()=>{};}
  bindBrowserPreview(){return ()=>{};}
  onScheduleChanged(){return ()=>{};}
  desktopPowerFacts(){return {executing:false,displayRequired:false};}
  nextScheduledMessageAt(){return null;}
  async close(){}
  async compactMainForSwitch(){return 'synthetic-compact';}
  async manageNativeAccount(input){startup.push('account-check');calls.push(input);if(input.action==='account_login')return state={...state,phase:'waiting',loginId:'synthetic-login'};if(input.action==='account_cancel')return state={account:'none',connected:false,phase:'cancelled'};return state;}
 }
 const require=createRequire(import.meta.url),code=transpileModule(readFileSync('src/dev-host.ts','utf8'),{compilerOptions:{module:ModuleKind.CommonJS}}).outputText;
 const receive=Function('require','process','exports',code+'\nreturn receive;')(name=>{
  if(name==='./service.js')return {Homer,DesktopReviewRequired:class extends Error{}};
  if(name==='./engine.js')return {engineError:error=>error.message};
  if(name==='./desktop-management.js')return {desktopManagementAllowed};
  if(name==='./telegram-channel.js')return {telegramChannel:()=>undefined};
  if(name==='./wechat-channel.js')return {wechatChannel:()=>undefined};
  if(name==='./dingtalk-channel.js')return {dingtalkChannel:()=>undefined};
  if(name==='./desktop-channels.js')return {DesktopChannels};
  if(name==='./media-decode.js')return {configureDesktopImageDecoder(){}};
  if(name==='./desktop-fault-log.js')throw Error('synthetic_diagnostics_unavailable');
  if(name==='./first-launch.js')return {syncDesktopBundledSkills(home,report){
   assert.equal(home,'/synthetic/codex');
   startup.push('skills-synced');
   report('homer-feedback','replace');
  }};
  if(name.startsWith('./'))return {};
  return require(name);
 },process,{});
 const request=async(method,kind='desktop_account')=>{await receive({kind,id:'synthetic',method});return sent.findLast(value=>value.id==='synthetic');};
 assert.equal((await request('state')).error,'desktop_account_forbidden');
 await receive({kind:'init',desktop:true,config:{codexHome:'/synthetic/codex',desktopResources:{},pauseOldDesktopWork:true}});
 assert.deepEqual(startup,['store-opened','skills-synced',[null,'desktop_bundled_skill_sync_failed','homer-feedback:replace'],'account-check']);
 assert.ok(sent.some(message=>message.kind==='management_ready'));
 assert.ok(sent.some(message=>message.kind==='chat_unavailable'&&message.code==='desktop_account_required'));
 assert.equal((await request('state')).value.account,'none');
 assert.equal((await request('compact-main','web')).value,undefined);
 assert.equal((await request('compact-main')).value,'synthetic-compact');
 assert.equal((await request('connect')).value.phase,'waiting');
 assert.deepEqual(calls.at(-1),{action:'account_login',approve:true});
 assert.equal((await request('cancel')).value.phase,'cancelled');
 assert.deepEqual(calls.at(-1),{action:'account_cancel',approve:true,loginId:'synthetic-login'});
 const count=calls.length;
 assert.equal((await request('logout')).error,'desktop_account_forbidden');
 assert.ok((await request('capabilities.manage','web')).error);assert.equal(calls.length,count);
 process.emit('SIGTERM');
 await new Promise(resolve=>setImmediate(resolve));
 assert.deepEqual(sent.findLast(value=>value.kind==='desktop_stopped'),{kind:'desktop_stopped',confirmed:true,signal:'SIGTERM'});
 assert.equal((await request('state')).error,'desktop_account_forbidden');
});

test('live model private IPC writes the real desktop profile separately from adopted appData and preserves it on failure',async()=>{
 const {Homer:RealHomer,DesktopReviewRequired}=await import('../src/service.ts'),engine=await import('../src/engine.ts'),models=await import('../src/model-config.ts');
 const parent=resolve('.codex/scratch/chatgpt-live-settings-20261112');mkdirSync(parent,{recursive:true});const root=mkdtempSync(join(parent,'host-'));
 const profile=join(root,'profile'),legacy=join(root,'legacy'),runtime=join(root,'runtime'),workspace=join(root,'work'),home=join(root,'home');for(const path of [profile,legacy,runtime,workspace,home])mkdirSync(path,{mode:0o700});
 const marker=join(profile,'desktop-profile.json');writeFileSync(marker,JSON.stringify({format:1,modelSource:'codex'}),{mode:0o600});
 const roles={main:{model:'synthetic-hot-image',effort:'low',serviceTier:'ultrafast'},worker:{model:'synthetic-hot-text',effort:'high',serviceTier:null}},sent=[],process=new EventEmitter();let app;
 Object.assign(process,{connected:true,env:{},send:(value,callback)=>{sent.push(value);callback();},disconnect(){this.connected=false;}});
 class Homer extends RealHomer{constructor(...args){super(...args);app=this;}}
 const require=createRequire(import.meta.url),code=transpileModule(readFileSync('src/dev-host.ts','utf8'),{compilerOptions:{module:ModuleKind.CommonJS}}).outputText;
 const receive=Function('require','process','exports',code+'\nreturn receive;')(name=>{
  if(name==='./service.js')return{Homer,DesktopReviewRequired};if(name==='./engine.js')return engine;if(name==='./model-config.js')return models;
  if(name==='./desktop-management.js')return{desktopManagementAllowed};
  if(name==='./telegram-channel.js')return{telegramChannel:()=>undefined};if(name==='./wechat-channel.js')return{wechatChannel:()=>undefined};if(name==='./dingtalk-channel.js')return{dingtalkChannel:()=>undefined};
  if(name==='./desktop-channels.js')return {DesktopChannels};
  if(name==='./media-decode.js')return{configureDesktopImageDecoder(){}};
  if(name==='./desktop-fault-log.js')throw Error('synthetic_diagnostics_unavailable');
  if(name==='./first-launch.js')return {syncDesktopBundledSkills(){assert.fail('adopted home must never be synchronized');}};
  if(name.startsWith('./'))return{};return require(name);
 },process,{});
 try{
  await receive({kind:'init',desktop:true,config:{appData:legacy,desktopAdopted:true,desktopProfile:profile,runtime,workspace,codexHome:home,nativeCodexHome:home,codexBin:resolve('tests/fixtures/model-settings-app-server.mjs'),model:'synthetic-hot-text',requiresOpenaiAuth:true,stopGraceMs:100,desktopModelSource:'codex',desktopResources:{bundleRoot:'synthetic',manifestSha256:'a'.repeat(64)},pauseOldDesktopWork:true}});
  const readRevision=async()=>{
   await receive({kind:'desktop_account',id:'models',method:'models'});
   const receipt=sent.findLast(value=>value.id==='models');
   assert.equal(receipt.error,undefined);
   assert.ok(Number.isSafeInteger(receipt.value.revision));
   return receipt.value.revision;
  };
  await receive({kind:'desktop_account',id:'save',method:'apply-models',input:{revision:await readRevision(),changes:roles}});assert.equal(sent.findLast(value=>value.id==='save').value,true);
  assert.deepEqual(JSON.parse(readFileSync(marker)).chatgpt,roles);assert.deepEqual(app.config.chatgpt,roles);assert.equal(existsSync(join(legacy,'desktop-profile.json')),false);
  const before=readFileSync(marker,'utf8');writeFileSync(marker+'.pending','held',{mode:0o600});
  await receive({kind:'desktop_account',id:'failed',method:'apply-models',input:{revision:await readRevision(),changes:{main:{model:'synthetic-hot-text',effort:'high',serviceTier:null}}}});
  assert.equal(sent.findLast(value=>value.id==='failed').error,'chatgpt_model_save_failed');assert.equal(readFileSync(marker,'utf8'),before);assert.deepEqual(app.config.chatgpt,roles);
 }finally{await receive({kind:'stop'});await app?.close();rmSync(root,{recursive:true,force:true});}
});
