// Production UI with isolated HTTP/SSE fixtures and synthetic schedule data only.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {composerFixture} from './fixtures/composer-browser-server.mjs';
import {openBrowser} from './helpers/image-zoom-browser.mjs';
const dest=resolve(process.env.HOMER_BROWSER_EVIDENCE),webDir=resolve(process.env.HOMER_COMPONENT_BUILD);mkdirSync(dest,{recursive:true});
const artifact={id:'synthetic-file',title:'原文件.md',messageId:'synthetic-reply',assetId:'asset-00000000-0000-4000-8000-000000000001',revision:1,sha256:'a'.repeat(64)};
let historyCursor,historyPages;
const pageRequests=[];
const fixture=await composerFixture({webDir,beforeDir:webDir,branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-256.png'),historyBefore:()=>historyCursor,historyPage:({body,json,revision})=>{
 const {before,around}=body.request;
 const key=before??around;
 pageRequests.push(key);
 const page=historyPages?.[key];
 if(!page)return json({error:'history_message_not_found'},404);
 return json({protocol:3,threadId:'composer-review',revision,before:null,after:null,artifacts:[],
  units:page.messages.map(message=>message.id),...page});
},resource:(_req,res)=>{res.writeHead(200,{'Content-Type':'text/markdown','X-Homer-Artifact-Hash':artifact.sha256});res.end('# 原文件\n\n原文件内容保持可预览。');}});
const start=new Date('2026-11-18T00:00:00Z');
const base={revision:1,trigger:{cron:'0 10 * * *',timeZone:'Asia/Shanghai'},enabled:true,nextFireAt:Date.parse('2026-11-18T02:00:00Z'),status:'已启用',timeLabel:'下次投递',timeText:'2026年11月18日 10:00',cadence:'每天 10:00 · Asia/Shanghai',note:''};
const rows=[{...base,scheduleId:'schedule-00000000-0000-4000-8000-000000000001',title:'整理 AI 行业简报'},{...base,scheduleId:'schedule-00000000-0000-4000-8000-000000000002',title:'核对项目进展',trigger:{at:'2026-11-19T07:00:00Z'},nextFireAt:Date.parse('2026-11-19T07:00:00Z'),cadence:'仅一次 · Asia/Shanghai',timeText:'2026年11月19日 15:00'},{...base,scheduleId:'schedule-00000000-0000-4000-8000-000000000003',title:'已取消的合成安排',enabled:false,nextFireAt:null,status:'已取消后续投递',timeLabel:'后续投递',timeText:'不再投递'}];
const ruleNote='时间规则异常，请在对话中让荷马核对。';
const overdueNote='原定时间已到，尚未确认入箱，原因未确认。';
const extraRows=Array.from({length:99},(_,i)=>({...base,scheduleId:'schedule-00000000-0000-4000-8000-'+String(i+10).padStart(12,'0'),title:'合成分页任务 '+i,nextFireAt:null,status:'规则异常',timeText:'无法计算',note:ruleNote}));
const text='每天汇总三条 AI 行业进展，说明来源和对项目的影响。\n\n'+('这段较长的合成任务内容用于核对详情滚动，不会创建真实日程。\n').repeat(160)+'完整任务内容尾部';
async function escapeDetail(page){
 const close=page.locator('.homer-schedule-detail').getByRole('button',{name:'关闭',exact:true});
 await close.focus();
 await page.keyboard.press('Escape');
}
const checks=[],errors=[];let chrome,failure,exit;
try{
 chrome=await openBrowser(dest,{mockKeychain:true});
 for(const width of [1440,390,320]){
  const context=await chrome.browser.newContext({viewport:{width,height:960},timezoneId:'UTC',hasTouch:width===390,serviceWorkers:'block'}),page=await context.newPage();page.on('pageerror',error=>errors.push(String(error)));
  page.setDefaultTimeout(12000);
  await context.route(url=>['http:','https:'].includes(url.protocol)&&url.origin!==fixture.url,route=>route.abort());
  await page.clock.install({time:start});
  let reads=0,listReads=0,detailReads=0,deny=false,paged=false,longList=false,staleCursor=false,empty=false,currentRows=structuredClone(rows),detailText=text,holdDetail,onHeldDetail,holdList,onHeldList;
  await page.route('**/api/schedules/read',async route=>{
   const input=route.request().postDataJSON();reads++;
   if(input.view==='detail')detailReads++;
   else listReads++;
   if(deny)return route.fulfill({status:409,json:{error:'schedule_unavailable'}});
   const common={threadId:'composer-review',readEpoch:input.readEpoch,displayTimeZone:'Asia/Shanghai'};
   if(input.view==='detail'){
    const row=currentRows.find(x=>x.scheduleId===input.scheduleId)??extraRows.find(x=>x.scheduleId===input.scheduleId);
    const item={...row,text:detailText};
    if(holdDetail){onHeldDetail();await holdDetail;}
    return route.fulfill({json:{...common,item}});
   }
   const extras=extraRows.slice(0,longList?99:19);
   const ordered=empty?[]:paged?(currentRows[0].enabled?[currentRows[0],...extras,currentRows[1],currentRows[2]]:[...extras,currentRows[1],currentRows[0],currentRows[2]]):currentRows;
   const offset=input.offset??0,end=offset+(input.limit??20);
   const json=structuredClone({...common,items:ordered.slice(offset,end),nextOffset:staleCursor&&offset===100?offset:end<ordered.length?end:null});
   if(holdList){const pending=holdList;holdList=undefined;onHeldList();await pending;}
   await route.fulfill({json});
  });
  fixture.reset({features:{draftUpload:true,taskOverview:false,previewReferenceCollections:2,scheduleReference:1},artifacts:[artifact],messages:[{id:artifact.messageId,threadId:'composer-review',requestId:'synthetic-request',role:'assistant',text:'已按要求登记安排。后续如需调整，直接告诉我。',status:'completed',createdAt:1700000000000,createdTasks:[{taskId:'task-created',title:'合成新建事项'}],receipts:[{key:'task-update',kind:'task',status:'已更新',title:'合成已更新事项',targetId:'task-updated'},{key:'task-accepted',kind:'task',status:'调整已受理',title:'合成已受理事项',targetId:'task-accepted'},{key:'schedule-update',kind:'schedule',status:'已更新',title:'改名前的定时简报'.repeat(12),targetId:rows[0].scheduleId}],media:[{...artifact,filename:artifact.title,kind:'file',state:'ready',mime:'text/markdown',size:45}]}]});
  await page.goto(fixture.url);const editor=page.locator('[contenteditable=true]');await editor.waitFor();await editor.fill('把这个改到每天上午十点。');
  const assistant=page.locator('#message-synthetic-reply');
  const receipt=assistant.getByRole('button',{name:/已更新，查看定时任务详情/});
  await receipt.waitFor();
  assert.deepEqual(await assistant.locator('.message-created-task-label').allTextContents(),['已新建','已更新','调整已受理','已更新']);
  assert.equal(await assistant.getByText('合成已更新事项',{exact:true}).count(),1);
  assert.match(await receipt.innerText(),/改名前的定时简报/);
  assert.ok(await receipt.locator('.lucide-corner-down-right').isVisible());
  assert.ok(await receipt.locator('.lucide-clock3').isVisible());
  await receipt.click();
  await page.getByRole('dialog').getByRole('heading',{name:'整理 AI 行业简报',exact:true}).waitFor();
  await page.screenshot({path:join(dest,'schedule-receipt-detail-'+width+'.png')});
  await escapeDetail(page);
  await page.getByRole('dialog').waitFor({state:'hidden'});
  assert.ok(await receipt.evaluate(button=>document.activeElement===button));
  await page.screenshot({path:join(dest,'schedule-receipt-'+width+'.png')});
  await page.reload();
  await receipt.waitFor();
  assert.equal(await assistant.getByText('合成已更新事项',{exact:true}).count(),1);
  await editor.fill('把这个改到每天上午十点。');
  reads=0;listReads=0;detailReads=0;

  assert.equal(await assistant.locator('.file-list-open').locator('..').getAttribute('data-slot'),'reference-card');
  await page.getByRole('button',{name:'预览 原文件.md',exact:true}).click();await page.locator('.canvas-markdown').waitFor();
  if(width<=800)await page.getByRole('button',{name:'收起预览',exact:true}).click();
  await page.getByRole('button',{name:'定时任务',exact:true}).click();const detailButton=page.getByRole('button',{name:'查看定时任务详情：整理 AI 行业简报',exact:true});await detailButton.waitFor();
  assert.equal(await page.locator('.canvas-tab').count(),2);
  await page.getByRole('tab',{name:artifact.title,exact:true}).click();await page.locator('.canvas-markdown').waitFor();assert.ok((await page.locator('.canvas-markdown').innerText()).includes('原文件内容保持可预览'));await page.getByRole('tab',{name:'定时任务',exact:true}).click();await detailButton.waitFor();assert.equal(await page.locator('.messages [data-slot=schedule-card]').count(),0);assert.equal(await page.locator('[data-slot=schedule-card]:visible').count(),3);
  assert.deepEqual(await page.locator('.schedule-status').allTextContents(),['已启用','已启用','已取消后续投递']);
  assert.equal(await page.locator('.schedule-inactive').count(),1);
  const firstRelative=page.locator('relative-time').first();
  await firstRelative.waitFor();
  assert.equal(await page.locator('relative-time').count(),2);
  assert.equal(await firstRelative.getAttribute('format'),'relative');
  assert.equal(await firstRelative.getAttribute('tense'),'future');
  assert.equal(await firstRelative.getAttribute('time-zone'),'Asia/Shanghai');
  assert.equal(await firstRelative.getAttribute('datetime'),new Date(rows[0].nextFireAt).toISOString());
  assert.equal(await firstRelative.getAttribute('title'),rows[0].timeText);
  assert.match(await firstRelative.evaluate(el=>el.shadowRoot.textContent),/2\s*小时后/);
  await page.getByText('不再投递',{exact:true}).waitFor();
  assert.equal(await page.locator('.homer-schedule-card .schedule-note').count(),0);
  assert.doesNotMatch(await page.locator('.homer-schedules').innerText(),/当前定时安排|已加载/);
  assert.equal(await page.locator('.homer-schedule-card').evaluateAll(cards=>cards.every(card=>{
   const box=card.getBoundingClientRect(),list=card.parentElement.getBoundingClientRect();
   const clock=card.querySelector('.schedule-clock').getBoundingClientRect(),status=card.querySelector('.schedule-status').getBoundingClientRect();
   return Math.abs(box.left-list.left-(list.right-box.right))<2&&Math.abs(clock.top-status.top)<1&&box.right-status.right<20;
  })),true);
  await page.screenshot({animations:'disabled',path:join(dest,'center-'+width+'.png')});
  await detailButton.focus();await page.keyboard.press('Enter');const dialog=page.locator('.homer-schedule-detail');await dialog.waitFor();await dialog.locator('[data-slot=spec-sheet]').waitFor();
  await dialog.getByRole('button',{name:'关闭',exact:true}).click({trial:true});
  assert.equal(await dialog.getByRole('button',{name:'关闭',exact:true}).evaluate(node=>{const r=node.getBoundingClientRect();return node.contains(document.elementFromPoint(r.x+r.width/2,r.y+r.height/2));}),true,'close button must be above the narrow Preview');
  assert.equal(await dialog.locator('[data-slot=dialog-title]').innerText(),rows[0].title);assert.equal(await dialog.locator('[data-slot=spec-sheet]>div:last-child>div').last().locator('span').last().textContent(),text);
  assert.equal(await dialog.getByText('说明',{exact:true}).count(),0);
  await dialog.getByText(rows[0].timeText,{exact:true}).waitFor();
  await dialog.getByText('Asia/Shanghai',{exact:true}).waitFor();
  await page.keyboard.press('Tab');await page.waitForFunction(()=>document.querySelector('.homer-schedule-detail')?.contains(document.activeElement));await page.keyboard.press('Shift+Tab');await page.waitForFunction(()=>document.querySelector('.homer-schedule-detail')?.contains(document.activeElement));
  await page.screenshot({animations:'disabled',path:join(dest,'detail-'+width+'.png')});
  await dialog.locator('[data-slot=spec-sheet]').evaluate(node=>{node.scrollTop=node.scrollHeight;});assert.ok(await dialog.getByRole('button',{name:'关闭',exact:true}).isVisible());await page.screenshot({animations:'disabled',path:join(dest,'detail-bottom-'+width+'.png')});
  await escapeDetail(page);await dialog.waitFor({state:'hidden'});assert.equal(await detailButton.evaluate(node=>node===document.activeElement),true);assert.equal(await page.locator('#canvas-panel').count(),1);
  await page.getByRole('button',{name:'查看定时任务详情：已取消的合成安排',exact:true}).click();
  await dialog.getByText('已取消后续投递',{exact:true}).waitFor();
  assert.equal(await dialog.getByText('说明',{exact:true}).count(),0);
  await escapeDetail(page);await dialog.waitFor({state:'hidden'});
  const before=detailReads;await page.getByRole('button',{name:'在对话中说：整理 AI 行业简报',exact:true}).click();
  await page.getByRole('button',{name:'移除定时任务引用',exact:true}).waitFor();assert.equal(detailReads,before);assert.equal(fixture.received.messages.length,0);assert.equal(await editor.innerText(),'把这个改到每天上午十点。');
  if(width<=800){await page.locator('#canvas-panel').waitFor({state:'hidden'});assert.equal(await editor.evaluate(node=>node.contains(document.activeElement)),true);}
  await page.screenshot({animations:'disabled',path:join(dest,'chip-'+width+'.png')});
  await page.getByRole('button',{name:'移除定时任务引用',exact:true}).click();assert.equal(await page.locator('.schedule-chip').count(),0);assert.equal(await editor.innerText(),'把这个改到每天上午十点。');
  if(width<=800)await page.getByRole('button',{name:'定时任务',exact:true}).click();
  await page.getByRole('button',{name:'在对话中说：整理 AI 行业简报',exact:true}).click();await page.getByRole('button',{name:'移除定时任务引用',exact:true}).waitFor();
  await page.reload();await page.getByRole('button',{name:'移除定时任务引用',exact:true}).waitFor();assert.equal(await editor.innerText(),'把这个改到每天上午十点。');
  await page.getByRole('button',{name:'发送消息',exact:true}).click();await page.waitForFunction(()=>!document.querySelector('.composer .schedule-chip'));assert.equal(fixture.received.messages.length,1);assert.equal(fixture.received.messages[0].text,'用户选择的定时任务：'+JSON.stringify({scheduleId:rows[0].scheduleId,label:rows[0].title})+'\n\n把这个改到每天上午十点。');
  const submitted=fixture.received.messages[0];
  assert.deepEqual(submitted.scheduleReference,{scheduleId:rows[0].scheduleId,label:rows[0].title});
  const sent=page.locator('[data-conversation-message="accepted-'+submitted.requestId+'"]');
  const sentCard=sent.getByRole('button',{name:'查看定时任务引用：'+rows[0].title});
  await sentCard.waitFor();
  assert.equal(await sent.locator('.schedule-chip').getAttribute('data-slot'),'reference-card');
  assert.equal(await sent.locator('.markdown').innerText(),'把这个改到每天上午十点。');
  assert.equal(await sent.getByRole('button',{name:'移除定时任务引用'}).count(),0);
  const readSent=page.waitForRequest(req=>req.url().endsWith('/api/schedules/read')&&req.postDataJSON().view==='detail');
  await sentCard.click();
  assert.equal((await readSent).postDataJSON().scheduleId,rows[0].scheduleId);
  await dialog.locator('[data-slot=spec-sheet]').waitFor();
  await escapeDetail(page);await dialog.waitFor({state:'hidden'});
  assert.equal(await sentCard.evaluate(node=>node===document.activeElement),true);
  await page.evaluate(()=>Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText(value){window.__copied=value;return Promise.resolve();}}}));
  const copy=sent.getByRole('button',{name:'复制'});
  await sent.hover();
  if(await copy.count())await copy.click();
  else {
   await sent.getByRole('button',{name:'更多',exact:true}).click();
   await page.getByRole('menuitem',{name:'复制消息',exact:true}).click();
  }
  assert.equal(await page.evaluate(()=>window.__copied),submitted.text);

  const longTitle='汇总每周发布候选、桌面和移动端验证进度，核对兼容性、签名和官网下载入口'.repeat(2);
  const longReference={scheduleId:rows[0].scheduleId,label:longTitle};
  fixture.accept({requestId:'long-schedule-reference',text:'用户选择的定时任务：'+JSON.stringify(longReference)+'\n\n把验证进度按平台分组。',scheduleReference:longReference});
  const longCard=page.locator('[data-conversation-message="accepted-long-schedule-reference"] .schedule-chip');
  assert.deepEqual(await longCard.locator('.compact-context-label').evaluate(node=>{
    const style=getComputedStyle(node);return [style.whiteSpace,style.textOverflow,node.scrollWidth>node.clientWidth];
  }),['nowrap','ellipsis',true]);
  const longBox=await longCard.boundingBox();assert.ok(longBox.x>=0&&longBox.x+longBox.width<=width);
  if(!await detailButton.isVisible())await page.getByRole('button',{name:'定时任务',exact:true}).click();
  await page.getByRole('button',{name:'在对话中说：整理 AI 行业简报',exact:true}).click();
  if(width>800)await page.getByRole('button',{name:'收起预览',exact:true}).click();
  await page.screenshot({animations:'disabled',path:join(dest,'conversation-reference-'+width+'.png')});
  await page.getByRole('button',{name:'移除定时任务引用',exact:true}).click();
  fixture.accept({requestId:'ordinary-prefixed-message',text:submitted.text});
  const legacyRow=page.locator('[data-conversation-message="accepted-ordinary-prefixed-message"]');
  assert.match(await legacyRow.locator('.markdown').innerText(),/用户选择的定时任务/);
  assert.equal(await legacyRow.locator('.schedule-chip').count(),0);
  await page.getByRole('button',{name:'定时任务',exact:true}).click();await detailButton.waitFor();
  const readBefore=reads;currentRows[0].title='已刷新：整理 AI 行业简报';fixture.update({isRunning:false});await page.getByRole('button',{name:'查看定时任务详情：已刷新：整理 AI 行业简报',exact:true}).waitFor();assert.ok(reads>readBefore);
  paged=true;fixture.update({});
  const moreButton=page.getByRole('button',{name:'加载更多',exact:true});
  await moreButton.evaluate(button=>{
   if(button.disabled)throw Error('load more should start from the enabled control');
   window.dispatchEvent(new Event('pageshow'));
   button.click();
  });
  await page.getByRole('button',{name:'查看定时任务详情：核对项目进展',exact:true}).click();
  await dialog.locator('[data-slot=spec-sheet]').waitFor();
  let releaseRefresh;holdDetail=new Promise(resolve=>{releaseRefresh=resolve;});
  const beforeRefresh=detailReads;
  const nextRead=view=>page.waitForRequest(request=>request.url().endsWith('/api/schedules/read')&&request.postDataJSON().view===view);
  const started=Promise.all([nextRead('detail'),new Promise(resolve=>{onHeldDetail=resolve;})]);fixture.update({});await started;
  detailText='更新后的第二页任务正文';currentRows[1].title='已更新的第二页任务';
  const listRefreshed=nextRead('list');
  await page.evaluate(()=>{for(let i=0;i<3;i++)window.dispatchEvent(new Event('pageshow'));});await listRefreshed;
  assert.equal(detailReads,beforeRefresh+1,'refresh events share the pending detail read');
  holdDetail=undefined;releaseRefresh();await dialog.getByText(detailText,{exact:true}).waitFor();
  assert.equal(detailReads,beforeRefresh+2,'pending refresh runs once after the old detail settles');
  await escapeDetail(page);await dialog.waitFor({state:'hidden'});
  const secondPageButton=page.getByRole('button',{name:'查看定时任务详情：已更新的第二页任务',exact:true});
  await secondPageButton.waitFor();
  assert.equal(await page.locator('.homer-schedule-card').count(),22);
  assert.equal(await page.getByRole('button',{name:'加载更多',exact:true}).count(),0);
  const deadline=await page.evaluate(()=>Date.now()+60_000);
  currentRows[0].nextFireAt=deadline;
  currentRows[1].nextFireAt=deadline+3*3_600_000;
  fixture.update({});
  await page.locator(`relative-time[datetime="${new Date(deadline).toISOString()}"]`).waitFor();
  const beforeDue=listReads;
  Object.assign(currentRows[0],{status:'到期待投递',timeLabel:'原定投递',note:overdueNote});
  await page.clock.fastForward(61_000);
  await page.getByText('到期待投递',{exact:true}).waitFor();
  assert.equal(listReads,beforeDue+1);
  await page.locator('.homer-schedule-card').getByText(overdueNote,{exact:true}).waitFor();
  await page.getByRole('button',{name:'查看定时任务详情：已刷新：整理 AI 行业简报',exact:true}).click();
  await dialog.getByText(overdueNote,{exact:true}).waitFor();
  await escapeDetail(page);await dialog.waitFor({state:'hidden'});
  await page.locator('.homer-schedule-card').getByText(ruleNote,{exact:true}).first().waitFor();
  await page.getByRole('button',{name:'查看定时任务详情：合成分页任务 0',exact:true}).click();
  await dialog.getByText(ruleNote,{exact:true}).waitFor();
  await page.screenshot({animations:'disabled',path:join(dest,'rule-detail-'+width+'.png')});
  await escapeDetail(page);await dialog.waitFor({state:'hidden'});
  assert.equal(await page.locator('relative-time').count(),1);
  assert.match(await firstRelative.evaluate(el=>el.shadowRoot.textContent),/3\s*小时后/);
  assert.equal(await page.locator('.homer-schedule-card').count(),22);
  const beforeWake=listReads;
  const later=await page.evaluate(()=>Date.now()+3_600_000);
  Object.assign(currentRows[0],{revision:2,enabled:false,nextFireAt:null,status:'已停用',timeLabel:'后续投递',timeText:'不再投递',note:''});
  await page.evaluate(()=>{
   Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
   document.dispatchEvent(new Event('visibilitychange'));
  });
  await page.clock.setSystemTime(later);
  await page.evaluate(()=>{
   delete document.visibilityState;
   document.dispatchEvent(new Event('visibilitychange'));
   window.dispatchEvent(new Event('pageshow'));
  });
  await page.getByText('已停用',{exact:true}).waitFor();
  assert.equal(listReads,beforeWake+1);
  await secondPageButton.waitFor();
  assert.equal(await page.locator('.homer-schedule-card').count(),22);
  assert.match(await firstRelative.evaluate(el=>el.shadowRoot.textContent),/2\s*小时后/);
  if(width===1440){
   const more=page.getByRole('button',{name:'加载更多',exact:true});
   longList=true;fixture.update({});
   for(let i=0;i<4;i++)await more.click();
   await more.waitFor({state:'hidden'});
   assert.equal(await page.locator('.homer-schedule-card').count(),102);
   const beforeCursor=listReads;
   staleCursor=true;fixture.update({});
   const retry=page.getByRole('button',{name:'重试',exact:true});
   await retry.waitFor();
   assert.equal(listReads,beforeCursor+2);
   assert.equal(await page.locator('.homer-schedule-card').count(),102);
   staleCursor=false;longList=false;await retry.click();
   await retry.waitFor({state:'hidden'});
   await page.waitForFunction(()=>document.querySelectorAll('.homer-schedule-card').length===22);
  }
  const beforeNextRecovery=listReads;
  let releaseList;
  holdList=new Promise(resolve=>{releaseList=resolve;});
  const listHeld=new Promise(resolve=>{onHeldList=resolve;});
  await page.evaluate(()=>window.dispatchEvent(new Event('pageshow')));
  await listHeld;
  currentRows[1].title='再次回到前台后的任务';
  await page.evaluate(()=>{
   Object.defineProperty(document,'visibilityState',{configurable:true,value:'hidden'});
   document.dispatchEvent(new Event('visibilitychange'));
   delete document.visibilityState;
   document.dispatchEvent(new Event('visibilitychange'));
   window.dispatchEvent(new Event('pageshow'));
  });
  releaseList();
  await page.getByRole('button',{name:'查看定时任务详情：再次回到前台后的任务',exact:true}).waitFor();
  assert.equal(listReads,beforeNextRecovery+2);
  const refreshedButton=page.getByRole('button',{name:'查看定时任务详情：已刷新：整理 AI 行业简报',exact:true});
  await refreshedButton.click();await dialog.locator('[data-slot=spec-sheet]').waitFor();
  let releaseDetail;holdDetail=new Promise(resolve=>{releaseDetail=resolve;});
  const detailRequested=Promise.all([nextRead('detail'),new Promise(resolve=>{onHeldDetail=resolve;})]);
  fixture.update({});await detailRequested;
  fixture.unavailable();await dialog.waitFor({state:'hidden'});await refreshedButton.waitFor({state:'hidden'});
  paged=false;releaseDetail();holdDetail=undefined;fixture.update({});await refreshedButton.waitFor();
  assert.equal(await dialog.count(),0,'a late detail cannot restore the dialog after reconnect');
  await page.getByRole('button',{name:'查看定时任务详情：已取消的合成安排',exact:true}).waitFor();
  deny=true;fixture.update({isRunning:false});await page.getByText('定时任务未能读取，当前内容尚未确认。',{exact:false}).waitFor();assert.equal(await page.getByText('还没有定时任务',{exact:true}).count(),0);
  await page.getByRole('button',{name:'查看定时任务详情：已刷新：整理 AI 行业简报',exact:true}).click();await page.getByText('该定时任务暂不可用或未能读取。',{exact:true}).waitFor();assert.equal(await page.locator('.homer-schedule-detail [data-slot=spec-sheet]').count(),0);
  await dialog.getByRole('button',{name:'关闭',exact:true}).click();
  await dialog.waitFor({state:'hidden'});
  const listRetry=page.getByRole('button',{name:'重试',exact:true});
  await listRetry.waitFor();
  deny=false;
  if(await listRetry.isVisible())await listRetry.evaluate(button=>button.click());await page.getByText('定时任务未能读取，当前内容尚未确认。',{exact:false}).waitFor({state:'hidden'});
  paged=false;empty=true;fixture.update({});
  const example='每周五下午 5 点，提醒我写周报。';
  const useExample=page.getByRole('button',{name:'用示例开始',exact:true});
  await useExample.waitFor();
  await page.screenshot({animations:'disabled',path:join(dest,'empty-'+width+'.png')});
  await useExample.click();
  await page.waitForFunction(()=>document.querySelector('[contenteditable=true]')?.contains(document.activeElement));
  if(width<=800)await page.locator('#canvas-panel').waitFor({state:'hidden'});
  await page.waitForFunction(value=>document.querySelector('[contenteditable=true]')?.textContent===value,example);
  assert.equal(await page.getByRole('dialog').count(),0);
  await editor.fill('已有草稿');
  if(width<=800)await page.getByRole('button',{name:'定时任务',exact:true}).click();
  await useExample.click();
  await page.waitForFunction(value=>document.querySelector('[contenteditable=true]')?.innerText.replace(/\n+/g,'\n')==='已有草稿\n'+value,example);
  const composed=await editor.innerText();
  await page.screenshot({animations:'disabled',path:join(dest,'example-in-composer-'+width+'.png')});
  if(width<=800)await page.getByRole('button',{name:'定时任务',exact:true}).click();
  await useExample.click();
  assert.equal(await editor.innerText(),composed);
  assert.equal(fixture.received.messages.length,1,'the example must only change the draft');
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  const comment='保留网页批注全文。\n'+('长批注内容。'.repeat(30));
  fixture.reset({features:{draftUpload:true,taskOverview:false,previewReferenceCollections:2,scheduleReference:1},messages:[{
   id:'mixed-historical-cards',threadId:'composer-review',requestId:'mixed-historical',role:'user',text:'历史正文',
   status:'completed',createdAt:1700000000001,taskReference:{taskId:'synthetic-task',version:1,title:'合成事项'},
   quotes:[{messageId:artifact.messageId,text:'原消息摘录',annotation:'消息批注'}],
   media:[{...artifact,filename:artifact.title,kind:'file',state:'ready',mime:'text/markdown',size:45}],
   resourceReferences:[{kind:'web',source:{kind:'message-file',messageId:artifact.messageId,destination:'preview.html',title:'合成网页'},annotations:[{id:'note',element:'页面标题',elementPath:'h1',comment,x:0,y:0}]}],
  }]});
  await page.reload();
  const mixed=page.locator('#message-mixed-historical-cards');
  await mixed.locator('.web-annotation-card').waitFor();
  assert.equal(await mixed.locator('[data-slot=reference-card]').count(),4);
  assert.equal(await mixed.locator('figure.message-attachment').getAttribute('data-slot'),'reference-card');
  assert.equal(await mixed.getByRole('link',{name:'查看引用 1 的原消息'}).count(),1);
  assert.equal(await mixed.locator('[data-task-reference=synthetic-task]').count(),1);
  assert.equal(await mixed.locator('.web-annotation-card .web-annotation-comment').textContent(),comment);
  assert.equal(await mixed.locator('.web-annotation-card').locator('a,button,summary,[tabindex]').count(),0);
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
  await page.screenshot({animations:'disabled',path:join(dest,'mixed-reference-cards-'+width+'.png')});
  const scheduledAt=Date.parse('2026-11-17T23:59:00Z'),createdAt=Date.parse('2026-11-18T00:03:00Z');
  const message=(id,role,text,createdAt)=>({id,threadId:'composer-review',role,text,status:'completed',createdAt});
  const scheduled={...message('scheduled-answer','assistant','已整理',createdAt),audience:'user',
   process:{id:'scheduled-process',sourceKind:'scheduled',sourceMessageIds:[],turnIds:[],state:'worked',status:'completed',items:[]},
   scheduledSource:{scheduleId:rows[0].scheduleId,title:longTitle,scheduledAt}};
  fixture.reset({messages:[message('before-midnight','user','上一天',scheduledAt),scheduled,message('after-midnight','user','新一天',createdAt+60000)]});
  empty=false;
  await page.reload();
  const reply=page.locator('#message-scheduled-answer'),time=reply.locator('.assistant-message-bubble > time');
  await time.waitFor();
  assert.equal(await time.getAttribute('datetime'),new Date(createdAt).toISOString());
  assert.equal(await time.textContent(),'00:03');
  assert.equal(await reply.locator('time').count(),1);
  assert.deepEqual(await page.locator('.message-day-separator time').evaluateAll(times=>times.map(time=>time.dateTime)),['2026-11-17','2026-11-18']);
  assert.equal(await reply.evaluate(row=>row.parentElement.querySelector('.message-day-separator')),null);
  const title=reply.getByRole('button',{name:longTitle,exact:true});
  await page.waitForFunction(()=>{
   const row=document.querySelector('#message-scheduled-answer'),bubble=row.querySelector('.assistant-message-bubble').getBoundingClientRect();
   const button=row.querySelector('.schedule-source'),label=button.querySelector('span'),box=button.getBoundingClientRect();
   return Math.abs(box.left-bubble.left)<1&&box.right<=bubble.right+1&&label.scrollWidth>label.clientWidth;
  });
  if(width===390)assert.equal(await time.evaluate(node=>getComputedStyle(node).opacity),'1');
  else {
   await page.mouse.move(1,1);
   await page.waitForFunction(()=>getComputedStyle(document.querySelector('#message-scheduled-answer time')).opacity==='0');
   await time.focus();
   await page.waitForFunction(()=>getComputedStyle(document.activeElement).opacity==='1');
  }
  await title.focus();
  await page.keyboard.press('Enter');
  await dialog.locator('[data-slot=spec-sheet]').waitFor();
  await escapeDetail(page);
  await dialog.waitFor({state:'hidden'});
  assert.equal(await title.evaluate(node=>node===document.activeElement),true);
  await page.screenshot({animations:'disabled',path:join(dest,'scheduled-reply-'+width+'.png')});
  const activeProcess={...scheduled.process,threadId:'composer-review',messageId:scheduled.id,
   turnIds:['scheduled-turn'],state:'working',status:'running'};
  const activity={processId:activeProcess.id,source:'internal',stage:'native',turnId:'scheduled-turn'};
  const active={...scheduled,audience:'internal',text:'',status:'running',process:activeProcess,
   sourceLabel:'定时任务',scheduledSource:{...scheduled.scheduledSource,title:rows[0].title}};
  const settled={...active,status:'completed',process:{...activeProcess,state:'worked',status:'completed'}};
  const hidden=(id,createdAt)=>({...settled,id,createdAt,process:{...settled.process,id,messageId:id}});
  const preceding=message('preceding','assistant','上一条回复',createdAt);
  const running={processNodes:[activeProcess],mainActivity:activity};
  const features={taskConversation:1};
  const task={taskId:'synthetic-task',title:'已有合成事项'};
  fixture.reset({features,messages:[preceding,active],...running});
  await page.reload();
  const activeTitle=reply.getByRole('button',{name:rows[0].title,exact:true});
  await page.locator('.processing-inline').waitFor();
  assert.equal(await reply.count(),0,'a scheduled turn with no reply has no virtual row');
  assert.equal(await page.locator('.messages [data-index]').count(),1);
  assert.equal(await page.locator('.processing-inline').evaluate(marker=>
   marker.getBoundingClientRect().top>=document.querySelector('#message-preceding .assistant-message-bubble').getBoundingClientRect().bottom),true);
  await page.screenshot({animations:'disabled',path:join(dest,'scheduled-processing-'+width+'.png')});

  fixture.update({messages:[preceding,{...active,associatedTasks:[task]}],mainActivity:{...activity,finalText:'简报已整理。'}});
  const body=reply.locator('.assistant-message-bubble');
  await body.getByText('简报已整理。',{exact:true}).waitFor();
  await activeTitle.waitFor();
  const existingTask=reply.getByRole('button',{name:task.title,exact:true});
  await existingTask.waitFor();
  assert.deepEqual(await reply.locator('.message-schedule-title,.message-task-title,.assistant-message-bubble').evaluateAll(nodes=>nodes.map(node=>node.className)),
   ['message-schedule-title','message-task-title','assistant-message-bubble']);
  const originalTitle=await activeTitle.elementHandle();
  fixture.update({mainActivity:{...activity,finalText:'简报已整理。核对完毕。'}});
  await body.getByText('简报已整理。核对完毕。',{exact:true}).waitFor();
  assert.equal(await originalTitle.evaluate(node=>node===document.querySelector('#message-scheduled-answer .schedule-source')),true);
  await activeTitle.click();
  await dialog.locator('[data-slot=spec-sheet]').waitFor();
  await escapeDetail(page);
  await dialog.waitFor({state:'hidden'});
  assert.equal(await activeTitle.evaluate(node=>node===document.activeElement),true);
  const taskRequest=page.waitForRequest(req=>new URL(req.url()).pathname==='/api/tasks/'+task.taskId+'/summary');
  await existingTask.click();
  await taskRequest;
  await page.locator('#canvas-panel').waitFor();
  await page.getByRole('button',{name:'收起预览',exact:true}).click();

  fixture.update({mainActivity:activity});
  await reply.waitFor({state:'detached'});
  await page.locator('.processing-inline').waitFor();
  const wrongTurnFrame={...preceding,text:'已收到错轮流式快照'};
  fixture.update({messages:[wrongTurnFrame,active],mainActivity:{...activity,turnId:'other-turn',finalText:'错轮预览'}});
  await page.locator('#message-preceding').getByText(wrongTurnFrame.text,{exact:true}).waitFor();
  assert.equal(await reply.count(),0);
  assert.equal(await page.getByText('错轮预览',{exact:true}).count(),0);
  fixture.update({messages:[preceding,settled],mainActivity:null});
  await page.locator('.processing-inline').waitFor({state:'detached'});
  assert.equal(await reply.count(),0);

  fixture.update({messages:[{...scheduled,associatedTasks:[task],scheduledSource:{title:'旧定时快照'}}]});
  await reply.locator('.message-schedule-title span.schedule-source').getByText('旧定时快照',{exact:true}).waitFor();
  await existingTask.waitFor();
  await page.screenshot({animations:'disabled',path:join(dest,'scheduled-dual-source-'+width+'.png')});
  fixture.update({messages:[{...scheduled,associatedTasks:[task],scheduledSource:undefined,sourceLabel:'定时任务'}]});
  await reply.locator('.message-schedule-title').waitFor({state:'detached'});
  assert.equal(await reply.locator('.message-source-label').count(),0);
  await body.getByText('已整理',{exact:true}).waitFor();
  await existingTask.waitFor();

  const failure={...settled,text:'本次定时投递无法核验。',status:'failed',process:{...settled.process,status:'failed'}};
  fixture.update({messages:[failure]});
  await body.getByText(failure.text,{exact:true}).waitFor();
  await reply.getByText('这条回复未完成',{exact:true}).waitFor();
  assert.equal(await reply.locator('.message-schedule-title').count(),0);
  const stopped={...hidden('scheduled-stopped',createdAt),status:'interrupted'};
  const uncertain={...hidden('scheduled-uncertain',createdAt),status:'interrupted'};
  stopped.process.status='interrupted';
  uncertain.process.status='unknown';
  const startFailed=hidden('scheduled-start-failed',createdAt);
  startFailed.process.items=[{kind:'workerEvent',id:'start-failed',event:{eventKind:'start_failed',title:'派工启动失败',body:'合成错误'}}];
  const created={...hidden('scheduled-created',createdAt),createdTasks:[{taskId:'created',title:'定时新建事项回执'}]};
  const waiting={...hidden('scheduled-waiting',createdAt),receipts:[{key:'waiting',kind:'waiting',status:'等待',title:'定时等待回执',condition:'合成结果'}]};
  const file=hidden('scheduled-file',createdAt);
  const expired=hidden('scheduled-expired',createdAt);
  fixture.update({messages:[failure,stopped,uncertain,startFailed,created,waiting,file,expired],artifacts:[{...artifact,messageId:file.id}],inactiveInteractions:[
   {id:'inactive-schedule',state:'expired',kind:'question',processId:expired.process.id,sourceRequestId:'expired-request'},
  ],interactions:[
   {id:'schedule-approval',kind:'authorization',runId:'main-native:approval',question:'定时审批',approval:{title:'定时审批',scope:'合成审批'}},
   {id:'schedule-question',kind:'question',runId:'synthetic-run',question:'定时提问',sourceRequestId:'active-question'},
  ]});
  await page.getByText('这条回复已停止',{exact:true}).waitFor();
  await page.getByText('这条回复结束状态待核实，未自动重跑',{exact:true}).waitFor();
  await page.getByText('派工启动失败 · 合成错误',{exact:true}).waitFor();
  await page.getByText('定时新建事项回执',{exact:true}).waitFor();
  await page.getByText(/定时等待回执/).waitFor();
  await page.locator('#message-'+file.id).getByRole('button',{name:'预览 '+artifact.title}).waitFor();
  await page.getByText(/原提问回调已失效/).waitFor();
  await page.getByText('定时审批',{exact:true}).waitFor();
  await page.getByText('定时提问',{exact:true}).waitFor();
  assert.equal(await page.locator('.messages .message-schedule-title').count(),0);

  const older={...scheduled,id:'older-scheduled',text:'分页中的正式回复',createdAt:createdAt-3000};
  const link=message('history-link','assistant','[定位历史回复](#message-'+older.id+')',createdAt+1000);
  historyCursor='hidden-middle';
  historyPages={
   'hidden-middle':{messages:[hidden('hidden-middle-first',createdAt-2000),hidden('hidden-middle-last',createdAt-1000)],before:'visible-older',after:'hidden-recent'},
   'visible-older':{messages:[older],after:'hidden-middle'},
   [older.id]:{messages:[older,link]},
  };
  pageRequests.length=0;
  fixture.reset({messages:[hidden('hidden-recent',createdAt)]});
  await page.reload();
  const olderReply=page.locator('#message-'+older.id);
  await olderReply.getByText(older.text,{exact:true}).waitFor();
  assert.deepEqual([...new Set(pageRequests.filter(key=>key==='hidden-middle'||key==='visible-older'))],['hidden-middle','visible-older']);
  assert.deepEqual(await page.locator('.messages [data-conversation-message]').evaluateAll(nodes=>nodes.map(node=>node.dataset.conversationMessage)),[older.id]);

  historyCursor=undefined;
  fixture.reset({messages:[hidden('hidden-recent',createdAt),link]});
  await page.reload();
  await page.getByRole('link',{name:'定位历史回复',exact:true}).click();
  await olderReply.getByText(older.text,{exact:true}).waitFor();
  await page.waitForFunction(id=>document.activeElement?.id==='message-'+id,older.id);
  assert.ok(pageRequests.includes(older.id));
  assert.equal(await page.locator('#message-hidden-recent').count(),0);
  historyPages=undefined;

  const neighbors=Array.from({length:20},(_,index)=>
   message('neighbor-'+index,'assistant',('旁边的合成回复 '+index+'\n\n').repeat(5),createdAt+1000+index));
  fixture.reset({messages:[preceding,active,...neighbors],...running,mainActivity:{...activity,finalText:'正在阅读的定时回复。'}});
  await page.reload();
  const viewport=page.locator('.thread-viewport'),nextReply=page.locator('#message-neighbor-0');
  await page.waitForFunction(()=>document.querySelector('.thread-viewport')?.scrollTop>300);
  await viewport.evaluate(view=>{
   view.dispatchEvent(new WheelEvent('wheel',{bubbles:true}));
   view.scrollTop=0;
  });
  await reply.getByText('正在阅读的定时回复。',{exact:true}).waitFor();
  await viewport.evaluate(async view=>{
   const root=document.getElementById('message-scheduled-answer');
   view.dispatchEvent(new WheelEvent('wheel',{bubbles:true}));
   const scrolled=new Promise(resolve=>view.addEventListener('scroll',resolve,{once:true}));
   view.scrollTop+=root.getBoundingClientRect().top-view.getBoundingClientRect().top+5;
   await scrolled;
  });
  await page.waitForFunction(()=>{
   const top=document.querySelector('.thread-viewport').getBoundingClientRect().top;
   const first=[...document.querySelectorAll('.messages [data-conversation-message]')].find(el=>el.getBoundingClientRect().bottom>top);
   return first?.id==='message-scheduled-answer'&&first.getBoundingClientRect().top<top;
  });
  const nextOffset=await nextReply.evaluate(node=>node.getBoundingClientRect().top-node.closest('.thread-viewport').getBoundingClientRect().top);
  fixture.update({mainActivity:activity});
  await reply.waitFor({state:'detached'});
  await page.waitForFunction(expected=>{
   const next=document.getElementById('message-neighbor-0'),view=document.querySelector('.thread-viewport');
   return next&&Math.abs(next.getBoundingClientRect().top-view.getBoundingClientRect().top-expected)<=2;
  },nextOffset);
  if(width===1440){
   await page.close();
   const tailPage=await context.newPage();
   tailPage.setDefaultTimeout(12000);
   tailPage.on('pageerror',error=>errors.push(String(error)));
   const tailReply=tailPage.locator('#message-scheduled-answer');
   const tailViewport=tailPage.locator('.thread-viewport');
   const prior=message('prior-report','assistant','Prior report.\n\n'.repeat(16),createdAt-1000);
   const trailing=message('trailing-report','assistant','后续报告。',createdAt+1000);
   const earlier=message('earlier-report','assistant','更早的报告。',createdAt-2000);
   historyCursor='before-withdrawal';
   historyPages={'before-withdrawal':{messages:[earlier],after:'recent'}};
   pageRequests.length=0;
   fixture.reset({messages:[prior,active,trailing],...running,mainActivity:{...activity,finalText:'Live preview.\n\n'.repeat(40)}});
   await tailPage.goto(fixture.url);
   await tailReply.getByText('Live preview.',{exact:true}).first().waitFor();
   await tailPage.waitForFunction(()=>{
    const view=document.querySelector('.thread-viewport');
    const trailing=document.getElementById('message-trailing-report');
    return view.scrollTop>300&&Math.abs(view.scrollHeight-view.clientHeight-view.scrollTop)<2&&
     trailing&&trailing.getBoundingClientRect().bottom<=view.getBoundingClientRect().bottom+1;
   });
   // Repeat the pre-withdrawal reader gesture while virtual rows settle.
   for(let attempt=0;attempt<5;attempt++){
    await tailViewport.evaluate(view=>{
     view.dispatchEvent(new WheelEvent('wheel',{bubbles:true}));
     view.scrollTop=view.scrollHeight-view.clientHeight-5;
    });
    await new Promise(resolve=>setTimeout(resolve,160));
   }
   assert.deepEqual(await tailViewport.evaluate(view=>{
    const box=view.getBoundingClientRect();
    return [...view.querySelectorAll('[data-conversation-message]')].filter(row=>{
     const rect=row.getBoundingClientRect();
     return rect.bottom>box.top&&rect.top<box.bottom;
    }).map(row=>row.id);
   }),['message-scheduled-answer','message-trailing-report']);
   assert.equal(pageRequests.includes('before-withdrawal'),false);
   fixture.update({messages:[prior,settled,trailing],mainActivity:null});
   await tailReply.waitFor({state:'detached'});
   await tailPage.locator('#message-'+earlier.id).waitFor();
   assert.equal(pageRequests.filter(key=>key==='before-withdrawal').length,1);
   historyCursor=undefined;
   historyPages=undefined;
  }
  checks.push({width,reads,detailReads,relativeTime:true,loadedPagesPreserved:true,dueRefresh:true,foregroundRecovery:true,staleCursorRejected:width===1440,fileTabsPreserved:true,detailKeyboardFocus:true,longText:true,chipDraftRestored:true,exactIdSentOnce:true,stateRefresh:true,pagedDetailRefresh:true,disconnectClears:true,failureNotEmpty:true,exampleInComposer:true,existingDraftPreserved:true,emptyScheduleRowHidden:true,processingDoesNotOverlap:true,dualSource:true,internalFailurePreserved:true,hiddenPageTraversal:true,historyPositioning:true,withdrawalAnchorPreserved:true,...(width===1440?{withdrawalAutomaticallyPaged:true}:{})});await context.close();
 }
 assert.deepEqual(errors,[]);
}catch(error){failure=error;}finally{if(chrome)exit=await chrome.finish();await fixture.close();writeFileSync(join(dest,'browser-result.json'),JSON.stringify({checks,errors,exit,failure:failure?String(failure):null},null,2));}
if(failure)throw failure;assert.equal(exit.code,0);assert.equal(exit.watchdog,false);assert.equal(exit.forced,false);console.log(JSON.stringify({checks,exit}));
