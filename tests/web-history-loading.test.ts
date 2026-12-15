import {createWebChat} from '../src/web-chat.js';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {historyFixture,updateSyntheticPublicText} from './web-history-loading-fixture.js';
import {sourceMessageText} from '../src/message-quote.js';
import {replaceConversationReferences} from '../src/conversation-message-tasks.js';
import {projectConversation} from '../src/conversation-projection.js';
import {WebHistoryPages} from '../src/web-history-pages.js';
import {searchHistory,inspectHistoryBody} from '../src/history-search.js';
import {externalFileMessage,stripHomerMessageLinks} from '../src/message-links.js';
import {telegramMarkdown} from '../src/telegram-markdown.js';
import {historyMessageLinkId} from '../src/internal-link.js';

test('history search returns visible original identities, literal matches and stable continuation',async()=>{
 const f=historyFixture(1);try{
  const thread='synthetic-history',reader=new WebHistoryPages(f.history,f.processes,f.inputs);
  f.history.record('visible','synthetic-history','问题 A%_! <!-- secret -->');
  f.history.record('older','synthetic-history','另一个 a%_!');
  f.history.record('hidden','synthetic-history','a%_!', 'completed',null,'internal');
  const scope={thread,epoch:'fixture'}, query={query:'a%_!',limit:1};
  const first=await searchHistory(reader,scope,query);
  assert.equal(first.items[0]?.href,'#homer/v1/message/older');assert.ok(first.nextCursor);
  const second=await searchHistory(reader,scope,{...query,cursor:first.nextCursor!});
  assert.deepEqual(second.items.map(item=>item.messageId),['visible']);
  await assert.rejects(searchHistory(reader,scope,{query:'secret',cursor:first.nextCursor!}),/history_cursor_invalid/);
  assert.deepEqual((await searchHistory(reader,scope,{query:'secret'})).items.map(item=>item.messageId),['visible']);
  f.history.record('styled',thread,'知**识**编&#35793;');
  assert.deepEqual((await searchHistory(reader,scope,{query:'知识编译'})).items.map(item=>item.messageId),['styled']);
  assert.equal(historyMessageLinkId('#homer/v1/message/node%3A0'),'node:0');
  for(const href of ['#homer/v1/message/node%25','#homer/v1/message/node%2F0','#homer/v1/task/node-0','#homer/v2/message/node-0'])
    assert.equal(historyMessageLinkId(href),undefined);
  assert.equal(inspectHistoryBody(reader,scope,'visible',0).text.trim(),'问题 A%_! <!-- secret -->');
  f.history.revokeMessage(thread,'visible');
  assert.throws(()=>inspectHistoryBody(reader,scope,'visible',0),/history_message_not_found/);
  assert.equal(stripHomerMessageLinks('见[原文](#homer/v1/message/older)。'),'见原文。');
 }finally{f.close();}
});

test('history searches the same literal HTML that the chat renders',async()=>{
 const f=historyFixture(0);try{
  const thread='synthetic-history',scope={thread,epoch:'fixture'},reader=new WebHistoryPages(f.history,f.processes,f.inputs);
  const text='<!--合成注释标记-->正文';
  f.history.record('html-block',thread,text);
  f.history.record('html-inline',thread,'前<span title="合成属性">正文</span>');
  assert.deepEqual((await searchHistory(reader,scope,{query:'正文'})).items.map(item=>item.messageId),['html-inline','html-block']);
  assert.equal(inspectHistoryBody(reader,scope,'html-block',0).text,text);
  assert.deepEqual((await searchHistory(reader,scope,{query:'合成属性'})).items.map(item=>item.messageId),['html-inline']);
 }finally{f.close();}
});

test('channel delivery degrades equivalent internal addresses and keeps Markdown labels literal',()=>{
 for(const destination of ['#homer/v1/message/older','&#35;homer&#47;v1/message/older','#homer\\/v1/message/older']){
  const direct='见[原文]('+destination+')。',reference='见[原文][ref]。\n\n[ref]: '+destination;
  assert.equal(externalFileMessage(direct,false),direct);
  assert.equal(externalFileMessage(reference,true),reference);
  assert.equal(stripHomerMessageLinks(direct),'见原文。');
  assert.equal(stripHomerMessageLinks(reference),'见原文。');
 }
 const label='[文本](https://example.test)', escaped=label.replace(/[\[\]]/g,'\\$&');
 const out=externalFileMessage('见['+escaped+'](#homer/v1/message/older)。',false);
 assert.ok(out);
 assert.equal(stripHomerMessageLinks(out),'见'+label+'。');
 assert.deepEqual(telegramMarkdown(out),{text:'见'+label+'。',entities:[{type:'code',offset:1,length:label.length}]});
});

test('budgeted history search returns an empty page with a usable cursor',async t=>{
 const f=historyFixture(1100);try{
  const reader=new WebHistoryPages(f.history,f.processes,f.inputs);
  const scope={thread:'synthetic-history',epoch:'fixture'},input={query:'只有最早一条命中'};
  f.store.db.prepare('UPDATE conversation_messages SET text=? WHERE id=?').run(input.query,'user-0');
  let time=0;
  t.mock.method(performance,'now',()=>time);
  const read=reader.read.bind(reader);
  t.mock.method(reader,'read',(...args:Parameters<typeof read>)=>{const page=read(...args);time+=250;return page;});
  const first=await searchHistory(reader,scope,input);
  assert.deepEqual(first.items,[]);assert.ok(first.nextCursor);
  const next=await searchHistory(reader,scope,{...input,cursor:first.nextCursor!});
  assert.deepEqual(next.items.map(item=>item.messageId),['user-0']);assert.equal(next.nextCursor,null);
 }finally{f.close();}
});

test('rich history candidates agree with projected text across pages and replacement',async()=>{
 const f=historyFixture(0);try{
  const thread='synthetic-history',scope={thread,epoch:'rich'},reader=new WebHistoryPages(f.history,f.processes,f.inputs);
  const write=f.store.db.prepare('UPDATE conversation_messages SET text=? WHERE id=?');
  const messages=Array.from({length:90},(_,i)=>({id:'rich-'+i,text:(i%3?'参见 [知识](https://example.test) 整理和 `编译`':'[知识](https://example.test)`编译`')+' 材料。'+i}));
  for(const {id,text} of messages)f.history.record(id,thread,text);
  const check=async(query:string)=>{
   const expected=messages.slice().reverse().filter(({id})=>inspectHistoryBody(reader,scope,id,0).text.includes(query)).map(({id})=>id);
   const found:string[]=[];let cursor:string|undefined;
   do{
    const page=await searchHistory(reader,scope,{query,cursor,limit:5});
    found.push(...page.items.map(({messageId})=>messageId));cursor=page.nextCursor??undefined;
   }while(cursor);
   assert.deepEqual(found,expected);
  };
  await check('知识编译');
  await check('整理和 编译');
  write.run('[知识](https://example.test)`编译` 材料','rich-1');
  write.run('已改为独立正文','rich-0');
  await check('知识编译');
 }finally{f.close();}
});

test('bounded pages flatten to the full projection, retain insert order despite reversed clocks',()=>{
 const f=historyFixture(125);try{
  const oracle=projectConversation(f.history.list('synthetic-history'),f.processes.list('synthetic-history'),[]).messages;
  const reader=new WebHistoryPages(f.history,f.processes,f.inputs);const pages=[];let before:string|undefined;
  do{const p=reader.read('synthetic-history',{limit:20,before},true);pages.unshift(p.messages);before=p.before??undefined;}while(before);
  assert.deepEqual(pages.flat(),oracle);
 }finally{f.close();}
});
test('new page path forbids full owners; fixed recent page remains bounded at 10000',()=>{
 for(const n of [20,1000,10000]){const f=historyFixture(n);try{
  const oracle=projectConversation(f.history.list('synthetic-history'),f.processes.list('synthetic-history'),f.inputs.list()).messages;
  const reader=new WebHistoryPages(f.history,f.processes,f.inputs);
  f.history.list=()=>{throw Error('full_history_forbidden');};f.processes.list=()=>{throw Error('full_process_forbidden');};f.inputs.list=()=>{throw Error('full_inbox_forbidden');};
  let rows=0;const prepare=f.store.db.prepare.bind(f.store.db);f.store.db.prepare=sql=>{const s=prepare(sql),all=s.all.bind(s);s.all=((...args:Parameters<typeof all>)=>{const r=all(...args);rows+=r.length;return r;}) as typeof s.all;return s;};
  const p=reader.read('synthetic-history',{limit:40});assert.equal(p.units.length,Math.min(40,n));assert.equal(p.messages.length,Math.min(40,n)*2);assert.ok(rows<1000,`returned rows=${rows}`);
  assert.equal(p.messages[0]!.id,'user-'+Math.max(0,n-40));assert.equal(p.messages.at(-1)!.id,'node-'+(n-1));
  const pages=[];let before:string|undefined;do{const previous=rows,page=reader.read('synthetic-history',{limit:40,before},true);assert.ok(rows-previous<1000);pages.unshift(page.messages);before=page.before??undefined;}while(before);assert.deepEqual(pages.flat(),oracle);
  assert.throws(()=>reader.read('synthetic-history',{limit:81}),/history_limit_invalid/);
 }finally{f.close();}}
});
test('A1-B-A2 crosses pages: user once, continuation and exact public finals stay at original owners',()=>{
 const f=historyFixture(2);try{
  f.processes.start({id:'A2',threadId:'synthetic-history',sourceKind:'user',sourceMessageIds:[],messageId:'A2',replyMessageId:'reply-0'},'A2-turn');f.history.record('A2','synthetic-history','','running');
  f.processes.agent('A2',{turnId:'A2-turn',itemId:'final',phase:'final_answer',text:'同文',completed:true});f.processes.finish('A2','completed','A2-ended');
  f.history.record('publication-one','synthetic-history','同文');f.history.record('publication-two','synthetic-history','同文');
  const oracle=projectConversation(f.history.list('synthetic-history'),f.processes.list('synthetic-history'),[]).messages;
  const reader=new WebHistoryPages(f.history,f.processes,f.inputs);let before:string|undefined;const pages=[];
  do{const p=reader.read('synthetic-history',{limit:1,before},true);pages.unshift(p.messages);before=p.before??undefined;}while(before);
  assert.deepEqual(pages.flat(),oracle);assert.equal(pages.flat().filter(m=>m.id==='user-0').length,1);
  assert.ok(pages.flat().every(m=>!('receipt' in m)));assert.equal(sourceMessageText(pages.flat().find(m=>m.id==='A2')!),'同文');assert.equal(pages.flat().find(m=>m.id==='A2')!.process!.final!.id,'A2-turn:final');assert.ok(!pages.flat().some(m=>m.id==='reply-0'));
  const around=reader.read('synthetic-history',{around:'A2',limit:1});assert.equal(around.messages[0]!.id,'A2');
  assert.throws(()=>reader.read('other-thread',{around:'A2'}),/history_message_not_found/);
 }finally{f.close();}
});

test('TEMP identity updates roll back atomically and rebuild after connection loss; headers defer huge details',()=>{
 const f=historyFixture(20);try{
  const reader=new WebHistoryPages(f.history,f.processes,f.inputs);
  f.store.db.exec('BEGIN');f.processes.start({id:'rollback',threadId:'synthetic-history',sourceKind:'worker',sourceMessageIds:[],messageId:'rollback'},'r');f.history.record('rollback','synthetic-history','rollback');f.store.db.exec('ROLLBACK');
  assert.ok(!reader.read('synthetic-history').units.includes('rollback'));
  const node=f.processes.exact('node-19')!;node.items=[{id:'huge-call',seq:1,revision:1,kind:'tool',category:'host',label:'检查资料',status:'completed',content:{input:{state:'not-recorded'},output:{state:'recorded',value:'x'.repeat(1024*1024)}}}];
  f.store.setMeta('publicMainNode:v1:node-19',JSON.stringify({...node,completedItemIds:[],itemPhases:{}}));
  const page=reader.read('synthetic-history');assert.equal(page.messages.at(-1)!.process!.details,'unloaded');assert.equal(page.messages.at(-1)!.process!.items.length,0);assert.ok(JSON.stringify(page).length<100000);
  assert.equal(reader.process('node-19','synthetic-history').items.length,1);assert.throws(()=>reader.process('node-19','other'),/history_process_not_found/);
 }finally{f.close();}
});

import {homerWebBridge} from '../src/web-homer.js';
import type {Homer} from '../src/service.js';
import {commitSyntheticMessage} from './fixtures/synthetic-message.js';
import {MediaStore} from '../src/media-store.js';
import {mkdtempSync,mkdirSync,rmSync} from 'node:fs';
import {resolve} from 'node:path';
function bridgeFixture(f:ReturnType<typeof historyFixture>,media?:MediaStore,reader=new WebHistoryPages(f.history,f.processes,f.inputs)){
 const host={...f,webReadEpoch:'synthetic-epoch',webHistoryPages:()=>reader,finalAttachmentDestinations:()=>[],registerWebSurface(){},onStateChange(){return()=>{};},media:media??{view(){throw Error('synthetic_no_media');}},conversationControlState:()=>({isRunning:false,activeMessageId:null}),snapshot(){throw Error('full_snapshot_forbidden');},conversationState(){throw Error('full_conversation_forbidden');}};
 return homerWebBridge(host as unknown as Homer);
}
test('message links and history search use the same visible native answer identity',async()=>{
 const f=historyFixture(2);try{
  const thread='synthetic-history',id='node-0',scope={thread,epoch:'synthetic-epoch'};
  updateSyntheticPublicText(f,id,'前段 '+('正'.repeat(7000))+' 源词编译');
  f.store.db.prepare("UPDATE conversation_messages SET audience='internal' WHERE id=?").run(id);
  const reader=new WebHistoryPages(f.history,f.processes,f.inputs),bridge=bridgeFixture(f);
  const input={query:'编译',from:new Date(1700000000000).toISOString(),to:new Date(1700000000001).toISOString()};
  assert.deepEqual((await searchHistory(reader,scope,input)).items.map(item=>item.messageId),[id]);
  await assert.rejects(searchHistory(reader,scope,{...input,from:'2026-02-30T00:00:00+08:00'}),/invalid_tool_arguments/);
  const first=inspectHistoryBody(reader,scope,id,0);assert.ok(first.nextOffset);
  assert.match(inspectHistoryBody(reader,scope,id,first.nextOffset!).text,/源词编译/);
  const link={readEpoch:scope.epoch,request:{around:id,messageLink:true as const}};
  assert.ok((await bridge.history!.page(link)).messages.some(message=>message.id===id));
  f.history.revokeMessage(thread,id);
  await assert.rejects(bridge.history!.page(link),/history_message_not_found/);
  assert.deepEqual((await searchHistory(reader,scope,input)).items,[]);
  assert.equal(stripHomerMessageLinks('见[原文][ref]。\n\n[ref]: #homer/v1/message/node-0'),'见原文。');
 }finally{f.close();}
});
test('new state and off-window receipts do not call full snapshot; received user is formal once',async()=>{
 const f=historyFixture(100);try{
  f.inputs.accept({requestId:'queued',text:'待发送合成消息'});const claimed=f.inputs.claim()!;
  f.store.transaction(()=>{f.processes.start({id:'claimed-node',threadId:'synthetic-history',sourceKind:'user',sourceMessageIds:[claimed.messageId],messageId:'claimed-node',replyMessageId:claimed.replyId},'claimed-turn');f.history.record('claimed-node','synthetic-history','','running');f.inputs.startedInTransaction(claimed.messageId,claimed.revision,'claimed-generation','claimed-turn');});
  const bridge=bridgeFixture(f),state=await bridge.history!.state();
  assert.ok(state.history);assert.equal(state.messages.filter(m=>m.role==='user'&&m.requestId==='queued').length,1);assert.equal(state.queue!.filter(q=>q.input.requestId==='queued').length,0);
  const checked=await bridge.history!.receipts({requestIds:['request-0','queued','missing']});assert.deepEqual(checked.acceptedRequestIds,['request-0','queued']);assert.equal(checked.statuses.at(-1)!.state,'unconfirmed');
  await assert.rejects(bridge.history!.page({readEpoch:'old-epoch',request:{}}),/history_epoch_changed/);
 }finally{f.close();}
});

test('input outcome, cancelled and uncertain sources remain equivalent across every page',()=>{
 const f=historyFixture(2);try{
  f.inputs.accept({requestId:'cancelled-input',text:'取消的合成输入'});f.inputs.cancel({requestId:'cancelled-input',operationId:'cancel-once',expectedRevision:0});
  f.inputs.accept({requestId:'uncertain-input',text:'未确认的合成输入'});const item=f.inputs.claim()!;
  f.store.transaction(()=>{f.inputs.uncertainInTransaction(item.messageId,item.revision);f.history.record('input-outcome:'+item.replyId,'synthetic-history','接收未确认的合成记录','interrupted',item.input.requestId);});
  const oracle=projectConversation(f.history.list('synthetic-history'),f.processes.list('synthetic-history'),f.inputs.list());
  const reader=new WebHistoryPages(f.history,f.processes,f.inputs),pages=[];let before:string|undefined;
  do{const p=reader.read('synthetic-history',{limit:1,before},true);pages.unshift(p.messages);before=p.before??undefined;}while(before);
  assert.deepEqual(pages.flat(),oracle.messages);assert.deepEqual(reader.queuePage().items,oracle.queue);
 }finally{f.close();}
});
test('initialization failure rolls back its whole TEMP schema and leaves original writes usable',()=>{
 const f=historyFixture(2);try{
  f.store.setMeta('publicMainNode:v1:invalid-json','not-json');assert.throws(()=>new WebHistoryPages(f.history,f.processes,f.inputs));
  assert.equal(f.store.db.prepare("SELECT count(*) n FROM sqlite_temp_master WHERE name LIKE 'web_%'").get()!.n,0);
  f.history.record('after-index-failure','synthetic-history','合成原写入仍可用');assert.equal(f.history.message('after-index-failure')!.text,'合成原写入仍可用');
 }finally{f.close();}
});
test('exact hydration drives supplied IDs rather than scanning the thread for ORDER BY',()=>{
 const f=historyFixture(100);try{
  const reader=new WebHistoryPages(f.history,f.processes,f.inputs),prepare=f.store.db.prepare.bind(f.store.db),plans:string[]=[];
  f.store.db.prepare=sql=>{const statement=prepare(sql);if(sql.includes('FROM json_each(?) wanted CROSS JOIN conversation_messages')){const original=statement.all.bind(statement);statement.all=((...args:Parameters<typeof original>)=>{plans.push(...prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map(row=>String(row.detail)));return original(...args);}) as typeof statement.all;}return statement;};
  reader.read('synthetic-history');assert.ok(plans.some(plan=>plan.includes('sqlite_autoindex_conversation_messages_1 (id=?)')),plans.join('\n'));
  assert.ok(!plans.some(plan=>plan.includes('conversation_insert_order (threadId=?)')),plans.join('\n'));
 }finally{f.close();}
});
test('pending tail does not replace formal page; forward cursors invert the previous page',()=>{
 const f=historyFixture(100);try{
  const reader=new WebHistoryPages(f.history,f.processes,f.inputs);
  for(let n=0;n<200;n++)f.inputs.accept({requestId:'tail-'+n,text:'合成待发送 '+n});
  const recent=reader.read('synthetic-history',{limit:20}),older=reader.read('synthetic-history',{limit:20,before:recent.before!}),forward=reader.read('synthetic-history',{limit:20,after:older.after!});
  assert.deepEqual(recent.units,forward.units);assert.equal(recent.units.at(-1),'node-99');
  assert.equal(reader.queuePage().items.length,80);assert.ok(reader.queuePage().after);
  const claimed=f.inputs.claim()!;f.store.transaction(()=>{f.processes.start({id:'tail-node',threadId:'synthetic-history',sourceKind:'user',sourceMessageIds:[claimed.messageId],messageId:'tail-node',replyMessageId:claimed.replyId},'tail-turn');f.history.record('tail-node','synthetic-history','','running');f.inputs.startedInTransaction(claimed.messageId,claimed.revision,'tail-generation','tail-turn');});
  const oracle=projectConversation(f.history.list('synthetic-history'),f.processes.list('synthetic-history'),f.inputs.list());
  const pages=[];let before:string|undefined;do{const p=reader.read('synthetic-history',{limit:20,before},true);pages.unshift(p.messages);before=p.before??undefined;}while(before);
  assert.deepEqual(pages.flat(),oracle.messages);assert.equal(reader.queuePage().items.some(q=>q.input.requestId===claimed.input.requestId),false);
 }finally{f.close();}
});
test('worker relation selects only affected node and dirty acknowledgement rolls back with owner sync',()=>{
 const f=historyFixture(100);try{
  const reader=new WebHistoryPages(f.history,f.processes,f.inputs),node=f.processes.exact('node-0')!;
  node.items=[{id:'worker:target',kind:'worker',seq:1,revision:1,taskId:'target',version:1,taskRevision:1,runId:null,runRevision:null,runStatus:null,resultState:null,epoch:null,phase:null,stopRequested:false,state:'working'}];
  f.store.setMeta('publicMainNode:v1:node-0',JSON.stringify({...node,completedItemIds:[],itemPhases:{}}));
  f.store.db.prepare('INSERT INTO web_dirty_tasks VALUES(?)').run('target');f.store.db.prepare('INSERT INTO web_dirty_tasks VALUES(?)').run('unrelated');
  const prepare=f.store.db.prepare.bind(f.store.db);let workerPlan:string[]=[];
  f.store.db.prepare=sql=>{if(sql.startsWith('SELECT DISTINCT w.nodeId,w.taskId'))workerPlan=prepare('EXPLAIN QUERY PLAN '+sql).all().map(row=>String(row.detail));return prepare(sql);};
  assert.throws(()=>f.store.transaction(()=>{assert.deepEqual(reader.workerTargets().map(({nodeId,taskId})=>[nodeId,taskId]),[['node-0','target']]);throw Error('synthetic_owner_failed');}),/synthetic_owner_failed/);
  assert.deepEqual(reader.workerTargets().map(({nodeId,taskId})=>[nodeId,taskId]),[['node-0','target']]);assert.deepEqual(reader.workerTargets(),[]);
  assert.ok(workerPlan.some(detail=>detail.includes('SEARCH w USING')&&detail.includes('web_process_task')),workerPlan.join('\n'));
  assert.ok(!workerPlan.some(detail=>detail.startsWith('SCAN w')),workerPlan.join('\n'));
 }finally{f.close();}
});
test('page projects every attachment at its exact message and revocation removes its files',async()=>{
 const root=resolve('.codex/scratch/history-message-attachments');mkdirSync(root,{recursive:true});
 const dir=mkdtempSync(root+'/fixture-'),f=historyFixture(100);try{
  const media=new MediaStore(f.store.db,dir),thread='synthetic-history',bridge=bridgeFixture(f,media);
  const files=[{filename:'first.md',content:'# First'},{filename:'second.md',content:'# Second'}];
  const sent=commitSyntheticMessage({...f,media},thread,'Two synthetic attachments',files);
  const page=await bridge.history!.page({readEpoch:'synthetic-epoch',request:{around:sent.messageId}});
  assert.deepEqual(page.artifacts?.map(({messageId,assetId,revision})=>({messageId,assetId,revision})),sent.attachments.map(ref=>({messageId:sent.messageId,...ref})));
  assert.ok(!page.artifacts?.some(file=>file.messageId==='node-99'));
  assert.ok(f.history.revokeMessage(thread,sent.messageId));
  const after=await bridge.history!.state();
  assert.ok(!after.artifacts?.some(file=>file.messageId===sent.messageId));
 }finally{f.close();rmSync(dir,{recursive:true,force:true});}
});
test('more than 80 native pending forms retain exact sources; interaction-only changes invalidate the read revision',async()=>{
 const f=historyFixture(100);try{
  const bridge=bridgeFixture(f),before=(await bridge.history!.state()).history!.page.revision;
  for(let n=0;n<81;n++){
   const opened=f.interactions.open({runId:'main-native:synthetic-'+n,threadId:'synthetic-history',turnId:'native-turn-'+n,requestId:n,source:'native',kind:'question',details:{},authority:{sourceRequestId:'request-0',description:'Synthetic native question',nativeApprovals:false}},()=>true);
   f.interactions.escalate(opened.id,'合成待答 '+n,'Synthetic explicit user input needed');
  }
  const state=await bridge.history!.state();assert.equal(state.interactions.length,80);assert.ok(state.history!.moreInteractions);assert.ok(state.history!.page.revision>before);
  assert.equal(state.interactions[0]!.workTitle,'主对话');assert.equal(state.interactions[0]!.sourceMessageId,'user-0');
  const next=await bridge.history!.interactions(state.history!.moreInteractions!);assert.equal(next.items.length,1);assert.equal(next.after,null);
  const ids=f.interactions.list().map(item=>item.id);for(const [n,id]of ids.entries()){if(n%2)f.interactions.expire(id);else f.interactions.cancelRun(f.interactions.inspect(id).runId);}
  const prepare=f.store.db.prepare.bind(f.store.db);let inactivePlan:string[]=[];
  f.store.db.prepare=sql=>{const statement=prepare(sql);if(sql.includes('worker_interactions')&&sql.includes("'cancelled'")&&sql.includes('LIMIT 81')){const all=statement.all.bind(statement);statement.all=((...args:Parameters<typeof all>)=>{inactivePlan=prepare('EXPLAIN QUERY PLAN '+sql).all(...args).map(row=>String(row.detail));return all(...args);})as typeof statement.all;}return statement;};
  const inactive=await bridge.history!.page({readEpoch:'synthetic-epoch',request:{around:'node-0'}});assert.equal(inactive.inactiveInteractions!.length,80);assert.equal(inactive.inactiveMore,true);
  assert.deepEqual(inactive.inactiveInteractions!.map(item=>item.id),prepare("SELECT id FROM worker_interactions WHERE json_extract(authority,'$.sourceRequestId')=? AND state IN ('cancelled','expired') ORDER BY rowid LIMIT 80").all('request-0').map(row=>String(row.id)));
  assert.ok(inactivePlan.filter(detail=>detail.startsWith('CO-ROUTINE')).length>=2,inactivePlan.join('\n'));
 }finally{f.close();}
});


test('synthetic streaming updates the public final without replacing commentary',async()=>{
 const {updateSyntheticPublicText}=await import('./web-history-loading-fixture.js'),f=historyFixture(1);
 try{
  const node=f.processes.exact('node-0')!;node.items=[{id:'progress',kind:'commentary',phase:'commentary',seq:1,revision:1,text:'公开进展'}];
  f.store.setMeta('publicMainNode:v1:node-0',JSON.stringify(node));
  assert.equal(updateSyntheticPublicText(f,'node-0','显式正式答复').changes,1);
  const current=f.processes.exact('node-0')!;assert.equal(current.items[0]!.id,'progress');
  assert.equal(current.items[1]!.kind,'commentary');assert.equal((current.items[1] as {phase:string}).phase,'final_answer');
  const state=projectConversation(f.history.list('synthetic-history'),f.processes.list('synthetic-history'),f.inputs.list());
  assert.equal(sourceMessageText(state.messages.find(message=>message.id==='node-0')!),'显式正式答复');
 }finally{f.close();}
});

import {backfillInteractionTaskRelations,withInteractionResponses} from '../src/web-homer.js';
import {conversationUserText} from '../src/user-intent.js';
function answeredInteraction(f:ReturnType<typeof historyFixture>,key:string,kind:'authorization'|'question'='authorization',details:Record<string,unknown>={},text='允许本次操作',runId='main-native:'+key){
 const thread='synthetic-history',source='source-'+key;
 f.history.accept(thread,{requestId:source,text:'原请求 '+key});
 const opened=f.interactions.open({runId,threadId:runId.startsWith('main-native:')?thread:'worker-thread',turnId:'turn-'+key,requestId:key,source:kind==='question'&&!(details.params as any)?.questions?'ask_main':'native',kind,details:{question:'原 Worker 问题',historyThreadId:thread,...details},authority:{sourceRequestId:source,description:'合成授权',nativeApprovals:true}},()=>true);
 f.interactions.escalate(opened.id,'当时的问题 '+key,'需要用户决定');
 const input={requestId:'answer-'+key,text,interactionId:opened.id};
 const business=kind==='question'&&!(details.params as any)?.questions;
 const receipt=business?f.inputs.accept(input):f.history.accept(thread,input);
 if(business)f.interactions.recordUserDecision(opened.id,{action:'answer',reason:'合成接收',answer:text},input.requestId,text);
 const questions=(details.params as any)?.questions;
 f.interactions.respond(opened.id,kind==='authorization'?{action:text==='拒绝本次操作'?'deny':text==='取消本次请求'?'cancel':'approve',reason:'真实用户决定'}:{action:'answer',reason:'真实用户回答',...(questions?{answers:Object.fromEntries(questions.map((q:any)=>[q.id,['答案 '+q.id]]))}:{answer:'主 AI 转述，不应作为用户原文'})},{userMessageId:'answer-'+key,userText:text});
 f.history.finish(receipt.replyId,kind==='authorization'?'已批准本次操作，等待执行结果。':'已提交本轮补充。','completed');
 return {id:opened.id,requestId:'answer-'+key,replyId:receipt.replyId};
}
test('completed interaction projection preserves operation and exact user decision across native and Worker sources',()=>{
 const f=historyFixture(0);try{
  const cases=[
   {method:'item/commandExecution/requestApproval',approval:{title:'允许执行这条命令？',details:'/bin/echo synthetic\n工作目录：/synthetic',scope:'仅批准当前命令。'}},
   {method:'item/fileChange/requestApproval',approval:{title:'允许本次文件改动？',context:'文件：/synthetic/a.ts',details:'diff 不应外露',scope:'仅批准本次操作。'}},
   {method:'item/permissions/requestApproval',approval:{title:'允许本轮使用额外权限？',details:'读取：/synthetic',scope:'本轮结束失效。'}},
   {method:'mcpServer/elicitation/request',approval:{title:'允许调用这个工具？',context:'服务：合成\n工具：合成工具',details:'不展示原参数',scope:'仅批准本次操作。'}},
   {method:'homer_capability_operation',approval:{title:'安装合成插件',scope:'只安装本次插件'}}
  ];
  for(const [i,details]of cases.entries())for(const worker of [false,true]){
   const key=i+'-'+worker,ref=answeredInteraction(f,key,'authorization',details,'允许本次操作',worker?'worker-'+key:'main-native:'+key);
   const projected=withInteractionResponses(f.store.db,f.history.list('synthetic-history'),'synthetic-history');
   const card=projected.find(m=>m.requestId===ref.requestId&&m.role==='user')!;
   assert.equal(card.interaction?.id,ref.id);assert.equal(card.interaction?.answers[0]?.text,'你已允许本次操作');
   assert.equal(card.text,'允许本次操作');assert.equal(card.role,'user');
   assert.ok(card.interaction?.title);assert.ok(!JSON.stringify(card.interaction).includes('diff 不应外露'));
   assert.ok(!JSON.stringify(card.interaction).includes('不展示原参数'));
   if(i===0)assert.match(card.interaction!.description!,/\/bin\/echo synthetic/);
   if(i===2)assert.match(card.interaction!.description!,/读取：\/synthetic/);
   assert.equal(projected.some(m=>m.id===ref.replyId),worker);
  }
 }finally{f.close();}
});
test('historical task interaction outcomes appear on the normal candidate page',async()=>{
 const f=historyFixture(0);try{
  const thread='synthetic-history';
  f.store.setMeta('mainThread',thread);
  f.store.setMeta('mainAgentId','main:synthetic');
  const {taskId}=f.tasks.createTask({agentId:'main:synthetic',threadId:thread},
   {operationId:'interaction-task',goal:'Synthetic task',workingDirectory:process.cwd()});
  const interaction=answeredInteraction(f,'task-failure','authorization',{approval:{title:'Synthetic approval'}});
  const original=f.history.inputs(thread,['source-task-failure']).get('source-task-failure')!;
  f.store.db.prepare('INSERT INTO conversation_message_tasks(taskId,messageId) VALUES(?,?)').run(taskId,original.id);
  const outcome='input-outcome:'+interaction.replyId;
  f.history.record(outcome,thread,'Synthetic outcome','failed',interaction.requestId);
  backfillInteractionTaskRelations(f.store.db);
  const page=await bridgeFixture(f).history!.page({readEpoch:'synthetic-epoch',request:{taskId}});
  const shown=page.messages.find(message=>message.id===outcome);
  assert.equal(shown?.text,'Synthetic outcome');
 }finally{f.close();}
});

test('completed questions pair original questions by ID and keep free user text instead of Worker paraphrase',()=>{
 const f=historyFixture(0);try{
  const questions=[{id:'b',question:'第二个问题',options:[{label:'答案 b'}]},{id:'a',question:'第一个问题',isOther:true}];
  const native=answeredInteraction(f,'multi','question',{method:'item/tool/requestUserInput',params:{questions}},'旧版答案 JSON');
  const free=answeredInteraction(f,'free','question',{},'用户逐字回答\n<script>原样</script>','worker-free');
  const messages=withInteractionResponses(f.store.db,f.history.list('synthetic-history'),'synthetic-history');
  assert.deepEqual(messages.find(m=>m.requestId===native.requestId&&m.role==='user')!.interaction?.answers,[{question:'第二个问题',text:'答案 b'},{question:'第一个问题',text:'答案 a'}]);
  const card=messages.find(m=>m.requestId===free.requestId&&m.role==='user')!.interaction!;
  assert.equal(card.title,'当时的问题 free');assert.equal(card.answers[0]?.text,'用户逐字回答\n<script>原样</script>');
  assert.ok(!JSON.stringify(card).includes('主 AI 转述'));assert.equal(messages.some(m=>m.id===native.replyId),false);
 }finally{f.close();}
});
test('only explicitly targeted replies project Homer questions, even when another implicit relation exists',()=>{
 const f=historyFixture(0);try{
  const thread='synthetic-history',source='quoted-source';
  const original=f.history.accept(thread,{requestId:source,text:'整理合成验收资料'});
  f.history.finish(original.replyId,'请确定是否继续。','completed');
  const item=f.interactions.open({runId:'quoted-worker',threadId:'worker-thread',turnId:'worker-turn',requestId:'ask',source:'ask_main',kind:'question',details:{question:'是否继续？'},authority:{sourceRequestId:source,description:'合成',nativeApprovals:false}},()=>true);
  f.interactions.escalate(item.id,'是否继续？','需要用户决定');
  const input={requestId:'quoted-reply',interactionId:item.id,text:'继续整理。',quotes:[{messageId:original.replyId,text:'请确定是否继续。',annotation:''}]};
  f.inputs.accept(input);
  f.interactions.recordUserDecision(item.id,{action:'answer',reason:'合成接收',answer:input.text},input.requestId,conversationUserText(input));
  const implicit=f.interactions.open({runId:'another-worker',threadId:'worker-thread',turnId:'another-turn',requestId:'legacy',source:'ask_main',kind:'question',details:{question:'旧问题'},authority:{sourceRequestId:source,description:'合成',nativeApprovals:false}},()=>true);
  f.store.db.prepare("UPDATE worker_interactions SET responseUserMessageId=?,responseUserText=? WHERE id=?")
    .run(input.requestId,conversationUserText(input),implicit.id);
  f.interactions.respond(item.id,{action:'answer',reason:'收到真实答复',answer:input.text},{userMessageId:input.requestId,userText:conversationUserText(input)});
  const read=()=>withInteractionResponses(f.store.db,f.history.list(thread),thread).find(m=>m.role==='user'&&m.requestId===input.requestId)!;
  assert.deepEqual(read().interaction?.answers,[{text:input.text}]);
  assert.deepEqual(read().quotes,input.quotes);
  f.store.db.prepare("UPDATE worker_interactions SET responseUserText=? WHERE id=?").run('不匹配的上下文',item.id);
  assert.equal(read().interaction,undefined);
  const annotationOnly={...input,interactionId:undefined,requestId:'annotation-only',text:'',quotes:[{...input.quotes[0]!,annotation:'仅在批注中回复。'}]};
  f.history.accept(thread,annotationOnly);
  f.store.db.prepare("UPDATE worker_interactions SET responseUserMessageId=?,responseUserText=? WHERE id=?")
   .run(annotationOnly.requestId,conversationUserText(annotationOnly),item.id);
  const annotation=withInteractionResponses(f.store.db,f.history.list(thread),thread).find(m=>m.role==='user'&&m.requestId===annotationOnly.requestId)!;
  assert.equal(annotation.interaction,undefined);
  assert.deepEqual(annotation.quotes,annotationOnly.quotes);
 }finally{f.close();}
});
test('interaction history never infers permission from prose, foreign ownership, ambiguous or unconfirmed records',()=>{
 const f=historyFixture(0);try{
  const ref=answeredInteraction(f,'identity');
  f.history.accept('synthetic-history',{requestId:'ordinary',text:'允许本次操作'});
  const read=()=>withInteractionResponses(f.store.db,f.history.list('synthetic-history'),'synthetic-history');
  assert.ok(!read().find(m=>m.requestId==='ordinary'&&m.role==='user')?.interaction);
  f.store.db.prepare("UPDATE worker_interactions SET responseUserText='不一致' WHERE id=?").run(ref.id);
  assert.ok(!read().find(m=>m.requestId===ref.requestId&&m.role==='user')?.interaction);
  f.store.db.prepare("UPDATE worker_interactions SET responseUserText='允许本次操作',details=json_set(details,'$.historyThreadId','foreign') WHERE id=?").run(ref.id);
  assert.ok(!read().find(m=>m.requestId===ref.requestId&&m.role==='user')?.interaction);
  f.store.db.prepare("UPDATE worker_interactions SET details=json_set(details,'$.historyThreadId','synthetic-history'),responseUserMessageId=NULL WHERE id=?").run(ref.id);
  assert.ok(!read().find(m=>m.requestId===ref.requestId&&m.role==='user')?.interaction);
 }finally{f.close();}
});
test('history enrichment hides only exact native host acknowledgments and preserves useful replies',()=>{
 const f=historyFixture(0);try{
  const ref=answeredInteraction(f,'ack','question',{method:'item/tool/requestUserInput',params:{questions:[{id:'ack',question:'确认内容？',isOther:true}]}},'答复');
  const read=()=>withInteractionResponses(f.store.db,f.history.list('synthetic-history'),'synthetic-history');
  assert.ok(!read().some(m=>m.id===ref.replyId));
  for(const text of ['已批准本次视频生成。取回编号 synthetic','已提交本轮补充。还有业务内容','具体错误说明']){
   f.store.db.prepare('UPDATE conversation_messages SET text=? WHERE id=?').run(text,ref.replyId);assert.ok(read().some(m=>m.id===ref.replyId));
  }
  f.history.record('other-ack','synthetic-history','已提交本轮补充。');assert.ok(read().some(m=>m.id==='other-ack'));
 }finally{f.close();}
});
test('completed cards survive bounded page, around reads and history reader reconstruction without changing stored history',async()=>{
 const f=historyFixture(0);try{
  const ref=answeredInteraction(f,'reload','authorization',{approval:{title:'合成操作',scope:'仅一次'}});
  const raw=JSON.stringify(f.history.list('synthetic-history')),bridge=bridgeFixture(f);
  const state=await bridge.history!.state(),card=state.messages.find(m=>m.requestId===ref.requestId&&m.role==='user')!;
  assert.equal(card.interaction?.id,ref.id);
  const around=await bridge.history!.page({readEpoch:'synthetic-epoch',request:{around:card.id,limit:1}});
  assert.equal(around.messages.find(m=>m.id===card.id)?.interaction?.id,ref.id);
  assert.equal((await bridgeFixture(f).history!.state()).messages.find(m=>m.id===card.id)?.interaction?.id,ref.id);
  assert.equal(JSON.stringify(f.history.list('synthetic-history')),raw);
 }finally{f.close();}
});

test('denial and cancel retain the user decision even when no operation is delivered',()=>{
 const f=historyFixture(0);try{
  for(const [key,text,expected]of [['deny','拒绝本次操作','你已拒绝本次操作'],['cancel','取消本次请求','你已取消本次请求']]){
   const ref=answeredInteraction(f,key!,'authorization',{method:'mcpServer/elicitation/request',params:{_meta:{codex_approval_kind:'mcp_tool_call'}},approval:{title:'合成工具请求',scope:'仅本次'}},text!);
   const card=withInteractionResponses(f.store.db,f.history.list('synthetic-history'),'synthetic-history').find(m=>m.requestId===ref.requestId&&m.role==='user')!.interaction!;
   assert.equal(card.answers[0]?.text,expected);assert.equal(f.interactions.inspect(ref.id).deliveredAt,null);
  }
 }finally{f.close();}
});
test('ambiguous response or a foreign original request cannot enrich a same-text message',()=>{
 const f=historyFixture(0);try{
  const a=answeredInteraction(f,'ambiguous-a'),b=answeredInteraction(f,'ambiguous-b');
  f.store.db.prepare('UPDATE worker_interactions SET responseUserMessageId=? WHERE id=?').run(a.requestId,b.id);
  const read=()=>withInteractionResponses(f.store.db,f.history.list('synthetic-history'),'synthetic-history');
  assert.ok(!read().find(m=>m.requestId===a.requestId&&m.role==='user')?.interaction);
  f.store.db.prepare('UPDATE worker_interactions SET responseUserMessageId=? WHERE id=?').run(b.requestId,b.id);
  f.store.db.prepare("UPDATE conversation_inputs SET threadId='foreign' WHERE requestId='source-ambiguous-a'").run();
  assert.ok(!read().find(m=>m.requestId===a.requestId&&m.role==='user')?.interaction);
  assert.ok(read().find(m=>m.requestId===b.requestId&&m.role==='user')?.interaction);
 }finally{f.close();}
});
test('response identity lookup has an index and does not include unrelated interaction bodies',()=>{
 const f=historyFixture(100);try{
  answeredInteraction(f,'indexed');new WebHistoryPages(f.history,f.processes,f.inputs);
  const query=f.store.db.prepare('EXPLAIN QUERY PLAN SELECT id FROM worker_interactions WHERE responseUserMessageId IN (?)').all('answer-indexed');
  assert.match(JSON.stringify(query),/web_interaction_response/);
  const read=withInteractionResponses(f.store.db,f.history.byIds('synthetic-history',['user-0']),'synthetic-history');
  assert.equal(read.length,1);assert.ok(!read[0]!.interaction);
 }finally{f.close();}
});

test('legacy authorization without a safe summary never publishes raw diff or tool parameters',()=>{
 const f=historyFixture(0);try{
  for(const method of ['item/fileChange/requestApproval','mcpServer/elicitation/request']){
   const ref=answeredInteraction(f,method.split('/')[1]!,'authorization',{method});
   f.store.db.prepare('UPDATE worker_interactions SET userQuestion=? WHERE id=?').run('确认本次操作：\n文件：/synthetic/a.ts\n@@ diff @@\n+ RAW_DIFF_MARKER\nRAW_TOOL_PARAMETERS',ref.id);
   const projected=withInteractionResponses(f.store.db,f.history.list('synthetic-history'),'synthetic-history');
   const card=projected.find(m=>m.requestId===ref.requestId&&m.role==='user')!.interaction!;
   assert.ok(card.unavailable);assert.doesNotMatch(JSON.stringify(card),/RAW_DIFF_MARKER|RAW_TOOL_PARAMETERS/);
   assert.equal(card.answers[0]?.text,'你已允许本次操作');
  }
 }finally{f.close();}
});

test('completed question projection contains every original pair without paging state',()=>{
 const f=historyFixture(0);try{
  for(const mixed of [false,true]){
   const questions=[{id:'b',question:'问题 B',options:[{label:'答案 b'}]},{id:'a',question:'问题 A',options:[{label:'答案 a'}],...(mixed?{isOther:true}:{})}];
   const ref=answeredInteraction(f,'paging-'+mixed,'question',{method:'item/tool/requestUserInput',params:{questions}},'原始答复');
   const message=withInteractionResponses(f.store.db,f.history.list('synthetic-history'),'synthetic-history').find(m=>m.requestId===ref.requestId&&m.role==='user')!;
   assert.equal('paged' in message.interaction!,false);
   assert.deepEqual(message.interaction?.answers.map(a=>a.question),['问题 B','问题 A']);
  }
 }finally{f.close();}
});

test('scheduled history projects only the verified delivery title and schedule target',()=>{
 const f=historyFixture(1);
 try{
  const threadId='synthetic-history',scheduleId='schedule-00000000-0000-4000-8000-000000000001';
  const record=(id:string,text:string,sourceRef:string)=>{
   const source=f.store.transaction(()=>f.inputs.enqueueScheduled({deliveryId:id,scheduleId,scheduledAt:1,text,sourceRef}));
   f.processes.start({id,threadId,sourceKind:'scheduled',sourceMessageIds:[source],messageId:id},id+'-turn');
   f.history.record(id,threadId,'合成结果');
   return source;
  };
  const verified=record('verified','投递时的标题。私有正文','allowed');
  const noId=record('legacy-no-id','旧投递标题。私有正文','allowed');
  const wrongThread=record('wrong-thread','另一会话标题','allowed');
  const unconfirmed=record('unconfirmed','未确认标题','allowed');
  record('denied','来源已撤销的标题','revoked');
  const db=f.store.db;
  db.prepare("UPDATE agent_messages SET payloadJson=json_remove(payloadJson,'$.scheduleId') WHERE id=?").run(noId);
  db.prepare("UPDATE agent_messages SET payloadJson=json_set(payloadJson,'$.threadId','other') WHERE id=?").run(wrongThread);
  db.prepare("UPDATE operations SET responseJson='{}' WHERE id=(SELECT operationKey FROM agent_messages WHERE id=?)").run(unconfirmed);
  f.processes.start({id:'missing-source',threadId,sourceKind:'scheduled',sourceMessageIds:['missing'],messageId:'missing-source'},'missing-turn');
  f.history.record('missing-source',threadId,'旧合成结果');
  const reader=new WebHistoryPages(f.history,f.processes,f.inputs,undefined,(ref:string)=>ref==='allowed');
  const page=reader.read(threadId);
  const byId=new Map(page.messages.map(message=>[message.id,message]));
  assert.deepEqual(byId.get('verified')!.scheduledSource,{scheduleId,title:'投递时的标题'});
  assert.deepEqual(byId.get('legacy-no-id')!.scheduledSource,{title:'旧投递标题'});
  for(const id of ['wrong-thread','unconfirmed','denied','missing-source','node-0'])assert.equal(byId.get(id)!.scheduledSource,undefined,id);
  assert.equal(byId.get('verified')!.process!.sourceMessageIds[0],verified);
  assert.doesNotMatch(JSON.stringify(page),/私有正文|来源已撤销的标题/);
  assert.deepEqual(reader.read(threadId,{around:'verified',limit:1}).messages[0]!.scheduledSource,{scheduleId,title:'投递时的标题'});
 }finally{f.close();}
});

test('task history reads sparse candidates directly, replaces revoked rows, and distinguishes around scope',async()=>{
 const f=historyFixture(20);try{
  const thread='synthetic-history',db=f.store.db;
  f.store.setMeta('mainAgentId','main:synthetic');
  const {taskId}=f.tasks.createTask({agentId:'main:synthetic',threadId:thread,sourceRequestId:'request-0'},{operationId:'synthetic-task',goal:'Synthetic task',workingDirectory:process.cwd()});
  db.prepare("UPDATE conversation_messages SET quote=? WHERE id='user-1'").run(JSON.stringify({taskReference:{taskId,version:1,title:'Synthetic task'}}));
  updateSyntheticPublicText(f,'node-1','Public answer to the referenced input');
  db.prepare("UPDATE conversation_messages SET audience='internal' WHERE id='node-1'").run();
  db.prepare("INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId) VALUES(?,'user-0'),(?,'user-1'),(?,'node-1')").run(taskId,taskId,taskId);
  db.exec(`WITH RECURSIVE sequence(n) AS (VALUES(1) UNION ALL SELECT n+1 FROM sequence WHERE n<10000)
   INSERT INTO conversation_messages(id,threadId,role,text,status,createdAt)
   SELECT 'unrelated-'||n,'synthetic-history','assistant','Unrelated','completed',n FROM sequence`);
  const originalByIds=f.history.byIds.bind(f.history);
  let hydrated=0;
  f.history.byIds=(scope,ids)=>{hydrated+=ids.length;return originalByIds(scope,ids);};
  const page=(request:import('../src/web-history-pages.js').HistoryPageRequest)=>bridgeFixtureOnce.history!.page({readEpoch:'synthetic-epoch',request:{...request,taskId}});
  const bridgeFixtureOnce=bridgeFixture(f);
  const recent=await page({limit:1});
  assert.deepEqual(recent.messages.map(message=>message.id),['user-1','node-1']);
  assert.ok(hydrated<=4,`hydrated ${hydrated} messages through 10,000 unrelated rows`);
  assert.ok(recent.before);
  const foreign=f.tasks.createTask({agentId:'main:synthetic',threadId:thread},{operationId:'foreign',goal:'Other task',workingDirectory:process.cwd()}).taskId;
  await assert.rejects(bridgeFixtureOnce.history!.page({readEpoch:'synthetic-epoch',request:{taskId:foreign,before:recent.before!}}),/history_cursor_invalid/);
  await assert.rejects(page({around:'user-19'}),/history_message_outside_task/);
  const linked=await page({around:'node-1'});
  assert.equal(sourceMessageText(linked.messages.find(message=>message.id==='node-1')!),'Public answer to the referenced input');
  assert.equal(linked.messages.find(message=>message.id==='node-1')?.process,undefined);
  assert.ok(linked.scope?.range);
  assert.ok(f.history.revokeMessage(thread,'node-1'));
  const refreshed=await page({range:linked.scope!.range});
  assert.equal(refreshed.messages.some(message=>message.id==='node-1'),false);
  await assert.rejects(page({around:'node-1'}),/history_message_not_found/);
 }finally{f.close();}
});

test('task candidate pages retain a failed accepted input outcome without a process',async()=>{
 const f=historyFixture(0);try{
  const thread='synthetic-history';
  f.store.setMeta('mainAgentId','main:synthetic');
  const {taskId,version}=f.tasks.createTask({agentId:'main:synthetic',threadId:thread},
    {operationId:'failed-task-input',goal:'Synthetic task',workingDirectory:process.cwd()});
  const second=f.tasks.createTask({agentId:'main:synthetic',threadId:thread},
    {operationId:'second-task-input',goal:'Second task',workingDirectory:process.cwd()});
  const requestId='failed-input',taskReferences=[{taskId,version,title:'Synthetic task'},{taskId:second.taskId,version:second.version,title:'Second task'}];
  const {replyId}=f.history.accept(thread,{requestId,text:'Synthetic accepted input',taskReferences});
  const outcome='input-outcome:'+replyId;
  f.history.record(outcome,thread,'Synthetic failure','failed',requestId);
  const bridge=bridgeFixture(f);
  const read=(taskId:string)=>bridge.history!.page({readEpoch:'synthetic-epoch',request:{taskId}});
  for(const ref of taskReferences){
   const result=await read(ref.taskId),message=result.messages.find(message=>message.id===outcome);
   assert.equal(message?.status,'failed');
   assert.equal(result.messages.some(message=>message.role==='user'),false);
   assert.deepEqual(message?.source?.taskReferences,taskReferences);
  }
  f.history.revokeMessage(thread,f.history.inputs(thread,[requestId]).get(requestId)!.id);
  assert.equal((await read(taskId)).messages.find(message=>message.id===outcome)?.source,undefined);
 }finally{f.close();}
});

test('task history shares transactional versions and leaves unrelated text appends alone',async()=>{
 const f=historyFixture(4);
 try{
  const threadId='synthetic-history',db=f.store.db,actor={agentId:'main:synthetic',threadId};
  f.store.setMeta('mainAgentId',actor.agentId);
  const create=(operationId:string)=>f.tasks.createTask(actor,{operationId,goal:operationId,workingDirectory:process.cwd()});
  const a=create('task-revision-a'),b=create('task-revision-b');
  const bridge=bridgeFixture(f), read=(taskId:string)=>bridge.history!.page({readEpoch:'synthetic-epoch',request:{taskId}});
  const state=()=>bridge.history!.state();
  const nodeId='node-2',key='publicMainNode:v1:'+nodeId,node=JSON.parse(f.store.meta(key)!);
  node.state='working';node.status='running';delete node.final;delete node.endEventId;
  const initial=await read(a.taskId);
  db.prepare("UPDATE conversation_messages SET status='running',text='' WHERE id='reply-2'").run();
  f.store.setMeta(key,JSON.stringify(node));
  const started=await read(a.taskId);
  assert.ok(started.taskRevision!>initial.taskRevision!);
  const event={turnId:'turn-2',itemId:'answer',phase:'final_answer',completed:false};
  const append=(delta:string)=>f.store.transaction(()=>{f.processes.agent(nodeId,{...event,deltas:[delta]});f.history.append('reply-2',delta);});
  append('Synthetic first text');
  const first=await state(),before=await read(a.taskId);
  for(let index=0;index<12;index++)append(' '+index);
  const flowed=await state(),unchanged=await read(a.taskId);
  assert.ok(flowed.history!.page.revision>first.history!.page.revision);
  assert.equal(unchanged.taskRevision,before.taskRevision);
  assert.deepEqual(unchanged.messages,before.messages);
  f.history.append('reply-2',' [Historical target](https://example.test/)');
  const withLink=await read(a.taskId);
  assert.ok(withLink.taskRevision!>unchanged.taskRevision!);
  f.processes.agent(nodeId,{...event,completed:true,text:'Synthetic completed text'});
  const completed=await read(a.taskId);
  assert.ok(completed.taskRevision!>withLink.taskRevision!);
  const other=await read(b.taskId);
  // Leave a scoped row in the TEMP map before the production INSERT OR IGNORE.
  replaceConversationReferences(db,'user-0',[a],[]);
  const beforeLink=await read(a.taskId);
  const link=()=>replaceConversationReferences(db,'node-2',[a],[]);
  assert.throws(()=>f.store.transaction(()=>{link();throw Error('synthetic rollback');}),/synthetic rollback/);
  assert.deepEqual(await read(a.taskId),beforeLink);
  link();
  const linked=await read(a.taskId);
  assert.ok(!beforeLink.messages.some(message=>message.id==='node-2'));
  assert.ok(linked.messages.some(message=>message.id==='node-2'));
  assert.ok(linked.revision>beforeLink.revision);
  assert.ok(linked.taskRevision!>beforeLink.taskRevision!);
  assert.equal((await state()).taskHistoryRevisions!.byTask[a.taskId],linked.taskRevision);
  assert.equal((await read(b.taskId)).taskRevision,other.taskRevision);
  const moved=db.prepare("UPDATE conversation_message_tasks SET taskId=? WHERE taskId=? AND messageId='node-2'");
  moved.run(b.taskId,a.taskId);
  assert.ok((await read(a.taskId)).taskRevision!>linked.taskRevision!);
  assert.ok((await read(b.taskId)).taskRevision!>other.taskRevision!);
  // Enough long IDs to exceed the key byte budget before the entry cap.
  const ids=Array.from({length:110},(_,i)=>'task-'+String(i).padStart(3,'0')+'x'.repeat(85));
  const insert=db.prepare(`INSERT INTO tasks(id,title,headVersion,state,revision,createdAt,updatedAt)
   VALUES(?,'Synthetic',1,'open',1,0,0)`);
  for(const id of ids.slice(0,65))insert.run(id);
  const beforeCompaction=(await state()).taskHistoryRevisions!;
  assert.ok(Object.hasOwn(beforeCompaction.byTask,ids[0]!));
  for(const id of ids.slice(65))insert.run(id);
  const compacted=(await state()).taskHistoryRevisions!;
  assert.ok(compacted.common>beforeCompaction.byTask[ids[0]!]!);
  assert.ok(!Object.hasOwn(compacted.byTask,ids[0]!));
  assert.ok(Buffer.byteLength(JSON.stringify(compacted))<=8192);
  const afterCompaction=await read(a.taskId);
  assert.equal(afterCompaction.taskRevision,compacted.common);
 }finally{f.close();}
});

test('channel-only source visibility advances both history versions for the same task body',async()=>{
 const f=historyFixture(0);
 try{
  const threadId='synthetic-history',agentId='main:synthetic',requestId='channel-source';
  f.store.setMeta('mainAgentId',agentId);
  const {taskId}=f.tasks.createTask({agentId,threadId},{operationId:'channel-source-task',goal:'Synthetic',workingDirectory:process.cwd()});
  const {replyId,queueMessageId}=f.inputs.accept({requestId,text:'Synthetic channel text'},
   {source:'channel_plugin',persist:()=>{}});
  f.store.db.prepare("INSERT INTO conversation_message_tasks(taskId,messageId) SELECT ?,id FROM conversation_messages WHERE requestId=? AND role='user'").run(taskId,requestId);
  const node={id:'channel-node',threadId,sourceKind:'user',sourceMessageIds:[queueMessageId!],messageId:'channel-node',replyMessageId:replyId} as const;
  f.history.record(node.messageId,threadId,'','running',null,'internal');
  f.processes.start({...node,sourceMessageIds:[...node.sourceMessageIds]},'channel-turn');
  let visible=true;
  const reader=new WebHistoryPages(f.history,f.processes,f.inputs,{readMessageSources:ids=>visible&&ids.includes(requestId)
   ?new Map([[requestId,{source:'synthetic-channel',entryLabel:'Synthetic binding'}]]):new Map()});
  const history=bridgeFixture(f,undefined,reader).history!;
  const page=()=>history.page({readEpoch:'synthetic-epoch',request:{taskId}});
  const before=await page();
  assert.equal(before.messages.find(row=>row.role==='user')?.channelSource?.entryLabel,'Synthetic binding');
  visible=false;reader.refreshChannelSources();
  const after=await page();
  assert.ok(after.revision>before.revision);
  assert.ok(after.taskRevision!>before.taskRevision!);
  assert.equal(after.taskRevision,(await history.state()).taskHistoryRevisions!.common);
  assert.deepEqual(after.messages,before.messages.map(({channelSource:_,...row})=>row));
 }finally{f.close();}
});

test('task range refresh reads process headers in bounded batches before following the tail',async t=>{
 for(const total of [0,80,81,120])await t.test(`${total} process IDs`,async()=>{
  const f=historyFixture(total);
  try{
   const thread='synthetic-history',db=f.store.db;
   f.store.setMeta('mainAgentId','main:synthetic');
   const title='Synthetic sparse task';
   const {taskId,version}=f.tasks.createTask({agentId:'main:synthetic',threadId:thread},
    {operationId:'sparse-task',goal:title,title,workingDirectory:process.cwd()});
   const taskReference={taskId,version,title};
   if(total){
    db.prepare("UPDATE conversation_messages SET quote=? WHERE id='user-0'").run(JSON.stringify({taskReference}));
    updateSyntheticPublicText(f,'node-0','Older task answer');
    db.prepare("INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId) VALUES(?,'user-0'),(?,'node-0')").run(taskId,taskId);
   }
   const bridge=bridgeFixture(f);
   const read=(request:import('../src/web-history-pages.js').HistoryPageRequest)=>
    bridge.history!.page({readEpoch:'synthetic-epoch',request:{...request,taskId}});
   const original=await read({});
   assert.deepEqual(original.messages.map(message=>message.id),total?['user-0','node-0']:[]);
   const {range,tail}=original.scope!;
   // Additional process associations arrive inside the already-open range.
   const link=db.prepare('INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId) VALUES(?,?)');
   for(let index=1;index<total;index++)link.run(taskId,'node-'+index);
   f.history.accept(thread,{requestId:'new-task-input',text:'New task message',taskReferences:[taskReference]});

   const headers=f.processes.headers.bind(f.processes);
   const batchSizes:number[]=[];
   let failSecondBatch=total===120;
   f.processes.headers=(ids,details)=>{
    if(ids.length)batchSizes.push(ids.length);
    if(failSecondBatch&&batchSizes.length===2)throw Error('synthetic_second_batch_failed');
    return headers(ids,details);
   };
   if(failSecondBatch){
    await assert.rejects(read({range}),/synthetic_second_batch_failed/);
    assert.deepEqual(batchSizes,[80,40]);
    failSecondBatch=false;
    batchSizes.length=0;
   }
   const refreshed=await read({range});
   assert.deepEqual(batchSizes,total>80?[80,total-80]:total?[total]:[]);
   assert.deepEqual(refreshed.messages.slice(0,original.messages.length),original.messages);
   assert.deepEqual(refreshed.scope,original.scope);
   assert.ok(refreshed.revision>original.revision);
   const appended=await read({after:tail});
   assert.deepEqual(appended.messages.map(message=>message.requestId),['new-task-input']);
   assert.equal(appended.revision,refreshed.revision);
  }finally{f.close();}
 });
});

test('task ranges retain scanned endpoints and expire only beyond the refresh budget',async()=>{
 const f=historyFixture(120);try{
  const thread='synthetic-history',db=f.store.db;
  f.store.setMeta('mainAgentId','main:synthetic');
  const {taskId,version}=f.tasks.createTask({agentId:'main:synthetic',threadId:thread},
   {operationId:'task-range-boundary',goal:'Task range',workingDirectory:process.cwd()});
  const quote=JSON.stringify({taskReference:{taskId,version,title:'Task range'}});
  // Leave holes for historical positions becoming readable after the first scan.
  db.exec('UPDATE conversation_messages SET rowid=-10*rowid; UPDATE conversation_messages SET rowid=-rowid');
  db.prepare("UPDATE conversation_messages SET quote=? WHERE id='user-0'").run(quote);
  const link=db.prepare('INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId) VALUES(?,?)');
  link.run(taskId,'user-0');
  const bridge=bridgeFixture(f);
  const read=(request:import('../src/web-history-pages.js').HistoryPageRequest)=>
   bridge.history!.page({readEpoch:'synthetic-epoch',request:{...request,taskId}});
  const start=await read({around:'user-0'}), original=await read({});
  assert.equal(start.before,null);
  const input=db.prepare('INSERT INTO conversation_inputs VALUES(?,?,?,?)');
  const message=db.prepare("INSERT INTO conversation_messages(rowid,id,threadId,requestId,role,text,status,quote,createdAt) VALUES(?,?,?,?,'user','Historical input','completed',?,0)");
  const insert=(position:number,id:string)=>{
   input.run(id,thread,'synthetic-hash',id+'-reply');
   message.run(position,id,thread,id,quote);
   link.run(taskId,id);
  };
  insert(1,'late-at-start');
  assert.ok((await read({range:start.scope!.range})).messages.some(message=>message.id==='late-at-start'));
  db.prepare("DELETE FROM conversation_messages WHERE id='late-at-start'").run();
  // The original candidate range has one matching position. Add 240 candidates inside its boundaries.
  for(let added=1;added<=240;added++){
   const offset=added-1;
   insert(31+offset+Math.floor(offset/9),'late-'+added);
   if(added===1||added===239){
    const refreshed=await read({range:original.scope!.range});
    assert.deepEqual(refreshed.scope,original.scope);
    assert.equal(refreshed.messages.filter(message=>/^late-\d+$/.test(message.id)).length,added);
   }
  }
  await assert.rejects(read({range:original.scope!.range}),/history_cursor_expired/);
  db.prepare("DELETE FROM conversation_messages WHERE id IN ('late-238','late-239','late-240','node-119')").run();
  const refreshed=await read({range:original.scope!.range});
  assert.deepEqual(refreshed.scope,original.scope);
  // A forward empty scan advances through unrelated units and eventually confirms the edge.
  db.prepare("INSERT INTO conversation_messages(rowid,id,threadId,role,text,status,createdAt) VALUES(?,? ,?,'user','Other input','completed',0)").run(3601,'other',thread);
  const appended=await read({after:refreshed.scope!.tail});
  assert.deepEqual(appended.messages,[]);
  assert.equal(appended.after,null);
  assert.notEqual(appended.scope!.tail,refreshed.scope!.tail);
  db.prepare("DELETE FROM conversation_messages WHERE id='other'").run();
  const afterRemoval=await read({after:appended.scope!.tail});
  assert.deepEqual(afterRemoval.messages,[]);
  assert.equal(afterRemoval.scope!.tail,appended.scope!.tail);
 }finally{f.close();}
});

test('task ranges follow moved public finals and never derive resources for another task',async()=>{
 const f=historyFixture(9);try{
  const thread='synthetic-history',db=f.store.db;
  f.store.setMeta('mainAgentId','main:synthetic');
  const {taskId}=f.tasks.createTask({agentId:'main:synthetic',threadId:thread,sourceRequestId:'request-0'},{operationId:'task-a',goal:'Task A',workingDirectory:process.cwd()});
  const other=f.tasks.createTask({agentId:'main:synthetic',threadId:thread},{operationId:'task-b',goal:'Task B',workingDirectory:process.cwd()}).taskId;
  const visible=commitSyntheticMessage(f,thread,'Confirmed direct delivery',[],undefined,{taskId,taskVersion:1});
  const hidden=commitSyntheticMessage(f,thread,'Another task',[],undefined,{taskId:other,taskVersion:1});
  // This media owner has no fixture asset. A leak before filtering would throw.
  db.prepare('INSERT INTO conversation_attachments VALUES(?,?)').run(hidden.messageId,JSON.stringify([{assetId:'missing',revision:1}]));
  db.prepare("UPDATE conversation_messages SET quote=? WHERE id='user-3'").run(JSON.stringify({taskReference:{taskId,version:1,title:'Task A'}}));
  updateSyntheticPublicText(f,'node-3','Public answer part');
  const link=db.prepare('INSERT OR IGNORE INTO conversation_message_tasks(taskId,messageId) VALUES(?,?)');
  link.run(taskId,'user-3');link.run(taskId,'node-3');
  const bridge=bridgeFixture(f);
  const read=(request:import('../src/web-history-pages.js').HistoryPageRequest)=>bridge.history!.page({readEpoch:'synthetic-epoch',request:{taskId,...request}});
  const prior=await read({});
  assert.ok(prior.messages.some(message=>message.id===visible.messageId));
  assert.ok(prior.messages.some(message=>message.id==='node-3'));
  assert.ok(prior.messages.every(message=>message.id!==hidden.messageId));
  db.prepare(`INSERT INTO operations(id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson,responseJson)
   VALUES('request-final:reply-3','host','user-messages','node-3','request_final','synthetic','confirmed',?,?)`)
   .run(JSON.stringify({requestId:'request-3',turnId:'turn-3'}),JSON.stringify({messageId:'reply-3'}));
  db.prepare("UPDATE conversation_messages SET operationKey='request-final:reply-3',text='Public answer part' WHERE id='reply-3'").run();
  link.run(taskId,'reply-3');
  const after=await read({range:prior.scope!.range});
  assert.deepEqual(after.messages.filter(message=>sourceMessageText(message)==='Public answer part').map(message=>message.id),['reply-3']);
 }finally{f.close();}
});

test('task references retain exact public sources and scoped submission rejects a foreign thread or epoch',async()=>{
 const f=historyFixture(6);try{
  const thread='synthetic-history',db=f.store.db;
  f.store.setMeta('mainAgentId','main:synthetic');
  const {taskId}=f.tasks.createTask({agentId:'main:synthetic',threadId:thread,sourceRequestId:'request-1'},{operationId:'task-reference-test',goal:'Task A',workingDirectory:process.cwd()});
  const reference={taskId,version:1,title:'Task A'};
  const url='https://example.test/note';
  const browser=(source:object)=>({kind:'web',source:{kind:'browser',title:'Note',url,...source},annotations:[{id:'note',element:'p',elementPath:'p',comment:'Referenced excerpt',x:1,y:1}]});
  const update=db.prepare("UPDATE conversation_messages SET quote=? WHERE id='user-1'");
  const write=()=>update.run(JSON.stringify({taskReference:reference,resourceReferences:[browser({requestId:'request-0'}),browser({messageId:'node-0'})]}));
  write();
  updateSyntheticPublicText(f,'node-0','[Note]('+url+')');
  db.prepare("UPDATE conversation_messages SET audience='internal' WHERE id='node-0'").run();
  const bridge=bridgeFixture(f);
  const read=()=>bridge.history!.page({readEpoch:'synthetic-epoch',request:{taskId,around:'user-1'}});
  const refs=async()=>((await read()).messages.find(message=>message.id==='user-1')?.resourceReferences??[]).map(ref=>ref.source.kind);
  assert.deepEqual(await refs(),['browser','browser']);
  const originalPage=await read();
  assert.ok(f.history.revokeMessage(thread,'node-0'));
  const revoked=await read();
  assert.ok(revoked.taskRevision!>originalPage.taskRevision!);
  assert.equal(revoked.taskRevision,(await bridge.history!.state()).taskHistoryRevisions!.common);
  assert.deepEqual(await refs(),['browser']);
  assert.ok(f.history.revokeMessage(thread,'user-0'));
  assert.deepEqual(await refs(),[]);
  const input={requestId:'scoped-submit',text:'合成补充',taskReference:reference};
  await assert.rejects(bridge.submit(input,{threadId:'foreign',readEpoch:'synthetic-epoch'}),/queue_thread_conflict/);
  await assert.rejects(bridge.submit(input,{threadId:thread,readEpoch:'old'}),/history_epoch_changed/);
 }finally{f.close();}
});

test('cross-page request publication filters only matching URLs and preserves legacy link IDs in each scope',async()=>{
 const f=historyFixture(4);try{
  const thread='synthetic-history',db=f.store.db;
  f.store.setMeta('mainAgentId','main:synthetic');
  const taskId=f.tasks.createTask({agentId:'main:synthetic',threadId:thread,sourceRequestId:'request-1'},
   {operationId:'link-transfer-task',goal:'Synthetic task',workingDirectory:process.cwd()}).taskId;
  const setInput=db.prepare("UPDATE conversation_messages SET quote=? WHERE id='user-1'");
  setInput.run(JSON.stringify({taskReference:{taskId,version:1,title:'Synthetic task'}}));
  db.prepare("UPDATE conversation_messages SET text=?,audience='internal' WHERE id='node-1'").run(
   '[Original title](https://EXAMPLE.test:443/shared) · [Unique](https://example.test/unique) · [Last](https://example.test/last)');
  db.prepare("UPDATE conversation_messages SET text=?,operationKey='request-final:reply-1' WHERE id='reply-1'").run(
   '[Published title](https://example.test/shared)');
  db.prepare(`INSERT INTO operations(id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson,responseJson)
   VALUES('request-final:reply-1','host','user-messages','node-1','request_final','synthetic','confirmed',?,?)`)
   .run(JSON.stringify({requestId:'request-1',turnId:'turn-1'}),JSON.stringify({messageId:'reply-1'}));
  updateSyntheticPublicText(f,'node-1','Transferred native body');
  db.prepare("UPDATE conversation_messages SET text=? WHERE id='node-1'").run(
   '[Original title](https://EXAMPLE.test:443/shared) · [Unique](https://example.test/unique) · [Last](https://example.test/last)');
  // A different node that shares the same reply ID keeps its own answer and links.
  const node=f.processes.exact('node-1')!;
  f.history.record('other-node',thread,'[Other original](https://example.test/shared)','completed',null,'internal');
  f.store.setMeta('publicMainNode:v1:other-node',JSON.stringify({...node,id:'other-node',messageId:'other-node',turnIds:['other-turn'],items:[
   {id:'other-turn:answer',turnId:'other-turn',itemId:'answer',kind:'commentary',phase:'final_answer',seq:1,revision:2,text:'Independent native body',completed:true},
  ]}));
  db.prepare("UPDATE operations SET state='accepted' WHERE id='request-final:reply-1'").run();
  const reader=new WebHistoryPages(f.history,f.processes,f.inputs),bridge=bridgeFixture(f);
  const main=()=>reader.read(thread,{around:'node-1',limit:1});
  const unconfirmed=await bridge.history!.page({readEpoch:'synthetic-epoch',request:{taskId,around:'node-1',limit:1}});
  assert.ok(unconfirmed.messages.some(message=>message.finalAnswers?.length));
  db.prepare("UPDATE operations SET state='confirmed' WHERE id='request-final:reply-1'").run();
  const confirmed=await bridge.history!.page({readEpoch:'synthetic-epoch',request:{taskId,around:'node-1',limit:1}});
  assert.ok(confirmed.revision>unconfirmed.revision);
  assert.ok(confirmed.taskRevision!>unconfirmed.taskRevision!);
  assert.ok(confirmed.messages.every(message=>!message.finalAnswers?.length));
  db.prepare("UPDATE operations SET detailsJson=json_set(detailsJson,'$.localImageAnswer',?) WHERE id='request-final:reply-1'")
   .run('![Synthetic image](/tmp/synthetic-image.png)');
  assert.ok(reader.read(thread,{around:'reply-1',limit:1}).messages.some(message=>
   message.finalAnswers?.some(part=>part.id==='reply-1:generated-images')));
  assert.ok((await bridge.history!.state()).taskHistoryRevisions!.common>confirmed.taskRevision!);
  const ids=(messages:readonly {id:string;sources?:{id:string;title:string}[]}[],id:string)=>
   messages.find(row=>row.id===id)?.sources?.map(link=>[link.id,link.title]);
  const unique=[['link-2','Unique'],['link-3','Last']],all=[['link-1','Original title'],...unique];
  assert.deepEqual(main().units,['node-1']);
  assert.deepEqual(ids(main().messages,'node-1'),unique);
  assert.equal(main().messages.find(row=>row.id==='node-1')?.finalAnswers,undefined);
  const other=reader.read(thread,{around:'other-node',limit:1}).messages.find(row=>row.id==='other-node')!;
  assert.deepEqual(ids([other],'other-node'),[['link-1','Other original']]);
  assert.deepEqual(other.finalAnswers?.map(part=>[part.id,part.text,part.revision,part.completed]),[['other-turn:answer','Independent native body',2,true]]);
  assert.equal(sourceMessageText(other),'Independent native body');
  f.history.validateQuotes(thread,{requestId:'other-quote',text:'引用独立答复',quote:{messageId:other.id,itemIds:['other-turn:answer'],text:'Independent native body'}});
  assert.deepEqual(ids(reader.read(thread,{around:'reply-1',limit:1}).messages,'reply-1'),[['link-1','Published title']]);
  const taskPage=()=>bridge.history!.page({readEpoch:'synthetic-epoch',request:{taskId,around:'node-1',limit:1}});
  assert.deepEqual(ids((await taskPage()).messages,'node-1'),unique);
  const {readTaskConversation}=await import('../src/task-conversation.js');
  setInput.run(null);
  // The task provenance layer has verified this process activity. The
  // neighboring formal reply has no separate ownership in this task.
  const activity={key:'activity',target:{taskId,version:1},title:'Synthetic task',icon:'CornerDownRight',origin:{kind:'activity',processId:'node-1',itemId:'activity'},phaseLabel:'Completed',owner:'main'} as const;
  const task=readTaskConversation(db,reader,thread,'synthetic-epoch',{taskId,around:'node-1',limit:1},{
   responses:()=>[],related:rows=>rows.map(row=>({...row,taskSources:[activity]})),message:id=>f.history.message(id),
  });
  assert.deepEqual(ids(task.messages,'node-1'),all);
  assert.equal(f.history.revokeMessage(thread,'reply-1'),true);
  assert.deepEqual(ids(main().messages,'node-1'),all);
  assert.equal(main().messages.find(row=>row.id==='node-1')?.finalAnswers,undefined);
  assert.ok(main().revision>task.revision);
 }finally{f.close();}
});

test('message favorites share the host, follow projected order, and redact revoked rows',async()=>{
 const f=historyFixture(3);try{
  f.store.db.exec("UPDATE conversation_messages SET rowid=-1 WHERE id='user-2'");
  const bridge=bridgeFixture(f),desktop=createWebChat(bridge),paired=createWebChat(bridge);
  const scope={threadId:'synthetic-history',readEpoch:'synthetic-epoch'};
  const status=()=>paired('favorites.status',{...scope,ids:['user-0','node-0','reply-0','other']});
  updateSyntheticPublicText(f,'node-0','持久原生答复');
  const set=(messageId:string,favorite=true)=>desktop('favorites.set',{...scope,messageId,favorite});
  assert.deepEqual(await status(),{'user-0':false,'node-0':false});
  await set('user-2');await set('node-0');await set('user-0');await set('user-0');
  assert.deepEqual(await status(),{'user-0':true,'node-0':true});
  await assert.rejects(set('reply-0'),/favorite_message_unavailable/);
  assert.deepEqual(await set('reply-0',false),await set('other',false));
  await assert.rejects(paired('favorites.page',{...scope,readEpoch:'stale'}),/history_epoch_changed/);
  await assert.rejects(paired('favorites.page',{...scope,threadId:'other'}),/favorite_scope_changed/);
  const list=()=>paired('favorites.page',scope);
  const page=await list() as import('../src/web-contract.js').FavoritePage;
  assert.deepEqual(page.items.map(item=>item.messageId),['user-0','node-0','user-2']);
  assert.equal(page.items[1]?.message?.finalAnswers?.[0]?.text,'持久原生答复');
  assert.ok((await bridge.history!.page({readEpoch:scope.readEpoch,request:{around:'node-0',favoriteOrigin:true}})).messages.some(message=>message.id==='node-0'));
  assert.equal((await bridge.history!.state()).favoriteVisibilityRevision,0);
  f.history.revokeMessage(scope.threadId,'node-0');
  assert.equal((await bridge.history!.state()).favoriteVisibilityRevision,1);
  await assert.rejects(bridge.history!.page({readEpoch:scope.readEpoch,request:{around:'node-0',favoriteOrigin:true}}),/favorite_message_unavailable/);
  assert.deepEqual((await list() as typeof page).items[1],{messageId:'node-0'});
  assert.deepEqual(await status(),{'user-0':true});
  await set('node-0',false);
  f.store.db.prepare('DELETE FROM conversation_messages WHERE id=?').run('user-0');
  assert.equal((await bridge.history!.state()).favoriteVisibilityRevision,2);
  assert.deepEqual((await list() as typeof page).items.map(item=>item.messageId),['user-2']);
  assert.deepEqual(f.store.db.prepare('SELECT messageId FROM conversation_favorites').all().map(row=>row.messageId),['user-2']);
 }finally{f.close();}
});


test('old conversation databases gain an empty favorites table and retain paginated favorites after reopening',async()=>{
 const root=resolve('.codex/scratch/history-message-attachments');
 mkdirSync(root,{recursive:true});
 const directory=mkdtempSync(resolve(root,'favorites-'));
 const path=resolve(directory,'history.sqlite'),scope={threadId:'synthetic-history',readEpoch:'synthetic-epoch'};
 try{
  const old=historyFixture(42,160,false,path);
  old.store.db.exec('DROP TABLE conversation_favorites');
  old.close();
  const upgraded=historyFixture(0,160,false,path);
  try{
   const favorites=bridgeFixture(upgraded).favorites!;
   assert.deepEqual((await favorites.page(scope)).items,[]);
   for(let n=41;n>=0;n--)await favorites.set({...scope,messageId:'user-'+n,favorite:true});
   updateSyntheticPublicText(upgraded,'node-39','同一显示位置的答复');
   await favorites.set({...scope,messageId:'node-39',favorite:true});
  }finally{upgraded.close();}
  const restarted=historyFixture(0,160,false,path);
  try{
   const favorites=bridgeFixture(restarted).favorites!,first=await favorites.page(scope);
   assert.deepEqual(first.items.map(item=>item.messageId),Array.from({length:40},(_,index)=>'user-'+index));
   assert.ok(first.after);
   const second=await favorites.page({...scope,after:first.after});
   assert.deepEqual(second.items.map(item=>item.messageId),['node-39','user-40','user-41']);
   assert.equal(second.after,null);

   updateSyntheticPublicText(restarted,'node-3','与上一页最后一条用户消息同一位置');
   await favorites.set({...scope,messageId:'node-3',favorite:true});
   const chat=createWebChat(bridgeFixture(restarted));
   const latest=await chat('favorites.page',{...scope,before:null}) as typeof first;
   assert.deepEqual(latest.items.map(item=>item.messageId),['node-3',...Array.from({length:36},(_,index)=>'user-'+(index+4)),'node-39','user-40','user-41']);
   assert.equal(latest.after,null);
   assert.equal(latest.before?.messageId,'node-3');
   const older=await chat('favorites.page',{...scope,before:latest.before}) as typeof first;
   assert.deepEqual(older.items.map(item=>item.messageId),['user-0','user-1','user-2','user-3']);
   assert.equal(older.before,null);
   await assert.rejects(chat('favorites.page',{...scope,before:latest.before,after:first.after}),/favorite_request_invalid/);
   await assert.rejects(chat('favorites.page',{...scope,before:{position:0,role:'user',messageId:'user-3'}}),/favorite_request_invalid/);
  }finally{restarted.close();}
 }finally{rmSync(directory,{recursive:true,force:true});}
});

test('favorites redact an independently revoked continuation source',async()=>{
 const f=historyFixture(2),threadId='synthetic-history';try{
  const id='continuation',turnId='continuation-turn';
  f.processes.start({id,threadId,sourceKind:'user',sourceMessageIds:[],messageId:id,replyMessageId:'reply-0'},turnId);
  f.history.record(id,threadId,'','running');
  f.processes.agent(id,{turnId,itemId:'final',phase:'final_answer',text:'独立保留的答复',completed:true});
  f.processes.finish(id,'completed','continuation-ended');
  const scope={threadId,readEpoch:'synthetic-epoch'},bridge=bridgeFixture(f),favorites=bridge.favorites!;
  await favorites.set({...scope,messageId:id,favorite:true});
  const initial=(await favorites.page(scope)).items[0]?.message;
  assert.equal(initial?.sourceMessageId,'user-0');
  assert.match(initial?.sourceLabel??'',/合成问题 0/);
  f.history.revokeMessage(threadId,'user-0');
  const message=(await favorites.page(scope)).items[0]?.message;
  assert.equal(message?.sourceMessageId,undefined);
  assert.equal(message?.sourceLabel,undefined);
  assert.equal(message?.source,undefined);
  assert.equal(message?.finalAnswers?.[0]?.text,'独立保留的答复');
  assert.equal((await bridge.history!.state()).favoriteVisibilityRevision,1);
 }finally{f.close();}
});

test('approval order, legacy pages and exact point reads use the same eligible callbacks',async()=>{
 const f=historyFixture(1);
 try{
  const threadId='synthetic-history',readEpoch='synthetic-epoch';
  const history=bridgeFixture(f).history!;
  const open=(n:number,runId='main-native:synthetic',owner=threadId)=>f.interactions.open({
    runId,threadId:owner,turnId:'synthetic-turn',requestId:n,source:'native',kind:'authorization',
    details:{historyThreadId:owner,approval:{title:'合成操作 '+n,scope:'仅本次'}},
    authority:{sourceRequestId:'request-0',description:'Synthetic operation',nativeApprovals:true},
  },()=>true);
  const worker=open(0,'worker-review'),first=open(1);
  const handoff=(id:string)=>f.interactions.escalate(id,'核对合成操作','需要本人决定');
  const mainOnly=open(2,'worker-internal');
  f.interactions.respond(mainOnly.id,{action:'deny',reason:'内部处理'});
  assert.equal((await mainOnly.response).status,'denied');
  handoff(first.id);
  const later=Array.from({length:81},(_,i)=>open(i+3));
  later.forEach(item=>handoff(item.id));
  handoff(worker.id);
  const foreign=open(85,'main-native:foreign','foreign-thread');
  handoff(foreign.id);
  const state=await history.state();
  assert.deepEqual(state.pendingApprovals?.items.map(item=>item.id),[first.id,...later.map(item=>item.id),worker.id]);
  assert.equal(state.pendingApprovals?.first?.sourceMessageId,'user-0');
  assert.equal(state.pendingApprovals?.first?.id,first.id);
  assert.equal(state.interactions.length,80);
  assert.equal((await history.interactions(0,readEpoch,later.at(-1)!.id)).approval?.id,later.at(-1)!.id);
  assert.equal((await history.interactions(0,readEpoch,worker.id)).approval?.id,worker.id);
  await assert.rejects(history.interactions(0,readEpoch,foreign.id),/interaction_not_live/);
  await assert.rejects(history.interactions(0,readEpoch,mainOnly.id),/interaction_not_live/);
  await assert.rejects(history.interactions(0,'stale-epoch',first.id),/history_epoch_changed/);

  const input={requestId:'synthetic-worker-decision',interactionId:worker.id,text:'拒绝本次操作'};
  f.history.accept(threadId,input,{persist:()=>f.interactions.recordUserDecision(worker.id,
    {action:'deny',reason:'合成决定'},input.requestId,input.text)});
  assert.equal(f.interactions.inspect(worker.id).waitingFor,'main');
  assert.equal((await history.state()).pendingApprovals?.items.some(item=>item.id===worker.id),false);
  await assert.rejects(history.interactions(0,readEpoch,worker.id),/interaction_not_live/);
  const receipt={threadId,readEpoch,requestIds:[input.requestId]};
  assert.deepEqual((await history.receipts({...receipt,interactionId:worker.id})).acceptedRequestIds,[input.requestId]);
  assert.deepEqual((await history.receipts({...receipt,interactionId:first.id})).acceptedRequestIds,[]);
  const completed=async()=>(await history.state()).messages.find(message=>message.interaction?.id===worker.id)?.interaction;
  assert.equal((await completed())?.sourceMessageId,'user-0');
  f.history.record('duplicate-source',threadId,'同一请求的第二条合成消息','completed','request-0');
  f.store.db.prepare("UPDATE conversation_messages SET role='user' WHERE id='duplicate-source'").run();
  assert.equal((await completed())?.sourceMessageId,undefined);
  f.history.revokeMessage(threadId,'duplicate-source');
  assert.equal((await completed())?.sourceMessageId,'user-0');
  f.interactions.expire(first.id);
  assert.equal((await history.state()).pendingApprovals?.first?.id,later[0]!.id);
  f.history.revokeMessage(threadId,'user-0');
  assert.equal((await history.state()).pendingApprovals?.first?.sourceMessageId,undefined);
  assert.equal((await completed())?.sourceMessageId,undefined);
 }finally{f.close();}
});
