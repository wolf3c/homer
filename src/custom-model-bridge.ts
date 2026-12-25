import {gunzipSync,zstdDecompressSync} from 'node:zlib';
import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {writeFileSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {request,type Dispatcher} from 'undici';
import {engineVersion} from './custom-service.js';
import type {IncomingHttpHeaders} from 'node:http';
import {forwardedHeaders,upstreamClient,upstreamProxy} from './native-history-bridge.js';
import {customServiceModels} from './member-models.js';
import {auxiliaryDefaults} from './model-config.js';
import type {Config} from './config.js';

export async function customResponseBytes(headers:IncomingHttpHeaders,stream:AsyncIterable<Buffer>){
  const limit=512*1024;
  const chunks:Buffer[]=[];let size=0;
  for await(const chunk of stream){
    if((size+=chunk.length)>limit)throw Error('invalid_probe_response');
    chunks.push(chunk);
  }
  let bytes:Buffer=Buffer.concat(chunks);
  const encoding=headers['content-encoding'];
  if(encoding==='gzip')bytes=gunzipSync(bytes,{maxOutputLength:limit});
  else if(encoding==='zstd')bytes=zstdDecompressSync(bytes,{maxOutputLength:limit});
  else if(encoding&&encoding!=='identity')throw Error('invalid_probe_response');
  return bytes;
}

export type ProbeGate={
  home:string;signal:AbortSignal;
  allow:(body:any)=>boolean;
  sending:()=>void;
  inspect:(status:number,headers:IncomingHttpHeaders,stream:AsyncIterable<Buffer>)=>Promise<string>;
};
// The desktop commits connection changes only after this host has stopped.
export async function customModelBridge(initial:Config,proxy:NodeJS.ProcessEnv,probe?:ProbeGate){
  const service=initial.customModels;
  if(!service?.key||!service.url||!service.batch||service.invalid||service.unavailable)throw Error('engine_model_unavailable');
  const {key,batch}=service;
  const choices=probe?auxiliaryDefaults:service.choices;
  if(!choices?.review||!choices.extract||!choices.consolidate)throw Error('engine_model_unavailable');
  const token=randomUUID(),contextError=randomUUID();
  const catalog={models:customServiceModels().map(model=>({...model,auto_review_model_override:choices.review!.model}))};
  const catalogPath=join(initial.runtime,'models-'+randomUUID()+'.json');
  const settings={'memories.extract_model':choices.extract.model,'memories.consolidation_model':choices.consolidate.model,
    'features.enable_request_compression':false,'memories.use_memories':false};
  const target=new URL(service.url+'/responses');
  let client:Dispatcher|undefined;
  let closing=false;
  const inFlight=new Set<Promise<void>>();
  const server=createServer((req,res)=>{
    const abort=new AbortController();
    res.once('close',()=>abort.abort());
    const reject=(status:number)=>{if(!res.headersSent)res.writeHead(status);res.end();};
    const forward=async()=>{
      if(closing||req.headers.host!==new URL(baseUrl).host||req.headers.origin||req.headers['sec-fetch-site']||
          req.headers.authorization!=='Bearer '+token)return reject(403);
      if(req.method!=='POST'||req.url!=='/v1/responses'||req.headers['content-encoding'])return reject(400);
      const chunks:Buffer[]=[];let size=0;
      for await(const chunk of req){
        size+=chunk.length;if(size>64*1024*1024)return reject(413);
        chunks.push(chunk);
      }
      const data=JSON.parse(Buffer.concat(chunks).toString('utf8'));
      if(!Array.isArray(data.input)||Object.hasOwn(data,'previous_response_id'))return reject(400);
      if(!batch.available.includes(data.model)||probe&&!probe.allow(data))return reject(403);
      // Native resume also replays the old developer block even when
      // memories.use_memories is now false. Preserve the other instructions.
      for(const item of data.input){
        if(item?.role==='developer'&&Array.isArray(item.content))
          item.content=item.content.filter((part:any)=>!part?.text?.startsWith('## Memory\n'));
      }
      const headers=forwardedHeaders(req.headers);
      for(const name of Object.keys(headers)){
        if(['content-length','cookie','cookie2','chatgpt-account-id','openai-organization','openai-project','x-api-key'].includes(name))delete headers[name];
      }
      if(batch.compatible.includes(data.model)){
        // Keep the bundled engine's actual OS and architecture in the Codex TUI UA.
        const platform=headers['user-agent']?.match(/^homer\/[^ ]+ (\([^)]+\))/)?.[1];
        if(!platform)return reject(403);
        headers['user-agent']=`codex-tui/${engineVersion} ${platform} xterm-256color (codex-tui; ${engineVersion})`;
      }
      if(probe)headers['accept-encoding']='identity';
      headers.authorization='Bearer '+key;
      const signal=probe?AbortSignal.any([probe.signal,abort.signal]):abort.signal;
      probe?.sending();
      client??=upstreamClient(upstreamProxy(proxy,target));
      const upstream=await request(target,{dispatcher:client,method:'POST',signal,headers,
        body:JSON.stringify(data)});
      if(probe){
        const verified=await probe.inspect(upstream.statusCode,upstream.headers,upstream.body);
        res.writeHead(200,{'content-type':'text/event-stream'}).end(verified);
        return;
      }
      if(upstream.statusCode===400){
        // A native context_length_exceeded can retry compaction after dropping older input.
        const timer=setTimeout(()=>abort.abort(),2000);
        try{
          const bytes=await customResponseBytes(upstream.headers,upstream.body);
          if(JSON.parse(bytes.toString('utf8'))?.error?.code==='context_length_exceeded'){
            res.writeHead(400).end(contextError);
            return;
          }
        }catch{}finally{clearTimeout(timer);}
      }
      if(upstream.statusCode!==200){
        upstream.body.destroy();
        return reject(upstream.statusCode>=400?upstream.statusCode:502);
      }
      const encoding=upstream.headers['content-encoding'];
      res.writeHead(200,{'content-type':'text/event-stream',...(typeof encoding==='string'?{'content-encoding':encoding}:{})});
      await pipeline(upstream.body,res);
    };
    const job=forward().catch(()=>{if(!res.headersSent)reject(502);else res.destroy();}).finally(()=>inFlight.delete(job));
    inFlight.add(job);
  });
  writeFileSync(catalogPath,JSON.stringify(catalog),{mode:0o600,flag:'wx'});
  try{await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});}
  catch{unlinkSync(catalogPath);throw Error('engine_history_bridge_start_failed');}
  const baseUrl='http://127.0.0.1:'+String((server.address() as any).port)+'/v1';
  return {baseUrl,token,contextError,catalogPath,settings,
    async drain(){closing=true;await Promise.all(inFlight);},
    async close(){
      closing=true;server.closeAllConnections();
      await Promise.all([new Promise<void>(resolve=>server.close(()=>resolve())),client?.destroy()]);
      unlinkSync(catalogPath);
    }};
}
