import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {composerFixture} from './fixtures/composer-browser-server.mjs';
import {openBrowser} from './helpers/image-zoom-browser.mjs';

const destination=join(resolve(process.env.HOMER_BROWSER_EVIDENCE),'preview-toggle');
const webDir=resolve(process.env.HOMER_COMPONENT_BUILD??process.env.HISTORY_FOLLOWUP_BUILD);
mkdirSync(destination,{recursive:true});
const bytes=Buffer.from('# 合成成果\n\n用于核对预览切换与文件标签。');
const sha256=createHash('sha256').update(bytes).digest('hex');
const artifacts=Array.from({length:100},(_,i)=>({
 id:'preview-file-'+i,messageId:'synthetic-result',assetId:'asset-00000000-0000-4000-8000-0000000000'+String(i).padStart(2,'0'),
 revision:1,sha256,title:(i+1)+' 预览标签和工具栏的合成长文件名.md',
}));
const fixture=await composerFixture({webDir,beforeDir:webDir,branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-256.png'),resource(req,res){
 res.writeHead(200,{'Content-Type':'text/markdown','X-Homer-Artifact-Hash':sha256});res.end(bytes);
}});
const conversation={messages:[{id:'synthetic-result',threadId:'composer-review',requestId:'synthetic-request',role:'assistant',text:'这五份合成文件用于核对 Preview 的打开、收起与标签切换。',status:'completed',createdAt:1700000000000}],artifacts:artifacts.slice(0,5),features:{taskOverview:true}};
let browser,exit,failure;
const checks=[];
const appearance=button=>button.evaluate(async node=>{
 await Promise.all(node.getAnimations().map(animation=>animation.finished.catch(()=>{})));
 const {width,height}=node.getBoundingClientRect(),icon=node.querySelector('svg').getBoundingClientRect(),style=getComputedStyle(node);
 return {width,height,iconWidth:icon.width,iconHeight:icon.height,background:style.backgroundColor,color:style.color,radius:style.borderRadius};
});
const focusOutline=button=>button.evaluate(node=>{
 const {outlineColor,outlineOffset,outlineStyle,outlineWidth}=getComputedStyle(node);
 return {outlineColor,outlineOffset,outlineStyle,outlineWidth,visible:node.matches(':focus-visible')};
});
try{
 browser=await openBrowser(destination,{mockKeychain:true});
 for(const width of [1440,768,700,699,390,320]){
  fixture.reset(conversation);
  const context=await browser.browser.newContext({viewport:{width,height:800},hasTouch:width<700});
  await context.route('**/*',route=>new URL(route.request().url()).origin===fixture.url?route.continue():route.abort());
  try{
   const page=await context.newPage(),errors=[];
   page.on('pageerror',error=>errors.push(String(error)));
   await page.goto(fixture.url);
   const open=page.getByRole('button',{name:/^预览(?:，已打开 \d+ 个标签)?$/});
   const badge=open.locator('.status-entry-count');
   const checkCount=async count=>{
    await page.getByRole('button',{name:count?`预览，已打开 ${count} 个标签`:'预览',exact:true}).waitFor({timeout:5000});
    if(!count){
     assert.equal(await badge.count(),0);
     return;
    }
    assert.equal(await badge.textContent(),String(count>99?'99+':count));
    assert.equal(await badge.getAttribute('aria-hidden'),'true');
    const box=await badge.boundingBox();
    assert.ok(box&&box.x>=0&&box.x+box.width<=width);
   };
   const close=page.getByRole('button',{name:'收起预览',exact:true});
   const panel=page.locator('#canvas-panel');
   const active=panel.locator('[role=tab][aria-selected=true]');
   const newTab=panel.getByRole('button',{name:'新建标签页',exact:true});
   const homeTab=panel.getByRole('tab',{name:'打开内容',exact:true});
   const content=panel.getByRole('heading',{name:'合成成果',exact:true});
   const first=page.getByRole('button',{name:'预览 '+artifacts[0].title,exact:true});
   await checkCount(0);
   const openBounds=await open.boundingBox();
   assert.equal(await open.getAttribute('aria-expanded'),'false');
   if(width===1440)await page.screenshot({path:join(destination,'closed-1440.png')});
   const openAppearance=await appearance(open);
   const openPosition=await open.evaluate(node=>{
    const button=node.getBoundingClientRect(),header=node.closest('.conversation-header').getBoundingClientRect();
    return {top:button.top-header.top,right:header.right-button.right};
   });
   await open.hover();
   const openHover=await appearance(open);
   await page.mouse.move(5,150);
   await open.focus();
   const openFocus=await focusOutline(open);
   await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.activeElement?.matches('[role=tab][aria-selected=true]'));
   assert.equal(await active.getAttribute('aria-label'),'打开内容');
   await panel.getByRole('heading',{name:'打开内容',exact:true}).waitFor();
   if(width===1440||width===390)await page.screenshot({path:join(destination,'home-'+width+'.png')});
   assert.equal(await panel.getByRole('button',{name:/^打开网页/}).count(),0);
   assert.equal(await panel.getByRole('button',{name:/^查看文件/}).count(),0);
   assert.equal(await panel.getByRole('button',{name:/^收藏/}).count(),0);
   await panel.getByRole('button',{name:/^定时任务/}).press('Enter');
   await panel.getByRole('tab',{name:'定时任务',selected:true}).waitFor();
   await page.waitForFunction(()=>document.activeElement?.getAttribute('role')==='tab'&&document.activeElement?.getAttribute('aria-selected')==='true');
   await panel.getByRole('button',{name:'关闭定时任务',exact:true}).click();
   await panel.waitFor({state:'hidden'});
   await page.waitForFunction(()=>document.activeElement?.matches('.conversation-header [aria-controls=canvas-panel]'));
   await page.keyboard.press('Enter');
   await homeTab.waitFor();
   await close.focus();
   const closeFocus=await focusOutline(close);
   await page.keyboard.press('Space');await panel.waitFor({state:'hidden'});
   await page.waitForFunction(()=>document.activeElement?.matches('.conversation-header [aria-controls=canvas-panel]'));
   await page.keyboard.press('Enter');
   await homeTab.waitFor();
   await panel.getByRole('button',{name:'关闭打开内容',exact:true}).press('Enter');
   await panel.waitFor({state:'hidden'});
   await page.waitForFunction(()=>document.activeElement?.matches('.conversation-header [aria-controls=canvas-panel]'));
   await first.click();await content.waitFor();
   await close.click();await checkCount(1);
   assert.deepEqual(await open.boundingBox(),openBounds);
   if(width<700)await first.tap();else await first.click();
   assert.equal(await panel.getByRole('tab').count(),1,'reopening the same file reuses its tab');
   for(const artifact of conversation.artifacts.slice(1)){
    if(width<700&&await panel.isVisible())await close.click();
    await page.getByRole('button',{name:'预览 '+artifact.title,exact:true}).click();
    await content.waitFor();
   }
   assert.equal(await open.count(),0,'the conversation opener is absent from the accessibility tree while preview is open');
   assert.equal(await close.count(),1);
   assert.equal(await close.getAttribute('aria-controls'),'canvas-panel');
   assert.equal(await close.getAttribute('aria-expanded'),'true');
   const layout=await close.evaluate(button=>{
    const panel=button.closest('#canvas-panel'),rail=panel.querySelector('.canvas-tab-rail');
    const rect=button.getBoundingClientRect(),section=panel.getBoundingClientRect();
    return {width:rect.width,height:rect.height,top:rect.top-section.top,right:section.right-rect.right,
     railRight:rail.getBoundingClientRect().right,buttonLeft:rect.left,scrolling:rail.scrollWidth>rail.clientWidth,
     modal:panel.getAttribute('aria-modal')==='true',overflow:document.documentElement.scrollWidth>innerWidth};
   });
   assert.equal(layout.modal,width<700);assert.equal(layout.overflow,false);
   assert.ok(layout.buttonLeft>=layout.railRight);
   assert.equal(layout.scrolling,true);
   const rail=panel.getByRole('tablist');
   const beforeScroll=await close.boundingBox();
   const scroll=await rail.evaluate(node=>{
    const previous=node.scrollLeft;
    node.scrollLeft=previous>0?0:node.scrollWidth;
    return {previous,current:node.scrollLeft};
   });
   assert.notEqual(scroll.current,scroll.previous);
   assert.deepEqual(await close.boundingBox(),beforeScroll);
   await rail.evaluate((node,previous)=>{node.scrollLeft=previous;},scroll.previous);
   const last=conversation.artifacts.at(-1);
   const lastSource=page.getByRole('button',{name:'预览 '+last.title,exact:true});
   assert.equal(await active.getAttribute('aria-label'),last.title);
   await panel.locator('.preview-toolbar [data-slot=file-download]').waitFor();
   await page.mouse.move(5,150);
   await page.screenshot({path:join(destination,'open-'+width+'.png')});
   const closeAppearance=await appearance(close);
   await close.hover();
   const closeHover=await appearance(close);
   if(width===1440)await page.screenshot({path:join(destination,'hover-1440.png')});
   assert.deepEqual(closeAppearance,openAppearance,'both Preview toggles share the same resting appearance and hit target');
   assert.equal(closeAppearance.width,44);assert.equal(closeAppearance.height,44);
   assert.equal(closeAppearance.iconWidth,18);assert.equal(closeAppearance.iconHeight,18);
   assert.deepEqual(closeHover,openHover);
   assert.notEqual(closeHover.background,closeAppearance.background);
   assert.deepEqual(closeFocus,openFocus);
   assert.equal(closeFocus.visible,true);assert.equal(closeFocus.outlineWidth,'1px');
   assert.deepEqual({top:layout.top,right:layout.right},openPosition);
   await close.click();await panel.waitFor({state:'hidden'});
   await page.waitForFunction(title=>document.activeElement?.getAttribute('aria-label')==='预览 '+title,last.title);
   assert.equal(await lastSource.evaluate(node=>node===document.activeElement),true);
   await checkCount(5);
   assert.deepEqual(await open.boundingBox(),openBounds);
   if([1440,390,320].includes(width))await page.screenshot({path:join(destination,'count-'+width+'.png')});
   await open.focus();await page.keyboard.press('Enter');
   await page.waitForFunction(()=>document.activeElement?.matches('[role=tab][aria-selected=true]'));
   assert.equal(await active.getAttribute('aria-label'),last.title);
   assert.equal(await panel.getByRole('tab').count(),conversation.artifacts.length);
   await content.waitFor();
   const existingTitles=await panel.getByRole('tab').evaluateAll(tabs=>tabs.map(tab=>tab.getAttribute('aria-label')));
   const addBounds=await newTab.boundingBox();
   if(width<700)await newTab.tap();else await newTab.press('Enter');
   await panel.getByRole('tab',{name:'打开内容',selected:true}).waitFor();
   await page.waitForFunction(()=>document.activeElement?.matches('[role=tab][aria-selected=true]'));
   assert.deepEqual(await newTab.boundingBox(),addBounds);
   await newTab.press('Enter');
   assert.equal(await homeTab.count(),1);
   await panel.getByRole('tab',{name:last.title,exact:true}).click();
   await newTab.press('Enter');
   assert.equal(await homeTab.count(),1);
   if(width===1440||width===390)await page.screenshot({path:join(destination,'home-with-tabs-'+width+'.png')});
   if(width===1440){
    const separator=page.locator('.preview-separator'),bounds=await separator.boundingBox();
    await page.mouse.move(bounds.x+bounds.width/2,bounds.y+bounds.height/2);
    await page.mouse.down();await page.mouse.move(width-2,bounds.y+bounds.height/2,{steps:12});await page.mouse.up();
    await page.waitForFunction(()=>Math.abs(document.querySelector('#canvas-panel').getBoundingClientRect().width-181)<1);
    const add=await newTab.boundingBox(),collapse=await close.boundingBox();
    assert.ok(add.x+add.width<=collapse.x&&collapse.x+collapse.width<=width);
    await page.screenshot({path:join(destination,'home-with-tabs-181.png')});
    const narrowBounds=await separator.boundingBox();
    await page.mouse.move(narrowBounds.x+narrowBounds.width/2,bounds.y+bounds.height/2);
    await page.mouse.down();await page.mouse.move(bounds.x,bounds.y+bounds.height/2,{steps:12});await page.mouse.up();
   }
   await panel.getByRole('button',{name:/^定时任务/}).press('Enter');
   await panel.getByRole('tab',{name:'定时任务',selected:true}).waitFor();
   assert.deepEqual(await panel.getByRole('tab').evaluateAll(tabs=>tabs.map(tab=>tab.getAttribute('aria-label'))),[...existingTitles,'定时任务']);
   await newTab.press('Enter');
   await panel.getByRole('button',{name:/^定时任务/}).press('Enter');
   await panel.getByRole('tab',{name:'定时任务',selected:true}).waitFor();
   assert.equal(await homeTab.count(),0);
   assert.equal(await panel.getByRole('tab',{name:'定时任务',exact:true}).count(),1);
   await panel.getByRole('button',{name:'关闭定时任务',exact:true}).click();
   await panel.getByRole('tab',{name:last.title,selected:true}).waitFor();
   await newTab.press('Enter');
   await panel.getByRole('button',{name:'关闭打开内容',exact:true}).press('Enter');
   await panel.getByRole('tab',{name:last.title,selected:true}).waitFor();
   await page.waitForFunction(()=>document.activeElement?.matches('[role=tab][aria-selected=true]'));
   await close.focus();await page.keyboard.press('Enter');await panel.waitFor({state:'hidden'});
   await page.waitForFunction(title=>document.activeElement?.getAttribute('aria-label')==='预览 '+title,last.title);
   await open.press('Enter');await active.waitFor();
   await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});
   await page.waitForFunction(()=>document.activeElement?.matches('.conversation-header [aria-controls=canvas-panel]'));
   assert.ok(await first.isVisible());
   await open.click();await active.waitFor();
   await panel.getByRole('button',{name:'关闭文件：'+last.title,exact:true}).click();
   await close.click();await checkCount(4);
   await open.click();await active.waitFor();
   const closeFile=panel.locator('.canvas-tab-close').first();
   for(let i=0;i<4;i++)await closeFile.click();
   await checkCount(0);

   if(width===1440||width===390){
    fixture.update({artifacts});
    for(const [index,artifact] of artifacts.entries()){
     // Let the synthetic file source open each additional tab without scrolling the file list.
     // Narrow Preview is modal, so collapse it before opening the next file.
     if(width<700&&await panel.isVisible())await close.click();
     await page.getByRole('button',{name:'预览 '+artifact.title,exact:true}).evaluate(node=>node.click());
     await panel.getByRole('tab',{name:artifact.title,exact:true}).waitFor();
     if(index===98){
      await close.click();await checkCount(99);
     }
    }
    await close.click();await checkCount(100);
    assert.deepEqual(await open.boundingBox(),openBounds);
    await page.screenshot({path:join(destination,'count-100-'+width+'.png')});
   }else{
    await first.click();await content.waitFor();
    await close.click();await checkCount(1);
   }
   fixture.update({threadId:'other-thread',messages:[],artifacts:[]});
   await page.getByText('主对话标识发生变化，已暂停发送。请检查服务配置。',{exact:true}).waitFor();
   await checkCount(width===1440||width===390?100:1);
   await page.reload();
   await checkCount(0);
   assert.deepEqual(errors,[]);
   checks.push({viewport:width,layout,appearance:closeAppearance,hover:closeHover,focus:closeFocus,mouseAndKeyboard:true,focusRestored:true,tabsRetained:true});
  }finally{await context.close();}
 }
 assert.equal(fixture.received.messages.length,0);
}catch(error){failure=error;}finally{
 exit=await browser?.finish();await fixture.close();
 writeFileSync(join(destination,'results.json'),JSON.stringify({checks,exit,failure:failure?String(failure):null},null,2));
}
if(failure)throw failure;
assert.equal(exit.code,0);assert.equal(exit.watchdog,false);assert.equal(exit.forced,false);assert.equal(exit.closeError,'');
console.log(JSON.stringify({viewports:checks.map(check=>check.viewport),exit}));
