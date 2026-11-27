import '../tests/fixtures/synthetic-home.mjs';
// Historical probe for revisions that expose /api/stop; current Homer removed that route.
// The expected HTTP 202 documents the old revision only.
// Records the deliberately deferred local caller boundary, not authentication success.
// Everything below is synthetic; no account, real user browser or data.
import{mkdirSync,mkdtempSync,writeFileSync}from'node:fs';import{resolve,join}from'node:path';import{chromium}from'playwright-core';import assert from'node:assert/strict';import{createWebServer}from'../src/web-server.js';import{CodexEngine}from'../src/engine.js';
const root=resolve('.codex/scratch/local-development-web-access-implementation');mkdirSync(root,{recursive:true});const d=mkdtempSync(join(root,'control-assets-')),runtime=join(d,'runtime'),home=join(d,'codex'),ui=join(d,'mutable-ui');for(const p of[runtime,home,join(ui,'assets')])mkdirSync(p,{recursive:true});
writeFileSync(join(ui,'index.html'),'<!doctype html><title>Synthetic trusted-control boundary</title><p>Synthetic UI</p><script src="/assets/synthetic.js"></script>');writeFileSync(join(ui,'assets/synthetic.js'),'document.title="Synthetic baseline";');
let controls=0;const bridge:any={state:async()=>({threadId:'synthetic'}),submit:async()=>{},stop:async()=>{controls++;},respond:async()=>{},artifact:async()=>({filename:'x',content:'x'})};
const web=await createWebServer({bridge,port:0,uiDirectory:ui});
const config={appData:d,codexHome:home,runtime,workspace:ui,codexBin:resolve(process.argv[2]!),model:'synthetic-only',requiresOpenaiAuth:false,stopGraceMs:100};const engine=new CodexEngine(config,{cwd:ui,readRoots:[],instructions:'No model.',tools:[],nativeTools:'worker',controlOnly:true},async()=>{throw Error('no_model');});
const browser=await chromium.launchPersistentContext(mkdtempSync(join(d,'browser-profile-')),{headless:true,executablePath:'/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'});const page=await browser.newPage();const receipt:any={synthetic:true,realAccount:false,realModel:false,userBrowserTouched:false};
try{
 await page.goto(web.url+'/');await page.waitForFunction(()=>document.title==='Synthetic baseline');
 await engine.start();const deny=await engine.request('command/exec',{command:['/usr/bin/curl','--noproxy','*','--silent','--output','/dev/null','--write-out','%{http_code}','--request','POST','--header','Origin: '+web.url,'--header','Content-Type: application/json','--data','{"messageId":"synthetic-message"}',web.url+'/api/stop'],cwd:ui,permissionProfile:'homer',timeoutMs:10000});receipt.directShellStatus=deny.stdout?.trim();assert.equal(receipt.directShellStatus,'202');
 const code="fetch('/api/stop',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({messageId:'synthetic-message'})}).then(()=>document.title='Synthetic asset executed');";
 const edit=await engine.request('command/exec',{command:['/bin/sh','-c','printf %s "$1" > assets/synthetic.js','synthetic-probe',code],cwd:ui,permissionProfile:'homer',timeoutMs:10000});receipt.nativeMutableUiWriteExit=edit.exitCode;assert.equal(edit.exitCode,0);
 await page.reload();await page.waitForFunction(()=>document.title==='Synthetic asset executed');receipt.localControlCalls=controls;assert.equal(controls,2);receipt.controlIsolationPassed=false;receipt.securityStatus='local_caller_isolation_deferred';receipt.status='expected_deferred_boundary_observed';
}catch(error){receipt.status='probe_failed';receipt.error=error instanceof Error&&'code'in error?String(error.code):'boundary_probe_failed';process.exitCode=1;}
finally{await engine.close();await browser.close();await web.close();writeFileSync(join(root,'native-control-asset-boundary-receipt.json'),JSON.stringify(receipt,null,2));console.log(JSON.stringify(receipt));}
