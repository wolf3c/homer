import assert from 'node:assert/strict';
import {mcpCall} from './fixtures/host-mcp-call.js';
import {commitSyntheticMessage} from './fixtures/synthetic-message.js';
import test from 'node:test';
import {fixture,until} from './fixtures/worker-chat-host.js';
import {NativeThreadBindings} from '../src/native-thread-bindings.js';

test('Main history search is available to local input and keeps Markdown for channel rendering',async()=>{
 const f=fixture(),observed:string[]=[];
 let linkedId='';
 try{
  f.setScript(async (main,text)=>{
   const socket=main.options.interactionMcp!.args[main.options.interactionMcp!.args.indexOf('main')-1]!;
   async function tool(name:string,args:Record<string,unknown>){
    const itemId='history-test-'+name;
    main.emit('hostMcpToolStarted',{threadId:main.threadId,turnId:main.turnId,itemId,tool:name,arguments:args});
    return mcpCall(socket,name,args,{callId:itemId,'x-codex-turn-metadata':{turn_id:main.turnId}});
   }
   const found=await tool('history_search',{query:'旧对话编译',role:'assistant'});
   if(text.includes('外部请求')){
    observed.push(found.error??'unexpected_success');
    observed.push((await tool('work_inspect',{messageId:linkedId,offset:0})).error??'unexpected_success');
    return {status:'completed',text:'渠道回答'};
   }
   assert.ifError(found.error);
   const [item]=found.result.items;
   linkedId=item.messageId;
   assert.equal((await tool('work_inspect',{messageId:linkedId,offset:0})).result.text,'合成旧对话编译。');
   observed.push('local');
   return {status:'completed',text:'见[原文]('+item.href+')。'};
  });
  await f.app.start();
  f.app.history.record('known-history',f.app.store.meta('mainThread')!,'合成旧对话编译。');
  await f.app.message('本机请求','history-local');
  f.app.submitMessage({requestId:'history-channel',text:'外部请求'},{source:'channel_plugin',persist:()=>{}});
  await f.app.idle();
  assert.deepEqual(observed,['local','tool_scope_denied','tool_scope_denied']);
  assert.equal(linkedId,'known-history');
  const [reply]=f.app.listCommittedMessages({requestId:'history-local'}).items;
  assert.ok(reply&&'text' in reply);assert.equal(reply.text,'见[原文](#homer/v1/message/known-history)。');
  const local=f.app.readCommittedMessage(reply.messageId,{requestId:'history-local'},true);
  assert.ok(local&&'text' in local);assert.equal(local.text,'见[原文](#homer/v1/message/known-history)。');
 }finally{await f.close();}
});

test('scoped catch-up returns all confirmed replies, filters revoked and unrelated rows', async () => {
  const f = fixture();
  try {
    f.setScript(async (_main, text) => {
      if (text === 'multi') {
        const thread=f.app.store.meta('mainThread')!;
        for(const reply of ['First','Second'])commitSyntheticMessage(f.app,thread,reply,[],'channel-multi');
        return {status:'completed',text:'First'};
      }
      return {status:'completed', text:'Normal'};
    });
    await f.app.start();
    await f.app.message('multi', 'channel-multi');
    await f.app.message('other', 'channel-other');
    const page = f.app.listCommittedMessages({requestId:'channel-multi'});
    assert.deepEqual(page.items.map(item => 'text' in item && item.text), ['First', 'Second']);
    assert.deepEqual(f.app.listCommittedMessages({taskId:'other'}).items, []);
    assert.equal(f.app.readCommittedMessage(page.items[0]!.messageId, {requestId:'channel-other'}), undefined);
    f.app.history.revokeMessage(f.app.store.meta('mainThread')!, page.items[0]!.messageId);
    assert.deepEqual(f.app.listCommittedMessages({requestId:'channel-multi'}).items.map(item=>item.messageId), [page.items[1]!.messageId]);
    f.app.store.db.exec('BEGIN IMMEDIATE');
    try { assert.throws(() => f.app.listCommittedMessages({requestId:'channel-multi'}), /committed_read_unavailable/); }
    finally { f.app.store.db.exec('ROLLBACK'); }
  } finally { await f.close(); }
});

test('scoped enumeration continues after a full page without duplicating message IDs', async () => {
  const f=fixture();
  try {
    f.setScript(async ()=>{
      const thread=f.app.store.meta('mainThread')!;
      for(let index=0;index<66;index++)commitSyntheticMessage(f.app,thread,'Part '+index,[],'channel-paged');
      return {status:'completed',text:'Part 0'};
    });
    await f.app.start();
    await f.app.message('multi','channel-paged');
    const scope={requestId:'channel-paged'};
    const first=f.app.listCommittedMessages(scope);
    assert.equal(first.items.length,64);
    assert.notEqual(first.after,null);
    const last=f.app.listCommittedMessages(scope,first.after!);
    assert.equal(last.after,null);
    const items=[...first.items,...last.items];
    assert.equal(new Set(items.map(item=>item.messageId)).size,66);
    assert.deepEqual(items.map(item=>'text' in item&&item.text),Array.from({length:66},(_,index)=>'Part '+index));
  } finally { await f.close(); }
});

test('plugin tools accept a matched live Main call once and inject its real request', async () => {
  const f = fixture();
  try {
    let writes = 0;
    let previous: {callId:string;'x-codex-turn-metadata':{turn_id:string|undefined}}|undefined;
    const name = 'test_subscription';
    f.app.registerMainPluginTool({type:'function', name, description:'Synthetic subscription',
      inputSchema:{type:'object',properties:{taskId:{type:'string'}},required:['taskId'],additionalProperties:false}},
      (_args, {requestId}) => ({requestId, writes: ++writes}));
    f.setScript(async (main,text) => {
      const socket = main.options.interactionMcp!.args[main.options.interactionMcp!.args.indexOf('main')-1]!;
      const args = {taskId:'task-a'}, meta = {callId:'item-a', 'x-codex-turn-metadata':{turn_id:main.turnId}};
      if(text==='later'){
        assert.equal((await mcpCall(socket,name,args,previous)).error,'plugin_tool_scope_denied');
        return {status:'completed',text:'Done'};
      }
      previous=meta;
      assert.equal((await mcpCall(socket,name,args)).error, 'plugin_tool_scope_denied');
      const first = mcpCall(socket,name,args,meta);
      setTimeout(() => main.emit('hostMcpToolStarted',{threadId:main.threadId,turnId:main.turnId,itemId:'item-a',tool:name,arguments:args}), 15);
      assert.deepEqual((await first).result,{requestId:'trusted-input',writes:1});
      assert.equal((await mcpCall(socket,name,args,meta)).error, 'plugin_tool_scope_denied');
      main.emit('hostMcpToolStarted',{threadId:main.threadId,turnId:main.turnId,itemId:'item-b',tool:name,arguments:args});
      assert.equal((await mcpCall(socket,name,{taskId:'task-b'},{...meta,callId:'item-b'})).error, 'plugin_tool_scope_denied');
      return {status:'completed',text:'Done'};
    });
    await f.app.start();
    assert.ok(f.engines[0]!.options.interactionMcp!.catalog!.some(t=>t.name===name));
    await f.app.message('subscribe','trusted-input');
    await f.app.message('later','another-input');
    assert.equal(writes,1);
  } finally { await f.close(); }
});

const address={adapterId:'dingtalk',accountKey:'synthetic',senderKey:'peer',conversationKey:'direct'};
for(const state of ['sent','unknown'] as const)test('settings restart fences channel sends through '+state,async()=>{
 let sends=0,finish!:()=>void;
 const gate=new Promise<void>(resolve=>{finish=resolve;});
 const f=fixture([{id:address.adapterId,async send(){sends++;await gate;return {state};}}]);
 try{
  f.app.config.desktopModelSource='website';
  const channels=f.app.channels!,destinationId=channels.bind(address);
  const request={destinationId,requestId:'test-send',text:'test',isCurrent:()=>true};
  const sending=channels.sendDirect(request);
  const check=(allowed:boolean)=>{
   assert.equal(f.app.settingsRestart(),allowed);
   assert.equal(f.app.settingsRestart(true),allowed);
  };
  check(false); // direct_pending
  await until(()=>sends===1);
  check(false); // sending
  finish();
  const receipt=await sending;
  assert.equal(receipt.state,state);
  check(true);
  await channels.synchronize();
  assert.deepEqual(await channels.sendDirect(request),receipt);
  channels.revokeBinding(destinationId);
  check(true);
  await f.restart(()=>check(true));
  await f.app.channels!.synchronize();
  assert.deepEqual(await f.app.channels!.sendDirect(request),receipt);
  assert.equal(sends,1);
 }finally{finish();await f.close();}
});

for(const source of ['absent','missing','revoked','preparing','ready','lost-before-start'])test('desktop queued channel source '+source,async()=>{
 const f=fixture(source==='absent'?[]:[{id:address.adapterId,async send(){return {state:'sent'};}}],async()=>{
  if(source==='lost-before-start'){
   const peer=f.engines.at(-1)!,turn=peer.turn.bind(peer);
   peer.turn=(text,options)=>{
    f.app.channels!.channelInputState=()=>undefined;
    return turn(text,options);
   };
  }
 });
 try{
  Object.assign(f.app.config,{desktopModelSource:'website',pauseOldDesktopWork:true,desktopResources:{bundleRoot:f.app.config.runtime,manifestSha256:'a'.repeat(64)}});
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!;
  new NativeThreadBindings(f.app.store).publish(threadId,threadId,{nativeId:threadId,provider:'homer',parentNativeId:null},()=>true);
  let probe=false,prepare=false;
  await f.restart(app=>{
   if(source==='absent'||source==='missing')app.inputs.accept({requestId:'missing',text:'external'},{source:'channel_plugin',persist:()=>{}});
   else{
    const channels=app.channels!,binding=channels.bind(address);
    channels.receiveText({...address,eventId:'test',text:'external'});
    if(source==='revoked')channels.revokeBinding(binding);
    if(source==='preparing')channels.channelInputState=()=>'preparing';
   }
   probe=app.settingsRestart();prepare=app.settingsRestart(true);
  });
  await f.app.idle();
  const allowed=source==='ready'||source==='lost-before-start';
  assert.deepEqual([probe,prepare,f.inputs.length],[allowed,allowed,source==='ready'?1:0]);
 }finally{await f.close();}
});
