import test from 'node:test';
import assert from 'node:assert/strict';
import {StateRefreshTimings} from '../scripts/state-refresh-timings.mjs';

test('deadline and late receipt preserve raw times with one request ID',()=>{
  const rows=[];
  const timings=new StateRefreshTimings(row=>rows.push(row));
  const request=timings.start();
  timings.sent(request);
  timings.failure(request,'state_refresh_delayed');
  timings.hostReceived(request.id,123_002);
  timings.received(request.id,{value:{messages:['PRIVATE']},error:'PRIVATE',hostFinishedMs:123_004},123_005);
  timings.hostSend(request.id,{returnedMs:123_006,callbackMs:123_008,secret:'PRIVATE'});
  assert.deepEqual(rows.map(row=>row.phase),['start','dispatch','failed','host_received','reply','host_sent']);
  assert.ok(rows.every(row=>row.event==='state_refresh'&&row.id===request.id&&row.session===timings.session));
  assert.equal(rows[2].error,'state_refresh_delayed');
  assert.equal(rows[4].error,'state_refresh_failed');
  assert.equal(rows[4].hostFinishedMs,123_004);
  assert.equal(rows[4].monotonicMs,123_005);
  assert.equal(rows[5].callbackMs,123_008);
  assert.doesNotMatch(JSON.stringify(rows),/PRIVATE/);
});

test('fast receipts stay visible and ordinary RPCs stay outside the trace',()=>{
  const rows=[];
  const timings=new StateRefreshTimings(row=>rows.push(row));
  const request=timings.start();
  timings.received(request.id,{hostFinishedMs:111,hostCpu:{user:233,system:344,secret:'PRIVATE'}},112);
  timings.received('not-a-state', {value:{secret:'PRIVATE'}});
  assert.equal(rows.length,2);
  assert.deepEqual(rows[1].hostCpu,{user:233,system:344});
});
