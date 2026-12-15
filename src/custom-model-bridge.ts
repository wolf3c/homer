import {createServer} from 'node:http';
import {randomUUID} from 'node:crypto';
import {readFileSync,writeFileSync,unlinkSync} from 'node:fs';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';
import {request,type Dispatcher} from 'undici';
import {upstreamClient,upstreamProxy} from './native-history-bridge.js';
import {memberCatalogPath} from './member-models.js';
import {auxiliaryDefaults,type ModelRole,type CustomUse} from './model-config.js';
import type {Config} from './config.js';

const alias={extract:'homer-internal-extract',consolidate:'homer-internal-consolidate',review:'homer-internal-review'};
const helpers=Object.keys(alias) as (keyof typeof alias)[];
function enabled(config:Config,use:CustomUse){
  const row=config.customModels?.[use];
  return !row?.disabled?row:undefined;
}
// Reloading unchanged ciphertext can lose or regain access to the key.
function routeVersion(config:Config,use:CustomUse){
  const row=enabled(config,use);
  return row?row.version+(row.key&&!row.unavailable?':ready':':unavailable'):'';
}
export function customGeneration(config:Config,role:ModelRole){
  if(!config.member||!config.dailyDeepSeek||config.desktopModelSource!=='website')return '';
  return [role,...helpers].map(use=>routeVersion(config,use)).join('');
}
export function bridgeLayout(config:Config,role:ModelRole){
  if(!customGeneration(config,role))return '';
  // A memory job can span multiple HTTP requests without an exposed job ID.
  // Keep both memory routes bound to the process that started the job.
  const review=enabled(config,'review');
  return JSON.stringify([!!enabled(config,role),review?.model,review?.unavailable,
    routeVersion(config,'extract'),routeVersion(config,'consolidate')]);
}

// Kept for the lifetime of this engine only. The model catalogue selects a
// purpose even when all five entries point at the same provider/model pair.
export async function customModelBridge(initial:Config,role:ModelRole,memberKey:string,proxy:NodeJS.ProcessEnv,
  latest:()=>Config){
  const token=randomUUID();
  const catalog=JSON.parse(readFileSync(memberCatalogPath,'utf8'));
  const catalogPath=join(initial.runtime,'models-'+randomUUID()+'.json');
  for(const model of catalog.models)model.auto_review_model_override=alias.review;
  for(const use of helpers){
    const row=enabled(initial,use);
    const slug=row&&!row.unavailable?row.model:auxiliaryDefaults[use].model;
    const template=catalog.models.find((item:any)=>item.slug===slug);
    if(!template)throw Error('engine_model_unavailable');
    catalog.models.push({...template,slug:alias[use],visibility:'hide'});
  }
  const settings={'memories.extract_model':alias.extract,'memories.consolidation_model':alias.consolidate,
    'features.enable_request_compression':false,
    ...(enabled(initial,role)||enabled(initial,'review')?{'memories.use_memories':false}:{})};
  let snapshot=initial,closing=false;
  const clients=new Map<string|undefined,Dispatcher>();
  const inFlight=new Set<Promise<void>>();
  const server=createServer((req,res)=>{
    const abort=new AbortController();
    res.once('close',()=>abort.abort());
    const reject=(status:number)=>{if(!res.headersSent)res.writeHead(status);res.end();};
    const current=snapshot;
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
      const use=helpers.find(key=>alias[key]===data.model)??role;
      const sub=data.client_metadata?.['x-openai-subagent'];
      if(!!data.text?.format?.schema?.properties?.raw_memory!==(use==='extract')||
        (sub==='guardian')!==(use==='review')||(sub==='memory_consolidation')!==(use==='consolidate')||
        (use===role&&data.model!==current.model))return reject(400);
      const memory=use==='extract'||use==='consolidate';
      const row=enabled(memory?initial:current,use);
      // Memory work can begin outside a turn. Never start a new job with
      // retired credentials. Existing streams finish on their original route.
      if(memory&&routeVersion(initial,use)!==routeVersion(latest(),use))return reject(409);
      const endpoint=row?row.url:current.desktopConnection![role].baseUrl;
      const key=row?row.key:memberKey;
      if(!key||row?.unavailable)return reject(503);
      if(use!==role){
        data.model=row?.model??auxiliaryDefaults[use as keyof typeof alias].model;
        if(row)data.reasoning={...data.reasoning,effort:row.effort};
        if(data.client_metadata)delete data.client_metadata['x-codex-turn-metadata'];
      }
      // Native resume also replays the old developer block even when
      // memories.use_memories is now false. Preserve the other instructions.
      if(row)for(const item of data.input){
        if(item?.role==='developer'&&Array.isArray(item.content))
          item.content=item.content.filter((part:any)=>!part?.text?.startsWith('## Memory\n'));
      }
      const target=new URL(endpoint+'/responses');
      const via=upstreamProxy(proxy,target);
      if(!clients.has(via))clients.set(via,upstreamClient(via));
      const upstream=await request(target,{dispatcher:clients.get(via),method:'POST',signal:abort.signal,
        headers:{authorization:'Bearer '+key,'content-type':'application/json',accept:'text/event-stream'},
        body:JSON.stringify(data)});
      if(upstream.statusCode!==200){
        // Preserve the trusted gateway's quota and model error details for
        // native classification. Never forward an arbitrary provider's body.
        if(!row&&use===role&&upstream.statusCode>=400){
          res.writeHead(upstream.statusCode,{'content-type':'application/json'});
          await pipeline(upstream.body,res);return;
        }
        upstream.body.destroy();
        return reject(upstream.statusCode>=400?upstream.statusCode:502);
      }
      res.writeHead(200,{'content-type':'text/event-stream'});
      await pipeline(upstream.body,res);
    };
    const job=forward().catch(()=>{if(!res.headersSent)reject(502);else res.destroy();}).finally(()=>inFlight.delete(job));
    inFlight.add(job);
  });
  writeFileSync(catalogPath,JSON.stringify(catalog),{mode:0o600,flag:'wx'});
  try{await new Promise<void>((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});}
  catch{unlinkSync(catalogPath);throw Error('engine_history_bridge_start_failed');}
  const baseUrl='http://127.0.0.1:'+String((server.address() as any).port)+'/v1';
  return {baseUrl,token,catalogPath,settings,
    get customRole(){return !!enabled(snapshot,role);},
    beginTurn(config:Config){snapshot=config;},
    async drain(){closing=true;await Promise.all(inFlight);},
    async close(){
      closing=true;server.closeAllConnections();
      await Promise.all([new Promise<void>(resolve=>server.close(()=>resolve())),...[...clients.values()].map(c=>c.destroy())]);
      unlinkSync(catalogPath);
    }};
}
