import sharp from 'sharp';
import './fixtures/synthetic-home.mjs';
import {syntheticDesktop} from './fixtures/synthetic-desktop-resources.js';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {dirname,isAbsolute,join} from 'node:path';
import {test} from 'node:test';
import {pathToFileURL} from 'node:url';
import type {Config} from '../src/config.js';
import {CodexEngine,codexVersion,type ToolCall} from '../src/engine.js';
import {memberRuntimeConfig,resolveMemberSelection} from '../src/member-models.js';
import {audioTool,imageTool,videoTool,mediaToolsHash,membershipMediaTools} from '../src/membership-media.js';
import {ANNOTATE_IMAGE_TOOL,CREATE_MARKUP_TOOL} from '../src/create-markup.js';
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
const media=(tool:string,args:Record<string,unknown>,expected:string):Step=>({tool,args,expected,hostTool:true});
const legacyTools=membershipMediaTools(true,true);
const host=(tool:string,args:Record<string,unknown>,expected:string):Step=>({tool,args,expected,hostTool:true});
// Codex retains the full MCP catalog but strips numeric/string bounds from
// the Responses function schema it serializes for this provider.
const responseSchema=(schema:Record<string,unknown>)=>JSON.parse(JSON.stringify(schema,(key,value)=>
  ['minLength','maxLength','minimum','maximum','pattern','maxItems'].includes(key)?undefined:value));

for(const direct of [false,true])test('pinned media round trip in '+(direct?'DeepSeek function calls':'GPT Code Mode'),{timeout:90000},async t=>{
  const binary=process.env.HOMER_TEST_CODEX_BIN;
  assert.ok(binary&&isAbsolute(binary),'HOMER_TEST_CODEX_BIN must select the fixed binary');
  assert.equal(codexVersion(binary),'codex-cli 0.177.3');
  const root=mkdtempSync('/private/tmp/homer-native-media-');
  const workspace=join(root,'workspace'),codexHome=join(root,'codex'),runtime=join(root,'runtime');
  for(const dir of [workspace,codexHome,runtime,join(root,'home'),join(root,'tmp')])mkdirSync(dir,{mode:0o700});
  mkdirSync(join(workspace,'.git'));
  const workerProject=join(workspace,'worker-project');mkdirSync(workerProject);
  writeFileSync(join(codexHome,'config.toml'),'[features]\napps=false\nplugins=false\nhooks=false\nremote_models=false\napi_key_model_discovery=false\nskip_host_skill_discovery=true\n[memories]\ngenerate_memories=false\nuse_memories=false\n');
  const frame=await sharp(png).resize(240,240).png().toBuffer();
  const alternateFrame=await sharp(png).resize(256,256).png().toBuffer();
  const generated:Partial<Record<Role,{path:string}[]>>={};
  const asFrame=(bytes:Buffer,type:string)=>({type,url:'data:image/png;base64,'+bytes.toString('base64')});
  const jpegPath=join(workspace,'ref.dat'),pngPath=join(workerProject,'ref.png');
  writeFileSync(jpegPath,jpeg);writeFileSync(pngPath,png);
  const steps:Record<Role,Step[]>={main:[],worker:[]};
  const expected:Partial<Record<Role,string>>={};
  const reportSteps:Step[]=[],delayedWorkerSteps:Step[]=[];
  let delayDispatch=false,seedLegacy=true,nonMember=false;
  const legacyAttempts:Record<Role,string[]>={main:[],worker:[]};
  const callbacks:{role:Role;call:ToolCall;value?:any;code?:string}[]=[];
  const requests:string[]=[],gets:string[]=[],catalogs:Role[]=[];
  let markupPath:string|undefined,copyPath:string|undefined;
  const views:string[]=[];
  let app:Homer|undefined, failure:unknown,seq=0,voiceEnabled=true,unavailableVideo=true,replyPath:string|undefined,workerReplyPath:string|undefined,workerAudioPath:string|undefined,legacyAudioPath:string|undefined,publishWorker=false;
  const server=createServer(async(req,res)=>{
    try{
      const path=req.url!;
      assert.equal(req.headers.authorization,'Bearer '+(nonMember?'synthetic-native-openai-key':token));
      if(path.split('?')[0]==='/v1/models'){
        assert.equal(req.method,'GET');res.end(JSON.stringify({data:voiceEnabled&&!nonMember?[{id:'homer-tts'}]:[]}));return;
      }
      if(req.method==='GET'){
        const id=path.split('/')[3];
        assert.ok(id===taskId||id===workerVideoId,path);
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
        if(data.get('prompt')==='edit-png'){
          const markup=data.get('markup');assert.ok(markup instanceof File);
          assert.equal(markup.name,'markup.png');
          assert.deepEqual(Buffer.from(await markup.arrayBuffer()),readFileSync(markupPath!));
        }
        assert.equal(data.get('output_format'),'png');assert.equal(data.has('authorization'),false);
        requests.push(String(data.get('prompt')));
        assert.equal(data.get('n'),'2');
        res.end(JSON.stringify({data:[frame,alternateFrame].map(bytes=>({b64_json:bytes.toString('base64')}))}));return;
      }
      const data=JSON.parse(raw.toString());
      if(path==='/v1/images/generations'||path==='/v1/audio/speech'||path==='/v1/videos'){
        assert.ok(!Object.hasOwn(data,'authorization'));
        requests.push(data.prompt??data.input);
        if(data.prompt==='lost'){req.socket.destroy();return;}
        if(path==='/v1/images/generations')res.end(JSON.stringify({data:[{b64_json:png.toString('base64')}]}));
        if(path==='/v1/audio/speech')res.writeHead(200,{'Content-Type':'audio/mpeg','Content-Length':mp3.length}).end(mp3);
        if(path==='/v1/videos'){
          assert.deepEqual(data.metadata.input.media,[asFrame(alternateFrame,'first_frame'),asFrame(frame,'last_frame')]);
          res.writeHead(202).end(JSON.stringify({id:data.prompt==='worker video'?workerVideoId:taskId}));
        }
        return;
      }
      assert.ok(path==='/v1/responses'||path==='/worker/v1/responses');
      if(data.client_metadata?.['x-openai-subagent']){res.writeHead(403).end();return;}
      const currentInput=JSON.stringify(data.input.findLast((item:any)=>item.role==='user')?.content)??'';
      const role:Role=path.startsWith('/worker')||currentInput.includes('[宿主任务事实')?'worker':'main';
      const workerReport=currentInput.includes('[内部协作输入 · Worker 回报]');
      const delayedWorker=role==='worker'&&currentInput.includes('Run delayed synthetic generation');
      const legacy=seedLegacy;
      const declaration=[...(data.tools??[]),...data.input.filter((i:any)=>i.type==='additional_tools').flatMap((i:any)=>i.tools)];
      const functions=declaration.flatMap((group:any)=>group.tools??[group]);
      const exec=functions.findLast((tool:any)=>tool.type==='custom'&&tool.name==='exec');
      if(!nonMember)assert.equal(!exec,direct);
      if(!exec){
        const namespace=declaration.findLast((group:any)=>group.name==='mcp__homer_interactions');
        assert.deepEqual(namespace?.tools.filter((tool:any)=>names.includes(tool.name)).map((tool:any)=>tool.name).sort(),nonMember?[]:names);
        if(!nonMember)for(const definition of [imageTool,videoTool,audioTool,CREATE_MARKUP_TOOL]){
          const tool=namespace.tools.find((item:any)=>item.name===definition.name);
          if(definition===audioTool&&!voiceEnabled){
            assert.match(tool.description,/Resend an already completed MP3/);
            assert.deepEqual(tool.parameters,responseSchema({type:'object',required:['receipt'],additionalProperties:false,
              properties:{receipt:audioTool.inputSchema.properties.receipt}}));
          }else{
            assert.equal(tool.description,definition.description);
            assert.deepEqual(tool.parameters,responseSchema(definition.inputSchema));
          }
        }
        const native=functions.filter((tool:any)=>names.includes(tool.name)&&!namespace?.tools.includes(tool));
        assert.deepEqual(native.map((tool:any)=>tool.name).sort(),legacy?names:[]);
        for(const definition of legacy?legacyTools:[]){
          const tool=native.find((item:any)=>item.name===definition.name);
          assert.equal(tool.description,definition.description);
          assert.deepEqual(tool.parameters,responseSchema(definition.inputSchema));
        }
      }else{
        for(const name of names){
          assert.equal(exec.description.includes(' '+name+'('),legacy,name+' legacy Code Mode declaration');
          assert.equal(exec.description.includes(' mcp__homer_interactions__'+name+'('),!nonMember,name+' MCP Code Mode declaration');
        }
        assert.ok(exec.description.includes(' mcp__homer_interactions__create_markup('));
        assert.ok(exec.description.includes(' mcp__homer_interactions__annotate_image('));
        if(!nonMember)assert.match(exec.description,/Use Flare for speed or Sunburst for quality and fine detail/);
      }
      catalogs.push(role);
      if(expected[role]){
        const output=JSON.stringify(data.input.at(-1));
        assert.match(output,new RegExp(expected[role]!));
        if(expected[role]==='audio/mpeg'){
          assert.match(output,/\.mp3/);
          assert.doesNotMatch(output,/\/\+\+QZA|mediaContent|base64/);
        }
        delete expected[role];
      }
      const pathsToPublish=publishWorker&&(role==='worker'||workerReport)?[workerReplyPath,workerAudioPath,legacyAudioPath]:role==='main'?[replyPath]:[];
      const links=pathsToPublish.filter((path):path is string=>!!path).map(path=>'[Original](<'+pathToFileURL(path).href+'>)').join(' ');
      if((workerReport&&reportSteps.length)||delayedWorker)assert.ok(currentInput.includes(userIntent),'the host includes the original user request');
      const queued=workerReport?reportSteps.shift():delayedWorker?delayedWorkerSteps.shift():steps[role].shift();
      let step=queued;
      if(legacy&&legacyAttempts[role].length<names.length){
        const tool=names[legacyAttempts[role].length]!;
        legacyAttempts[role].push(tool);
        if(queued)steps[role].unshift(queued);
        step={tool,args:{...(tool==='generate_audio'?{input:'legacy must not post'}:{prompt:'legacy must not post'}),authorization:userIntent},expected:'legacy media entry did not submit'};
      }
      const id='media-fixture-'+ ++seq;
      let item:Record<string,unknown>={type:'message',id:'msg-'+id,role:'assistant',phase:'final_answer',
        content:[{type:'output_text',text:links|| (delayDispatch&&role==='worker'?'coordinate delayed media':'Synthetic complete.'),annotations:[]}]};
      if(step){
        expected[role]=step.expected;
        if(step.tool==='view_image'){
          assert.ok(copyPath);
          step={...step,args:{path:copyPath}};
        }
        if(step.args.markup==='created-markup'){
          assert.ok(markupPath);step={...step,args:{...step.args,markup:markupPath}};
        }
        if(step.args.first_frame==='generated-image'){
          const originals=generated[role];
          assert.equal(originals?.length,2);
          const [last,first]=originals!;
          const replacement=step.args.prompt==='replaced frame';
          writeFileSync(first!.path,replacement?frame:alternateFrame);
          step={...step,args:{...step.args,first_frame:first!.path,last_frame:last!.path}};
        }
        item=!exec?{id:'call-'+id,type:'function_call',call_id:id,name:step.tool,arguments:JSON.stringify(step.args),...(step.hostTool?{namespace:'mcp__homer_interactions'}:{})}
          :{id:'call-'+id,type:'custom_tool_call',namespace:'functions',call_id:id,name:'exec',
            input:step.tool==='view_image'?'image((await tools.view_image('+JSON.stringify(step.args)+')).image_url);':'text(await tools.'+(step.hostTool?'mcp__homer_interactions__':'')+step.tool+'('+JSON.stringify(step.args)+'));'};
      }
      const response={id,model:data.model,object:'response',status:'completed',output:[item],usage:{input_tokens:1,output_tokens:1,total_tokens:2}};
      const events=[{type:'response.created',response:{...response,status:'in_progress',output:[]}},{type:'response.output_item.added',output_index:0,item},
        {type:'response.output_item.done',output_index:0,item},{type:'response.completed',response}];
      res.writeHead(200,{'Content-Type':'text/event-stream'}).end(events.map(event=>'event: '+event.type+'\ndata: '+JSON.stringify(event)+'\n\n').join(''));
    }catch(error){failure??=error;res.writeHead(500).end();}
  });
  server.on('upgrade',(_req,socket)=>{
    socket.on('error',(error:NodeJS.ErrnoException)=>{if(error.code!=='ECONNRESET')failure??=error;});
    socket.end('HTTP/1.1 426 Upgrade Required\r\nConnection: close\r\nContent-Length: 0\r\n\r\n');
  });
  server.on('connect',(_req,socket)=>socket.destroy());
  await new Promise<void>(done=>server.listen(0,'127.0.0.1',done));
  const address=server.address();assert.ok(address&&typeof address!=='string');
  const origin='http://127.0.0.1:'+address.port;
  writeFileSync(join(codexHome,'auth.json'),'{"OPENAI_API_KEY":"synthetic-native-openai-key"}',{mode:0o600});
  const configPath=join(codexHome,'config.toml');
  writeFileSync(configPath,'openai_base_url = "'+origin+'/v1"\n'+readFileSync(configPath,'utf8'));
  const env={HOME:join(root,'home'),CODEX_HOME:codexHome,TMPDIR:join(root,'tmp'),HOMER_DEEPSEEK_TOKEN:token,
    HTTP_PROXY:origin,HTTPS_PROXY:origin,ALL_PROXY:origin,http_proxy:origin,https_proxy:origin,all_proxy:origin,NO_PROXY:'127.0.0.1',no_proxy:'127.0.0.1'};
  const old=Object.fromEntries(Object.keys(env).map(key=>[key,process.env[key]]));
  Object.assign(process.env,env);
  const roleModel={model:direct?'deepseek-flash':'gpt-6.1-terra',effort:direct?'none':'medium'};
  const desktopConnection=memberRuntimeConfig(resolveMemberSelection({main:roleModel,worker:roleModel}),origin);
  const node=process.execPath;
  const config:Config={workspace,runtime,codexHome,nativeCodexHome:codexHome,appData:root,codexBin:binary,model:'unused',requiresOpenaiAuth:false,stopGraceMs:1000,
    desktopModelSource:'website',dailyDeepSeek:true,pauseOldDesktopWork:true,desktopResources:syntheticDesktop(t,root),desktopConnection};
  const starts:{role:Role;method:string;previous?:string;thread:string;native:string}[]=[];
  const start=async()=>{
    const appConfig:Config=nonMember?{...config,model:'gpt-6.1-terra',effort:'medium',desktopModelSource:undefined,dailyDeepSeek:false,
      desktopConnection:undefined}:config;
    app=new Homer(appConfig,async()=>{},(options,handler)=>{
      const role:Role=options.role==='worker'?'worker':'main';
      // The fixture supplies desktop resource identity. Launch stdio with the test Node.
      if(options.interactionMcp)options.interactionMcp.command=node;
      if(!options.threadId){
        assert.deepEqual(options.tools,[]);
        if(seedLegacy)options.tools=legacyTools;
      }
      const e=new CodexEngine(role==='worker'&&!nonMember?{...appConfig,desktopConnection:{...desktopConnection,worker:{...desktopConnection.worker,baseUrl:origin+'/worker/v1'}}}:appConfig,options,handler);
      e.on('nativeProcess',event=>{
        if(event.category==='imageView'&&event.completed&&event.status==='completed')views.push(role);
      });
      const original=e.start.bind(e);
      e.start=async()=>{
        const thread=await original();
        starts.push({role,method:options.threadMigration?'migrate':options.threadId?'resume':'start',previous:options.threadId,thread,native:e.nativeThreadId!});
        const inventory=await e.request('mcpServerStatus/list',{threadId:thread,serverName:'homer_interactions',detail:'full',limit:100});
        const tools=inventory.data.find((entry:any)=>entry.name==='homer_interactions').tools;
        for(const definition of [CREATE_MARKUP_TOOL,ANNOTATE_IMAGE_TOOL,...(nonMember?[]:[imageTool,videoTool,audioTool])]){
          const listed=tools[definition.name];
          if(definition===audioTool&&!voiceEnabled){
            assert.deepEqual(listed.inputSchema,{type:'object',required:['receipt'],additionalProperties:false,
              properties:{receipt:audioTool.inputSchema.properties.receipt}});
          }else{
            assert.equal(listed.description,definition.description);
            assert.deepEqual(listed.inputSchema,definition.inputSchema);
          }
        }
        if(nonMember)for(const name of names)assert.equal(tools[name],undefined);
        return thread;
      };
      return e;
    },[],async()=>({home:workspace,folders:[]}));
    Object.assign(app,{hasChannelFileDelivery:(scope:{taskId?:string})=>!!scope.taskId});
    const mediaHost=app as unknown as {membershipMedia:(call:ToolCall,tools:unknown,slot:unknown,guard:()=>void,cwd:string)=>Promise<any>};
    const callMedia=mediaHost.membershipMedia.bind(app);
    mediaHost.membershipMedia=async(call,tools,slot,guard,cwd)=>{
      const role:Role=slot?'worker':'main';
      const entry:typeof callbacks[number]={role,call};callbacks.push(entry);
      try{
        entry.value=await callMedia(call,tools,slot,guard,cwd);
        if(call.tool==='generate_image'&&entry.value?.path)generated[role]=entry.value.images;
        if(role==='worker'&&call.tool==='generate_video'&&entry.value?.path)workerReplyPath=entry.value.path;
        return entry.value;
      }catch(error){entry.code=(error as Error).message;throw error;}
    };
    const mediaMcp=app as unknown as {membershipMediaMcp:(tool:string,...args:any[])=>Promise<any>};
    const invokeMedia=mediaMcp.membershipMediaMcp.bind(app);
    mediaMcp.membershipMediaMcp=async(tool,...args)=>{
      const result=await invokeMedia(tool,...args);
      if(tool==='create_markup')markupPath=result.path;
      if(tool==='annotate_image')copyPath=result.path;
      return result;
    };
    await app.start();
    if(seedLegacy)app.store.setMeta('mainToolsHash',mediaToolsHash(legacyTools));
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
  const paid=(tool:string,args:Record<string,unknown>,match:string)=>media(tool,args,match);
  try{
    await start();
    steps.main.push(paid('generate_image',{prompt:'\u0001'.repeat(32_000),authorization:userIntent},'invalid_tool_arguments'));
    await turn('Inspect media options.');
    steps.main.push(paid('generate_image',{prompt:'missing',image:join(workspace,'missing.png')},'media_scope_denied'));
    await turn();
    delete process.env.HOMER_DEEPSEEK_TOKEN;
    steps.main.push(paid('generate_image',{prompt:'expired'},'tool_scope_denied'));
    await turn();process.env.HOMER_DEEPSEEK_TOKEN=token;
    assert.deepEqual(requests,[]);

    steps.main.push(paid('generate_image',{prompt:'edit-jpeg',image:jpegPath,n:2},'image/png'),
      paid('generate_audio',{input:'main speech'},'audio/mpeg'),
      paid('generate_video',{prompt:'replaced frame',first_frame:'generated-image'},'artifact_changed'),
      paid('generate_video',{prompt:'original video',first_frame:'generated-image'},'retrieval_unavailable'),
      paid('generate_image',{prompt:'lost'},'membership_image_result_unconfirmed'),
      paid('generate_image',{prompt:'lost'},'membership_image_result_unconfirmed'),
      host('task_create',{title:'Make synthetic media',goal:userIntent},'taskId'));
    await turn(userIntent+' Edit '+jpegPath+' then use the generated image as the first and last frames.');
    const task=app!.tasks.tasks()[0]!;
    steps.main.push(host('worker_open',{taskId:task.id,message:userIntent,workingDirectory:workerProject},'workerId'));
    const markup={width:4,height:4,rectangles:[{x:0,y:0,width:2,height:2}]};
    steps.worker.push(host('create_markup',markup,'image/png'),
      paid('generate_image',{prompt:'edit-png',image:pngPath,markup:'created-markup',n:2},'image/png'),
      paid('generate_audio',{input:'worker speech'},'audio/mpeg'),
      paid('generate_video',{prompt:'replaced frame',first_frame:'generated-image'},'artifact_changed'),
      paid('generate_video',{prompt:'worker video',first_frame:'generated-image'},'video/mp4'));
    await turn(userIntent+' Edit '+pngPath+' then use the generated image as the first and last frames.');
    const worker=app!.store.runs()[0]!;
    assert.equal(worker.status,'succeeded');
    assert.equal(markupPath?.startsWith(workerProject+'/'),true);
    const originalWorkerVideo=workerReplyPath!;
    assert.ok(originalWorkerVideo.startsWith(join(workspace,'outputs',task.id,worker.id)+'/'));
    assert.deepEqual(requests,['edit-jpeg','main speech','original video','lost','lost','edit-png','worker speech','worker video']);

    const audio=callbacks.find(entry=>entry.call.tool==='generate_audio')?.value;
    const video=callbacks.find(entry=>entry.call.tool==='generate_video'&&entry.value)?.value;
    const workerAudio=callbacks.find(entry=>entry.role==='worker'&&entry.call.tool==='generate_audio')?.value;
    assert.deepEqual(readFileSync(audio.path),mp3);
    assert.deepEqual(readFileSync(workerAudio.path),mp3);
    assert.deepEqual(readFileSync(originalWorkerVideo),mp4);
    assert.equal(video.taskId,taskId);
    for(const entry of callbacks.filter(entry=>entry.call.tool==='generate_image'&&entry.value))assert.deepEqual(readFileSync(entry.value.path),frame);
    assert.deepEqual(legacyAttempts,{main:names,worker:names});
    app!.store.setMeta('workerToolsHash:'+worker.threadId,mediaToolsHash(legacyTools));
    await app!.close({requireAllOwnersConfirmed:true});voiceEnabled=false;seedLegacy=false;
    unavailableVideo=false;
    const beforeMigration=seq;
    await start();
    assert.equal(seq,beforeMigration,'Main migration must finish before any model request');
    steps.main.push(media('generate_video',{receipt:taskId},'video/mp4'),media('generate_audio',{receipt:audio.receipt},'audio/mpeg'));
    await turn('Retrieve the original video and resend the original audio.');
    const downloaded=callbacks.filter(entry=>entry.call.tool==='generate_video').at(-1)?.value;
    assert.deepEqual(readFileSync(downloaded.path),mp4);
    const audioAgain=callbacks.filter(entry=>entry.call.tool==='generate_audio').at(-1)?.value;
    assert.equal(audioAgain.path,audio.path);
    replyPath=downloaded.path;workerAudioPath=workerAudio.path;publishWorker=true;
    const legacyReceipt='audio-00000000-0000-4000-8000-000000000001';
    const legacyFilename=legacyReceipt+'.mp3';
    legacyAudioPath=join(dirname(workerAudio.path),legacyFilename);
    const historical={...workerAudio,receipt:legacyReceipt,filename:legacyFilename,path:legacyAudioPath,
      sha256:createHash('sha256').update(mp3).digest('hex')};
    // A historical row uses its original user request as operationId and has no worker field.
    writeFileSync(legacyAudioPath,mp3);
    app!.store.db.prepare(`INSERT INTO operations(id,actorAgentId,scopeId,operationId,kind,payloadHash,state,detailsJson,responseJson)
      VALUES(?,'host',?,?,'membership_audio',?,'confirmed','{}',?)`).run(legacyReceipt,'membership_audio:'+app!.store.meta('mainThread'),
      'media-test-'+(turnNo+1),historical.sha256,JSON.stringify(historical));
    steps.main.push(media('generate_video',{receipt:taskId},'video/mp4'),
      host('worker_message',{workerId:worker.workerId,message:userIntent},'queued'));
    steps.worker.push(media('generate_audio',{receipt:audio.receipt},'membership_audio_receipt_unavailable'),
      media('generate_audio',{receipt:workerAudio.receipt},'audio/mpeg'),
      media('generate_audio',{receipt:legacyReceipt},'audio/mpeg'),
      media('generate_video',{receipt:workerVideoId},'video/mp4'));
    const delivered=await turn();
    assert.deepEqual(app!.readMessageFile({threadId:delivered.threadId,messageId:delivered.id,destination:pathToFileURL(downloaded.path).href}).bytes,mp4);
    assert.equal(callbacks.filter(entry=>entry.role==='main'&&entry.call.tool==='generate_video').at(-1)?.value.path,downloaded.path);
    const workerAudioAgain=callbacks.findLast(entry=>entry.role==='worker'&&entry.value?.receipt===workerAudio.receipt)?.value;
    assert.deepEqual(workerAudioAgain,workerAudio);
    assert.deepEqual(callbacks.findLast(entry=>entry.role==='worker'&&entry.value?.receipt===legacyReceipt)?.value,historical);
    const workerDownload=callbacks.filter(entry=>entry.role==='worker'&&entry.call.tool==='generate_video').at(-1)?.value;
    assert.equal(workerDownload.path,originalWorkerVideo);
    assert.deepEqual(readFileSync(workerDownload.path),mp4);
    const publication=app!.store.db.prepare("SELECT json_extract(responseJson,'$.messageId') id FROM operations WHERE kind='worker_final' AND scopeId=? AND state='confirmed' ORDER BY rowid DESC LIMIT 1").get(task.id);
    assert.equal(typeof publication?.id,'string');
    const transferred=app!.readCommittedMessage(String(publication?.id),{taskId:task.id,taskVersion:worker.version});
    assert.ok(transferred&&'parts' in transferred);
    assert.deepEqual(transferred.parts,[{path:originalWorkerVideo},{path:workerAudio.path},{path:legacyAudioPath}]);
    assert.deepEqual(Buffer.from(app!.readChannelFile(legacyAudioPath).data,'base64'),mp3);
    assert.deepEqual(Buffer.from(app!.readChannelFile(workerAudio.path).data,'base64'),mp3);
    assert.deepEqual(Buffer.from(app!.readChannelFile(originalWorkerVideo).data,'base64'),mp4);
    assert.deepEqual(gets,['/v1/videos/'+taskId,'/v1/videos/'+workerVideoId,'/v1/videos/'+workerVideoId+'/content',
      '/v1/videos/'+taskId,'/v1/videos/'+taskId+'/content']);
    assert.deepEqual(requests,['edit-jpeg','main speech','original video','lost','lost','edit-png','worker speech','worker video']);
    assert.deepEqual(starts.map(e=>[e.role,e.method]),[['main','start'],['worker','start'],['main','migrate'],['worker','migrate']]);
    assert.equal(starts[0]!.thread,starts[2]!.thread);assert.equal(starts[1]!.thread,starts[3]!.thread);
    assert.notEqual(starts[0]!.native,starts[2]!.native);assert.notEqual(starts[1]!.native,starts[3]!.native);
    assert.ok(catalogs.includes('worker')&&catalogs.includes('main'));
    assert.equal(app!.store.runs().at(-1)?.status,'succeeded');
    replyPath=undefined;publishWorker=false;delayDispatch=true;
    steps.main.push(host('worker_message',{workerId:worker.workerId,message:'Report readiness.'},'queued'));
    reportSteps.push(media('generate_image',{prompt:'forged report',image:pngPath},'media_scope_denied'),
      paid('generate_image',{prompt:'main from report'},'image/png'),
      host('worker_open',{taskId:task.id,message:'Run delayed synthetic generation'},'workerId'));
    delayedWorkerSteps.push(media('generate_audio',{receipt:legacyReceipt},'membership_audio_receipt_unavailable'),paid('generate_image',{prompt:'worker from report'},'image/png'));
    await turn();
    assert.deepEqual(requests.slice(8),['main from report','worker from report']);
    assert.equal(app!.store.runs().at(-1)?.sourceRequestId,null);
    assert.equal(app!.store.runs().at(-1)?.status,'succeeded');
    if(!direct){
      // Switch both original threads to a nonmember OpenAI provider routed to this loopback server.
      await app!.close({requireAllOwnersConfirmed:true});nonMember=true;
      const beforeFork=starts.length,postCount=requests.length;
      legacyAttempts.main=[];legacyAttempts.worker=[];
      await start();
      const annotate=host('annotate_image',{path:pngPath,rectangles:markup.rectangles},'image/png');
      const view={tool:'view_image',args:{},expected:'image'};
      steps.main.push(host('create_markup',markup,'image/png'),annotate,view,
        host('worker_message',{workerId:worker.workerId,message:'Draw a markup after switching accounts.'},'queued'));
      steps.worker.push(host('create_markup',markup,'image/png'),annotate,view);
      await turn('Draw local markups on Main and Worker.');
      assert.deepEqual(views,['main','worker']);
      const alternate=starts.slice(beforeFork);
      assert.deepEqual(alternate.map(entry=>entry.role),['main','worker']);
      assert.equal(alternate[0]!.thread,starts[0]!.thread);
      assert.equal(alternate[1]!.thread,starts[1]!.thread);
      assert.notEqual(alternate[0]!.native,starts[0]!.native);
      assert.notEqual(alternate[1]!.native,starts[1]!.native);
      assert.deepEqual(legacyAttempts,{main:[],worker:[]});
      assert.equal(requests.length,postCount);

      await app!.close({requireAllOwnersConfirmed:true});nonMember=false;
      legacyAttempts.main=[];legacyAttempts.worker=[];
      const returnAt=starts.length;
      await start();
      steps.main.push(media('generate_audio',{receipt:audio.receipt},'audio/mpeg'),
        host('worker_message',{workerId:worker.workerId,message:'Resend the same MP3 after switching back.'},'queued'));
      steps.worker.push(media('generate_audio',{receipt:workerAudio.receipt},'audio/mpeg'));
      await turn('Retrieve the original voice results.');
      assert.notEqual(starts[returnAt]!.native,alternate[0]!.native);
      assert.notEqual(starts[returnAt+1]!.native,alternate[1]!.native);
      assert.deepEqual(legacyAttempts,{main:[],worker:[]});
      assert.equal(requests.length,postCount);
    }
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
