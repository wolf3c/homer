// Requirement-derived synthetic messages, isolated Chrome and in-memory transport.
// No Homer service, account, model or persistent business data is used.
import assert from 'node:assert/strict';
import {mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {composerFixture} from './fixtures/composer-browser-server.mjs';
import {isolatedChrome} from './web-history-browser-cdp.mjs';

const destination=resolve(process.env.HOMER_BROWSER_EVIDENCE??'.codex/scratch/message-actions-20261023/browser');
const webDir=resolve(process.env.HOMER_COMPONENT_BUILD??process.env.HISTORY_FOLLOWUP_BUILD??'.codex/scratch/message-actions-20261023/candidate-web');
mkdirSync(destination,{recursive:true});
let earlier,releaseBefore,screenshotReads=0,httpFailures=0,decodeFailures=0,recoveredReads=0,recoverScreenshot=false;
const sampleImage=readFileSync('assets/branding/odysseus-20261030/homer-odysseus-256.png');
const saved=new Set();
const fixture=await composerFixture({
 favorites({action,body,json}){
  if(action==='status')return json(Object.fromEntries(body.ids.filter(id=>['quote-user','quote-assistant','same-task','favorite-file'].includes(id)).map(id=>[id,saved.has(id)])));
  if(action==='set'){
   if(body.favorite)saved.add(body.messageId);
   else saved.delete(body.messageId);
   return json({favorite:body.favorite});
  }
  if(action==='page')return json({items:messages.filter(message=>saved.has(message.id)).map(message=>({messageId:message.id,message})),artifacts:[],after:null});
  return json({error:'fixture_route_not_allowed'},404);
 },
 webDir,beforeDir:webDir,branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-256.png'),
 resource(req,res,url){
  if(!/^\/api\/media\/web-mixed\/asset-00000000-0000-0000-0000-00000000000[1345]\/1$/.test(url.pathname)){res.writeHead(404).end();return;}
  if(url.pathname.endsWith("0003/1"))screenshotReads++;
  if(url.pathname.endsWith("0004/1")){
   if(!recoverScreenshot){httpFailures++;res.writeHead(404).end();return;}
   recoveredReads++;
  }
  if(url.pathname.endsWith("0005/1")){decodeFailures++;res.writeHead(200,{'Content-Type':'image/png'}).end('invalid PNG');return;}
  res.writeHead(200,{'Content-Type':'image/png'}).end(sampleImage);
 },
 historyBefore:()=>earlier?'group-before':null,
 historyPage:({body,json,revision})=>{
  if(!earlier||body.request.before!=='group-before')return json({error:'fixture_route_not_allowed'},404);
  releaseBefore=()=>{
   const messages=earlier;
   earlier=undefined;
   json({protocol:3,threadId:'composer-review',revision,messages,units:messages.map(m=>m.id),before:null,after:null,artifacts:[]});
  };
 },
});
let chrome;const checks=[];
const markdown='# 合成回复\n\n**核对** [资料](https://example.com/hidden-target) 与 `x = 1`。\n\n| 项目 | 状态 |\n| --- | --- |\n| 核对 | 完成 |';
const message=(id,role,text,status='completed')=>({id,role,text,status,threadId:'composer-review',requestId:'request-'+id,createdAt:1700000000000});
const taskReply=(id,text,taskId)=>({...message(id,'assistant',text),associatedTasks:[{title:'合成事项',taskId}]});
const emptyWorker=id=>{
 const record=message(id,'assistant','');
 return {...record,audience:'internal',process:{id,messageId:id,threadId:record.threadId,sourceKind:'worker',sourceMessageIds:[],turnIds:['turn-'+id],state:'worked',status:'completed',revision:1,seq:1,items:[]}};
};
const pageSource={kind:'message-file',messageId:'web-original',destination:'plan.html',title:'套餐页'};
const webNote=(element,comment)=>({id:element,element,elementPath:'h1',comment,x:0,y:0});
const longRemark='保留完整备注。\n\n'+('BillingSubscriptionMigrationCompatibility '.repeat(8))+'末尾要求';
const webRefs=[
 {kind:'web',source:pageSource,annotations:[webNote('开始试用',longRemark),webNote('自动续费','说明取消规则。')]},
 {kind:'web',source:{kind:'browser',url:'https://example.invalid/',title:'入口页'},page:{id:'page-00000000-0000-0000-0000-000000000001',url:'https://plans.example/',title:'套餐页'},annotations:[webNote('企业版','写明回复时间。')]},
];
const messages=[
 message('quote-user','user','合成用户原文'),
 taskReply('quote-assistant',markdown,'one'),
 emptyWorker('empty-one'),
 emptyWorker('empty-two'),
 taskReply('same-task','已阅。','one'),
 taskReply('other-task','这是另一事项。','two'),
 message('attachment-only','assistant',''),
 {...message('favorite-file','user',''), media:[{id:'favorite-file-asset',filename:'收藏附件.txt'}]},
];
async function key(page,key){await page.command('Input.dispatchKeyEvent',{type:'keyDown',key,code:key,...(key==='Enter'?{text:'\r',windowsVirtualKeyCode:13}:key==='Tab'?{windowsVirtualKeyCode:9}:{})});await page.command('Input.dispatchKeyEvent',{type:'keyUp',key,code:key});}
async function press(page,selector){await page.evaluate('document.querySelector('+JSON.stringify(selector)+').focus()');await key(page,'Enter');}
async function openMore(page,row){
 await press(page,row+' [aria-label="更多"]');
 await page.until(()=>!!document.querySelector('[role="menu"]'));
}
async function copyFrom(page,row){
 await openMore(page,row);
 await page.evaluate(()=>document.querySelector('[role="menu"] [role="menuitem"]').focus());
 await key(page,'Enter');
 await page.until(()=>!document.querySelector('[role="menu"]'));
}
async function input(page,text){await page.evaluate(()=>{const e=document.querySelector('[contenteditable=true]');e.focus();const r=document.createRange();r.selectNodeContents(e);getSelection().removeAllRanges();getSelection().addRange(r);});await page.command('Input.insertText',{text});}
try{
 chrome=await isolatedChrome(destination,{mockKeychain:true});
 for(const width of [1440,390,320]){
  const initialMessages=structuredClone(messages);
  if(width===320)initialMessages.find(m=>m.id==='same-task').text='i';
  fixture.reset({messages:initialMessages,features:{draftUpload:true,taskOverview:false,messageFavorites:true,taskConversation:1}});
  const page=await chrome.page(fixture.url,width);
  if(width===390)await page.command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:5});
  const wait=predicate=>page.until('Boolean(('+String(predicate)+')())',10000);
  const check=async(label,predicate)=>{assert.ok(await page.evaluate(predicate),label);checks.push({width,label});};
  try{
   await page.command('Page.addScriptToEvaluateOnNewDocument',{source:`window.__console=[];for(const level of ["warn","error"]){const original=console[level].bind(console);console[level]=(...args)=>{window.__console.push(level);original(...args);};}window.__copies=[];window.__copyMode='hold';Object.defineProperty(navigator,'clipboard',{configurable:true,value:{writeText(text){window.__copies.push({text,active:navigator.userActivation.isActive});if(window.__copyMode==='hold')return new Promise((resolve,reject)=>window.__clipboard={resolve,reject});if(window.__copyMode==='fail')return Promise.reject(Error('synthetic_clipboard_denied'));return Promise.resolve();}}});`});
   await page.navigate();await wait(()=>!!document.querySelector('#message-quote-assistant [data-slot="message-actions"]')&&!!document.querySelector('[contenteditable=true]'));
   await check('each text message places Quote before More',()=>['quote-user','quote-assistant'].every(id=>JSON.stringify([...document.querySelectorAll('#message-'+id+' [data-slot="message-actions"] button')].map(b=>b.getAttribute('aria-label')))==='["引用","更多"]'));
   await check('no empty message action bar',()=>!document.querySelector('#message-attachment-only [data-slot="message-actions"]'));
   await check('actions keep their mirrored desktop rails and usable touch targets',()=>{
    const touch=matchMedia('(pointer:coarse)').matches;
    return ['quote-user','quote-assistant','same-task'].every(id=>{
     const row=document.querySelector('#message-'+id),bubble=row.querySelector('.user-message-bubble,.assistant-message-bubble').getBoundingClientRect();
     const [quote,copy]=[...row.querySelectorAll('[data-slot="message-actions"] button')].map(b=>b.getBoundingClientRect());
     const size=touch?44:36;
     if(![quote,copy].every(button=>button.width===size&&button.height===size))return false;
     const horizontal=quote.top===copy.top&&quote.right<=copy.left;
     return touch?horizontal&&quote.top>=bubble.bottom:
      (id==='quote-assistant'?quote.bottom<=copy.top&&quote.left===copy.left:horizontal)&&
      (id==='quote-user'?copy.right<=bubble.left:quote.left>=bubble.right)&&
      (id==='quote-assistant'||Math.abs(row.querySelector('.message-bubble-row').getBoundingClientRect().height-bubble.height)<1);
    });
   });
   await page.evaluate(()=>document.querySelector('#message-quote-user time').focus());
   await key(page,'Tab');
   await check('Tab reaches Quote first',()=>document.activeElement===document.querySelector('#message-quote-user [aria-label="引用"]'));
   await key(page,'Tab');
   await check('the next Tab reaches More',()=>document.activeElement===document.querySelector('#message-quote-user [aria-label="更多"]'));
   await page.evaluate(()=>document.activeElement.blur());
   await check('two empty Worker rows preserve the same-task group and its reply controls',()=>{
    const first=document.querySelector('#message-quote-assistant'),second=document.querySelector('#message-same-task'),other=document.querySelector('#message-other-task');
    const gap=(before,after)=>Math.round(after.querySelector('.assistant-message-bubble').getBoundingClientRect().top-before.querySelector('.assistant-message-bubble').getBoundingClientRect().bottom);
    return second.parentElement.hasAttribute('data-continues-task')&&getComputedStyle(second.querySelector('.message-task-title')).clipPath!=='none'&&
     ['empty-one','empty-two'].every(id=>document.getElementById('message-'+id).parentElement.getBoundingClientRect().height===0)&&
     !!second.querySelector('.markdown')&&!!second.querySelector('time')&&second.querySelectorAll('.message-actions button').length===2&&
     !other.parentElement.hasAttribute('data-continues-task')&&getComputedStyle(other.querySelector('.message-task-title')).clipPath==='none'&&
     gap(first,second)===(matchMedia('(pointer:coarse)').matches?54:8)&&gap(second,other)>gap(first,second);
   });
   if(width===1440){
    const center=await page.evaluate(()=>{
     const box=document.querySelector('#message-same-task .assistant-message-bubble').getBoundingClientRect();
     return {x:box.left+20,y:box.top+18};
    });
    await page.command('Input.dispatchMouseEvent',{type:'mouseMoved',...center});
    await wait(()=>getComputedStyle(document.querySelector('#message-same-task .message-actions')).opacity==='1');
    await page.screenshot('single-line-horizontal.png');
   }
   const timeBoxes=await page.evaluate(()=>[...document.querySelectorAll('.message-bubble-row')].map(row=>{
    const bubble=row.firstElementChild,time=bubble.querySelector('time');
    if(!bubble.querySelector('[data-aui-quote-selectable]'))return null;
    const b=bubble.getBoundingClientRect(),t=time.getBoundingClientRect();
    const text=document.createTreeWalker(bubble.querySelector('[data-aui-quote-selectable]'),NodeFilter.SHOW_TEXT);
    const range=document.createRange(),overlaps=[];
    for(let node=text.nextNode();node;node=text.nextNode()){
     range.selectNodeContents(node);
     if([...range.getClientRects()].some(r=>r.bottom>t.top&&r.top<t.bottom&&r.right>t.left&&r.left<t.right))overlaps.push(node.textContent);
    }
    const blocks=[...bubble.querySelectorAll('table,pre,img,video,figure')].map(node=>node.getBoundingClientRect());
    if(blocks.some(r=>r.bottom>t.top&&r.top<t.bottom&&r.right>t.left&&r.left<t.right))overlaps.push('rich content block');
    return {id:row.parentElement.id,time:time.textContent,keyboardLabel:time.getAttribute('aria-label'),tabIndex:time.tabIndex,inside:t.right<=b.right&&t.left>=b.left,bottom:b.bottom-t.bottom,overlaps};
   }).filter(Boolean));
   assert.ok(timeBoxes.every(t=>t.keyboardLabel&&t.tabIndex===0&&t.inside&&t.bottom===5&&!t.overlaps.length),JSON.stringify(timeBoxes));
   checks.push({width,label:'bubble time is keyboard-readable and clear of the text'});
   const dims=()=>[...document.querySelectorAll('.message-bubble-row')].map(row=>{
    const b=row.firstElementChild.getBoundingClientRect();return [b.width,b.height];
   });
   const beforeFocus=await page.evaluate(dims);
   await page.evaluate(()=>document.querySelector('#message-quote-user [aria-label="更多"]').focus());
   await wait(()=>getComputedStyle(document.querySelector('#message-quote-user time')).opacity==='1');
   await check('focus exposes the matching actions and time',()=>getComputedStyle(document.querySelector('#message-quote-user [data-slot="message-actions"]')).opacity==='1');
   assert.deepEqual(await page.evaluate(dims),beforeFocus);
   await copyFrom(page,'#message-quote-assistant');
   await check('copy starts under native user activation',()=>window.__copies.length===1&&window.__copies[0].active);
   await openMore(page,'#message-quote-assistant');
   await check('copy locks reentry',()=>document.querySelector('[role="menuitem"]').getAttribute('aria-disabled')==='true');
   await key(page,'Escape');
   await wait(()=>!document.querySelector('[role="menu"]'));
   await page.evaluate(()=>window.__clipboard.reject(Error('synthetic_clipboard_denied')));
   await wait(()=>document.querySelector('#message-quote-assistant .message-action-notice')?.textContent.includes('复制失败'));
   await check('copy failure remains visible and retryable',()=>{const notice=document.querySelector('#message-quote-assistant .message-action-notice');return !notice.classList.contains('sr-only')&&notice.getBoundingClientRect().height>1&&!document.querySelector('#message-quote-assistant [aria-label="更多"]').disabled;});
   await check('pending reentry did not duplicate clipboard writes',()=>window.__copies.length===1);
   await page.evaluate(()=>window.__copyMode='success');await copyFrom(page,'#message-quote-assistant');
   await wait(()=>document.querySelector('#message-quote-assistant .message-action-notice')?.textContent==='已复制');
   await check('copy keeps exact Markdown text and announces success',()=>window.__copies.at(-1).text.includes('https://example.com/hidden-target')&&document.querySelector('#message-quote-assistant .message-action-notice')?.textContent==='已复制');
   await check('copy success announces to assistive technology without adding a row',()=>{const notice=document.querySelector('#message-quote-assistant .message-action-notice');return notice?.getAttribute('role')==='status'&&notice.classList.contains('sr-only')&&notice.getBoundingClientRect().height<=1;});
   await check('copy temporarily shows a visible Check on More',()=>getComputedStyle(document.querySelector('#message-quote-assistant .message-copy-confirmed')).opacity==='1');
   const shortRow='#message-quote-user';
   const shortBox=await page.evaluate(()=>{const row=document.querySelector('#message-quote-user .user-message-bubble');const time=row.querySelector('time').getBoundingClientRect();return {height:row.offsetHeight,right:time.right,left:time.left};});
   if(width===390){
    const point=await page.evaluate(()=>{
     const trigger=document.querySelector('#message-quote-user [aria-label="更多"]');
     trigger.scrollIntoView({block:'center'});
     const r=trigger.getBoundingClientRect();
     return {x:r.x+r.width/2,y:r.y+r.height/2};
    });
    await page.command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await page.command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   }else await openMore(page,shortRow);
   await wait(()=>document.querySelectorAll('[role="menuitem"]').length===2&&!document.querySelectorAll('[role="menuitem"]')[1].hasAttribute('aria-disabled'));
   await check('the menu puts Copy before Favorite',()=>[...document.querySelectorAll('[role="menuitem"]')].map(item=>item.textContent).join('/')==='复制消息/收藏消息');
   await check('copy and favorite show their decorative icons beside the labels',()=>{
    const [copy,favorite]=[...document.querySelectorAll('[role="menuitem"]')];
    const copyIcon=copy.querySelector('svg.lucide-copy'),bookmark=favorite.querySelector('svg.lucide-bookmark');
    return [copyIcon,bookmark].every(icon=>icon?.getAttribute('aria-hidden')==='true'&&icon.getBoundingClientRect().width===18)&&bookmark.getAttribute('fill')==='none';
   });
   await page.screenshot('more-menu-'+width+'.png');
   await page.evaluate(()=>document.querySelectorAll('[role="menuitem"]')[1].focus());
   await key(page,'Enter');
   await wait(()=>document.querySelector('#message-quote-user .message-favorite-feedback')?.textContent==='已收藏');
   await wait(()=>!!document.querySelector('#message-quote-user .message-favorite-status'));
   const savedBox=await page.evaluate(()=>{
    const bubble=document.querySelector('#message-quote-user .user-message-bubble'),time=bubble.querySelector('time');
    const mark=bubble.querySelector('.message-favorite-status'),glyph=mark.firstElementChild.getBoundingClientRect();
    const text=bubble.querySelector('.markdown').getBoundingClientRect(),bounds=bubble.getBoundingClientRect();
    return {height:bubble.offsetHeight,right:time.getBoundingClientRect().right,left:time.getBoundingClientRect().left,
     markFits:glyph.width===8&&glyph.height===8&&glyph.top>bounds.top&&glyph.bottom<=text.top&&glyph.right<bounds.right&&glyph.left>bounds.left,
     passive:mark.getAttribute('role')==='img'&&mark.getAttribute('aria-label')==='已收藏'&&mark.tabIndex===-1&&getComputedStyle(mark).pointerEvents==='none',
     timeSeparate:!time.querySelector('svg')};
   });
   assert.deepEqual(savedBox,{height:shortBox.height,right:shortBox.right,left:shortBox.left,markFits:true,passive:true,timeSeparate:true});
   await page.screenshot('favorite-status-'+width+'.png');
   if(width===1440){
    await press(page,'[aria-label="收藏"]');
    await wait(()=>!!document.querySelector('#favorite-message-quote-user .message-favorite-status'));
    await openMore(page,'#favorite-message-quote-user');
    await wait(()=>[...document.querySelectorAll('[role="menuitem"]')].some(item=>item.textContent==='取消收藏'));
    await check('cancel favorite shows the filled bookmark',()=>document.querySelector('[role="menuitem"] svg.lucide-bookmark')?.getAttribute('fill')==='currentColor');
    await page.screenshot('more-menu-saved-'+width+'.png');
    await key(page,'Escape');
    await wait(()=>document.activeElement===document.querySelector('#favorite-message-quote-user [aria-label="更多"]'));
    await openMore(page,'#favorite-message-quote-user');
    await page.evaluate(()=>document.querySelectorAll('[role="menuitem"]')[1].focus());
    await key(page,'Enter');
    await wait(()=>!document.querySelector('#favorite-message-quote-user')&&document.activeElement?.classList.contains('favorite-history'));
    await press(page,'.canvas-tab-close');
    await wait(()=>!document.querySelector('.favorite-history'));
    checks.push({width,label:'favorite Preview shares message state, More menu and focus return'});
   }else{
    await openMore(page,shortRow);
    await wait(()=>[...document.querySelectorAll('[role="menuitem"]')].some(item=>item.textContent==='取消收藏'&&!item.hasAttribute('aria-disabled')));
    await page.evaluate(()=>document.querySelectorAll('[role="menuitem"]')[1].focus());
    await key(page,'Enter');
    await wait(()=>document.querySelector('#message-quote-user .message-favorite-feedback')?.textContent==='已取消收藏');
   }
   await wait(()=>!document.querySelector('#message-quote-user .message-favorite-status'));
   checks.push({width,label:'favorite round-trip keeps time and marker inside the bubble without adding height'});
   await openMore(page,'#message-favorite-file');
   await check('attachment-only favorites offer no copy or quote',()=>[...document.querySelectorAll('[role="menuitem"]')].map(item=>item.textContent).join('/')==='收藏消息');
   await key(page,'Escape');
   await wait(()=>document.activeElement===document.querySelector('#message-favorite-file [aria-label="更多"]'));
   if(width===1440){
    await page.evaluate(()=>{const bubble=document.querySelector('#message-quote-assistant .assistant-message-bubble');bubble.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2,clientX:500,clientY:220}));});
    await wait(()=>!!document.querySelector('[role="menu"]'));
    await key(page,'Escape');
    await wait(()=>!document.querySelector('[role="menu"]:not([data-ending-style])'));
    const preserved=await page.evaluate(()=>{const a=document.querySelector('#message-quote-assistant .markdown a');return a.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true,button:2}));});
    assert.equal(preserved,true);
    checks.push({width,label:'right-click opens the message menu and preserves the native link menu'});
   }
   await input(page,'保留已写说明');
   await press(page,'#message-quote-assistant [aria-label="引用"]');
   await wait(()=>!!document.querySelector('[aria-label="编辑引用 1"]'));
   await check('quote appends visible text and preserves draft and real editor focus',()=>{const q=JSON.parse(sessionStorage.getItem('homer-draft:composer-review')).quotes[0],e=document.querySelector('[contenteditable=true]');return q.messageId==='quote-assistant'&&q.text.includes('核对 资料 与 x = 1')&&q.text.includes('项目\t状态')&&!q.text.includes('https:')&&e.innerText==='保留已写说明'&&document.activeElement===e;});
   await press(page,'#message-quote-user [aria-label="引用"]');
   await check('second quote appends without replacing the original or sending',()=>JSON.parse(sessionStorage.getItem('homer-draft:composer-review')).quotes.length===2&&document.querySelector('[contenteditable=true]').innerText==='保留已写说明');
   await press(page,'[aria-label="删除引用 2"]');
   await page.command('Page.reload');await wait(()=>document.querySelector('[contenteditable=true]')?.innerText==='保留已写说明'&&!!document.querySelector('[aria-label="编辑引用 1"]'));
   await check('refresh keeps the original quote and draft',()=>JSON.parse(sessionStorage.getItem('homer-draft:composer-review')).quotes[0].messageId==='quote-assistant');
   await page.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
   await check('narrow layout has no horizontal page overflow',()=>document.documentElement.scrollWidth<=innerWidth);
   await page.evaluate(()=>{
    document.querySelector('#message-quote-assistant').scrollIntoView({block:'center'});
    document.querySelector('#message-quote-user [aria-label="更多"]').focus({preventScroll:true});
   });
   const hover=await page.evaluate(()=>{
    const r=document.querySelector('#message-quote-assistant .assistant-message-bubble').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};
   });
   if(width!==390)await page.command('Input.dispatchMouseEvent',{type:'mouseMoved',...hover});
   await wait(()=>getComputedStyle(document.querySelector('#message-quote-assistant time')).opacity==='1');
   await page.screenshot('message-actions-'+width+'.png');
   await press(page,'[aria-label="发送消息"]');
   await wait(()=>document.querySelector('[contenteditable=true]')?.innerText.trim()==='');
   // The composer clears optimistically, before the local server receives POST.
   const receiptDeadline=Date.now()+10000;
   while(!fixture.received.messages.length&&Date.now()<receiptDeadline)await new Promise(resolve=>setTimeout(resolve,20));
   assert.equal(fixture.received.messages.length,1);const sent=fixture.received.messages[0];
   assert.equal(sent.text,'保留已写说明');assert.equal(sent.quotes[0].messageId,'quote-assistant');assert.ok(sent.quotes[0].text.includes('项目\t状态'));assert.ok(!sent.quotes[0].text.includes('https:'));
   checks.push({width,label:'send preserves the exact quote identity and draft'});
   const accepted={...message('accepted-'+sent.requestId,'user',sent.text),requestId:sent.requestId,quotes:sent.quotes};
   const stream=message('stream-copy','assistant','流式合成正文','running');
   fixture.update({messages:[...initialMessages,accepted,stream],isRunning:true,activeMessageId:stream.id});
   await wait(()=>document.querySelector('#message-stream-copy [aria-label="更多"]')||!document.querySelector('.scroll-latest').disabled);
   if(await page.evaluate(()=>!document.querySelector('.scroll-latest').disabled))await press(page,'.scroll-latest');
   await wait(()=>!!document.querySelector('#message-stream-copy [aria-label="更多"]'));
   await page.evaluate(()=>window.__copyMode='success');await copyFrom(page,'#message-stream-copy');
   await wait(()=>window.__copies.at(-1)?.text==='流式合成正文');checks.push({width,label:'streaming copy remains available'});
   fixture.update({messages:[...initialMessages,accepted,{...stream,text:'x'.repeat(16001)}]});
   await wait(()=>document.querySelector('#message-stream-copy .markdown')?.textContent.length===16001);
   await press(page,'#message-stream-copy [aria-label="引用"]');
   await check('long quote preserves the complete visible text',()=>JSON.parse(sessionStorage.getItem('homer-draft:composer-review')).quotes[0].text.length===16001);
   await check('no application console warnings or errors',()=>window.__console.length===0);
   if(width===1440){
    const lead={...taskReply('boundary-lead','','one'),finalAnswers:[{id:'projected-answer',text:'仅在投影中的正文',completed:true}]};
    const middle=emptyWorker('boundary');
    const tail=taskReply('boundary-tail','继续核对。','one');
    const grouped=()=>document.querySelector('#message-boundary-tail')?.parentElement.hasAttribute('data-continues-task');
    fixture.reset({messages:[lead,middle,tail]});
    await page.command('Page.reload');
    await wait(grouped);
    const artifact={id:'artifact',messageId:middle.id,assetId:'synthetic',revision:1,title:'合成成果.md',sha256:'synthetic'};
    for(const [label,record,extras,selector] of [
     ['body',{...middle,text:'新出现的正文'},{},'.markdown'],
     ['start failure',{...middle,process:{...middle.process,items:[{kind:'workerEvent',id:'failed',revision:1,seq:1,event:{eventKind:'start_failed',title:'启动失败',body:'合成说明'}}]}},{},'.process-record-note'],
     ['unresolved task',{...middle,taskSourceUnresolved:true},{},'.process-record-note'],
     ['interaction note',middle,{inactiveInteractions:[{id:'expired',kind:'question',state:'expired',sourceRequestId:'request-boundary',processId:middle.process.id}]},'.message-state'],
     ['original request',{...middle,source:message('original-request','user','原请求')},{},'summary'],
     ['artifact',middle,{artifacts:[artifact]},'.file-list-open'],
     ['source link',{...middle,sources:[{id:'source',title:'合成链接',url:'https://example.com/',kind:'reply-link'}]},{},'.message-link-sources'],
     ['message actions',{...middle,text:' '},{},'.message-actions'],
     ['failed process',{...middle,status:'failed',process:{...middle.process,status:'failed'}},{},'.message-state'],
     ['interaction receipt',{...message(middle.id,'user',''),interaction:{id:'completed',kind:'question',title:'合成咨询',answers:[{text:'已答复'}]}},{},'[data-kind="question"]'],
    ]){
     fixture.update({messages:[lead,record,tail],inactiveInteractions:[],artifacts:[],...extras});
     await page.until(`!!document.querySelector(${JSON.stringify('#message-boundary '+selector)})&&!(${grouped})()`,10000);
     fixture.update({messages:[lead,middle,tail],inactiveInteractions:[],artifacts:[{...artifact,destination:'result.md'}]});
     await wait(grouped);
     checks.push({width,label:'same-ID '+label+' splits the group until the row becomes empty'});
    }
    fixture.update({messages:[lead,middle,{...tail,createdAt:tail.createdAt+86_400_000}]});
    await wait(()=>!!document.querySelector('#message-boundary-tail').parentElement.querySelector('.message-day-separator')&&
     !document.querySelector('#message-boundary-tail').parentElement.hasAttribute('data-continues-task'));
    checks.push({width,label:'an empty Worker record cannot continue a group across a day boundary'});
   }
   {
    const earlierReply=taskReply('stream-lead','已开始核对。','receipt-task');
    const activity={processId:'receipt-process',source:'internal',stage:'native',turnId:'receipt-turn'};
    const process={id:activity.processId,messageId:'receipt',threadId:'composer-review',sourceKind:'worker',sourceMessageIds:[],turnIds:[activity.turnId],state:'working',status:'running',revision:1,seq:1,items:[]};
    const receipt={...taskReply('receipt','','receipt-task'),createdAt:earlierReply.createdAt+60000,status:'running',audience:'internal',process};
    fixture.reset({messages:[earlierReply,receipt],mainActivity:activity});
    await page.command('Page.reload');
    await wait(()=>!!document.querySelector('#message-receipt .message-task-title'));
    await check('a Worker reply without a visible answer keeps its task title',()=>!document.querySelector('#message-receipt .assistant-message-bubble')&&getComputedStyle(document.querySelector('#message-receipt .message-task-title')).clipPath==='none');
    fixture.update({mainActivity:{...activity,finalText:'流式接续正文'}});
    await wait(()=>document.querySelector('#message-receipt .assistant-message-bubble')?.textContent.includes('流式接续正文'));
    await check('the projected Worker stream groups with its preceding task before persistence',()=>document.querySelector('#message-receipt').parentElement.hasAttribute('data-continues-task')&&getComputedStyle(document.querySelector('#message-receipt .message-task-title')).clipPath!=='none');
    await check('the internal stream has no timestamp',()=>!document.querySelector('#message-receipt .message-timestamp'));
    const published={...receipt,text:'已正式发布正文',status:'completed',audience:'user',process:{...process,state:'worked',status:'completed',final:{id:receipt.id,text:'已正式发布正文'}}};
    fixture.update({messages:[earlierReply,published],mainActivity:undefined});
    const selector='#message-receipt .assistant-message-bubble > time.message-timestamp';
    const expected=new Date(receipt.createdAt).toISOString();
    await page.until('document.querySelector('+JSON.stringify(selector)+')?.dateTime==='+JSON.stringify(expected),10000);
    await check('the published reply retains grouping and renders only one timestamp',()=>{
     const row=document.querySelector('#message-receipt');
     return row.parentElement.hasAttribute('data-continues-task')&&row.querySelectorAll('time.message-timestamp').length===1&&!row.parentElement.querySelector('.message-day-separator');
    });
    await page.command('Page.reload');
    await page.until('document.querySelector('+JSON.stringify(selector)+')?.dateTime==='+JSON.stringify(expected),10000);
    if(width===390){
     await check('the published reply timestamp stays visible after refresh on touch',()=>getComputedStyle(document.querySelector('#message-receipt time')).opacity==='1');
    }else{
     await page.evaluate(()=>document.querySelector('#message-receipt').scrollIntoView({block:'center',behavior:'instant'}));
     await page.command('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
     await wait(()=>getComputedStyle(document.querySelector('#message-receipt time')).opacity==='0');
     const corner=await page.evaluate(()=>{
      const rect=document.querySelector('#message-receipt .assistant-message-bubble').getBoundingClientRect();
      return {x:rect.right-8,y:rect.bottom-8};
     });
     await page.command('Input.dispatchMouseEvent',{type:'mouseMoved',...corner});
     await wait(()=>getComputedStyle(document.querySelector('#message-receipt time')).opacity==='1');
     checks.push({width,label:'hovering the published reply bottom-right reveals its time after refresh'});
     await page.command('Input.dispatchMouseEvent',{type:'mouseMoved',x:1,y:1});
     await wait(()=>getComputedStyle(document.querySelector('#message-receipt time')).opacity==='0');
     await page.evaluate(()=>document.querySelector('#message-receipt').focus({preventScroll:true}));
     await key(page,'Tab');
     await wait(()=>document.activeElement===document.querySelector('#message-receipt time')&&getComputedStyle(document.activeElement).opacity==='1');
     checks.push({width,label:'Tab reaches and reveals the published reply timestamp'});
    }
   }
   if(width===1440){
    const longText=Array.from({length:24},(_,i)=>'第'+i+'段。这里验证长回复从顶部进入并随所属消息一起离开。').join('\n\n');
    fixture.reset({messages:[
      message('start','user','看看停靠边界。'),
      message('wrap','assistant','同一条消息随着阅读区域变窄会从单行变成多行，按钮应当跟随正文布局调整。'),
      message('long','assistant',longText),
      message('long-user','user',longText),
      message('end','assistant',longText),
    ]});
    await page.evaluate(()=>sessionStorage.removeItem('homer-draft:composer-review'));
    await page.command('Page.reload');
    await wait(()=>!!document.querySelector('#message-end .message-actions'));
    await page.command('Input.dispatchMouseEvent',{type:'mouseWheel',x:440,y:260,deltaX:0,deltaY:-20000});
    await wait(()=>document.querySelector('.thread-viewport').scrollTop<50);
    const wrapping=()=>document.querySelector('#message-wrap .message-bubble-row')?.hasAttribute('data-single-line');
    const evaluate=(fn,arg)=>page.evaluate('('+fn+')('+JSON.stringify(arg)+')');
    const position=(id)=>evaluate(id=>{
      const viewport=document.querySelector('.thread-viewport');
      const row=document.querySelector('#message-'+id+' .message-bubble-row');
      if(!row)return null;
      return {top:viewport.getBoundingClientRect().top,row:row.getBoundingClientRect().toJSON(),bar:row.querySelector('.message-actions').getBoundingClientRect().toJSON(),scroll:viewport.scrollTop,visible:getComputedStyle(row.querySelector('.message-actions')).opacity};
    },id);
    const resize=(width)=>page.command('Emulation.setDeviceMetricsOverride',{width,height:850,deviceScaleFactor:1,mobile:false});
    const setScroll=(delta)=>evaluate(delta=>{
      const viewport=document.querySelector('.thread-viewport');
      viewport.scrollTop+=delta;
    },delta);
    await wait(wrapping);
    await resize(320);
    await wait(()=>document.querySelector('#message-wrap .message-bubble-row')?.hasAttribute('data-single-line')===false);
    await resize(1440);
    await wait(wrapping);
    checks.push({width,label:'one mounted message switches both ways when reading width changes'});
    await page.evaluate(()=>{
      window.actionLayoutChanges=0;
      new MutationObserver(records=>window.actionLayoutChanges+=records.length).observe(
        document.querySelector('#message-wrap .message-bubble-row'),{attributeFilter:['data-single-line']},
      );
    });
    for(const id of ['long','long-user']){
      const current=await position(id);
      await setScroll(current.row.top-current.top-120);
      await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
      const start=await position(id);
      assert.ok(start.row.top>start.top,JSON.stringify({id,start}));
      assert.ok(Math.abs(start.bar.top-start.row.top)<=1,JSON.stringify({id,start}));
      await page.command('Input.dispatchMouseEvent',{type:'mouseMoved',x:(start.row.left+start.row.right)/2,y:start.row.top+40});
      await page.command('Input.dispatchMouseEvent',{type:'mouseWheel',x:(start.row.left+start.row.right)/2,y:start.row.top+40,deltaX:0,deltaY:350});
      await page.until('Math.abs(document.querySelector(".thread-viewport").scrollTop-'+(start.scroll+350)+')<4',10000);
      const pin=await position(id);
      assert.ok(Math.abs(pin.bar.top-pin.top)<=1,JSON.stringify({id,pin}));
      assert.equal(pin.visible,'1');
      await page.command('Input.dispatchMouseEvent',{type:'mouseMoved',x:pin.bar.left+18,y:pin.bar.top+18});
      assert.equal((await position(id)).visible,'1');
      await page.screenshot('pinned-'+id+'.png');
      await setScroll(pin.row.bottom-pin.top-20);
      const tail=await position(id);
      assert.ok(tail.bar.top<tail.top&&Math.abs(tail.bar.bottom-tail.row.bottom)<=1,JSON.stringify({id,tail}));
      await setScroll(42);
      const gone=await position(id);
      assert.ok(!gone||gone.bar.bottom<gone.top);
      await setScroll(start.scroll-(gone?.scroll??(tail.scroll+42)));
      const back=await position(id);
      assert.ok(back&&Math.abs(back.bar.top-back.row.top)<=1);
      checks.push({width,label:id+' stickiness enters and leaves at its own boundaries in each scroll direction'});
    }
    await check('wheel scrolling does not reclassify the already mounted one-line message',()=>window.actionLayoutChanges===0);
    const replies=Array.from({length:100},(_,i)=>taskReply('group-'+i,'连续同事项回复 '+i,'virtual-task'));
    earlier=[...replies.slice(0,25),emptyWorker('history-gap')];
    fixture.reset({messages:replies.slice(25),features:{draftUpload:true,taskOverview:false,taskConversation:1}});
    await page.command('Page.reload');
    await wait(()=>!!document.querySelector('#message-group-99')&&document.querySelector('.scroll-latest')?.disabled);
    await check('virtualized rows keep the group even when their predecessor is not mounted',()=>{
     const first=document.querySelector('[data-continues-task] > .assistant-message');
     if(!first)return false;
     const ordinal=Number(first.id.split('-').at(-1));
     return ordinal>0&&!document.getElementById('message-group-'+(ordinal-1))&&getComputedStyle(first.querySelector('.message-task-title')).clipPath!=='none';
    });
    await page.command('Input.dispatchMouseEvent',{type:'mouseWheel',x:720,y:250,deltaX:0,deltaY:-100000});
    await wait(()=>!!document.querySelector('#message-group-25'));
    await check('the first loaded message shows its task before earlier history arrives',()=>getComputedStyle(document.querySelector('#message-group-25 .message-task-title')).clipPath==='none');
    const deadline=Date.now()+10000;
    while(!releaseBefore&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,20));
    assert.ok(releaseBefore);
    const atBoundary=()=>document.querySelector('#message-group-25').getBoundingClientRect().top-document.querySelector('.thread-viewport').getBoundingClientRect().top;
    const saved=await page.evaluate(atBoundary);
    releaseBefore();
    await wait(()=>document.querySelector('#message-group-25')?.parentElement.hasAttribute('data-continues-task'));
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.ok(Math.abs(await page.evaluate(atBoundary)-saved)<=2,'prepending a same-task reply preserves the reading anchor');
    await page.command('Input.dispatchMouseEvent',{type:'mouseWheel',x:720,y:250,deltaX:0,deltaY:-100000});
    await wait(()=>!!document.querySelector('#message-group-0'));
    await check('group lead keeps its title when scrolled back into view',()=>getComputedStyle(document.querySelector('#message-group-0 .message-task-title')).clipPath==='none');
    checks.push({width,label:'prepending the same task updates its grouping across the page boundary and preserves the reading anchor'});
   }
   const original=message('web-original','assistant','普通引用原文');
   const image={assetId:'asset-00000000-0000-0000-0000-000000000001',revision:1};
   const beforeScreenshots=screenshotReads;
   const screenshot={...image,assetId:'asset-00000000-0000-0000-0000-000000000003',width:256,height:256};
   const mixed={...message('web-mixed','user','请修改套餐页。'),
    quotes:[{messageId:original.id,text:original.text,annotation:'',whole:true},{messageId:original.id,text:original.text,annotation:'沿用原名。'}],
    resourceReferences:[{...webRefs[0],annotations:webRefs[0].annotations.map((note,i)=>({...note,screenshot:{...screenshot,region:{x:20+i*80,y:20,width:30,height:30}}}))},webRefs[1],{kind:'image',source:{kind:'draft-image'},image,width:256,height:256,
     annotations:[{id:'region',region:{x:0,y:0,width:20,height:20},comment:'保留图注。'}]}],
    media:[{...image,kind:'image',state:'ready',mime:'image/png',size:sampleImage.length,filename:'截图.png'},{...screenshot,kind:'image',state:'ready',mime:'image/png',size:sampleImage.length,filename:'网页截图.png'},
     {assetId:'asset-00000000-0000-0000-0000-000000000002',revision:1,kind:'file',state:'ready',mime:'text/csv',size:10,filename:'套餐名称.csv'}],
   };
   const legacy={...message('web-legacy','user','先处理历史备注。'),resourceReference:{...webRefs[0],annotations:webRefs[0].annotations.map(note=>({...note,id:'legacy-note'}))}};
   fixture.reset({messages:[original,legacy,mixed],features:{draftUpload:true,taskOverview:false,previewReferenceCollections:2}});
   await page.command('Page.reload');
   const mixedRow='#message-web-mixed';
   await wait(()=>!!document.querySelector('#message-web-mixed'));
   await check('web annotations keep separate source groups and only available actions',()=>{
    const groups=[...document.querySelectorAll('#message-web-mixed .web-annotation-card')];
    return groups.length===2&&groups.every(group=>group.querySelector('.web-annotation-title')?.textContent==='套餐页'&&!group.querySelector('.annotation-source-action, summary'))&&groups[0].querySelectorAll('ol > li').length===2&&groups[1].querySelectorAll('ol > li').length===1&&!groups[1].querySelector('[role=button]');
   });
   const shown=await page.evaluate(()=>[...document.querySelectorAll('#message-web-mixed .web-annotation-card li')].map(item=>[
    item.querySelector('.web-annotation-element').textContent,item.querySelector('.web-annotation-comment').textContent,
   ]));
   assert.deepEqual(shown,[['开始试用',longRemark],['自动续费','说明取消规则。'],['企业版','写明回复时间。']]);
   await check('legacy and current web notes retain selectable text, list semantics and wrapping',()=>{
    const legacy=document.querySelector('#message-web-legacy .web-annotation-card');
    const lists=[...document.querySelectorAll('#message-web-mixed .web-annotation-card ol')];
    const note=lists[0].querySelector('.web-annotation-comment');
    const range=document.createRange(),selection=window.getSelection();
    range.selectNodeContents(note);selection.removeAllRanges();selection.addRange(range);
    const selected=selection.toString()===note.textContent;selection.removeAllRanges();
    return legacy?.querySelectorAll('ol > li').length===2&&legacy.querySelector('.web-annotation-title')?.textContent==='套餐页'&&
     lists.every(list=>list.getAttribute('role')==='list')&&selected&&getComputedStyle(note).whiteSpace==='pre-wrap'&&
     document.querySelector('.thread-viewport').scrollWidth<=document.querySelector('.thread-viewport').clientWidth&&
     lists.every(list=>list.scrollWidth<=list.clientWidth+1);
   });
   await check('paired image and ordinary file appear only once beside the web notes',()=>{
    const row=document.querySelector('#message-web-mixed');
    return row.querySelectorAll('.message-attachment').length===2&&row.querySelectorAll('.image-reference .message-attachment').length===1&&
     row.querySelectorAll('.message-attachments .message-attachment').length===1&&row.textContent.includes('套餐名称.csv');
   });
   await page.evaluate(()=>window.__copyMode='success');
   await copyFrom(page,mixedRow);
   await wait(()=>window.__copies.at(-1)?.text==='请修改套餐页。');
   await page.evaluate(()=>document.querySelector('#message-web-mixed .reference-card-compact').scrollIntoView({block:'start'}));
   await page.screenshot('web-annotations-'+width+'-light.png');
   await page.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'dark'}]});
   await wait(()=>document.documentElement.dataset.theme==='dark');
   await check('dark annotations fit inside the viewport',()=>document.documentElement.scrollWidth<=innerWidth);
   await page.screenshot('web-annotations-'+width+'-dark.png');
   await page.command('Emulation.setEmulatedMedia',{features:[{name:'prefers-color-scheme',value:'light'}]});
   await wait(()=>document.querySelectorAll('#message-web-mixed .annotation-web-thumbnail [role=button]').length===2);
   assert.equal(screenshotReads-beforeScreenshots,1,'two screenshot rows share one media request in the card');
   for(const index of [0,1]){
    await page.evaluate(`document.querySelectorAll('#message-web-mixed .annotation-web-thumbnail [role=button]')[${index}].focus()`);
    await key(page,'Enter');
    await wait(()=>!!document.querySelector('.aui-image-zoom-framed .image-reference-region'));
    const frames=await page.evaluate(()=>[...document.querySelectorAll('.aui-image-zoom-framed .image-reference-region')].map(box=>box.textContent));
    assert.deepEqual(frames,[String(index+1)]);
    if(index===1){
     await wait(()=>getComputedStyle(document.querySelector('[data-slot=image-zoom-overlay]')).opacity==='1');
     await page.screenshot('web-zoom-'+width+'.png');
    }
    await key(page,'Escape');
    await wait(()=>!document.querySelector('.aui-image-zoom-framed')&&document.activeElement.closest('.annotation-web-thumbnail'));
   }
   await check('whole card precedes the fragment card',()=>{
    const bubble=document.querySelector('#message-web-mixed .user-message-bubble');
    const children=[...bubble.children];
    return children.findIndex(x=>x.textContent.includes('消息引用'))<children.findIndex(x=>x.querySelector('.message-quote-source'));
   });
   await press(page,mixedRow+' .message-quote-source');
   await wait(()=>document.activeElement?.id==='message-web-original');
   checks.push({width,label:'ordinary quote keyboard navigation and whole-message copy preserve their behavior'});
   if(width===1440){
    const notes=mixed.resourceReferences[0].annotations;
    const broken=[4,5].map((suffix,index)=>({...notes[index],id:'unavailable-'+suffix,comment:'截图不可用时保留备注 '+suffix,
     screenshot:{...screenshot,assetId:screenshot.assetId.slice(0,-1)+suffix,region:notes[index].screenshot.region}}));
    const separated={...mixed,resourceReferences:[{...mixed.resourceReferences[0],annotations:[
     {...notes[0],comment:'长备注\n'.repeat(140)},notes[1],...broken]}],
     media:[...mixed.media,...broken.map(({screenshot})=>({...screenshot,kind:'image',state:'ready',mime:'image/png',size:10,filename:'不可用.png'}))]};
    const startReads=screenshotReads,startHttpFailures=httpFailures,startDecodeFailures=decodeFailures;
    fixture.reset({messages:[original,separated],features:{draftUpload:true,taskOverview:false,previewReferenceCollections:2}});
    await page.command('Page.reload');
    await wait(()=>!!document.querySelector('#message-web-mixed .web-annotation-card li'));
    await page.evaluate(()=>document.querySelector('#message-web-mixed .web-annotation-card li').scrollIntoView({block:'start'}));
    await wait(()=>!!document.querySelector('#message-web-mixed .web-annotation-card li:first-child [role=button]'));
    assert.equal(screenshotReads-startReads,1);
    await page.evaluate(()=>document.querySelector('#message-web-mixed .web-annotation-card li:nth-child(2)').scrollIntoView({block:'center'}));
    await wait(()=>!!document.querySelector('#message-web-mixed .web-annotation-card li:nth-child(2) [role=button]'));
    assert.equal(screenshotReads-startReads,1,'distant rows share the same retained screenshot load');
    await wait(()=>[...document.querySelectorAll('#message-web-mixed .web-annotation-card li:nth-child(n+3) .annotation-web-thumbnail')].every(node=>node.matches(':empty')));
    assert.ok(httpFailures>startHttpFailures&&decodeFailures>startDecodeFailures);
    await check('HTTP and decoding failures preserve the full-width annotation copy',()=>{
     const rows=[...document.querySelectorAll('#message-web-mixed .web-annotation-card li:nth-child(n+3)')];
     return rows.length===2&&rows.every(row=>{
      const thumb=row.querySelector('.annotation-web-thumbnail');
      const content=row.querySelector('.annotation-row-text');
      return thumb&&getComputedStyle(thumb).position==='absolute'&&content.getBoundingClientRect().width===row.querySelector('.annotation-row').getBoundingClientRect().width&&row.textContent.includes('截图不可用时保留备注');
     });
    });
    const startRecovered=recoveredReads;
    recoverScreenshot=true;
    try {
     for(let visit=0;visit<2;visit++){
      await page.evaluate(()=>document.querySelector('#message-web-mixed .web-annotation-card li').scrollIntoView({block:'start'}));
      await wait(()=>!document.querySelector('#message-web-mixed .web-annotation-card li:nth-child(2) [role=button]'));
      await page.evaluate(()=>document.querySelector('#message-web-mixed .web-annotation-card li:nth-child(3)').scrollIntoView({block:'center'}));
      await wait(()=>!!document.querySelector('#message-web-mixed .web-annotation-card li:nth-child(3) [role=button] img')?.naturalWidth);
      assert.equal(recoveredReads-startRecovered,1,'the failed read retries on re-entry, then the successful result remains shared');
     }
    } finally {recoverScreenshot=false;}
    checks.push({width,label:'failed screenshot retries after viewport re-entry and retains the successful load'});
   }
   if(width===1440){
    earlier=Array.from({length:5},(_,i)=>message('web-older-'+i,'assistant','更早的消息 '+i));
    releaseBefore=undefined;
    fixture.reset({messages:[legacy,original,mixed],features:{draftUpload:true,taskOverview:false,previewReferenceCollections:2}});
    await page.command('Page.reload');
    await wait(()=>!!document.querySelector('#message-web-legacy .web-annotation-comment'));
    await page.command('Input.dispatchMouseEvent',{type:'mouseWheel',x:720,y:250,deltaX:0,deltaY:-10000});
    const deadline=Date.now()+10000;
    while(!releaseBefore&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,20));
    assert.ok(releaseBefore,'reached the older-history request');
    const position=()=>document.querySelector('#message-web-legacy .web-annotation-comment').getBoundingClientRect().top-document.querySelector('.thread-viewport').getBoundingClientRect().top;
    await wait(()=>{
     const remark=document.querySelector('#message-web-legacy .web-annotation-comment').getBoundingClientRect();
     const viewport=document.querySelector('.thread-viewport').getBoundingClientRect();
     return remark.top<viewport.bottom&&remark.bottom>viewport.top;
    });
    const saved=await page.evaluate(position);
    releaseBefore();
    await wait(()=>!!document.querySelector('#message-web-older-4'));
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    assert.ok(Math.abs(await page.evaluate(position)-saved)<=2,'prepending older messages preserves the long annotation reading anchor');
    checks.push({width,label:'long annotation reading anchor survives history pagination'});
   }
   assert.deepEqual(page.errors,[]);assert.deepEqual(page.blocked,[]);
  }catch(error){writeFileSync(join(destination,'failure-'+width+'.json'),JSON.stringify({error:String(error),state:await page.evaluate(()=>({text:document.querySelector('[contenteditable=true]')?.innerText,composer:document.querySelector('.composer-area')?.innerText,send:document.querySelector('[aria-label="发送消息"]')?.outerHTML})),received:fixture.received,errors:page.errors},null,2));await page.screenshot('failure-'+width+'.png');throw error;}finally{await page.close();}
 }
 writeFileSync(join(destination,'results.json'),JSON.stringify({checks,version:chrome.version},null,2));
 console.log(JSON.stringify({passed:checks.length,widths:[1440,390,320],evidence:destination}));
}finally{
 const exit=await chrome?.close();
 await fixture.close();
 if(exit){assert.equal(exit.code,0);assert.equal(exit.forced,false);assert.equal(exit.watchdog,false);}
}
