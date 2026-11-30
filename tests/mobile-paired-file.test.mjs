import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {randomUUID} from 'node:crypto';

const code=buildSync({entryPoints:['mobile/paired-file.ts'],bundle:true,write:false,format:'cjs',packages:'external'}).outputFiles[0].text;

test('native candidate saves exact basename and bytes only after the last write; cancel removes partial cache',async()=>{
 const calls=[],bytes=[],module={exports:{}};
 let finishWrite;
 class Directory{
  exists=false;
  constructor(parent,name){this.uri=(parent.uri??parent)+'/'+name;}
  create(){this.exists=true;}
  delete(){this.exists=false;calls.push('delete');}
 }
 class File{
  constructor(directory,name){this.name=name;this.uri=directory.uri+'/'+name;}
  create(){}
  open(){return {
   size:3,
   close(){calls.push('close');},
   writeBytes(value){bytes.push(...value);return new Promise(resolve=>{finishWrite=resolve;});},
  };}
 }
 const dependencies={
  'expo-file-system':{Directory,File,FileMode:{WriteOnly:1},Paths:{cache:'file:///synthetic-cache'}},
  'expo-sharing':{isAvailableAsync:async()=>true,async shareAsync(uri){calls.push(uri);}},
 };
 Function('require','module','exports',code)(name=>dependencies[name],module,module.exports);
 const make=()=>({id:randomUUID(),document:'current',nonce:'nonce'});
 const first=make(),name='原始名称.bin',downloads=module.exports.pairedDownloads(),acks=[];
 const send=(owner,action,fields)=>downloads.handle({...owner,action,...fields},()=>true,ok=>acks.push(ok));
 await send(first,'open',{filename:name,size:3});
 const pending=send(first,'write',{offset:0,data:'AAH/'});
 assert.deepEqual(acks,[true]);
 await send({...first,document:'old'},'share');
 assert.deepEqual(acks,[true,false]);assert.deepEqual(calls,[]);
 finishWrite();await pending;
 await send(first,'share');
 assert.deepEqual(acks,[true,false,true,true]);
 assert.deepEqual(bytes,[0,1,255]);
 assert.deepEqual(calls,['close','file:///synthetic-cache/homer-paired-downloads/'+first.id+'/'+name]);

 const second=make();
 await send(second,'open',{filename:name,size:3});
 const cancelled=send(second,'write',{offset:0,data:'AAH/'});
 downloads.cancel();
 finishWrite();await cancelled;
 assert.deepEqual(calls.slice(-2),['close','delete']);
 await send(second,'share');
 assert.equal(acks.at(-1),false);
});
