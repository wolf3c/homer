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
  if(action==='status')return json({});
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
  fixture.reset({features:{messageFavorites:1}});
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
   await page.navigate();
   await page.until(`!!document.querySelector(${JSON.stringify(header)})`,7000);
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
