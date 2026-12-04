import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {fixture} from './web-history-followup-fixture.mjs';
import {isolatedChrome} from './web-history-browser-cdp.mjs';

const chrome=await isolatedChrome(resolve(process.env.HOMER_BROWSER_EVIDENCE),{mockKeychain:true});
const wait=ms=>new Promise(done=>setTimeout(done,ms));
const view='.task-conversation .thread-viewport', notice='.task-conversation .task-history-notice';
const draft='.task-conversation [contenteditable=true]';
const retry=notice+' button';
const generic='暂时无法读取事项消息';
const geometry=()=>{
 const view=document.querySelector('.task-conversation .thread-viewport');
 const bounds=view.getBoundingClientRect();
 const row=view.querySelector('[data-conversation-message="'+window.__anchor+'"]');
 return {top:bounds.top,row:row?.getBoundingClientRect().top,bottom:view.scrollHeight-view.scrollTop-view.clientHeight};
};

try{
 for(const width of [1440,390]){
  const token='a'.repeat(64),f=await fixture(4,'after',false,false,token);
  const page=await chrome.page(f.server.url,width);
  const pending=new Set();
  let nextRead,held,primaryAfter=0;
  try{
   const thread='synthetic-history',actor='main:synthetic';
   f.store.setMeta('mainAgentId',actor);
   const create=(title,n)=>f.tasks.createTask({agentId:actor,threadId:thread,sourceRequestId:'request-'+n},
    {operationId:'refresh-task-'+n,goal:title,title,workingDirectory:process.cwd()});
   const primary=create('合成刷新事项',0),other=create('合成其他事项',1);
   const draftImage={assetId:'asset-00000000-0000-4000-8000-000000000001',revision:1,filename:'合成草稿.png',kind:'image',state:'ready',mime:'image/png',size:68,error:null};
   if(width===1440){
    f.bridge.media.checkDraft=async()=>({available:true});
    f.bridge.media.previewDraft=async()=>({mime:'image/png',data:'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a2ioAAAAASUVORK5CYII='});
    const draftKey='homer-draft:task:'+JSON.stringify([thread,primary.taskId]);
    const snapshot={text:'',requestId:'synthetic-image-draft',attachments:[draftImage]};
    await page.command('Page.addScriptToEvaluateOnNewDocument',{source:`sessionStorage.setItem(${JSON.stringify(draftKey)},${JSON.stringify(JSON.stringify(snapshot))})`});
   }
   const attach=(text,task)=>f.attach(text,[],task&&{taskId:task.taskId,taskVersion:task.version}).messageId;
   const rows=Array.from({length:44},(_,i)=>attach('合成正文 '+i+'。'+'阅读位置。'.repeat(24),primary));
   const otherRow=attach('另一事项入口',other);
   const state=f.bridge.history.state,read=f.bridge.history.page;
   f.bridge.history.state=async()=>{
    const snapshot=await state();
    return {...snapshot,messages:snapshot.messages.map(message=>{
     const task=message.id===rows.at(-1)?primary:message.id===otherRow?other:undefined;
     return task?{...message,createdTasks:[{taskId:task.taskId,title:task===primary?'合成刷新事项':'合成其他事项'}]}:message;
    })};
   };
   f.bridge.history.page=async input=>{
    if(input.request.taskId===primary.taskId&&input.request.after)primaryAfter++;
    const result=await read(input);
    if(input.request.taskId===primary.taskId&&input.request.range&&nextRead){
     const code=nextRead;nextRead=undefined;
     await new Promise(done=>{
      const release=()=>{pending.delete(release);done();};
      held={release,revision:result.revision};pending.add(release);
     });
     if(code!=='snapshot')throw Error(code);
    }
    return result;
   };
   const instrument=()=>{
    const dispatch=EventTarget.prototype.dispatchEvent;
    EventTarget.prototype.dispatchEvent=function(event){
     if(event.type==='state'&&typeof event.data==='string')window.__revision=JSON.parse(event.data).history?.page.revision;
     return dispatch.call(this,event);
    };
   };
   await page.command('Page.addScriptToEvaluateOnNewDocument',{source:'('+instrument.toString()+')()'});
   await page.command('Network.enable');
   await page.command('Network.setExtraHTTPHeaders',{headers:{'X-Homer-Desktop-Access':token}});
   await page.navigate();

   const exists=selector=>page.until(`!!document.querySelector(${JSON.stringify(selector)})`,7000);
   const click=async selector=>{await exists(selector);await page.evaluate(`document.querySelector(${JSON.stringify(selector)}).click()`);};
   const open=title=>click('button.message-created-task-open[title="'+title+'"]');
   const row=id=>view+' [data-conversation-message="'+id+'"]';
   const publish=async(task)=>{
    const id=attach('合成对话更新 '+f.reader.revision,task),revision=f.reader.revision;
    await page.until(`window.__revision===${revision}`,7000);
    return id;
   };
   const take=async()=>{
    for(let i=0;i<250&&!held;i++)await wait(10);
    assert.ok(held,'expected a task range read');
    const request=held;held=undefined;return request;
   };
   const shown=()=>page.until(`document.querySelector(${JSON.stringify(notice)})?.textContent.includes(${JSON.stringify(generic)})`,7000);
   const clear=()=>page.until(`!document.querySelector(${JSON.stringify(notice)})`,7000);
   const atBottom=()=>page.evaluate(async()=>{
    document.querySelector('.task-conversation .thread-viewport').scrollTop=1e8;
    // Let the browser dispatch the scroll event before changing tabs.
    await new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done)));
   });
   const near=(a,b)=>assert.ok(Math.abs(a-b)<=1,`${a} differs from ${b}`);

   await open('合成刷新事项');
   await exists(row(rows.at(-1)));
   await page.evaluate(()=>{
    const viewport=document.querySelector('.task-conversation .thread-viewport');
    viewport.scrollTop=Math.round((viewport.scrollHeight-viewport.clientHeight)/2);
    const top=viewport.getBoundingClientRect().top;
    window.__anchor=[...viewport.querySelectorAll('[data-conversation-message]')]
     .find(message=>message.getBoundingClientRect().bottom>top+70).dataset.conversationMessage;
    window.__genericCount=0;
    new MutationObserver(records=>{
     for(const change of records)for(const node of change.addedNodes)
      if(node.nodeType===1&&node.matches('.task-history-notice')&&node.textContent.includes('暂时无法读取事项消息'))window.__genericCount++;
    }).observe(document.querySelector('.task-conversation'),{subtree:true,childList:true});
   });
   await page.evaluate(`document.querySelector(${JSON.stringify(draft)}).focus({preventScroll:true})`);
   await page.command('Input.insertText',{text:'保留的事项草稿'});
   await page.evaluate(`document.querySelector(${JSON.stringify(draft)}).blur()`);
   const initial=await page.evaluate(geometry);
   nextRead='snapshot';
   await publish();
   let current=await take();
   for(let i=0;i<3;i++){
    const id=await publish(i===2?primary:undefined);
    assert.ok(await page.evaluate('window.__revision')>current.revision);
    if(i<2)nextRead='snapshot';
    current.release();
    if(i<2)current=await take();
    else await exists(row(id));
   }
   assert.equal(await page.evaluate('window.__genericCount'),0,'superseded background reads do not show an error');
   near((await page.evaluate(geometry)).row,initial.row);

   nextRead='history_read_busy';
   await publish();
   current=await take();current.release();
   await shown();
   const failed=await page.evaluate(geometry);
   assert.ok(failed.top>initial.top,'the inline notice takes space above the viewport');
   near(failed.row,initial.row);

   nextRead='history_read_busy';
   await click(retry);
   current=await take();
   await shown();
   assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(retry)}).disabled`),true);
   current.release();
   await page.until(`document.querySelector(${JSON.stringify(retry)})?.disabled===false`,7000);

   nextRead='snapshot';
   const recovered=await publish(primary);
   current=await take();
   await shown();
   current.release();
   await exists(row(recovered));
   await clear();
   near((await page.evaluate(geometry)).row,initial.row);
   assert.equal(await page.evaluate('window.__genericCount'),1,'the same error remained mounted throughout retry');
   assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(draft)}).textContent`),'保留的事项草稿');

   if(width===1440){
    const image='.task-conversation [aria-label^="编辑 合成草稿.png 的批注"]';
    const closeImage='.canvas-tab-close[aria-label="关闭合成草稿.png"]';
    await exists(image);
    await page.evaluate(()=>{
     window.__reader=document.querySelector('.task-conversation .thread-viewport');
     window.__draft=document.querySelector('.task-conversation [contenteditable=true]');
    });
    nextRead='history_read_busy';
    await publish();
    current=await take();current.release();
    await shown();
    const beforeImage=await page.evaluate(geometry);
    await click(image);
    await page.until(()=>document.querySelector('.image-annotation img')?.naturalWidth===1,7000);
    assert.equal(await page.evaluate(()=>window.__reader.isConnected&&window.__reader.clientHeight===0),true);
    const updated=await publish(primary);
    await exists(row(updated));
    await clear();
    await click(closeImage);
    await page.until(()=>window.__reader.clientHeight>0,7000);
    assert.equal(await page.evaluate(()=>window.__draft===document.querySelector('.task-conversation [contenteditable=true]')),true);
    near((await page.evaluate(geometry)).row,beforeImage.row);

    await atBottom();
    await click(image);
    await page.until(()=>document.querySelector('.image-annotation img')?.naturalWidth===1,7000);
    await exists(row(await publish(primary)));
    await click(closeImage);
    await page.until(()=>window.__reader.clientHeight>0,7000);
    near((await page.evaluate(geometry)).bottom,0);

    await click(image);
    await page.until(()=>document.querySelector('.image-annotation img')?.naturalWidth===1,7000);
    nextRead='history_cursor_expired';
    await publish();
    current=await take();current.release();
    await page.until(()=>[...document.querySelectorAll('.task-conversation button')].some(button=>button.textContent==='返回最新'),7000);
    await clear();
    await click(closeImage);
    await page.until(()=>window.__reader.clientHeight>0,7000);
    await page.evaluate(()=>[...document.querySelectorAll('.task-conversation button')].find(button=>button.textContent==='返回最新').click());
    await page.until(()=>![...document.querySelectorAll('.task-conversation button')].some(button=>button.textContent==='返回最新'),7000);
   }

   await atBottom();
   nextRead='history_read_busy';
   await publish();
   current=await take();current.release();
   await shown();
   near((await page.evaluate(geometry)).bottom,0);

   nextRead='mobile_packet_size_limit';
   await publish();
   current=await take();current.release();
   await page.until(`document.querySelector(${JSON.stringify(notice)})?.textContent.includes('当前历史范围无法读取')`,7000);
   assert.equal(await page.evaluate(`!!document.querySelector(${JSON.stringify(retry)})`),false);
   near((await page.evaluate(geometry)).bottom,0);
   await page.evaluate(()=>[...document.querySelectorAll('.task-conversation button')].find(button=>button.textContent==='返回最新').click());
   await clear();
   near((await page.evaluate(geometry)).bottom,0);

   await page.evaluate(`document.querySelector(${JSON.stringify(view)}).dispatchEvent(new WheelEvent('wheel',{deltaY:-100,bubbles:true}))`);
   await page.evaluate(`document.querySelector(${JSON.stringify(view)}).scrollTop=0`);
   await exists(row(rows[0]));

   if(width===1440){
    nextRead='snapshot';
    await publish(primary);
    const late=await take();
    await open('合成其他事项');
    await exists(row(otherRow));
    const afterBeforeRelease=primaryAfter;
    late.release();
    await wait(150);
    assert.equal(primaryAfter,afterBeforeRelease,'a cancelled range cannot continue to the tail');
    assert.equal(await page.evaluate(`!!document.querySelector(${JSON.stringify(row(rows[0]))})`),false);
    await click('[role=tab][aria-label="合成刷新事项"]');
    await exists(row(rows.at(-1)));
    assert.equal(await page.evaluate(`document.querySelector(${JSON.stringify(draft)}).textContent`),'保留的事项草稿');
   }
   assert.deepEqual(page.errors,[]);
   assert.deepEqual(page.blocked,[]);
   assert.deepEqual(f.submitted,[]);
   await page.screenshot('task-conversation-refresh-'+width+'.png');
   console.log(JSON.stringify({width,lateResponse:width===1440,draftImage:width===1440,refresh:true,anchor:true,bottom:true,retry:true,recovery:true,paging:true}));
  }catch(error){
   await page.screenshot('task-conversation-refresh-failed-'+width+'.png');
   throw error;
  }finally{for(const release of pending)release();await page.close();await f.close();}
 }
}finally{
 const result=await chrome.close();
 console.log(JSON.stringify({chrome:result}));
 assert.equal(result.code,0);assert.equal(result.watchdog,false);
}
