import test from 'node:test';
import assert from 'node:assert/strict';
import {ReceptionTimings} from '../src/reception-timings.js';
import {homerWebBridge} from '../src/web-homer.js';
import {Homer} from '../src/service.js';
import {Files} from '../src/files.js';
import {startHostStateTiming,trackMainNativeTurn,recordHistoryTurnBoundaries} from '../src/host-state-timing.js';
import {historyFixture} from './web-history-loading-fixture.js';

test('state read measurements preserve values and failures without retaining read content',()=>{
 const timings=new ReceptionTimings();
 try{
  const value={private:'SYNTHETIC_PRIVATE_READ'};
  assert.equal(timings.measure('state_history',()=>value),value);
  const failure=Error('SYNTHETIC_PRIVATE_ERROR');
  assert.throws(()=>timings.measure('state_history',()=>{throw failure;}),error=>error===failure);
  const records=timings.read().records;
  assert.deepEqual(records.map(row=>row.phase),['state_history','state_history']);
  assert.ok(records.every(row=>Number.isFinite(row.durationMs)&&row.durationMs!>=0));
  assert.equal(JSON.stringify(records).includes('SYNTHETIC_PRIVATE'),false);
 }finally{timings.close();}
});

test('paged state reads expose their duration without changing persisted facts',async()=>{
 const f=historyFixture(20),timings=new ReceptionTimings();
 const app=Object.assign(Object.create(Homer.prototype),f,{files:new Files('.codex/scratch/deepseek-adaptation-20261028/unused-state-workspace'),workers:new Map(),receptionTimings:timings,registerWebSurface(){}}) as Homer;
 try{
  const bridge=homerWebBridge(app);app.webHistoryPages();
  const before=f.store.db.prepare('SELECT total_changes() n').get()!.n;
  const history=await bridge.history!.state();
  assert.equal(history.threadId,'synthetic-history');assert.ok(history.messages.length>0);
  assert.ok(timings.read().records.some(row=>row.phase==='state_history'&&Number.isFinite(row.durationMs)));
  assert.equal(f.store.db.prepare('SELECT total_changes() n').get()!.n,before);
  assert.equal(JSON.stringify(timings.read()).includes('合成问题'),false);
 }finally{timings.close();f.close();}
});

test('turn diagnostics match only text and terminal evidence in the actual history snapshot',async()=>{
 const f=historyFixture(3),rows:object[]=[];
 const app=Object.assign(Object.create(Homer.prototype),f,{workers:new Map(),registerWebSurface(){}}) as Homer;
 const id='node-2',turn='turn-2',refresh='synthetic-refresh';
 const node=JSON.parse(f.store.meta('publicMainNode:v1:'+id)!);
 const save=()=>f.store.setMeta('publicMainNode:v1:'+id,JSON.stringify(node));
 node.state='working';node.status='running';delete node.final;delete node.endEventId;
 save();
 try{
  const history=homerWebBridge(app).history!;
  const empty=await history.state();
  startHostStateTiming(row=>rows.push(row));
  trackMainNativeTurn(turn,257,42);
  assert.equal(recordHistoryTurnBoundaries(empty,refresh),false);
  f.processes.agent(id,{turnId:turn,itemId:'synthetic-item',phase:'final_answer',delta:'PRIVATE-TURN-CONTENT',completed:false});
  const stream=await history.state();
  assert.equal(recordHistoryTurnBoundaries(stream,refresh),true);
  assert.equal(recordHistoryTurnBoundaries(empty,'wrong-refresh'),false);
  assert.equal(recordHistoryTurnBoundaries(stream,'old-snapshot'),false);
  const settled=JSON.parse(f.store.meta('publicMainNode:v1:'+id)!);
  Object.assign(node,settled,{state:'worked',status:'completed',endEventId:'turn:'+turn+':terminal:completed'});
  save();
  assert.equal(recordHistoryTurnBoundaries(await history.state(),'terminal-refresh'),true);
  assert.deepEqual(rows.map(({event,refreshId,enginePid,turn,boundary}:any)=>({event,refreshId,enginePid,turn,boundary})),[
   {event:'history_turn_boundary',refreshId:refresh,enginePid:257,turn:42,boundary:'text'},
   {event:'history_turn_boundary',refreshId:'terminal-refresh',enginePid:257,turn:42,boundary:'terminal'},
  ]);
  assert.doesNotMatch(JSON.stringify(rows),/PRIVATE-TURN-CONTENT|turn-2|node-2/);
 }finally{f.close();}
});
