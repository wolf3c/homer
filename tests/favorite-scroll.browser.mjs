import assert from 'node:assert/strict';
import {writeFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {composerFixture} from './fixtures/composer-browser-server.mjs';
import {actualClick} from './helpers/html-preview-browser.mjs';
import {isolatedChrome} from './web-history-browser-cdp.mjs';

const destination=resolve(process.env.HOMER_BROWSER_EVIDENCE??'.codex/scratch/favorite-scroll/evidence');
const webDir=resolve(process.env.HOMER_COMPONENT_BUILD??'.codex/scratch/favorite-scroll/web');
const messages=Array.from({length:83},(_,index)=>({
 id:'saved-'+index,requestId:'saved-request-'+index,threadId:'composer-review',
 role:'assistant',status:'completed',createdAt:1700000000000+index*1000,
 text:'收藏消息 '+(index+1)+'\n\n'+('合成收藏正文，用于核对滚动位置。'.repeat(8)),
}));
const reads=[];
const cornerProbe={...messages[0],id:'corner-probe',text:
 '# 用很长的标题检查收藏标记不会挤压气泡里的第一行正文和窄栏布局\n\n'+
 '长段落应当沿用原正文宽度换行，并保留阅读位置。\n\n'.repeat(45)};
const shortProbe={...messages[0],id:'short-corner-probe',requestId:'request-short-corner',text:'检查视口边缘的操作反馈。'};
const shortUserProbe={...shortProbe,id:'short-user-corner-probe',requestId:'request-short-user-corner',role:'user',text:'当前短消息。'};
const probeIds=new Set([cornerProbe.id,shortProbe.id,shortUserProbe.id]);
const probeSaved=new Set();
let rejectFavorite=false;
messages.at(-1).text+='\n\n![延迟收藏图片](/api/media/synthetic/late.svg)';
messages[42].text+='\n\n![延迟历史图片](/api/media/synthetic/earlier.svg)';
const mediaResponses=new Map();
const fixture=await composerFixture({
 webDir,beforeDir:webDir,branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-256.png'),
 resource(_request,response,url){
  mediaResponses.set(url.pathname.split('/').at(-1),()=>{
   response.writeHead(200,{'Content-Type':'image/svg+xml','Cache-Control':'no-store'});
   response.end('<svg xmlns="http://www.w3.org/2000/svg" width="160" height="600"><rect width="160" height="600" fill="#888"/></svg>');
  });
 },
 favorites({action,body,json}){
  if(action==='status')return json(Object.fromEntries(
   body.ids.filter(id=>probeIds.has(id)).map(id=>[id,probeSaved.has(id)])));
  if(action==='set'){
   assert.ok(probeIds.has(body.messageId));
   if(rejectFavorite)return json({error:'favorite_message_unavailable'},404);
   if(body.favorite)probeSaved.add(body.messageId);
   else probeSaved.delete(body.messageId);
   return json({favorite:body.favorite});
  }
  assert.equal(action,'page');
  reads.push(body.before);
  const end=body.before===null?messages.length:body.before?.position-1;
  const start=Math.max(0,end-40);
  if(body.before===undefined)return json({items:messages.slice(0,40).map(message=>({messageId:message.id,message})),artifacts:[],after:{position:40,role:'assistant',messageId:'saved-39'}});
  const items=messages.slice(start,end).map(message=>({messageId:message.id,message}));
  const before=start?{position:start+1,role:'assistant',messageId:messages[start].id}:null;
  return json({items,artifacts:[],after:null,before});
 },
});
const viewport='.favorite-history';
const topButton=viewport+' .favorite-more';
const header='.header-actions [aria-label="收藏"]';
const last='#favorite-message-saved-82';
const checks=[];
let chrome;
try{
 chrome=await isolatedChrome(destination,{mockKeychain:true});
 for(const width of [1440,390,320]){
  probeSaved.clear();
  fixture.reset({features:{messageFavorites:1},messages:[cornerProbe,{...messages[1],text:'随后一条消息。'}]});
  const page=await chrome.page(fixture.url,width);
  const wait=predicate=>page.until('Boolean(('+String(predicate)+')())',7000);
  const rect=selector=>page.evaluate(`document.querySelector(${JSON.stringify(selector)}).getBoundingClientRect().toJSON()`);
  const click=async selector=>actualClick(page,await rect(selector));
  const scroll=async deltaY=>{
   const {x,y,width,height}=await rect(viewport);
   await page.command('Input.dispatchMouseEvent',{type:'mouseWheel',x:x+width/2,y:y+height/2,deltaX:0,deltaY});
  };
  const imageResponse=async(name,previous)=>{
   const hasNewResponse=()=>mediaResponses.has(name)&&mediaResponses.get(name)!==previous;
   for(let attempt=0;!hasNewResponse()&&attempt<100;attempt++)await new Promise(resolve=>setTimeout(resolve,20));
   assert.ok(hasNewResponse(),`${name} image request is held`);
   return mediaResponses.get(name);
  };
  const imageReady=async alt=>{
   const selector=viewport+' img[alt="'+alt+'"]';
   await page.until(`document.querySelector(${JSON.stringify(selector)})?.naturalWidth===160`,7000);
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  };
  const scrollHeight=()=>page.evaluate(()=>document.querySelector('.favorite-history').scrollHeight);
  const checkBottom=async(label)=>{
   await page.until(`!!document.querySelector(${JSON.stringify(last)})`,7000);
   const result=await page.evaluate(()=>{
    const view=document.querySelector('.favorite-history');
    const {scrollTop,scrollHeight,clientHeight}=view;
    const ids=[...view.querySelectorAll('[data-conversation-message]')].map(row=>row.dataset.conversationMessage);
    return {scrollTop,gap:scrollHeight-clientHeight-scrollTop,ids};
   });
   assert.deepEqual(result.ids,messages.slice(-40).map(message=>message.id),label);
   assert.ok(result.scrollTop>0&&Math.abs(result.gap)<=1,label);
   checks.push({width,label,scrollTop:result.scrollTop,gap:result.gap});
  };
  const before=reads.length;
  try{
   const previousImage=mediaResponses.get('late.svg');
   const previousEarlier=mediaResponses.get('earlier.svg');
   await page.command('Page.addScriptToEvaluateOnNewDocument',{source:`
    window.clipboardWrites=[];
    Object.defineProperty(navigator,'clipboard',{value:{async writeText(text){
     if(window.rejectCopy)throw Error('synthetic_clipboard_denied');
     window.clipboardWrites.push(text);
    }}});
   `});
   await page.navigate();
   await page.until(`!!document.querySelector(${JSON.stringify(header)})`,7000);
   const coarse=width!==1440;
   if(coarse)await page.command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
   const longRow='#message-corner-probe';
   const control=(row,label)=>row+' .message-actions [aria-label='+JSON.stringify(coarse?'更多':label)+']';
   const bookmark=control(longRow,'收藏消息');
   await page.until(`!!document.querySelector(${JSON.stringify(bookmark)})`,7000);
   const alignActions=async()=>{
    await page.evaluate(`(() => {
     const thread=document.querySelector('.thread-viewport'), more=document.querySelector(${JSON.stringify(bookmark)});
     if(${coarse})thread.scrollTop+=more.getBoundingClientRect().bottom-thread.getBoundingClientRect().bottom;
     else thread.scrollTop=230;
    })()`);
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
   };
   const tap=async({x,y,width,height})=>{
    const point={x:x+width/2,y:y+height/2};
    await page.command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await page.command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   };
   const enter=async()=>{
    await page.command('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});
    await page.command('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter'});
   };
   const selectAction=async(row,label)=>{
    const trigger=control(row,label==='复制消息'?'复制':label);
    if(coarse)await tap(await rect(trigger));
    else {
     await page.evaluate(`document.querySelector(${JSON.stringify(trigger)}).focus({preventScroll:true})`);
     await enter();
     return;
    }
    const item=`[...document.querySelectorAll('[role="menuitem"]')].find(item=>item.textContent===${JSON.stringify(label)}&&!item.hasAttribute('aria-disabled'))`;
    await page.until(`!!${item}`,7000);
    const bounds=await page.evaluate(`(() => {
     const target=${item};
     target.focus({preventScroll:true});
     return target.getBoundingClientRect().toJSON();
    })()`);
    await tap(bounds);
   };
   const assertNoSuccessNotice=async row=>{
    const bar=await page.evaluate(`(() => {
     const row=document.querySelector(${JSON.stringify(row)});
     return {
      notice:!!row.querySelector('.message-favorite-feedback,.message-action-notice'),
      labels:[...row.querySelectorAll('.message-actions button')].map(button=>button.getAttribute('aria-label')),
      titles:[...row.querySelectorAll('.message-actions button')].map(button=>button.title),
     };
    })()`);
    assert.equal(bar.notice,false);
    assert.deepEqual(bar.labels,bar.titles);
    if(coarse)assert.deepEqual(bar.labels,['引用','更多']);
    else assert.deepEqual([bar.labels[0],bar.labels[2]],['引用','复制']);
   };
   await alignActions();
   const beforeToggle=await page.evaluate(()=>({
    scrollTop:document.querySelector('.thread-viewport').scrollTop,
    height:document.querySelector('#message-corner-probe').offsetHeight,
   }));
   await selectAction(longRow,'收藏消息');
   await wait(()=>!!document.querySelector('#message-corner-probe .message-favorite-status'));
   assert.ok(probeSaved.has(cornerProbe.id));
   await assertNoSuccessNotice(longRow);
   const saved=await page.evaluate(()=>{
    const thread=document.querySelector('.thread-viewport'),row=document.querySelector('#message-corner-probe');
    const viewport=thread.getBoundingClientRect(),mark=row.querySelector('.message-favorite-status').getBoundingClientRect();
    return {scrollTop:thread.scrollTop,height:row.offsetHeight,markAboveViewport:mark.bottom<viewport.top,
     moreBottomOffset:row.querySelector('[aria-label="更多"]')?.getBoundingClientRect().bottom-viewport.bottom};
   });
   assert.ok(saved.markAboveViewport,JSON.stringify(saved));
   if(coarse)assert.ok(Math.abs(saved.moreBottomOffset)<=1,JSON.stringify(saved));
   assert.equal(saved.scrollTop,beforeToggle.scrollTop);
   assert.equal(saved.height,beforeToggle.height);
   await page.screenshot('favorite-long-after-save-'+width+'.png');
   await page.evaluate(()=>{document.querySelector('.thread-viewport').scrollTop=0;});
   assert.ok(await page.evaluate(()=>{
    const row=document.querySelector('#message-corner-probe'),mark=row.querySelector('.message-favorite-status'),glyph=mark.firstElementChild.getBoundingClientRect();
    const heading=row.querySelector('.markdown h1').getBoundingClientRect();
    const bubble=row.querySelector('.assistant-message-bubble').getBoundingClientRect();
    return glyph.width===8&&glyph.height===8&&glyph.bottom<=heading.top&&glyph.right<bubble.right&&
      getComputedStyle(mark).pointerEvents==='none'&&!!row.querySelector('[aria-label="引用"]');
   }),'small passive mark fits above the long heading and preserves Quote');
   await page.screenshot('favorite-corner-'+width+'.png');
   await alignActions();
   await selectAction(longRow,'取消收藏');
   await wait(()=>!document.querySelector('#message-corner-probe .message-favorite-status'));
   assert.equal(probeSaved.has(cornerProbe.id),false);
   await assertNoSuccessNotice(longRow);
   checks.push({width,label:'long message bookmark toggles without success notices or layout shifts'});
   fixture.update({messages:[cornerProbe,shortProbe,shortUserProbe,{...messages[1],text:'后续长段落。\n\n'.repeat(25)}]});
   for(const probe of [shortProbe,shortUserProbe]){
    const shortRow='#message-'+probe.id;
    const shortMore=control(shortRow,'收藏消息');
    await page.until(`!!document.querySelector(${JSON.stringify(shortMore)})`,7000);
    for(const edge of ['top','bottom']){
     await page.evaluate(`(() => {
      const view=document.querySelector('.thread-viewport');
      const button=document.querySelector(${JSON.stringify(shortMore)}).getBoundingClientRect();
      const bounds=view.getBoundingClientRect();
      view.scrollTop+=${edge==='top'}?button.top-bounds.top-2:button.bottom-bounds.bottom+2;
     })()`);
     await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(resolve)));
     const shortScroll=await page.evaluate(()=>document.querySelector('.thread-viewport').scrollTop);
     for(const [saved,label] of [[true,'收藏消息'],[false,'取消收藏']]){
      await selectAction(shortRow,label);
      await page.until(`!!document.querySelector(${JSON.stringify(shortRow+' .message-favorite-status')})===${saved}`,7000);
      assert.equal(probeSaved.has(probe.id),saved);
      await assertNoSuccessNotice(shortRow);
      const position=await page.evaluate(`(() => {
       const view=document.querySelector('.thread-viewport');
       const row=document.querySelector(${JSON.stringify(shortRow)});
       const button=row.querySelector(${JSON.stringify(control(shortRow,label==='收藏消息'?'取消收藏':'收藏消息'))});
       return {viewEdge:view.getBoundingClientRect().${edge},buttonEdge:button.getBoundingClientRect().${edge},scrollTop:view.scrollTop};
      })()`);
      assert.ok(Math.abs(position.buttonEdge-position.viewEdge)<=3,JSON.stringify(position));
      assert.equal(position.scrollTop,shortScroll);
      await page.screenshot('favorite-short-'+probe.role+'-'+edge+'-'+width+'-'+(saved?'saved':'removed')+'.png');
     }
     checks.push({width,label:probe.role+' bookmark toggles without a success notice or scroll movement at the '+edge+' edge'});
    }
    await page.evaluate(`document.querySelector(${JSON.stringify(shortMore)}).scrollIntoView({block:'center'})`);
    await page.evaluate('window.rejectCopy=true');
    await selectAction(shortRow,'复制消息');
    await page.until(`document.querySelector(${JSON.stringify(shortRow+' .message-action-notice')})?.textContent.includes('synthetic_clipboard_denied')`,7000);
    assert.ok((await rect(shortRow+' .message-action-notice')).height>1);
    await page.evaluate('window.rejectCopy=false');
    await selectAction(shortRow,'复制消息');
    await page.until(`!!document.querySelector(${JSON.stringify(shortRow+' .message-copy-confirmed')})`,7000);
    assert.equal(await page.evaluate('window.clipboardWrites.at(-1)'),probe.text);
    await assertNoSuccessNotice(shortRow);
    checks.push({width,label:probe.role+' copies exact text with a check icon and visible failure feedback'});
   }
   rejectFavorite=true;
   await selectAction('#message-short-user-corner-probe','收藏消息');
   await wait(()=>[...document.querySelectorAll('[role="status"]')].some(node=>node.textContent==='原消息已无法收藏。'&&node.getBoundingClientRect().height>1));
   assert.equal(probeSaved.has(shortUserProbe.id),false);
   rejectFavorite=false;
   checks.push({width,label:'failed favorite is visible and leaves the message unsaved'});
   if(coarse)await page.command('Emulation.setTouchEmulationEnabled',{enabled:false});


   await click(header);
   await wait(()=>!!document.querySelector('#favorite-message-saved-39')||!!document.querySelector('#favorite-message-saved-82'));
   assert.deepEqual(reads.slice(before),[null],'one latest-page read on open');
   await checkBottom('header opens at newest favorite');
   const placeholderHeight=await scrollHeight();
   (await imageResponse('late.svg',previousImage))();
   await imageReady('延迟收藏图片');
   if(width===320)assert.ok(await scrollHeight()>placeholderHeight,'the narrow viewport changes height after the latest image');
   await checkBottom('late Markdown image retains the bottom');
   await page.screenshot('favorites-bottom-'+width+'.png');
   for(const [first,previous] of [[3,43],[0,3]]){
    await scroll(-20000);
    await wait(()=>document.querySelector('.favorite-history').scrollTop===0);
    const anchor='#favorite-message-saved-'+previous;
    const {top}=await rect(anchor);
    await click(topButton);
    await page.until(`!!document.querySelector("#favorite-message-saved-${first}")`,7000);
    const restoredTop=(await rect(anchor)).top;
    assert.ok(Math.abs(restoredTop-top)<=1,`prepending retains the previous first row position (${top} to ${restoredTop})`);
    checks.push({width,label:'manual prepend preserves the reading position',first});
    if(first===3){
     const placeholderHeight=await scrollHeight();
     (await imageResponse('earlier.svg',previousEarlier))();
     await imageReady('延迟历史图片');
     if(width===320)assert.ok(await scrollHeight()>placeholderHeight,'the narrow viewport changes height after the prepended image');
     assert.ok(Math.abs((await rect(anchor)).top-top)<=1,'late media in the earlier page retains the reading position');
     checks.push({width,label:'late media in the earlier page retains the reading position'});
    }
   }
   const rows=await page.evaluate(()=>[...document.querySelectorAll('.favorite-history [data-conversation-message]')].map(row=>row.dataset.conversationMessage));
   assert.deepEqual(rows,messages.map(message=>message.id));
   assert.equal(await page.evaluate(()=>!!document.querySelector('.favorite-history .favorite-more')),false);
   assert.deepEqual(reads.slice(before).map(cursor=>cursor?.messageId??null),[null,'saved-43','saved-3']);

   await click('[aria-label="收起预览"]');
   await wait(()=>!document.querySelector('.favorite-history'));
   const beforeReopenImage=mediaResponses.get('late.svg');
   await click('.conversation-header button[aria-controls="canvas-panel"]');
   await checkBottom('reopening the collapsed preview returns to newest');
   (await imageResponse('late.svg',beforeReopenImage))();
   await imageReady('延迟收藏图片');
   await click('[aria-label="新建标签页"]');
   await wait(()=>!document.querySelector('.favorite-history'));
   const beforeSwitchImage=mediaResponses.get('late.svg');
   await click('[role="tab"][aria-label="收藏"]');
   await checkBottom('switching back to the favorites tab returns to newest');
   // Let the request start near the bottom, then move away before it completes.
   const respond=await imageResponse('late.svg',beforeSwitchImage);
   await scroll(-350);
   await wait(()=>{const v=document.querySelector('.favorite-history');return v.scrollHeight-v.clientHeight-v.scrollTop>200;});
   const readingTop=await page.evaluate(()=>document.querySelector('.favorite-history').scrollTop);
   respond();
   await imageReady('延迟收藏图片');
   assert.equal(await page.evaluate(()=>document.querySelector('.favorite-history').scrollTop),readingTop,'late media respects manual scrolling');
   checks.push({width,label:'late media respects manual scrolling'});
   if(width===1440){
    await click(header);
    await checkBottom('clicking the active desktop header entry returns to newest');
   }
   assert.deepEqual(page.errors,[]);
   assert.deepEqual(page.blocked,[]);
  }finally{await page.close();}
 }
 writeFileSync(resolve(destination,'checks.json'),JSON.stringify(checks,null,2));
}finally{
 const exit=await chrome?.close();
 await fixture.close();
 if(exit)assert.deepEqual({code:exit.code,forced:exit.forced,watchdog:exit.watchdog},{code:0,forced:false,watchdog:false});
}
