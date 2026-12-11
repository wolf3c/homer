// Isolated production UI, real media/queue storage, and a synthetic held engine.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {queueBrowserFixture,queueUntil} from './fixtures/message-queue-browser-server.ts';
import {openBrowser} from './helpers/image-zoom-browser.mjs';

const dir=resolve(process.env.HOMER_BROWSER_EVIDENCE??'.codex/scratch/draft-preview-browser');
mkdirSync(dir,{recursive:true});
const fixture=await queueBrowserFixture(process.env.HISTORY_FOLLOWUP_BUILD??'dist/web',0,join(dir,'host'));
let chrome,exit;
try{
 chrome=await openBrowser(dir,{mockKeychain:true});
 for(const width of [1360,390]){
  const context=await chrome.browser.newContext({viewport:{width,height:900},hasTouch:width===390});
  const page=await context.newPage(),errors=[];
  page.on('pageerror',error=>errors.push(error.message));
  page.setDefaultTimeout(8000);
  try{
   await page.goto(fixture.server.url);
   const bytes=Buffer.from(await page.evaluate(()=>{
    const c=document.createElement('canvas');c.width=240;c.height=120;
    const ctx=c.getContext('2d');ctx.fillStyle='#e7e8de';ctx.fillRect(0,0,240,120);
    ctx.font='18px sans-serif';ctx.fillStyle='#253526';ctx.fillText('Synthetic room',10,28);ctx.fillRect(30,64,80,30);
    return c.toDataURL().split(',')[1];
   }),'base64');
   const file=join(dir,'synthetic-'+width+'.png');writeFileSync(file,bytes);
   await page.locator('input[type=file]').setInputFiles(file);
   const tile=page.locator('.aui-attachment-tile[role=button]');
   await tile.waitFor();
   const preview=page.locator('#canvas-panel'),open=()=>tile.click();
   const enter=()=>preview.getByRole('button',{name:'批注',exact:true}).click();
   const uploadCount=()=>fixture.app.store.db.prepare('SELECT count(*) as count FROM media_web_uploads').get().count;
   const count=uploadCount();
   const draw=async(text,left,save=true,top=.18)=>{
    const image=preview.locator('.image-annotation img');
    await image.scrollIntoViewIfNeeded();
    const box=await image.boundingBox();
    assert.ok(box);
    const start={x:box.x+left*box.width,y:box.y+top*box.height};
    const end={x:start.x+.27*box.width,y:start.y+(top>.5?.23:.44)*box.height};
    if(width===390){
     const touch=await context.newCDPSession(page);
     await touch.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[start]});
     await touch.send('Input.dispatchTouchEvent',{type:'touchMove',touchPoints:[end]});
     await touch.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
     await touch.detach();
    }else{
     await page.mouse.move(start.x,start.y);await page.mouse.down();await page.mouse.move(end.x,end.y,{steps:6});await page.mouse.up();
    }
    const form=preview.locator('.annotation-comment-form');
    await form.locator('textarea').fill(text);
    if(save){
     await form.locator('button[type=submit]').click();
     await form.waitFor({state:'hidden'});
     await page.waitForFunction(()=>document.activeElement?.matches('.composer-input [contenteditable=true]'));
     if(width===390)await preview.waitFor({state:'hidden'});
    }
    return form;
   };
   await open();
   await preview.getByRole('button',{name:'新建标签页'}).click();
   await preview.getByRole('tab',{name:'synthetic-'+width+'.png',exact:true}).click();
   await enter();
   const pending=await draw('应该取消的备注',.12,false);
   const dirtyNotice=preview.getByText('请先保存或取消正在编辑的批注。',{exact:true});
   for(const action of [
    ()=>preview.getByRole('button',{name:'退出图片批注'}).click(),
    ()=>preview.getByRole('button',{name:'收起预览'}).click(),
    ()=>preview.getByRole('button',{name:'关闭synthetic-'+width+'.png'}).click(),
    ()=>preview.getByRole('button',{name:'新建标签页'}).click(),
    ()=>preview.getByRole('tab',{name:'打开内容',exact:true}).click(),
    ()=>page.keyboard.press('Escape'),
   ]){
    await action();await dirtyNotice.waitFor();
    assert.equal(await pending.locator('textarea').inputValue(),'应该取消的备注');
   }
   await pending.getByRole('button',{name:'取消',exact:true}).click();
   await pending.waitFor({state:'hidden'});
   assert.equal(await preview.locator('.image-region-number').count(),0);
   await draw('改标题',.12);
   assert.equal(await page.locator('.composer-area .annotation-chips').count(),1);
   if(width===390){await open();await enter();}
   await draw('改底色',.57);
   assert.equal(await page.locator('.composer-area .annotation-chips').count(),2);
   assert.equal(await preview.getByRole('button',{name:'完成',exact:true}).count(),0);
   await page.screenshot({path:join(dir,'saved-draft-'+width+'.png')});
   assert.equal(uploadCount(),count);
   await page.reload();
   await open();
   await preview.locator('.image-region-number').last().waitFor();
   assert.deepEqual(await preview.locator('.image-region-number').allTextContents(),['1','2']);
   await preview.getByRole('button',{name:'收起预览'}).click();
   fixture.release();
   const sendButton=page.getByRole('button',{name:'发送消息',exact:true});
   await sendButton.waitFor();
   const sent=page.waitForResponse(response=>response.url().endsWith('/api/messages')&&response.request().method()==='POST');
   await sendButton.click();
   const receipt=await sent;
   assert.ok(receipt.ok(),await receipt.text());
   const input=receipt.request().postDataJSON();
   assert.equal(input.attachments?.length,1);
   assert.deepEqual(fixture.app.media.readAttachment(input.attachments[0]).bytes,bytes);
   const notes=(input.resourceReferences??[input.resourceReference])[0].annotations;
   assert.deepEqual(notes.map(note=>note.comment),['改标题','改底色']);
   await queueUntil(()=>!!fixture.app.history.inputs(fixture.app.store.meta('mainThread'),[input.requestId]).get(input.requestId));
   const history=page.getByRole('button',{name:'预览 synthetic-'+width+'.png',exact:true});
   await history.click();
   await preview.locator('.image-region-number').last().waitFor();
   assert.equal(await preview.getByRole('tab',{name:'synthetic-'+width+'.png',exact:true}).count(),1);
   assert.deepEqual(await preview.locator('.image-region-number').allTextContents(),['1','2']);
   await page.screenshot({path:join(dir,'sent-image-preview-'+width+'.png')});
   await enter();
   assert.equal(await preview.locator('.image-region-number').count(),0);
   if(width===1360){
    let releaseUpload,uploadStarted;
    const started=new Promise(resolve=>{uploadStarted=resolve;});
    await page.route('**/api/uploads',async route=>{
     await new Promise(resolve=>{releaseUpload=resolve;uploadStarted();});
     await route.fulfill({status:500,json:{error:'synthetic_save_failure'}});
    },{times:1});
    const form=await draw('历史图的新一轮意见',.17,false);
    await form.getByRole('button',{name:'保存',exact:true}).click();
    await started;
    try{
     await preview.getByRole('button',{name:'收起预览'}).click();
     await dirtyNotice.waitFor();
     assert.equal(await form.locator('textarea').inputValue(),'历史图的新一轮意见');
     assert.equal(await page.locator('.composer-area .annotation-chips').count(),0);
    }finally{releaseUpload();}
    await form.getByRole('alert').filter({hasText:/上传|synthetic_save_failure/}).waitFor();
    assert.equal(await form.locator('textarea').inputValue(),'历史图的新一轮意见');
    await form.getByRole('button',{name:'保存',exact:true}).click();
    await form.waitFor({state:'hidden'});
    await draw('继续追加第二条',.59);
    assert.equal(await page.locator('.composer-area .annotation-chips').count(),2);
    // Sending still uses the confirmed draft while the open form holds another note.
    const unsaved=await draw('发送时未保存的备注',.28,false,.72);
    await history.click();
    await dirtyNotice.waitFor();
    assert.equal(await unsaved.locator('textarea').inputValue(),'发送时未保存的备注');
   }else{
    await draw('历史图的新一轮意见',.17);
   }
   assert.match(await page.locator('.composer-area .annotation-chips').first().innerText(),/历史图的新一轮意见/);
   assert.equal(uploadCount(),count+1);
   fixture.release();
   await sendButton.waitFor();
   const secondSend=page.waitForResponse(response=>response.url().endsWith('/api/messages')&&response.request().method()==='POST');
   await sendButton.click();
   const secondReceipt=await secondSend;
   assert.ok(secondReceipt.ok(),await secondReceipt.text());
   const secondInput=secondReceipt.request().postDataJSON();
   assert.equal(secondInput.attachments?.length,1);
   assert.deepEqual(fixture.app.media.readAttachment(secondInput.attachments[0]).bytes,bytes);
   const sentNotes=(secondInput.resourceReferences??[secondInput.resourceReference])[0].annotations.map(note=>note.comment);
   assert.deepEqual(sentNotes,width===1360?['历史图的新一轮意见','继续追加第二条']:['历史图的新一轮意见']);
   if(width===1360){
    const form=preview.locator('.annotation-comment-form');
    await form.getByRole('button',{name:'保存',exact:true}).click();
    await form.getByText('当前草稿已变化，请取消后重新打开。').waitFor();
    assert.equal(await page.locator('.composer-area .annotation-chips').count(),0);
    await form.getByRole('button',{name:'取消',exact:true}).click();
   }
   assert.deepEqual(errors,[]);
   console.log(width+'px: immediate save, protected exit, original reuse, reload and sent notes verified');
  }catch(error){
   await page.screenshot({path:join(dir,'failure-'+width+'.png')});
   console.error(await page.locator('.composer-area').innerText(),errors);
   throw error;
  }finally{await context.close();}
 }
}finally{
 exit=await chrome?.finish();await fixture.close();
}
assert.equal(exit?.confirmed,true);assert.equal(exit.code,0);assert.equal(exit.watchdog,false);
