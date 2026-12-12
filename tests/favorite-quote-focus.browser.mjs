import assert from 'node:assert/strict';
import {resolve} from 'node:path';
import {writeFileSync} from 'node:fs';
import {composerFixture} from './fixtures/composer-browser-server.mjs';
import {actualClick} from './helpers/html-preview-browser.mjs';
import {isolatedChrome} from './web-history-browser-cdp.mjs';

const destination=resolve(process.env.HOMER_BROWSER_EVIDENCE??'.codex/scratch/favorite-quote-focus');
const webDir=resolve(process.env.HOMER_COMPONENT_BUILD??'dist/web');
const message=(id,text)=>({id,text,threadId:'composer-review',requestId:id,role:'assistant',status:'completed',createdAt:1700000000000});
const favorites=[
 ...Array.from({length:5},(_,i)=>message('earlier-'+i,'更早的收藏。\n\n'.repeat(32))),
 message('short','宽'.repeat(18)),
 message('narrow-short','宽'.repeat(21)),
 message('long','引用后继续编辑已有的草稿。\n\n'.repeat(6)),
 message('empty','![合成占位](/api/media/synthetic/quote-empty.svg)'),
];
const favoriteHistory='.favorite-history';
const favoriteHeader='.header-actions button[aria-label="收藏"]';
const narrowPreview='#canvas-panel[aria-modal="true"]';
const editor='.preview-main-panel [contenteditable][aria-label="给荷马发消息"]';
const quote=(id)=>'#favorite-message-'+id+' .message-actions [aria-label="引用"]';
const more=id=>'#favorite-message-'+id+' .message-actions [aria-label="更多"]';
const menu='[role="menu"]:not([data-ending-style])';
const find=selector=>'document.querySelector('+JSON.stringify(selector)+')';
const active=selector=>'document.activeElement.matches('+JSON.stringify(selector)+')';
const fixture=await composerFixture({webDir,beforeDir:webDir,
 branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-256.png'),
 resource(_request,response){
  response.writeHead(200,{'Content-Type':'image/svg+xml'});
  response.end('<svg xmlns="http://www.w3.org/2000/svg" width="355" height="6"></svg>');
 },
 favorites({action,json}){
  if(action==='status')return json({});
  assert.equal(action,'page');
  return json({items:favorites.map(message=>({messageId:message.id,message})),artifacts:[],before:null,after:null});
 },
});
const checks=[];
let chrome;
try{
 chrome=await isolatedChrome(destination,{mockKeychain:true});
 for(const {width,keyboard} of [{width:1440,keyboard:false},{width:880,keyboard:true},{width:440,keyboard:true},{width:320,keyboard:false}]){
  const narrow=width<700;
  fixture.reset({features:{messageFavorites:1}});
  const page=await chrome.page(fixture.url,width);
  const wait=condition=>page.until(condition,5000);
  const click=async selector=>actualClick(page,await page.evaluate(find(selector)+'.getBoundingClientRect().toJSON()'));
  async function press(key,code,vk,text){
   await page.command('Input.dispatchKeyEvent',{type:'keyDown',key,code,windowsVirtualKeyCode:vk,...(text?{text}:{})});
   await page.command('Input.dispatchKeyEvent',{type:'keyUp',key,code,windowsVirtualKeyCode:vk});
  }
  async function tabTo(selector){
   for(let step=0;step<100;step++){
    if(await page.evaluate(active(selector)))return;
    await press('Tab','Tab',9);
   }
   assert.fail('Tab did not reach '+selector);
  }
  const enter=()=>press('Enter','Enter',13,'\r');
  const space=()=>press(' ','Space',32,' ');
  const insert=text=>page.command('Input.insertText',{text});
  const scroll=()=>page.evaluate(find(favoriteHistory)+'?.scrollTop');
  const frame=()=>page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
  const mainText=text=>wait(find(editor)+'?.textContent==='+JSON.stringify(text));
  const countQuotes=count=>wait('document.querySelectorAll(\'.preview-main-panel [aria-label^="删除引用"]\').length==='+count);
  const mainFocus=()=>page.evaluate(active(editor));
  const open=async()=>{
   await click(favoriteHeader);
   await wait('!!'+find(favoriteHistory));
   await wait('!!'+find(quote('long')));
  };
  const menuMessage=narrow?'narrow-short':'short';
  async function selectMenu(id=menuMessage){
   if(id==='empty'){
    await wait('!!'+find(more(id)));
    await page.evaluate(find(more(id))+'.scrollIntoView({block:"center"})');
    await frame();
    await click(more(id));
   }else{
    await tabTo(more(id));
    await frame();
    await enter();
   }
   const item='[...document.querySelectorAll('+JSON.stringify(menu+' [role="menuitem"]')+')].find(item=>item.textContent==="引用")';
   await wait('!!'+item);
   await frame();
   for(let step=0;step<5;step++){
    if(await page.evaluate(item+'===document.activeElement'))return;
    await press('ArrowDown','ArrowDown',40);
    await frame();
   }
   assert.fail('ArrowDown did not reach the Quote menu item');
  }
  try{
   await page.navigate();
   await wait(find(editor)+'?.isContentEditable');
   await click(editor);
   await insert('已有草稿');
   await mainText('已有草稿');
   await open();
   if(keyboard)await selectMenu();
   else{
    await page.evaluate(find(quote('long'))+'.scrollIntoView({block:"center"})');
    await frame();
   }
   const reading=await scroll();
   assert.ok(reading>0);
   if(keyboard)await enter();
   else await click(quote('long'));
   await countQuotes(1);
   if(keyboard)await wait(active(editor));
   else assert.ok(await mainFocus(),'successful favorite quote focuses the main Composer');
   await insert('续写');
   await mainText('已有草稿续写');
   await frame();
   assert.ok(await mainFocus(),'menu close and re-render keep the Composer focused');
   if(narrow){
    assert.equal(await page.evaluate('!!'+find(narrowPreview)),false);
    await page.screenshot('narrow-'+width+'-composer-focused.png');
    await click('.conversation-header button[aria-controls="canvas-panel"]');
    await wait(find(quote('long'))+'!==null');
    await wait(find(favoriteHistory)+'.scrollHeight-'+find(favoriteHistory)+'.clientHeight-'+find(favoriteHistory)+'.scrollTop<1');
   }else{
    assert.ok(Math.abs(await scroll()-reading)<=1,'split view preserves the reading position');
    if(!keyboard)await page.screenshot('wide-composer-focused.png');
   }
   checks.push({width,scenario:keyboard?'Tab, Enter and arrow keys focus the Composer':'pointer focuses the Composer',reading});

   if(width===320)await tabTo(quote('long'));
   if(keyboard)await selectMenu();
   if(width===320||keyboard)await space();
   else await click(quote('long'));
   await countQuotes(2);
   if(keyboard)await wait(active(editor));
   else assert.ok(await mainFocus(),'repeating the quote focuses the Composer again');
   await insert('再写');
   await mainText('已有草稿续写再写');
   if(narrow)await open();
   if(width===440){
    await selectMenu('empty');
    await enter();
    await wait('document.body.textContent.includes("本条消息没有可引用的正文。")');
    await wait(active(more('empty')));
    await countQuotes(2);
    assert.ok(await page.evaluate('!!'+find(narrowPreview)));
    checks.push({width,scenario:'empty quote in a narrow menu keeps the dialog and returns focus to More'});
   }
   fixture.update({upgrade:{phase:'running',accepting:false}});
   await wait(find(editor)+'?.isContentEditable===false');
   if(keyboard){await selectMenu();await enter();}
   else if(width===320){await tabTo(quote('long'));await enter();}
   else await click(quote('long'));
   await frame();
   await countQuotes(2);
   await mainText('已有草稿续写再写');
   assert.ok(await page.evaluate(active(keyboard?more(menuMessage):quote('long'))),'unavailable editor leaves focus at the favorite action');
   assert.equal(await page.evaluate('!!'+find(narrowPreview)),narrow);
   checks.push({width,scenario:'repeat preserves text and locked Composer keeps the action focused'});

   if(width===1440){
    fixture.update({upgrade:{phase:'running',accepting:true}});
    await wait(find(editor)+'?.isContentEditable');
    for(let total=3;total<=20;total++){
     await click(quote('long'));
     await countQuotes(total);
    }
    await click(quote('long'));
    await wait('document.body.textContent.includes("引用最多20条")');
    await countQuotes(20);
    await mainText('已有草稿续写再写');
    assert.ok(await page.evaluate(active(quote('long'))),'quote validation failure leaves focus at the trigger');
    checks.push({width,scenario:'quote limit does not move focus'});
   }
  }catch(error){
   await page.screenshot('failure-'+width+'.png');

   throw error;
  }finally{
   assert.deepEqual(page.errors,[]);
   assert.deepEqual(page.blocked,[]);
   await page.close();
  }
 }
 assert.deepEqual(fixture.received.messages,[]);
 writeFileSync(resolve(destination,'checks.json'),JSON.stringify(checks,null,2));
}finally{
 const exit=await chrome?.close();
 await fixture.close();
 if(exit)assert.deepEqual({code:exit.code,forced:exit.forced,watchdog:exit.watchdog},{code:0,forced:false,watchdog:false});
}
