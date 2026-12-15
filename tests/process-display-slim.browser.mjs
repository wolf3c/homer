// Real bundled UI + synthetic HTTP/SSE; no engine, account or external calls.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {composerFixture} from './fixtures/composer-browser-server.mjs';
import {openBrowser} from './helpers/image-zoom-browser.mjs';
const destination=resolve(process.env.HOMER_BROWSER_EVIDENCE),webDir=resolve(process.env.HOMER_COMPONENT_BUILD);mkdirSync(destination,{recursive:true});
const decisions=[];let state;
const pageReads=[];
const fixture=await composerFixture({webDir,beforeDir:webDir,branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-256.png'),historyPage:({body,json,revision})=>{
 const messages=[older,historyReply,...state.messages];
 const {around,limit,taskId}=body.request;
 if(taskId)return json({protocol:3,threadId:older.threadId,revision,messages:[],units:[],before:null,after:null,artifacts:[],scope:{taskId,range:'synthetic-task-range',tail:'synthetic-task-tail'}});
 if(limit===undefined)pageReads.push(around);
 if(!messages.some(message=>message.id===around))return json({error:'history_message_not_found'},404);
 json({protocol:3,threadId:older.threadId,revision,messages,units:messages.map(m=>m.id),before:null,after:null,artifacts:state.artifacts});
},interaction:({body,json})=>{
 decisions.push(body);state={...state,interactions:[],acceptedRequestIds:[body.requestId],messages:[...state.messages,{id:'decision',threadId:'composer-review',role:'user',text:'拒绝本次操作',status:'completed',createdAt:1700000005000,interaction:{id:'approval',kind:'authorization',title:'合成操作审批',scope:'仅隔离测试',answers:[{text:'你已拒绝本次操作'}]}}]};fixture.reset(state);json({ok:true});
}});
const chrome=await openBrowser(destination,{mockKeychain:true}),checks=[];let failure,exit;
const worker={id:'worker',taskId:'task',title:'合成 Worker',pendingUser:0,pendingMain:0,pendingUsers:[],run:{id:'run',taskId:'task',workerId:'worker',version:1,epoch:1,threadId:'worker-thread',turnId:'worker-turn',status:'running',phase:'executing',createdAt:1700000000000,startedAt:1700000001000,endedAt:null}};
const task={id:'task',title:'合成精简事项',goal:'保留原文与审批',notes:'',headVersion:1,revision:1,state:'open',controlState:'normal',historyState:'visible',workers:[worker]};
const noWorkers={...task,id:'no-workers',title:'没有 Worker 的长事项标题，验证省略时引用按钮仍保持独立位置和完整名称',workers:[]};
const deepTask={...task,id:'deep',title:'未加载的已归档事项',historyState:'archived',creationOrder:24,workers:[]};
const delivery=(label,status,revision=1)=>({id:'worker-message-progress',kind:'tool',category:'host',toolName:'worker_message',seq:11,revision,status,label});
const processNode={id:'process',messageId:'reply',threadId:'composer-review',seq:1,revision:1,sourceKind:'user',sourceMessageIds:[],turnIds:['turn'],state:'working',status:'running',items:[...['running','completed','failed','declined','interrupted','unknown','blocked'].map((status,i)=>({id:'tool-'+i,kind:'tool',seq:i+1,revision:1,status,label:'PRIVATE_TOOL',content:{input:{state:'recorded',value:'PRIVATE_INPUT'},output:{state:'recorded',value:'PRIVATE_OUTPUT'}}})),{id:'progress',kind:'commentary',seq:8,revision:1,phase:'commentary',text:'PRIVATE_PROGRESS'},{id:'event',kind:'workerEvent',seq:10,revision:1,eventKey:'receipt',event:{eventKind:'reply_received',title:'合成精简事项',bodySource:'reply',body:'Worker 原始反馈预览'}},delivery('正在发送协作消息','running')]};
const finalAnswer={id:'final',revision:1,turnId:'turn',itemId:'final',text:'正式正文与事项标题保持。',completed:true};
const message={id:'reply',threadId:'composer-review',role:'assistant',text:'',finalAnswers:[finalAnswer],status:'running',createdAt:1700000000000,process:processNode,associatedTasks:[{taskId:'task',title:'合成精简事项'}]};
const silent={...message,id:'silent',finalAnswers:undefined,createdAt:1699900000000,taskSources:[],process:{...processNode,id:'silent',messageId:'silent',items:[
 {id:'delegation',kind:'workerEvent',seq:1,revision:1,eventKey:'delegate',event:{eventKind:'delegated',title:'隐藏的交办标题',bodySource:'description',body:'隐藏的交办原文'}},
 {id:'legacy',kind:'worker',seq:2,revision:1,label:'旧后台工作记录'},
 delivery('协作消息送达待核实','blocked'),
]}};
const older={...silent,id:'older',status:'completed',createdAt:1699800000000,process:{...silent.process,id:'older',messageId:'older',state:'worked',status:'completed'}};
const historyReply={...older,id:'history-reply',text:'补充要求尚未确认，需核对方案。',createdAt:1699800001000,
 process:{...older.process,id:'history-reply',messageId:'history-reply',details:'unloaded',items:[
  {id:'delivery-failed',seq:1,revision:2,kind:'tool',label:'协作消息发送失败',status:'failed'},
 ]}};
const silentDiagnostics=['legacy-diagnostic-one','legacy-diagnostic-two'].map(id=>({...older,id,audience:'internal',taskSourceUnresolved:true,
 process:{...older.process,id,messageId:id,sourceKind:'worker',endEventId:'turn:turn:terminal:completed',items:[delivery('已排入 Worker 下一轮','completed')]}}));
const failed={...message,id:'failed',finalAnswers:undefined,status:'completed',taskSources:[],taskSourceUnresolved:true,process:{...processNode,id:'failed',messageId:'failed',state:'worked',status:'completed',items:[
 {id:'failure',kind:'workerEvent',seq:1,revision:1,eventKey:'failure',event:{eventKind:'start_failed',title:'核对合成附件',bodySource:'error',body:'认证失败，请检查模型连接。'}},
]}};
const quoted={id:'quoted',threadId:message.threadId,role:'user',text:'核对旧记录的位置',status:'completed',createdAt:1700000003000,taskReference:{taskId:deepTask.id,version:1,title:deepTask.title},quotes:[{messageId:older.id,text:'旧版摘录'}]};
const artifact={id:'file',title:'合成成果.txt',messageId:message.id};
try{
 for(const width of [1080,390]){
  const context=await chrome.browser.newContext({viewport:{width,height:1000},hasTouch:width===390}),page=await context.newPage(),errors=[],requests=[];
  page.setDefaultTimeout(10000);page.on('pageerror',e=>{errors.push(String(e));console.error(e);});page.on('console',e=>{if(e.type()==='error')errors.push(e.text());});page.on('request',r=>{if(new URL(r.url()).pathname.startsWith('/api/'))requests.push(new URL(r.url()).pathname);});
  const failedResponses=[];
  page.on('response',r=>{if(r.status()>=400)failedResponses.push(r.status()+' '+new URL(r.url()).pathname);});
  await page.route('**/api/tasks',route=>route.fulfill({json:{tasks:[task,noWorkers]}}));
  await page.route('**/api/tasks/list/archived',route=>route.fulfill({json:{tasks:[]}}));
  for(const entry of [task,noWorkers,deepTask])await page.route('**/api/tasks/'+entry.id+'/summary',route=>
   route.fulfill({json:{taskId:entry.id,overview:entry,runs:[]}}));
  state={features:{draftUpload:true,taskOverview:true,taskReference:2,taskConversation:1},runningTaskIds:['task','off-page'],messages:[silent,message,...silentDiagnostics,failed,quoted],artifacts:[artifact],inactiveInteractions:[{id:'expired',kind:'authorization',state:'expired',processId:'failed',sourceRequestId:'old-request'}],interactions:[{id:'approval',kind:'authorization',runId:'run',question:'合成操作审批',reason:'确认原请求',approval:{title:'合成操作审批',scope:'仅隔离测试',details:'node synthetic-check.mjs'}}]};fixture.reset(state);
  await page.goto(fixture.url);await page.getByText('正式正文与事项标题保持。',{exact:true}).waitFor();assert.equal(new URL(page.url()).origin,new URL(fixture.url).origin);assert.ok(await page.title());assert.equal(await page.locator('vite-error-overlay').count(),0);
  assert.ok((await page.locator('.message-task-title').allTextContents()).includes('合成精简事项'));assert.doesNotMatch(await page.locator('body').innerText(),/PRIVATE_|当前对话 ·|过程耗时/);assert.equal(await page.locator('[data-tool-id]').count(),0);
  const hidden=page.locator('#message-silent');
  const rowHeight=(row=hidden)=>row.evaluate(node=>({anchor:node.getBoundingClientRect().height,row:node.parentElement.getBoundingClientRect().height}));
  assert.deepEqual(await rowHeight(),{anchor:0,row:0});
  for(const record of silentDiagnostics)assert.deepEqual(await rowHeight(page.locator('#message-'+record.id)),{anchor:0,row:0});
  assert.equal(await page.locator('.process-node,[data-worker-event],.process-workers').count(),0);
  assert.doesNotMatch(await page.locator('body').innerText(),/协作记录|回传预览|Worker 原始反馈预览|隐藏的交办|旧后台工作记录/);
  assert.ok(await page.getByText('核对合成附件 · 认证失败，请检查模型连接。',{exact:true}).isVisible());
  assert.equal(await page.getByText('部分任务来源尚未核实。',{exact:true}).count(),0);
  assert.ok(await page.getByText('原授权请求已失效，旧决定不能恢复此回调。可在原事项对话核对当前状态。',{exact:true}).isVisible());
  assert.ok(await page.getByRole('button',{name:'预览 合成成果.txt',exact:true}).isVisible());
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  assert.equal(await page.getByText('正在发送协作消息',{exact:true}).count(),0);
  assert.equal(await page.getByText('协作消息送达待核实',{exact:true}).count(),0);
  assert.equal(await page.getByText('已排入 Worker 下一轮',{exact:true}).count(),0);
  const focus=page.getByRole('button',{name:'拒绝本次操作',exact:true});
  await focus.focus();
  const finalText='正式正文与事项标题保持。已完成。';
  state={...state,messages:[{...silent,status:'completed',process:{...silent.process,state:'worked',status:'completed',revision:2}},{...message,finalAnswers:[{...finalAnswer,revision:2,text:finalText}],status:'completed',process:{...processNode,state:'worked',status:'completed',revision:2,items:[...processNode.items.slice(0,-1),delivery('已补充到 Worker 当前轮','completed',2)]}},failed,quoted]};
  fixture.reset(state);
  await page.getByText(finalText,{exact:true}).waitFor();
  assert.equal(await page.getByText('已补充到 Worker 当前轮',{exact:true}).count(),0);
  assert.equal(await page.getByText('正在发送协作消息',{exact:true}).count(),0);
  await page.locator('#message-reply').screenshot({path:join(destination,'worker-message-delivery-'+width+'.png'),animations:'disabled'});
  assert.deepEqual(await rowHeight(),{anchor:0,row:0});
  assert.ok(await focus.evaluate(node=>document.activeElement===node));
  await page.reload();
  await page.getByText(finalText,{exact:true}).waitFor();
  assert.equal(await page.getByText('已补充到 Worker 当前轮',{exact:true}).count(),0);
  assert.equal(await page.locator('#message-older').count(),0);
  await page.getByRole('link',{name:'查看引用 1 的原消息',exact:true}).press('Enter');
  await page.getByText('原消息已定位；原文暂无法准确定位，摘录与批注已保留。',{exact:true}).waitFor();
  assert.equal(pageReads.at(-1),older.id);
  await page.getByText(historyReply.text,{exact:true}).waitFor();
  assert.equal(await page.getByText('协作消息发送失败',{exact:true}).count(),0);
  assert.deepEqual(await rowHeight(page.locator('#message-older')),{anchor:0,row:0});
  assert.ok(await page.locator('.thread-viewport').evaluate(node=>document.activeElement===node));
  const workStatus=page.getByRole('button',{name:'工作状态，2 项事项运行中',exact:true});
  assert.equal(await workStatus.locator('.status-entry-count').textContent(),'2');
  const panel=page.locator('#task-status-panel');
  const setPanel=async open=>{
   if((await workStatus.getAttribute('aria-expanded')==='true')!==open)await workStatus.click();
   await panel.waitFor({state:open?'visible':'hidden'});
  };
  await setPanel(true);
  const taskRegion=page.locator('[data-todo-id="task"]');
  const row=taskRegion.locator('[data-slot="task-status-row"]');await row.waitFor();
  assert.equal(await row.locator('.status-task-title').innerText(),'合成精简事项');assert.ok(await row.getByRole('img',{name:'1 个 Worker'}).isVisible());assert.equal(await row.getAttribute('aria-pressed'),null);
  assert.equal(await taskRegion.locator('.status-full-title').count(),0);
  assert.equal(await row.getByRole('img',{name:'运行中'}).count(),1);
  const input=page.getByRole('textbox',{name:'给荷马发消息'});
  await setPanel(false);await input.fill('补上缺少的验证结果。');await setPanel(true);
  const ref=page.getByRole('button',{name:'引用事项：合成精简事项'});
  const noWorkerRow=page.locator('[data-todo-id="no-workers"]');
  const longRef=noWorkerRow.getByRole('button',{name:'引用事项：'+noWorkers.title});
  await longRef.focus();
  assert.equal(await noWorkerRow.locator('.status-task-workers').count(),0);
  assert.ok(await longRef.evaluate(button=>{
   const title=button.parentElement.querySelector('.status-task-title'),text=title.getBoundingClientRect(),control=button.getBoundingClientRect();
   return text.right<=control.left&&Math.abs(text.top+text.height/2-control.top-control.height/2)<=1&&getComputedStyle(title).textOverflow==='ellipsis';
  }));
  if(width!==390)await row.hover();
  await page.locator('#task-status-panel').screenshot({path:join(destination,'task-reference-list-'+width+'.png'),animations:'disabled'});
  if(width===390)await ref.tap();else{await ref.focus();await page.keyboard.press('Enter');}
  await page.getByRole('button',{name:'移除事项引用'}).waitFor();
  assert.ok(await input.evaluate(el=>el===document.activeElement));
  assert.equal(await input.innerText(),'补上缺少的验证结果。');
  if(await workStatus.getAttribute('aria-expanded')!=='true')await workStatus.click();
  if(width===390)await longRef.tap();else{await noWorkerRow.hover();await longRef.click();}
  await page.getByRole('button',{name:'移除事项引用：'+noWorkers.title}).waitFor();
  await page.locator('.composer-context').screenshot({path:join(destination,'task-reference-draft-'+width+'.png'),animations:'disabled'});
  await page.getByRole('button',{name:'发送消息',exact:true}).click();
  const sent=page.getByRole('button',{name:'查看引用事项：合成精简事项'});
  await sent.waitFor();
  assert.deepEqual(fixture.received.messages.at(-1)?.taskReferences,[task,noWorkers].map(({id,title})=>({taskId:id,version:1,title})));
  assert.equal('taskReference' in fixture.received.messages.at(-1),false);
  assert.equal(fixture.received.messages.at(-1)?.text,'补上缺少的验证结果。');
  await sent.click();
  const preview=page.locator('#canvas-panel');
  await preview.getByRole('tab',{name:task.title,exact:true}).waitFor();
  await page.screenshot({path:join(destination,'task-reference-preview-'+width+'.png'),animations:'disabled'});
  await preview.getByRole('button',{name:'收起预览'}).click();
  await preview.waitFor({state:'hidden'});
  const archivedReference=page.getByRole('button',{name:'查看引用事项：未加载的已归档事项'});
  await archivedReference.press('Enter');
  await preview.getByRole('tab',{name:deepTask.title,exact:true}).waitFor();
  // Opening resolves the referenced task, then the mounted task reader refreshes its summary.
  assert.deepEqual(requests.filter(path=>path.includes('/api/tasks/deep/')||path.includes('/api/tasks/list/archived/before/')),
   ['/api/tasks/deep/summary','/api/tasks/deep/summary']);
  const modal=await preview.getAttribute('aria-modal')==='true';
  await preview.getByRole('button',{name:'关闭'+deepTask.title,exact:true}).click();
  await page.waitForFunction(()=>document.activeElement?.getAttribute('aria-label')==='查看引用事项：未加载的已归档事项');
  if(modal){
   await preview.waitFor({state:'hidden'});
   await page.locator('.conversation-header button[aria-controls="canvas-panel"]').click();
  }
  const keptTab=preview.getByRole('tab',{name:task.title,exact:true});
  await keptTab.waitFor();
  assert.equal(await keptTab.getAttribute('aria-selected'),'true');
  await preview.getByRole('button',{name:'收起预览'}).click();
  await preview.waitFor({state:'hidden'});
  assert.ok(!requests.some(path=>/\/execution\/|\/history\/process/.test(path)),requests.join('\n'));
  fixture.update({runningTaskIds:[]});
  await page.getByRole('button',{name:'工作状态，无运行中事项'}).waitFor();
  assert.equal(await row.getByRole('img',{name:'运行中'}).count(),0);
  fixture.update({runningTaskIds:['task']});
  await page.getByRole('button',{name:'工作状态，1 项事项运行中'}).waitFor();
  fixture.unavailable();
  await page.getByRole('button',{name:'工作状态，运行数量待核实'}).waitFor();
  assert.equal(await row.getByRole('img',{name:'运行中'}).count(),0);
  // Resetting the viewport reloads the same persisted synthetic scene with the panel closed.
  await page.reload();await page.getByRole('button',{name:'拒绝本次操作',exact:true}).click();await page.getByText('你已拒绝本次操作',{exact:true}).waitFor();assert.equal(decisions.at(-1)?.text,'拒绝本次操作');
  await page.screenshot({path:join(destination,'message-approval-'+width+'.png')});
  const lead={...message,process:undefined,finalAnswers:undefined,status:'completed',text:'事项首条答复'};
  const source={...quoted,taskReference:undefined,taskReferences:[task,noWorkers].map(({id,title})=>({taskId:id,version:1,title})),quotes:[]};
  const outcome={...lead,id:'input-outcome:synthetic',source};
  fixture.reset({...state,messages:[outcome],artifacts:[],interactions:[]});
  await page.reload();
  const request=page.locator('details').filter({hasText:'查看原请求'});
  await request.locator('summary').click();
  assert.equal(await page.locator('.user-message').count(),0);
  assert.deepEqual(await request.locator('[data-task-reference]').evaluateAll(rows=>rows.map(row=>row.dataset.taskReference)),[task.id,noWorkers.id]);
  await request.getByRole('button',{name:'查看引用事项：'+noWorkers.title}).click();
  await preview.getByRole('tab',{name:noWorkers.title,exact:true}).waitFor();
  await preview.getByRole('button',{name:'收起预览'}).click();
  await preview.waitFor({state:'hidden'});
  fixture.update({messages:[{...outcome,source:undefined}]});
  await request.waitFor({state:'detached'});
  const tail={...lead,id:'same-task-tail',text:'同一事项的后一条答复',taskSourceUnresolved:true};
  fixture.reset({...state,messages:[lead,...silentDiagnostics,tail],artifacts:[],interactions:[]});
  await page.reload();
  await page.getByText(tail.text,{exact:true}).waitFor();
  const tailRow=page.locator('[data-index]').filter({has:page.locator('#message-'+tail.id)});
  assert.notEqual(await tailRow.getAttribute('data-continues-task'),null);
  for(const record of silentDiagnostics)assert.deepEqual(await rowHeight(page.locator('#message-'+record.id)),{anchor:0,row:0});
  assert.equal(await page.getByText('部分任务来源尚未核实。',{exact:true}).count(),0);
  await page.screenshot({path:join(destination,'task-source-grouping-'+width+'.png')});
  const archiveSource={messageId:'request',taskId:deepTask.id,title:deepTask.title};
  const reply={...tail,associatedTasks:[],archiveSource,text:'已归档「旧名称」事项。',
   process:{...silentDiagnostics[0].process,messageId:tail.id,sourceMessageIds:['request'],items:[]}};
  fixture.update({messages:[{...lead,associatedTasks:[archiveSource]},reply]});
  await page.getByText(reply.text,{exact:true}).waitFor();
  assert.notEqual(await tailRow.getAttribute('data-continues-task'),null);
  fixture.unavailable();
  const title=tailRow.locator('.message-task-title');
  await title.locator(':scope > span').waitFor();
  assert.equal(await title.textContent(),deepTask.title);
  assert.equal(await title.evaluate(node=>getComputedStyle(node).clipPath),'none');
  fixture.update({});
  const open=title.getByRole('button',{name:deepTask.title,exact:true,includeHidden:true});
  await open.waitFor({state:'attached'});
  assert.notEqual(await tailRow.getAttribute('data-continues-task'),null);
  fixture.update({messages:[lead,reply]});
  await open.waitFor();
  await page.screenshot({path:join(destination,'archive-title-'+width+'.png')});
  if(width===390)await open.click();else await open.press('Enter');
  await preview.getByRole('tab',{name:deepTask.title,exact:true}).waitFor();
  assert.deepEqual(errors,[],JSON.stringify({errors,failedResponses}));checks.push({width,title:true,formalAnswer:true,noToolParts:true,noProgressReads:true,noCoordinationRows:true,silentAnchor:true,approvalFocusPreserved:true,failureNotice:true,inactiveNotice:true,artifact:true,staticTaskRow:true,approvalDecision:true,taskReference:true,taskPreview:true,runningTaskCount:true,sourceDiagnosticsFolded:true,consoleErrors:errors});await context.close();
 }
}catch(error){failure=error;const page=chrome.browser.contexts().flatMap(c=>c.pages()).at(-1);if(page){await page.screenshot({path:join(destination,'failure.png')}).catch(()=>{});writeFileSync(join(destination,'failure.txt'),await page.locator('body').innerText().catch(()=>''));}}finally{exit=await chrome.finish();await fixture.close();writeFileSync(join(destination,'result.json'),JSON.stringify({checks,exit,failure:failure?String(failure):null},null,2));}
if(failure)throw failure;assert.equal(exit.code,0);assert.equal(exit.watchdog,false);assert.equal(exit.forced,false);console.log(JSON.stringify({checks,exit}));
