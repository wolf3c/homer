import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
import {RefreshProbe, monotonicMs} from '../scripts/state-refresh-probe.mjs';
import {StateRefreshTimings} from '../scripts/state-refresh-timings.mjs';

test('state deadline remains visible alongside a correlated late receipt without business data', async t=>{
  const parent=resolve('.codex/scratch/state-refresh-timing-tests');
  await mkdir(parent,{recursive:true});
  const dir=await mkdtemp(join(parent,'gateway-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const file=join(dir,'state-refresh.jsonl');
  await writeFile(file,' '.repeat(1024*1024),{mode:0o600});
  const trace=new StateRefreshTimings(dir);
  const request=trace.start();
  trace.sent(request,3,{pending:2,pressure:request.startedMs});
  trace.sendCompleted(request.id,'gatewaySend',{returned:request.sentMs+1,backpressure:true});
  trace.hostReceived(request.id,request.sentMs+2);
  trace.failure(request,'web_receipt_unconfirmed',true);
  trace.received(request.id,{value:{messages:['sensitive']},error:'sensitive',hostReceivedMs:request.sentMs+2,hostFinishedMs:request.sentMs+4},request.sentMs+5);
  trace.sendCompleted(request.id,'hostSend',{returned:request.sentMs+5,callback:request.sentMs+6,failed:false,backpressure:false,private:'sensitive'});
  await trace.drain();
  assert.equal((await stat(file+'.1')).size,1024*1024);
  const raw=await readFile(file,'utf8');
  assert.ok(!raw.includes('sensitive'));
  const [deadline,late,send]=raw.trim().split('\n').map(JSON.parse);
  assert.equal(late.version,2);
  assert.equal(deadline.outcome,'failure');
  assert.equal(late.outcome,'late');
  assert.equal(send.event,'send_completed');
  assert.equal(send.side,'hostSend');
  assert.equal(send.id,request.id);
  assert.equal(send.generation,3);
  assert.equal(late.session,deadline.session);
  assert.deepEqual(deadline.gatewaySend,{returned:1,callback:null,backpressure:true,failed:false});
  assert.deepEqual(send.sample,{returned:5,callback:6,backpressure:false,failed:false});
  assert.equal(deadline.id,late.id);
  assert.equal(deadline.error,'web_receipt_unconfirmed');
  assert.equal(deadline.gatewayReceivedMs,null);
  assert.equal(late.hostError,'state_refresh_failed');
  assert.deepEqual([late.hostReceivedMs,late.hostFinishedMs,late.gatewayReceivedMs],[2,4,5]);
});


test('backpressure is observable before the asynchronous sender callback',()=>{
  const probe=new RefreshProbe(), samples=[], delivered=[];
  let callback;
  probe.send(done=>{callback=done;return false;},error=>delivered.push(error),sample=>samples.push(sample));
  assert.equal(probe.pending,1);
  assert.equal(samples[0].backpressure,true);
  assert.equal(samples[0].callback,undefined);
  assert.equal(probe.lastPressure,samples[0].returned);
  callback(null);
  assert.deepEqual(delivered,[null]);
  assert.equal(probe.pending,0);
  assert.ok(samples[1].callback>=samples[1].returned);
  assert.equal(samples[1].failed,false);
  const error=Error('synthetic');
  assert.throws(()=>probe.send(()=>{throw error;},()=>assert.fail(),sample=>samples.push(sample)),error);
  assert.equal(probe.pending,0);
  assert.equal(samples.at(-1).failed,true);
});

test('event-loop starvation reports CPU and the measured blocking category', {timeout:3000},async()=>{
  const probe=new RefreshProbe();
  let resolve;
  const sampled=new Promise(done=>{resolve=done;});
  const stop=probe.sample(resolve);
  try{
    const window=monotonicMs();
    probe.measure('model',()=>{while(monotonicMs()-window<625){}});
    let timer;
    const deadline=new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error('missing lag sample')),1500);});
    const sample=await Promise.race([sampled,deadline]).finally(()=>clearTimeout(timer));
    assert.ok(sample.lag>=250);
    assert.ok(sample.cpu>0);
    assert.equal(sample.work.group,'model');
    assert.equal(sample.workTotals.model.count,1);
    assert.ok(sample.workTotals.model.total>=625);
  }finally{stop();}
});
