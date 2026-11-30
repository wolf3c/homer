import {request} from 'node:http';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWebServer,fetch} from './web-connected-fixture.js';
import type {WebBridge} from '../src/web-contract.js';
test('task overview routes require loopback Host/Origin, offer GET only and never invoke snapshot/state or mutation paths',async()=>{
 let lists=0,details=0,summaries=0,origins=0;const pages:unknown[]=[];
 const denied=async()=>{throw Error('forbidden_call');};
 const bridge:WebBridge={submit:denied,respond:denied,taskOverview:{list:async page=>{pages.push(page);lists++;return {tasks:[]};},detail:async id=>{details++;return {taskId:id,runs:[]};},summary:async id=>{summaries++;return {taskId:id,runs:[],artifacts:[]};},origin:async()=>{origins++;throw Error('task_origin_not_found');}}};
 const server=await createWebServer({bridge,port:0});
 try{
  const local=await globalThis.fetch(server.url+'/api/tasks');assert.equal(local.status,200,'loopback read needs no pairing');
  assert.equal((await fetch(server.url+'/api/tasks',{headers:{Origin:'https://untrusted.example'}})).status,403);
  assert.deepEqual(await local.json(),{tasks:[]});
  const deniedHost=await new Promise<number|undefined>((accept,reject)=>{const req=request(server.url+'/api/tasks',{headers:{Host:'untrusted.example'}},response=>{response.resume();response.on('end',()=>accept(response.statusCode));});req.on('error',reject);req.end();});
  assert.equal(deniedHost,403,'raw HTTP verifies Host without fetch rewriting it');
  assert.deepEqual(await (await fetch(server.url+'/api/tasks/task-synthetic')).json(),{taskId:'task-synthetic',runs:[]});
  assert.equal((await fetch(server.url+'/api/tasks/task-synthetic?path=elsewhere')).status,400);
  assert.equal((await fetch(server.url+'/api/tasks',{method:'POST',headers:{Origin:server.url,'Content-Type':'application/json'},body:'{}'})).status,404);
  assert.deepEqual(await (await fetch(server.url+'/api/tasks/list/archived/before/20')).json(),{tasks:[]});
  assert.deepEqual(pages,[undefined,{view:'archived',before:20}]);
  assert.equal((await fetch(server.url+'/api/tasks/list/archived/before/9999999999999999')).status,409);
  assert.equal((await fetch(server.url+'/api/tasks/list/archived',{headers:{Origin:'https://untrusted.example'}})).status,403);
  assert.equal((await fetch(server.url+'/api/tasks/list/needsUser')).status,404);
  assert.equal(lists,2);assert.equal(details,1);
  assert.deepEqual(await (await fetch(server.url+'/api/tasks/task-synthetic/summary')).json(),{taskId:'task-synthetic',runs:[],artifacts:[]});
  assert.equal((await fetch(server.url+'/api/tasks/task-synthetic/origin/message-synthetic')).status,409);
  assert.equal((await fetch(server.url+'/api/tasks/task-synthetic/summary',{headers:{Origin:'https://untrusted.example'}})).status,403);
  assert.equal((await fetch(server.url+'/api/tasks/task-synthetic/origin/message-synthetic?path=elsewhere')).status,400);
  assert.equal((await fetch(server.url+'/api/tasks/task-synthetic/summary',{method:'POST',headers:{Origin:server.url,'Content-Type':'application/json'},body:'{}'})).status,404);
  assert.equal(summaries,1);assert.equal(origins,1);
 }finally{await server.close();}
});

test('recent and around task routes use the existing read boundary and preserve stale-cursor errors',async()=>{
 const seen:unknown[]=[];
 const denied=async()=>{throw Error('forbidden_call');};
 const bridge:WebBridge={submit:denied,respond:denied,taskOverview:{
  detail:denied,list:async page=>{seen.push(page);if(page?.cursor)throw Error('task_overview_cursor_stale');return {tasks:[]};},
 }};
 const server=await createWebServer({bridge,port:0});
 try{
  const list=server.url+'/api/tasks/list/';
  for(const path of ['visible/recent','around/task-id'])assert.equal((await fetch(list+path)).status,200);
  const stale=await fetch(list+'visible/recent/before/dGVzdA');
  assert.equal(stale.status,409);
  assert.deepEqual(await stale.json(),{error:'task_overview_cursor_stale'});
  assert.equal((await fetch(list+'around/task-id',{headers:{Origin:'https://untrusted.example'}})).status,403);
  assert.deepEqual(seen,[{recent:true},{around:'task-id'},{recent:true,cursor:'dGVzdA'}]);
 }finally{await server.close();}
});
