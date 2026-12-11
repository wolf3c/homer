// Actual product UI, synthetic HTTP/SSE and an isolated Chrome profile only.
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {buildApprovalUI} from './helpers/build-approval-ui.mjs';
import {composerFixture} from './fixtures/composer-browser-server.mjs';
import {isolatedChrome} from './web-history-browser-cdp.mjs';
const destination=resolve(process.env.HOMER_BROWSER_EVIDENCE??'.codex/scratch/question-flow-simplification-20261023');mkdirSync(destination,{recursive:true});
const webDir=process.env.HOMER_COMPONENT_BUILD??(process.argv.includes('--reuse-build')?join(destination,'web'):await buildApprovalUI(join(destination,'web')));
const browser=await isolatedChrome(destination),results=[];
const make=(id,questions)=>({id,runId:'main-native:'+id,kind:'question',workTitle:'主对话',question:'请补充本轮信息。',reason:'答复交给荷马继续处理，不授予操作权限。',questions});
const closed=make('closed',[{id:'format',question:'使用什么格式？',options:[{label:'Markdown'},{label:'表格'}],allowOther:false},{id:'audience',question:'面向谁？',options:[{label:'团队'},{label:'所有人'}],allowOther:false}]);
const mixed=make('mixed',[{id:'format',question:'使用什么格式？',options:[{label:'Markdown',description:'保留原有说明'}],allowOther:false},{id:'notes',question:'补充说明',options:[],allowOther:true}]);
const free={id:'worker-question',runId:'original-worker',kind:'question',question:'这项工作还需要哪些说明？',reason:'缺少实际用户信息。'};
try{for(const width of [1440,390,320]){
 let mode='success',held=[],f;const submissions=[];
 f=await composerFixture({webDir,branding:resolve('assets/branding/odysseus-20261030/homer-odysseus-64.png'),interaction({url,body,json}){
  submissions.push({...body,interactionId:url.pathname.split("/").at(-1)});if(mode==='hold'){held.push(()=>{f.accept(body);json({fresh:true,replyId:'synthetic-reply'});});return;}
  if(mode==='unknown')return json({error:'synthetic_unknown'},503);
  if(mode==='service_upgrading')return json({error:mode},503);
  if(mode==='hold-refusal'){held.push(()=>json({error:'service_upgrading'},503));return;}
  f.accept(body);json({fresh:true,replyId:'synthetic-reply'});
 }});
 const p=await browser.page(f.url,width),checks=[];
 const wait=async fn=>{try{await p.until('Boolean(('+String(fn)+')())',15000);}catch(error){throw Error('width='+width+' checks='+JSON.stringify(checks)+' submissions='+JSON.stringify(submissions)+' body='+await p.evaluate(()=>document.body.innerText.slice(-2200)),{cause:error});}};
 const loaded=()=>wait(()=>document.querySelector('[contenteditable=true]')&&document.querySelector('.interaction-question')&&!document.body.textContent.includes('正在恢复主对话'));
 const click=async label=>{await p.evaluate(`(()=>{const b=[...document.querySelectorAll('button')].find(b=>b.textContent.trim()===${JSON.stringify(label)});if(!b)throw Error('Missing button: '+JSON.stringify([...document.querySelectorAll('button')].map(b=>b.textContent.trim()))+' BODY '+document.body.innerText.slice(-1600));b.click();})()`);};
 const fill=async text=>{await p.evaluate(()=>{const e=document.querySelector('[contenteditable=true]');e.focus();const r=document.createRange();r.selectNodeContents(e);const s=getSelection();s.removeAllRanges();s.addRange(r);});await p.command('Input.insertText',{text});};
 const value=()=>p.evaluate(()=>document.querySelector('[contenteditable=true]').innerText.replace(/^\n$/,''));
 const fillAnswer=text=>p.evaluate(`(()=>{
  const field=document.querySelector('.interaction-answer-field textarea');
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(field,${JSON.stringify(text)});
  field.dispatchEvent(new Event('input',{bubbles:true}));
 })()`);
 let visited=false;
 const scene=async item=>{mode='success';submissions.length=0;f.reset({threadId:'questions-'+width,features:{nativeQuestionAnswers:1,draftUpload:true},messages:[],interactions:[item]});if(visited)await p.command('Page.reload');else{await p.command('Page.navigate',{url:f.url});visited=true;}await loaded();};
 const geometry=async()=>{assert.equal(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true);const sizes=await p.evaluate(()=>[...document.querySelectorAll('.interaction-question button,.composer-answer-target button')].map(b=>({width:b.getBoundingClientRect().width,height:b.getBoundingClientRect().height})));assert.ok(sizes.every(r=>r.width>0&&r.height>0));};
 try{
  await scene(closed);await p.evaluate(()=>[...document.querySelectorAll('[data-slot=question-flow] button')].find(b=>b.textContent.trim()==='Markdown').focus());await p.command('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',text:'\r',windowsVirtualKeyCode:13});await p.command('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});assert.equal(submissions.length,0);await wait(()=>document.querySelector('[data-slot=question-flow]')?.textContent.includes('面向谁'));
  await click('上一题');await click('Markdown');mode='unknown';await click('团队');await wait(()=>document.body.textContent.includes('暂时无法确认这次答复是否送达。'));
  assert.equal(submissions.length,1);assert.deepEqual(submissions[0].questionAnswers,{format:['Markdown'],audience:['团队']});assert.doesNotMatch(submissions[0].text,/^\{/);
  const original=submissions[0];await p.command('Page.reload');await loaded();
  assert.equal(await p.evaluate(()=>document.querySelector('.interaction-controls fieldset, .interaction-controls')?.disabled),true);
  assert.equal(await p.evaluate(()=>document.body.textContent.includes('核对并重试原答复')),false);
  f.accept(original);await wait(()=>document.querySelector('[data-slot=question-flow]')?.dataset.state==='receipt');
  assert.equal(submissions.length,1);checks.push('closed choices, Back, immediate last submission, unknown receipt and delayed acceptance without replay');
  await geometry();await p.screenshot('closed-'+width+'.png');

  await p.evaluate(()=>{sessionStorage.clear();localStorage.clear();});await scene(closed);
  mode='service_upgrading';await click('Markdown');await click('团队');
  await wait(()=>document.body.textContent.includes('原问题未接收这次答复，选择已保留。')&&!document.querySelector('.interaction-controls')?.disabled);
  const rejected=submissions[0];assert.equal(submissions.length,1);
  assert.equal(await p.evaluate(()=>Object.keys(sessionStorage).some(key=>key.endsWith(':closed:pending'))),false);
  assert.deepEqual(await p.evaluate(()=>JSON.parse(Object.entries(sessionStorage).find(([key])=>key.endsWith(':closed:draft'))?.[1]??'{}').answers),
    {format:'Markdown',audience:'团队'});
  await p.command('Page.reload');await loaded();await click('Markdown');
  mode='hold';await click('所有人');
  for(let n=0;submissions.length<2&&n<150;n++)await new Promise(done=>setTimeout(done,20));
  assert.equal(submissions.length,2);
  const next=submissions[1];assert.notEqual(next.requestId,rejected.requestId);
  assert.deepEqual(next.questionAnswers,{format:['Markdown'],audience:['所有人']});
  f.accept(rejected);await wait(()=>document.querySelector('.interaction-controls')?.disabled);
  assert.equal(await p.evaluate(()=>JSON.parse(Object.entries(sessionStorage).find(([key])=>key.endsWith(':closed:pending'))?.[1]??'{}').requestId),next.requestId);
  for(const release of held.splice(0))release();
  await wait(()=>document.querySelector('[data-slot=question-flow]')?.dataset.state==='receipt');
  assert.equal(submissions.length,2);checks.push('proven pre-dispatch refusal unlocks choices and late earlier receipt leaves newer response intact');

  await p.evaluate(()=>{sessionStorage.clear();localStorage.clear();});await scene(closed);
  mode='hold-refusal';await click('Markdown');await click('团队');
  for(let n=0;submissions.length===0&&n<150;n++)await new Promise(done=>setTimeout(done,20));
  assert.equal(submissions.length,1);
  f.update({history:{readEpoch:'composer-next-epoch'}});
  const readNewEpoch=()=>f.received.receipts.some(read=>read.readEpoch==='composer-next-epoch'&&read.requestIds.includes(submissions[0].requestId));
  for(let n=0;!readNewEpoch()&&n<150;n++)await new Promise(done=>setTimeout(done,20));
  assert.equal(readNewEpoch(),true);
  for(const release of held.splice(0))release();
  await wait(()=>document.querySelector('.interaction-controls')?.disabled===false&&document.querySelector('.interaction-question')?.getAttribute('aria-busy')==='false');
  assert.equal(await p.evaluate(()=>Object.keys(sessionStorage).some(key=>key.endsWith(':closed:pending'))),false);
  assert.equal(submissions.length,1);checks.push('late proven refusal across read epoch clears the original card busy state');

  await p.evaluate(()=>{sessionStorage.clear();localStorage.clear();});await scene(mixed);
  await click('Markdown');await p.evaluate(()=>{const t=document.querySelector('[data-slot=elicitation-form] textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'第一行\n第二行');t.dispatchEvent(new Event('input',{bubbles:true}));});
  await p.command('Page.reload');await loaded();await wait(()=>document.querySelector('textarea')?.value==='第一行\n第二行');
  assert.equal(await p.evaluate(()=>[...document.querySelectorAll('[data-slot=elicitation-form] button')].some(b=>b.textContent.includes('拒绝'))),false);
  await geometry();await p.screenshot('mixed-'+width+'.png');await click('提交答复');await wait(()=>document.querySelector('[data-slot=elicitation-form]')?.textContent.includes('已接收本轮输入'));
  assert.deepEqual(submissions[0].questionAnswers,{format:['Markdown'],notes:['第一行\n第二行']});checks.push('mixed fields, multiline draft refresh, no false decline and structured receipt');

  await p.evaluate(()=>{sessionStorage.clear();localStorage.clear();});await scene(free);
  await fill('原普通草稿');await p.evaluate(()=>{const e=document.querySelector('[contenteditable=true]'),d=new DataTransfer();d.items.add(new File(['synthetic'],'合成附件.txt',{type:'text/plain'}));e.dispatchEvent(new DragEvent('drop',{dataTransfer:d,bubbles:true,cancelable:true}));});
  await wait(()=>document.querySelector('.aui-attachment-root'));
  await fillAnswer('用户补充的事实');
  await p.evaluate(()=>{
    const editor=document.querySelector('.interaction-answer-field textarea');
    editor.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',isComposing:true,bubbles:true}));
  });
  assert.equal(submissions.length,0);
  await p.command('Page.reload');await loaded();
  await wait(()=>document.querySelector('.interaction-answer-field textarea')?.value==='用户补充的事实');
  await geometry();await p.screenshot('free-'+width+'.png');
  await p.evaluate(()=>document.querySelector('.interaction-answer-field textarea').focus());
  await p.command('Input.dispatchKeyEvent',{type:'keyDown',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await p.command('Input.dispatchKeyEvent',{type:'keyUp',key:'Enter',code:'Enter',windowsVirtualKeyCode:13});
  await wait(()=>document.querySelector('.interaction-question')?.textContent.includes('答复已接收'));
  assert.equal(await value(),'原普通草稿');assert.equal(submissions.length,1);
  assert.equal(submissions[0].interactionId,free.id);assert.equal(submissions[0].questionAnswers,undefined);
  assert.equal(submissions[0].attachments,undefined);
  assert.ok(await p.evaluate(()=>!!document.querySelector('.aui-attachment-root')));
  assert.equal(f.received.discards.length,0);
  checks.push('inline reply, ordinary draft and attachment preservation, composition guard and refresh');

  f.update({interactions:[{...free,id:'expired'}]});
  await wait(()=>document.querySelector('#task-interaction-expired textarea'));
  await fillAnswer('失效前写下的文字');
  f.update({interactions:[],inactiveInteractions:[{id:'expired',kind:'question',state:'expired',sourceRequestId:'synthetic'}]});
  await wait(()=>document.body.textContent.includes('已保留的答复内容'));
  assert.ok(await p.evaluate(()=>document.body.textContent.includes('失效前写下的文字')));
  assert.equal(await value(),'原普通草稿');
  checks.push('expired target retains reachable text and never retargets');

  await p.evaluate(()=>{sessionStorage.clear();localStorage.clear();});
  await scene(make('late',[{id:'notes',question:'补充说明',options:[{label:'默认',description:'也可以填写其他内容'}],allowOther:true}]));
  assert.ok(await p.evaluate(()=>document.body.textContent.includes('也可以填写其他内容')));
  assert.equal(await p.evaluate(()=>getComputedStyle(document.querySelector('.interaction-single [role=progressbar]')).display),'none');
  await fillAnswer('{"literal":true}\n第二行');
  mode='unknown';await click('完成');
  await wait(()=>document.body.textContent.includes('上次答复尚未确认'));
  assert.equal(submissions.length,1);
  await p.command('Page.reload');await loaded();
  assert.ok(await p.evaluate(()=>document.querySelector('.interaction-answer-field textarea').disabled));
  await fill('之后写的新普通草稿');
  f.accept(submissions[0]);
  await wait(()=>document.querySelector('.interaction-question')?.textContent.includes('答复已接收'));
  assert.equal(await value(),'之后写的新普通草稿');
  assert.equal(submissions.length,1);
  assert.deepEqual(submissions[0].questionAnswers,{notes:['{"literal":true}\n第二行']});
  checks.push('literal JSON text, native free answer, unknown receipt blocks replay and preserves newer ordinary draft');
  await p.evaluate(()=>{sessionStorage.clear();localStorage.clear();});
  await scene({...free,id:'orphan'});
  await fillAnswer('已提交但回执丢失');
  mode='unknown';await click('完成');
  await wait(()=>document.body.textContent.includes('上次答复尚未确认'));
  f.update({interactions:[]});
  await wait(()=>!document.querySelector('.interaction-question'));
  await p.command('Page.reload');
  await wait(()=>document.querySelector('[contenteditable=true]'));
  f.accept(submissions[0]);
  await wait(()=>!Object.keys(sessionStorage).some(key=>key.endsWith(':orphan:draft')));
  assert.equal(submissions.length,1);
  assert.ok(f.received.receipts.some(read=>read.requestIds.includes(submissions[0].requestId)));
  checks.push('accepted receipt reconciles after the original card disappears and reload never submits again');

  await p.evaluate(()=>{sessionStorage.clear();localStorage.clear();});await scene(closed);f.update({features:{draftUpload:true}});await new Promise(done=>setTimeout(done,80));await click('Markdown');await click('团队');await wait(()=>document.querySelector('.interaction-question')?.textContent.includes('本轮输入已接收'));
  assert.equal(submissions[0].questionAnswers,undefined);assert.deepEqual(JSON.parse(submissions[0].text),{format:['Markdown'],audience:['团队']});checks.push('older service uses exact legacy JSON wire without dropping answers');
  await p.evaluate(()=>{sessionStorage.clear();localStorage.clear();});
  await p.evaluate(`localStorage.clear();localStorage.setItem('homer-interaction:questions-${width}:closed:questions',JSON.stringify({format:'表格',audience:'所有人',unknown:'保留旧文字'}));`);
  await scene(closed);assert.equal(submissions.length,0);assert.ok(await p.evaluate(()=>document.body.textContent.includes('保留旧文字')));await click('表格');await click('所有人');await wait(()=>document.querySelector('[data-slot=question-flow]')?.dataset.state==='receipt');
  assert.deepEqual(submissions[0].questionAnswers,{format:['表格'],audience:['所有人']});f.update({interactions:[]});await wait(()=>document.body.textContent.includes('已保留的答复内容'));assert.ok(await p.evaluate(()=>document.body.textContent.includes('保留旧文字')));checks.push('legacy choice draft imports without submission and unmapped old text stays reachable');
  assert.deepEqual(p.errors,[]);assert.deepEqual(p.blocked,[]);results.push({width,checks});
 }finally{for(const release of held.splice(0))release();await p.close();await f.close();}
}
}finally{await browser.close();}
writeFileSync(join(destination,'browser-results.json'),JSON.stringify({source:'synthetic',results},null,2));console.log(JSON.stringify(results,null,2));
