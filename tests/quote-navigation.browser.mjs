// Real rendered UI, exact synthetic source identities, no product service/data.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {composerFixture} from './fixtures/composer-browser-server.mjs';
import {isolatedChrome} from './web-history-browser-cdp.mjs';
import {actualClick} from './helpers/html-preview-browser.mjs';
const destination=resolve(process.env.HOMER_BROWSER_EVIDENCE??'.codex/scratch/quote-navigation-20261028/navigation-browser');
const webDir=resolve(process.env.HOMER_COMPONENT_BUILD??process.env.HISTORY_FOLLOWUP_BUILD??'.codex/scratch/quote-navigation-20261028/candidate-web');mkdirSync(destination,{recursive:true});
const text='开头。重复原文。中间。重复原文。末尾。',exact='重复原文',start=text.lastIndexOf(exact),flow=text+'\n';
const position={format:'preview-text-v1',representation:'markdown',start,end:start+exact.length,exact,prefix:flow.slice(0,start),suffix:flow.slice(start+exact.length),sourceHash:createHash('sha256').update(flow).digest('hex')};
const msg=(id,role,text,extra={})=>({id,role,text,status:'completed',threadId:'composer-review',requestId:'request-'+id,createdAt:1700000000000,...extra});
const archived=msg('archived-source','assistant',text),archivedWhole=msg('archived-whole','assistant','整条引用的历史原文');
const q=id=>({messageId:id,text:exact,annotation:'保留批注',position}),whole=(messageId,text)=>({messageId,text,whole:true});
const quotes=[q('current-source'),q('other-source'),q('archived-source'),{messageId:'missing-source',text:'保留缺失原文',annotation:'缺失来源批注'},{messageId:'current-source',text:'旧引用摘录',annotation:'无选区旧引用'}, {...q('current-source'),position:{...position,sourceHash:'0'.repeat(64)}},whole('current-source','整条原文'),whole(archivedWhole.id,archivedWhole.text)];
const quoted=msg('quoted','user','继续核对这几段。[消息锚点](#message-other-source) [历史原文](#homer/v1/message/archived-whole) [已撤回历史](#homer/v1/message/current-source)',{quotes});
const noticeOwner=msg('notice-owner','assistant','通知对应的答复',{process:{id:'notice-owner',messageId:'notice-owner',threadId:'composer-review',sourceKind:'user',sourceMessageIds:[],replyMessageId:'notice-reply',turnIds:[],state:'worked',status:'completed',revision:1,seq:1,items:[]}});
const messages=[msg('current-source','assistant',text),msg('other-source','assistant',text),...Array.from({length:6},(_,i)=>msg('filler-'+i,i%2?'assistant':'user','合成历史正文。'.repeat(15))),quoted];
const taskId='synthetic-task',taskEntry=msg('task-entry','assistant','事项入口',{createdTasks:[{taskId,title:'核对合成材料'}]});
const taskLocal=msg('task-local','assistant','已加载的事项消息');
const taskQuotes=msg('task-quotes','user','先后点击两条引用。',{quotes:[whole('outside-task','事项外消息'),whole(taskLocal.id,taskLocal.text)]});
let held,hold=false,olderAvailable=false,releaseOutside,releaseMain;const requests=[];
const fixture=await composerFixture({webDir,beforeDir:webDir,branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-256.png'),
 favorites({action,body,json}){
  if(action==='page')return json({items:[{messageId:quoted.id,message:quoted}],artifacts:[],after:null});
  if(action==='status')return json(Object.fromEntries(body.ids.map(id=>[id,id===quoted.id])));
  return json({error:'fixture_route_not_allowed'},404);
 },historyPage({body,json,revision}){
 requests.push(body);const id=body.request.around;
 if(body.request.taskId===taskId){
  if(id==='outside-task'){releaseOutside=()=>json({error:'history_message_outside_task'},404);return;}
  return json({protocol:3,threadId:'composer-review',revision,units:[taskLocal.id,taskQuotes.id],messages:[taskLocal,taskQuotes],before:null,after:null,scope:{taskId,range:'task-range',tail:'task-tail'}});
 }
 if(id==='outside-task'){
  releaseMain=()=>json({protocol:3,threadId:'composer-review',revision,units:[id],messages:[msg(id,'assistant','事项外消息')],before:null,after:null});return;
 }
 const older=msg('older-source','assistant','补页内容');
 if(body.request.messageLink&&id==='current-source')return json({error:'history_message_not_found'},404);
 if(body.request.before==='older-cursor')return json({protocol:3,threadId:'composer-review',revision:100000,units:[older.id],messages:[older],before:null,after:null});
 if(id==='notice-reply'||id===noticeOwner.id)return json({protocol:3,threadId:'composer-review',revision:100000,units:[noticeOwner.id],messages:[noticeOwner],before:null,after:null});
 const respond=()=>json({protocol:3,threadId:'composer-review',revision:100000,units:id==='missing-source'?[]:[id],messages:body.request.favoriteOrigin&&id!==quoted.id?[]:[archived,archivedWhole,...messages].filter(m=>m.id===id),before:olderAvailable&&id===archived.id?'older-cursor':null,after:null});
 if(hold&&id==='archived-source'){held=respond;return;}respond();
}});
let chrome;const checks=[];
async function key(page,key){for(const type of ['keyDown','keyUp'])await page.command('Input.dispatchKeyEvent',{type,key,code:key,...(key==='Escape'?{windowsVirtualKeyCode:27}:key==='Enter'?{windowsVirtualKeyCode:13,...(type==='keyDown'?{text:'\r'}:{})}:{})});}
async function press(page,selector){await page.evaluate('document.querySelector('+JSON.stringify(selector)+').focus()');await key(page,'Enter');}
async function click(page,index){const selector='#message-quoted .message-quote-source',r=await page.evaluate(`(()=>{const a=document.querySelectorAll(${JSON.stringify(selector)})[${index}];a.closest('.thread-viewport').dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-1}));a.scrollIntoView({block:'center'});return new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(a.getBoundingClientRect().toJSON()))));})()`);for(const type of ['mousePressed','mouseReleased'])await page.command('Input.dispatchMouseEvent',{type,x:r.left+r.width/2,y:r.top+r.height/2,button:'left',buttons:type==='mousePressed'?1:0,clickCount:1});}
try{
 chrome=await isolatedChrome(destination,{mockKeychain:true});
 fixture.reset({messages:[taskEntry],features:{taskConversation:1}});
 const taskPage=await chrome.page(fixture.url,1440);
 try{
  await taskPage.navigate();
  await taskPage.until('!!document.querySelector("#message-task-entry .message-created-task-open")',7000);
  await press(taskPage,'#message-task-entry .message-created-task-open');
  const taskQuote=index=>'#task-message-task-quotes [aria-label="查看引用 '+index+' 的原消息"]';
  await taskPage.until('!!document.querySelector('+JSON.stringify(taskQuote(1))+')',7000);
  const heldResponse=async response=>{
   for(let attempt=0;attempt<100&&!response();attempt++)await new Promise(done=>setTimeout(done,20));
   const release=response();assert.ok(release);return release;
  };
  const local=async()=>{
   await press(taskPage,taskQuote(2));
   await taskPage.until('document.activeElement.id==="task-message-task-local"',7000);
  };
  const settle=()=>taskPage.evaluate(()=>new Promise(done=>setTimeout(done,200)));
  await press(taskPage,taskQuote(1));
  const outside=await heldResponse(()=>releaseOutside);
  await local();outside();await settle();
  assert.ok(!requests.some(({request})=>!request.taskId&&request.around==='outside-task'),'a superseded task lookup cannot start a main conversation jump');
  checks.push({width:1440,label:'a superseded task lookup cannot start a main conversation jump'});
  await press(taskPage,taskQuote(1));
  (await heldResponse(()=>releaseOutside!==outside&&releaseOutside))();
  const main=await heldResponse(()=>releaseMain);
  await local();main();await settle();
  assert.ok(await taskPage.evaluate(()=>document.activeElement.id==='task-message-task-local'&&!document.querySelector('#message-outside-task')),'a late main fallback cannot displace the newer task source');
  checks.push({width:1440,label:'a late main fallback cannot displace the newer task source'});
  const previousOutside=releaseOutside;
  await press(taskPage,taskQuote(1));
  (await heldResponse(()=>releaseOutside!==previousOutside&&releaseOutside))();
  (await heldResponse(()=>releaseMain!==main&&releaseMain))();
  await taskPage.until('document.activeElement.id==="message-outside-task"&&document.activeElement.getAnimations({subtree:true}).some(animation=>animation.id==="task-original")',7000);
  checks.push({width:1440,label:'an unsuperseded task fallback still focuses and highlights the main source'});
 }finally{await taskPage.close();}
 for(const width of [1440,390,320]){
  fixture.reset({messages:structuredClone(messages),features:{draftUpload:true,taskOverview:false,previewReferenceCollections:2,messageFavorites:true,historyMessageLink:1}});hold=false;held=undefined;olderAvailable=false;
  const page=await chrome.page(fixture.url,width),wait=predicate=>page.until('Boolean(('+String(predicate)+')())',10000);
  const check=async(label,predicate)=>{assert.ok(await page.evaluate(predicate),label);checks.push({width,label});};
  const highlight=id=>page.until(`Array.from(document.getElementById(${JSON.stringify('message-'+id)})?.getAnimations({subtree:true})??[]).some(animation=>animation.id==='task-original'&&animation.playState==='running')`,7000);
  const original=(prefix,index)=>'#'+prefix+'message-quoted [aria-label="查看引用 '+index+' 的原消息"]';
  try{
   if(width===1440)await page.command('Page.addScriptToEvaluateOnNewDocument',{source:`window.homerDesktopNotifications={subscribe:(_receive,open)=>{window.openSyntheticNotice=open;return()=>{};}};`});
   await page.navigate();await wait(()=>document.querySelectorAll('#message-quoted .message-quote-source').length===6&&!!document.querySelector('[contenteditable=true]'));
   await check('identity, meaningful UI and no framework error overlay',()=>location.hostname==='127.0.0.1'&&document.title.includes('Homer')&&!document.querySelector('vite-error-overlay')&&!!document.querySelector('.composer'));
   await check('initial positioning does not highlight a message',()=>!document.getAnimations().some(animation=>animation.id==='task-original'));
   await check('grey excerpts hide message and native item identifiers',()=>!document.querySelector('#message-quoted .user-message-bubble').textContent.includes('source')&&!document.querySelector('#message-quoted [title*="source"]'));
   await page.evaluate(()=>{const e=document.querySelector('[contenteditable=true]');e.focus();});await page.command('Input.insertText',{text:'保留主草稿'});
   await page.screenshot('history-excerpts-'+width+'.png');
   await click(page,0);await wait(()=>getSelection()?.toString()==='重复原文'&&getSelection().anchorOffset===11);
   await wait(()=>document.querySelector('.annotation-comment-read .annotation-comment-text')?.textContent==='保留批注');
   assert.equal(await page.evaluate(()=>!!document.querySelector('.annotation-comment-read textarea')),false);
   await highlight('current-source');
   await check('exact second occurrence selected in the recorded source, not same-text neighbour',()=>getSelection().anchorNode.parentElement.closest('[data-conversation-message]').id==='message-current-source'&&document.activeElement.id==='message-current-source');
   await check('navigation keeps draft and sends nothing',()=>document.querySelector('[contenteditable=true]').innerText==='保留主草稿');assert.equal(fixture.received.messages.length,0);
   await page.screenshot('selected-source-'+width+'.png');
   // Selecting/copying inside the excerpt must not navigate on the release click.
   await page.evaluate(()=>{const a=document.querySelector('#message-quoted .message-quote-source'),r=document.createRange();r.selectNodeContents(a.querySelector('[data-slot="quote-block-text"]'));getSelection().removeAllRanges();getSelection().addRange(r);a.click();});
   await check('copy selection in the excerpt remains at the quote',()=>getSelection().anchorNode.parentElement.closest('[data-conversation-message]').id==='message-quoted');
   await page.evaluate(()=>getSelection().removeAllRanges());
   await press(page,'#message-quoted .message-quote-source[aria-label="查看引用 5 的原消息"]');
   await wait(()=>document.querySelector('.history-navigation')?.textContent.includes('暂无法准确定位'));
   await check('legacy source still navigates with a clear exact-range limitation',()=>document.activeElement.id==='message-current-source'&&document.querySelector('#message-quoted').textContent.includes('旧引用摘录'));
   await click(page,5);await wait(()=>document.querySelector('.history-navigation')?.textContent.includes('暂无法准确定位'));
   await click(page,3);await wait(()=>document.querySelector('.history-navigation')?.textContent.includes('原消息不存在'));
   await check('missing source preserves the quote, annotation and draft',()=>document.querySelector('#message-quoted').textContent.includes('缺失来源批注')&&document.querySelector('[contenteditable=true]').innerText==='保留主草稿');
   await press(page,original('',7));await highlight('current-source');
   await press(page,'#message-quoted a[href="#message-other-source"]:not(.message-quote-source)');await highlight('other-source');
   await press(page,'#message-quoted a[href="#homer/v1/message/current-source"]');
   await wait(()=>document.querySelector('.history-navigation')?.textContent.includes('原消息已不可用'));
   assert.ok(requests.some(({request})=>request.messageLink&&request.around==='current-source'),'internal link revalidates a cached target');
   checks.push({width,label:'cached target is rechecked after revocation'});
   // Resolve two hash checks out of order; only the latest navigation may select.
   await page.evaluate(()=>{window.__digest=crypto.subtle.digest.bind(crypto.subtle);window.__hashes=[];crypto.subtle.digest=(...args)=>new Promise(resolve=>window.__hashes.push(()=>window.__digest(...args).then(resolve)));});
   await click(page,0);await wait(()=>window.__hashes.length===1);await click(page,1);await wait(()=>window.__hashes.length===2);
   await page.evaluate(()=>window.__hashes[1]());await wait(()=>getSelection()?.anchorNode?.parentElement.closest('[data-conversation-message]')?.id==='message-other-source');
   await page.evaluate(async()=>{window.__hashes[0]();crypto.subtle.digest=window.__digest;await new Promise(resolve=>setTimeout(resolve,100));});
   await check('a late previous hash cannot replace the newer selection or focus',()=>document.activeElement.id==='message-other-source'&&getSelection().anchorNode.parentElement.closest('[data-conversation-message]').id==='message-other-source');
   // Cancel an in-flight history navigation with a newer loaded source.
   hold=true;await click(page,2);for(let n=0;n<200&&!held;n++)await new Promise(r=>setTimeout(r,10));assert.ok(held);
   await click(page,0);await wait(()=>getSelection()?.anchorNode?.parentElement.closest('[data-conversation-message]')?.id==='message-current-source');held();held=undefined;hold=false;
   await page.evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));
   await check('late history response cannot override the newer source',()=>!document.querySelector('#message-archived-source')&&document.activeElement.id==='message-current-source');
   olderAvailable=true;
   await page.evaluate(()=>{window.__hashes=[];crypto.subtle.digest=(...args)=>new Promise(resolve=>window.__hashes.push(()=>window.__digest(...args).then(resolve)));});
   const olderReads=()=>requests.filter(({request})=>request.before==='older-cursor').length;
   const priorOlderReads=olderReads();
   await click(page,2);await wait(()=>!!document.querySelector('#message-archived-source')&&window.__hashes.length===1);
   await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.equal(olderReads(),priorOlderReads,'automatic prepend waits for the passage lookup');
   await page.evaluate(()=>{window.__hashes[0]();crypto.subtle.digest=window.__digest;});
   await wait(()=>getSelection()?.anchorNode?.parentElement.closest('[data-conversation-message]')?.id==='message-archived-source');
   await highlight('archived-source');
   await check('off-page source uses existing around loading then restores the exact occurrence',()=>document.activeElement.id==='message-archived-source'&&getSelection().anchorOffset===11&&document.querySelector('[contenteditable=true]').innerText==='保留主草稿');
   assert.ok(requests.some(r=>r.request.around==='archived-source'&&r.readEpoch==='composer-synthetic-epoch'));checks.push({width,label:'history requests retain the current exact read epoch'});
   await check('no horizontal overflow',()=>document.documentElement.scrollWidth<=innerWidth);
   await page.screenshot('history-loaded-'+width+'.png');
   assert.equal(olderReads(),priorOlderReads,'automatic prepend waits while the passage remains selected');
   if(width===1440)await page.evaluate(()=>document.querySelector('.preview-main-panel .thread-viewport').dispatchEvent(new WheelEvent('wheel',{bubbles:true,deltaY:-100})));
   else await page.evaluate(()=>getSelection().removeAllRanges());
   await wait(()=>!!document.querySelector('#message-older-source'));
   checks.push({width,label:width===1440?'explicit reading gesture still loads the earlier page':'automatic prepend resumes when the selection is cleared'});
   await page.evaluate(()=>document.querySelector('.conversation-header button[aria-label="收藏"]').click());
   await wait(()=>!!document.querySelector('#favorite-message-quoted'));
   await press(page,original('favorite-',4));
   await wait(()=>document.querySelector('.favorite-history [role=status]')?.textContent.includes('暂时无法在主对话查看'));
   await press(page,original('favorite-',8));await highlight(archivedWhole.id);
   if(width<700)await wait(()=>!document.querySelector('#canvas-panel'));
   await check('whole quote from favorites focuses its non-favorite source',()=>document.activeElement.id==='message-archived-whole');
   assert.ok(requests.some(r=>r.request.around===archivedWhole.id&&r.request.favoriteOrigin!==true));
   if(width<700){
    await page.evaluate(()=>document.querySelector('.conversation-header button[aria-label="收藏"]').click());
    await wait(()=>!!document.querySelector('#favorite-message-quoted'));
   }
   await press(page,original('favorite-',3));await highlight(archived.id);
   await wait(()=>getSelection()?.anchorNode?.parentElement.closest('[data-conversation-message]')?.id==='message-archived-source');
   if(width<700)await wait(()=>!document.querySelector('#canvas-panel'));
   await check('favorite passage lands on the exact occurrence',()=>getSelection().anchorOffset===11&&document.activeElement.id==='message-archived-source');
   await page.screenshot('favorite-quote-highlight-'+width+'.png');
   if(width===1440){
    await page.evaluate(()=>window.openSyntheticNotice({kind:'message',id:'notice-owner',threadId:'composer-review'}));
    await highlight('notice-owner');
    await page.evaluate(()=>{window.previousNoticeHighlight=document.getElementById('message-notice-owner').getAnimations({subtree:true}).find(animation=>animation.id==='task-original');window.openSyntheticNotice({kind:'message',id:'notice-reply',threadId:'composer-review'});});
    await wait(()=>window.previousNoticeHighlight.playState==='idle'&&document.activeElement.id==='message-notice-owner');
    await highlight('notice-owner');
   }
   assert.deepEqual(page.errors,[]);assert.deepEqual(page.blocked,[]);
  }catch(error){writeFileSync(join(destination,'failure-'+width+'.json'),JSON.stringify({error:String(error),state:await page.evaluate(()=>({title:document.title,body:document.body.innerText,selection:getSelection()?.toString(),offset:getSelection()?.anchorOffset,active:document.activeElement?.id})),errors:page.errors,requests},null,2));await page.screenshot('failure-'+width+'.png');throw error;}finally{await page.close();}
 }
 const htmlBlock='<!--合成注释标记-->正文',htmlInline='前<span title="合成属性">正文</span>';
 fixture.reset({messages:[...structuredClone(messages),msg('html-block','assistant',htmlBlock),msg('html-inline','assistant',htmlInline)],features:{historyMessageLink:1}});
 const linkPage=await chrome.page(fixture.url,390);
 try{
  await linkPage.navigate();
  for(const [id,text] of [['html-block',htmlBlock],['html-inline',htmlInline]]){
   await linkPage.until(`document.getElementById(${JSON.stringify('message-'+id)})?.textContent.includes(${JSON.stringify(text)})`,7000);
   checks.push({width:390,label:'visible history retains literal HTML '+id});
  }
  await linkPage.until('!!document.querySelector(\'#message-quoted a[href="#homer/v1/message/archived-whole"]\')',7000);
  await press(linkPage,'#message-quoted a[href="#homer/v1/message/archived-whole"]');
  await linkPage.until('document.activeElement.id==="message-archived-whole"',7000);
  assert.ok(requests.some(({request})=>request.messageLink&&request.around==='archived-whole'));
  checks.push({width:390,label:'internal message link loads and focuses the exact off-page source'});
 }finally{await linkPage.close();}
 fixture.reset({messages:structuredClone(messages),features:{draftUpload:true,taskOverview:false}});
 const page=await chrome.page(fixture.url),wait=predicate=>page.until('Boolean(('+String(predicate)+')())',10000);
 const check=async(label,predicate)=>{assert.ok(await page.evaluate(predicate),label);checks.push({width:1440,label});};
 try{
  await page.navigate();
  await wait(()=>!!document.querySelector('#message-quoted')&&!!document.querySelector('.aui-lexical-input:focus'));
  await page.command('Input.insertText',{text:'保留主草稿'});
  await page.evaluate(async()=>{
   const source=document.querySelector('#message-quoted [data-aui-quote-selectable] p');
   source.scrollIntoView({block:'center'});
   await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
   const range=document.createRange();
   range.selectNodeContents(source);
   getSelection().removeAllRanges();
   getSelection().addRange(range);
   document.dispatchEvent(new MouseEvent('mouseup',{bubbles:true}));
  });
  await wait(()=>!!document.querySelector('[data-slot="selection-toolbar-quote"]'));
  await actualClick(page,await page.evaluate(()=>document.querySelector('[data-slot="selection-toolbar-quote"]').getBoundingClientRect().toJSON()));
  await wait(()=>!!document.querySelector('.message-quote-editor textarea:focus'));
  await page.command('Input.insertText',{text:'新引用批注'});
  await actualClick(page,await page.evaluate(()=>document.querySelector('.message-quote-editor button[type="submit"]').getBoundingClientRect().toJSON()));
  await wait(()=>!!document.querySelector('.composer .annotation-chip-open')&&!document.querySelector('.message-quote-editor textarea'));
  await check('saving a message quote returns directly to the real composer',()=>document.activeElement.matches('.aui-lexical-input')&&document.activeElement.innerText==='保留主草稿');
  await page.screenshot('quote-saved-focus.png');
  await page.command('Input.insertText',{text:'继续输入'});
  await check('typing after saving appends to the existing draft',()=>document.activeElement.innerText==='保留主草稿继续输入');
  await press(page,'.composer .annotation-chip-open');
  await wait(()=>!!document.querySelector('.message-quote-editor textarea:focus'));
  await page.command('Input.insertText',{text:'，键盘保存'});
  await key(page,'Enter');
  await wait(()=>!document.querySelector('.message-quote-editor textarea'));
  await check('saving with Enter returns focus and preserves the draft',()=>document.activeElement.matches('.aui-lexical-input')&&document.activeElement.innerText==='保留主草稿继续输入');
  await press(page,'.composer .annotation-chip-open');
  await wait(()=>!!document.querySelector('.message-quote-editor textarea:focus'));
  await key(page,'Escape');
  await wait(()=>!document.querySelector('.message-quote-editor textarea'));
  await check('Escape restores focus to the existing quote chip',()=>document.activeElement.matches('.composer .annotation-chip-open'));
  await press(page,'.composer .annotation-chip-open');
  await wait(()=>!!document.querySelector('.message-quote-editor textarea:focus'));
  await press(page,'.message-quote-editor [aria-label="删除此批注"]');
  await wait(()=>!document.querySelector('.composer .annotation-chip-open'));
  await check('deleting a quote returns to the editor without clearing the draft',()=>document.activeElement.matches('.aui-lexical-input')&&document.activeElement.innerText==='保留主草稿继续输入');
  await press(page,'#message-quoted .message-quote-source[aria-label="查看引用 5 的原消息"]');
  await wait(()=>document.activeElement.id==='message-current-source');
  await check('keyboard navigation focuses the source without a decorative line or native outline',()=>{const style=getComputedStyle(document.activeElement);return style.outlineStyle==='none'&&style.boxShadow==='none';});
  await page.screenshot('legacy-quote-source-focus.png');
  assert.equal(fixture.received.messages.length,0);
  assert.deepEqual(page.errors,[]);assert.deepEqual(page.blocked,[]);
 }finally{await page.close();}
 writeFileSync(join(destination,'results.json'),JSON.stringify({checks,version:chrome.version},null,2));console.log(JSON.stringify({passed:checks.length,widths:[1440,390,320],evidence:destination}));
}finally{await chrome?.close();await fixture.close();}
