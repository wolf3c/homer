// Migrated from retired UI merge/projection exports to their current owners.
import {test}from'node:test';import assert from'node:assert/strict';import React from'react';import {renderToStaticMarkup}from'react-dom/server';
import {ProcessNodeView,ProcessMessageContent,ProcessDetailHarness}from'./helpers/process-ui-loader.mjs';import {withDom}from'./helpers/process-dom.mjs';import {projectConversation}from'../src/conversation-projection.ts';import {HistoryWindow}from'../ui/history-window.ts';import {ActiveReadPage}from'../ui/active-read-page.ts';import {historyFixture}from'./web-history-loading-fixture.ts';
import {createRequire} from 'node:module';

// Use the same CJS runtime context as the existing bundled production loader.
const {AssistantRuntimeProvider,ThreadPrimitive,useExternalStoreRuntime,useAuiState}=createRequire(import.meta.url)('@assistant-ui/react');
const node={id:'node',threadId:'t',seq:1,revision:2,sourceKind:'user',sourceMessageIds:['source'],messageId:'reply',state:'working',status:'running',turnIds:['turn'],items:[{id:'commentary',seq:1,revision:1,kind:'commentary',text:'progress'}]},message={id:'reply',threadId:'t',requestId:'source',role:'assistant',text:'OLD CONCATENATED PROGRESS AND FINAL',status:'completed',createdAt:1},h=React.createElement;
const projected=(history,nodes,inbox=[])=>projectConversation(history,nodes,inbox);
const page=(messages,revision=1,units=messages.map(m=>m.id),artifacts=[])=>({protocol:3,threadId:'t',revision,messages,units,queue:[],before:null,after:null,artifacts});
const snapshot=(p)=>({threadId:'t',messages:p.messages,artifacts:p.artifacts,history:{protocol:3,readEpoch:'epoch',page:p}});
test('Worker delivery tools stay hidden in live and summary views without filtering reply text',()=>{
 const states=[
  ['正在发送协作消息','running'],['已补充到 Worker 当前轮','completed'],
  ['已排入 Worker 下一轮','completed'],['已送达 Worker 续办轮','completed'],
  ['协作消息未发送，当前受阻','blocked'],['协作消息发送失败','failed'],
  ['协作消息未发送','failed'],['协作消息送达待核实','blocked'],
 ];
 const items=states.map(([label,status],i)=>({id:'delivery-'+i,seq:i+1,revision:1,kind:'tool',label,status}));
 const live=items.map(item=>({...item,category:'host',toolName:'worker_message'}));
 const summary={...node,state:'worked',status:'completed',details:'unloaded',items:items.slice(1)};
 const body=h('p',null,'已补充到 Worker 当前轮');
 for(const process of [{...node,items:live},summary])
  assert.equal(renderToStaticMarkup(h(ProcessMessageContent,{node:process},body)),renderToStaticMarkup(body));
});

test('production React SSR and real projection retain one final, silent/no-final fallback and exact public action identity',()=>{
 const worked={...node,revision:3,state:'worked',status:'completed',items:[{id:'final',kind:'commentary',seq:1,revision:1,phase:'final_answer',turnId:'turn',itemId:'final',text:'ONLY FINAL',completed:true}],final:{id:'final',text:'ONLY FINAL'}},messages=projected([message],[worked]).messages;assert.equal(messages.length,1);assert.equal(messages[0].text,'');assert.deepEqual(messages[0].finalAnswers.map(({id,text})=>[id,text]),[['final','ONLY FINAL']]);const html=renderToStaticMarkup(h(ProcessMessageContent,{node:messages[0].process,renderText:text=>h('p',null,text)},h('div',null,messages[0].finalAnswers.map(({id,text})=>h('p',{key:id},text)))));assert.doesNotMatch(html,/data-slot="run-activity"|<button|<dialog|已结束/);assert.equal(html.match(/ONLY FINAL/g).length,1);
 assert.equal(projected([{...message,text:''}],[{...worked,items:[],final:undefined}]).messages[0].text,'');assert.equal(projected([message],[{...worked,items:[],final:{id:'reply',text:message.text}}]).messages[0].text,message.text);assert.equal(projected([message],[]).messages[0].text,message.text);
 const delivery={...message,id:'delivery-message',text:'FORMAL'},formal={...worked,items:[],deliveryMessageId:delivery.id,final:{id:delivery.id,text:delivery.text}},formalMessages=projected([message,delivery],[formal]).messages;assert.deepEqual(formalMessages.map(m=>[m.id,m.text]),[['reply',''],['delivery-message','FORMAL']]);
 assert.equal(messages[0].id,worked.messageId);assert.notEqual(messages[0].id,worked.final.id);
});
test('A/B/C pending order and resumed processing preserve one original user through the real projection and finite cache',()=>{
 const user=id=>({...message,id:'user-'+id,requestId:id,role:'user',text:id,status:'completed'}),[a,b,c]=['A','B','C'].map(user),inbox=['A','B','C'].map((id,n)=>({messageId:'inbox-'+id,replyId:'placeholder-'+id,seq:n+1,state:id==='C'?'queued':'completed',input:{requestId:id}}));
 const first={...node,id:'A1',messageId:'A1',sourceMessageIds:['inbox-A'],replyMessageId:'placeholder-A',seq:1,state:'worked',status:'completed',final:{id:'fA',text:'A1 final'}},second={...first,id:'B1',messageId:'B1',sourceMessageIds:['inbox-B'],replyMessageId:'placeholder-B',seq:2,final:{id:'fB',text:'B final'}},resume={...node,id:'A2',messageId:'A2',sourceMessageIds:['inbox-A'],replyMessageId:'placeholder-A',seq:3,items:[]},history=[a,b,c,{...message,id:'A1'},{...message,id:'B1'},{...message,id:'A2'}],view=projected(history,[resume,first,second],inbox);
 assert.deepEqual(view.messages.map(m=>m.id),['user-A','A1','user-B','B1','A2']);assert.deepEqual(view.queue.map(q=>q.user.id),['user-C']);assert.match(view.messages.find(m=>m.id==='A2').sourceLabel,/继续处理.*A/);const cache=new HistoryWindow();cache.snapshot(snapshot(page(view.messages,2)));assert.equal(cache.snapshot(snapshot(page([c],1))),false);assert.deepEqual(cache.messages.map(m=>m.id),view.messages.map(m=>m.id));assert.doesNotMatch(renderToStaticMarkup(h(ProcessNodeView,{node:resume,renderText:text=>text})),/data-slot="run-activity"/);assert.deepEqual(projected([c,b],[],[inbox[1],inbox[2]].map(i=>({...i,state:'queued'}))).queue.map(q=>q.user.id),['user-B','user-C']);
});
test('authoritative owner refuses reopening a worked node and finite cache rejects older duplicate process identities',()=>{
 const f=historyFixture(1);try{const worked=f.processes.exact('node-0');assert.equal(f.processes.start({id:worked.id,threadId:worked.threadId,sourceKind:worked.sourceKind,sourceMessageIds:[],messageId:worked.messageId},'new-turn'),false);assert.deepEqual(f.processes.exact(worked.id),worked);}finally{f.close();}
 const worked={...node,revision:4,state:'worked'},current={...message,process:worked},cache=new HistoryWindow();cache.snapshot(snapshot(page([current],4)));cache.snapshot(snapshot(page([{...message,process:node},{...message,process:node}],4)));assert.equal(cache.messages.length,1);assert.equal(cache.messages[0],current);assert.equal(cache.snapshot(snapshot(page([],3))),false);assert.equal(cache.messages[0].process,worked);cache.add(page([{...message,id:'worker-message',process:{...worked,id:'worker-node'}}],4),'epoch','before');assert.deepEqual(cache.messages.map(m=>m.id),['worker-message','reply']);
});
test('current active page and history owners reject stale edits and cancellation rollback',()=>{
 const latest={messageId:'inbox-A',seq:1,revision:5,inputRevision:2,input:{requestId:'A',text:'edited accepted text'},state:'cancelled'},version={threadId:'t',readEpoch:'epoch',revision:5},owner=new ActiveReadPage();owner.snapshot(version,[latest],null);owner.snapshot({...version,revision:1},[{...latest,revision:1,state:'queued'}],null);assert.equal(owner.items[0],latest);assert.equal(owner.items[0].state,'cancelled');assert.equal(owner.items[0].revision,5);const user={...message,id:'user',role:'user',requestId:'A',text:latest.input.text},cache=new HistoryWindow();cache.snapshot(snapshot(page([user],5)));cache.snapshot(snapshot(page([{...user,text:'old text'}],1)));assert.equal(cache.messages[0].text,user.text);
});

test('multiple publications and files keep exact IDs once; unrelated legacy file stays independent and legacy Worker labels are hidden',()=>{
 const n={...node,state:'worked',status:'completed',items:[],sourceKind:'worker',final:{id:'d1',text:'FIRST\n\nSECOND'},deliveryMessageIds:['d1','d2'],deliveryMessageId:'d1'},history=[message,{...message,id:'d1',text:'FIRST'},{...message,id:'d2',text:'SECOND'}],view=projected(history,[n]).messages;assert.deepEqual(view.map(m=>[m.id,m.text]),[['reply',''],['d1','FIRST'],['d2','SECOND']]);const cache=new HistoryWindow(),files=[{id:'f1',messageId:'d1'},{id:'f2',messageId:'d2'},{id:'old',messageId:'other-message'}];cache.snapshot(snapshot(page(view,1,view.map(m=>m.id),files)));cache.add(page(view,1,view.map(m=>m.id),files),'epoch','before');assert.deepEqual(cache.artifacts.map(f=>[f.id,f.messageId]),[['f1','d1'],['f2','d2'],['old','other-message']]);
 const item={id:'w',seq:1,revision:1,kind:'worker',label:'准确工作',taskId:'INTERNAL_TASK_ID',runId:'run',version:777,epoch:888,state:'working',controlState:'normal'},html=renderToStaticMarkup(h(ProcessMessageContent,{node:{...n,items:[item]},renderText:text=>text},'PUBLIC'));assert.doesNotMatch(html,/<button/);assert.doesNotMatch(html,/旧后台工作记录|准确工作|INTERNAL_TASK_ID|777|888|执行代次/);assert.match(html,/PUBLIC/);
});
