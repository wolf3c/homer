// Built UI, synthetic SSE and callback receipts, isolated Chrome profile.
import assert from 'node:assert/strict';
import {resolve,join} from 'node:path';
import {writeFileSync} from 'node:fs';
import {buildApprovalUI} from './helpers/build-approval-ui.mjs';
import {approval} from './fixtures/approval-browser-server.mjs';
import {composerFixture} from './fixtures/composer-browser-server.mjs';
import {isolatedChrome} from './web-history-browser-cdp.mjs';

const evidence=resolve(process.env.HOMER_BROWSER_EVIDENCE??'.codex/scratch/pending-approvals');
const webDir=process.env.HOMER_APPROVAL_WEB_DIR??process.env.HISTORY_FOLLOWUP_BUILD??await buildApprovalUI(join(evidence,'candidate'));
const browser=await isolatedChrome(evidence,{mockKeychain:true});
const results=[];
const pairedOnly=process.argv.includes('--paired-only');
async function pairedApproval(){
 const transport={
  name:'synthetic-approval-rtc',enforce:'pre',
  resolveId(id){if(/(?:^|\/)mobile-connection(?:\.js)?$/.test(id))return '\0approval-rtc';},
  load(id){if(id==='\0approval-rtc')return `
   export const mobileEvents=new EventTarget();
   export const mobileConnected=()=>true, mobileTransportError=()=>'mobile_not_connected';
   export const markMobileRecovery=()=>{}, mobileTransferConnection=()=>({current:()=>false});
   export const mobileCall=(op,input)=>window.approvalRTC.call(op,input);
   window.pushApprovalState=value=>mobileEvents.dispatchEvent(new MessageEvent('state',{data:JSON.stringify(value)}));
  `;},
  transformIndexHtml(html){return html.replace('<head>','<head><meta name="homer-mobile" content="true">');},
 };
 const pairedDir=await buildApprovalUI(join(evidence,'paired-ui'),[transport]);
 const f=await composerFixture({webDir:pairedDir,branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-64.png')});
 const p=await browser.page(f.url,390);
 const threadId='paired-approval',readEpoch='paired-epoch';
 const next={...approval,id:'next-approval'};
 const oldState={threadId,messages:[],work:[],isRunning:false,activeMessageId:null,conversationView:5,
   upgrade:{phase:'running'},interactions:[approval],pendingApprovals:{items:[{id:approval.id},{id:next.id}],first:approval},
   history:{protocol:3,readEpoch,moreQueue:null,moreInteractions:null,page:{protocol:3,threadId,revision:1,messages:[],units:[],before:null,after:null}}};
 const resolved={...oldState,interactions:[next],pendingApprovals:{items:[{id:next.id}],first:next},history:{...oldState.history,page:{...oldState.history.page,revision:2}}};
 try{
  await p.command('Page.addScriptToEvaluateOnNewDocument',{source:`
   window.approvalRTC={
    reads:0,submissions:[],checks:[],nextReads:0,
    call(op,input){
     if(op==='history.state')return ++this.reads===1?Promise.resolve(${JSON.stringify(oldState)}):new Promise(resolve=>{this.finishState=resolve;});
     if(op==='interactions.respond'){this.submissions.push(input);return Promise.reject(Error('main_engine_unavailable'));}
     if(op==='history.interactions'){
      this.checks.push(input);
      if(input.id===${JSON.stringify(next.id)}){
       const reply=${JSON.stringify({threadId,readEpoch,revision:2,approval:next})};
       switch(++this.nextReads){
        case 1:return Promise.reject(Error('web_receipt_unconfirmed'));
        case 2:return Promise.resolve({...reply,threadId:'other-thread'});
        case 3:return new Promise(resolve=>{this.finishOlderNext=()=>resolve({...reply,approval:{...reply.approval,approval:{...reply.approval.approval,title:'过期点查结果'}}});});
        default:return Promise.resolve(reply);
       }
      }
      return new Promise((resolve,reject)=>{this.finishPoint=resolve;this.failPoint=reject;});
     }
     if(op==='history.receipts')return Promise.resolve({acceptedRequestIds:[]});
     return Promise.resolve({});
    }
   };
  `});
  await p.navigate();
  const action='#task-interaction-'+approval.id+' [data-slot=approval-card-deny]';
  await p.until(`!!document.querySelector('${action}:not(:disabled)')`,8000);
  await p.evaluate(`document.querySelector('${action}').click()`);
  await p.until(()=>typeof window.approvalRTC.finishState==='function',5000);
  await p.evaluate(`window.pushApprovalState(${JSON.stringify(oldState)})`);
  await p.evaluate(`window.approvalRTC.finishState(${JSON.stringify(resolved)})`);
  await p.evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));
  assert.equal(await p.evaluate(`!!document.querySelector('${action}:not(:disabled)')`),false,
   'an old RTC push cannot confirm a rejected approval while the newer read is in flight');
  assert.deepEqual(await p.evaluate(()=>window.approvalRTC.checks),[{id:approval.id,readEpoch}]);
  await p.evaluate(()=>{
   window.lateApprovalPoint=window.approvalRTC.finishPoint;
   [...document.querySelectorAll('.approval-receipt-check')].find(button=>button.textContent==='核对原请求').click();
  });
  await p.until(()=>window.approvalRTC.checks.length===2,5000);
  await p.evaluate(()=>window.approvalRTC.failPoint(Error('web_receipt_unconfirmed')));
  await p.until(()=>document.body.innerText.includes('暂时无法核对原请求。'),5000);
  assert.equal(await p.evaluate(`document.querySelector('${action}')?.disabled`),true,
   'an unknown point-read result retains the original approval and lock');
  await p.evaluate(()=>[...document.querySelectorAll('.approval-receipt-check')].find(button=>button.textContent==='核对原请求').click());
  await p.until(()=>window.approvalRTC.checks.length===3,5000);
  await p.evaluate(()=>window.approvalRTC.failPoint(Error('interaction_not_live')));
  await p.evaluate(`window.lateApprovalPoint(${JSON.stringify({threadId,readEpoch,revision:1,approval})})`);
  await p.evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));
  assert.equal(await p.evaluate(`!!document.querySelector('${action}')`),false,
   'an authoritative inactive point read removes the original card without waiting for another push');
  await p.until(()=>window.approvalRTC.nextReads===1,5000);
  await p.evaluate(`window.pushApprovalState(${JSON.stringify({...oldState,history:{...oldState.history,page:{...oldState.history.page,revision:2}}})})`);
  const retry=()=>[...document.querySelectorAll('.composer-approval button')].find(button=>button.textContent==='重新核对审批');
  assert.equal(await p.evaluate(`!!(${retry})()`),true,'an unloaded approval offers a retry after a failed point read and newer snapshot');
  const clickRetry=()=>p.evaluate(`(${retry})().click()`);
  await clickRetry();
  await p.until(()=>window.approvalRTC.nextReads===2,5000);
  assert.equal(await p.evaluate(()=>!!document.querySelector('#task-interaction-next-approval')),false,'another thread cannot supply the card');
  await clickRetry();
  await p.until(()=>typeof window.approvalRTC.finishOlderNext==='function',5000);
  await clickRetry();
  await p.until(()=>!!document.querySelector('#task-interaction-next-approval [data-slot=approval-card-deny]:not(:disabled)'),5000);
  await p.evaluate(()=>window.approvalRTC.finishOlderNext());
  assert.equal(await p.evaluate(()=>document.body.innerText.includes('过期点查结果')),false);
  await p.evaluate(`window.pushApprovalState(${JSON.stringify(oldState)})`);
  await p.evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));
  assert.equal(await p.evaluate(`!!document.querySelector('${action}')`),false,'a queued old push cannot restore the expired card');
  await p.until(()=>!!document.querySelector('#task-interaction-next-approval [data-slot=approval-card-deny]:not(:disabled)'),5000);
  assert.equal(await p.evaluate(()=>window.approvalRTC.submissions.length),1);
  assert.ok((await p.evaluate(()=>window.approvalRTC.checks)).some(check=>check.id===next.id&&check.readEpoch===readEpoch));
  assert.deepEqual(p.errors,[]);
  results.push({pairedRTC:true,oldPushBeforeRead:true,exactPointCheck:true,staleApprovalLocked:true,latePointIgnored:true,inactiveCardRemoved:true,unknownPointReadRetained:true,oldestRemainingSelected:true,crossPageRetry:true,foreignPointIgnored:true,supersededRetryIgnored:true});
 }catch(error){
  console.error(JSON.stringify({errors:p.errors,body:await p.evaluate(()=>document.body.innerText),reads:await p.evaluate(()=>window.approvalRTC.reads)}));
  throw error;
 }finally{try{await p.close();}finally{await f.close();}}
}
let exit;
try{
 if(!process.argv.includes('--desktop-only'))await pairedApproval();
 for(const width of pairedOnly?[]:[1440,390,320]){
  const threadId='approval-composer',readEpoch='composer-synthetic-epoch';
  const [first,second,third]=['first','second','third'].map(id=>({...approval,id,sourceRequestId:undefined,
    sourceMessageId:id==='first'?'synthetic-history-28':undefined,
    approval:{...approval.approval,title:'合成审批 '+id}}));
  const rows=Array.from({length:30},(_,index)=>({
    id:'synthetic-history-'+index,threadId,role:index%2?'assistant':'user',text:'只用于隔离验收的合成历史。'.repeat(6),
    status:'completed',createdAt:1700000000000+index*1000,
  }));
  let holdId,releaseRead,earlyTarget,refuse=false,holdRefusal=false,releaseRefusal;
  const sent=[],pending=items=>({interactions:items,pendingApprovals:{items:items.map(({id,sourceMessageId})=>({id,sourceMessageId})),first:items[0]}});
  const f=await composerFixture({
    webDir,branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-64.png'),
    interaction({url,body,json}){sent.push({id:url.pathname.split('/').at(-1),...body});if(holdRefusal){releaseRefusal=()=>json({error:'main_engine_unavailable'},503);return;}return json({error:refuse?'main_engine_unavailable':'synthetic_transport_unknown'},503);},
    historyInteractions({body,json,revision,state,currentRevision}){
      const known=state.interactions.find(item=>item.id===body.id);
      const target=known??(earlyTarget?.id===body.id?earlyTarget:undefined);
      if(!target)return json({error:'interaction_not_live'},409);
      const reply=()=>json({items:[],after:null,approval:target,threadId,readEpoch,revision:known?revision:revision+1});
      if(body.id===holdId){releaseRead=()=>json({items:[],after:null,approval:target,threadId,readEpoch,revision:currentRevision()});return;}
      return reply();
    },
  });
  f.reset({threadId,messages:rows,...pending([first])});
  let p;
  try{
   p=await browser.page(f.url,width);
   await p.command('Page.addScriptToEvaluateOnNewDocument',{source:`
     if(${width}!==320)window.homerMainDraft={read:async()=>({}),write:async()=>true};
     window.homerDesktopNotifications={subscribe(check,open){window.selectNotice=open;return ()=>{}},visibility:async()=>{}};
   `});
   await p.navigate();
   await p.until(()=>!!document.querySelector('.composer-area #task-interaction-first button:not(:disabled)'));
   assert.equal(await p.evaluate(()=>document.querySelectorAll('.thread-viewport [data-slot="approval-card"]').length),0);
   if(width===320)assert.equal(await p.evaluate(()=>document.querySelector('.composer-approval').nextElementSibling.classList.contains('composer')),true);
   else assert.equal(await p.evaluate(()=>!!document.querySelector('.composer-approval + .sr-only[role="status"] + .composer')),true);
   assert.equal(await p.evaluate(()=>document.querySelector('.composer').getBoundingClientRect().top-
     document.querySelector('#task-interaction-first').getBoundingClientRect().bottom),20);
   await p.evaluate(()=>document.querySelector('#task-interaction-first a').click());
   await p.until(()=>document.activeElement?.id==='message-synthetic-history-28');
   const contentEditable='.composer .aui-lexical-input[contenteditable="true"]';
   await p.evaluate(`document.querySelector(${JSON.stringify(contentEditable)}).focus()`);
   await p.command('Input.insertText',{text:'未发送的合成草稿'});
   const scrollTop=await p.evaluate(()=>document.querySelector('.thread-viewport').scrollTop);
   const wheelPoint=await p.evaluate(()=>{const r=document.querySelector('.thread-viewport').getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};});
   await p.command('Input.dispatchMouseEvent',{type:'mouseWheel',...wheelPoint,deltaX:0,deltaY:-750});
   await p.until(`document.querySelector(".thread-viewport").scrollTop < ${scrollTop-20}`);
   const anchor=()=>{const v=document.querySelector('.thread-viewport'),top=v.getBoundingClientRect().top;
     const row=[...v.querySelectorAll('[data-conversation-message]')].find(node=>node.getBoundingClientRect().bottom>top);
     return {id:row?.id,offset:Math.round((row?.getBoundingClientRect().top??0)-top)};};
   const before=await p.evaluate(anchor);
   f.update(pending([first,second]));
   await p.until(()=>!!document.querySelector('.approval-switch')?.textContent.includes('1/2'));
   assert.equal(await p.evaluate(()=>document.activeElement?.matches('[contenteditable=true]')),true);
   await p.until(`JSON.stringify((${anchor})())===${JSON.stringify(JSON.stringify(before))}`);
   assert.match(await p.evaluate(`document.querySelector(${JSON.stringify(contentEditable)}).textContent`),/未发送的合成草稿/);

   const q={messageId:'synthetic-queued',requestId:'synthetic-queued',statusText:'待发送',state:'queued',revision:0,
     input:{requestId:'synthetic-queued',text:'已排队的合成消息'},user:{text:'已排队的合成消息'}};
   f.update({queue:[q],...pending([first])});
   await p.until(()=>!!document.querySelector('.homer-message-queue'));
   assert.equal(await p.evaluate(()=>document.querySelector('.composer-approval').nextElementSibling.classList.contains('homer-message-queue')),true);
   assert.deepEqual(await p.evaluate(()=>{
     const card=document.querySelector('#task-interaction-first'),queue=document.querySelector('.homer-message-queue'),composer=document.querySelector('.composer');
     return [queue.getBoundingClientRect().top-card.getBoundingClientRect().bottom,
       composer.getBoundingClientRect().top-queue.getBoundingClientRect().bottom,
       getComputedStyle(queue).borderBottomLeftRadius,getComputedStyle(composer).borderTopLeftRadius];
   }),[12,0,'0px','0px']);
   f.update(pending([first,second]));
   await p.until(()=>!!document.querySelector('.approval-switch'));
   await p.evaluate(()=>document.querySelector('#task-interaction-first summary').focus());
   await p.command('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});
   await p.command('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
   await p.until(()=>!!document.querySelector('#task-interaction-first details')?.open);
   f.update(pending([first,second]));
   await p.until(()=>!!document.querySelector('.approval-switch')?.textContent.includes('1/2'));
   assert.equal(await p.evaluate(()=>document.querySelector('#task-interaction-first details').open),true);
   earlyTarget=third;
   const requestCount=p.requests.filter(request=>request.path==='/api/history/interactions').length;
   await p.evaluate(`window.selectNotice({id:'third',kind:'interaction',threadId:${JSON.stringify(threadId)}})`);
   for(let n=0;n<100&&p.requests.filter(request=>request.path==='/api/history/interactions').length===requestCount;n++)await new Promise(resolve=>setTimeout(resolve,20));
   await p.evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));
   assert.equal(await p.evaluate(()=>!!document.querySelector('#task-interaction-third')),false);
   f.update(pending([first,second,third]));
   await p.until(()=>document.activeElement?.id==='task-interaction-third',5000);
   earlyTarget=undefined;
   await p.evaluate(`window.selectNotice({id:'first',kind:'interaction',threadId:${JSON.stringify(threadId)}})`);
   await p.until(()=>document.activeElement?.id==='task-interaction-first');
   await p.evaluate(()=>{const details=document.querySelector('#task-interaction-first details');details.open=true;});
   await p.until(()=>!!document.querySelector('.approval-switch')?.textContent.includes('1/3'));
   assert.equal(await p.evaluate(()=>document.querySelector('#task-interaction-first details').open),true);
   assert.equal(await p.evaluate(()=>document.querySelector('#task-interaction-first').scrollWidth>document.querySelector('#task-interaction-first').clientWidth),false);
   await p.screenshot('pending-expanded-'+width+'.png');

   await p.evaluate(()=>[...document.querySelectorAll('.approval-switch button')].find(button=>button.textContent==='下一张').click());
   await p.until(()=>document.activeElement?.id==='task-interaction-second');
   await p.evaluate(`window.selectNotice({id:'third',kind:'interaction',threadId:${JSON.stringify(threadId)}})`);
   await p.until(()=>document.activeElement?.id==='task-interaction-third');
   holdId='second';
   await p.evaluate(()=>[...document.querySelectorAll('.approval-switch button')].find(button=>button.textContent==='上一张').click());
   for(let n=0;n<100&&!releaseRead;n++)await new Promise(resolve=>setTimeout(resolve,20));
   assert.ok(releaseRead,'the older point read is in flight');
   await p.evaluate(`window.selectNotice({id:'first',kind:'interaction',threadId:${JSON.stringify(threadId)}})`);
   await p.until(()=>document.activeElement?.id==='task-interaction-first');
   holdId=undefined;
   releaseRead();
   await p.evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));
   assert.equal(await p.evaluate(()=>document.activeElement?.id),'task-interaction-first');
   await p.evaluate(`window.selectNotice({id:'third',kind:'interaction',threadId:${JSON.stringify(threadId)}})`);
   await p.until(()=>document.activeElement?.id==='task-interaction-third');
   // Hold the response across A → B → A, then hold fresh snapshots independently.
   holdRefusal=true;
   await p.evaluate(()=>document.querySelector('#task-interaction-third [data-slot=approval-card-deny]').click());
   for(let n=0;n<100&&!releaseRefusal;n++)await new Promise(resolve=>setTimeout(resolve,20));
   assert.ok(releaseRefusal);
   await p.evaluate(()=>[...document.querySelectorAll('.approval-switch button')].find(button=>button.textContent==='上一张').click());
   await p.until(()=>document.activeElement?.id==='task-interaction-second',5000);
   await p.evaluate(()=>[...document.querySelectorAll('.approval-switch button')].find(button=>button.textContent==='下一张').click());
   await p.until(()=>!!document.querySelector('.composer-approval .approval-receipt-check'),5000);
   f.configure({holdSnapshot:true});
   holdId='third';
   releaseRead=undefined;
   holdRefusal=false;
   releaseRefusal();
   const pendingKey='homer-interaction:'+threadId+':third:pending';
   await p.until(`sessionStorage.getItem(${JSON.stringify(pendingKey)})===null`,5000);
   for(let n=0;n<100&&!releaseRead;n++)await new Promise(resolve=>setTimeout(resolve,20));
   assert.ok(releaseRead,'rejection starts an exact point read');
   await p.evaluate(()=>new Promise(resolve=>setTimeout(resolve,100)));
   assert.equal(await p.evaluate(()=>document.querySelector('#task-interaction-third [data-slot=approval-card-deny]')?.disabled),true,
     'a remounted card must wait for a fresh host snapshot after explicit refusal');
   await p.evaluate(()=>document.querySelector('#task-interaction-third [data-slot=approval-card-deny]').click());
   assert.equal(sent.length,1);
   const switchedRefusalId=sent.pop().requestId;
   f.configure({holdSnapshot:false});
   f.update(pending([first,second,third]));
   assert.equal(await p.evaluate(()=>document.querySelector('#task-interaction-third [data-slot=approval-card-deny]')?.disabled),true);
   holdId=undefined;
   releaseRead();
   await p.until(()=>!!document.querySelector('#task-interaction-third [data-slot=approval-card-deny]:not(:disabled)'),5000);
   refuse=true;
   await p.evaluate(()=>document.querySelector('#task-interaction-third [data-slot=approval-card-deny]').click());
   await p.until(()=>document.querySelector('.error-banner')?.textContent.includes('未接收'),5000);
   await p.until(()=>!!document.querySelector('#task-interaction-third [data-slot=approval-card-deny]:not(:disabled)'),5000);
   assert.equal(sent.length,1);
   const refusedRequestId=sent.pop().requestId;
   assert.notEqual(refusedRequestId,switchedRefusalId);
   refuse=false;
   const deny=await p.evaluate(()=>{const b=document.querySelector('#task-interaction-third [data-slot=approval-card-deny]');b.scrollIntoView({block:'nearest'});const r=b.getBoundingClientRect();return {x:r.x+r.width/2,y:r.y+r.height/2};});
   await p.command('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:1});
   await p.command('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[deny]});
   await p.command('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await p.until(()=>!!document.querySelector('.approval-receipt-check'));
   assert.notEqual(sent[0].requestId,refusedRequestId);
   assert.deepEqual(sent.map(({id,text})=>({id,text})),[{id:'third',text:'拒绝本次操作'}]);
   assert.equal(await p.evaluate(()=>[...document.querySelectorAll('#task-interaction-third button[data-slot]')].every(b=>b.disabled)),true);
   await p.evaluate(()=>document.querySelector('.approval-receipt-check').click());
   await p.command('Page.reload');
   await p.until(()=>!!document.querySelector('#task-interaction-first'));
   await p.evaluate(`window.selectNotice({id:'third',kind:'interaction',threadId:${JSON.stringify(threadId)}})`);
   await p.until(()=>!!document.querySelector('#task-interaction-third [data-slot=approval-card-allow-once]')?.disabled);
   await p.evaluate(()=>document.querySelector('#task-interaction-third [data-slot=approval-card-allow-once]').click());
   assert.equal(sent.length,1);
   assert.ok(f.received.receipts.some(receipt=>receipt.interactionId==='third'&&receipt.threadId===threadId&&receipt.requestIds[0]===sent[0].requestId));

   const decided={id:'decided-third',threadId,requestId:sent[0].requestId,role:'user',status:'completed',createdAt:1700000100000,
     text:'拒绝本次操作',interaction:{id:'third',kind:'authorization',title:'合成审批 third',sourceMessageId:'synthetic-history-28',description:'原回调已确认收到决定。',answers:[{text:'你已拒绝本次操作'}]}};
   f.update({...pending([first,second]),acceptedRequestIds:[sent[0].requestId],messages:[...rows,decided]});
   await p.until(()=>!!document.querySelector('#task-interaction-first'));
   assert.equal(await p.evaluate(()=>!!document.querySelector('#task-interaction-third')),false);
   await p.evaluate(()=>document.querySelector('.scroll-latest')?.click());
   await p.until(()=>!!document.querySelector('#message-decided-third [data-slot="approval-card"]'));
   assert.equal(await p.evaluate(()=>document.querySelectorAll('#message-decided-third [data-slot="approval-card"] button').length),0);
   await p.evaluate(()=>document.querySelector('#message-decided-third a').click());
   await p.until(()=>document.activeElement?.id==='message-synthetic-history-28',5000);
   f.unavailable();
   await p.until(()=>!!document.querySelector('#task-interaction-first [data-slot=approval-card-deny]')?.disabled);
   f.update({});
   await p.until(()=>!!document.querySelector('#task-interaction-first button:not(:disabled)'));
   assert.deepEqual(p.errors,[]);
   assert.deepEqual(p.blocked,[]);
   await p.screenshot('pending-next-'+width+'.png');
   results.push({width,singleCard:true,queuePlacement:true,draftAndAnchor:true,focus:true,sourceLink:true,keyboard:true,touch:true,staleReadIgnored:true,noticeBeforeSnapshot:true,explicitRefusalUnlocked:true,refusalAcrossRemount:true,receiptLocked:true,oldestAfterSettlement:true,historyReadOnly:true,historySourceLink:true});
  }finally{try{await p?.close();}finally{await f.close();}}
 }
}finally{
 exit=await browser.close();
 writeFileSync(join(evidence,'pending-approvals.json'),JSON.stringify({results,exit},null,2)+'\n');
}
assert.deepEqual({code:exit.code,forced:exit.forced,watchdog:exit.watchdog},{code:0,forced:false,watchdog:false});
console.log(JSON.stringify({widths:results.map(item=>item.width),exit}));
