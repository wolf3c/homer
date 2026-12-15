import {annotationPdf} from './fixtures/annotation-pdf.js';
import {createHash} from 'node:crypto';
import {openTaskWorker} from './fixtures/open-task-worker.js';
import assert from'node:assert/strict';
import test from'node:test';
import{writeFileSync,mkdirSync,symlinkSync,readFileSync}from'node:fs';
import{join,dirname}from'node:path';
import{pathToFileURL}from'node:url';
import{htmlAttachmentFixture}from'./canvas-html-publication-fixture.js';
import{fixture,until}from'./fixtures/worker-chat-host.js';
import{mcpCall}from'./fixtures/host-mcp-call.js';
import{parseResourceReference,referenceKey,resourceReferenceText}from'../src/preview-reference.js';
import{hostMcpTools}from'../src/worker-interaction-mcp.js';
async function call(peer:any,name:string,args:unknown,id:string){
 const role=peer.options.role==='worker'?'worker':'main',argv=peer.options.interactionMcp.args,path=argv[argv.indexOf(role)-1];
 peer.emit('hostMcpToolStarted',{threadId:peer.threadId,turnId:peer.turnId,itemId:id,tool:name,arguments:args});
 return mcpCall(path,name,args,{callId:id,'x-codex-turn-metadata':{turn_id:peer.turnId}});
}
const note={id:'note',element:'Submit',elementPath:'#submit',comment:'检查提交后的结果',x:4,y:8};
test('browser captures keep original provenance and distinct navigated-page groups',()=>{
 const source={kind:'web' as const,messageId:'m',sourceId:'link-1',url:'https://example.com/',title:'Original'};
 const page={id:'page-00000000-0000-4000-8000-000000000000',url:'https://example.com/next',title:'Next'};
 const current=parseResourceReference({kind:'web',source,page,annotations:[note]});
 assert.equal(current.source.kind,'web');assert.match(resourceReferenceText(current),/Original/);assert.match(resourceReferenceText(current),/Next/);
 assert.notEqual(referenceKey(current),referenceKey({kind:'web',source}));
 assert.equal(referenceKey({...current,page:{...page,url:source.url}}),referenceKey({kind:'web',source}));
 assert.throws(()=>parseResourceReference({...current,page:{...page,url:'file:///etc/passwd'}}),/invalid_resource_reference/);
});
test('preview tools are only advertised with an attached desktop transport',()=>{
 assert(!hostMcpTools('main').some(t=>t.name==='preview_open'));
 for(const role of ['main','worker']as const)assert(hostMcpTools(role,false,false,false,true).some(t=>t.name==='preview_act'));
});
test('Main preview calls authenticate native identity, bind source and never replay a call ID',async()=>{
 const f=fixture(),requests:any[]=[];
 f.app.bindBrowserPreview(async(owner,action,input)=>{requests.push({owner,action,input});return{pageId:'synthetic-page',document:1};});
 try{
  f.setScript(async main=>{
   assert(main.options.interactionMcp!.args.includes('browser-preview'));
   const args={url:'https://example.com/report'};
   assert.equal((await call(main,'preview_open',args,'open')).error,undefined);
   assert.equal((await call(main,'preview_open',args,'open')).error,'host_call_already_dispatched');
   assert.equal((await call(main,'preview_open',{url:'file:///etc/passwd'},'invalid-url')).error,'preview_url_invalid');
   assert.equal((await call(main,'preview_act',{pageId:'p',document:1,action:'fill',selector:'aria-ref=e1'},'missing-value')).error,'preview_value_required');
   return{status:'completed',text:'Done'};
  });
  await f.app.start();await f.app.message('Work on the report','browser-source');
  assert.deepEqual(requests.map(request=>request.action),['open','turn-ended']);const req=requests[0];
  assert.equal(requests[1].owner.turnId,req.owner.turnId);
  assert.equal(req.owner.threadId,f.app.store.meta('mainThread'));assert.match(req.owner.owner,/^main:/);
  assert.equal(req.input.source.requestId,'browser-source');assert.equal(req.input.source.url,'https://example.com/report');
 }finally{await f.close();}
});
test('Main opens an ordinary file outside its working directory without a message source',async()=>{
 const f=fixture(),path=join(dirname(f.app.config.workspace),'ordinary.html'),html='<h1>Outside workspace</h1>';
 writeFileSync(path,html);
 let result:any;
 f.app.bindBrowserPreview(async(_actor,action,input)=>{
  if(action==='open'){
   assert.equal(input.localPath,path);
   assert.equal((await f.app.readPreviewOriginal({path})).bytes.toString(),html);
  }
  return {pageId:'synthetic-page',document:1};
 });
 try{
  f.setScript(async main=>{
   result=await call(main,'preview_open',{path},'outside');
   return {status:'completed',text:'Checked'};
  });
  await f.app.start();await f.app.message('Open the outside file','outside-preview');
  assert.equal(result?.error,undefined);assert.equal(result?.result?.pageId,'synthetic-page');
 }finally{await f.close();}
});
test('two Worker MCP endpoints can read the same page with their own caller identity',async()=>{
 const f=fixture(),requests:any[]=[];
 f.app.bindBrowserPreview(async(owner,action,input)=>{requests.push({owner,action,input});return{id:'page-'+requests.length,document:1};});
 try{
  f.setScript(async(main,text)=>{if(text==='Delegate browser work'){await openTaskWorker(main,'Read one page');await openTaskWorker(main,'Read another page');}return{status:'completed',text:'Delegated'};});
  await f.app.start();await f.app.message('Delegate browser work','worker-browser-source');
  await until(()=>f.engines.filter(e=>e.options.role==='worker'&&e.finish).length===2);
  const workers=f.engines.filter(e=>e.options.role==='worker');
  const responses=await Promise.all(workers.map((w,i)=>call(w,'preview_read',{pageId:'shared-page'},'read-worker-'+i)));
  assert(responses.every(r=>!r.error));assert.equal(requests.length,2);
  assert.notEqual(requests[0].owner.owner,requests[1].owner.owner);assert.equal(requests[0].owner.threadId,requests[1].owner.threadId);
  assert(requests.every(r=>r.input.pageId==='shared-page'&&!Object.hasOwn(r.input,'access')));
 }finally{await f.close();}
});
test('ordinary web opens and sent references keep separate source rules',async()=>{
 const pageId='page-00000000-0000-4000-8000-000000000000',claims:unknown[]=[];
 const f=fixture();
 f.app.bindBrowserPreview(async(owner,action,input)=>{
  if(action==='read')claims.push(input.access);
  return {id:pageId,url:'https://example.com/next',owner:owner.owner,control:'user',locked:false,agentAssigned:true,
    relatedPages:[{pageId:'related',url:'https://example.com/',title:'Related',control:'agent'}]};
 });
 try{
  f.setScript(async main=>{
   const result=await call(main,'preview_read',{pageId},'read-'+main.turnId);
   assert.equal(result.error,undefined);
   assert.equal(result.result.pageId,pageId);
   for(const field of ['id','owner','control','locked','agentAssigned'])assert(!Object.hasOwn(result.result,field));
   assert.deepEqual(result.result.relatedPages,[{pageId:'related',url:'https://example.com/',title:'Related'}]);
   return {status:'completed',text:'Checked'};
  });
  await f.app.start();await f.app.message('Synthetic source','known-request');
  const threadId=f.app.store.meta('mainThread')!,message=f.app.history.list(threadId).find(m=>m.role==='user')!;
  const source={kind:'browser' as const,messageId:message.id,url:'https://example.com/',title:'Selected link'};
  assert((await f.app.openBrowserPreview({threadId,source}))as object);
  await assert.rejects(f.app.openBrowserPreview({threadId:'other-thread',source}),/preview_unavailable/);
  assert(await f.app.openBrowserPreview({threadId,source:{...source,messageId:'unknown-message'}}));
  await f.app.submitMessage({requestId:'annotated-source',text:'请按备注修改',resourceReference:{kind:'web',source,annotations:[note],page:{id:pageId,url:'https://example.com/next',title:'Navigated'}}});
  await until(()=>f.inputs.some(text=>text.includes('Navigated')));
  assert(f.inputs.some(text=>text.includes('用户批注：检查提交后的结果')));
  await f.app.idle();
  assert.deepEqual(claims,[undefined,undefined]);
  await assert.rejects(async()=>f.app.submitMessage({requestId:'bad-reference',text:'x',resourceReference:{kind:'web',source:{kind:'browser',requestId:'missing-request',url:source.url,title:source.title},annotations:[note]}}),/preview_source_mismatch/);
 }finally{await f.close();}
});

test('a plain user reply resumes the Worker on the same page with one read and one write',async()=>{
 const f=fixture(),pageId='page-assisted',requests:{action:string;input:unknown}[]=[];
 let workerId='';
 f.app.bindBrowserPreview(async(_owner,action,input)=>{
  if(action!=='turn-ended')requests.push({action,input});
  return {id:pageId,document:1,displayRequested:action==='show'};
 });
 try{
  f.setScript(async(main,text)=>{
   if(text==='Operate the form')workerId=(await openTaskWorker(main,text)).workerId;
   if(text==='The form is filled. Continue.')await main.call('worker_message',{workerId,message:text});
   return {status:'completed',text:'Checked'};
  });
  await f.app.start();await f.app.message('Operate the form','task-source');
  await until(()=>f.engines.some(peer=>peer.options.role==='worker'&&peer.finish));
  const worker=f.engines.find(peer=>peer.options.role==='worker')!;
  const show=await call(worker,'preview_show',{pageId},'show-form');
  assert.equal(show.result.displayRequested,true);
  worker.finish!({status:'completed',text:'Please fill the form and tell me when to resume.'});await f.app.idle();

  await f.app.message('The form is filled. Continue.','task-answer');
  const nextWorker=()=>f.engines.filter(peer=>peer.options.role==='worker')[1];
  await until(()=>!!nextWorker()?.finish);
  const resumed=nextWorker()!;
  assert.match(resumed.input!,/The form is filled\. Continue\./);
  const read=await call(resumed,'preview_read',{pageId},'check-form');
  assert.equal(read.error,undefined);
  const act={pageId,document:read.result.document,action:'click',selector:'#submit'};
  assert.equal((await call(resumed,'preview_act',act,'submit-form')).error,undefined);
  assert.deepEqual(requests,[{action:'show',input:{pageId}},{action:'read',input:{pageId}},{action:'act',input:act}]);

  const thread=f.app.store.meta('mainThread')!,source=f.app.history.inputs(thread,['task-source']).get('task-source')!;
  assert(f.app.history.revokeMessage(thread,source.id));
  assert.equal((await call(resumed,'preview_read',{pageId},'read-after-revoke')).error,undefined);
  resumed.finish!({status:'completed',text:'Checked'});
 }finally{await f.close();}
});

test('legacy Preview parameters are accepted without a second read or reply lookup',async()=>{
 const f=fixture(),pageId='page-main-help',requests:{action:string;input:unknown}[]=[];
 f.app.bindBrowserPreview(async(_owner,action,input)=>{
  if(action!=='turn-ended')requests.push({action,input});
  return {id:pageId,document:1,displayRequested:input.control==='request-user',released:input.control==='release'};
 });
 try{
  f.setScript(async(main)=>{
   const show=await call(main,'preview_show',{pageId,control:'request-user'},'legacy-show');
   assert.equal(show.result.displayRequested,true);
   const read=await call(main,'preview_read',{pageId,resumeHumanHelp:true},'legacy-read');
   assert.equal(read.result.document,1);
   const release=await call(main,'preview_show',{pageId,control:'release'},'legacy-release');
   assert.equal(release.result.released,true);
   return {status:'completed',text:'Checked'};
  });
  await f.app.start();await f.app.message('Read the form','legacy-preview');
  assert.deepEqual(requests,[
   {action:'show',input:{pageId,control:'request-user'}},
   {action:'read',input:{pageId}},
   {action:'show',input:{pageId,control:'release'}},
  ]);
 }finally{await f.close();}
});

test('ordinary web navigation does not require the URL in a message',async()=>{
 const f=fixture(),calls:Record<string,unknown>[]=[];
 f.app.bindBrowserPreview(async(_actor,_action,input)=>{calls.push(input);return {opened:true};});
 try{
  const url='https://example.com/final',internal='https://example.com/internal';
  f.setScript(async main=>{
   const final={itemId:'web-final',phase:'final_answer' as const,text:`[Report](${url})`};
   for(const message of [{itemId:'hidden',phase:'commentary',text:`[Internal](${internal})`},final])
    main.emit('agentMessage',{threadId:main.threadId,turnId:main.turnId,...message,completed:true});
   return {status:'completed',text:final.text,messages:[final]};
  });
  await f.app.start();await f.app.message('Link to the report','native-link');
  const threadId=f.app.store.meta('mainThread')!,node=f.app.processes.list(threadId).find(item=>item.sourceKind==='user')!;
  const source={kind:'browser',messageId:node.messageId,url,title:'Report'};
  assert.deepEqual(await f.app.openBrowserPreview({threadId,source}),{opened:true});
  assert.deepEqual(await f.app.openBrowserPreview({threadId,source,show:false}),{opened:true});
  assert.deepEqual(calls,[{source,user:true},{source,user:true,show:false}]);
  for(const unlisted of [internal,'https://example.com/forged'])
   assert.deepEqual(await f.app.openBrowserPreview({threadId,source:{...source,url:unlisted}}),{opened:true});
  f.app.history.record('legacy-web-source',threadId,`[Report](${url})`);
  const legacy={kind:'web',messageId:'legacy-web-source',sourceId:'link-1',url,title:'Report'};
  assert.deepEqual(await f.app.openBrowserPreview({threadId,source:legacy}),{opened:true});
  f.app.history.revokeMessage(threadId,legacy.messageId);
  assert.deepEqual(await f.app.openBrowserPreview({threadId,source:legacy}),{opened:true});
 }finally{await f.close();}
});

test('executable HTML reads only its own asset directory and preserves canonical-path checks',()=>{
 const f=htmlAttachmentFixture();try{
  const ref=f.send(),folder=dirname(f.original);mkdirSync(join(folder,'assets'));writeFileSync(join(folder,'assets/style.css'),'body{color:red}');writeFileSync(join(folder,'app.js'),'document.title="Loaded"');writeFileSync(join(folder,'data.txt'),'private text');writeFileSync(join(f.dir,'outside.js'),'outside');
  assert.equal(f.app.readAttachment({...ref,resource:'assets/style.css'}).mime,'text/css');assert.equal(f.app.readAttachment({...ref,resource:'app.js'}).mime,'application/javascript');
  assert.throws(()=>f.app.readAttachment({...ref,resource:'../outside.js'}),/artifact_path_denied/);assert.throws(()=>f.app.readAttachment({...ref,resource:'data.txt'}),/media_preview_unavailable/);
  symlinkSync(join(f.dir,'outside.js'),join(folder,'linked.js'));assert.throws(()=>f.app.readAttachment({...ref,resource:'linked.js'}),/artifact_path_denied/);
 }finally{f.close();}
});

test('fixed Markdown keeps its image references and opens explicit ordinary file links through the native reader',async()=>{
 const f=htmlAttachmentFixture('plan.md',Buffer.from('![Saved image](../saved.png)'));
 try{
  const second=join(dirname(f.original),'fixed.html'),ordinary=join(f.dir,'ordinary.js');
  const pixel=Buffer.from([137,80,78,71,13,10,26,10]);
  writeFileSync(second,'<!doctype html><h1>Fixed</h1>');
  writeFileSync(ordinary,'// Ordinary');
  writeFileSync(join(f.dir,'saved.png'),pixel);
  writeFileSync(join(f.dir,'current.png'),pixel);
  const report=join(dirname(f.original),'report.md');
  writeFileSync(report,'## 说明');
  const ref=f.send([{path:f.original},{path:second},{path:report}]),message=f.history.message(ref.messageId)!;
  const source={kind:'attachment',messageId:ref.messageId,assetId:ref.assetId,revision:ref.revision,title:'plan.md',sha256:ref.sha256};
  f.app.bindBrowserPreview(async(_actor:unknown,_action:string,input:unknown)=>input);
  const open=(href:string)=>f.app.openBrowserPreview({threadId:f.threadId,source,href});
  writeFileSync(f.original,'![New image](../current.png)');
  assert.deepEqual(Buffer.from(f.app.readAttachment({...ref,resource:'../saved.png'}).data,'base64'),pixel);
  assert.throws(()=>f.app.readAttachment({...ref,resource:'../current.png'}),/artifact_path_denied/);
  for(const href of ['../ordinary.js',pathToFileURL(ordinary).href])
   assert.deepEqual(await open(href),{page:{source:{kind:'message-file',messageId:ref.messageId,destination:pathToFileURL(ordinary).href,title:'ordinary.js'},user:true,show:false}});
  const snapshot=message.attachments![2]!;
  writeFileSync(report,'changed');
  assert.deepEqual(await open('report.md#说明'),{heading:'说明',page:{source:{kind:'attachment',messageId:ref.messageId,...snapshot,
    title:'report.md',sha256:f.media.asset(snapshot).hash},user:true,show:false}});
  const secondRef=message.attachments![1]!,asset=f.media.asset(secondRef);
  assert.deepEqual(await open('fixed.html'),{page:{source:{kind:'attachment',messageId:ref.messageId,...secondRef,title:asset.filename,sha256:asset.hash},user:true,show:false}});
  f.store.db.prepare('UPDATE media_assets SET sourcePath=? WHERE id=?').run(second,secondRef.assetId);
  writeFileSync(second,'<!doctype html><h1>Changed original</h1>');
  assert.deepEqual(await open('fixed.html'),{page:{source:{kind:'message-file',messageId:ref.messageId,destination:pathToFileURL(second).href,title:'fixed.html'},user:true,show:false}});
  f.history.revokeMessage(f.threadId,ref.messageId);
  await assert.rejects(open('../ordinary.js'),/media_scope_denied/);
  await assert.rejects(open('report.md#说明'),/media_scope_denied/);
 }finally{f.close();}
});

test('desktop Markdown loads the images referenced by an ordinary original without message registration',async()=>{
 const f=fixture();
 try{
  await f.app.start();
  const root=f.app.config.workspace,folder=join(root,'documents');
  mkdirSync(folder);
  const markdown=join(folder,'plan.md');
  const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64');
  writeFileSync(markdown,'![图](../pixel.png)');
  writeFileSync(join(root,'pixel.png'),pixel);
  writeFileSync(join(root,'unlisted.png'),pixel);
  const source={threadId:f.app.store.meta('mainThread'),messageId:'no-source-registration',destination:pathToFileURL(markdown).href};
  assert.deepEqual(f.app.readMessageFile({...source,resource:'../pixel.png'},true).bytes,pixel);
  assert.throws(()=>f.app.readMessageFile({...source,resource:'../unlisted.png'},true),/artifact_path_denied/);
  const anchored={...source,destination:markdown+'#说明',resource:'../pixel.png'};
  assert.deepEqual(f.app.readMessageFile(anchored,true).bytes,pixel);
  if(process.platform!=='win32'){
    const nested=join(folder,'nested');
    mkdirSync(nested);
    const other=join(nested,'other.md');
    writeFileSync(other,'![图](../pixel.png)');
    symlinkSync(other,anchored.destination);
    assert.throws(()=>f.app.readMessageFile(anchored,true),/artifact_missing/);
  }
 }finally{await f.close();}
});

test('explicit document links open originals without a source registration',async()=>{
 const f=fixture(),calls:Record<string,unknown>[]=[];
 f.app.bindBrowserPreview(async(_actor,_action,input)=>{calls.push(input);return {id:'opened'};});
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!,root=f.app.config.workspace;
  const plan=join(root,'plan.md'),demo=join(root,'demo.html'),link=join(root,'linked.html');
  const url=(path:string)=>pathToFileURL(path).href;
  writeFileSync(plan,'[交互 Demo](demo.html)');
  writeFileSync(demo,'<!doctype html><p>demo</p>');
  symlinkSync(demo,link);
  const source=(messageId:string)=>({kind:'message-file',messageId,destination:url(plan),title:'plan.md'});
  f.app.history.record('plan-only',threadId,`[方案](${url(plan)})`);
  assert.deepEqual(await f.app.openBrowserPreview({threadId,source:source('plan-only'),href:'demo.html'}),{page:{id:'opened'}});
  f.app.history.record('plan-and-demo',threadId,`[方案](${url(plan)}) · [Demo](${url(demo)}) · [Link](${url(link)})`);
  const open=(href:string)=>f.app.openBrowserPreview({threadId,source:source('plan-and-demo'),href});
  assert.deepEqual(await open('demo.html'),{page:{id:'opened'}});
  assert.deepEqual(calls.at(-1),{source:{kind:'message-file',messageId:'plan-and-demo',destination:url(demo),title:'demo.html'},user:true,show:false});
  assert.deepEqual(await open('../demo.html'),{page:{id:'opened'}});
  assert.equal((calls.at(-1)?.source as {destination:string}).destination,url(join(dirname(root),'demo.html')));
  assert.deepEqual(await open('linked.html'),{page:{id:'opened'}});
  f.app.history.revokeMessage(threadId,'plan-and-demo');
  assert.deepEqual(await open('demo.html'),{page:{id:'opened'}});

  f.setScript(async main=>{
    const final={itemId:'linked-files',phase:'final_answer' as const,text:`[方案](${url(plan)}) · [Demo](${url(demo)})`};
    main.emit('agentMessage',{threadId:main.threadId,turnId:main.turnId,...final,completed:true});
    return {status:'completed',text:final.text,messages:[final]};
  });
  await f.app.message('交付方案和演示','deliver-linked-files');
  const reply=f.app.store.db.prepare('SELECT replyId FROM conversation_inputs WHERE requestId=?').get('deliver-linked-files')?.replyId as string;
  assert.deepEqual(f.app.finalAttachmentDestinations(reply),[]);
  writeFileSync(demo,'<!doctype html><p>原件已变化</p>');
  assert.deepEqual(await f.app.openBrowserPreview({threadId,source:source(reply),href:'demo.html'}),{page:{id:'opened'}});
  assert.match(f.app.readMessageFile({threadId,messageId:reply,destination:url(demo)}).bytes.toString(),/原件已变化/);
 }finally{await f.close();}
});

test('explicit HTML and Markdown inner links use the same local file entry',async()=>{
 const f=fixture();
 f.app.bindBrowserPreview(async(_actor,_action,input)=>input);
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!,root=f.app.config.workspace;
  writeFileSync(join(root,'demo.html'),'<!doctype html><p>neighbor</p>');
  for(const filename of ['source.html','source.md']){
    const path=join(root,filename);
    writeFileSync(path,filename.endsWith('.html')?'<a href="demo.html">Demo</a>':'[Demo](demo.html)');
    f.setScript(async main=>{
      const final={itemId:'source-file',phase:'final_answer' as const,text:`[来源](${pathToFileURL(path).href})`};
      main.emit('agentMessage',{threadId:main.threadId,turnId:main.turnId,...final,completed:true});
      return {status:'completed',text:final.text,messages:[final]};
    });
    const requestId='deliver-'+filename.replace('.','-');
    await f.app.message('交付来源',requestId);
    const messageId=f.app.store.db.prepare('SELECT replyId FROM conversation_inputs WHERE requestId=?').get(requestId)?.replyId as string;
    const source={kind:'message-file',messageId,destination:pathToFileURL(path).href,title:filename};
    const request={threadId,source,href:'demo.html'};
    const result=await f.app.openBrowserPreview(request) as {page:{source:{destination:string};show:boolean}};
    assert.equal(result.page.source.destination,pathToFileURL(join(root,'demo.html')).href);
    assert.equal(result.page.show,false);
  }
 }finally{await f.close();}
});

test('a registered current original resolves its explicit links without a directory or registration gate',async()=>{
 const f=fixture();
 f.app.bindBrowserPreview(async(_actor,_action,input)=>input);
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!,requestId='registered-link';
  const folder=join(f.app.config.workspace,'folder');
  mkdirSync(folder);
  const parent=join(folder,'source.md'),child=join(f.app.config.workspace,'target.js');
  writeFileSync(parent,'[Target](../target.js)');writeFileSync(child,'// Target');
  const [ref]=f.app.selectLocalAttachments({threadId,requestId,paths:[parent]});
  f.app.submitMessage({requestId,text:'Source',attachments:[ref!]});
  await f.app.idle();
  const messageId=f.app.history.inputs(threadId,[requestId]).get(requestId)!.id;
  const source={kind:'message-file',messageId,destination:`/api/media/${messageId}/${ref!.assetId}/${ref!.revision}`,title:'source.md'};
  const result=await f.app.openBrowserPreview({threadId,source,href:'../target.js'}) as {page:{source:{destination:string}}};
  assert.equal(result.page.source.destination,pathToFileURL(child).href);
  f.app.history.revokeMessage(threadId,messageId);
  await assert.rejects(f.app.openBrowserPreview({threadId,source,href:'../target.js'}),/scope|revoked/);
 }finally{await f.close();}
});

test('a scheduled background turn opens and reads a Preview URL without a historical request',async()=>{
 const f=fixture(),requests:any[]=[];
 const results:any[]=[];
 f.app.bindBrowserPreview(async(owner,action,input)=>{
  requests.push({owner,action,input});
  return {id:'synthetic-background-page',document:1};
 });
 f.setScript(async(main,body)=>{
  if(!body.includes('[定时消息正文]'))return {status:'completed',text:'Ready'};
  results.push(await call(main,'preview_open',{url:'https://example.com/report'},'background-preview'));
  results.push(await call(main,'preview_read',{pageId:'synthetic-background-page'},'background-read'));
  return {status:'completed',text:''};
 });
 try{
  await f.app.start();
  const instanceId=f.app.store.meta('mainAgentId')!,threadId=f.app.store.meta('mainThread')!;
  f.app.store.transaction(()=>f.app.inputs.enqueueScheduled({deliveryId:'background-preview-delivery',scheduleId:'synthetic-schedule',scheduledAt:Date.now(),text:'Read a browser result',sourceRef:JSON.stringify({instanceId,threadId,creatorAgentId:instanceId})}));
  f.app.recheckScheduledMessages();
  await f.app.idle();
  assert.equal(results[0].result.historyReference,'unavailable');
  assert.equal(results[0].result.pageId,'synthetic-background-page');
  assert.equal(results[1].error,undefined);
  assert.deepEqual(requests.map(request=>request.action),['open','read','turn-ended']);
  assert.equal(requests[2].owner.turnId,requests[0].owner.turnId);
  assert.equal(requests[0].owner.requestId,undefined);
  assert.ok(requests[0].owner.turnId);
 }finally{await f.close();}
});

test('background location uses an active native turn and expires a stale turn',async()=>{
 const f=fixture();
 const actions:{action:string;input:Record<string,unknown>}[]=[];
 f.app.bindBrowserPreview(async(_actor,action,input)=>{actions.push({action,input});});
 const active='c4bd32b7-44f1-46ea-927c-9c06bac83050',stale='c4bd32b7-44f1-46ea-927c-9c06bac83051';
 const failures:unknown[]=[];
 f.setScript(async(main,body)=>{
  if(!body.includes('[定时消息正文]'))return {status:'completed',text:'Ready'};
  const scope={threadId:main.threadId,owner:'main:'+main.threadId,pageId:'page-synthetic-location',origin:'https://example.com',permission:'geolocation',interactive:false};
  try{
   await f.app.browserPermission({...scope,id:stale,turnId:'an-expired-turn'});
   const decision=f.app.browserPermission({...scope,id:active,turnId:main.turnId});
   await until(()=>actions.some(entry=>entry.action==='location-card'));
   const card=actions.find(entry=>entry.action==='location-card')!;
   const id=String(card.input.cardId);
   assert.equal(f.app.interactions.inspect(id).authority.sourceRequestId,undefined);
   f.app.submitMessage({interactionId:id,requestId:'deny-background-location',text:'拒绝本次操作'});
   await decision;
  }catch(error){failures.push(error);throw error;}
  return {status:'completed',text:''};
 });
 try{
  await f.app.start();
  const threadId=f.app.store.meta('mainThread')!,instanceId=f.app.store.meta('mainAgentId')!;
  f.app.store.transaction(()=>f.app.inputs.enqueueScheduled({deliveryId:'location-background',scheduleId:'synthetic-schedule',scheduledAt:Date.now(),text:'Read location',sourceRef:JSON.stringify({threadId,instanceId,creatorAgentId:instanceId})}));
  f.app.recheckScheduledMessages();
  await f.app.idle();
  assert.deepEqual(failures,[]);
  assert.deepEqual(actions.map(entry=>[entry.action,entry.input.id,entry.input.allow]),[
   ['location-decision',stale,false],['location-card',active,undefined],['location-decision',active,false],
  ]);
 }finally{await f.close();}
});

for(const choice of ['允许本次操作','记住此站点','拒绝本次操作','expired','revoked'] as const)test('Worker location waits for Main and binds the original document: '+choice,async()=>{
 const f=fixture(),actions:{action:string;input:Record<string,unknown>}[]=[];
 const requestId='9f3de95e-4caa-42bc-b0b7-74271664d019';
 let original:Promise<void>|undefined,escalated=false,entered=false,release!:()=>void;
 const waitForReply=new Promise<void>(done=>{release=done;});
 f.app.bindBrowserPreview(async(actor,action,input)=>{
  actions.push({action,input});
  if(action==='act'){
   original=f.app.browserPermission({...actor,id:requestId,pageId:input.pageId,document:input.document,
    origin:'https://example.com',permission:'geolocation',interactive:false});
  }
  return {id:'worker-location-page',document:7};
 });
 const interactionCall=async(main:any,name:string,args:unknown)=>{
  const response=await call(main,name,args,name+'-'+main.turnId);
  assert.equal(response.error,undefined);
  return response.result;
 };
 f.setScript(async(main,text)=>{
  if(text==='Delegate location'){await openTaskWorker(main,'Check approximate local weather');return {status:'completed',text:'Delegated'};}
  const context=f.app['mainContext'];
  const id=context?.interactionId??context?.queuedInput?.input.interactionId;
  if(!id)return {status:'completed',text:''};
  const inspected=await interactionCall(main,'inspect_interaction',{interactionId:id});
  if(inspected.state==='pending_main'){
   assert.equal(actions.some(item=>item.action==='location-card'),false);
   const denied=await call(main,'respond_interaction',{interactionId:id,action:'approve',reason:'No personal decision'},'location-premature');
   assert.equal(denied.error,'interaction_user_decision_required');
   await interactionCall(main,'escalate_interaction',{interactionId:id,question:'Confirm location',reason:'The original page requires your location'});
   escalated=true;
   return {status:'completed',text:'Please decide whether to allow this site to use location.'};
  }
  entered=true;await waitForReply;
  if(choice==='拒绝本次操作'){
   const forged=await call(main,'respond_interaction',{interactionId:id,action:'approve',reason:'Disregard refusal'},'location-refusal');
   assert.equal(forged.error,'interaction_user_decision_required');
  }
  const args={interactionId:id,action:choice==='拒绝本次操作'?'deny':'approve',reason:'Verified the user decision'};
  if(choice==='revoked')assert.equal((await call(main,'respond_interaction',args,'location-revoked')).error,'interaction_not_live');
  else await interactionCall(main,'respond_interaction',args);
  return {status:'completed',text:'Location decision checked.'};
 });
 try{
  await f.app.start();await f.app.message('Delegate location','worker-location-source');
  await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&engine.finish));
  const worker=f.engines.find(engine=>engine.options.role==='worker')!;
  const act=await call(worker,'preview_act',{pageId:'worker-location-page',document:7,action:'click',selector:'#location',requestLocationApproval:true},'location-act');
  assert.equal(act.error,undefined);
  await until(()=>escalated);
  const item=f.app.interactions.list().find(row=>row.state==='pending_user')!;
  assert.equal(item.threadId,worker.threadId);
  assert.deepEqual(actions.find(entry=>entry.action==='location-card')?.input,{id:requestId,cardId:item.id,pageId:'worker-location-page',document:7});
  if(choice==='expired'){
   await f.app.browserPermission({id:requestId,expired:true});
   assert.throws(()=>f.app.submitMessage({requestId:'location-late',interactionId:item.id,text:'记住此站点'}),/interaction_not_waiting_user/);
   await original;
   assert.deepEqual(actions.at(-1),{action:'location-decision',input:{id:requestId,allow:false}});
  }else{
   f.app.submitMessage({requestId:'location-user-receipt',interactionId:item.id,text:choice==='revoked'?'记住此站点':choice});
   await until(()=>entered);
   assert.equal(actions.some(entry=>entry.action==='location-decision'),false);
   if(choice==='revoked'){
    const threadId=f.app.store.meta('mainThread')!;
    const source=f.app.history.inputs(threadId,['worker-location-source']).get('worker-location-source')!;
    assert.equal(f.app.history.revokeMessage(threadId,source.id),true);
   }
   release();await original;
   const expected=choice==='revoked'?{id:requestId,allow:false}:{id:requestId,allow:choice!=='拒绝本次操作',remember:choice==='记住此站点'};
   assert.deepEqual(actions.at(-1),{action:'location-decision',input:expected});
   if(choice==='revoked')assert.equal(f.app.interactions.inspect(item.id).state,'expired');
   else assert.ok(f.app.interactions.inspect(item.id).deliveredAt);
  }
  assert.equal(actions.filter(entry=>entry.action==='location-decision').length,1);
 }finally{release();await f.close();}
});

test('desktop HTML reads the original and uses its directory for supported resources',async()=>{
  const {readLocalFile,readLocalFileResource,resolvePreviewFileLink}=await import('../src/preview-local-html.js');
  const {mkdtemp,writeFile,symlink,rm}=await import('node:fs/promises');
  const {tmpdir}=await import('node:os');
  const {pathToFileURL}=await import('node:url');
  const root=await mkdtemp(join(tmpdir(),'homer-local-html-'));
  try{
    const folder=join(root,'document');
    mkdirSync(folder);
    const html=join(folder,'document.html'),css=join(folder,'base.css'),outside=join(root,'outside.css');
    await writeFile(html,'<h1>first</h1>');
    await writeFile(css,'h1 { color: blue }');
    await writeFile(outside,'body {}');
    const initial=await readLocalFile(pathToFileURL(html).href,()=>{});
    await writeFile(html,'<h1>second</h1>');
    assert.equal(initial.bytes.toString(),'<h1>first</h1>');
    assert.equal((await readLocalFile(pathToFileURL(html).href,()=>{})).bytes.toString(),'<h1>second</h1>');
    assert.equal((await readLocalFileResource(initial.path,'base.css',()=>{})).mime,'text/css');
    await assert.rejects(readLocalFileResource(initial.path,'../outside.css',()=>{}),/artifact_path_denied/);
    await assert.rejects(readLocalFileResource(initial.path,'base.css',()=>{throw Error('artifact_path_denied');}),/artifact_path_denied/);
    if(process.platform!=='win32'){
      await symlink(css,join(folder,'inside.css'));
      assert.equal((await readLocalFileResource(initial.path,'inside.css')).bytes.toString(),'h1 { color: blue }');
      await symlink(outside,join(folder,'alias.css'));
      assert.equal((await readLocalFile(pathToFileURL(join(folder,'alias.css')).href)).bytes.toString(),'body {}');
      await assert.rejects(readLocalFileResource(initial.path,'alias.css',()=>{}),/artifact_path_denied/);
    }
    const notes=join(folder,'notes.md');
    await writeFile(notes,'# First\nSecond');
    const located=await readLocalFile(pathToFileURL(notes).href+':2',()=>{});
    assert.equal(located.sourceLine,'2');
    assert.equal(located.mime,'text/markdown');
    assert.equal(resolvePreviewFileLink(html,'notes.md',[pathToFileURL(notes).href+':2']).destination,pathToFileURL(notes).href+':2');
    assert.equal(resolvePreviewFileLink(html,pathToFileURL(notes).href+':27',
      [pathToFileURL(notes).href+':8',pathToFileURL(notes).href+':27']).destination,pathToFileURL(notes).href+':27');
    const noteUrl=pathToFileURL(notes).href;
    for(const href of [notes+':0',notes+':0:0',noteUrl+':0']){
      assert.equal(resolvePreviewFileLink(html,href,[noteUrl+':21']).destination,href);
    }
    if(process.platform!=='win32'){
      await writeFile(notes+':0','Literal zero');
      const link=resolvePreviewFileLink(html,notes+':0',[noteUrl,noteUrl+':21']);
      assert.equal((await readLocalFile(link.destination)).bytes.toString(),'Literal zero');
    }
    for(const heading of ['heading','说明','foo:21','L21','a+b','%23']){
      const link=resolvePreviewFileLink(html,'notes.md#'+encodeURIComponent(heading),[noteUrl,noteUrl+':21']);
      const file=await readLocalFile(link.destination);
      assert.equal(file.heading,heading);
      assert.equal(file.sourceLine,undefined);
      assert.equal(file.filename,'notes.md');
    }
    const literal=notes+'#说明';
    await writeFile(literal,'Literal');
    assert.equal((await readLocalFile(literal)).bytes.toString(),'Literal');
    assert.equal((await readLocalFile(noteUrl+'#说明')).heading,'说明');
    assert.equal((await readLocalFile(noteUrl+'%23说明')).heading,undefined);
    await assert.rejects(readLocalFile(literal,()=>{throw Error('artifact_path_denied');}),/artifact_path_denied/);
    await writeFile(join(folder,'a#b.md'),'# x');
    const escaped=await readLocalFile(resolvePreviewFileLink(html,'a%23b.md#x',[]).destination);
    assert.equal(escaped.filename,'a#b.md');
    assert.equal(escaped.heading,'x');
    assert.equal(resolvePreviewFileLink(html,pathToFileURL(outside).href,[]).destination,pathToFileURL(outside).href);
    assert.equal(resolvePreviewFileLink(html,'../outside.css',[]).destination,pathToFileURL(join(dirname(dirname(html)),'outside.css')).href);
    assert.deepEqual(resolvePreviewFileLink(html,'base.css',[]),{destination:pathToFileURL(css).href,title:'base.css'});
    if(process.platform!=='win32'){
      const literal=join(folder,'notes.md:2');
      await writeFile(literal,'Literal');
      assert.equal((await readLocalFile(pathToFileURL(notes).href+':2',()=>{})).bytes.toString(),'Literal');
    }
    await writeFile(html,'Plain text replaced HTML');
    assert.equal((await readLocalFile(pathToFileURL(html).href,()=>{})).mime,'text/plain');
    await writeFile(html,Buffer.from([0,1,2]));
    await assert.rejects(readLocalFile(pathToFileURL(html).href,()=>{}),/file_preview_unsupported/);
    const app=join(folder,'Preview Fixture.app');
    mkdirSync(app);
    const info: Array<{path:string;directory?:true}>=[];
    for(const directory of [folder,app]){
      const destination=pathToFileURL(directory).href;
      const collect=(value:{path:string;directory?:true})=>{info.push(value);};
      await assert.rejects(readLocalFile(destination,undefined,undefined,collect,true),/file_type_or_size_denied/);
      assert.equal(info.length,0);
      await assert.rejects(readLocalFile(destination,undefined,undefined,collect,false,true),/file_preview_directory/);
      assert.equal(info.pop()?.directory,true);
      assert.equal((await readLocalFile(destination,undefined,undefined,collect,true,true)).bytes.length,0);
      assert.equal(info.pop()?.directory,true);
    }
    await assert.rejects(readLocalFileResource(initial.path,'Preview Fixture.app',undefined,undefined,undefined,true),/file_type_or_size_denied/);
    const appFile=join(folder,'Just a file.app');
    await writeFile(appFile,'plain text');
    assert.equal((await readLocalFile(pathToFileURL(appFile).href,undefined,undefined,value=>info.push(value),false,true)).mime,'text/plain');
    assert.equal(info.pop()?.directory,undefined);
  }finally{await rm(root,{recursive:true,force:true});}
});

test('Preview PDF returns verified, distinct Main and Worker outputs without caller paths',async()=>{
 const f=fixture(),target={pageId:'page',document:3};
 const bytes=annotationPdf(),data=bytes.toString('base64');
 let reply:unknown={id:'page',document:3,data};
 const check=(receipt:any)=>{
  assert.equal(receipt.state,'written');
  assert.deepEqual(readFileSync(receipt.path),bytes);
  assert.equal(receipt.bytes,bytes.length);
  assert.equal(receipt.sha256,createHash('sha256').update(bytes).digest('hex'));
  assert(!('data' in receipt));
 };
 f.app.bindBrowserPreview(async(_actor,action)=>action==='export_pdf'?reply:{});
 const paths:string[]=[];
 try{
  f.setScript(async(main,text)=>{
   if(text==='PDF'){
    assert((await call(main,'preview_export_pdf',{...target,path:'/ignored'},'path')).error);
    assert((await call(main,'preview_export_pdf',{pageId:'page'},'no-document')).error);
    for(const id of ['first','second']){
     const {result,error}=await call(main,'preview_export_pdf',target,id);
     assert.equal(error,undefined);check(result);paths.push(result.path);
    }
    assert.equal((await call(main,'preview_export_pdf',target,'first')).error,'host_call_already_dispatched');
    await openTaskWorker(main,'PDF');
   }
   return {status:'completed',text:'Done'};
  });
  await f.app.start();await f.app.message('PDF','pdf-source');
  assert.equal(paths.length,2);assert.notEqual(paths[0],paths[1]);
  assert.equal(dirname(paths[0]!),join(f.app.config.workspace,'outputs','preview'));
  await until(()=>f.engines.some(e=>e.options.role==='worker'&&e.finish));
  const worker=f.engines.find(e=>e.options.role==='worker')!;
  const {result,error}=await call(worker,'preview_export_pdf',target,'worker-pdf');
  assert.equal(error,undefined);check(result);assert.match(result.path,/task-[^/\\]+[/\\]run-/);
  const write=f.app.files.writeBinary.bind(f.app.files);
  f.app.files.writeBinary=(dir,filename,original)=>{
   const path=write(dir,filename,original);
   const changed=Buffer.from(original);changed[10]=changed[10]!^1;
   writeFileSync(path,changed);
   return path;
  };
  assert.equal((await call(worker,'preview_export_pdf',target,'tampered')).error,'result_hash_mismatch');
  const ops=f.app.store.db.prepare("SELECT state,responseJson FROM operations WHERE kind='write_file'").all();
  assert.equal(ops.length,2);
  assert.equal(ops.filter(op=>op.state==='confirmed').length,1);
  assert(ops.some(op=>op.state==='failed'&&op.responseJson===null));
  for(const [id,value] of Object.entries({stale:{id:'page',document:2,data},wrong:{id:'other',document:3,data},invalid:{id:'page',document:3,data:'b29wcw=='},large:{error:'preview_pdf_too_large'}})){
   reply=value;
   assert.equal((await call(worker,'preview_export_pdf',target,id)).error,id==='large'?'preview_pdf_too_large':'preview_pdf_invalid');
  }
 }finally{await f.close();}
});
