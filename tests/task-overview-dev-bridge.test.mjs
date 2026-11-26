import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

// Exercise the real development bridge object without starting Homer or loading config.
const source=readFileSync(new URL('../scripts/dev.mjs',import.meta.url),'utf8');
const ast=ts.createSourceFile('dev.mjs',source,ts.ScriptTarget.Latest,true,ts.ScriptKind.JS);
let initializer;
function visit(node){
 if(ts.isPropertyAssignment(node)&&node.name.getText(ast)==='taskOverview'){
  assert.equal(initializer,undefined,'one development task bridge');
  initializer=node.initializer.getText(ast);
 }
 ts.forEachChild(node,visit);
}
visit(ast);
assert.ok(initializer,'development bridge declares task overview');
test('development task overview forwards the archive request',()=>{
 const input={threadId:'synthetic-thread',readEpoch:'synthetic-epoch',taskId:'synthetic-task',expectedRevision:1,operationId:'synthetic-operation'};
 const receipt={state:'archived',revision:2};
 const bridge=vm.runInNewContext('('+initializer+')',{invokeWeb:(method,request)=>{
  assert.equal(method,'taskOverview.archive');
  assert.deepEqual(request,input);
  return receipt;
 }});
 assert.equal(bridge.archive(input),receipt);
});
for(const [name,args,input] of [
 ['list',[],null],
 ['list',[{view:'archived',before:42}],{view:'archived',before:42}],
 ['progress',['synthetic-root'],{id:'synthetic-root'}],
 ['detail',['synthetic-root'],{id:'synthetic-root'}],
 ['detail',['synthetic-task',{workerId:'synthetic-worker',after:20}],{id:'synthetic-task',workerId:'synthetic-worker',after:20}],
 ['summary',['synthetic-root'],{id:'synthetic-root'}],
 ['origin',['synthetic-root','synthetic-message'],{id:'synthetic-root',messageId:'synthetic-message'}],
])test('development task overview '+name+' passes its exact read request',()=>{
 const calls=[];
 const bridge=vm.runInNewContext('('+initializer+')',{invokeWeb:(...args)=>{calls.push(args);return 'synthetic-read';}});
 assert.equal(bridge[name](...args),'synthetic-read');
 assert.equal(calls.length,1);
 const expected=input===undefined?['taskOverview.'+name]:['taskOverview.'+name,input];
 assert.deepEqual(JSON.parse(JSON.stringify(calls[0])),expected);
});
