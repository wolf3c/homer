#!/usr/bin/env node
// No account, network or persistent data.
import { createInterface } from 'node:readline';
import { closeSync, existsSync } from 'node:fs';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
const eof=process.argv.includes('model="eof"'), exit=process.argv.includes('model="exit"');
const epipe=process.argv.includes('model="epipe"');
const heldStdout=process.argv.includes('model="held-stdout"');
const send=message=>process.stdout.write(JSON.stringify(message)+'\n');
const lines=createInterface({input:process.stdin});
lines.on('line',line=>{
 const request=JSON.parse(line);
 if(epipe||heldStdout){
  const reply=result=>send({id:request.id,result});
  const event=(method,params={})=>send({method,params:{threadId:'thread',...params}});
  switch(request.method){
   case 'initialize': return reply({userAgent:'synthetic/0.171.0-alpha.7',codexHome:process.env.CODEX_HOME});
   case 'config/read': return reply({config:{features:{memories:true},memories:{dedicated_tools:true}},layers:[]});
   case 'environment/info': return reply({shell:'/bin/sh'});
   case 'model/list': return reply({data:[]});
   case 'thread/start': return reply({thread:{id:'thread'}});
   case 'thread/backgroundTerminals/list': return reply({data:[]});
   case 'thread/read': {
    if(!heldStdout)return;
    if(request.params.confirmed)return reply({received:true});
    // This descendant survives the original process and keeps its pipe open.
    const holder=spawn(process.execPath,['-e',`
      const fs=require('node:fs');
      const [release,done]=process.argv.slice(1);
      const deadline=Date.now()+1200;
      const timer=setInterval(()=>{
        if(!fs.existsSync(release)&&Date.now()<deadline)return;
        clearInterval(timer);
        fs.writeFileSync(done,'');
      },10);
    `,join(process.env.CODEX_HOME,'release-stdout'),join(process.env.CODEX_HOME,'released-stdout')],{
     detached:true,stdio:['ignore',process.stdout,'ignore'],
    });
    holder.unref();
    const delta={method:'item/agentMessage/delta',params:{threadId:'thread',turnId:'turn',itemId:'reply',delta:'received prefix'}};
    process.stdout.write(JSON.stringify(delta)+'\n',()=>process.exit(0));
    return;
   }
   case 'turn/start': {
    reply({turn:{id:'turn'}});
    if(heldStdout)return;
    process.stdin.once('close',()=>{
     try{closeSync(0);}catch(error){if(error.code!=='EBADF')throw error;}
     event('account/updated');
     let ticks=0;
     const timer=setInterval(()=>{
      if(!existsSync(join(process.env.CODEX_HOME,'stdin-error'))){
       if(++ticks>=300)process.exit(1);
       return;
      }
      clearInterval(timer);
      event('turn/completed',{turn:{id:'turn',status:'completed',itemsView:'full',items:[
       {id:'reply',type:'agentMessage',phase:'final_answer',text:'terminal after write failure'},
      ]}});
     },10);
    });
    lines.close();
    process.stdin.destroy();
    return;
   }
  }
 }
 if(request.method==='initialize') {
  if(exit)process.exit(0);
  if(eof)process.stdout.end();
 }
});
