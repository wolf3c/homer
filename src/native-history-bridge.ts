import {execFileSync} from 'node:child_process';
import {createServer,STATUS_CODES,type IncomingMessage} from 'node:http';
import {PassThrough,Transform} from 'node:stream';
import {pipeline} from 'node:stream/promises';
import {Agent,ProxyAgent,Socks5ProxyAgent,request,type Dispatcher} from 'undici';
import WebSocket,{WebSocketServer,createWebSocketStream} from 'ws';
import {HttpsProxyAgent} from 'https-proxy-agent';
import {SocksProxyAgent} from 'socks-proxy-agent';

const upstreamBase='https://chatgpt.com';
const prefix='/backend-api/codex';
const responsesPath=prefix+'/responses';

function upstreamTarget(raw:string|undefined,generic:boolean){
 const path=raw?.split('?',1)[0];
 if(!raw||!path?.startsWith(generic?prefix+'/':'/')||path.startsWith('//')||/[\\#]|%2f|%5c/i.test(path)||raw.includes('#'))return;
 const target=new URL(upstreamBase+(generic?'':prefix)+raw);
 if(target.pathname===(generic?'':prefix)+path)return target;
}

const maxBytes=64*1024*1024;
const hopHeaders=['host','connection','keep-alive','transfer-encoding','te','trailer','upgrade','proxy-authorization','proxy-authenticate'];
export function forwardedHeaders(headers:IncomingMessage['headers'],websocket=false){
 const forwarded={...headers};
 const omitted=[...hopHeaders,...String(headers.connection??'').split(',').map(name=>name.trim().toLowerCase())];
 for(const key of Object.keys(forwarded))if(omitted.includes(key)||websocket&&key.startsWith('sec-websocket-'))delete forwarded[key];
 return forwarded;
}

// Project foreign plaintext reasoning onto the request only; Codex owns the untouched rollout.
export function nativeHistoryInput(input:any[]):any[]{
 return input.map(item=>{
  if(item?.type!=='reasoning'||!Array.isArray(item.content)||!item.content.length)return item;
  const content=[...(item.summary??[]),...item.content];
  if(content.some(part=>!['summary_text','reasoning_text'].includes(part?.type)||typeof part.text!=='string'))throw Error('engine_history_input_invalid');
  return {type:'message',role:'assistant',content:content.map(part=>({type:'output_text',text:part.text}))};
 });
}
// Only networking settings reach the trusted Codex transport; no other
// application environment or proxy configuration is exposed to model tools.
export function codexProxyEnvironment(
  source: NodeJS.ProcessEnv = process.env,
  systemSettings?: string,
): NodeJS.ProcessEnv {
  const proxy: NodeJS.ProcessEnv = {};
  for (const key of ["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "NO_PROXY", "http_proxy", "https_proxy", "all_proxy", "no_proxy"])
    if (source[key]) proxy[key] = source[key];
  if (["HTTP_PROXY", "HTTPS_PROXY", "ALL_PROXY", "http_proxy", "https_proxy", "all_proxy"].some(key => proxy[key]))
    return proxy;
  if (systemSettings === undefined && process.platform === "darwin") {
    try {
      systemSettings = execFileSync("/usr/sbin/scutil", ["--proxy"], { encoding: "utf8", timeout: 2000 });
    } catch {
      // Without a configured system proxy, preserve normal direct transport.
      return proxy;
    }
  }
  const value = (key: string) => systemSettings?.match(new RegExp("^\\s*" + key + "\\s*:\\s*(\\S+)\\s*$", "m"))?.[1];
  for (const kind of ["HTTP", "HTTPS"]) {
    const host = value(kind + "Proxy");
    const port = Number(value(kind + "Port"));
    if (value(kind + "Enable") === "1" && host && /^[a-zA-Z0-9.:[\]-]+$/.test(host) && Number.isInteger(port) && port > 0 && port <= 65535)
      proxy[kind + "_PROXY"] = `http://${host}:${port}`;
  }
  return proxy;
}
export function upstreamProxy(proxy:NodeJS.ProcessEnv,target:URL){
 const proxyUrl=(target.protocol==='https:'?proxy.HTTPS_PROXY??proxy.https_proxy:undefined)??proxy.HTTP_PROXY??proxy.http_proxy??proxy.ALL_PROXY??proxy.all_proxy;
 const port=target.port||(target.protocol==='https:'?'443':'80');
 const bypass=(proxy.NO_PROXY??proxy.no_proxy??'').split(/[,\s]+/).some(entry=>{
  const match=entry.toLowerCase().match(/^(.+?)(?::(\d+))?$/);if(!match||match[2]&&match[2]!==port)return false;
  const host=match[1]!.replace(/^\*?\./,'');return host==='*'||host===target.hostname||target.hostname.endsWith('.'+host);
 });
 return bypass?undefined:proxyUrl;
}
export function upstreamClient(proxyUrl?:string){
 return !proxyUrl?new Agent():/^socks5?h?:/.test(proxyUrl)?new Socks5ProxyAgent(proxyUrl.replace(/^socks5h:/,'socks5:')):new ProxyAgent(proxyUrl);
}
export async function nativeHistoryBridge(proxy:NodeJS.ProcessEnv,dispatcher?:Dispatcher){
 const proxyUrl=upstreamProxy(proxy,new URL(upstreamBase));
 const client=dispatcher??upstreamClient(proxyUrl);
 const cleanup=new Set<()=>void>();let closing:Promise<void>|undefined,genericAccount:string|undefined;
 const socketOptions={perMessageDeflate:false,maxPayload:maxBytes,closeTimeout:1000};
 const sockets=new WebSocketServer({...socketOptions,noServer:true});
 function denied(req:IncomingMessage,generic:boolean,headers:IncomingMessage['headers']){
  if(req.headers.origin||req.headers['sec-fetch-site'])return 403;
  if(generic&&(!genericAccount||headers['chatgpt-account-id']!==genericAccount))return 401;
  if(req.headers.host!=='127.0.0.1:'+String((server.address() as any).port)||!/^Bearer \S+$/.test((generic?headers:req.headers).authorization??''))return 401;
 }
 const server=createServer(async(req,res)=>{
  const abort=new AbortController();res.once('close',()=>abort.abort());
  let upload:PassThrough|undefined;
  try{
   const generic=req.url?.startsWith(prefix+'/')===true;
   const target=upstreamTarget(req.url,generic);
   if(req.headers.origin||req.headers['sec-fetch-site']){res.writeHead(403).end();return;}
   if(!target){res.writeHead(404).end();return;}
   if(!generic&&target.pathname===responsesPath&&req.method==='GET'){res.writeHead(426).end();return;}
   const project=req.method==='POST'&&target.pathname===responsesPath&&(generic||!target.search);
   const legacyImage=!generic&&req.method==='POST'&&(req.url==='/images/generations'||req.url==='/images/edits');
   const legacyModels=req.method==='GET'&&target.pathname===prefix+'/models'&&[...target.searchParams.keys()].every(key=>key==='client_version');
   if(!generic&&!project&&!legacyImage&&!legacyModels){res.writeHead(404).end();return;}
   const headers=forwardedHeaders(req.headers);
   const failure=denied(req,generic,headers);if(failure){res.writeHead(failure).end();return;}
   let body:string|Buffer|undefined;
   if(project||legacyImage){
    delete headers['content-length'];
    if(req.headers['content-encoding']){res.writeHead(415).end();return;}
    const chunks:Buffer[]=[];let size=0;
    for await(const chunk of req){size+=chunk.length;if(size>maxBytes){res.writeHead(413).end();return;}chunks.push(chunk);}
    body=Buffer.concat(chunks);
    if(project){
     try{const data=JSON.parse(body.toString('utf8'));if(!Array.isArray(data.input))throw Error();data.input=nativeHistoryInput(data.input);body=JSON.stringify(data);}catch{res.writeHead(400).end();return;}
    }
   }
   if(generic){
    delete headers.expect; // Node handles 100 Continue on this hop.
    if(body===undefined&&(req.headers['transfer-encoding']||Number(req.headers['content-length'])>0)){
     req.on('error',()=>abort.abort());
     upload=req.pipe(new PassThrough());
    }
   }
   const upstream=await request(target,{
    method:req.method as Dispatcher.HttpMethod,headers,body:upload??body,dispatcher:client,signal:abort.signal,bodyTimeout:0,
   });
   const responseHeaders=forwardedHeaders(upstream.headers);
   if(generic&&upstream.statusCode>=300&&upstream.statusCode<400)delete responseHeaders.location;
   res.writeHead(upstream.statusCode,responseHeaders);await pipeline(upstream.body,res);
  }catch{if(res.headersSent)res.destroy();else res.writeHead(502).end();}
  finally{if(upload){req.unpipe(upload);upload.destroy();req.resume();}}
 });
 server.on('upgrade',(req,socket,head)=>{
  const generic=req.url?.startsWith(prefix+'/')===true;
  socket.on('error',()=>socket.destroy());
  let answered=false;
  function reject(status:number,headers:IncomingMessage['headers']={}){
   if(socket.destroyed||answered)return;answered=true;
   const lines=[`HTTP/1.1 ${status} ${STATUS_CODES[status]??'Rejected'}`,'Connection: close'];
   const responseHeaders=forwardedHeaders(headers,true);
   if(generic&&status>=300&&status<400)delete responseHeaders.location;
   for(const [name,value]of Object.entries(responseHeaders))if(value!==undefined)for(const item of Array.isArray(value)?value:[value])lines.push(name+': '+item);
   socket.write(lines.join('\r\n')+'\r\n\r\n');
  }
  const target=upstreamTarget(req.url,generic);
  const forwarded=forwardedHeaders(req.headers,true);
  const failure=denied(req,generic,forwarded)??(closing?503:req.method!=='GET'||!target||!generic&&req.url!=='/responses'?404:undefined);
  if(failure||!target){reject(failure??404);socket.end(()=>socket.destroy());return;}
  const abort=new AbortController();
  // shortcut: pending SOCKS negotiation drains within the library's 30s limit; use a cancellable connector if immediate teardown is needed.
  const agent=!proxyUrl?undefined:/^socks5?h?:/.test(proxyUrl)?new SocksProxyAgent(proxyUrl.replace(/^socks5:/,'socks5h:')):new HttpsProxyAgent(proxyUrl,{signal:abort.signal});
  let downstream:WebSocket|undefined,upstream:WebSocket|undefined,response:IncomingMessage|undefined,disposed=false;
  const dispose=()=>{
   if(disposed)return;disposed=true;clearTimeout(timer);abort.abort();response?.destroy();upstream?.terminate();downstream?.terminate();socket.destroy();agent?.destroy();cleanup.delete(dispose);
  };
  const timer=setTimeout(()=>{reject(504);socket.end(()=>socket.destroy());upstream?.terminate();abort.abort();},15000);
  cleanup.add(dispose);socket.once('close',dispose);
  try{
   const protocols=req.headers['sec-websocket-protocol']?.split(',').map(value=>value.trim())??[];
   const options={...socketOptions,headers:forwarded as Record<string,string>,agent,followRedirects:false,signal:abort.signal};
   target.protocol='wss:';
   upstream=new WebSocket(target,protocols,options);
   upstream.on('error',()=>{if(!downstream&&!disposed){reject(502);socket.end(()=>socket.destroy());}else dispose();});
   upstream.on('unexpected-response',(_request,res)=>{
    response=res;reject(res.statusCode??502,res.headers);socket.once('finish',()=>socket.destroy());
    void pipeline(res,socket).catch(()=>{}).finally(dispose);
   });
   upstream.on('upgrade',res=>response=res);
   upstream.on('close',(code,reason)=>{
    if(downstream){if(code!==1005&&code!==1006)downstream.close(code,reason);else downstream.terminate();}
   });
   upstream.on('open',()=>{
    clearTimeout(timer);if(disposed||closing){dispose();return;}
    // Each hop has its own handshake; retain the upstream's end-to-end state.
    if(upstream!.protocol)req.headers['sec-websocket-protocol']=upstream!.protocol;
    const headers=(lines:string[])=>{
     for(const [name,value]of Object.entries(forwardedHeaders(response!.headers,true)))if(value!==undefined)for(const item of Array.isArray(value)?value:[value])lines.push(name+': '+item);
    };
    sockets.on('headers',headers);
    try{sockets.handleUpgrade(req,socket,head,peer=>{
     downstream=peer;peer.once('close',dispose);
     const streamOptions={decodeStrings:false,readableObjectMode:true,readableHighWaterMark:1};
     const local=createWebSocketStream(peer,streamOptions),remote=createWebSocketStream(upstream!,streamOptions);
     if(target.pathname!==responsesPath){
      void pipeline(local,remote).catch(()=>{});
      void pipeline(remote,local).catch(()=>{});
      return;
     }
     const project=new Transform({readableObjectMode:true,writableObjectMode:true,highWaterMark:1,decodeStrings:false,transform(message,_encoding,done){
      try{
       if(typeof message!=='string')throw Error('engine_history_message_invalid');
       const data=JSON.parse(message);if(!data||typeof data!=='object'||Array.isArray(data))throw Error('engine_history_message_invalid');
       if(data.type==='response.create'&&data.input!==undefined){if(!Array.isArray(data.input))throw Error('engine_history_input_invalid');data.input=nativeHistoryInput(data.input);message=JSON.stringify(data);}
       if(Buffer.byteLength(message)>maxBytes)throw Error('engine_history_message_too_large');done(null,message);
      }catch{done(Error('engine_history_message_invalid'));}
     }});
     void pipeline(local,project,remote).catch(()=>{});
     void pipeline(remote,local).catch(()=>{});
    });}finally{sockets.off('headers',headers);}
   });
  }catch{reject(502);socket.end(()=>socket.destroy());abort.abort();agent?.destroy();}
 });
 try{await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});}catch{sockets.close();await client.destroy();throw Error('engine_history_bridge_start_failed');}
 const baseUrl='http://127.0.0.1:'+String((server.address() as any).port);
 return {baseUrl,enableDefaultWorkspace(accountId:string){
  genericAccount=accountId;
  return baseUrl+prefix;
 },close:()=>closing??=(async()=>{
  for(const dispose of cleanup)dispose();sockets.close();
  server.closeAllConnections();await Promise.all([new Promise<void>(resolve=>server.close(()=>resolve())),client.destroy()]);
 })()};
}
