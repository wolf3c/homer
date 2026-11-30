import {test} from 'node:test';
import assert from 'node:assert/strict';
import {buildSync} from 'esbuild';
import {randomUUID} from 'node:crypto';

const code=buildSync({entryPoints:['mobile/paired-file.ts'],bundle:true,write:false,format:'cjs',packages:'external'}).outputFiles[0].text;

test('native candidate saves exact basename and bytes only after the last write; cancel removes partial cache',async()=>{
 const calls=[],bytes=[],module={exports:{}};
 let finishWrite,holdSmall=false,failDelete=false;
 class Directory{
  exists=false;
  constructor(parent,name){this.uri=(parent.uri??parent)+'/'+name;}
  create(){this.exists=true;}
  delete(){calls.push('delete');if(failDelete)throw Error('simulated cache failure');this.exists=false;}
 }
 class File{
  constructor(directory,name){this.name=name;this.uri=directory.uri+'/'+name;}
  create(){}
  async write(value,_options){
   if(holdSmall)await new Promise(resolve=>{finishWrite=resolve;});
   this.size=Buffer.from(value,'base64').length;
  }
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
 let completeSave;
 const first=make(),name='原始名称.bin',downloads=module.exports.pairedDownloads((uri,mime)=>{
  calls.push([uri,mime]);
  return new Promise(resolve=>{completeSave=resolve;});
 }),acks=[];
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

 const small=make();
 await send(small,'small',{filename:name,mime:'application/octet-stream',data:'AAB=',operation:'save'});
 assert.equal(acks.at(-1),false,'noncanonical base64 must be refused');
 const tooLarge=Buffer.alloc(8*1024*1024+1).toString('base64');
 await send(small,'small',{filename:name,data:tooLarge,operation:'save'});
 assert.equal(acks.at(-1),false,'encoded length can match the 8 MiB limit while decoded length exceeds it');

 holdSmall=true;
 const pendingSmall=send(small,'small',{filename:name,data:'AAE=',operation:'save'});
 await send(small,'close');
 finishWrite();await pendingSmall;
 assert.equal(acks.at(-1),false,'closing a pending small write cancels before hand-off');
 assert.equal(calls.at(-1),'delete');
 holdSmall=false;

 const saving=send(small,'small',{filename:name,mime:'application/octet-stream',data:'AAE=',operation:'save'});
 await new Promise(resolve=>setImmediate(resolve));
 assert.equal(acks.at(-1),true);
 assert.deepEqual(calls.at(-1),['file:///synthetic-cache/homer-paired-downloads/'+small.id+'/'+name,'application/octet-stream']);
 downloads.cancel();
 await send(small,'close');
 assert.equal(Array.isArray(calls.at(-1)),true,'transfer close cannot delete a handed-off file');
 await send(make(),'open',{filename:name,size:3});
 assert.equal(acks.at(-1),false,'save and receive use the same operation slot');
 failDelete=true;
 completeSave('saved');
 assert.equal(await saving,'saved');
 assert.equal(calls.at(-1),'delete');
});
