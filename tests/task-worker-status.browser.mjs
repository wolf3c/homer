import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {fixture} from './web-history-followup-fixture.mjs';
import {isolatedChrome} from './web-history-browser-cdp.mjs';

const chrome=await isolatedChrome(resolve(process.env.HOMER_BROWSER_EVIDENCE),{mockKeychain:true});
const widths=[1440,390,320];
let checks=0;
const check=(value,label)=>{assert.ok(value,label);checks++;};
const wait=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function waitFor(predicate){
 for(let attempt=0;attempt<175&&!predicate();attempt++)await wait(40);
 assert.ok(predicate(),'synthetic state or summary request arrived');
}

try{
 for(const width of widths){
  const f=await fixture(12,'after');
  const page=await chrome.page(f.server.url,width);
  let releaseSummary,releaseStale;
  try{
   const actor={agentId:'main:synthetic',threadId:'synthetic-history',sourceRequestId:'request-0'};
   f.store.setMeta('mainAgentId',actor.agentId);
   const create=title=>f.tasks.createTask(actor,{operationId:title,title,goal:title,notes:'合成工作笔记'}).taskId;
   const a=create('状态事项 A'),b=create('状态事项 B');
   const open=(operationId,workTitle)=>f.tasks.workerOpen(actor,{operationId,taskId:a,text:'合成分工',workTitle,workingDirectory:process.cwd()});
   const worker=open('first','汇总访谈原始记录并逐项核对改动');
   const run=f.tasks.claim(worker.runId);
   f.tasks.bind(run.id,run.epoch,'thread:assignment','turn:assignment');
   f.tasks.endSegment(run.id,run.epoch,{status:'completed',text:'已核对'},true);
   f.tasks.workerMessage(actor,{operationId:'followup',workerId:worker.workerId,text:'复核纪要',workTitle:'复核补货访谈纪要并逐一核对各地仓库的入库、调拨、盘点和退货记录，确认本轮差异的来源及需要继续跟进的协作事项'});
   open('second','核对库存差异');open('third');open('fourth','汇总已核对的记录');
   const entries=new Map([b,a].map(taskId=>[taskId,f.attach('合成事项入口',[],{taskId,taskVersion:1}).messageId]));

   let unavailable=false,frames=0;
   const historyState=f.bridge.history.state;
   f.bridge.history.state=async()=>{
    if(unavailable)throw Error('synthetic_state_unavailable');
    const state=await historyState();frames++;
    return {...state,runningTaskIds:[a]};
   };
   let active=0,stopping=false,ended=false,fail=false,hold=false,reads=0;
   const summary=f.bridge.taskOverview.summary;
   f.bridge.taskOverview.summary=async id=>{
    const result=await summary(id);
    if(id!==a)return result;
    reads++;
    if(fail){fail=false;throw Error('synthetic_summary_unavailable');}
    result.overview.workers.forEach((worker,index)=>{
     worker.isExecuting=index===active;
     if(index<2||worker.isExecuting)worker.run={...worker.run,status:'running',phase:worker.isExecuting?'executing':'rpc_wait'};
     if(index===0&&stopping)worker.run={...worker.run,stopRequestedAt:1};
     if(index===0&&ended)worker.run={...worker.run,status:'cancelled',phase:'ended'};
     if(index===3)worker.run={...worker.run,status:'succeeded',phase:'ended'};
    });
    if(hold){hold=false;await new Promise(resolve=>{releaseSummary=resolve;});}
    return result;
   };
   const exists=selector=>page.until(`!!document.querySelector(${JSON.stringify(selector)})`,7000);
   const click=async selector=>{
    await exists(selector);
    const point=await page.evaluate(`(()=>{
     const element=document.querySelector(${JSON.stringify(selector)});
     element.scrollIntoView({block:'nearest'});
     const box=element.getBoundingClientRect();
     return {x:box.left+box.width/2,y:box.top+box.height/2};
    })()`);
    const event={button:'left',clickCount:1,...point};
    await page.command('Input.dispatchMouseEvent',{...event,type:'mousePressed'});
    await page.command('Input.dispatchMouseEvent',{...event,type:'mouseReleased'});
   };
   const reader=id=>`.task-conversation[data-task-conversation="${id}"]`;
   const tab=title=>page.evaluate(`[...document.querySelectorAll('#canvas-panel [role=tab]')].find(node=>node.textContent===${JSON.stringify(title)}).click()`);
   const openTask=async id=>{
    const selector=`#message-${entries.get(id)} .message-task-open`;
    await exists(selector);
    await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);
    await exists(reader(id));
   };
   const details='.task-conversation-toolbar button';
   const statuses=(expected,completed='已完成')=>page.until(`JSON.stringify([...document.querySelectorAll('.task-worker-status')].map(node=>node.getAttribute('aria-label')??node.textContent))===${JSON.stringify(JSON.stringify([...expected,completed]))}`,7000);

   await page.navigate();
   await exists('.preview-main-panel [contenteditable=true]');
   if(width===1440)await openTask(b);
   await openTask(a);
   await click(details);
   await statuses(['运行中','等待中','排队中']);
   check(await page.evaluate(()=>document.querySelector('.task-conversation-info').textContent.includes('暂无工作标题')),'untitled Worker has a status');
   assert.deepEqual(await page.evaluate(()=>Array.from(document.querySelectorAll('.task-worker-timeline'),list=>[...list.children].map(item=>item.getAttribute('aria-current')))),[['true',null],['true'],['true']]);
   check(await page.evaluate(()=>document.documentElement.scrollWidth===innerWidth&&[...document.querySelectorAll('.task-worker-timeline')].every(list=>list.scrollWidth<=list.clientWidth)),'details and timelines fit the viewport');
   check(await page.evaluate(()=>{
    const [active,,,completed]=document.querySelectorAll('.task-detail-workers>li');
    const [heading,timeline]=active.children;
    const [latest,earlier]=timeline.children;
    const running=latest.querySelector('.task-worker-running');
    const marker=running.getBoundingClientRect(), axis=latest.getBoundingClientRect();
    const dot=getComputedStyle(earlier,'::before');
    const end=completed.querySelector('.task-worker-status');
    const range=document.createRange();
    range.selectNodeContents(latest.querySelector('strong'));
    const headingBox=heading.getBoundingClientRect();
    const stacked=headingBox.bottom<=axis.top;
    return end.classList.contains('sr-only')&&getComputedStyle(end).clip!=='auto'
     &&running.getAttribute('aria-label')==='运行中'
     &&getComputedStyle(latest,'::before').visibility==='hidden'&&dot.visibility==='visible'
     &&Math.abs(marker.left+marker.width/2-(axis.left+parseFloat(dot.left)+parseFloat(dot.width)/2))<.2
     &&Math.abs(marker.top+marker.height/2-(axis.top+parseFloat(getComputedStyle(latest).lineHeight)/2))<.2
     &&(stacked?range.getClientRects().length>1
      :Math.abs(axis.left-headingBox.right-12)<.2&&getComputedStyle(heading).lineHeight===getComputedStyle(latest).lineHeight);
   }),'timeline marker replaces the latest dot and aligns with the first line across widths');
   await page.screenshot('task-worker-status-'+width+'.png');
   await page.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'},{name:'prefers-reduced-motion',value:'reduce'}]});
   await page.until(()=>document.documentElement.dataset.theme==='dark',7000);
   check(await page.evaluate(()=>{
    const icon=document.querySelector('.task-worker-running svg');
    return icon.getBoundingClientRect().width===14&&getComputedStyle(icon).animationName==='none'
     &&getComputedStyle(icon).color==='rgb(215, 186, 143)';
   }),'dark theme retains the static running icon when reduced motion is enabled');
   await page.screenshot('task-worker-status-dark-'+width+'.png');

   if(width===1440){
    const publish=()=>f.server.publish();
    const before=reads;
    hold=true;publish();
    await waitFor(()=>!!releaseSummary);
    active=1;
    for(let i=0;i<3;i++){
     const previous=frames;publish();
     await waitFor(()=>frames>previous);
    }
    await wait(150);
    check(reads===before+1,'state notifications do not restart an in-flight summary');
    releaseSummary();releaseSummary=undefined;
    await statuses(['等待中','运行中','排队中']);
    check(reads===before+2,'dense notifications queue exactly one follow-up without a Run or history write');
    stopping=true;publish();
    await statuses(['停止中','运行中','排队中']);
    ended=true;publish();
    await statuses(['已取消','运行中','排队中']);
    check(true,'stop request and confirmed termination have distinct display');
    fail=true;publish();
    await statuses(['状态待确认','状态待确认','状态待确认'],'状态待确认');
    await click('.task-conversation-info [role=status] button');
    await statuses(['已取消','运行中','排队中']);
    check(true,'failed summary invalidates previous statuses until retry succeeds');

    hold=true;publish();
    await waitFor(()=>!!releaseSummary);
    releaseStale=releaseSummary;releaseSummary=undefined;
    unavailable=true;publish();
    await statuses(['状态待确认','状态待确认','状态待确认'],'状态待确认');
    active=-1;hold=true;unavailable=false;publish();
    await waitFor(()=>!!releaseSummary);
    releaseStale();releaseStale=undefined;
    await statuses(['状态待确认','状态待确认','状态待确认'],'状态待确认');
    releaseSummary();releaseSummary=undefined;
    await statuses(['已取消','等待中','排队中']);
    check(true,'recovery waits for a fresh summary and drops the pre-disconnect response');

    hold=true;publish();
    await waitFor(()=>!!releaseSummary);
    releaseStale=releaseSummary;releaseSummary=undefined;
    await tab('状态事项 B');await exists(reader(b));
    active=1;hold=true;await tab('状态事项 A');
    await waitFor(()=>!!releaseSummary);
    releaseStale();releaseStale=undefined;
    await statuses(['状态待确认','状态待确认','状态待确认'],'状态待确认');
    releaseSummary();releaseSummary=undefined;
    await statuses(['已取消','运行中','排队中']);
    check(true,'returning to a tab waits for a fresh summary and discards the previous request');
    active=2;publish();
    await statuses(['已取消','等待中','运行中']);
    check(await page.evaluate(()=>{
     const row=document.querySelector('.task-detail-workers > li:nth-child(3)');
     return !row.querySelector('ol')&&!!row.querySelector('[role=img][aria-label="运行中"]');
    }),'an active Worker without a work title retains a standalone running indicator');
   }
   assert.deepEqual(page.errors,[]);
   assert.deepEqual(page.blocked,[]);
  }catch(error){
   console.error(JSON.stringify({width,lastRequests:page.requests.slice(-12),errors:page.errors,
    statuses:await page.evaluate(()=>[...document.querySelectorAll('.task-worker-status')].map(node=>node.textContent))}));
   await page.screenshot('task-worker-status-failure-'+width+'.png');
   throw error;
  }finally{releaseSummary?.();releaseStale?.();await page.close();await f.close();}
 }
 console.log(JSON.stringify({checks,widths}));
}finally{
 const result=await chrome.close();
 console.log(JSON.stringify({chrome:result}));
 assert.equal(result.code,0);
 assert.equal(result.watchdog,false);
}
