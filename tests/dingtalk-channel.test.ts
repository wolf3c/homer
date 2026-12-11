import assert from 'node:assert/strict';
import {once} from 'node:events';
import {chmodSync,existsSync,linkSync,mkdtempSync,rmSync,statSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {test,type TestContext} from 'node:test';
import {setTimeout as wait} from 'node:timers/promises';
import WebSocket,{WebSocketServer} from 'ws';
import {DesktopChannels} from '../src/desktop-channels.js';
import {ChannelPlugin,type ChannelAddress,type ChannelPacket} from '../src/channel-plugin.js';
import {DingtalkChannel,pairDingtalkBot,readDingtalkAccounts,writeDingtalkAccounts} from '../src/dingtalk-channel.js';
import {secureWindowsDirectory} from '../scripts/windows-security.mjs';

const credentials={appKey:'dingExampleFixture',appSecret:'synthetic-dingtalk-secret'};
const account={...credentials,accountKey:'dt-AAAAAAAAAAAAAAAAAAAAAA',corpId:'org',userId:'staff',conversationId:'cid'};
const address={adapterId:'dingtalk',accountKey:account.accountKey,senderKey:'staff',conversationKey:'cid'};
const topic='/v1.0/im/bot/messages/get';
const gateway=()=>Response.json({endpoint:'wss://wss-open-connection.dingtalk.com/connect',ticket:'fixture-ticket'});
const token=()=>Response.json({accessToken:'fixture-token',expireIn:7200});
const inbound=(text:string,overrides:object={})=>JSON.stringify({type:'CALLBACK',headers:{topic,messageId:'wire'},data:JSON.stringify({
  robotCode:credentials.appKey,conversationType:'1',senderCorpId:'org',chatbotCorpId:'org',senderStaffId:'staff',
  conversationId:'cid',msgtype:'text',msgId:'message',createAt:Date.now(),text:{content:text},...overrides,
})});

async function fixture(t:TestContext){
  const runtime=mkdtempSync(join(tmpdir(),'homer-dingtalk-'));
  if(process.platform==='win32')secureWindowsDirectory(runtime);
  const server=new WebSocketServer({host:'127.0.0.1',port:0});
  await once(server,'listening');
  t.after(async()=>{
    for(const client of server.clients)client.terminate();
    await new Promise<void>(resolve=>server.close(()=>resolve()));
    rmSync(runtime,{force:true,recursive:true});
  });
  const socket=(_url:URL)=>{
    const endpoint=server.address();
    assert(endpoint&&typeof endpoint==='object');
    return new WebSocket('ws://127.0.0.1:'+endpoint.port);
  };
  return {runtime,server,socket};
}
async function until(predicate:()=>boolean){
  for(let i=0;i<200&&!predicate();i++)await wait(10);
  assert(predicate());
}
async function frame(client:WebSocket,message:string){
  const ack=once(client,'message');
  client.send(message);
  assert.equal(JSON.parse(String((await ack)[0])).code,200);
}

test('desktop pairs only the current same-organization DM, applies after confirmation, and rotates credentials without another Stream', {timeout:10000},async t=>{
  const {runtime,server,socket}=await fixture(t);
  const channels=new DesktopChannels(runtime,async(_channel,save)=>{save();},async url=>String(url).endsWith('/accessToken')?token():gateway(),socket);
  t.after(()=>channels.cancel());
  const connection=once(server,'connection');
  const id=channels.start('dingtalk',undefined,undefined,credentials);
  const [client]=await connection as [WebSocket];
  await until(()=>channels.snapshot().flow?.phase==='pair');
  const command=channels.snapshot().flow!.command!;
  await frame(client,inbound(command,{conversationType:'2'}));
  await frame(client,inbound(command,{senderCorpId:'other'}));
  await frame(client,inbound(command,{robotCode:'different-app'}));
  assert.equal(channels.snapshot().flow?.phase,'pair');
  const closed=once(client,'close');
  await frame(client,inbound(command,{senderStaffId:'1234'}));
  await closed;
  await until(()=>channels.snapshot().flow?.phase==='confirm');
  const view=JSON.stringify(channels.snapshot());
  assert(!view.includes(credentials.appSecret)&&!view.includes(credentials.appKey)&&!view.includes('"cid"'));
  assert.equal(channels.snapshot().flow?.peer,'••••');
  assert.equal(existsSync(join(runtime,'dingtalk.json')),false);
  channels.confirm(id);
  assert.equal(existsSync(join(runtime,'dingtalk.json')),false);
  await until(()=>!channels.snapshot().busy);
  assert.equal(channels.snapshot().result?.applied,true);
  const [saved]=readDingtalkAccounts(runtime);
  assert.match(saved!.accountKey,/^dt-/);
  assert.equal(saved!.userId,'1234');
  assert.equal(saved!.conversationId,'cid');
  const newSecret='synthetic-rotated-secret';
  const renewed=channels.start('dingtalk',saved!.accountKey,undefined,{...credentials,appSecret:newSecret});
  await until(()=>channels.snapshot().flow?.phase==='confirm');
  assert.equal(server.clients.size,0);
  channels.confirm(renewed);
  await until(()=>!channels.snapshot().busy);
  assert.deepEqual(readDingtalkAccounts(runtime),[{...saved,appSecret:newSecret}]);
});

test('explicitly rejected credentials do not open a pairing Stream',async t=>{
  const {runtime}=await fixture(t);
  let sockets=0;
  const channels=new DesktopChannels(runtime,async(_channel,save)=>{save();},async()=>Response.json({code:'invalidClientIdOrSecret'},{status:400}),
    ()=>{sockets++;throw Error('unexpected stream');});
  t.after(()=>channels.cancel());
  channels.start('dingtalk',undefined,undefined,credentials);
  await until(()=>channels.snapshot().flow?.phase==='error');
  assert.equal(channels.snapshot().flow?.error,'dingtalk_credentials_invalid');
  assert.equal(sockets,0);
  assert.equal(channels.snapshot().result,undefined);
});

test('cancelled and expired pairing close the connection and leave no staged binding', {timeout:10000},async t=>{
  const {runtime,server,socket}=await fixture(t);
  const channels=new DesktopChannels(runtime,async(_channel,save)=>{save();},async url=>String(url).endsWith('/accessToken')?token():gateway(),socket);
  t.after(()=>channels.cancel());
  const connection=once(server,'connection');
  const id=channels.start('dingtalk',undefined,undefined,credentials);
  const [client]=await connection as [WebSocket];
  await until(()=>channels.snapshot().flow?.phase==='pair');
  const closed=once(client,'close');
  channels.cancel(id);
  await closed;
  assert.equal(channels.snapshot().flow,undefined);
  assert.equal(channels.snapshot().result,undefined);
  assert.deepEqual(readDingtalkAccounts(runtime),[]);
  const connected=once(server,'connection');
  const pairing=pairDingtalkBot(credentials,'expires',AbortSignal.timeout(250),()=>{},async()=>gateway(),socket);
  const expired=assert.rejects(pairing,{name:'TimeoutError'});
  const [expiring]=await connected as [WebSocket];
  await Promise.all([once(expiring,'close'),expired]);
});

function applyBindings(adapter:DingtalkChannel){
  const configured:ChannelAddress[]=[];
  adapter.applyBindings({configureBindings(_id:string,addresses:readonly ChannelAddress[]){
    configured.push(...addresses);
  }} as ChannelPlugin);
  return configured;
}

test('credential config is private and refuses shared files',async t=>{
  const {runtime}=await fixture(t);
  const path=join(runtime,'dingtalk.json');
  writeDingtalkAccounts(runtime,[account]);
  assert.deepEqual(readDingtalkAccounts(runtime),[account]);
  if(process.platform!=='win32'){
    assert.equal(statSync(path).mode&0o777,0o600);
    chmodSync(path,0o640);
    assert.throws(()=>readDingtalkAccounts(runtime),/dingtalk_config_permissions/);
    chmodSync(path,0o600);
  }
  linkSync(path,join(runtime,'shared-config'));
  assert.throws(()=>readDingtalkAccounts(runtime),/dingtalk_config_permissions/);
});

test('configuration is read at apply time so an intervening unbind cannot restore an old address',async t=>{
  const {runtime}=await fixture(t);
  writeDingtalkAccounts(runtime,[account]);
  const adapter=new DingtalkChannel(runtime);
  writeDingtalkAccounts(runtime,[]);
  assert.deepEqual(applyBindings(adapter),[]);
});

test('Stream ACK follows durable handoff, filters old and foreign messages, reconnects, and stops on abort', {timeout:10000},async t=>{
  const {runtime,server,socket}=await fixture(t);
  writeDingtalkAccounts(runtime,[account]);
  const adapter=new DingtalkChannel(runtime,async()=>gateway(),socket);
  assert.deepEqual(applyBindings(adapter),[address]);
  const ctl=new AbortController();
  t.after(()=>ctl.abort());
  const boundAt=Date.now();
  const connection=once(server,'connection');
  const received:unknown[]=[];
  const running=adapter.connect(address,event=>{if(event.text==='failed commit')throw Error('fixture storage failure');received.push(event);return 'request-id';},ctl.signal,boundAt);
  const [client]=await connection as [WebSocket];
  await frame(client,inbound('old',{createAt:boundAt-1}));
  await frame(client,inbound('wrong',{senderStaffId:'other'}));
  await frame(client,inbound('wrong',{senderCorpId:'other',chatbotCorpId:'other'}));
  await frame(client,inbound('wrong',{conversationId:'other'}));
  assert.deepEqual(received,[]);
  await frame(client,inbound('hello'));
  assert.deepEqual(received,[{eventId:'message',senderKey:'staff',conversationKey:'cid',text:'hello'}]);
  const reconnected=once(server,'connection');
  let falseAck=false;
  client.on('message',()=>{falseAck=true;});
  const lost=once(client,'close');
  client.send(inbound('failed commit'));
  await lost;
  assert.equal(falseAck,false);
  const [replacement]=await reconnected as [WebSocket];
  const closed=once(replacement,'close');
  ctl.abort();
  await running;
  await closed;
});

test('text and file route to one bound employee and separate refusal from an ambiguous send', {timeout:10000},async t=>{
  const {runtime}=await fixture(t);
  const second={...account,accountKey:'dt-BBBBBBBBBBBBBBBBBBBBBB',appKey:'dingSecondFixture',appSecret:'second-synthetic-secret',userId:'second',conversationId:'second-cid'};
  writeDingtalkAccounts(runtime,[account,second]);
  const calls:Record<string,unknown>[]=[];
  let outcome:'ok'|'refused'|'ambiguous'|'provider-unknown'='ok';
  const adapter=new DingtalkChannel(runtime,async (url,init)=>{
    const path=new URL(String(url)).pathname;
    if(path==='/v1.0/oauth2/accessToken'){
      const app=JSON.parse(String(init?.body));
      return Response.json({accessToken:app.appKey+'-token',expireIn:7200});
    }
    if(path==='/gettoken')return Response.json({errcode:0,access_token:'legacy',expires_in:7200});
    if(path==='/media/upload'){
      const part=(init?.body as FormData).get('media') as File;
      assert.deepEqual(Buffer.from(await part.arrayBuffer()),Buffer.from([1,2,255]));
      return Response.json({errcode:0,media_id:'@fixture-file'});
    }
    assert.equal(path,'/v1.0/robot/oToMessages/batchSend');
    const payload=JSON.parse(String(init?.body));
    calls.push(payload);
    assert.equal(new Headers(init?.headers).get('x-acs-dingtalk-access-token'),payload.robotCode+'-token');
    if(outcome==='ambiguous')throw Error('connection lost');
    if(outcome==='provider-unknown')return Response.json({code:'unknown.send.result'},{status:400});
    return Response.json(outcome==='refused'?{invalidStaffIdList:payload.userIds}:{processQueryKey:'receipt'});
  },()=>{throw Error('outbox must not open Stream');});
  assert.equal(applyBindings(adapter).length,2);
  const send=(part:ChannelPacket['part'],target:ChannelAddress=address)=>adapter.send({address:target,messageId:'m',attemptId:'a',part},new AbortController().signal);
  assert.deepEqual(await send({kind:'text',text:'[![版本 v1.2](https://example.test/preview.png)][history]\n\n[history]: #homer/v1/message/example-42'}),{state:'sent',receipt:'receipt'});
  assert.deepEqual(JSON.parse(String(calls[0]!.msgParam)),{content:'版本 v1.2'});
  const file={kind:'attachment',filename:'trial.txt',data:'AQL/',mime:'text/plain'} as ChannelPacket['part'];
  assert.equal((await send(file)).state,'sent');
  assert.deepEqual(JSON.parse(String(calls[1]!.msgParam)),{mediaId:'@fixture-file',fileName:'trial.txt',fileType:'txt'});
  assert.deepEqual(calls[1]!.userIds,['staff']);
  assert.equal((await send({kind:'text',text:'other'},{...address,accountKey:second.accountKey,senderKey:'second',conversationKey:'second-cid'})).state,'sent');
  assert.deepEqual(calls[2]!.userIds,['second']);
  assert.equal(calls[2]!.robotCode,second.appKey);
  assert.equal((await send({kind:'text',text:'wrong'},{...address,senderKey:'second'})).state,'failed');
  outcome='refused';
  assert.equal((await send({kind:'text',text:'refused'})).state,'failed');
  outcome='ambiguous';
  assert.equal((await send({kind:'text',text:'unknown'})).state,'unknown');
  outcome='provider-unknown';
  assert.equal((await send({kind:'text',text:'provider unknown'})).state,'unknown');
  assert.equal(calls.length,6);
});

test('authorized group traffic uses its original active-send address and rechecks after getting a token',async t=>{
  const {runtime}=await fixture(t);
  writeDingtalkAccounts(runtime,[account]);
  const calls:unknown[]=[];
  let allowed=true;
  const adapter=new DingtalkChannel(runtime,async(url,init)=>{
    if(String(url).endsWith('/accessToken')){allowed=false;return token();}
    calls.push([new URL(String(url)).pathname,JSON.parse(String(init?.body))]);
    return Response.json({processQueryKey:'receipt'});
  });
  const app={config:{runtime},registerMainPluginTool(){}} as unknown as ConstructorParameters<typeof ChannelPlugin>[0];
  const plugin=new ChannelPlugin(app,[adapter]);
  t.after(()=>plugin.close());
  adapter.applyBindings(plugin);
  const root=plugin.rootBinding('dingtalk',account.accountKey)!;
  const peer={kind:'group' as const,senderKey:'staff',conversationKey:'group-id'};
  plugin.authorizePeer(root.id,peer);
  const send=(canSend:()=>boolean)=>adapter.send({address:{...address,senderKey:'group-id',conversationKey:'group-id'},
    kind:'group',messageId:'m',attemptId:'a',part:{kind:'text',text:'group reply'},canSend},new AbortController().signal);
  assert.equal((await send(()=>allowed)).state,'revoked');
  assert.deepEqual(calls,[]);
  assert.equal((await send(()=>true)).state,'sent');
  assert.deepEqual(calls,[['/v1.0/robot/groupMessages/send',{robotCode:account.appKey,openConversationId:'group-id',msgKey:'sampleText',
    msgParam:JSON.stringify({content:'group reply'})}]]);
});

test('desktop confirms a second private chat and a group on the current Stream, then can revoke one',async t=>{
  const {runtime,server,socket}=await fixture(t);
  writeDingtalkAccounts(runtime,[account]);
  const submitted:string[]=[];
  const app={config:{runtime},registerMainPluginTool(){},onStateChange:()=>()=>{},hooks:{on:()=>()=>{}},
    submitMessage({text}:{text:string}){submitted.push(text);},listCommittedMessages:()=>({items:[],after:null})} as unknown as ConstructorParameters<typeof ChannelPlugin>[0];
  const adapter=new DingtalkChannel(runtime,async()=>gateway(),socket);
  const plugin=new ChannelPlugin(app,[adapter]);
  const manager=new DesktopChannels(runtime,async()=>{throw Error('must reuse connection');},undefined,undefined,plugin);
  t.after(async()=>{await manager.close();await plugin.close();});
  adapter.applyBindings(plugin);
  const connected=once(server,'connection');
  plugin.start();
  const [client]=await connected as [WebSocket];
  const capture=async(kind:'direct'|'group',overrides:object)=>{
    const id=manager.start('dingtalk',account.accountKey,undefined,undefined,undefined,kind);
    const command=manager.snapshot().flow!.command!;
    await frame(client,inbound(command,overrides));
    await until(()=>manager.snapshot().flow?.phase==='confirm');
    manager.confirm(id);
    await until(()=>manager.snapshot().result?.applied===true);
    return manager.state([]).peers!.find(peer=>peer.kind===kind)!;
  };
  const directEvent={senderStaffId:'guest',conversationId:'guest-dm'};
  const groupEvent={conversationType:'2',conversationId:'group-chat',isInAtList:true,conversationTitle:'Fixture group'};
  const direct=await capture('direct',directEvent);
  const group=await capture('group',groupEvent);
  assert.ok(direct.id&&group.id);
  await frame(client,inbound('private question',directEvent));
  await frame(client,inbound('group question',{...groupEvent,senderStaffId:'guest',senderNick:'Guest'}));
  await frame(client,inbound('ordinary group text',{...groupEvent,isInAtList:false}));
  const db=plugin.rootBinding('dingtalk',account.accountKey)!;
  assert.deepEqual(submitted,['private question','group question']);
  manager.remove('dingtalk',account.accountKey,'',undefined,direct.id);
  await until(()=>manager.snapshot().result?.applied===true);
  assert.equal(plugin.peers(db.id).length,1);
  await frame(client,inbound('private after revocation',{...directEvent,msgId:'after'}));
  await frame(client,inbound('group still works',{...groupEvent,msgId:'after'}));
  assert.deepEqual(submitted,['private question','group question','group still works']);
  assert.equal(server.clients.size,1);
});
