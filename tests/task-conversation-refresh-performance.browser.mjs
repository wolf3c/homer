import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {fixture} from './web-history-followup-fixture.mjs';
import {isolatedChrome} from './web-history-browser-cdp.mjs';
const mode=process.env.HOMER_TASK_REFRESH_VARIANT??'scoped', token='a'.repeat(64), pause=ms=>new Promise(done=>setTimeout(done,ms));
const rows=[];
const f=await fixture(125,'after',false,false,token,{traceId:()=>undefined,priority:state=>state.conversationView===4,record:(event,fields)=>rows.push({event,...fields})});
const browser=await isolatedChrome(process.env.HOMER_BROWSER_EVIDENCE,{mockKeychain:true});
const p=await browser.page(f.server.url,1440);
const report={mode};
try{
 await p.command('Page.addScriptToEvaluateOnNewDocument',{source:`(()=>{
  window.__taskRefreshDispatchMs=[];
  const dispatch=EventTarget.prototype.dispatchEvent;
  EventTarget.prototype.dispatchEvent=function(event){
   if(event.type!=='state'||typeof event.data!=='string')return dispatch.call(this,event);
   const start=performance.now();
   try{return dispatch.call(this,event);}
   finally{window.__taskRefreshDispatchMs.push(performance.now()-start);}
  };
 })()`});
 await p.command('Network.enable');
 await p.command('Network.setExtraHTTPHeaders',{headers:{'X-Homer-Desktop-Access':token}});
 f.store.setMeta('mainAgentId','main:synthetic');
 const threadId='synthetic-history';
 const task=f.tasks.createTask({agentId:'main:synthetic',threadId,sourceRequestId:'request-124'},
   {operationId:'perf-task',title:'合成测量',goal:'合成测量',workingDirectory:process.cwd()});
 f.store.db.prepare("UPDATE conversation_messages SET quote=? WHERE id='user-124'").run(
   JSON.stringify({taskReference:{taskId:task.taskId,version:1,title:'合成测量'}}));
 f.store.db.prepare("INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId) VALUES(?,'user-124')").run(task.taskId);
 const pageFn=f.bridge.history.page,summaryFn=f.bridge.taskOverview.summary;
 let pages=0,summaries=0;
 f.bridge.history.page=async request=>{if(request.request.taskId)pages++;return pageFn(request);};
 f.bridge.taskOverview.summary=async id=>{summaries++;return summaryFn(id);};
 const waitFor=selector=>p.until('!!document.querySelector('+JSON.stringify(selector)+')',7000);
 const click=async selector=>{
  await waitFor(selector);
  const box=await p.evaluate(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});el.scrollIntoView({block:'nearest'});const b=el.getBoundingClientRect();return {x:b.x+b.width/2,y:b.y+b.height/2}})()`);
  for(const type of ['mousePressed','mouseReleased'])await p.command('Input.dispatchMouseEvent',{type,button:'left',clickCount:1,...box});
 };
 await p.navigate();
 await waitFor('.preview-main-panel [contenteditable=true]');
 if(!await p.evaluate(()=>document.querySelector('#task-status-trigger').getAttribute('aria-expanded')==='true'))await click('#task-status-trigger');
 await click('[data-todo-id="'+task.taskId+'"] [data-slot="task-status-row"]');
 await waitFor('#task-message-user-124');
 const nodeId='node-123', key='publicMainNode:v1:'+nodeId, node=JSON.parse(f.store.meta(key));
 node.state='working';node.status='running';delete node.final;delete node.endEventId;
 f.store.db.prepare("UPDATE conversation_messages SET status='running',text='' WHERE id='reply-123'").run();
 f.store.setMeta(key,JSON.stringify(node));
 const event={turnId:'turn-123',itemId:'measure',phase:'final_answer',completed:false};
 const append=delta=>f.store.transaction(()=>{f.processes.agent(nodeId,{...event,deltas:[delta]});f.history.append('reply-123',delta);});
 append('合成测量流');
 await pause(650);
 const start={pages,summaries,rows:rows.length};
 await p.evaluate(()=>{window.__taskRefreshDispatchMs.length=0;});
 const cpu=await p.command('Performance.enable').then(()=>p.command('Performance.getMetrics'));
 const started=performance.now();
 for(let i=0;i<24;i++){
  append('字'+i);
  await pause(185);
 }
 await pause(700);
 const endCpu=await p.command('Performance.getMetrics');
 const tasks=value=>value.metrics.find(row=>row.name==='TaskDuration')?.value;
 const window=rows.slice(start.rows), frames=window.filter(r=>r.event==='browser_frame'),taskReads=window.filter(r=>r.event==='browser_task_read');
 const states=window.filter(r=>r.event==='sse_state');
 const median=ns=>ns.length?ns.sort((a,b)=>a-b)[Math.floor(ns.length/2)]:null;
 const count=rows.length;
 await pause(450);
 Object.assign(report,{elapsedMs:performance.now()-started-450,taskPages:pages-start.pages,taskSummaries:summaries-start.summaries,
  rendererTaskMs:(tasks(endCpu)-tasks(cpu))*1000,stateFrames:states.length,browserFrames:frames.length,
  acceptedFrames:frames.filter(r=>Number.isFinite(r.adoptedMs)).length,
  gatewaySerializeMedianMs:median(states.map(r=>r.serializedMs-r.serializeStartedMs)),
  gatewayWriteMedianMs:median(states.map(r=>r.writtenMs-r.serializedMs)),
  rendererDispatchMedianMs:median(await p.evaluate(()=>window.__taskRefreshDispatchMs)),
  receiveToFrameMedianMs:median(frames.map(r=>r.frameMs-r.receiveMs)),
  taskDiagnosticRows:taskReads.length,
  browserDiagnosticBytes:Buffer.byteLength([...frames,...taskReads].map(r=>JSON.stringify(r)+'\n').join('')),
  idleRows:rows.length-count, lastTextVisible:await p.evaluate(()=>document.body.innerText.includes('字23'))});
 assert.equal(report.lastTextVisible,true);
 assert.equal(report.idleRows,0);
 if(mode==='scoped'){assert.equal(report.taskPages,0);assert.equal(report.taskSummaries,0);}
 if(mode!=='baseline'){
  assert.ok(report.acceptedFrames>0&&report.acceptedFrames<report.stateFrames);
  assert.ok(frames.every(row=>row.receiveMs<=row.adoptedMs&&row.adoptedMs<=row.frameMs));
  const readState=f.bridge.history.state,previousRows=rows.length;
  f.bridge.history.state=async()=>({...await readState(),conversationView:4});
  f.server.publish();
  await p.until(()=>document.querySelector('.upgrade-banner button')?.textContent==='刷新界面',7000);
  await pause(450);
  const rejected=rows.slice(previousRows).filter(row=>row.event==='sse_state');
  assert.ok(rejected.length>0);
  assert.ok(rejected.every(state=>!rows.some(row=>row.event==='browser_frame'&&row.sequence===state.sequence)));
  assert.doesNotMatch(JSON.stringify(rows),/node-123|字23|合成测量/);
  report.rejectedFrames=rejected.length;
 }
}catch(error){
 report.browserErrors=p.errors;report.requests=p.requests.slice(-30);report.taskStatus=await p.evaluate(()=>({trigger:document.querySelector('#task-status-trigger')?.outerHTML,panel:document.querySelector('#task-status-panel')?.innerText}));report.browserText=(await p.evaluate(()=>document.body.innerText)).slice(0,1600);throw error;
}finally{
 await p.close();
 await f.close();
 const exit=await browser.close();
 report.chromeExit=exit;
 assert.equal(exit.code,0);assert.equal(exit.watchdog,false);assert.equal(exit.forced,false);
 writeFileSync(process.env.HOMER_BROWSER_EVIDENCE+'/measurement.json',JSON.stringify(report,null,2)+'\n');
}
