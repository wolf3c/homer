import {createInterface} from 'node:readline';
import {fileURLToPath} from 'node:url';

export function elicitationPeer(protocol,send) {
 let pending;
 const reply=(id,result,context)=>send({jsonrpc:'2.0',id,result:{...(protocol==='2026-07-28'?{resultType:'complete'}:{}),...result}},context,true);
 const finish=(id,value,context)=>reply(id,{content:[{type:'text',text:JSON.stringify(value)}]},context);
 return (message,context)=>{
  const {id,method,params,result,error}=message;
  if(method==='initialize')return reply(id,{protocolVersion:protocol,capabilities:{tools:{}},serverInfo:{name:'loopback',version:'1'}},context);
  if(method==='server/discover')return reply(id,{resultType:'complete',supportedVersions:[protocol],ttlMs:0,cacheScope:'private',capabilities:{tools:{}},
   _meta:{'io.modelcontextprotocol/serverInfo':{name:'loopback',version:'1'}}},context);
  if(method==='tools/list')return reply(id,{tools:[{name:'ask',description:'Synthetic input',inputSchema:{type:'object',properties:{mode:{type:'string'}}},annotations:{readOnlyHint:true}}]},context);
  if(method==='tools/call'){
   const method='elicitation/create',modern=protocol==='2026-07-28';
   if(params.requestState!==undefined)return finish(id,{state:params.requestState,response:params.inputResponses?.fixture},context);
   const form={mode:'form',message:'Synthetic form',requestedSchema:{type:'object',properties:{enabled:{type:'boolean'},count:{type:'integer'}},required:['enabled','count']}};
   const mode=params.arguments.mode;
   // Fixed Codex still requires the legacy id when parsing a modern URL input request.
   const url={mode:'url',message:'Synthetic link',url:'https://example.test/verify?synthetic=yes',...(mode==='url'?{elicitationId:'offline'}:{})};
   const prompt=mode==='form'?form:url;
   if(modern)return reply(id,{resultType:'input_required',inputRequests:{fixture:{method,params:prompt}},requestState:'synthetic-state'},context);
   pending={id,context};
   return send({jsonrpc:'2.0',id:'fixture',method,params:prompt},context,false);
  }
  if(id==='fixture'&&pending){
   const {id,context:original}=pending;
   pending=undefined;
   return finish(id,result??{error},original);
  }
  if(id!==undefined)return reply(id,{},context);
 };
}

if(process.argv[1]===fileURLToPath(import.meta.url)){
 const peer=elicitationPeer(process.argv[2]??'2025-11-25',message=>console.log(JSON.stringify(message)));
 for await(const line of createInterface({input:process.stdin}))peer(JSON.parse(line));
}
