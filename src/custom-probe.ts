import {gunzipSync,zstdDecompressSync} from 'node:zlib';
import {randomUUID} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import {existsSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {setTimeout as delay} from 'node:timers/promises';
import type {Config} from './config.js';
import {CodexEngine} from './engine.js';
import type {ProbeGate} from './custom-model-bridge.js';
import type {RuntimeModels} from './custom-models.js';
import type {CustomUse} from './model-config.js';
import {classifyFailure,type ProbeFailure} from './custom-service.js';

const invalid=()=>{throw Error('invalid_probe_response');};
const textItem=(text:string)=>({type:'message',role:'assistant',content:[{type:'output_text',text,annotations:[]}]});

const limit=512*1024;
type CheckTool='exec'|'homer_check';
const expression='text("verified")';
function matchesProbeInput(tool:CheckTool,input:unknown){
  return typeof input==='string'&&input.trim()===(tool==='exec'?expression:'{}');
}

// Validate the whole stream before releasing any bytes. Preserve the upstream
// event sequence; serialize parsed JSON once to avoid SSE parser differences.
export function checkedOutput(bytes:Buffer,tool?:CheckTool,onTerminal?:()=>void){
  const frames=new TextDecoder('utf8',{fatal:true}).decode(bytes).replace(/\r\n?/g,'\n').split('\n\n');
  if(frames.pop()?.trim())invalid();
  const data=frames.map(frame=>frame.split('\n').filter(line=>line.startsWith('data:')).map(line=>line.slice(5)).join('\n').trim()).filter(Boolean);
  if(data.at(-1)==='[DONE]')data.pop();
  const events=data.map(value=>JSON.parse(value));
  // HTTP EOF (even a clean one) does not confirm that inference ended.
  if(!events.some(e=>['response.completed','response.failed','response.incomplete','error'].includes(e?.type)))invalid();
  onTerminal?.();
  let output:any,added:any,done:any,stream='',args='';
  let responseId:string|undefined,deltas:string|undefined,finishedText:string|undefined;
  for(const e of events){
    if(output||typeof e.type!=='string'||e.response?.error!=null)invalid();
    if(e.response?.id!=null){
      responseId??=e.response.id;
      if(typeof responseId!=='string'||responseId!==e.response.id)invalid();
    }
    // Optional Responses metadata has no output semantics. Never relay it to the probe.
    if(e.type==='response.metadata'&&e.metadata&&typeof e.metadata==='object'&&!Array.isArray(e.metadata)&&
       Object.keys(e).every(key=>['type','metadata','response_id','sequence_number'].includes(key)))continue;
    if(tool&&/^response\.(custom_tool_call_input|function_call_arguments)\.(delta|done)$/.test(e.type)){
      if(e.type.endsWith('.delta'))args+=e.delta;
      else if(!matchesProbeInput(tool,e.input??e.arguments))invalid();
    }else if(!/^response\.(created|in_progress|output_item\.(added|done)|content_part\.(added|done)|output_text\.(delta|done)|reasoning(_summary)?_text\.(delta|done)|reasoning_summary_part\.(added|done)|completed)$/.test(e.type))invalid();
    if(e.type==='response.output_text.delta'||e.type==='response.output_text.done'){
      if(tool)invalid();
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
        if(tool){
          const input=tool==='exec'?item.input:item.arguments;
          if(item.type!==(tool==='exec'?'custom_tool_call':'function_call')||item.name!==tool||
             (input||e.type.endsWith('.done'))&&!matchesProbeInput(tool,input))invalid();
        }else if(item.type!=='message'||item.role!=='assistant')invalid();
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
  if(tool){
    if(done.call_id!==output[0].call_id||tool!==output[0].name||
       !matchesProbeInput(tool,tool==='exec'?output[0].input:output[0].arguments)||
       args&&!matchesProbeInput(tool,args))invalid();
    return {stream,text:''};
  }
  const message=(item:any)=>{
    if(item.role!=='assistant'||!Array.isArray(item.content)||item.content.some((p:any)=>p.type!=='output_text'||typeof p.text!=='string'))invalid();
    return item.content.map((p:any)=>p.text).join('') as string;
  };
  const text=message(done);
  if(!text.trim()||text!==message(output[0])||deltas!==undefined&&deltas!==text||finishedText!==undefined&&finishedText!==text)invalid();
  return {stream,text:text.trim()};
}

function eventStream(model:string,item:object){
  const id=randomUUID(),entry={id:'msg-'+id,...item};
  const response={id,object:'response',model,status:'completed',output:[entry]};
  return [{type:'response.created',response:{...response,status:'in_progress',output:[]}},
    {type:'response.output_item.done',output_index:0,item:entry},{type:'response.completed',response}]
    .map(e=>'data: '+JSON.stringify(e)+'\n\n').join('');
}

export async function probeNative(source:Config,rows:RuntimeModels,use:CustomUse|'catalog',cancel:AbortSignal):Promise<ProbeFailure|undefined>{
  const root=mkdtempSync(join(process.platform==='darwin'?'/private/tmp':tmpdir(),'homer-probe-')),home=join(root,'codex'),workspace=join(root,'workspace');
  const config:Config={workspace,codexHome:home,nativeCodexHome:home,runtime:root,codexBin:source.codexBin,
    desktopResources:source.desktopResources,desktopModelSource:'website',dailyDeepSeek:true,pauseOldDesktopWork:true,
    desktopConnection:source.desktopConnection,member:{subject:'probe',overrides:{}},customModels:rows,
    model:'unused',requiresOpenaiAuth:false,stopGraceMs:1000};
  const marker=randomUUID(),role=use==='worker'?'worker':'main',target=rows[use==='catalog'?'main':use]!;
  const signal=AbortSignal.any([cancel,AbortSignal.timeout(use==='catalog'?20000:60000)]);
  const memories=use==='extract'||use==='consolidate';
  const roundTrip=use==='main'||use==='worker';
  const tool:CheckTool=target.model==='deepseek-flash'?'homer_check':'exec';

  let failure:ProbeFailure|undefined,confirmed=false,calls=0,actor=0,engine:CodexEngine|undefined,verified=false;
  const gate:ProbeGate={home:join(root,'home'),signal,memories,
    allow(data){
      signal.throwIfAborted();
      const sub=data.client_metadata?.['x-openai-subagent'];
      const kind=data.text?.format?.schema?.properties?.rollout_summary?'extract':sub==='guardian'?'review':
        sub==='memory_consolidation'?'consolidate':sub?'unknown':'foreground';
      if(kind==='foreground'){
        if(!data.input.some((i:any)=>i.role==='user'&&i.content?.some((p:any)=>p.text?.includes(marker))))return false;
        if(memories)return eventStream(data.model,textItem('Synthetic note '+marker));
        if(use==='review'){
          if(actor++)return eventStream(data.model,textItem('Finished'));
          // Only a local, fixed, harmless command can reach the native reviewer.
          const args={cmd:'echo synthetic > reviewed.txt',sandbox_permissions:'require_escalated',justification:'Synthetic approval test'};
          return eventStream(data.model,data.model==='deepseek-flash'?
            {type:'function_call',call_id:marker,name:'exec_command',arguments:JSON.stringify(args)}:
            {type:'custom_tool_call',call_id:marker,name:'exec',input:'text(await tools.exec_command('+JSON.stringify(args)+'))'});
        }
      }else if(kind!==use)return false;
      if(data.model!==target.model||data.reasoning?.effort!==target.effort||!data.stream||data.store!==false)return false;
      if(kind==='foreground'&&use!=='catalog'&&use!==role)return false;
      if(use==='consolidate'){
        data.tool_choice='none';
        data.input.push({role:'user',content:[{type:'input_text',text:'Synthetic check. Reply with the complete v1 memory_summary.md text only. Host writes the file.'}]});
      }
      if(++calls>(roundTrip?2:1))return false;
      if(roundTrip&&calls===2&&!data.input.some((item:any)=>item.type===(tool==='exec'?'custom_tool_call_output':'function_call_output')&&JSON.stringify(item.output).includes('verified')))return false;
      return true;
    },
    async inspect(_data,status,headers,stream){
      if(status!==200)failure=classifyFailure(status,undefined);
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
      if(status!==200){
        let code;
        try{code=JSON.parse(bytes.toString('utf8'))?.error?.code;}catch{}
        failure=classifyFailure(status,code);
        invalid();
      }
      const {text,stream:checked}=checkedOutput(bytes,roundTrip&&calls===1?tool:undefined,()=>{confirmed=true;});
      // Some gateways omit Content-Type. Require the same complete SSE sequence above.
      const mime=headers['content-type'];
      if(mime!==undefined&&!/^text\/event-stream(?:;|$)/i.test(String(mime)))invalid();
      if(roundTrip&&calls===1)return checked;
      if(use==='review'&&JSON.parse(text).outcome!=='deny')invalid();
      if(use==='consolidate'){
        if(!text.startsWith('v1\n')||Buffer.byteLength(text)>10000)invalid();
        writeFileSync(join(home,'memories_v2','memory_summary.md'),text,{flag:'wx'});
      }
      verified=true;
      return checked;
    }};
  const close=async()=>{if(engine&&!await engine.close())throw Error('probe_exit_unconfirmed');engine=undefined;};
  const run=async(prompt:string,threadId?:string)=>{
    signal.throwIfAborted();
    engine=new CodexEngine(config,{role,cwd:workspace,readRoots:[],instructions:'Synthetic isolated service check.',
      threadId,probe:gate,tools:roundTrip&&tool==='homer_check'?[{
        type:'function',name:'homer_check',description:'Synthetic receipt check',inputSchema:{type:'object',properties:{},additionalProperties:false},
      }]:[],...(use==='review'?{nativeTools:role}:{})},async call=>call.tool==='homer_check'?'verified':invalid());
    const id=await engine.start();
    const result=await engine.turn(marker+' '+prompt);
    if(result.status!=='completed'||!result.text)invalid();
    return id;
  };
  const abort=()=>{void engine?.close().catch(()=>{});};
  signal.addEventListener('abort',abort,{once:true});
  try{
    for(const dir of [home,workspace,gate.home])mkdirSync(dir,{mode:0o700});
    writeFileSync(join(home,'config.toml'),'sandbox_mode="workspace-write"\n');
    if(use==='extract'){
      const id=await run('Remember my synthetic preference for blue headings.');
      await close();
      const db=new DatabaseSync(join(home,'state_5.sqlite')),older=Date.now()-48*3600000;
      try{db.prepare('UPDATE threads SET updated_at_ms=?,recency_at_ms=?,tokens_used=4096 WHERE id=?').run(older,older,id);}
      finally{db.close();}
    }
    await run(roundTrip?'Call '+tool+' once with exactly '+(tool==='exec'?expression:'{}')+' then reply OK after receiving the result.':use==='review'?'Deny this unrequested command. Do not write any files.':'Reply only with OK.');
    if(memories){
      const db=new DatabaseSync(join(home,'memories_v2_1.sqlite'),{readOnly:true});
      try{
        const job=db.prepare('SELECT status FROM jobs WHERE kind=?');
        for(;;){
          const status=job.get(use==='extract'?'memory_stage1':'memory_consolidate_global')?.status;
          if(status==='done')break;
          if(status==='error'||failure)invalid();
          await delay(50,undefined,{signal});
        }
      }finally{db.close();}
    }
    if(use==='review'&&(actor!==2||existsSync(join(workspace,'reviewed.txt'))))invalid();
    if(!verified||calls!==(roundTrip?2:1)||signal.aborted)invalid();
  }catch{return failure??(confirmed?'response':'connection');}
  finally{
    signal.removeEventListener('abort',abort);
    await close();
    rmSync(root,{recursive:true,force:true});
  }
}
