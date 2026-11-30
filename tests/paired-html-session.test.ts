import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import test from 'node:test';
import {htmlPreviewKind,pairedHtmlSession} from '../ui/paired-html-session.js';

const source={threadId:'thread',messageId:'message',destination:'file:///synthetic/report.html'};
const bytes={mime:'text/html',data:'YQ=='};
const drain=()=>new Promise(resolve=>setImmediate(resolve));

test('uses the already-read main HTML and restricts later requests and responses to the captured connection',async()=>{
 let current=true,mainReads=0,retired=0;
 const rpc:unknown[]=[];
 const replies:unknown[]=[];
 const finish:Array<(value:typeof bytes)=>void>=[];
 const session=pairedHtmlSession({current:()=>current,call:(op,input)=>{
  rpc.push({op,input});
  return new Promise(resolve=>finish.push(resolve));
 }},source,'epoch-one',async()=>{mainReads++;return bytes;},(id,file)=>replies.push({id,file}),()=>retired++);
 session.read({id:1});
 await drain();
 assert.deepEqual(replies,[{id:1,file:bytes}]);
 assert.equal(mainReads,1);
 assert.deepEqual(rpc,[]);
 session.read({id:2,resource:'css/theme.css'});
 session.read({id:3,resource:'script.js'});
 session.read({id:4,resource:'font.woff2'});
 assert.deepEqual(rpc,[
  {op:'media.file',input:{...source,resource:'css/theme.css',readEpoch:'epoch-one'}},
  {op:'media.file',input:{...source,resource:'script.js',readEpoch:'epoch-one'}},
 ]);
 current=false;
 finish[0]!(bytes);
 finish[1]!(bytes);
 await drain();
 session.read({id:5,resource:'pixel.png'});
 assert.equal(retired,1);
 assert.equal(rpc.length,2);
 assert.deepEqual(replies,[{id:1,file:bytes}]);
});

test('desktop and ordinary mobile Web keep self-contained rendering while the App uses its carrier',()=>{
 assert.equal(htmlPreviewKind('text/html',false,false),'web');
 assert.equal(htmlPreviewKind('text/html',true,true),'app');
 assert.equal(htmlPreviewKind('text/html',true,false),'app');
 assert.equal(htmlPreviewKind('text/css',true,true),undefined);
});

test('Android checks closure after registering the pending reply and before waiting',()=>{
 const code=readFileSync(new URL('../mobile/modules/homer-html-preview/android/src/main/java/com/homer/htmlpreview/HomerHtmlPreviewModule.kt',import.meta.url),'utf8');
 assert.match(code,/pending\[id\] = reply\s+if \(closed\) return denied\(\)[\s\S]*?reply\.get\(/);
 assert.match(code,/closed = true\s+pending\.values\.forEach \{ it\.complete\(null\) \}/);
});
