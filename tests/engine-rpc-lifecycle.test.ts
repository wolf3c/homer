import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { CodexEngine } from '../src/engine.js';
import type { Config } from '../src/config.js';

const config: Config = {
  workspace: resolve('.codex/scratch'), runtime: resolve('.codex/scratch/rpc-lifecycle-tests'),
  codexHome: resolve('.codex/scratch/rpc-lifecycle-tests/home'), nativeCodexHome: resolve('.codex/scratch/rpc-lifecycle-tests/home'),
  codexBin: resolve('tests/fixtures/rpc-lifecycle-app-server.mjs'),
  model: 'silent', requiresOpenaiAuth: false, stopGraceMs: 100,
};
mkdirSync(config.workspace,{recursive:true});
const options = { cwd: config.workspace, readRoots: [], instructions: 'transport only', tools: [] };
function peer(role?:'main'|'worker',patch:Partial<Config>={}) {
  const engine = new CodexEngine({...config,...patch}, { ...options,role,tools:['echo','synthetic'].map(name=>({name,type:'function',description:'fixture',inputSchema:{type:'object'}})) }, async () => ({}));
  const sent: {id:number;method:string;params:any}[] = [];
  engine['send'] = (message: any) => {
    if(message.method==='config/read'&&message.params?.includeLayers)void receive({id:message.id,result:{config:{},layers:[]}});
    else sent.push(message);
  };
  engine.threadId = 'thread';
  const receive = (message: unknown) => engine['receive'](JSON.stringify(message));
  const reply = (index: number, result: unknown = {}) => receive({id: sent[index]!.id, result});
  const event = (method: string, params: any) => receive({method, params: {threadId:'thread', ...params}});
  return {engine, sent, receive, reply, event};
}

function transportPeer(role:'main'|'worker'='worker'){
 const p=peer(role,{desktopModelSource:'codex',pauseOldDesktopWork:true,desktopResources:{bundleRoot:'synthetic',manifestSha256:'0'.repeat(64)}}),child=Object.assign(new EventEmitter(),{stderr:new PassThrough()});
 p.engine.version='0.171.0-alpha.7';p.engine['child']=child as any;
 assert.equal(typeof (p.engine as any).observeTransport,'function','native transport observation must exist');
 (p.engine as any).observeTransport(child);
 const record=(name:string,fields:Record<string,unknown>={},patch:Record<string,unknown>={})=>JSON.stringify({target:'codex_otel.trace_safe',fields:{'app.version':'0.171.0-alpha.7','conversation.id':'thread','event.name':name,...fields},...patch})+'\n';
 return {...p,child,record,async close(){child.stderr.destroy();p.engine['child']=undefined;await p.engine.close();}};
}

test('logical root RPCs address the active native segment without rewriting other thread IDs',async()=>{
 const p=peer('worker');(p.engine as any).nativeThreadId='native-segment';
 try{
  const read=p.engine.request('thread/read',{threadId:'thread',includeTurns:true});read.catch(()=>{});
  assert.equal(p.sent[0]!.params.threadId,'native-segment');
  await p.reply(0,{thread:{id:'native-segment',forkedFromId:'thread',turns:[]}});
  assert.equal((await read).thread.id,'thread');
  const child=p.engine.request('thread/read',{threadId:'native-child'});assert.equal(p.sent[1]!.params.threadId,'native-child');
  await p.reply(1,{thread:{id:'native-child'}});assert.equal((await child).thread.id,'native-child');
 }finally{await p.engine.close();}
});

test('native root events and dynamic calls retain actual identity and project only the live root',async t=>{
 const p=peer('worker');(p.engine as any).nativeThreadId='native-segment';
 const calls:any[]=[];t.mock.method(p.engine,'handleTool',async(call:any)=>{calls.push(call);return {};});
 try{
  const work=p.engine.turn('Synthetic logical continuation');work.catch(()=>{});await flush();await p.reply(0,{turn:{id:'turn'}});await flush();
  await p.receive({id:101,method:'item/tool/call',params:{threadId:'native-segment',turnId:'turn',callId:'call',tool:'echo',arguments:{}}});
  await p.receive({id:102,method:'item/tool/call',params:{threadId:'native-segment',turnId:'turn',callId:'undeclared',tool:'worker_open',arguments:{}}});
  assert.deepEqual(p.sent.at(-1),{id:102,result:{success:false,contentItems:[{type:'inputText',text:'tool_scope_denied'}]}});
  assert.equal(calls.length,1);assert.equal(calls[0].threadId,'thread');assert.equal(calls[0].nativeThreadId,'native-segment');
  await p.event('item/completed',{threadId:'native-segment',turnId:'turn',item:{id:'reply',type:'agentMessage',text:'continued'}});
  await p.event('turn/completed',{threadId:'native-segment',turn:{id:'turn',status:'completed'}});
  assert.equal((await work).text,'continued');
 }finally{await p.engine.close();}
});

for(const role of ['main','worker'] as const)test(role+' projects root approval ownership while preserving native details and child scope',async()=>{
 const p=peer(role);p.engine.nativeThreadId='native-segment';const forwarded:any[]=[];
 p.engine.options.onInteraction=async request=>{forwarded.push(request);return {status:'approved',decision:{action:'approve',reason:'Synthetic exact request'}};};
 try{
  const work=p.engine.turn('Synthetic approval continuation');work.catch(()=>{});await flush();await p.reply(0,{turn:{id:'turn'}});await flush();
  const approval=(id:number,threadId:string,turnId='turn')=>({id,method:'item/commandExecution/requestApproval',params:{threadId,turnId,itemId:'command-'+id,kind:'command',command:'synthetic',cwd:'/synthetic',availableDecisions:['accept','decline']}});
  await p.receive(approval(101,'native-segment'));
  assert.equal(forwarded.length,1);assert.equal(forwarded[0].threadId,'thread');assert.equal(forwarded[0].details.threadId,'native-segment');
  await p.receive(approval(102,'native-child','child-turn'));
  assert.equal(forwarded.length,role==='worker'?2:1);
  if(role==='worker'){assert.equal(forwarded[1].threadId,'native-child');assert.equal(forwarded[1].turnId,'child-turn');assert.equal(forwarded[1].details.threadId,'native-child');}
  await p.receive(approval(103,'thread'));assert.equal(forwarded.length,role==='worker'?2:1,'an ancestor logical ID is not a live native root');
  await p.event('item/completed',{threadId:'thread',turnId:'turn',item:{id:'stale',type:'agentMessage',text:'OLD SEGMENT'}});
  await p.event('turn/completed',{threadId:'native-segment',turn:{id:'turn',status:'completed'}});assert.equal((await work).text,'');
 }finally{await p.engine.close();}
});

test('Worker child effect facts preserve actual IDs and parent ownership without projecting child output',async()=>{
 const p=peer('worker');p.engine.nativeThreadId='native-segment';const effects:any[]=[];
 p.engine.on('nativeWorkerEffect',effect=>effects.push(effect));
 try{
  const work=p.engine.turn('Synthetic child effect');work.catch(()=>{});await flush();await p.reply(0,{turn:{id:'turn'}});await flush();
  const item={id:'child-command',type:'commandExecution',command:'SYNTHETIC_PRIVATE_COMMAND',status:'inProgress'};
  await p.event('item/started',{threadId:'native-child',turnId:'child-turn',item});
  assert.deepEqual(effects,[{nativeId:'native-child',turnId:'child-turn',itemId:'child-command',status:'running',completed:false,ownerNativeId:'native-segment',ownerTurnId:'turn'}]);
  await p.event('item/completed',{threadId:'native-child',turnId:'child-turn',item:{...item,status:'completed',exitCode:0}});
  assert.equal(effects.length,2);assert.equal(effects[1]!.completed,true);assert.equal(effects[1]!.status,'completed');
  await p.event('item/completed',{threadId:'native-child',turnId:'child-turn',item:{id:'child-text',type:'agentMessage',text:'CHILD INTERNAL'}});
  await p.event('item/started',{threadId:'thread',turnId:'turn',item});assert.equal(effects.length,2);
  await p.event('turn/completed',{threadId:'native-segment',turn:{id:'turn',status:'completed'}});assert.equal((await work).text,'');
 }finally{await p.engine.close();}
});

test('Worker drain retains terminal effect metadata while refusing new effect starts',async()=>{
 const p=peer('worker'),effects:any[]=[];p.engine.on('nativeWorkerEffect',effect=>effects.push(effect));
 try{
  const work=p.engine.turn('Synthetic drain');work.catch(()=>{});await flush();await p.reply(0,{turn:{id:'turn'}});await flush();
  const item={id:'draining-command',type:'commandExecution',status:'inProgress'};
  await p.event('item/started',{threadId:'native-child',turnId:'child-turn',item});
  await p.engine.close();await assert.rejects(work,/engine_closed/);
  p.engine['exited']=true;
  await p.event('item/started',{threadId:'native-child',turnId:'child-turn',item:{...item,id:'late-start'}});
  await p.event('item/completed',{threadId:'native-child',turnId:'child-turn',item:{...item,status:'completed',exitCode:0}});
  assert.equal(effects.length,2);assert.equal(effects[1]!.itemId,item.id);assert.equal(effects[1]!.completed,true);assert.equal(effects[1]!.status,'completed');
 }finally{await p.engine.close();}
});

test('native acceptance followed by a failing receipt callback keeps execution fenced',async()=>{
 const p=peer('main');
 try{
  const work=p.engine.turn('Synthetic accepted input',{onStarted:()=>{throw Error('synthetic_receipt_write_failed');}});
  const failure=assert.rejects(work,/synthetic_receipt_write_failed/);
  for(let n=0;n<20&&!p.sent.some(row=>row.method==='turn/start');n++)await new Promise(done=>setImmediate(done));
  const index=p.sent.findIndex(row=>row.method==='turn/start');assert.ok(index>=0);
  await p.reply(index,{turn:{id:'native:accepted',status:'inProgress'}});await failure;
  assert.equal(p.engine.canRestart,false,'a local database failure is not native exit evidence');
  await assert.rejects(p.engine.turn('Do not overlap'),/engine_turn_busy|engine_shutdown_unconfirmed/);
 }finally{await p.engine.close();}
});

function mainPipe() {
  const p=peer('main');
  p.engine.options.nativeTools='main';
  const stdout=new PassThrough();
  const child=Object.assign(new EventEmitter(),{stdout});
  p.engine['child']=child as never;
  stdout.once('end',()=>{p.engine['stdoutEnded']=true;});
  const drained=p.engine['readMain'](p.engine['child']!);
  const frame=(method:string,params:object)=>({method,params:{threadId:'thread',turnId:'turn',...params}});
  const delta=(text:string)=>frame('item/agentMessage/delta',{itemId:'reply',delta:text});
  const ack=()=>({id:p.sent.find(row=>row.method==='turn/start')!.id,result:{turn:{id:'turn'}}});
  const write=(...messages:unknown[])=>stdout.write(messages.map(message=>JSON.stringify(message)+'\n').join(''));
  return {...p,child,stdout,drained,frame,delta,ack,write,async close(){
    stdout.end();
    await drained;
    p.engine['child']=undefined;
    await p.engine.close();
  }};
}

test('main ACK binds once and replays earlier frames across yields before later frames',async()=>{
  const p=mainPipe(),events:string[]=[];
  let approvalStarted!:()=>void, release!:()=>void;
  const approval=new Promise<void>(resolve=>{approvalStarted=resolve;});
  const decision=new Promise<void>(resolve=>{release=resolve;});
  p.engine.options.onInteraction=async()=>{
    events.push('approval');approvalStarted();await decision;
    return {status:'denied',decision:{action:'deny',reason:'Synthetic denial'}};
  };
  p.engine.on('textDelta',({delta})=>events.push(delta));
  p.engine.on('interactionDelivered',()=>events.push('delivered'));
  const turn=observed(p.engine.turn('synthetic',{onStarted:id=>events.push(id)}));
  try{
    await flush();
    const early=Array.from({length:12},(_,index)=>String(index));
    const request={id:81,...p.frame('item/commandExecution/requestApproval',{itemId:'synthetic-cmd',command:'synthetic',cwd:'/synthetic'})};
    p.write(...early.map(p.delta),request,p.ack(),p.delta('later'));
    await approval;
    const stopped=p.engine.interrupt(true);
    assert.deepEqual(events.slice(0,14),['turn',...early,'approval']);
    await flush();
    assert.equal(events.at(-1),'later');
    assert.equal(turn.state(),'pending');
    release();
    await flush();
    // Interrupt invalidates the pending decision. No approval reply may escape.
    assert.equal(p.sent.filter(row=>row.id===81).length,0);
    const interrupt=p.sent.find(row=>row.method==='turn/interrupt')!;
    p.write({id:interrupt.id,result:{}},p.frame('turn/completed',{turn:{id:'turn',status:'interrupted'}}));
    await flush();
    const refresh=p.sent.find(row=>row.method==='thread/backgroundTerminals/list')!;
    p.write({id:refresh.id,result:{data:[]}});
    assert.equal(await stopped,true);
    assert.equal((await turn.result).status,'interrupted');
  }finally{release();await p.close();}
});

test('main stop during a batch preserves the matching sent decision receipt',async()=>{
  const p=mainPipe(),delivered:number[]=[];
  p.engine.options.onInteraction=async()=>({status:'denied',decision:{action:'deny',reason:'Synthetic denial'}});
  p.engine.on('interactionDelivered',id=>delivered.push(id));
  const turn=observed(p.engine.turn('synthetic'));
  try{
    await flush();
    p.write(p.ack(),{id:81,...p.frame('item/commandExecution/requestApproval',{itemId:'synthetic',command:'synthetic',cwd:'/synthetic'})});
    await flush();
    assert.equal(p.sent.filter(row=>row.id===81).length,1);
    let stopping:Promise<boolean>|undefined;
    const interruptStarted=new Promise<void>(resolve=>{
      p.engine.once('textDelta',()=>{setImmediate(()=>{stopping=p.engine.interrupt();resolve();});});
    });
    p.write(...Array.from({length:32},()=>p.delta('x')),
      p.frame('serverRequest/resolved',{requestId:81}),p.frame('serverRequest/resolved',{requestId:81}));
    await interruptStarted;
    assert.ok(stopping);
    assert.deepEqual(delivered,[]);
    const interrupt=p.sent.find(row=>row.method==='turn/interrupt')!;
    p.write({id:interrupt.id,result:{}},p.frame('turn/completed',{turn:{id:'turn',status:'interrupted'}}));
    await stopping;
    await flush();
    const refresh=p.sent.find(row=>row.method==='thread/backgroundTerminals/list')!;
    assert.ok(refresh);
    p.write({id:refresh.id,result:{data:[]}});
    assert.equal((await turn.result).status,'interrupted');
    assert.deepEqual(delivered,[81]);
    assert.equal(p.sent.filter(row=>row.id===81).length,1);
  }finally{await p.close();}
});

for(const fault of ['parse','write','start'] as const)test('main pump truncates the same input chunk after '+fault+' failure',async()=>{
  const p=mainPipe(),committed:string[]=[];
  p.engine.on('textDelta',({delta})=>{if(delta==='failure')throw Error('synthetic write failed');committed.push(delta);});
  const turn=observed(p.engine.turn('synthetic',{onStarted:()=>{if(fault==='start')throw Error('synthetic receipt write failed');}}));
  try{
    await flush();
    p.write(p.ack(),p.delta('first'));
    if(fault==='parse')p.stdout.write('{invalid}\n');
    if(fault==='write')p.write(p.delta('failure'));
    p.write(p.delta('later'),p.frame('turn/completed',{turn:{id:'turn',status:'completed'}}));
    await assert.rejects(turn.result,/engine_invalid_message/);
    await p.drained;
    assert.deepEqual(committed,fault==='start'?[]:['first']);
  }finally{await p.close();}
});

test('main EOF keeps received ACK, delivery and terminal facts and drops an incomplete suffix',async()=>{
  const p=mainPipe(),delivered:number[]=[];
  p.engine.options.onInteraction=async()=>({status:'denied',decision:{action:'deny',reason:'Synthetic denial'}});
  p.engine.on('interactionDelivered',id=>delivered.push(id));
  const turn=observed(p.engine.turn('synthetic'));
  try{
    await flush();
    const request={id:81,...p.frame('item/commandExecution/requestApproval',{itemId:'synthetic-cmd',command:'synthetic',cwd:'/synthetic'})};
    p.write(p.ack(),request);
    await flush();
    assert.equal(p.sent.filter(row=>row.id===81).length,1);
    const rpc=observed(p.engine.request('thread/read',{}));
    const id=p.sent.at(-1)!.id;
    const later=Array.from({length:25},()=>p.delta('界'));
    // Simulate the child exit event before the reader drains this input.
    p.engine['exited']=true;
    assert.equal(await p.engine.interrupt(),false);
    p.write(...later,{id,result:{received:true}},p.frame('serverRequest/resolved',{requestId:81}),{...request,id:82},
      p.frame('turn/completed',{turn:{id:'turn',status:'completed',itemsView:'full',items:[{id:'reply',type:'agentMessage',phase:'final_answer',text:'complete'}]}}));
    p.stdout.end(JSON.stringify(p.delta('incomplete')));
    assert.deepEqual(await rpc.result,{received:true});
    await p.drained;
    assert.equal((await turn.result).text,'complete');
    assert.deepEqual(delivered,[81]);
    assert.equal(p.sent.filter(row=>row.id===82).length,0);
    assert.equal(p.engine.available,false);
  }finally{await p.close();}
});

test('main EOF keeps native RPC and terminal errors while optional diagnosis is pending',async t=>{
  const p=mainPipe();
  let release!:(error:Error)=>void;
  const diagnosis=new Promise<Error>(resolve=>{release=resolve;});
  const classify=t.mock.method(p.engine as any,'modelError',()=>diagnosis);
  const turn=observed(p.engine.turn('synthetic'));
  try{
    await flush();
    p.write(p.ack());
    await flush();
    const receipt=observed(p.engine.request('plugin/install',{}));
    const error={message:'HTTP 429 synthetic rate limit'};
    p.write({id:p.sent.at(-1)!.id,error},p.frame('turn/completed',{turn:{id:'turn',status:'failed',error}}));
    await flush();
    assert.equal(classify.mock.callCount(),2);
    p.stdout.end();
    await p.drained;
    assert.equal((await turn.result).errorCode,'engine_rate_limited');
    await assert.rejects(receipt.result,/^Error: engine_rate_limited$/);
  }finally{release(Error('unexpected_late_diagnosis'));await p.close();}
});

for(const limit of ['partial line','normal frame','early count','early bytes'] as const)test('main pump bounds '+limit,async()=>{
  const p=mainPipe();
  const turn=observed(p.engine.turn('synthetic'));
  try{
    await flush();
    if(limit==='early count'){
      for(let index=0;index<257;index++)p.write(p.delta('early'));
    }else if(limit==='early bytes'){
      const frame=p.delta('x'.repeat(1024*1024));
      for(let index=0;index<32;index++){
        if(!p.stdout.write(JSON.stringify(frame)+'\n'))await once(p.stdout,'drain');
      }
    }else{
      if(limit==='normal frame')p.write(p.ack(),p.delta('x'.repeat(2*1024*1024)));
      else p.stdout.write(Buffer.alloc(32*1024*1024+2,120));
    }
    await assert.rejects(turn.result,/engine_invalid_message/);
    await p.drained;
  }finally{await p.close();}
});

test('main receives a permitted large catalog frame with split UTF-8 and CRLF',async()=>{
  const p=mainPipe();
  try{
    const rpc=p.engine.request('plugin/list',{});
    const body='界'.repeat(750_000);
    const reply=Buffer.from(JSON.stringify({id:p.sent[0]!.id,result:{body}})+'\r\n');
    const split=reply.indexOf(Buffer.from('界'))+1;
    p.stdout.write(reply.subarray(0,split));
    await flush();
    p.stdout.end(reply.subarray(split));
    assert.equal((await rpc).body,body);
    await p.drained;
  }finally{await p.close();}
});

test('main stops dispatching a retired child at the next batch boundary',async()=>{
  const p=mainPipe(),received:string[]=[];
  const turn=observed(p.engine.turn('synthetic'));
  let swapped!:()=>void;
  const replacement=new Promise<void>(resolve=>{swapped=resolve;});
  p.engine.on('textDelta',({delta})=>{
    received.push(delta);
    if(received.length===1)setImmediate(()=>{
      p.engine['child']=new EventEmitter() as never;
      swapped();
    });
  });
  try{
    await flush();
    p.write(p.ack(),...Array.from({length:40},(_,i)=>p.delta(String(i))));
    await replacement;
    await p.drained;
    assert.deepEqual(received,Array.from({length:received.length},(_,i)=>String(i)));
    assert.ok(received.length<=8);
    assert.equal(turn.state(),'pending');
    assert.equal(p.engine.available,true);
  }finally{await p.close();}
});

test('native JSON transport facts exclude warmup, HTTP fallback and other threads',async()=>{
 const p=transportPeer(),successes:unknown[]=[],changes:unknown[]=[];
 p.engine.on('webSocketSucceeded',value=>successes.push(value));p.engine.on('modelTransport',value=>changes.push(value));
 try{
  for(const fields of [{'conversation.id':'child-thread'},...['0.163.0','0.171.0','0.171.0-alpha.6'].map(version=>({'app.version':version}))])p.child.stderr.write(p.record('codex.websocket_request',{success:'true',...fields}));
  p.child.stderr.write(p.record('codex.websocket_request',{success:'true'},{target:'untrusted_tool'}));
  p.child.stderr.write(p.record('other',{message:p.record('codex.websocket_request',{success:'true'})}));
  assert.equal((p.engine as any).modelTransport,undefined);
  p.child.stderr.write(p.record('codex.api_request',{endpoint:'/models'}));assert.equal(changes.length,0);
  p.child.stderr.write(p.record('codex.websocket_request',{success:'false'}));assert.equal(changes.length,0);
  p.child.stderr.write(p.record('codex.websocket_request',{success:'true'}));assert.equal((p.engine as any).modelTransport,'websocket');
  p.child.stderr.write(p.record('codex.sse_event',{'event.kind':'response.completed',output_token_count:'0'}));assert.equal(successes.length,0);
  p.child.stderr.write(p.record('codex.api_request',{endpoint:'/responses'}));assert.equal((p.engine as any).modelTransport,'http');
  p.child.stderr.write(p.record('codex.sse_event',{'event.kind':'response.completed',output_token_count:'3'}));assert.equal(successes.length,0,'a WS send followed by HTTP completion is not WS success');
  p.child.stderr.write(p.record('codex.websocket_request',{success:'true'}));
  p.child.stderr.write(p.record('codex.sse_event',{'event.kind':'response.completed',output_token_count:'3','error.message':'synthetic'}));assert.equal(successes.length,0);
  p.child.stderr.write(p.record('codex.sse_event',{'event.kind':'response.completed',output_token_count:'3'}));
  p.child.stderr.write(p.record('codex.sse_event',{'event.kind':'response.completed',output_token_count:'4'}));assert.equal(successes.length,1,'one signal per Worker process');
 }finally{await p.close();}
});

test('Main reports foreground HTTP without treating background compaction as a downgrade',async()=>{
 const p=transportPeer('main'),changes:unknown[]=[];
 p.engine.on('modelTransport',value=>changes.push(value));
 try{
  p.child.stderr.write(p.record('codex.websocket_request',{success:'true'}));
  p.child.stderr.write(p.record('codex.api_request',{endpoint:'/responses'},{spans:[{name:'model_client.stream_responses_api'}]}));
  assert.deepEqual(changes,['websocket']);
  p.child.stderr.write(p.record('codex.api_request',{endpoint:'/responses'},{spans:[{name:'stream_request'}]}));
  assert.deepEqual(changes,['websocket','http']);
 }finally{await p.close();}
});

test('native JSON observation bounds whole lines, preserves fragments and ignores a retired child',async()=>{
 const p=transportPeer();let successes=0;p.engine.on('webSocketSucceeded',()=>successes++);
 try{
  p.child.stderr.write('{bad json}\n');
  const ws=p.record('codex.websocket_request',{success:'true'}),complete=p.record('codex.sse_event',{'event.kind':'response.completed',output_token_count:'1'});
  p.child.stderr.write('x'.repeat(65537)+ws);assert.equal((p.engine as any).modelTransport,undefined);
  const bytes=Buffer.from(ws);p.child.stderr.write(bytes.subarray(0,17));assert.equal((p.engine as any).modelTransport,undefined);p.child.stderr.write(bytes.subarray(17));
  p.child.stderr.write(complete);assert.equal(successes,1);
  const replacement=Object.assign(new EventEmitter(),{stderr:new PassThrough()});p.engine['child']=replacement as any;(p.engine as any).observeTransport(replacement);
  assert.equal((p.engine as any).modelTransport,undefined);p.child.stderr.write(ws+complete);assert.equal(successes,1);
  replacement.stderr.write(ws+complete);assert.equal(successes,2);replacement.stderr.destroy();
 }finally{await p.close();}
});

test('restart readiness waits for preparations, requests and late deduplicated tool responses',async t=>{
 const p=peer('main');p.engine.resumable=true;
 assert.equal((p.engine as any).canRestart,true);
 let release!:()=>void,tools=0;t.mock.method(p.engine,'handleTool',async()=>{tools++;await new Promise<void>(r=>release=r);return {};});
 try{
  const rpc=p.engine.request('fixture/read',{});assert.equal((p.engine as any).canRestart,false);await p.reply(0);await rpc;assert.equal((p.engine as any).canRestart,true);
  p.engine['preparation']={};assert.equal((p.engine as any).canRestart,false);p.engine['preparation']=undefined;
  const work=p.engine.turn('synthetic');await flush();await p.reply(1,{turn:{id:'turn'}});await flush();
  const call={id:101,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'same-tool',tool:'synthetic',arguments:{}}};
  const first=p.receive(call),duplicate=p.receive({...call,id:102});await flush();assert.equal(tools,1);
  await p.event('turn/completed',{turn:{id:'turn',status:'completed'}});await work;
  assert.equal((p.engine as any).canRestart,false,'terminal must not release live host callbacks');
  release();await Promise.all([first,duplicate]);assert.equal((p.engine as any).canRestart,true);assert.equal(tools,1);
  assert.equal(p.sent.filter(message=>[101,102].includes(message.id)).length,2);
 }finally{release?.();await p.engine.close();}
});

test('WS support follows effective provider configuration and never the current fallback state',async()=>{
 const p=peer('main',{desktopModelSource:'codex',pauseOldDesktopWork:true,desktopResources:{bundleRoot:'synthetic',manifestSha256:'0'.repeat(64)}});
 try{
  assert.equal((p.engine as any).supportsWebSocket,false);
  const first=p.engine.request('config/read',{});await p.reply(0,{config:{model_provider:'openai'}});await first;assert.equal((p.engine as any).supportsWebSocket,true);
  const disabled=p.engine.request('config/read',{});await p.reply(1,{config:{model_provider:'openai',model_providers:{openai:{supports_websockets:false}}}});await disabled;assert.equal((p.engine as any).supportsWebSocket,false);
  const website=p.engine.request('config/read',{});await p.reply(2,{config:{model_provider:'homer',model_providers:{homer:{supports_websockets:true}}}});await website;assert.equal((p.engine as any).supportsWebSocket,false,'only the approved ChatGPT source participates');
 }finally{await p.engine.close();}
});

test('a broken diagnostic subscriber cannot fail transport startup',async()=>{
 const p=transportPeer();p.engine.on('modelTransport',()=>{throw Error('synthetic_observer_failure');});
 const next=Object.assign(new EventEmitter(),{stderr:new PassThrough()});p.engine['child']=next as any;
 try{assert.doesNotThrow(()=>(p.engine as any).observeTransport(next));next.stderr.write(p.record('codex.api_request',{endpoint:'/responses'}));assert.equal((p.engine as any).modelTransport,'http');}
 finally{next.stderr.destroy();await p.close();}
});

for(const role of ['main','worker'] as const)test(role+' resolves ambiguous website auth using the exact engine credential before terminal persistence',async t=>{
 const key='HOMER_TEST_FAILURE_TOKEN',previous=process.env[key];process.env[key]='synthetic-active';
 const p=peer(role,{desktopModelSource:'website',baseUrl:'https://gateway.example.invalid/v1',keyEnv:key});
 process.env[key]='synthetic-replacement';
 let calls=0;const terminals:any[]=[];p.engine.on('nativeCompleted',v=>terminals.push(v));
 t.mock.method(globalThis,'fetch',async(url:RequestInfo|URL,init?:RequestInit)=>{calls++;assert.equal(String(url),'https://gateway.example.invalid/api/usage/token/');assert.equal(new Headers(init?.headers).get('Authorization'),'Bearer synthetic-active');return Response.json({code:true,data:{total_available:0,total_used:0,unlimited_quota:false,expires_at:0}});});
 try{
  const rpc=observed(p.engine.request('config/read',{}));await p.receive({id:p.sent[0]!.id,error:{message:'HTTP 401 Unauthorized: invalid token'}});await assert.rejects(rpc.result,/^Error: engine_quota_insufficient$/);
  const turn=p.engine.turn('synthetic'); await flush();await p.reply(1,{turn:{id:'turn'}});await flush();
  await p.event('turn/completed',{turn:{id:'turn',status:'failed',error:{message:'HTTP 401 Unauthorized: invalid token'}}});
  assert.equal((await turn).errorCode,'engine_quota_insufficient');assert.equal(terminals[0].result.errorCode,'engine_quota_insufficient');assert.equal(calls,2);assert.deepEqual(p.sent.map(x=>x.method),['config/read','turn/start']);
 }finally{await p.engine.close();if(previous===undefined)delete process.env[key];else process.env[key]=previous;}
});

test('website quota diagnosis cannot outlive closure or overwrite a replacement turn',async t=>{
 const key='HOMER_TEST_FAILURE_TOKEN',previous=process.env[key];process.env[key]='synthetic-active';
 const p=peer('main',{desktopModelSource:'website',baseUrl:'https://gateway.example.invalid/v1',keyEnv:key});
 let release!:(v:Response)=>void,entered!:()=>void;const started=new Promise<void>(r=>{entered=r;});let calls=0;
 t.mock.method(globalThis,'fetch',async()=>{calls++;entered();return new Promise<Response>(r=>{release=r;});});
 const terminals:any[]=[],nativeEnds:any[]=[];p.engine.on('nativeCompleted',v=>terminals.push(v));p.engine.on('turnTerminal',v=>nativeEnds.push(v));
 try{
  const turn=observed(p.engine.turn('synthetic')); await flush();await p.reply(0,{turn:{id:'turn'}});await flush();
  const event=p.event('turn/completed',{turn:{id:'turn',status:'failed',error:{message:'401 unauthorized'}}});await started;
  assert.equal(nativeEnds.length,1,'quota verification must not delay native terminal timing evidence');
  await p.event('turn/completed',{turn:{id:'turn',status:'failed',error:{message:'401 unauthorized'}}});assert.equal(calls,1);
  await p.engine.close();await assert.rejects(turn.result,/engine_closed/);release(Response.json({code:true,data:{total_available:0,total_used:0,unlimited_quota:false,expires_at:0}}));await event;assert.deepEqual(terminals,[]);
 }finally{await p.engine.close();if(previous===undefined)delete process.env[key];else process.env[key]=previous;}
});

test('failed compaction verifies quota once and ignores a late successful item',async t=>{
 const key='HOMER_TEST_FAILURE_TOKEN',previous=process.env[key];process.env[key]='synthetic-active';
 const p=peer('main',{desktopModelSource:'website',baseUrl:'https://gateway.example.invalid/v1',keyEnv:key});
 let entered!:()=>void;const started=new Promise<void>(r=>{entered=r;});const releases:((v:Response)=>void)[]=[];
 t.mock.method(globalThis,'fetch',async()=>new Promise<Response>(resolve=>{releases.push(resolve);entered();}));
 let first:Promise<void>|undefined,duplicate:Promise<void>|undefined;
 try{
  const work=observed(p.engine.compact());await p.reply(0);await p.event('turn/started',{turn:{id:'compact'}});
  await p.event('item/started',{turnId:'compact',item:{id:'compact-item',type:'contextCompaction'}});
  const terminal={turn:{id:'compact',status:'failed',error:{message:'401 unauthorized'}}};
  first=p.event('turn/completed',terminal);await started;duplicate=p.event('turn/completed',terminal);
  await p.event('item/completed',{turnId:'compact',item:{id:'compact-item',type:'contextCompaction'}});await flush();
  assert.equal(releases.length,1,'one verification for a duplicate compaction terminal');assert.equal(work.state(),'pending','late item cannot turn failure into success');
  for(const release of releases)release(Response.json({code:true,data:{total_available:0,total_used:0,unlimited_quota:false,expires_at:0}}));
  await Promise.all([first,duplicate]);await assert.rejects(work.result,/engine_quota_insufficient/);assert.equal(p.sent.length,1);
 }finally{for(const release of releases)release(Response.json({code:true,data:{total_available:0,total_used:0,unlimited_quota:false,expires_at:0}}));await Promise.all([first,duplicate]);await p.engine.close();if(previous===undefined)delete process.env[key];else process.env[key]=previous;}
});

for(const role of ['main','worker'] as const)test(role+' freezes terminal work while quota verification is pending',async t=>{
 const key='HOMER_TEST_FAILURE_TOKEN',previous=process.env[key];process.env[key]='synthetic-active';
 const p=peer(role,{desktopModelSource:'website',baseUrl:'https://gateway.example.invalid/v1',keyEnv:key});p.engine.options.nativeTools=role;p.engine['refreshBackground']=async()=>{};
 let tools=0,interactions=0,release!:(v:Response)=>void,entered!:()=>void;
 const started=new Promise<void>(resolve=>{entered=resolve;}),processes:any[]=[],messages:any[]=[];
 p.engine.on('nativeProcess',value=>processes.push(value));p.engine.on('agentMessage',value=>messages.push(value));
 t.mock.method(p.engine,'handleTool',async()=>{tools++;return {};});
 p.engine.options.onInteraction=async()=>{interactions++;return {status:'denied',decision:{action:'deny',reason:'synthetic'}};};
 t.mock.method(globalThis,'fetch',async()=>{entered();return new Promise<Response>(resolve=>{release=resolve;});});
 let terminal:Promise<void>|undefined;
 try{
  const work=observed(p.engine.turn('synthetic')); await flush();await p.reply(0,{turn:{id:'turn'}});await flush();
  terminal=p.event('turn/completed',{turn:{id:'turn',status:'failed',error:{message:'401 unauthorized'},itemsView:'full',items:[{type:'agentMessage',id:'final',phase:'final_answer',text:'Terminal snapshot'}]}});await started;
  await p.event('item/completed',{turnId:'turn',item:{id:'late',type:'agentMessage',phase:'final_answer',text:'After-terminal text'}});
  await p.receive({id:99,method:'item/tool/call',params:{threadId:'thread',turnId:'turn',callId:'late-tool',tool:'synthetic',arguments:{}}});
  await p.receive({id:100,method:'item/commandExecution/requestApproval',params:{threadId:'thread',turnId:'turn',itemId:'late-approval',kind:'command',command:'synthetic',cwd:'/synthetic',availableDecisions:['accept','decline']}});
  await p.event('item/completed',{turnId:'turn',item:{id:'retained',type:'fileChange',status:'completed',changes:[]}});
  const steer=observed(p.engine.steer('turn','synthetic'));await flush();
  assert.equal(tools,0);assert.equal(interactions,0);assert.equal(p.sent.filter(item=>item.method==='turn/steer').length,0);
  await assert.rejects(steer.result,/engine_steer_not_applicable/);assert.equal(await p.engine.interrupt(),true);
  assert.deepEqual(processes.map(item=>item.itemId),role==='worker'?['retained']:[]);
  assert.deepEqual(messages.map(item=>item.text),['Terminal snapshot']);
  release(Response.json({code:true,data:{total_available:0,total_used:0,unlimited_quota:false,expires_at:0}}));await terminal;
  assert.equal((await work.result).text,'Terminal snapshot');assert.deepEqual(p.sent.filter(item=>item.method).map(item=>item.method),['turn/start']);
 }finally{release?.(Response.json({code:true,data:{total_available:0,total_used:0,unlimited_quota:false,expires_at:0}}));await terminal;await p.engine.close();if(previous===undefined)delete process.env[key];else process.env[key]=previous;}
});

for(const [source,body,expected,queries]of [
 ['website',{code:true,data:{total_available:20,total_used:0,unlimited_quota:false,expires_at:0}},'engine_authentication_failed',1],
 ['website',{code:true,data:{total_available:0,total_used:0,unlimited_quota:false,expires_at:1}},'engine_authentication_failed',1],
 ['website',null,'engine_account_status_unconfirmed',1],
 ['codex',null,'engine_authentication_failed',0],
] as const)test('model terminal classification keeps '+source+' failure evidence: '+expected+' / '+String(body?.data?.expires_at),async t=>{
 const key='HOMER_TEST_FAILURE_TOKEN',previous=process.env[key];process.env[key]='synthetic-active';
 const p=peer('main',{desktopModelSource:source,...(source==='codex'?{pauseOldDesktopWork:true,desktopResources:{bundleRoot:'synthetic',manifestSha256:'0'.repeat(64)}}:{}),baseUrl:'https://gateway.example.invalid/v1',keyEnv:key});let calls=0;
 t.mock.method(globalThis,'fetch',async()=>{calls++;if(body===null)throw Error('PRIVATE_DIAGNOSTICS');return Response.json(body);});
 try{const work=p.engine.turn('synthetic'); await flush();await p.reply(0,{turn:{id:'turn'}});await flush();await p.event('turn/completed',{turn:{id:'turn',status:'failed',error:{message:'401 unauthorized'}}});assert.equal((await work).errorCode,expected);assert.equal(calls,queries);}finally{await p.engine.close();if(previous===undefined)delete process.env[key];else process.env[key]=previous;}
});

test('explicit quota failure avoids a supplementary website query',async t=>{
 const key='HOMER_TEST_FAILURE_TOKEN',previous=process.env[key];process.env[key]='synthetic-active';
 const p=peer('main',{desktopModelSource:'website',baseUrl:'https://gateway.example.invalid/v1',keyEnv:key});
 t.mock.method(globalThis,'fetch',async()=>assert.fail('explicit quota must not query or replay'));
 try{const work=p.engine.turn('synthetic'); await flush();await p.reply(0,{turn:{id:'turn'}});await flush();await p.event('turn/completed',{turn:{id:'turn',status:'failed',error:{message:'401 Unauthorized insufficient_quota'}}});assert.equal((await work).errorCode,'engine_quota_insufficient');assert.equal(p.sent.length,1);}finally{await p.engine.close();if(previous===undefined)delete process.env[key];else process.env[key]=previous;}
});

test('successful website turns add no account request',async t=>{
 const key='HOMER_TEST_FAILURE_TOKEN',previous=process.env[key];process.env[key]='synthetic-active';
 const p=peer('main',{desktopModelSource:'website',baseUrl:'https://gateway.example.invalid/v1',keyEnv:key});
 t.mock.method(globalThis,'fetch',async()=>assert.fail('successful turns must not query account status'));
 try{const work=p.engine.turn('synthetic'); await flush();await p.reply(0,{turn:{id:'turn'}});await flush();await p.event('turn/completed',{turn:{id:'turn',status:'completed'}});assert.equal((await work).status,'completed');assert.equal(p.sent.length,1);}finally{await p.engine.close();if(previous===undefined)delete process.env[key];else process.env[key]=previous;}
});

for(const status of ['completed','failed'])test('Worker '+status+' returns public items before an unrelated background refresh',async()=>{
 const p=peer('worker');let release!:()=>void;
 p.engine['refreshBackground']=()=>new Promise<void>(resolve=>{release=resolve;});
 const work=p.engine.turn('Synthetic return');await flush();
 await p.reply(0,{turn:{id:'turn',status:'inProgress'}});await flush();
 await p.event('item/completed',{turnId:'turn',item:{type:'agentMessage',id:'comment',phase:'commentary',text:'Checking synthetic input'}});
 const final={type:'agentMessage',id:'final',phase:'final_answer',text:'Checked; date remains unknown'};
 await p.event('item/completed',{turnId:'turn',item:final});
 await p.event('item/completed',{threadId:'unrelated',turnId:'turn',item:{...final,id:'wrong-thread'}});
 const summaryOnly={...final,id:'summary-only',text:'The staged file contains the evidence'};
 const terminal=p.event('turn/completed',{turn:{id:'turn',status,itemsView:'full',items:[final,summaryOnly],...(status==='failed'?{error:{message:'synthetic transport error'}}:{})}});
 const result=await work;
 assert.equal(result.status,status);assert.equal(result.messages!.length,3);
 assert.deepEqual(result.messages!.filter(m=>m.phase==='final_answer').map(m=>m.text),[final.text,summaryOnly.text]);
 release();await terminal;await p.engine.close();
});
const flush=()=>new Promise<void>(resolve=>setImmediate(resolve));
function observed<T>(work: Promise<T>) {
  let state = 'pending';
  const result = work.then(value => { state='resolved'; return value; }, error => {state='rejected'; throw error;});
  result.catch(() => {});
  return {result, state: () => state};
}

for(const role of ['main','worker'] as const)for(const [message,code] of [
 ['HTTP 403 Forbidden: token quota is not enough, token remain quota: 1, need quota: 10; PRIVATE_PROVIDER_DETAILS','engine_quota_insufficient'],
 ['HTTP 429: {"error":{"code":"insufficient_quota"}}','engine_quota_insufficient'],
 ['HTTP 401 Unauthorized: {"error":{"code":"insufficient_quota"}}','engine_quota_insufficient'],
 ['HTTP 403 Forbidden: token quota is not enough, token remain quota: 401.000000','engine_quota_insufficient'],
 ['quota cache read failed: available 429.000000','engine_rpc_failed'],
 ['Insufficient credits','engine_quota_insufficient'],
 ['当前余额不足','engine_quota_insufficient'],
 ['429 Too Many Requests','engine_rate_limited'],
 ['Rate limit reached for tokens per minute','engine_rate_limited'],
 ['quota cache read failed: PRIVATE_PROVIDER_DETAILS','engine_rpc_failed'],
 ['401 unauthorized','engine_authentication_failed'],
] as const)test(role+' classifies native failures without exposing diagnostics or replaying: '+code+' / '+message.slice(0,20),async()=>{
 const p=peer(role);
 try{
  const rpc=observed(p.engine.request('config/read',{}));
  await p.receive({id:p.sent[0]!.id,error:{message}});
  await assert.rejects(rpc.result,error=>error instanceof Error&&error.message===code);
  const turn=p.engine.turn('synthetic'); await flush();await p.reply(1,{turn:{id:'turn'}});await flush();
  await p.event('turn/completed',{turn:{id:'turn',status:'failed',error:{message}}});
  assert.equal((await turn).errorCode,code);
  assert.deepEqual(p.sent.map(x=>x.method),['config/read','turn/start']);
 }finally{await p.engine.close();}
});

test('Worker close sends EOF before bounded fallback and confirms only actual exit',async t=>{
 t.mock.timers.enable({apis:['setTimeout']});
 const p=peer('worker'),events:string[]=[],child=new EventEmitter() as any;
 p.engine.pid=9999999;
 t.mock.method(process,'kill',(pid:number,signal?:string|number)=>{assert.equal(pid,-9999999);events.push(String(signal));return true;});
 child.stdin={end(){events.push('EOF');}};p.engine['child']=child;
 const close=p.engine.close();assert.deepEqual(events,['EOF']);
 t.mock.timers.tick(45000);await flush();assert.equal(child.listenerCount('exit'),1);
 t.mock.timers.tick(1000);await flush();t.mock.timers.tick(config.stopGraceMs);await flush();t.mock.timers.tick(1000);
 assert.deepEqual(events,['EOF','SIGTERM','SIGKILL']);
 assert.equal(await close,false);assert.equal(child.listenerCount('exit'),0);
});
if(process.platform!=='win32')for(const groupAlive of [false,true])test('Worker EOF confirms only an empty process group: child remains='+groupAlive,async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date'],now:0});
 const p=peer('worker'),child=new EventEmitter() as any;
 p.engine.pid=9999999;
 t.mock.method(process,'kill',(pid:number,signal?:string|number)=>{
  assert.equal(signal,0);
  if(pid===-p.engine.pid!&&groupAlive)return true;
  throw Object.assign(Error('no process'),{code:'ESRCH'});
 });
 child.stdin={end(){queueMicrotask(()=>{p.engine['exited']=true;child.emit('exit',0);});}};
 p.engine['child']=child;const close=observed(p.engine.close());await flush();
 if(groupAlive){assert.equal(close.state(),'pending');t.mock.timers.tick(config.stopGraceMs);await flush();}
 assert.equal(await close.result,!groupAlive);assert.equal(p.engine.available,false);
});

if(process.platform!=='win32')test('Worker EOF rechecks a draining process group within stopGraceMs',async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date'],now:0});
 const p=peer('worker'),child=new EventEmitter() as any;let groupAlive=true,groupChecks=0;
 p.engine.pid=9999999;
 t.mock.method(process,'kill',(pid:number,signal?:string|number)=>{
  assert.equal(signal,0,'an exited leader must never trigger a signal against a reused PID');
  assert.ok(pid===p.engine.pid||pid===-p.engine.pid!);
  if(pid===-p.engine.pid!){groupChecks++;if(groupAlive)return true;}
  throw Object.assign(Error('no process'),{code:'ESRCH'});
 });
 child.stdin={end(){queueMicrotask(()=>{p.engine['exited']=true;child.emit('exit',0);});}};
 p.engine['child']=child;const close=observed(p.engine.close());await flush();
 assert.equal(groupChecks,1);assert.equal(close.state(),'pending');
 setTimeout(()=>{groupAlive=false;},config.stopGraceMs/2);
 t.mock.timers.tick(config.stopGraceMs);await flush();
 assert.equal(await close.result,true);assert.ok(groupChecks>1);assert.equal(p.engine.available,false);
});

if(process.platform!=='win32')for(const failure of ['EPERM','EIO','reused-leader'])test('Worker close keeps an unconfirmed owner fenced: '+failure,async t=>{
 t.mock.timers.enable({apis:['setTimeout','Date'],now:0});
 const p=peer('worker');p.engine.pid=9999999;p.engine['child']=new EventEmitter() as any;p.engine['exited']=true;
 t.mock.method(process,'kill',(pid:number,signal?:string|number)=>{
  assert.equal(signal,0,'unknown ownership permits probes only');
  assert.ok(pid===p.engine.pid||pid===-p.engine.pid!);
  if(pid===p.engine.pid&&failure==='reused-leader')return true;
  throw Object.assign(Error('unconfirmed'),{code:pid===p.engine.pid?'ESRCH':failure});
 });
 const close=observed(p.engine.close());await flush();assert.equal(close.state(),'pending');
 t.mock.timers.tick(config.stopGraceMs);await flush();assert.equal(await close.result,false);
});

if(process.platform!=='win32')for(const pid of [undefined,0,1,-1,1.5,NaN])test('Worker close cannot confirm an invalid PID: '+String(pid),async t=>{
 const p=peer('worker');p.engine.pid=pid;p.engine['child']=new EventEmitter() as any;p.engine['exited']=true;
 t.mock.method(process,'kill',()=>assert.fail('invalid PID must never be probed or signalled'));
 assert.equal(await p.engine.close(),false);
});

test('a terminal checkpoint failure rejects the turn instead of leaving its caller waiting',async()=>{
 const p=peer('worker'),work=observed(p.engine.turn('Synthetic terminal checkpoint'));
 try{
  await flush();await p.reply(0,{turn:{id:'turn',status:'inProgress'}});await flush();
  p.engine.on('nativeCompleted',()=>{throw Error('synthetic_checkpoint_failed');});
  await assert.rejects(()=>p.event('turn/completed',{turn:{id:'turn',status:'completed',items:[]}}),/synthetic_checkpoint_failed/);
  await flush();assert.equal(work.state(),'rejected');
  await assert.rejects(work.result,/synthetic_checkpoint_failed/);
 }finally{await p.engine.close();}
});

test('slow RPC success and native error remain authoritative beyond the former 15 second cutoff', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const p=peer();
  const success=observed(p.engine.request('plugin/install',{}));
  const failure=observed(p.engine.request('config/read',{}));
  try {
    t.mock.timers.tick(15001); await flush();
    assert.equal(success.state(),'pending'); assert.equal(failure.state(),'pending');
    await p.receive({id:p.sent[1]!.id,error:{message:'429 native quota details hidden'}});
    await assert.rejects(failure.result,/^Error: engine_rate_limited$/);
    await p.reply(0,{installed:true}); assert.deepEqual(await success.result,{installed:true});
    assert.equal(p.engine['pending'].size,0); assert.equal(p.sent.length,2);
  } finally {await p.engine.close();}
});

test('fast OAuth ACK is separate from delayed completion and unrelated concurrent responses', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const p=peer(); let completions=0;
  p.engine.on('oauthCompleted',()=>completions++);
  const login=p.engine.request('mcpServer/oauth/login',{timeoutSecs:120});
  await p.reply(0,{authorizationUrl:'synthetic-placeholder',loginId:'login'});
  assert.equal((await login).loginId,'login'); assert.equal(completions,0);
  const slow=observed(p.engine.request('plugin/read',{})), fast=p.engine.request('account/read',{});
  await p.reply(2,{account:null}); assert.deepEqual(await fast,{account:null});
  t.mock.timers.tick(120001); await flush(); assert.equal(slow.state(),'pending');
  await p.event('mcpServer/oauthLogin/completed',{success:true}); assert.equal(completions,1);
  await p.reply(1,{plugin:'synthetic'}); assert.deepEqual(await slow.result,{plugin:'synthetic'});
  await p.engine.close();
});

test('lost receipts for mutations stay unknown on disconnect and are never replayed', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const p=peer();
  const operations=['plugin/install','mcpServer/oauth/login','config/batchWrite'].map(method=>observed(p.engine.request(method,{})));
  try {
    t.mock.timers.tick(60000); await flush();
    assert.deepEqual(operations.map(x=>x.state()),['pending','pending','pending']);
    p.engine['fail'](Error('engine_disconnected'));
    for(const work of operations)await assert.rejects(work.result,/engine_disconnected/);
    assert.deepEqual(p.sent.map(x=>x.method),['plugin/install','mcpServer/oauth/login','config/batchWrite']);
    assert.equal(p.engine['pending'].size,0);
    await p.reply(0,{installed:true}); // A late receipt cannot revive settled work.
    await assert.rejects(p.engine.request('account/read',{}),/engine_disconnected/);
    assert.equal(p.sent.length,3);
  } finally {await p.engine.close();}
});

test('send failure, duplicate response and close clean pending and refuse further requests', async () => {
  const p=peer(); const first=p.engine.request('first',{});
  await p.reply(0,{value:1}); await p.reply(0,{value:2}); assert.equal((await first).value,1);
  const second=observed(p.engine.request('second',{}));
  await p.engine.close(); await assert.rejects(second.result,/engine_closed/);
  await assert.rejects(p.engine.request('after-close',{}),/engine_closed/); assert.equal(p.sent.length,2);
  assert.equal(p.engine['pending'].size,0);
  const broken=new CodexEngine(config,options,async()=>({}));
  await assert.rejects(broken.request('before-start',{}),/engine_disconnected/); assert.equal(broken['pending'].size,0);
});

test('interrupt without native confirmation remains unconfirmed and close settles both pending calls', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const p=peer();
  const turn=observed(p.engine.turn('synthetic')); await flush();await p.reply(0,{turn:{id:'turn'}}); await flush();
  const stopped=p.engine.interrupt(); t.mock.timers.tick(config.stopGraceMs); assert.equal(await stopped,false);
  assert.equal(turn.state(),'pending'); assert.equal(p.engine['pending'].size,1);
  await p.engine.close(); await assert.rejects(turn.result,/engine_closed/); assert.equal(p.engine['pending'].size,0);
});

test('native retry notifications do not retry or finish the host turn before terminal completion', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const p=peer(); const turn=observed(p.engine.turn('synthetic'));
  await flush();await p.event('turn/started',{turn:{id:'turn',status:'inProgress'}});
  t.mock.timers.tick(15001); await flush(); assert.equal(turn.state(),'pending');
  await p.reply(0,{turn:{id:'turn'}});
  await p.event('error',{turnId:'turn',willRetry:true,error:{message:'retry native'}});
  t.mock.timers.tick(60000); await flush(); assert.equal(turn.state(),'pending'); assert.equal(p.sent.length,1);
  await p.event('turn/completed',{turn:{id:'turn',status:'failed',error:{message:'429 exhausted'}}});
  assert.equal((await turn.result).errorCode,'engine_rate_limited'); assert.equal(p.sent.length,1);
  await p.engine.close();
});

test('silent initialize terminates its process within the existing handshake boundary', async t => {
  const engine=new CodexEngine(config,options,async()=>({}));
  t.mock.timers.enable({apis:['setTimeout']});
  const start=observed(engine.start());
  try {
    assert.equal(engine['pending'].size,1);
    t.mock.timers.tick(15000); await flush();
    // Let actual process exit settle close(), while advancing the bounded fallback too.
    t.mock.timers.tick(config.stopGraceMs+1000);
    await assert.rejects(start.result,/engine_initialize_timeout/);
    assert.equal(engine['pending'].size,0); assert.equal(engine['closing'],true);
  } finally {assert.equal(await engine.close(),true);}
});

for(const nativeTools of [undefined,'main'] as const)test('stdout EOF rejects pending even if the process stays alive: '+(nativeTools??'unbatched'), async () => {
  const engine=new CodexEngine({...config,model:'eof'},{...options,nativeTools},async()=>({}));
  try {await assert.rejects(engine.start(),/engine_disconnected/); assert.equal(engine['pending'].size,0);}
  finally {assert.equal(await engine.close(),true);}
});

test('unconfirmed process stop is bounded, clears pending and removes exit waiters', async t => {
  t.mock.timers.enable({apis:['setTimeout']});
  const p=peer(); const child=new EventEmitter() as any;
  p.engine['child']=child; // No pid: no real process is signalled by this synthetic boundary test.
  const work=observed(p.engine.request('plugin/install',{})); const close=p.engine.close();
  t.mock.timers.tick(config.stopGraceMs); await flush(); t.mock.timers.tick(1000);
  assert.equal(await close,false); await assert.rejects(work.result,/engine_closed/);
  assert.equal(child.listenerCount('exit'),0); assert.equal(p.engine['pending'].size,0);
});

test('compaction waits beyond 15 seconds for its own native item and ignores other turns', async t => {
  t.mock.timers.enable({apis:['setTimeout']}); const p=peer();
  const compact=observed(p.engine.compact()); await p.reply(0);
  await p.event('turn/started',{turn:{id:'compact-turn'}});
  await p.event('item/started',{turnId:'compact-turn',item:{type:'contextCompaction',id:'compact-item'}});
  await assert.rejects(p.engine.turn('conflict'),/engine_turn_busy/);
  await assert.rejects(p.engine.compact(),/engine_compact_not_applicable/);
  t.mock.timers.tick(60000); await flush(); assert.equal(compact.state(),'pending');
  await p.event('item/completed',{turnId:'other-turn',item:{type:'contextCompaction',id:'other-item'}});
  await flush(); assert.equal(compact.state(),'pending');
  await p.event('error',{turnId:'compact-turn',willRetry:true,error:{message:'native retry'}});
  await p.event('item/completed',{turnId:'compact-turn',item:{type:'contextCompaction',id:'compact-item'}});
  await compact.result; assert.equal(p.sent.length,1); await p.engine.close();
});

test('compaction terminal failure, interruption, missing item and disconnect all settle without listeners leaking', async () => {
  for(const outcome of ['failed','interrupted','completed','disconnect','close']) {
    const p=peer(); const work=observed(p.engine.compact()); await p.reply(0);
    await p.event('turn/started',{turn:{id:'compact-turn'}});
    if(outcome==='disconnect')p.engine['fail'](Error('engine_disconnected'));
    else if(outcome==='close')await p.engine.close();
    else await p.event('turn/completed',{turn:{id:'compact-turn',status:outcome,...(outcome==='failed'?{error:{message:'401 hidden'}}:{})}});
    const code=outcome==='failed'?'engine_authentication_failed':outcome==='interrupted'?'engine_compact_interrupted':outcome==='completed'?'engine_compact_unconfirmed':outcome==='close'?'engine_closed':'engine_disconnected';
    await assert.rejects(work.result,new RegExp(code)); assert.equal(p.engine.listenerCount('contextCompaction'),0);
    await p.engine.close();
  }
});

test('compaction interrupt targets the native compact turn and does not claim confirmation on ACK', async () => {
  const p=peer(); const work=observed(p.engine.compact()); await p.reply(0);
  await p.event('turn/started',{turn:{id:'compact-turn'}});
  const interrupted=p.engine.interrupt();
  assert.equal(p.sent[1]!.method,'turn/interrupt'); assert.equal(p.sent[1]!.params.turnId,'compact-turn');
  await p.reply(1); assert.equal(await interrupted,false); assert.equal(work.state(),'pending');
  await p.event('turn/completed',{turn:{id:'compact-turn',status:'interrupted'}});
  await assert.rejects(work.result,/engine_compact_interrupted/); await p.engine.close();
});

test('compaction completion before ACK remains successful only after the request succeeds', async () => {
  const p=peer(); const work=observed(p.engine.compact());
  await p.event('item/started',{turnId:'compact-turn',item:{type:'contextCompaction',id:'item'}});
  await p.event('item/completed',{turnId:'compact-turn',item:{type:'contextCompaction',id:'item'}});
  await flush(); assert.equal(work.state(),'pending');
  await p.receive({id:p.sent[0]!.id,error:{message:'permissions denied'}});
  await assert.rejects(work.result,/engine_permission_failed/); await p.engine.close();
});

// Exercise the real stdio/exit path in addition to controlled protocol delivery.
for(const nativeTools of [undefined,'main'] as const)test('real child exit rejects pending and cleans the request map: '+(nativeTools??'unbatched'), async () => {
  const engine=new CodexEngine({...config,model:'exit'},{...options,nativeTools},async()=>({}));
  const exit=once(engine,'exit');
  try {await assert.rejects(engine.start(),/engine_disconnected/); await exit; assert.equal(engine['pending'].size,0);}
  finally {assert.equal(await engine.close(),true);}
});

test('main settles after native exit even when a descendant holds stdout open',{timeout:5000},async()=>{
  const home=mkdtempSync(resolve(config.workspace,'rpc-held-stdout-'));
  const engine=new CodexEngine({...config,model:'held-stdout',codexHome:home,nativeCodexHome:home},{...options,nativeTools:'main'},async()=>({}));
  const done=resolve(home,'released-stdout'), prefix:string[]=[];
  let exits=0;
  try{
    await engine.start();
    const childExit=once(engine['child']!,'exit');
    const engineExit=once(engine,'exit');
    engine.on('exit',()=>{exits++;});
    engine.on('textDelta',({delta})=>prefix.push(delta));
    let started!:()=>void;
    const accepted=new Promise<void>(resolve=>{started=resolve;});
    const turn=observed(engine.turn('synthetic',{onStarted:started}));
    await accepted;
    const confirmed=engine.request('thread/read',{confirmed:true});
    const pending=observed(engine.request('thread/read',{}));
    await childExit;
    assert.deepEqual(await confirmed,{received:true});
    await assert.rejects(turn.result,/engine_disconnected/);
    await assert.rejects(pending.result,/engine_disconnected/);
    await engineExit;
    assert.equal(existsSync(done),false,'must settle before the inherited pipe closes');
    assert.deepEqual(prefix,['received prefix']);
    assert.equal(exits,1);
    assert.equal(engine['pending'].size,0);
  }finally{
    writeFileSync(resolve(home,'release-stdout'),'');
    const deadline=Date.now()+1500;
    while(!existsSync(done)&&Date.now()<deadline)await new Promise(resolve=>setTimeout(resolve,10));
    if(await engine.close())rmSync(home,{recursive:true,force:true});
  }
});

test('main drains a real child terminal that follows a stdin EPIPE',{timeout:8000},async()=>{
  const home=mkdtempSync(resolve(config.workspace,'rpc-epipe-'));
  const engine=new CodexEngine({...config,model:'epipe',codexHome:home,nativeCodexHome:home,stopGraceMs:2000},{...options,nativeTools:'main'},async()=>({}));
  const order:string[]=[];
  try{
    await engine.start();
    const child=engine['child']!;
    child.stdin.once('error',(error:NodeJS.ErrnoException)=>{
      order.push(error.code??'unknown');
      assert.equal(engine.available,false);
      writeFileSync(resolve(home,'stdin-error'),'');
    });
    engine.once('turnTerminal',()=>order.push('terminal'));
    engine.once('exit',()=>order.push('exit'));
    const exited=once(engine,'exit');
    const ready=once(engine,'accountUpdated');
    const turn=observed(engine.turn('synthetic'));
    await ready;
    const pending=observed(engine.request('thread/read',{}));
    assert.equal((await turn.result).text,'terminal after write failure');
    await assert.rejects(pending.result,/engine_stdin_closed|engine_disconnected/);
    await exited;
    assert.deepEqual(order,['EPIPE','terminal','exit']);
  }finally{if(await engine.close())rmSync(home,{recursive:true,force:true});}
});

test('Windows main close drains stdio but refuses a stop proof without an owned process tree',async()=>{
 const p=peer('main'),child=new EventEmitter() as any,platform=Object.getOwnPropertyDescriptor(process,'platform')!;let eof=0;
 child.stdin={end(){eof++;queueMicrotask(()=>{p.engine['exited']=true;child.emit('exit',0);});}};p.engine['child']=child;
 try{Object.defineProperty(process,'platform',{value:'win32'});assert.equal(await p.engine.close(),false);assert.equal(eof,1);}finally{Object.defineProperty(process,'platform',platform);}
});

test('native image errors expose only a fixed classification on RPC and terminal failures',async()=>{
 const p=peer('worker');
 const privateText='Synthetic customer would like a blue notebook';
 try{
  const request=p.engine.request('synthetic',{});
  await p.receive({id:p.sent[0]!.id,error:{code:-32602,message:'Invalid image: '+privateText}});
  await assert.rejects(request,(error:Error)=>error.message==='engine_image_rejected'&&!('displayMessage' in error));
  const work=p.engine.turn('synthetic');await flush();await p.reply(1,{turn:{id:'turn'}});await flush();
  await p.event('turn/completed',{turn:{id:'turn',status:'failed',error:{message:'Image dimensions exceed model limit: '+privateText,codexErrorInfo:'badRequest'}}});
  const result=await work;assert.equal(result.errorCode,'engine_image_rejected');assert.ok(!JSON.stringify(result).includes(privateText));
  const unknown=p.engine.request('synthetic',{});
  await p.receive({id:p.sent.at(-1)!.id,error:{code:-32602,message:privateText}});
  await assert.rejects(unknown,(error:Error)=>error.message==='engine_rpc_failed'&&!('displayMessage' in error));
 }finally{await p.engine.close();}
});

test('ordered local images reach native input beyond 32 while relative paths are denied',async()=>{
 const p=peer('worker');p.engine.imageCapability=async()=>false;
 const images=Array.from({length:33},(_,i)=>({path:process.cwd()+'/synthetic-'+i}));
 try{
  const work=p.engine.turn('synthetic',{images});await flush();
  assert.equal(p.sent[0]!.method,'turn/start');assert.deepEqual(p.sent[0]!.params.input.slice(1),images.map(image=>({type:'localImage',...image})));
  await p.reply(0,{turn:{id:'turn'}});await flush();await p.event('turn/completed',{turn:{id:'turn',status:'completed'}});await work;
  await assert.rejects(p.engine.turn('relative',{images:[{path:'relative/file'}]}),/engine_image_input_denied/);
 }finally{await p.engine.close();}
});

test('Main batches adjacent text before approval, preserves item boundaries and fences failed writes', async()=>{
  const p=mainPipe(),events:string[]=[];
  let opened!:()=>void;
  const approval=new Promise<void>(resolve=>{opened=resolve;});
  p.engine.options.onInteraction=async()=>{
    events.push('approval');opened();
    return {status:'denied',decision:{action:'deny',reason:'synthetic'}};
  };
  const turn=observed(p.engine.turn('synthetic',{
    onTextBatch:({itemId,deltas})=>{
      if(deltas.includes('uncommitted'))throw Error('synthetic_write_failed');
      events.push(itemId+':'+deltas.join('|'));
    },
  }));
  try{
    await flush();
    p.write(p.delta('early-a'),p.delta('early-b'),p.ack());
    await flush();
    p.write(p.delta('a'),p.delta('b'),p.frame('item/agentMessage/delta',{itemId:'second',delta:'c'}),
      {id:101,...p.frame('item/commandExecution/requestApproval',{itemId:'cmd',command:'synthetic',cwd:'/synthetic'})});
    await Promise.race([approval,p.drained]);
    assert.deepEqual(events,['reply:early-a|early-b','reply:a|b','second:c','approval']);
    p.write(p.delta('uncommitted'),p.delta('same batch'),p.frame('turn/completed',{turn:{id:'turn',status:'completed'}}));
    await flush();
    assert.equal(turn.state(),'rejected');
    assert.deepEqual(events,['reply:early-a|early-b','reply:a|b','second:c','approval']);
  }finally{await p.close();}
});
