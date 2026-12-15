import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,copyFileSync,chmodSync,existsSync,unlinkSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {execFileSync} from 'node:child_process';
import {_electron} from 'playwright-core';
import {prepareDesktopProfile,saveDesktopModelSource} from '../scripts/desktop-profile.mjs';

const bundle=process.env.HOMER_TEST_APP,parent=resolve(process.env.HOMER_TEST_SCRATCH??'.codex/scratch/electron-window-tests');
function profile(loggedIn){
 mkdirSync(parent,{recursive:true});const root=mkdtempSync(join(parent,'synthetic-'));
 writeFileSync(join(root,'.homer-desktop-test-profile'),'{"format":1}');writeFileSync(join(root,'fixture-control.json'),JSON.stringify({loggedIn}));
 copyFileSync('tests/fixtures/desktop-app-server.mjs',join(root,'fixture-codex.mjs'));chmodSync(join(root,'fixture-codex.mjs'),0o700);
 for(const name of ['host-home','tmp'])mkdirSync(join(root,name));
 return root;
}
async function launch(root,daily=false,bundlePath=bundle){
 const startedAt=performance.now();
 const instance=await _electron.launch({executablePath:join(resolve(bundlePath),'Contents/MacOS/Homer'),args:['--test-profile',root,...(daily?['--deepseek-daily']:[])],env:{PATH:'/usr/bin:/bin:/usr/sbin:/sbin',HOME:join(root,'host-home'),TMPDIR:join(root,'tmp'),LANG:'zh_CN.UTF-8'},timeout:30000});
 const page=await instance.firstWindow();await page.waitForURL('http://127.0.0.1:*/**',{timeout:30000});
 return {instance,page,startedAt};
}
async function stateWhen(page,predicate){
 const deadline=Date.now()+30000;
 while(Date.now()<deadline){
  const state=await page.evaluate(async()=>(await(await fetch('/api/history/state')).json()));
  if(predicate(state))return state;
  await page.waitForTimeout(50);
 }
 throw Error('synthetic_desktop_state_timeout');
}
async function readAttachment(page,{messageId,assetId,revision}){
 return page.evaluate(async({messageId,assetId,revision})=>{
  const response=await fetch('/api/media/'+messageId+'/'+assetId+'/'+revision);
  return {status:response.status,text:await response.text(),sha256:response.headers.get('x-homer-artifact-hash')};
 },{messageId,assetId,revision});
}
async function accountWhen(page,predicate){
 const deadline=Date.now()+30000;
 while(Date.now()<deadline){const state=await page.evaluate(()=>window.homerDesktopAccount.state());if(predicate(state))return state;await page.waitForTimeout(50);}
 throw Error('synthetic_account_state_timeout');
}
async function quit(instance,root,verifyReleased=true){
 // Replace the native confirmation in this test process only; invoke the real menu.
 await instance.evaluate(({dialog})=>{const original=dialog.showMessageBox.bind(dialog);dialog.showMessageBox=async(first,second)=>{const options=second??first;return options.message==='退出荷马？'?{response:1,checkboxChecked:false}:original(first,second);};});
 const closed=instance.waitForEvent('close',{timeout:25000});
 await instance.evaluate(({Menu})=>Menu.getApplicationMenu().getMenuItemById('quit').click());await closed;
 if(!verifyReleased)return; // A refused replacement must leave the old owner's evidence intact.
 for(const path of ['codex/desktop-owner.json','runtime/cli.lock','runtime/gateway/cli.lock'])assert.equal(existsSync(join(root,path)),false,path);
 const db=new DatabaseSync(join(root,'runtime/homer.sqlite'),{readOnly:true});
 try{assert.equal(db.prepare("SELECT count(*) n FROM meta WHERE key LIKE 'lease:%'").get().n,0);}finally{db.close();}
}
test('actual Electron app renders and restarts its original synthetic conversation',{skip:!bundle,timeout:90000},async t=>{
 const root=profile(true);let app=await launch(root);
 try{
  const {page,instance}=app;await page.locator('[contenteditable=true]').waitFor();
  await stateWhen(page,state=>state.upgrade.phase==='running');
  t.diagnostic(JSON.stringify({synthetic:true,metric:'first_ready_ms',value:Math.round(performance.now()-app.startedAt)}));
  assert.equal(await page.evaluate(()=>typeof window.require),'undefined');
  const thread=await page.evaluate(async()=>(await(await fetch('/api/history/state')).json()).threadId);assert.equal(thread,'synthetic-desktop-main');
  await page.locator('[contenteditable=true]').fill('synthetic Electron retained request');
  await page.locator('.send-button').click();
  await stateWhen(page,state=>!state.isRunning&&state.messages.some(m=>m.role==='assistant'&&m.status==='completed'&&m.finalAnswers?.some(part=>part.text.includes('隔离测试答复'))));
  for(const width of [390,1440]){
   await instance.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setContentSize(width,780),width);
   await page.waitForTimeout(150);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
  }
  await page.screenshot({path:join(root,'electron-ui.png')});
  const idle=await instance.evaluate(async({app})=>{
   app.getAppMetrics();await new Promise(resolve=>setTimeout(resolve,1000));const metrics=app.getAppMetrics();
   return {electronProcesses:metrics.length,cpuPercent:metrics.reduce((n,p)=>n+p.cpu.percentCPUUsage,0),workingSetMiB:metrics.reduce((n,p)=>n+p.memory.workingSetSize,0)/1024};
  });
  t.diagnostic(JSON.stringify({synthetic:true,metric:'electron_idle_1s',...idle}));
  await instance.evaluate(({Menu,BrowserWindow})=>new Promise(resolve=>{
   const main=BrowserWindow.getAllWindows()[0];
   main.once('hide',()=>resolve(true));
   Menu.getApplicationMenu().items[0].submenu.items.find(item=>item.label==='关闭窗口').click();
  }));
  assert.equal(await instance.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),false);
  await instance.evaluate(({app})=>app.emit('activate'));
  assert.equal(await instance.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].isVisible()),true);
  await page.evaluate(()=>window.open('file:///private/secret'));assert.equal(instance.windows().length,1);
  const ownedURL=page.url();await page.evaluate(()=>{location.href='file:///private/secret';});
  await page.waitForTimeout(150);assert.equal(page.url(),ownedURL);
  await quit(instance,root);app=undefined;
  app=await launch(root);
  await stateWhen(app.page,state=>state.upgrade.phase==='running'&&state.threadId==='synthetic-desktop-main'&&state.messages.some(m=>m.text==='synthetic Electron retained request'));
  t.diagnostic(JSON.stringify({synthetic:true,metric:'restart_ready_ms',value:Math.round(performance.now()-app.startedAt)}));
 }finally{if(app)await quit(app.instance,root);}
});
test('actual Electron app keeps an unconnected synthetic account read-only',{skip:!bundle,timeout:60000},async()=>{
 const root=profile(false),{instance,page}=await launch(root);
 try{
  await stateWhen(page,state=>state.upgrade.code==='desktop_account_required');
  const result=await page.evaluate(async()=>({state:await(await fetch('/api/history/state')).json(),capabilities:(await fetch('/api/capabilities')).status,send:(await fetch('/api/messages',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({requestId:'synthetic-blocked',text:'blocked'})})).status}));
  assert.equal(result.state.threadId,'');assert.equal(result.state.upgrade.accepting,false);assert.equal(result.capabilities,404);assert.equal(result.send,409);
 }finally{await quit(instance,root);}
});

test('actual Electron app restores the original chat on first launch without opening settings',{skip:!bundle,timeout:90000},async()=>{
 const root=profile(true),control=join(root,'fixture-control.json'),trace=join(root,'fixture-methods.jsonl');
 const message='synthetic history retained across desktop upgrade';
 writeFileSync(join(root,'desktop-feature-tour-v1.seen'),'');
 let app=await launch(root,false,process.env.HOMER_TEST_BASE_APP??bundle);
 try{
  const original=await stateWhen(app.page,state=>state.upgrade.phase==='running');
  await quit(app.instance,root);app=undefined;
  const history=new DatabaseSync(join(root,'runtime/homer.sqlite'));
  try{
   history.prepare('INSERT INTO conversation_messages(id,threadId,role,text,status,createdAt) VALUES(?,?,?,?,?,?)')
    .run('synthetic-cold-restored',original.threadId,'user',message,'completed',Date.now());
  }finally{history.close();}

  saveDesktopModelSource(root,'codex');
  writeFileSync(trace,'');
  // The initial native probes fail while the existing login remains saved.
  // The fixture's next read succeeds without account or settings interaction.
  writeFileSync(control,JSON.stringify({loggedIn:true,accountReadFailures:2}));
  app=await launch(root,true);
  const {page,instance}=app,pid=instance.process().pid;

  await page.locator('[contenteditable=true]').waitFor({state:'visible',timeout:12000});
  await page.getByText(message,{exact:true}).waitFor({state:'visible'});
  const restored=await stateWhen(page,state=>state.upgrade.phase==='running');
  assert.equal(restored.threadId,original.threadId);
  assert.equal(restored.upgrade.accepting,true);
  assert.equal(instance.process().pid,pid);
  const methods=readFileSync(trace,'utf8').trim().split('\n').map(line=>JSON.parse(line).method);
  assert.equal(methods.filter(method=>method==='thread/resume').length,1);
  assert.equal(methods.includes('thread/start'),false);
  assert.equal(methods.includes('turn/start'),false);
 }finally{if(app)await quit(app.instance,root);}
});

test('actual Electron app retains its chat after both source switches with old command records',{skip:!bundle,timeout:90000},async t=>{
 const {createServer}=await import('node:http');
 const manifest=JSON.parse(readFileSync(join(bundle,'Contents/Resources/desktop-manifest.json')));
 const origins=[...new Set(Object.values(manifest.account))].map(value=>new URL(value));
 for(const origin of origins)assert.equal(origin.hostname,'127.0.0.1');
 const servers=origins.map(origin=>({origin,server:createServer((req,res)=>{
  res.setHeader('Content-Type','application/json');
  const config={main:{model:'gpt-6.1-terra',effort:'high'},worker:{model:'gpt-6.1-terra',effort:'medium'}};
  if(req.url==='/api/homer/v1/config')res.end(JSON.stringify(config));
  else if(req.url==='/v1/models')res.end(JSON.stringify({data:[]}));
  else{res.statusCode=404;res.end('{}');}
 })}));
 const root=profile(true),trace=join(root,'fixture-methods.jsonl');
 prepareDesktopProfile(root,manifest,{test:true,initialize:true});
 saveDesktopModelSource(root,'codex');
 writeFileSync(join(root,'fixture-control.json'),JSON.stringify({loggedIn:true,sourceContinuity:true}));
 writeFileSync(join(root,'desktop-feature-tour-v1.seen'),'');
 writeFileSync(join(root,'runtime-config.json'),JSON.stringify({subject:'fixture_user_a',token:'synthetic-model-token'}),{mode:0o600});
 const history=()=>{
  const db=new DatabaseSync(join(root,'runtime/homer.sqlite'),{readOnly:true});
  try{return {
   messages:db.prepare('SELECT * FROM conversation_messages ORDER BY id').all(),
   nodes:db.prepare("SELECT value FROM meta WHERE key GLOB 'publicMainNode:v1:*' ORDER BY key").all(),
   head:db.prepare("SELECT binding.value FROM meta head JOIN meta binding ON binding.key='nativeThreadBinding:v1:'||head.value WHERE head.key='nativeThreadHead:v1:synthetic-desktop-main'").get()?.value,
  };}finally{db.close();}
 };
 let app;
 try{
  await Promise.all(servers.map(({server,origin})=>new Promise((done,reject)=>{server.once('error',reject);server.listen(Number(origin.port),origin.hostname,done);})));
  app=await launch(root,true);
  await app.page.locator('[contenteditable=true]').fill('synthetic message with old commands');
  await app.page.locator('.send-button').click();
  const original=await stateWhen(app.page,s=>!s.isRunning&&s.messages.some(m=>m.role==='assistant'&&m.status==='completed'));
  const before=history(),commandNode=before.nodes.map(({value})=>JSON.parse(value)).find(node=>node.items.some(item=>item.category==='command'));
  assert.ok(before.messages.some(message=>message.role==='user'&&message.text==='synthetic message with old commands'));
  assert.ok(before.messages.some(message=>message.role==='assistant'&&message.status==='completed'));
  assert.deepEqual(commandNode.items.filter(item=>item.category==='command').map(item=>item.status),['unknown','unknown']);
  let previous=JSON.parse(before.head);
  assert.equal(previous.provider,'openai');

  for(const [button,source,provider] of [['荷马会员','website','homer'],['改用 ChatGPT 套餐','codex','openai']]){
   const {instance,page}=app,pid=instance.process().pid;
   const relaunchFile=join(root,'fixture-relaunch.json');
   await instance.evaluate(({dialog,app},path)=>{
    const {writeFileSync}=process.getBuiltinModule('node:fs');
    const display=dialog.showMessageBox.bind(dialog);
    dialog.showMessageBox=(first,second)=>(second??first).message==='重启荷马？'?Promise.resolve({response:1}):display(first,second);
    app.relaunch=options=>writeFileSync(path,JSON.stringify(options));
   },relaunchFile);
   await page.getByRole('button',{name:'设置',exact:true}).click();
   await page.getByRole('button',{name:button,exact:true}).click();
   await Promise.all([
    instance.waitForEvent('close',{timeout:20000}),
    page.getByRole('button',{name:'应用并重启',exact:true}).click({timeout:10000}),
   ]);app=undefined;
   for(const name of ['codex/desktop-owner.json','runtime/cli.lock','runtime/gateway/cli.lock'])assert.equal(existsSync(join(root,name)),false);
   const relaunch=JSON.parse(readFileSync(relaunchFile,'utf8'));unlinkSync(relaunchFile);
   assert.equal(relaunch.execPath,'/usr/bin/open');
   assert.ok(relaunch.args.includes(root),'the isolated profile must be passed to the relaunched app');
   writeFileSync(trace,'');
   app=await launch(root,true);
   assert.notEqual(app.instance.process().pid,pid);
   const restored=await stateWhen(app.page,s=>s.upgrade.phase==='running'||s.upgrade.code==='desktop_chat_unavailable');
   assert.equal(restored.upgrade.phase,'running',source+' must open the existing chat on its first launch');
   assert.equal(restored.threadId,original.threadId);
   assert.equal(restored.upgrade.accepting,true);
   await app.page.locator('[contenteditable=true]').waitFor({state:'visible'});
   await app.page.getByText('synthetic message with old commands',{exact:true}).waitFor({state:'visible'});
   await app.page.getByText('这是隔离测试答复；没有调用真实模型。',{exact:true}).waitFor({state:'visible'});
   assert.equal((await app.page.evaluate(()=>window.homerDesktopAccount.state())).source,source);
   const after=history(),head=JSON.parse(after.head);
   assert.equal(head.logicalId,original.threadId);assert.equal(head.parentNativeId,previous.nativeId);
   assert.equal(head.provider,provider);assert.notEqual(head.nativeId,previous.nativeId);
   assert.deepEqual(after.messages,before.messages);assert.deepEqual(after.nodes,before.nodes);
   previous=head;
   const methods=readFileSync(trace,'utf8').trim().split('\n').map(JSON.parse).map(item=>item.method);
   assert.equal(methods.filter(method=>method==='thread/fork').length,1);
   assert.equal(methods.includes('thread/start'),false);assert.equal(methods.includes('turn/start'),false);
   t.diagnostic(source+' restored the original conversation and '+before.messages.length+' original message records');
  }
 }finally{
  try{if(app)await quit(app.instance,root);}
  finally{await Promise.all(servers.map(({server})=>new Promise(done=>{server.closeAllConnections();server.close(done);})));}
 }
});
test('actual Electron app restores the same chat when ChatGPT is confirmed after startup',{skip:!bundle,timeout:90000},async()=>{
 const root=profile(true),control=join(root,'fixture-control.json');
 const message='synthetic chat before temporary account error';
 writeFileSync(join(root,'desktop-feature-tour-v1.seen'),'');
 let app=await launch(root);
 try{
  const original=await stateWhen(app.page,state=>state.upgrade.phase==='running');
  await quit(app.instance,root);app=undefined;
  const history=new DatabaseSync(join(root,'runtime/homer.sqlite'));
  try{
   history.prepare('INSERT INTO conversation_messages(id,threadId,role,text,status,createdAt) VALUES(?,?,?,?,?,?)')
    .run('synthetic-restored-message',original.threadId,'user',message,'completed',Date.now());
  }finally{history.close();}

  saveDesktopModelSource(root,'codex');
  writeFileSync(control,JSON.stringify({loggedIn:true,offline:true}));
  app=await launch(root,true);
  const pid=app.instance.process().pid;
  const welcome=app.page.getByRole('heading',{name:'欢迎使用荷马'});
  await welcome.waitFor({state:'visible'});
  await app.page.getByRole('button',{name:'改用 ChatGPT 套餐'}).click();
  await app.page.getByText('状态未确认',{exact:true}).waitFor({state:'visible'});
  assert.equal(await app.page.locator('[contenteditable=true]').count(),0);

  writeFileSync(control,JSON.stringify({loggedIn:true}));
  await app.page.getByRole('button',{name:'重新检查 Codex 登录'}).click();
  const account=await accountWhen(app.page,state=>state.native?.connected);
  assert.equal(account.source,'codex');
  await app.page.locator('[contenteditable=true]').waitFor({state:'visible',timeout:6000});
  await app.page.getByText(message,{exact:true}).waitFor({state:'visible',timeout:6000});
  const restored=await stateWhen(app.page,state=>state.upgrade.phase==='running');
  assert.equal(restored.threadId,original.threadId);
  assert.equal(restored.upgrade.accepting,true);
  assert.equal(await welcome.count(),0);
  assert.equal(app.instance.process().pid,pid);
  const methods=readFileSync(join(root,'fixture-methods.jsonl'),'utf8').trim().split('\n').map(line=>JSON.parse(line).method);
  assert.equal(methods.filter(method=>method==='thread/resume').length,1);
  assert.equal(methods.filter(method=>method==='thread/start').length,1);
  assert.equal(methods.includes('turn/start'),false);
 }finally{if(app)await quit(app.instance,root);}
});

test('actual Electron app recovers its isolated owner and attachment after a complete process crash',{skip:!bundle,timeout:90000},async t=>{
 const root=profile(true);writeFileSync(join(root,'fixture-control.json'),JSON.stringify({loggedIn:true,deepseekSmoke:true}));
 let app=await launch(root),refused=false;
 try{
  await stateWhen(app.page,state=>state.upgrade.phase==='running');
  await app.page.locator('[contenteditable=true]').fill('synthetic crash retained request');
  await app.page.locator('.send-button').click();
  await stateWhen(app.page,state=>!state.isRunning&&state.messages.some(m=>m.role==='assistant'&&m.status==='completed'&&m.finalAnswers?.some(part=>part.text.includes('隔离测试答复'))));
  writeFileSync(join(root,'workspace/synthetic.md'),'Synthetic crash material');
  await app.page.locator('[contenteditable=true]').fill('dispatch-synthetic');
  await app.page.locator('.send-button').click();
  const settled=await stateWhen(app.page,state=>!state.isRunning&&state.artifacts?.some(file=>file.title==='hello.md'));
  const thread=settled.threadId,file=settled.artifacts.find(file=>file.title==='hello.md');
  const bytes={status:200,text:'DeepSeek Worker 已运行（离线合成）',sha256:file.sha256};
  assert.deepEqual(await readAttachment(app.page,file),bytes);
  unlinkSync(join(root,'workspace/hello.md'));
  const processes=execFileSync('/bin/ps',['-axo','pid=,ppid='],{encoding:'utf8'}).trim().split('\n').map(row=>row.trim().split(/\s+/).map(Number));
  const owned=new Set([app.instance.process().pid]);let changed=true;
  while(changed){changed=false;for(const [pid,parent] of processes)if(owned.has(parent)&&!owned.has(pid)){owned.add(pid);changed=true;}}
  const closed=app.instance.waitForEvent('close',{timeout:15000});
  for(const pid of [...owned].reverse())try{process.kill(pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')throw error;}
  await closed;app=undefined;
  assert.equal(existsSync(join(root,'codex/desktop-owner.json')),true,'crash leaves real ownership evidence');
  app=await launch(root);
  const restarted=await stateWhen(app.page,state=>state.upgrade.phase==='running'||!!state.upgrade.code);
  refused=!!restarted.upgrade.code;
  assert.equal(restarted.upgrade.phase,'running',restarted.upgrade.code);
  assert.equal(restarted.threadId,thread);assert.ok(restarted.messages.some(message=>message.text==='synthetic crash retained request'));
  assert.ok(restarted.artifacts.some(ref=>ref.messageId===file.messageId&&ref.assetId===file.assetId&&ref.revision===file.revision));
  assert.deepEqual(await readAttachment(app.page,file),bytes);
  t.diagnostic(JSON.stringify({synthetic:true,completeProcessCrash:true,originalThreadPreserved:true,exactAttachmentPreserved:true,locksManuallyRemoved:false}));
 }finally{if(app)await quit(app.instance,root,!refused);}
});

test('actual Electron app plays SILK previews while preserving attachment access checks',{skip:!bundle,timeout:60000},async()=>{
 const root=profile(true),{instance,page}=await launch(root);
 try{
  const state=await stateWhen(page,s=>s.upgrade.phase==='running'&&s.threadId);
  const original=readFileSync(new URL('./fixtures/synthetic-legacy-voice.silk',import.meta.url));
  const requestId='synthetic-silk-playback';
  const asset=await page.evaluate(async({threadId,requestId,bytes})=>{
   const upload=await fetch('/api/uploads',{method:'POST',headers:{
    'content-type':'application/octet-stream','x-homer-thread':threadId,'x-homer-request':requestId,'x-homer-upload':requestId,'x-homer-filename':'sample.silk'
   },body:new Uint8Array(bytes)});
   if(upload.status!==201)throw Error('SILK upload HTTP '+upload.status);
   const asset=await upload.json();
   const send=await fetch('/api/messages',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({
    requestId,text:'Synthetic SILK playback',attachments:[{assetId:asset.assetId,revision:asset.revision}]
   })});
   if(send.status!==202)throw Error('SILK message HTTP '+send.status);
   return asset;
  },{threadId:state.threadId,requestId,bytes:[...original]});
  const settled=await stateWhen(page,s=>!s.isRunning&&s.messages.some(m=>m.role==='user'&&m.requestId===requestId));
  const message=settled.messages.find(m=>m.role==='user'&&m.requestId===requestId);
  const path='/api/media/'+message.id+'/'+asset.assetId+'/'+asset.revision,preview=path+'?preview=voice';
  const read=await page.evaluate(async({path,preview})=>{
   const audio=await fetch(preview),download=await fetch(path);
   const foreign=await fetch(preview.replace(/^\/api\/media\/[^/]+/,'/api/media/unrelated-message'));
   const extraQuery=await fetch(preview+'&extra=1');
   return {previewStatus:audio.status,mime:audio.headers.get('content-type'),downloadStatus:download.status,bytes:[...new Uint8Array(await download.arrayBuffer())],foreign:foreign.status,extraQuery:extraQuery.status};
  },{path,preview});
  assert.equal(read.previewStatus,200,'voice preview must authenticate in the desktop main frame');
  assert.equal(read.mime,'audio/wav');
  assert.equal(read.downloadStatus,200);
  assert.deepEqual(Buffer.from(read.bytes),original);
  assert.equal(read.foreign,409);
  assert.equal(read.extraQuery,400);
  assert.equal((await fetch(new URL(preview,page.url()))).status,401);
  await page.reload();
  await page.locator('.message-attachment').scrollIntoViewIfNeeded();
  const audio=page.locator('audio[aria-label="语音附件 1"]');
  await audio.evaluate(async node=>{node.muted=true;await node.play();});
  await page.waitForFunction(()=>{const node=document.querySelector('audio[aria-label="语音附件 1"]');return node?.ended&&node.duration>0;});
 }finally{await quit(instance,root);}
});

test('daily desktop automatically receives website credentials, applies by normal stop, delivers both roles and preserves history on disconnect',{skip:!bundle,timeout:120000},async t=>{
 const {createServer}=await import('node:http'),{createHash,randomBytes}=await import('node:crypto');
 const origins=JSON.parse(readFileSync(join(bundle,'Contents/Resources/desktop-manifest.json'))).account;
 assert.ok(origins,'this acceptance requires an account-configured preparation candidate');
 for(const value of Object.values(origins))assert.equal(new URL(value).hostname,'127.0.0.1');
 const root=profile(false);writeFileSync(join(root,'fixture-control.json'),JSON.stringify({loggedIn:false,deepseekSmoke:true}));
 writeFileSync(join(root,'desktop-feature-tour-v1.seen'),'');
 const config={main:{model:'gpt-6.1-terra',effort:'high'},worker:{model:'gpt-6.1-terra',effort:'medium'}};
 let balance=200,code,challenge,redirect,consumed=false,exchanges=0,configReads=0,turnCredentialRequests=0;
 const gateway=createServer((req,res)=>{
  res.setHeader('Content-Type','application/json');
  if(req.url==='/api/status'){assert.equal(req.headers.authorization,undefined);res.end(JSON.stringify({success:true,data:{quota_per_unit:100,quota_display_type:'CUSTOM',custom_currency_symbol:'积分',custom_currency_exchange_rate:1}}));return;}
  if(req.url==='/v1/models'){assert.equal(req.headers.authorization,'Bearer synthetic-website-model-token');res.end(JSON.stringify({data:[]}));return;} // Voice availability has its own lookup.
  if(req.url==='/api/homer/turn/credentials'){
   assert.equal(req.method,'POST');assert.equal(req.headers.authorization,'Bearer synthetic-website-model-token');turnCredentialRequests++;
   const expiresAt=Math.floor(Date.now()/1000)+3600;
   res.end(JSON.stringify({ttlSeconds:3600,expiresAt,iceServers:[{urls:['turn:127.0.0.1:3478?transport=udp'],username:expiresAt+':'+ 'a'.repeat(32),credential:Buffer.alloc(20,1).toString('base64')}]}));return;
  }
  assert.equal(req.url,'/api/usage/token/');assert.equal(req.headers.authorization,'Bearer synthetic-website-model-token');
  res.end(JSON.stringify({code:true,data:{total_available:balance,total_used:50,unlimited_quota:false,expires_at:0,user_quota:{total_available:900000,total_used:999999}}}));
 });
 const website=createServer((req,res)=>{void(async()=>{
  res.setHeader('Content-Type','application/json');
  if(req.url==='/api/homer/v1/config'){configReads++;assert.equal(req.headers.authorization,undefined);assert.equal(req.headers['x-homer-config-version'],'2');res.end(JSON.stringify(config));return;}
  if(req.url.startsWith('/homer?')){
   const u=new URL(req.url,origins.websiteOrigin);assert.equal([...u.searchParams].length,6);assert.equal(u.searchParams.get('client_id'),'homer-desktop');
   redirect=u.searchParams.get('redirect_uri');challenge=u.searchParams.get('code_challenge');code=randomBytes(32).toString('base64url');
   assert.equal((await fetch(redirect+'?code='+code+'&state='+u.searchParams.get('state'))).status,200);res.end('{}');return;
  }
  assert.equal(req.url,'/api/homer/v1/token');assert.equal(req.method,'POST');let body='';for await(const bytes of req)body+=bytes;
  const value=JSON.parse(body);assert.equal(consumed,false);assert.equal(value.code,code);assert.equal(value.redirectUri,redirect);assert.equal(createHash('sha256').update(value.codeVerifier).digest('base64url'),challenge);consumed=true;exchanges++;
  res.end(JSON.stringify({subject:'fixture_user_a',modelToken:'synthetic-website-model-token',config}));
 })().catch(()=>{res.statusCode=500;res.end('{}');});});
 const listen=(server,origin)=>new Promise((accept,reject)=>{server.once('error',reject);server.listen(Number(new URL(origin).port),'127.0.0.1',accept);});
 const close=server=>new Promise(resolve=>{server.closeAllConnections();server.close(resolve);});
 let app;
 try{
  await listen(gateway,origins.gatewayOrigin);await listen(website,origins.websiteOrigin);
  app=await launch(root,true);
  await stateWhen(app.page,s=>s.upgrade.code==='desktop_account_required');
  assert.equal(existsSync(join(root,'fixture-models.jsonl')),false,'unconnected install must not initialize a model');
  // Replace OS browser dispatch only; the real native listener, exchange and file store run.
  await app.instance.evaluate(({shell},origin)=>{shell.openExternal=async raw=>{const url=new URL(raw);if(url.origin!==origin)throw Error('unexpected_external');const r=await fetch(url);if(!r.ok)throw Error('browser_fixture_failed');};},origins.websiteOrigin);
  await app.page.getByRole('button',{name:'设置',exact:true}).click();
  await app.page.getByRole('button',{name:'登录',exact:true}).click();
  await accountWhen(app.page,s=>s.connection==='website'&&s.needsRestart&&!s.pending);
  assert.equal(exchanges,1);assert.equal(await app.page.locator('input').count(),0);
  assert.equal(await app.page.evaluate(async()=>JSON.stringify(await window.homerDesktopAccount.state()).includes('synthetic-website-model-token')),false);
  const restart=async()=>{
   await app.instance.evaluate(({dialog,app})=>{dialog.showMessageBox=async()=>({response:1});app.relaunch=()=>{};});
   const stopped=app.instance.waitForEvent('close',{timeout:25000});await app.page.getByRole('button',{name:'重启并应用',exact:true}).click();await stopped;
   for(const file of ['codex/desktop-owner.json','runtime/cli.lock','runtime/gateway/cli.lock'])assert.equal(existsSync(join(root,file)),false);
  };
  await restart();app=undefined;app=await launch(root,true);
  await stateWhen(app.page,s=>s.upgrade.phase==='running'&&!s.isRunning);
  const first=await app.page.evaluate(async()=>(await(await fetch('/api/history/state')).json()));
  assert.equal(existsSync(join(root,'fixture-models.jsonl')),false,'connected fresh profile stays idle until the first user message');
  writeFileSync(join(root,'workspace/synthetic.md'),'Synthetic website-connected material');
  await app.page.locator('[contenteditable=true]').fill('dispatch-synthetic');await app.page.locator('.send-button').click();
  const delivered=await stateWhen(app.page,s=>s.artifacts?.some(file=>file.title==='hello.md'));
  const file=delivered.artifacts.find(file=>file.title==='hello.md');
  const downloaded=await readAttachment(app.page,file);
  assert.deepEqual(downloaded,{status:200,text:'DeepSeek Worker 已运行（离线合成）',sha256:file.sha256});
  const observed=readFileSync(join(root,'fixture-models.jsonl'),'utf8').trim().split('\n').map(JSON.parse);
  for(const worker of [false,true])assert.ok(observed.some(v=>v.worker===worker&&v.model==='gpt-6.1-terra'&&v.effort===(worker?'medium':'high')&&v.serviceTier===null&&v.provider.base_url===origins.gatewayOrigin+'/v1'&&v.keyPresent));
  assert.equal(configReads,1,'startup checks once; Worker work and notices do not fetch config');
  assert.ok(turnCredentialRequests>0,'mobile keeps its isolated credential startup path');
  const savedBefore=readFileSync(join(root,'runtime-config.json'),'utf8');
  assert.deepEqual(Object.keys(JSON.parse(savedBefore)).sort(),['subject','token']);
  await stateWhen(app.page,s=>!s.isRunning);
  // Advance only this isolated Electron owner's clock, without product test flags.
  await app.instance.evaluate(()=>{const later=performance.now()+3600001;Object.defineProperty(performance,'now',{configurable:true,value:()=>later});});
  await app.page.locator('[contenteditable=true]').fill('synthetic-config-cadence');await app.page.locator('.send-button').click();
  await stateWhen(app.page,s=>!s.isRunning&&s.messages.some(m=>m.text==='synthetic-config-cadence'));
  await app.page.locator('[contenteditable=true]').fill('synthetic-config-no-repeat');await app.page.locator('.send-button').click();
  await stateWhen(app.page,s=>!s.isRunning&&s.messages.some(m=>m.text==='synthetic-config-no-repeat'));
  assert.equal(configReads,1,'messages never refresh the startup selection');assert.equal(readFileSync(join(root,'runtime-config.json'),'utf8'),savedBefore,'unchanged config never rewrites credentials');
  assert.equal((await app.page.evaluate(()=>window.homerDesktopAccount.state())).needsRestart,false);
  await app.page.getByRole('button',{name:'设置',exact:true}).click();
  assert.deepEqual((await app.page.locator('.desktop-settings-nav [role=tab]').allTextContents()).map(text=>text.trim()),['账号','本机权限','快捷批注','电源与唤醒','移动设备','连接聊天应用','关于']);
  const credits=app.page.getByRole('region',{name:'可用积分'});
  const [initialBalance,refreshedBalance]=await app.page.evaluate(()=>[2,7].map(balance=>balance.toLocaleString(undefined,{minimumFractionDigits:2,maximumFractionDigits:2})+' 积分'));
  await credits.getByText(initialBalance,{exact:true}).waitFor();
  await app.page.getByRole('button',{name:'关闭设置',exact:true}).click();balance=700;
  await app.page.locator('[contenteditable=true]').fill('synthetic-wallet-refresh');await app.page.locator('.send-button').click();
  await stateWhen(app.page,s=>!s.isRunning&&s.messages.some(m=>m.role==='assistant'&&m.status==='completed'&&m.finalAnswers?.some(part=>part.text.includes('隔离测试答复')))&&s.messages.some(m=>m.text==='synthetic-wallet-refresh'));
  await app.page.getByRole('button',{name:'设置',exact:true}).click();
  await credits.getByText(refreshedBalance,{exact:true}).waitFor();
  for(const width of [390,1440]){
   await app.instance.evaluate(({BrowserWindow},width)=>BrowserWindow.getAllWindows()[0].setContentSize(width,780),width);
   await app.page.waitForTimeout(100);assert.equal(await app.page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false);
   await app.page.screenshot({path:join(root,'website-account-'+width+'.png')});
  }
  await app.page.getByRole('tab',{name:'本机权限',exact:true}).click();await app.page.getByRole('heading',{name:'辅助功能',exact:true}).waitFor();
  await app.page.getByRole('tab',{name:'账号',exact:true}).click();await credits.getByText(refreshedBalance,{exact:true}).waitFor();
  await app.instance.evaluate(({dialog,app})=>{dialog.showMessageBox=async()=>({response:1});app.relaunch=()=>{};});
  const stopped=app.instance.waitForEvent('close',{timeout:25000});await app.page.getByRole('button',{name:'退出登录',exact:true}).click();await stopped;app=undefined;
  const saved=JSON.parse(readFileSync(join(root,'runtime-config.json')));assert.equal(saved.token,undefined);assert.equal(saved.subject,'fixture_user_a');
  const turns=readFileSync(join(root,'fixture-models.jsonl'),'utf8');app=await launch(root,true);await stateWhen(app.page,s=>s.upgrade.code==='desktop_account_required');
  assert.equal(readFileSync(join(root,'fixture-models.jsonl'),'utf8'),turns,'disconnected restart must not replay initialization or work');
  const check=new DatabaseSync(join(root,'runtime/homer.sqlite'),{readOnly:true});try{assert.equal(check.prepare("SELECT value FROM meta WHERE key='mainThread'").get().value,first.threadId);assert.ok(check.prepare('SELECT count(*) n FROM runs').get().n>0);}finally{check.close();}
  t.diagnostic(JSON.stringify({synthetic:true,websiteExchange:exchanges,roles:['main','worker'],fileDelivered:true,restarted:true,historyPreserved:true,profile:root}));
 }finally{
  try{if(app)await quit(app.instance,root);}
  finally{await Promise.all([close(website),close(gateway)]);}
 }
});
