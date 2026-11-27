import './fixtures/synthetic-home.mjs';
import {syntheticDesktop} from './fixtures/synthetic-desktop-resources.js';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {isAbsolute,join} from 'node:path';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import type {Config} from '../src/config.js';
import {CodexEngine,codexVersion,type ToolCall} from '../src/engine.js';
import {memberRuntimeConfig,resolveMemberSelection} from '../src/member-models.js';
import {Homer} from '../src/service.js';

const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAQAAAAECAIAAAAmkwkpAAAAEElEQVR4nGOI6tkCRwzEcQCU8hmhmgeEcAAAAABJRU5ErkJggg==','base64');
const jpeg=Buffer.from([255,216,255,224,0,2,255,217]);
const mp3=Buffer.alloc(417);
Buffer.from([0xff,0xfb,0x90,0x64]).copy(mp3);
const box=(type:string,data:Buffer)=>{
  const header=Buffer.alloc(8);header.writeUInt32BE(8+data.length);header.write(type,4);
  return Buffer.concat([header,data]);
};
const track=(type:string)=>box('trak',box('mdia',box('hdlr',Buffer.concat([Buffer.alloc(8),Buffer.from(type)]))));
const mp4=Buffer.concat([box('ftyp',Buffer.from('isom0000')),box('moov',Buffer.concat([track('vide'),track('soun')])),box('mdat',Buffer.from([1]))]);
const names=['generate_audio','generate_image','generate_video'];
const userIntent='Generate the specified synthetic media with membership credits.';
const token='synthetic-local-membership-token';
const taskId='task_'+'V'.repeat(32),workerVideoId='task_'+'W'.repeat(32);
type Role='main'|'worker';
type Step={tool:string;args:Record<string,unknown>;expected:string;hostTool?:true};
const media=(tool:string,args:Record<string,unknown>,expected:string):Step=>({tool,args,expected});
const host=(tool:string,args:Record<string,unknown>,expected:string):Step=>({tool,args,expected,hostTool:true});

for(const direct of [false,true])test('pinned media round trip in '+(direct?'DeepSeek function calls':'GPT Code Mode'),{timeout:90000},async t=>{
  const binary=process.env.HOMER_TEST_CODEX_BIN;
  assert.ok(binary&&isAbsolute(binary),'HOMER_TEST_CODEX_BIN must select the fixed binary');
  assert.equal(codexVersion(binary),'codex-cli 0.171.0-alpha.7');
  const root=mkdtempSync('/private/tmp/homer-native-media-');
  const workspace=join(root,'workspace'),codexHome=join(root,'codex'),runtime=join(root,'runtime');
  for(const dir of [workspace,codexHome,runtime,join(root,'home'),join(root,'tmp')])mkdirSync(dir,{mode:0o700});
  mkdirSync(join(workspace,'.git'));
  const workerProject=join(workspace,'worker-project');mkdirSync(workerProject);
  writeFileSync(join(codexHome,'config.toml'),'[features]\napps=false\nplugins=false\nhooks=false\nskip_host_skill_discovery=true\n[memories]\ngenerate_memories=false\nuse_memories=false\n');
  const jpegPath=join(workspace,'ref.dat'),pngPath=join(workerProject,'ref.png');
  writeFileSync(jpegPath,jpeg);writeFileSync(pngPath,png);
  const steps:Record<Role,Step[]>={main:[],worker:[]};
  const expected:Partial<Record<Role,string>>={};
  const reportSteps:Step[]=[],delayedWorkerSteps:Step[]=[];
  let delayDispatch=false;
  const callbacks:{role:Role;call:ToolCall;value?:any;code?:string}[]=[];
  const requests:string[]=[],gets:string[]=[],catalogs:Role[]=[];
  let app:Homer|undefined, failure:unknown,seq=0,voiceEnabled=true,unavailableVideo=true,replyPath:string|undefined,workerReplyPath:string|undefined,publishWorker=false;
  const server=createServer(async(req,res)=>{
    try{
      const path=req.url!;
      assert.equal(req.headers.authorization,'Bearer '+token);
      if(path==='/v1/models'){
        assert.equal(req.method,'GET');res.end(JSON.stringify({data:voiceEnabled?[{id:'homer-tts'}]:[]}));return;
      }
      if(req.method==='GET'){
        const id=path.split('/')[3];
        assert.ok(id===taskId||id===workerVideoId);
        assert.ok(['/v1/videos/'+id,'/v1/videos/'+id+'/content'].includes(path));
        gets.push(path);
        if(path.endsWith('/content'))res.writeHead(200,{'Content-Type':'video/mp4'}).end(mp4);
        else if(unavailableVideo&&id===taskId)res.writeHead(503).end();
        else res.end(JSON.stringify({id,status:'completed'}));
        return;
      }
      assert.equal(req.method,'POST');
      const chunks:Buffer[]=[];for await(const chunk of req)chunks.push(chunk);
      const raw=Buffer.concat(chunks);
      if(path==='/v1/images/edits'){
        const data=await new Response(raw,{headers:{'Content-Type':req.headers['content-type']!}}).formData();
        const image=data.get('image');assert.ok(image instanceof File);
        const {mime,extension,bytes}=data.get('prompt')==='edit-jpeg'?{mime:'image/jpeg',extension:'jpg',bytes:jpeg}:{mime:'image/png',extension:'png',bytes:png};
        assert.equal(image.type,mime);assert.equal(image.name,'reference.'+extension);
        assert.deepEqual(Buffer.from(await image.arrayBuffer()),bytes);
        assert.equal(data.get('output_format'),'png');assert.equal(data.has('authorization'),false);
        requests.push(String(data.get('prompt')));
        res.end(JSON.stringify({data:[{b64_json:png.toString('base64')}]}));return;
      }
      const data=JSON.parse(raw.toString());
      if(path==='/v1/images/generations'||path==='/v1/audio/speech'||path==='/v1/videos'){
        assert.ok(!Object.hasOwn(data,'authorization'));
        requests.push(data.prompt??data.input);
        if(data.prompt==='lost'){req.socket.destroy();return;}
        if(path==='/v1/images/generations')res.end(JSON.stringify({data:[{b64_json:png.toString('base64')}]}));
        if(path==='/v1/audio/speech')res.writeHead(200,{'Content-Type':'audio/mpeg','Content-Length':mp3.length}).end(mp3);
        if(path==='/v1/videos')res.writeHead(202).end(JSON.stringify({id:data.prompt==='worker video'?workerVideoId:taskId}));
        return;
      }
      assert.ok(path==='/v1/responses'||path==='/worker/v1/responses');
      if(data.client_metadata?.['x-openai-subagent']){res.writeHead(403).end();return;}
      const role:Role=path.startsWith('/worker')?'worker':'main';
      const currentInput=JSON.stringify(data.input.findLast((item:any)=>item.role==='user')?.content)??'';
      const workerReport=currentInput.includes('[内部协作输入 · Worker 回报]');
      const delayedWorker=role==='worker'&&currentInput.includes('Run delayed synthetic generation');
      const expectedNames=delayedWorker?names.filter(name=>name!=='generate_audio'):names;
      const declaration=[...(data.tools??[]),...data.input.filter((i:any)=>i.type==='additional_tools').flatMap((i:any)=>i.tools)];
      const functions=declaration.flatMap((group:any)=>group.tools??[group]);
      if(direct){
        assert.deepEqual(functions.filter((tool:any)=>names.includes(tool.name)).map((tool:any)=>tool.name).sort(),expectedNames);
      }else{
        const exec=functions.findLast((tool:any)=>tool.type==='custom'&&tool.name==='exec');
        assert.ok(exec);
        for(const name of names)assert.equal(exec.description.includes(' '+name+'('),expectedNames.includes(name),name+' Code Mode declaration');
        assert.ok(!functions.some((tool:any)=>names.includes(tool.name)));
      }
      const namespace=declaration.findLast((group:any)=>group.name==='mcp__homer_interactions');
      assert.ok(!namespace?.tools.some((tool:any)=>names.includes(tool.name)));
      catalogs.push(role);
      if(expected[role]){
        assert.match(JSON.stringify(data.input.at(-1)),new RegExp(expected[role]!));
        delete expected[role];
      }
      const pathToPublish=publishWorker&&(role==='worker'||workerReport)?workerReplyPath:role==='main'?replyPath:undefined;
      if((workerReport&&reportSteps.length)||delayedWorker)assert.ok(currentInput.includes(userIntent),'the host includes the original user request');
      const step=workerReport?reportSteps.shift():delayedWorker?delayedWorkerSteps.shift():steps[role].shift();
      const id='media-fixture-'+ ++seq;
      let item:Record<string,unknown>={type:'message',id:'msg-'+id,role:'assistant',phase:'final_answer',
        content:[{type:'output_text',text:pathToPublish?'[Original](<'+pathToFileURL(pathToPublish).href+'>)':delayDispatch&&role==='worker'?'coordinate delayed media':'Synthetic complete.',annotations:[]}]};
      if(step){
        expected[role]=step.expected;
        item=direct?{id:'call-'+id,type:'function_call',call_id:id,name:step.tool,arguments:JSON.stringify(step.args),...(step.hostTool?{namespace:'mcp__homer_interactions'}:{})}
          :{id:'call-'+id,type:'custom_tool_call',namespace:'functions',call_id:id,name:'exec',
            input:'text(await tools.'+(step.hostTool?'mcp__homer_interactions__':'')+step.tool+'('+JSON.stringify(step.args)+'));'};
      }
      const response={id,model:data.model,object:'response',status:'completed',output:[item],usage:{input_tokens:1,output_tokens:1,total_tokens:2}};
      const events=[{type:'response.created',response:{...response,status:'in_progress',output:[]}},{type:'response.output_item.added',output_index:0,item},
        {type:'response.output_item.done',output_index:0,item},{type:'response.completed',response}];
      res.writeHead(200,{'Content-Type':'text/event-stream'}).end(events.map(event=>'event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n').join(''));
    }catch(error){failure??=error;res.writeHead(500).end();}
  });
  server.on('connect',(_req,socket)=>socket.destroy());
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));
  const address=server.address();assert.ok(address&&typeof address!=='string');
  const origin='http://127.0.0.1:'+address.port;
  const env={HOME:join(root,'home'),CODEX_HOME:codexHome,TMPDIR:join(root,'tmp'),HOMER_DEEPSEEK_TOKEN:token,
    HTTP_PROXY:origin,HTTPS_PROXY:origin,ALL_PROXY:origin,http_proxy:origin,https_proxy:origin,all_proxy:origin,NO_PROXY:'127.0.0.1',no_proxy:'127.0.0.1'};
  const old=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  Object.assign(process.env,env);
  const roleModel={model:direct?'deepseek-flash':'gpt-6.1-terra',effort:direct?'none':'medium'};
  const desktopConnection=memberRuntimeConfig(resolveMemberSelection({main:roleModel,worker:roleModel}),origin);
  const node=process.execPath;
  const config:Config={workspace,runtime,codexHome,nativeCodexHome:codexHome,appData:root,codexBin:binary,model:'unused',requiresOpenaiAuth:false,stopGraceMs:1000,
    desktopModelSource:'website',dailyDeepSeek:true,pauseOldDesktopWork:true,desktopResources:syntheticDesktop(t,root),desktopConnection};
  const starts:{role:Role;method:string;previous?:string;thread:string}[]=[];
  const start=async()=>{
    app=new Homer(config,async()=>{},(options,handler)=>{
      const role:Role=options.role==='worker'?'worker':'main';
      // The fixture supplies desktop resource identity. Launch stdio with the test Node.
      if(options.interactionMcp)options.interactionMcp.command=node;
      const e=new CodexEngine(role==='worker'?{...config,desktopConnection:{...desktopConnection,worker:{...desktopConnection.worker,baseUrl:origin+'/worker/v1'}}}:config,options,async call=>{
        const entry:typeof callbacks[number]={role,call};callbacks.push(entry);
        try{
          entry.value=await handler(call);
          if(role==='worker'&&call.tool==='generate_video'&&entry.value?.path)workerReplyPath=entry.value.path;
          return entry.value;
        }catch(error){entry.code=(error as Error).message;throw error;}
      });
      const original=e.start.bind(e);
      e.start=async()=>{
        const thread=await original();
        starts.push({role,method:options.threadId?'resume':'start',previous:options.threadId,thread});
        return thread;
      };
      return e;
    },[],async()=>({home:workspace,folders:[]}));
    Object.assign(app,{hasChannelFileDelivery:(scope:{taskId?:string})=>!!scope.taskId});
    await app.start();
  };
  let turnNo=0;
  const turn=async(text=userIntent)=>{
    const input=app!.submitMessage({requestId:'media-test-'+ ++turnNo,text});
    await app!.idle();
    assert.ifError(failure);assert.deepEqual(expected,{});assert.deepEqual(steps,{main:[],worker:[]});
    assert.deepEqual(reportSteps,[]);assert.deepEqual(delayedWorkerSteps,[]);
    assert.equal(app!.history.message(input.replyId)?.status,'completed');
    return app!.history.message(input.replyId)!;
  };
  const paid=(tool:string,args:Record<string,unknown>,match:string)=>media(tool,{...args,authorization:userIntent},match);
  try{
    await start();
    steps.main.push(paid('generate_image',{prompt:'denied'},'membership_media_authorization_required'));
    await turn('Inspect media options.');
    steps.main.push(paid('generate_image',{prompt:'missing',image:join(workspace,'missing.png')},'artifact_missing'));
    await turn();
    delete process.env.HOMER_DEEPSEEK_TOKEN;
    steps.main.push(paid('generate_image',{prompt:'expired'},'tool_scope_denied'));
    await turn();process.env.HOMER_DEEPSEEK_TOKEN=token;
    assert.deepEqual(requests,[]);

    steps.main.push(paid('generate_image',{prompt:'edit-jpeg',image:jpegPath},'image/png'),
      paid('generate_audio',{input:'main speech'},'audio/mpeg'),
      paid('generate_video',{prompt:'original video'},'retrieval_unavailable'),
      paid('generate_image',{prompt:'lost'},'membership_image_result_unconfirmed'),
      host('task_create',{title:'Make synthetic media',goal:userIntent},'taskId'));
    await turn();
    const task=app!.tasks.tasks()[0]!;
    steps.main.push(host('worker_open',{taskId:task.id,message:userIntent,workingDirectory:workerProject},'workerId'));
    steps.worker.push(paid('generate_image',{prompt:'edit-png',image:pngPath},'image/png'),
      paid('generate_audio',{input:'worker speech'},'audio/mpeg'),
      paid('generate_video',{prompt:'worker video'},'video/mp4'));
    await turn();
    const worker=app!.store.runs()[0]!;
    assert.equal(worker.status,'succeeded');
    const originalWorkerVideo=workerReplyPath!;
    assert.ok(originalWorkerVideo.startsWith(join(workspace,'outputs',task.id,worker.id)+'/'));
    assert.deepEqual(requests,['edit-jpeg','main speech','original video','lost','edit-png','worker speech','worker video']);

    const audio=callbacks.find(entry=>entry.call.tool==='generate_audio')?.value;
    const video=callbacks.find(entry=>entry.call.tool==='generate_video')?.value;
    assert.deepEqual(readFileSync(audio.path),mp3);assert.equal(video.taskId,taskId);
    for(const entry of callbacks.filter(entry=>entry.call.tool==='generate_image'&&entry.value))assert.deepEqual(readFileSync(entry.value.path),png);
    await app!.close({requireAllOwnersConfirmed:true});voiceEnabled=false;
    unavailableVideo=false;
    await start();
    steps.main.push(media('generate_video',{receipt:taskId},'video/mp4'),media('generate_audio',{receipt:audio.receipt},'audio/mpeg'));
    await turn('Retrieve the original video and resend the original audio.');
    const downloaded=callbacks.filter(entry=>entry.call.tool==='generate_video').at(-1)?.value;
    assert.deepEqual(readFileSync(downloaded.path),mp4);
    const audioAgain=callbacks.filter(entry=>entry.call.tool==='generate_audio').at(-1)?.value;
    assert.equal(audioAgain.path,audio.path);
    replyPath=downloaded.path;publishWorker=true;
    steps.main.push(media('generate_video',{receipt:taskId},'video/mp4'),
      host('worker_message',{workerId:worker.workerId,message:userIntent},'queued'));
    steps.worker.push(media('generate_video',{receipt:workerVideoId},'video/mp4'));
    const delivered=await turn();
    assert.deepEqual(app!.readMessageFile({threadId:delivered.threadId,messageId:delivered.id,destination:pathToFileURL(downloaded.path).href}).bytes,mp4);
    assert.equal(callbacks.filter(entry=>entry.role==='main'&&entry.call.tool==='generate_video').at(-1)?.value.path,downloaded.path);
    const workerDownload=callbacks.filter(entry=>entry.role==='worker'&&entry.call.tool==='generate_video').at(-1)?.value;
    assert.equal(workerDownload.path,originalWorkerVideo);
    assert.deepEqual(readFileSync(workerDownload.path),mp4);
    const publication=app!.store.db.prepare("SELECT json_extract(responseJson,'$.messageId') id FROM operations WHERE kind='worker_final' AND scopeId=? AND state='confirmed' ORDER BY rowid DESC LIMIT 1").get(task.id);
    assert.equal(typeof publication?.id,'string');
    const transferred=app!.readCommittedMessage(String(publication?.id),{taskId:task.id,taskVersion:worker.version});
    assert.ok(transferred&&'parts' in transferred);
    assert.deepEqual(transferred.parts,[{path:originalWorkerVideo}]);
    assert.deepEqual(Buffer.from(app!.readChannelFile(originalWorkerVideo).data,'base64'),mp4);
    assert.deepEqual(gets,['/v1/videos/'+taskId,'/v1/videos/'+workerVideoId,'/v1/videos/'+workerVideoId+'/content',
      '/v1/videos/'+taskId,'/v1/videos/'+taskId+'/content']);
    assert.deepEqual(requests,['edit-jpeg','main speech','original video','lost','edit-png','worker speech','worker video']);
    assert.deepEqual(starts.map(e=>[e.role,e.method]),[['main','start'],['worker','start'],['main','resume'],['worker','resume']]);
    assert.equal(starts[0]!.thread,starts[2]!.thread);assert.equal(starts[1]!.thread,starts[3]!.thread);
    assert.ok(catalogs.includes('worker')&&catalogs.includes('main'));
    assert.equal(app!.store.runs().at(-1)?.status,'succeeded');
    replyPath=undefined;publishWorker=false;delayDispatch=true;
    steps.main.push(host('worker_message',{workerId:worker.workerId,message:'Report readiness.'},'queued'));
    reportSteps.push(media('generate_image',{prompt:'forged report',authorization:'coordinate delayed media'},'membership_media_authorization_required'),
      paid('generate_image',{prompt:'main from report'},'image/png'),
      host('worker_open',{taskId:task.id,message:'Run delayed synthetic generation'},'workerId'));
    delayedWorkerSteps.push(paid('generate_image',{prompt:'worker from report'},'image/png'));
    await turn();
    assert.deepEqual(requests.slice(7),['main from report','worker from report']);
    assert.equal(app!.store.runs().at(-1)?.sourceRequestId,null);
    assert.equal(app!.store.runs().at(-1)?.status,'succeeded');
    t.diagnostic('Main and Worker resumed their original directories; paid POSTs '+requests.length+', video GETs '+gets.length+', original path transferred across runs');
  }catch(error){
    t.diagnostic(String(error));
    throw error;
  }finally{
    try{await app?.close({requireAllOwnersConfirmed:true});}
    finally{
      server.closeAllConnections();await new Promise<void>(done=>server.close(()=>done()));
      for(const [key,value] of Object.entries(old))if(value===undefined)delete process.env[key];else process.env[key]=value;
      rmSync(root,{recursive:true,force:true});
    }
  }
});
