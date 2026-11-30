import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {appendFileSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:net';
import {join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import test from 'node:test';
import {DatabaseSync} from 'node:sqlite';
import rtc from 'node-datachannel';
import {seamlessFixture} from '../scripts/seamless-synthetic-fixture.mjs';
import {mobileChannel} from '../src/mobile-channel.ts';
import {openMobileSignal} from '../src/mobile-signaling.ts';
import {WEB_PROTOCOL} from '../src/web-contract.ts';
import {syntheticUserFetch} from './web-user-connection.mjs';

const labRoot=process.env.HOMER_YEZI2_ROOT;
if(!labRoot)throw Error('HOMER_YEZI2_ROOT_required');
const {startHomerRtcLab}=await import(pathToFileURL(resolve(labRoot,'scripts/homer-rtc-lab.mjs')));
const until=async(check)=>{
 const limit=Date.now()+45000;
 for(;;){
  const value=await check();
  if(value)return value;
  if(Date.now()>limit)throw Error('html_handoff_timeout');
  await new Promise(resolve=>setTimeout(resolve,50));
 }
};

test('one paired RTC rejects stale HTML reads after the real stable gateway changes child',{timeout:125000},async t=>{
 const {base,configPath}=seamlessFixture();
 const lab=await startHomerRtcLab();
 const origin=new URL(lab.url).origin.replace(/^ws/,'http');
 const reserve=createServer();
 reserve.listen(0,'127.0.0.1');await once(reserve,'listening');
 const port=reserve.address().port;await new Promise(resolve=>reserve.close(resolve));
 const url='http://127.0.0.1:'+port,fetch=syntheticUserFetch();
 const path=join(base,'workspace','report.html'),destination=pathToFileURL(path).href,css=join(base,'workspace','theme.css');
 const gateway=join(base,'src/mobile-gateway.ts');
 writeFileSync(path,'<!doctype html><link rel="stylesheet" href="theme.css"><p>old page</p>');
 writeFileSync(css,'body{color:red}');
 // The signaling lab and ICE stay on loopback; the gateway and child still run their normal dispatch.
 writeFileSync(gateway,readFileSync(gateway,'utf8').replace('startMobileRtc({signalOrigin,','startMobileRtc({iceServers:[],signalOrigin,'));
 const child=spawn(process.execPath,[join(base,'scripts/dev.mjs'),'--web','--port',String(port),'--config',configPath,'--json'],{
  cwd:base,env:{...process.env,HOMER_MOBILE_SIGNAL_ORIGIN:origin},stdio:['pipe','pipe','pipe'],
 });
 let output='';
 child.stdout.on('data',part=>{output=(output+part).slice(-12000);});
 child.stderr.on('data',part=>{output=(output+part).slice(-12000);});
 let signal,channel,peer;
 const web=async(path,body)=>{
  const response=await fetch(url+path,body===undefined?undefined:{method:'POST',headers:{Origin:url,'Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.ok(response.ok,await response.clone().text());
  return response.json();
 };
 const lock=()=>JSON.parse(readFileSync(join(base,'runtime/cli.lock'),'utf8')).pid;
 try{
  await until(async()=>{try{return (await web('/api/history/state')).upgrade?.phase==='running';}catch{return false;}});
  const oldPid=lock();
  await web('/api/messages',{requestId:'html-source',text:'[Report]('+destination+')'});
  const messageId=await until(()=>{
   const db=new DatabaseSync(join(base,'runtime/homer.sqlite'),{readOnly:true});
   try{return db.prepare("SELECT id FROM conversation_messages WHERE text=? AND role='user' AND status='completed'").get('[Report]('+destination+')')?.id;}
   finally{db.close();}
  });
  const invite=new URL((await web('/api/mobile/invite',{})).url);
  let sessionId,sequence=0,opens=0,closes=0;
  const pending=new Map();
  const states=[];
  peer=new rtc.PeerConnection('synthetic-html-handoff',{iceServers:[]});
  signal=await openMobileSignal(lab.url,'mobile',event=>{
   if(event.type!=='signal')return;
   sessionId=event.sessionId;
   if(event.description)peer.setRemoteDescription(event.description.sdp,event.description.type);
   else if(event.candidate?.candidate)peer.addRemoteCandidate(event.candidate.candidate,event.candidate.sdpMid??'0');
  });
  peer.onLocalDescription((sdp,type)=>void signal.call('send',{sessionId,description:{type,sdp}}));
  peer.onLocalCandidate((candidate,sdpMid)=>void signal.call('send',{sessionId,candidate:{candidate:candidate.replace(/^a=/,''),sdpMid,sdpMLineIndex:0,usernameFragment:null}}));
  peer.onDataChannel(dc=>{
   dc.onClosed(()=>{closes++;});
   dc.onOpen(()=>{
    opens++;
    channel=mobileChannel({send:value=>dc.sendMessageBinary(value),buffered:()=>dc.bufferedAmount(),closed:()=>!dc.isOpen(),close:()=>dc.close(),receive:fn=>dc.onMessage(value=>fn(new Uint8Array(value)))},packet=>{
     if(packet.event==='state')states.push(packet.value);
     const resolve=pending.get(packet.id);
     if(resolve){pending.delete(packet.id);resolve(packet);}
    });
   });
  });
  await until(async()=>{try{await signal.call('connect',{routeId:invite.pathname.split('/').at(-1)});return true;}catch{return false;}});
  await until(()=>channel);
  const call=(op,input={})=>new Promise((resolve,reject)=>{
   const id=String(++sequence);
   const timer=setTimeout(()=>{pending.delete(id);reject(Error('html_handoff_rpc_timeout:'+op));},8000);
   pending.set(id,value=>{clearTimeout(timer);resolve(value);});
   void channel.send({id,op,input}).catch(error=>{clearTimeout(timer);pending.delete(id);reject(error);});
  });
  const pair=await call('pair',{invitation:invite.hash.slice(1),protocol:WEB_PROTOCOL,deviceName:'HTML QA'});
  const {pending:approval}=await web('/api/mobile/state');assert.ok(approval);
  await web('/api/mobile/approve',{id:approval.id,name:'HTML QA'});
  assert.equal((await call('status',{credential:pair.result.credential})).result.status,'active');
  const {result:before}=await call('history.state'),readEpoch=before.history.readEpoch;
  const source={threadId:before.threadId,messageId,destination};
  const read=(resource,epoch=readEpoch)=>call('media.file',{...source,readEpoch:epoch,...(resource?{resource}:{})});
  const bytes=packet=>{assert.ok(packet.result,packet.error);return Buffer.from(packet.result.data,'base64').toString();};
  assert.match(bytes(await read()),/old page/);
  assert.equal(bytes(await read('theme.css')),'body{color:red}');
  appendFileSync(join(base,'prompts/main.md'),'\n<!-- HTML epoch handoff -->\n');
  const after=await until(async()=>{
   try{const value=await web('/api/history/state');return value.upgrade.phase==='running'&&value.history.readEpoch!==readEpoch&&value;}catch{return false;}
  });
  assert.notEqual(lock(),oldPid);
  writeFileSync(path,'<!doctype html><p>new page</p>');
  writeFileSync(css,'body{color:green}');
  await until(()=>states.some(value=>value.history?.readEpoch===after.history.readEpoch));
  assert.equal((await call('history.state')).result.history.readEpoch,after.history.readEpoch);
  assert.equal((await read()).error,'history_epoch_changed');
  assert.equal((await read('theme.css')).error,'history_epoch_changed');
  assert.match(bytes(await read(undefined,after.history.readEpoch)),/new page/);
  assert.equal(bytes(await read('theme.css',after.history.readEpoch)),'body{color:green}');
  assert.deepEqual({opens,closes},{opens:1,closes:0});
  t.diagnostic('changed child PID and readEpoch while one paired SCTP DataChannel remained open');
 }catch(error){t.diagnostic(output);throw error;}
 finally{
  channel?.close();peer?.close();signal?.close();rtc.cleanup();
  if(child.exitCode===null&&child.signalCode===null){
   const exited=once(child,'exit');child.kill('SIGINT');await exited;
  }
  await lab.close();
  rmSync(base,{recursive:true,force:true});
 }
});
