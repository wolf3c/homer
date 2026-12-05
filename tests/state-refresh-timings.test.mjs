import {tmpdir} from 'node:os';

import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir, mkdtemp, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {join, resolve} from 'node:path';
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
  trace.sent(request);
  trace.failure(request,'web_receipt_unconfirmed',true);
  trace.received(request.id,{value:{messages:['sensitive']},error:'sensitive',hostReceivedMs:request.sentMs+2,hostFinishedMs:request.sentMs+4},request.sentMs+5);
  await trace.drain();
  assert.equal((await stat(file+'.1')).size,1024*1024);
  const raw=await readFile(file,'utf8');
  assert.ok(!raw.includes('sensitive'));
  const [deadline,late]=raw.trim().split('\n').map(JSON.parse);
  assert.deepEqual(Object.keys(late).sort(),['event','session','at','id','gatewaySentMs','hostReceivedMs','hostFinishedMs','gatewayReceivedMs','failedAfterMs','error','hostError','hostSendReturnedMs','hostSendCallbackMs'].sort());
  assert.equal(deadline.id,late.id);
  assert.equal(deadline.error,'web_receipt_unconfirmed');
  assert.equal(deadline.gatewayReceivedMs,null);
  assert.equal(late.hostError,'state_refresh_failed');
  assert.deepEqual([late.hostReceivedMs,late.hostFinishedMs,late.gatewayReceivedMs],[2,4,5]);
});

test('only slow state work is retained and send timings join the original state record',async t=>{
 const dir=await mkdtemp(join(tmpdir(),'homer-state-timing-'));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const trace=new StateRefreshTimings(dir);
 for(const elapsed of [20,350]){
  const request=trace.start();
  trace.sent(request);
  trace.received(request.id,{hostReceivedMs:request.sentMs+5,hostFinishedMs:request.sentMs+10,hostSendExpected:true,
    hostWork:{windowMs:345,cpuMs:200,category:'main_text',decodeMs:2,handleMs:155,maxMs:12,count:25,secret:'PRIVATE'}},request.sentMs+elapsed);
  trace.success(request);
  trace.hostSend(request.id,{returnedMs:request.sentMs+15,callbackMs:request.sentMs+18,secret:'PRIVATE'});
 }
 await trace.drain();
 const raw=await readFile(join(dir,'state-refresh.jsonl'),'utf8');
 assert.ok(!raw.includes('PRIVATE'));
 const rows=raw.trim().split('\n').map(JSON.parse);
 assert.equal(rows.length,1);
 assert.equal(rows[0].event,'state_refresh');
 assert.deepEqual([rows[0].hostSendReturnedMs,rows[0].hostSendCallbackMs,rows[0].gatewayReceivedMs],[15,18,350]);
 assert.deepEqual(rows[0].hostWork,{windowMs:345,cpuMs:200,category:'main_text',decodeMs:2,handleMs:155,maxMs:12,count:25});
});
