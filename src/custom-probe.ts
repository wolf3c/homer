import {gunzipSync,zstdDecompressSync} from 'node:zlib';
import {randomUUID} from 'node:crypto';
import {mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import type {Config} from './config.js';
import {CodexEngine} from './engine.js';
import type {ProbeGate} from './custom-model-bridge.js';
import type {RuntimeModels} from './custom-models.js';
import {recordHostTrace} from './host-state-timing.js';
import {classifyFailure,type ProbeFailure,type ProbeIssue} from './custom-service.js';

const invalid=()=>{throw Error('invalid_probe_response');};

const limit=512*1024;
type Terminal='completed'|'failed'|'incomplete'|'http';
// Validate the whole stream before releasing any bytes. Preserve the upstream
// event sequence; serialize parsed JSON once to avoid SSE parser differences.
export function checkedOutput(bytes:Buffer,onTerminal?:(status:Terminal)=>void){
  const frames=new TextDecoder('utf8',{fatal:true}).decode(bytes).replace(/\r\n?/g,'\n').split('\n\n');
  if(frames.pop()?.trim())invalid();
  const data=frames.map(frame=>{
    const lines=frame.split('\n');
    const value=lines.filter(line=>line.startsWith('data:')).map(line=>line.slice(5)).join('\n').trim();
    const names=lines.filter(line=>line==='event'||line.startsWith('event:')).map(line=>line.replace(/^event:? ?/,''));
    return {value,names};
  }).filter(frame=>frame.value);
  if(data.at(-1)?.value==='[DONE]')data.pop();
  const events=data.map(({value,names})=>{
    const event=JSON.parse(value);
    if(names.some(name=>name!==event?.type))invalid();
    return event;
  });
  // HTTP EOF (even a clean one) does not confirm that inference ended.
  const terminal=['response.completed','response.failed','response.incomplete'];
  const last=events.at(-1);
  if(!terminal.includes(last?.type)||last.response?.status!==last.type.slice('response.'.length))invalid();
  if(last.type==='response.completed'&&last.response.error!=null)invalid();
  let responseId:string|undefined;
  for(const event of events){
    if(typeof event?.type!=='string'||event.type==='error')invalid();
    if(event!==last){
      const status=event.response?.status;
      if(terminal.includes(event.type)||event.response?.error!=null||status!=null&&!['queued','in_progress'].includes(status))invalid();
    }
    for(const id of [event?.response?.id,event?.response_id]){
      if(id===undefined)continue;
      responseId??=id;
      if(!id||typeof id!=='string'||responseId!==id)invalid();
    }
  }
  onTerminal?.(last.response.status);
  if(last.type!=='response.completed')invalid();
  let output:any,added:any,done:any,stream='';
  let deltas:string|undefined,finishedText:string|undefined;
  for(const e of events){
    // Optional Responses metadata has no output semantics. Never relay it to the probe.
    if(e.type==='response.metadata'&&e.metadata&&typeof e.metadata==='object'&&!Array.isArray(e.metadata)&&
       Object.keys(e).every(key=>['type','metadata','response_id','sequence_number'].includes(key)))continue;
    if(!/^response\.(created|in_progress|output_item\.(added|done)|content_part\.(added|done)|output_text\.(delta|done)|reasoning(_summary)?_text\.(delta|done)|reasoning_summary_part\.(added|done)|completed)$/.test(e.type))invalid();
    if(e.type==='response.output_text.delta'||e.type==='response.output_text.done'){
      if(e.type.endsWith('.delta')){
        if(typeof e.delta!=='string')invalid();
        deltas=(deltas??'')+e.delta;
      }else{
        if(typeof e.text!=='string')invalid();
        finishedText=(finishedText??'')+e.text;
      }
    }
    if(e.type.startsWith('response.output_item.')){
      const item=e.item;
      if(item.type!=='reasoning'){
        if(item.type!=='message'||item.role!=='assistant')invalid();
        if(done)invalid();
        if(e.type.endsWith('.added')){
          if(added)invalid();
          added=item;
        }else done=item;
      }
    }
    if(e.type!=='response.completed'&&e.response?.output?.length)invalid();
    if(e.type==='response.completed'){
      if(e.response?.status!=='completed'||!Array.isArray(e.response.output))invalid();
      output=e.response.output.filter((item:any)=>item.type!=='reasoning');
    }
    stream+='data: '+JSON.stringify(e)+'\n\n';
  }
  if(!done||output?.length!==1||done.type!==output[0].type||done.id!==output[0].id)invalid();
  if(added&&(added.id!==done.id||added.call_id!==done.call_id))invalid();
  const message=(item:any)=>{
    if(item.role!=='assistant'||!Array.isArray(item.content)||item.content.some((p:any)=>p.type!=='output_text'||typeof p.text!=='string'))invalid();
    return item.content.map((p:any)=>p.text).join('') as string;
  };
  const text=message(done);
  if(!text.trim()||text!==message(output[0])||deltas!==undefined&&deltas!==text||finishedText!==undefined&&finishedText!==text)invalid();
  return {stream,text:text.trim()};
}

export async function probeNative(source:Config,rows:RuntimeModels,cancel:AbortSignal,requestId?:string):Promise<ProbeIssue|undefined>{
  const root=mkdtempSync(join(process.platform==='darwin'?'/private/tmp':tmpdir(),'homer-probe-')),home=join(root,'codex'),workspace=join(root,'workspace');
  const config:Config={workspace,codexHome:home,nativeCodexHome:home,runtime:root,codexBin:source.codexBin,
    desktopResources:source.desktopResources,desktopModelSource:'website',dailyDeepSeek:true,pauseOldDesktopWork:true,
    desktopConnection:source.desktopConnection,member:{subject:'probe',overrides:{}},customModels:rows,
    model:'unused',requiresOpenaiAuth:false,stopGraceMs:1000};
  const marker=randomUUID(),target=rows.choices!.main!;
  const signal=AbortSignal.any([cancel,AbortSignal.timeout(30000)]);
  let failure:ProbeFailure|undefined,terminal:Terminal|undefined,status:number|undefined;
  let sent=false,verified=false;
  const started=Date.now();
  const trace=(result:ProbeFailure|'ok')=>recordHostTrace('custom_probe',{requestId,use:'catalog',model:target.model,
    request:Number(sent),elapsedMs:Date.now()-started,status,result,terminal:terminal??'unknown'});
  const gate:ProbeGate={home:join(root,'home'),signal,
    allow(data){
      signal.throwIfAborted();
      return !sent&&!data.client_metadata?.['x-openai-subagent']&&data.model===target.model&&
        data.reasoning?.effort===target.effort&&data.stream===true&&data.store===false&&
        data.input.some((i:any)=>i.role==='user'&&i.content?.some((p:any)=>p.text?.includes(marker)));
    },
    sending(){sent=true;},
    async inspect(httpStatus,headers,stream){
      status=httpStatus;
      const chunks:Buffer[]=[];let size=0;
      for await(const chunk of stream){
        if((size+=chunk.length)>limit)invalid();
        chunks.push(chunk);
      }
      let bytes:Buffer=Buffer.concat(chunks);
      const encoding=headers['content-encoding'];
      if(encoding==='gzip')bytes=gunzipSync(bytes,{maxOutputLength:limit});
      else if(encoding==='zstd')bytes=zstdDecompressSync(bytes,{maxOutputLength:limit});
      else if(encoding&&encoding!=='identity')invalid();
      // Headers alone do not prove that an attempt finished.
      if(status!==200){
        if(status>=300)terminal='http';
        let code;
        try{code=JSON.parse(bytes.toString('utf8'))?.error?.code;}catch{}
        failure=classifyFailure(status,code);
        invalid();
      }
      const {stream:checked}=checkedOutput(bytes,state=>{terminal=state;});
      // Some gateways omit Content-Type. Require the same complete SSE sequence above.
      const mime=headers['content-type'];
      if(mime!==undefined&&!/^text\/event-stream(?:;|$)/i.test(String(mime)))invalid();
      verified=true;
      return checked;
    }};
  const engine=new CodexEngine(config,{role:'main',cwd:workspace,readRoots:[],instructions:'Synthetic isolated service check.',
    probe:gate,tools:[]},async()=>invalid());
  const abort=()=>{void engine.close().catch(()=>{});};
  signal.addEventListener('abort',abort,{once:true});
  try{
    for(const dir of [home,workspace,gate.home])mkdirSync(dir,{mode:0o700});
    writeFileSync(join(home,'config.toml'),'sandbox_mode="workspace-write"\n');
    signal.throwIfAborted();
    await engine.start();
    const result=await engine.turn(marker+' Reply only with OK.');
    if(!verified||result.status!=='completed'||!result.text||signal.aborted)invalid();
    trace('ok');
  }catch{
    cancel.throwIfAborted();
    const result=signal.aborted?'connection':failure??(terminal?'response':'connection');
    trace(result);
    return {failure:result,status};
  }
  finally{
    signal.removeEventListener('abort',abort);
    if(!await engine.close())throw Error('probe_exit_unconfirmed');
    rmSync(root,{recursive:true,force:true});
  }
}
