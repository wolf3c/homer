import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {fixture} from './web-history-followup-fixture.mjs';
import {isolatedChrome} from './web-history-browser-cdp.mjs';

const chrome=await isolatedChrome(resolve(process.env.HOMER_BROWSER_EVIDENCE),{mockKeychain:true});
const view='.task-conversation .thread-viewport',draft='.task-conversation [contenteditable=true]';
const row=id=>'#task-message-user-'+id;
const button=label=>`Array.from(document.querySelectorAll('.task-conversation button')).find(button=>button.textContent===${JSON.stringify(label)})`;
const pause=ms=>new Promise(complete=>setTimeout(complete,ms));
try{
 for(const width of [1440,390,320]){
  const token='a'.repeat(64),f=await fixture(530,'after',false,false,token);
  const page=await chrome.page(f.server.url,width);
  let releaseRange,releaseStale,releaseSparse;
  const requests=[];
  try{
   const thread='synthetic-history',db=f.store.db;
   f.store.setMeta('mainAgentId','main:synthetic');
   const create=(title,n)=>f.tasks.createTask({agentId:'main:synthetic',threadId:thread,sourceRequestId:'request-'+n},
    {operationId:'pagination-'+n,goal:title,title,workingDirectory:process.cwd()});
   const sparse=create('合成稀疏事项',515),primary=create('合成翻页事项',9);
   const link=(n,{taskId,version},quote)=>db.prepare('UPDATE conversation_messages SET quote=? WHERE id=?')
    .run(JSON.stringify({taskReference:{taskId,version,title:'合成事项'},quote}),'user-'+n);
   link(515,sparse);
   for(const n of [9,136,262,400])link(n,primary);
   link(136,primary,{messageId:'user-9',text:'合成问题 9'});
   link(529,primary,{messageId:'user-9',text:'合成问题 9'});
   const original=f.bridge.history.page,historyState=f.bridge.history.state;
   let rangeError,aroundError,holdRange,offline=false,viewContract;
   f.bridge.history.state=async()=>{
    if(offline)throw Error('synthetic_state_unavailable');
    const state=await historyState();
    return viewContract===undefined?state:{...state,conversationView:viewContract};
   };
   f.bridge.history.page=async input=>{
    const query=input.request;
    if(!query.taskId)return original(input);
    requests.push(query);
    if(width===1440&&query.taskId===sparse.taskId&&query.before&&requests.filter(item=>item.taskId===sparse.taskId&&item.before).length===3)
     await new Promise(done=>{releaseSparse=done;});
    if(query.taskId===primary.taskId&&query.range&&holdRange){
     const fails=holdRange==='error';holdRange=undefined;
     const snapshot=fails?undefined:await original(input);
     await new Promise(done=>{releaseRange=done;});
     if(snapshot)return snapshot;
     throw Error('history_read_busy');
    }
    if(query.range&&rangeError){const code=rangeError;rangeError=undefined;throw Error(code);}
    if(query.around&&aroundError){const code=aroundError;aroundError=undefined;throw Error(code);}
    return original(query.taskId===sparse.taskId?{...input,request:{...query,limit:1}}:input);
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
   const open=async task=>{
    if(await page.evaluate(()=>document.querySelector('#task-status-trigger')?.getAttribute('aria-expanded')!=='true'))await click('#task-status-trigger');
    await click(`[data-todo-id="${task.taskId}"] [data-slot="task-status-row"]`);
    await exists(`.task-conversation[data-task-conversation="${task.taskId}"]`);
   };
   const key=async (key,virtualKey,focusView=true)=>{
    if(focusView)await page.evaluate(`document.querySelector(${JSON.stringify(view)}).focus()`);
    const event={key,code:key,windowsVirtualKeyCode:virtualKey};
    await page.command('Input.dispatchKeyEvent',{...event,type:'keyDown'});
    await page.command('Input.dispatchKeyEvent',{...event,type:'keyUp'});
   };
   const point=()=>page.evaluate(`(()=>{const r=document.querySelector(${JSON.stringify(view)}).getBoundingClientRect();
    return {x:r.left+r.width/2,y:r.top+r.height/2};})()`);
   const wheel=async deltaY=>page.command('Input.dispatchMouseEvent',{type:'mouseWheel',...await point(),deltaX:0,deltaY});
   const offset=id=>page.evaluate(`document.querySelector(${JSON.stringify(row(id))}).getBoundingClientRect().top-
    document.querySelector(${JSON.stringify(view)}).getBoundingClientRect().top`);
   const count=predicate=>requests.filter(predicate).length;
   const edit=async value=>{
    await page.evaluate(`document.querySelector(${JSON.stringify(draft)}).focus()`);
    await page.command('Input.insertText',{text:value});
   };
   const status=()=>page.evaluate(()=>document.querySelector('.task-history-notice')?.textContent);
   const awaitHold=async ready=>{for(let tries=0;!ready()&&tries<100;tries++)await pause(30);assert.ok(ready());};
   const publish=text=>f.attach(text,[],{taskId:primary.taskId,taskVersion:1}).messageId;

   await page.command('Network.enable');
   await page.command('Network.setExtraHTTPHeaders',{headers:{'X-Homer-Desktop-Access':token}});
   await page.navigate();
   await exists('.preview-main-panel [contenteditable=true]');
   await open(sparse);
   const wheelPulse=(offset,start)=>page.evaluate(`(()=>{
    const event=new WheelEvent('wheel',{deltaY:-40,bubbles:true});
    const at=${start??'performance.now()'};
    Object.defineProperty(event,'timeStamp',{value:at+${offset}});
    document.querySelector(${JSON.stringify(view)}).dispatchEvent(event);
    return at;
   })()`);
   let wheelStarted;
   if(width===1440){
    await awaitHold(()=>releaseSparse);
    wheelStarted=await wheelPulse(0);
    releaseSparse();releaseSparse=undefined;
   }
   await page.until(`!!${button('继续查找')}`,7000);
   const older=request=>request.taskId===sparse.taskId&&request.before;
   if(width===1440){
    await wheelPulse(16,wheelStarted);
    await pause(70);
   }
   assert.equal(count(older),3);
   await pause(230);
   if(width===320){
    await page.command('Emulation.setTouchEmulationEnabled',{enabled:true});
    const {x,y}=await point();
    await page.command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x,y}]});
    await page.command('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[{x,y:y+35}]});
    await page.command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   }else if(width===390)await key('Home',36);
   else await wheel(-160);
   await exists(row(515));
   assert.equal(count(older),4);

   await click('.canvas-collapse');
   await open(primary);
   await exists(row(529));
   await edit('保留的事项草稿');
   await click(row(529)+' a[href="#message-user-9"]');
   await exists(row(9));
   await page.until(`document.activeElement.matches(${JSON.stringify(row(9))})`,7000);
   assert.equal(await page.evaluate(`!!document.querySelector(${JSON.stringify(row(529))})`),false);
   const from=await offset(9);
   await key('End',35,false);
   await exists(row(136));
   assert.ok(Math.abs(await offset(9)-from)<=2,'forward paging preserves the original position');
   assert.equal(await page.evaluate(`document.activeElement.matches(${JSON.stringify(row(9))})`),true);
   const forwardReads=count(request=>request.after);
   for(const selector of [draft,row(136)+' a[href="#message-user-9"]',row(136)+' .message-actions button']){
    await exists(selector);
    await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await page.until(`document.activeElement.matches(${JSON.stringify(selector)})`,7000);
    await key('End',35,false);
   }
   assert.equal(count(request=>request.after),forwardReads,'input, link and button focus do not trigger reader paging');
   for(const id of [262,400,529]){
    await page.evaluate(`document.querySelector(${JSON.stringify(view)}).scrollTop=document.querySelector(${JSON.stringify(view)}).scrollHeight`);
    await key('End',35);
    await exists(row(id));
   }
   assert.ok(count(request=>request.after)>=4);
   await page.until(`!${button('返回最新')}`,7000);

   const applied=()=>requests.filter(request=>request.taskId===primary.taskId&&request.range).length;
   holdRange='error';
   publish('第一条新变更');
   await awaitHold(()=>releaseRange);
   const newest=publish('读取期间到达的变更'),before=applied();
   await pause(400);
   releaseRange();releaseRange=undefined;
   await exists('#task-message-'+newest);
   assert.ok(applied()>before);

   rangeError='history_read_busy';
   const manual=publish('待手动重试');
   await page.until(`!!${button('重试')}`,7000);
   const failed=applied();
   await pause(240);
   assert.equal(applied(),failed);
   await page.evaluate(`${button('重试')}.click()`);
   await exists('#task-message-'+manual);

   rangeError='history_cursor_expired';
   const scopeRecovery=count(request=>request.around);
   const recovered=publish('触发过期恢复');
   await page.until(`!!${button('返回最新')}`,7000);
   assert.equal(count(request=>request.around),scopeRecovery+1);
   await page.evaluate(`${button('返回最新')}.click()`);
   await exists('#task-message-'+recovered);

   rangeError='history_cursor_expired';aroundError='history_message_not_found';
   const unavailable=publish('旧锚点不可用');
   await page.until(`!!${button('返回最新')}`,7000);
   assert.match(await status(),/当前历史范围无法读取/);
   await exists('#task-message-'+recovered);
   await page.evaluate(`${button('返回最新')}.click()`);
   await exists('#task-message-'+unavailable);

   rangeError='mobile_packet_size_limit';
   const oversize=publish('传输超限之后应可返回最新');
   await page.until(`!!${button('返回最新')}`,7000);
   const oversized=applied();
   if(width===1440){
    const tab=title=>page.evaluate(`[...document.querySelectorAll('#canvas-panel [role=tab]')].find(tab=>tab.textContent===${JSON.stringify(title)}).click()`);
    await tab('合成稀疏事项');
    await exists(`.task-conversation[data-task-conversation="${sparse.taskId}"]`);
    await tab('合成翻页事项');
   }else{
    await click('.canvas-collapse');
    await click('.conversation-header button[aria-controls="canvas-panel"]');
   }
   await exists('#task-message-'+unavailable);
   await pause(240);
   assert.equal(applied(),oversized,'reopening retains the recovery state without requesting the same range');
   assert.match(await status(),/当前历史范围无法读取/);
   assert.equal(await page.evaluate(`!!${button('返回最新')}`),true);
   if(width===1440){
    await click(row(529)+' a[href="#message-user-9"]');
    await page.until(`document.activeElement.matches(${JSON.stringify(row(9))})`,7000);
    assert.equal(await status(),undefined);
    assert.equal(applied(),oversized,'explicit source location replaces the window without rereading the failed range');
    await key('End',35,false);
    await exists(row(136));
   }
   await page.evaluate(`${button('返回最新')}.click()`);
   await exists('#task-message-'+oversize);
   assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(draft)}).textContent`),'保留的事项草稿');
   if(width===1440){
    holdRange='snapshot';
    const message=publish('跨断线的历史快照');
    await awaitHold(()=>releaseRange);
    releaseStale=releaseRange;releaseRange=undefined;
    offline=true;f.server.publish();
    await page.until(()=>document.querySelector('.task-conversation .thread-viewport')&&document.body.textContent.includes('服务暂不可用'),7000);
    const reconnected=publish('重连读取新的范围');
    holdRange='snapshot';offline=false;f.server.publish();
    await awaitHold(()=>releaseRange);
    releaseStale();releaseStale=undefined;await pause(100);
    assert.equal(await page.evaluate(`!!document.getElementById(${JSON.stringify('task-message-'+message)})`),false);
    releaseRange();releaseRange=undefined;
    await exists('#task-message-'+reconnected);

    holdRange='snapshot';
    const muted=publish('跨标签的旧范围');
    await awaitHold(()=>releaseRange);
    releaseStale=releaseRange;releaseRange=undefined;
    await open(sparse);
    holdRange='snapshot';await open(primary);
    await awaitHold(()=>releaseRange);
    releaseStale();releaseStale=undefined;await pause(100);
    assert.equal(await page.evaluate(`!!document.getElementById(${JSON.stringify('task-message-'+muted)})`),false);
    releaseRange();releaseRange=undefined;
    await exists('#task-message-'+muted);
    assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(draft)}).textContent`),'保留的事项草稿');

    viewContract=4;f.server.publish();
    await page.until(()=>document.querySelector('.upgrade-banner button')?.textContent==='刷新界面',7000);
   }
   assert.deepEqual(page.errors,[]);
   assert.deepEqual(page.blocked,[]);
   await page.screenshot('task-conversation-pagination-'+width+'.png');
   console.log(JSON.stringify({width,sparseRequests:count(older),forwardRequests:count(request=>request.after),refreshRequests:applied()}));
  }catch(error){
   await page.screenshot('task-conversation-pagination-failed-'+width+'.png');
   console.error({width,errors:page.errors,tail:page.requests.slice(-10),tasks:requests.slice(-12)});
   throw error;
  }finally{releaseRange?.();releaseStale?.();releaseSparse?.();await page.close();await f.close();}
 }
}finally{const result=await chrome.close();console.log(JSON.stringify({chrome:result}));assert.equal(result.code,0);assert.equal(result.watchdog,false);}
