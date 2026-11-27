// Fixed Codex app-server with loopback Responses and a synthetic MCP peer.
import './fixtures/synthetic-home.mjs';
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {createServer} from 'node:http';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {CodexEngine,codexVersion} from '../src/engine.ts';
import {elicitationPeer} from './fixtures/mcp-elicitation-peer.mjs';

test('fixed Main and Worker roles round trip standard MCP form and URL from an actual turn',{timeout:30000},async()=>{
 const binary=process.env.HOMER_TEST_CODEX_BIN;
 assert.ok(binary,'HOMER_TEST_CODEX_BIN must select the fixed binary');
 assert.equal(codexVersion(binary),'codex-cli 0.171.0-alpha.7');
 const root=mkdtempSync(join(tmpdir(),'homer-native-mcp-'));
 const localEnv={HTTP_PROXY:'http://127.0.0.1:1',HTTPS_PROXY:'http://127.0.0.1:1',ALL_PROXY:'http://127.0.0.1:1',
  http_proxy:'http://127.0.0.1:1',https_proxy:'http://127.0.0.1:1',all_proxy:'http://127.0.0.1:1',
  NO_PROXY:'127.0.0.1',no_proxy:'127.0.0.1'};
 const prior=Object.fromEntries(Object.keys(localEnv).map(key=>[key,process.env[key]]));
 Object.assign(process.env,localEnv);
 let current,sequence=0;
 const server=createServer(async(req,res)=>{
  if(req.url==='/mcp'){
   if(req.method!=='POST'){res.writeHead(req.method==='DELETE'?200:405).end();return;}
   let body='';for await(const chunk of req)body+=chunk;
   const message=JSON.parse(body);
   current.mcp(message,res);
   if(message.id===undefined||message.id==='fixture')res.writeHead(202).end();
   return;
  }
  if(req.method!=='POST'||req.url!=='/v1/responses'){res.writeHead(404).end();return;}
  let body='';for await(const chunk of req)body+=chunk;
  const data=JSON.parse(body),seq=++sequence;
  const id='call-'+seq;
  const item=current.callId?{id:'message-'+seq,type:'message',role:'assistant',content:[{type:'output_text',text:'Synthetic done.',annotations:[]}]}:
   {id:'function-'+seq,type:'function_call',name:'ask',namespace:'mcp__fixture',call_id:id,arguments:JSON.stringify({mode:current.mode})};
  if(!current.callId)current.callId=id;
  const returned=data.input.find(item=>item.type==='function_call_output'&&item.call_id===current.callId);
  if(returned)current.returned=returned.output;
  const response={id:'response-'+seq,object:'response',model:data.model,status:'completed',output:[item],usage:{input_tokens:1,output_tokens:1,total_tokens:2}};
  const events=[{type:'response.created',response:{...response,status:'in_progress',output:[]}},{type:'response.output_item.added',output_index:0,item},{type:'response.output_item.done',output_index:0,item},{type:'response.completed',response}];
  res.writeHead(200,{'Content-Type':'text/event-stream'});
  res.end(events.map(event=>'event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n').join(''));
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 const origin='http://127.0.0.1:'+server.address().port;
 const peer=fileURLToPath(new URL('./fixtures/mcp-elicitation-peer.mjs',import.meta.url));
 try{
  for(const role of ['main','worker'])for(const transport of ['stdio','http'])for(const protocol of ['2025-11-25','2026-07-28'])
   for(const [mode,action,expected] of [['form','approve','accept'],['url','approve','accept'],['form','deny','decline'],['url','cancel','cancel'],
    ...(role==='main'&&transport==='stdio'&&protocol==='2026-07-28'?[['url-without-id',null,null]]:[])]){
    const label=[role,transport,protocol,mode,action].filter(Boolean).join('-');
    const dir=join(root,label),cwd=join(dir,'workspace'),codexHome=join(dir,'codex'),runtime=join(dir,'runtime');
    for(const path of [cwd,codexHome,runtime])mkdirSync(path,{recursive:true});
    const entry=transport==='stdio'
     ?'command='+JSON.stringify(process.execPath)+'\nargs=['+JSON.stringify(peer)+','+JSON.stringify(protocol)+']\nenv={CODEX_MCP_PROTOCOL_VERSION='+JSON.stringify(protocol)+'}'
     :'url='+JSON.stringify(origin+'/mcp')+'\nhttp_headers={"mcp-protocol-version"='+JSON.stringify(protocol)+'}';
    writeFileSync(join(codexHome,'config.toml'),`web_search="disabled"
[features]
plugins=false
apps=false
remote_models=false
mcp_2026_07_28=${protocol==='2026-07-28'}
[memories]
generate_memories=false
use_memories=false
[mcp_servers.fixture]
${entry}
`);
    const mcp=elicitationPeer(protocol,(message,res,done)=>{
     if(!done)res.writeHead(200,{'Content-Type':'text/event-stream'}).write('event: message\ndata: '+JSON.stringify(message)+'\n\n');
     else if(res.headersSent)res.end('event: message\ndata: '+JSON.stringify(message)+'\n\n');
     else res.writeHead(200,{'Content-Type':'application/json',...(message.result?.serverInfo&&protocol==='2025-11-25'?{'Mcp-Session-Id':'isolated'}:{})}).end(JSON.stringify(message));
    });
    current={mode,mcp};
    const seen=[],closed=[],invalidated=[];
    const engine=new CodexEngine({codexBin:binary,workspace:cwd,runtime,codexHome,nativeCodexHome:codexHome,baseUrl:origin+'/v1',model:'gpt-6.1-terra',requiresOpenaiAuth:false,stopGraceMs:1000},
     {role,nativeTools:role,cwd,readRoots:[],instructions:'Synthetic local only.',tools:[],onInteraction:async request=>{
      await assert.rejects(engine.request('mcpServer/tool/call',{threadId:request.threadId,server:'fixture',tool:'ask',arguments:{mode}}),/interaction_scope_denied/);
      seen.push({id:request.requestId,mode:request.elicitation?.mode,threadId:request.threadId,turnId:request.turnId});
      return {status:action==='approve'?'approved':action==='deny'?'denied':'cancelled',
       decision:{action,reason:'Captured synthetic user decision',...(mode==='form'&&action==='approve'?{content:{enabled:false,count:0}}:{})}};
     }},async()=>{throw Error('unexpected dynamic tool');});
    engine.on('interactionDelivered',id=>closed.push(id));
    engine.on('interactionInvalidated',(id,code)=>invalidated.push({id,code}));
    try{
     const threadId=await engine.start();
     let listed=false;
     for(let attempt=0;attempt<40&&!listed;attempt++){
      const inventory=await engine.request('mcpServerStatus/list',{threadId,serverName:'fixture',detail:'full'});
      listed=!!inventory.data?.find(entry=>entry.name==='fixture')?.tools?.ask;
      if(!listed)await new Promise(resolve=>setTimeout(resolve,25));
     }
     assert.equal(listed,true,label+' MCP inventory never became ready');
     let turnId;
     assert.equal((await engine.turn('Run the synthetic MCP fixture.',{onStarted:id=>{turnId=id;}})).status,'completed',label);
     assert.deepEqual(invalidated,[],label);
     if(mode==='url-without-id'){
      assert.deepEqual(seen,[],label);
      assert.deepEqual(closed,[],label);
      assert.match(JSON.stringify(current.returned),/unsupported MCP input request/,label);
      console.log(label+' rejected before Homer');
      continue;
     }
     assert.deepEqual(seen,[{id:0,mode,threadId,turnId}],label+' '+JSON.stringify(current.returned));
     assert.deepEqual(closed,[0],label);
     const output=Array.isArray(current.returned)?current.returned.at(-1)?.text:current.returned;
     const receipt=JSON.parse(output);
     const response=protocol==='2026-07-28'?receipt.response:receipt;
     if(protocol==='2026-07-28')assert.equal(receipt.state,'synthetic-state',label);
     assert.equal(response?.action,expected,label+' '+JSON.stringify(receipt));
     if(mode==='form'&&expected==='accept')assert.deepEqual(response.content,{enabled:false,count:0},label);
     console.log(label+' '+expected);
    }finally{await engine.close();}
   }
 }finally{
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
  for(const [key,value] of Object.entries(prior)){if(value===undefined)delete process.env[key];else process.env[key]=value;}
  rmSync(root,{recursive:true,force:true});
 }
});
