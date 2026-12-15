import {test} from 'node:test';
import assert from 'node:assert/strict';
import {gatewayFingerprint,buildUiCandidate,dependencyHash} from '../scripts/dev-build.mjs';

test('TURN owner or account validator edits require stable gateway restart before UI adoption',async()=>{
 for(const path of ['src/mobile-turn.ts','src/homer-account.ts']){
  const first={files:new Map([['package.json',Buffer.from('{}')],[path,Buffer.from('old')],['ui/protocol.json',Buffer.from('{"version":1}')]])};
  const baseline={deps:dependencyHash(first),webProtocol:1,gatewayHash:gatewayFingerprint(first)};
  const next={files:new Map(first.files)};next.files.set(path,Buffer.from('new'));
  await assert.rejects(buildUiCandidate('/unused','/unused',next,baseline),/dev_gateway_changed_restart_required/);
 }
});

// The candidate must carry the same gateway restart boundary as the tested source.
test('TURN desktop candidate includes the gateway fingerprint owner',async()=>{
 const {DESKTOP_CANDIDATE_PATHS}=await import('../scripts/desktop-source.mjs');
 assert.ok(DESKTOP_CANDIDATE_PATHS.includes('scripts/dev-build.mjs'));
});

test('desktop account grants TURN independently of model source without Codex model credentials',async()=>{
 const {readFileSync}=await import('node:fs'),{runInNewContext}=await import('node:vm');
 const {chatgptModelConfig}=await import('../src/model-config.ts');
 const DEEPSEEK_KEY_ENV='HOMER_DEEPSEEK_TOKEN';
 const source=readFileSync(new URL('../scripts/desktop-runtime.mjs',import.meta.url),'utf8');
 const begin=source.indexOf(' if(daily&&modelSource==='),end=source.indexOf(' const database=',begin);
 assert.ok(begin>0&&end>begin);
 const config={main:{model:'deepseek-flash'},worker:{model:'deepseek-flash'}};
 for(const modelSource of ['website','codex'])for(const loggedIn of [true,false]){
  const env={},context={chatgptModelConfig,readDesktopChatGPTConfig:()=>undefined,readDesktopMemberConfig:()=>({}),profile:'/synthetic',daily:true,modelSource,connection:loggedIn?{token:'synthetic-token',subject:'synthetic-user',config}:null,process:{env},DEEPSEEK_KEY_ENV,manifest:{account:{gatewayOrigin:'https://example.invalid'}},test:true,paths:{root:"/synthetic"},config:{},result:null};
  runInNewContext(source.slice(begin,end)+';result={mobileTurnAccount,config,connection};',context);
  assert.equal(context.result.mobileTurnAccount?.token,loggedIn?'synthetic-token':undefined);
  assert.equal(env[DEEPSEEK_KEY_ENV],modelSource==='website'&&loggedIn?'synthetic-token':undefined);
  assert.equal(context.result.config.desktopConnection,modelSource==='website'&&loggedIn?config:undefined);
  assert.equal(context.result.connection,undefined);
 }
});

for(const arch of ['arm64','x64'])test(arch+' desktop RTC verification resolves the runtime ESM export and requires the packaged addon',async t=>{
 const {mkdtempSync,mkdirSync,rmSync,writeFileSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {verifyDesktopMobileRtc,desktopMobileRtcAddon}=await import('../scripts/desktop-mobile-rtc.mjs');
 const resources=mkdtempSync(join(tmpdir(),'homer-packaged-rtc-'));
 t.after(()=>rmSync(resources,{recursive:true,force:true}));
 const homer=join(resources,'homer'),pkg=join(homer,'node_modules/node-datachannel');
 mkdirSync(pkg,{recursive:true});
 writeFileSync(join(homer,'package.json'),'{}');
 const addon=join(homer,'node_modules',desktopMobileRtcAddon(arch));
 mkdirSync(join(addon,'..'),{recursive:true});
 writeFileSync(addon,"exports.getLibraryVersion=()=> '0.24.6'\n");
 const index=join(pkg,'index.mjs');
 writeFileSync(join(pkg,'package.json'),JSON.stringify({exports:{import:'./index.mjs',require:'./index.cjs'}}));
 writeFileSync(join(pkg,'index.cjs'),'throw Error("the runtime must not use the CommonJS export")');
 writeFileSync(index,'import {createRequire} from "node:module";const require=createRequire(import.meta.url);require.extensions[".node"]=require.extensions[".js"];export default require('+JSON.stringify(addon)+');\n');
 assert.throws(()=>verifyDesktopMobileRtc(process.execPath,homer,arch),/desktop_mobile_rtc_patch_missing/);
 writeFileSync(addon,"exports.getLibraryVersion=()=> '0.24.6+homer-ice-role'\n");
 const proof=verifyDesktopMobileRtc(process.execPath,homer,arch);
 assert.equal(proof.version,'0.24.6+homer-ice-role');
 assert.match(proof.sha256,/^[a-f0-9]{64}$/);
 writeFileSync(index,"export default {getLibraryVersion:()=> '0.24.6+homer-ice-role'}\n");
 assert.throws(()=>verifyDesktopMobileRtc(process.execPath,homer,arch),/desktop_mobile_rtc_load_failed/);
});

test('the native ICE probe reports candidate gathering timeout with no candidate',async t=>{
 const {execFile}=await import('node:child_process');
 const {mkdtempSync,rmSync,writeFileSync}=await import('node:fs');
 const {tmpdir}=await import('node:os');
 const {join}=await import('node:path');
 const {promisify}=await import('node:util');
 const directory=mkdtempSync(join(tmpdir(),'homer-ice-no-candidate-'));
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 const addon=join(directory,'addon.cjs');
 writeFileSync(addon,'let closed=false; exports.PeerConnection=class {onLocalCandidate(){} createDataChannel(){return {close(){closed=true;}};} close(){if(!closed)throw Error("DataChannel must close before the peer");}}; exports.cleanup=()=>{};');
 const probe=new URL('../packaging/rtc/check-ice-role.mjs',import.meta.url);
 const {fileURLToPath}=await import('node:url');
 await assert.rejects(promisify(execFile)(process.execPath,[fileURLToPath(probe),addon],{timeout:7000}),error=>{
  assert.equal(error.code,1);
  assert.match(error.stderr,/ICE candidate gathering timed out/);
  return true;
 });
});
