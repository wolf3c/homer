// Real fixed desktop gateway, real loopback HTTP; synthetic IPC host, no engine.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {copyFileSync,mkdirSync,mkdtempSync,readFileSync,rmSync,symlinkSync,writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {resolve,join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {PassThrough,Writable} from 'node:stream';
import {pinnedInventory} from '../scripts/pinned-build.mjs';
import {runDev} from '../scripts/dev.mjs';

test('desktop gateway authenticates Preview and privately supplies a fresh key on each launch',{timeout:60000},async t=>{
 const parent=resolve(process.env.HOMER_SYNTHETIC_ROOT??'.codex/scratch/open-source-web-boundary-20261102/gateway');mkdirSync(parent,{recursive:true});
 const directory=mkdtempSync(join(parent,'synthetic-')),buildDir=join(directory,'build');
 t.after(()=>rmSync(directory,{recursive:true,force:true}));
 symlinkSync(resolve('node_modules'),join(directory,'node_modules'),'junction');
 mkdirSync(buildDir);execFileSync(process.execPath,['node_modules/typescript/bin/tsc','-p','tsconfig.json','--outDir',join(buildDir,'dist')],{stdio:'pipe'});
 for(const name of ['prompts','assets','runtime','scripts'])mkdirSync(join(buildDir,name));
 copyFileSync('scripts/windows-security.mjs',join(buildDir,'scripts/windows-security.mjs'));
 writeFileSync(join(buildDir,'package.json'),'{"type":"module"}');writeFileSync(join(buildDir,'package-lock.json'),'{}');
 writeFileSync(join(buildDir,'dist/dev-host.js'),`
 import {sampleNodeWindow} from './node-diagnostic-window.js';
 let credentialPassedToHost=false;
 const state={threadId:'synthetic-gateway',messages:[],isRunning:false,activeMessageId:null,work:[],interactions:[],upgrade:{phase:'running'}};
 process.on('message',m=>{
  credentialPassedToHost ||= /desktopAccessToken|x-homer-desktop-access/i.test(JSON.stringify(m));
  if(m.kind==='init')process.send({kind:'ready',thread:state.threadId,stateInvalidationProtocol:1,webHistoryProtocol:3});
  if(m.kind==='performance_sample')void sampleNodeWindow(m.requestedMs,140).then(sample=>process.send({kind:'performance_sample_result',id:m.id,sample}));
  if(m.kind==='web'){
   let value={...state,credentialPassedToHost};
   if(['history.state','history.page','favorites.page'].includes(m.method))value.desktopHistory=m.desktopHistory===true;
   if(m.method==='preview.messageFile')value={filename:'预览.md',mime:'text/markdown',data:Buffer.from('# Preview').toString('base64'),sourceLine:'37:5',heading:'标题%23',sha256:'d'.repeat(64)};
   if(m.method==='preview.readPreviewOriginal'){
    const {path,resource}=m.input;
    if(path!=='/outside-workspace/demo.html')return process.send({kind:'web_result',id:m.id,error:'artifact_missing'});
    value={filename:resource??'demo.html',mime:resource?'text/css':'text/html',data:Buffer.from(resource?'h1{color:red}':'<h1>Agent Preview</h1>').toString('base64')};
   }
   if(m.method==='preview.messageFileInfo'||m.method==='preview.revealMessageFile')value={method:m.method,source:m.input};
   if(m.method==='preview.open')value={id:'synthetic-page',loading:true};
   if(m.method==='schedules.read')value={input:m.input,credentialPassedToHost};
   if(m.method==='media.checkDraft')value={available:true};
   if(m.method==='media.selectLocal'||m.method==='media.useLocalAnnotationImage')value={method:m.method,input:m.input};
   process.send({kind:'web_result',id:m.id,value,historyBoundary:m.method==='history.state'&&m.desktopHistory===true});
  }
  if(m.kind==='desktop_account')process.send({kind:'web_result',id:m.id,value:{account:'none',connected:false,phase:m.method}});
  if(m.kind==='stop')process.send({kind:'desktop_stopped',confirmed:true},()=>process.disconnect());
 });
 `);
 const digest=value=>createHash('sha256').update(JSON.stringify(value)).digest('hex');
 const files=pinnedInventory(buildDir),hash=digest(files),manifest=digest(files);
 writeFileSync(join(buildDir,'build-manifest.json'),JSON.stringify({sourceHash:hash,manifest,files}));
 const build={directory:buildDir,hash,manifest,version:'synthetic',thread:'synthetic-gateway',uiHash:'c'.repeat(64),schema:'synthetic',toolsHash:'synthetic',boundary:'synthetic-gateway-access',config:{runtime:join(directory,'runtime'),appData:directory}};
 let previous;
 for(let i=0;i<2;i++){
  const input=new PassThrough();let text='',ready;
  const urlEvent=new Promise(r=>{ready=r;});
  const output=new Writable({write(chunk,_encoding,done){text+=String(chunk);done();}});
  let account, sample;
  const sampleResults=new Map();
  const done=runDev({root:buildDir,input,output,fixedBuild:build,webPort:0,desktop:{
   bindAccount:callback=>{account=callback;},bindPerformanceSample:callback=>{sample=callback;},
   onEvent:event=>{if(event.kind==='url')ready(event);else if(event.kind==='performance_sample_result')sampleResults.set(event.id,event.sample);}
  }});
  let timer;
  try{
   const event=await Promise.race([urlEvent,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('synthetic_desktop_gateway_timeout: '+text)),15000);})]);clearTimeout(timer);
   assert.equal(typeof event.desktopAccessToken==='string'&&/^[a-f0-9]{64}$/.test(event.desktopAccessToken),true,'private desktop credential format');assert.equal(event.url.includes(event.desktopAccessToken),false);
   const request=async key=>{const response=await fetch(event.url+'/api/history/state',{headers:{Connection:'close',...(key?{'X-Homer-Desktop-Access':key}:{})}});const value=await response.json();return {status:response.status,value};};
   assert.equal((await request()).status,401);
   if(previous){assert.equal(previous===event.desktopAccessToken,false,'desktop credential must change between launches');assert.equal((await request(previous)).status,401);}
   const authenticated=await request(event.desktopAccessToken);assert.equal(authenticated.status,200);assert.equal(authenticated.value.credentialPassedToHost,false);
   assert.equal(authenticated.value.desktopHistory,true);
   const headers={'X-Homer-Desktop-Access':event.desktopAccessToken};
   for(const [path,body] of [
    ['/api/history/page',{readEpoch:'synthetic',request:{}}],
    ['/api/favorites/page',{threadId:'synthetic-gateway',readEpoch:'synthetic'}],
   ]){
    const response=await fetch(event.url+path,{method:'POST',headers:{...headers,Origin:event.url,'Content-Type':'application/json'},body:JSON.stringify(body)});
    assert.equal(response.status,200);
    assert.equal((await response.json()).desktopHistory,true);
   }
   const stream=await fetch(event.url+'/api/history/events',{headers});
   assert.equal(stream.headers.get('X-Homer-Performance-Trace'),'1');
   const reader=stream.body.pipeThrough(new TextDecoderStream()).getReader();let frame='';
   try{while(!frame.includes('\n\n')){const next=await reader.read();assert.equal(next.done,false);frame+=next.value;}}
   finally{await reader.cancel();}
   assert.match(frame,/^trace: 1$/m);
   const sequence=Number(frame.match(/^id: (\d+)$/m)?.[1]);assert.ok(sequence>0);
   const diagnostics=(credentials,origin,sample,taskReads)=>fetch(event.url+'/api/history/diagnostics',{method:'POST',
    headers:{...credentials,Origin:origin,'Content-Type':'application/json'},body:JSON.stringify({frames:[sample],taskReads,dropped:0})});
   const timeOrigin=Date.now();
   assert.equal((await diagnostics({},event.url,[sequence,timeOrigin,2,6])).status,401);
   assert.equal((await diagnostics(headers,'http://127.0.0.1:1',[sequence,timeOrigin,2,6])).status,403);
   assert.equal((await diagnostics(headers,event.url,[sequence,timeOrigin,2,'PRIVATE-BROWSER-CONTENT'])).status,400);
   const taskRead=[timeOrigin,1,'refresh',1,10,2,11,4,7,'superseded'];
   assert.equal((await diagnostics(headers,event.url,[sequence,timeOrigin,2,6,7])).status,400);
   assert.equal((await diagnostics(headers,event.url,[sequence,timeOrigin,2,6,3],[[...taskRead.slice(0,9),'PRIVATE-BROWSER-CONTENT']])).status,400);
   assert.equal((await diagnostics(headers,event.url,[sequence,timeOrigin,2,6,3],[taskRead])).status,204);
   let log='',record;
   for(let attempt=0;attempt<50&&!record;attempt++){
    await delay(25);
    try{log=readFileSync(join(directory,'runtime/gateway/performance.log'),'utf8');}catch{continue;}
    record=log.trim().split('\n').map(line=>JSON.parse(line)).find(row=>row.event==='browser_frame'&&row.timeOrigin===timeOrigin);
   }
   assert.equal(record?.sequence,sequence);
   assert.equal(record?.adoptedMs,3);
   const rows=log.trim().split('\n').map(line=>JSON.parse(line));
   assert.ok(rows.some(row=>row.event==='browser_task_read'&&row.timeOrigin===timeOrigin&&row.round===1&&row.result==='superseded'));
   const sse=rows.find(row=>row.event==='sse_state'&&row.session===record.session&&row.sequence===sequence);
   assert.ok(sse?.refreshId);
   assert.ok(rows.some(row=>row.event==='state_refresh'&&row.id===sse.refreshId&&row.phase==='dispatch'));
   assert.doesNotMatch(log,/PRIVATE-BROWSER-CONTENT|synthetic-gateway|desktopAccessToken/);
   if(i===0){
    const now=()=>Number(process.hrtime.bigint()/1_000_000n);
    const requestedMs=now();
    sample({id:1,target:'host',requestedMs});
    sample({id:2,target:'gateway',requestedMs});
    assert.equal(sampleResults.has(2),true);
    assert.equal(sampleResults.get(2),undefined);
    for(let attempt=0;attempt<80&&!sampleResults.has(1);attempt++)await delay(25);
    const measured=sampleResults.get(1);
    assert.ok(measured?.pid>0&&measured.pid!==process.pid);
    assert.ok(measured.startedMs>=requestedMs&&measured.endedMs>=measured.startedMs+125);
    sample({id:3,target:'host',requestedMs:now()-2_001});
    for(let attempt=0;attempt<80&&!sampleResults.has(3);attempt++)await delay(25);
    assert.equal(sampleResults.has(3),true);
    assert.equal(sampleResults.get(3),undefined);
    sample({id:4,target:'gateway',requestedMs:now()-2_001});
    for(let attempt=0;attempt<80&&!sampleResults.has(4);attempt++)await delay(25);
    assert.equal(sampleResults.has(4),true);
    assert.equal(sampleResults.get(4),undefined);
    let samples=[];
    for(let attempt=0;attempt<80&&samples.length<3;attempt++){
     await delay(25);
     samples=readFileSync(join(directory,'runtime/gateway/performance.log'),'utf8').trim().split('\n')
      .map(line=>JSON.parse(line)).filter(row=>row.event==='node_window');
    }
    assert.deepEqual(samples.map(row=>[row.id,row.target,row.generation,row.result]),[
     [1,'host',1,'measured'],[3,'host',1,'missing'],[4,'gateway',0,'missing']
    ]);
   }
   const post=path=>fetch(event.url+path,{method:'POST',headers:{Connection:'close',Origin:event.url,'Content-Type':'application/json','X-Homer-Desktop-Access':event.desktopAccessToken},body:'{}'});
   const file=await post('/api/preview/message-file');
   assert.equal(file.status,200);assert.equal(file.headers.get('Content-Type'),'text/markdown');assert.match(file.headers.get('Content-Disposition'),/%E9%A2%84%E8%A7%88\.md/);assert.equal(await file.text(),'# Preview');
   assert.equal(decodeURIComponent(file.headers.get('X-Homer-Heading')),'标题%23');
   assert.equal(file.headers.get('X-Homer-Source-Line'),'37:5');assert.equal(file.headers.get('X-Homer-Artifact-Hash'),'d'.repeat(64));
   for(const operation of ['info','reveal']){
    const result=await post('/api/preview/message-file/'+operation);
    assert.equal(result.status,200);assert.deepEqual(await result.json(),{source:{},method:operation==='reveal'?'preview.revealMessageFile':'preview.messageFileInfo'});
   }
   for(const [path,method] of [['/api/uploads/local','media.selectLocal'],['/api/uploads/local-image','media.useLocalAnnotationImage']]){
    const result=await post(path);
    assert.equal(result.status,201);
    assert.deepEqual(await result.json(),{method,input:{}});
   }
   const checked=await post('/api/uploads/check');
   assert.equal(checked.status,200);assert.deepEqual(await checked.json(),{available:true});
   const page=await post('/api/preview/open');
   assert.equal(page.status,200);assert.deepEqual(await page.json(),{id:'synthetic-page',loading:true});
   const agentFile=(path,resource,authorized=true)=>fetch(event.url+'/api/preview/agent-file',{method:'POST',headers:{Connection:'close',Origin:event.url,'Content-Type':'application/json',...(authorized?{'X-Homer-Desktop-Access':event.desktopAccessToken}:{})},body:JSON.stringify({path,resource})});
   const agentPath='/outside-workspace/demo.html';
   assert.equal((await agentFile(agentPath,undefined,false)).status,401);
   const html=await agentFile(agentPath);
   assert.equal(html.status,200);assert.equal(html.headers.get('Content-Type'),'text/html');assert.equal(await html.text(),'<h1>Agent Preview</h1>');
   const css=await agentFile(agentPath,'style.css');
   assert.equal(css.status,200);assert.equal(css.headers.get('Content-Type'),'text/css');assert.equal(await css.text(),'h1{color:red}');
   const missing=await agentFile('/outside-workspace/missing.html');
   assert.equal(missing.status,409);assert.deepEqual(await missing.json(),{error:'artifact_missing'});
   const schedule={view:'list',readEpoch:'fixture'};
   const readSchedules=key=>fetch(event.url+'/api/schedules/read',{method:'POST',headers:{Origin:event.url,'Content-Type':'application/json',...(key?{'X-Homer-Desktop-Access':key}:{})},body:JSON.stringify(schedule)});
   assert.equal((await readSchedules()).status,401);
   const schedules=await readSchedules(event.desktopAccessToken);
   assert.equal(schedules.status,200);assert.deepEqual(await schedules.json(),{input:schedule,credentialPassedToHost:false});
   for(const action of ['state','connect','cancel'])assert.deepEqual(await account(action),{account:'none',connected:false,phase:action});
   await assert.rejects(()=>account('logout'),/desktop_account_unavailable/);
   assert.equal(text.includes(event.desktopAccessToken),false);previous=event.desktopAccessToken;
  }finally{clearTimeout(timer);input.write('/quit\n');assert.equal((await done).stoppedConfirmed,true,text);input.destroy();output.destroy();}
 }
});
