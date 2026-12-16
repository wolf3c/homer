import test from'node:test';
import assert from'node:assert/strict';
import{mkdtemp,mkdir,writeFile,readFile,readdir,rm,stat,truncate,realpath,utimes,chmod,rename,symlink,link as linkFile}from'node:fs/promises';
import{resolve,join,dirname,basename}from'node:path';
import{tmpdir}from'node:os';
import{pathToFileURL}from'node:url';
import{createRequire}from'node:module';
import{createServer}from'node:http';
import{execFileSync}from'node:child_process';
import{_electron}from'playwright-core';
import{fixture}from'./fixtures/worker-chat-host.ts';
import{commitSyntheticMessage}from'./fixtures/synthetic-message.ts';
const until=async(check)=>{const end=performance.now()+4000;while(!await check()){if(performance.now()>end)throw Error('preview_test_wait_timeout');await new Promise(resolve=>setTimeout(resolve,5));}};
import{mcpCall}from'./fixtures/host-mcp-call.ts';
import{homerWebBridge}from'../src/web-homer.ts';
import{createWebServer}from'../src/web-server.ts';
import{previewFileCanOpen}from'../src/browser-preview.ts';
const require=createRequire(import.meta.url);
const ui=process.env.HOMER_PREVIEW_UI,runtime=process.env.HOMER_PREVIEW_RUNTIME,evidence=process.env.HOMER_PREVIEW_EVIDENCE;
const revealLabel=/^在(?: Finder |文件资源管理器|文件夹)中显示$/;
if(!ui||!runtime||!evidence)throw Error('preview_electron_requires_explicit_ui_runtime_evidence');
test('Preview local picker protection and PDF export',{timeout:60000},()=>runPreview('pdf'));
test('desktop files and web open and refresh without their gateway',{timeout:60000},()=>runLocalOfflinePreview());
if(process.platform==='darwin')test('macOS Preview close command returns to a local file and respects modals',{timeout:60000},()=>runLocalOfflinePreview(false,true));
test('desktop history renders selectable Skill cards and opens their saved original',{timeout:60000},()=>runLocalOfflinePreview(true));
test('desktop Preview opens explicit document links and preserves foreground ownership', {timeout:60000},()=>runPreview('links'));
test('native HTML modal annotation preserves its draft and uses the real Composer', {timeout:60000},()=>runPreview('modal'));
test('native webpage history displays a read-only annotation with the page still visible',{timeout:60000},()=>runPreview('history-view'));
test('real Preview UI, service provenance, Worker MCP and native page content close the synthetic loop', {timeout:120000},()=>runPreview());
test('desktop Preview navigates Markdown headings in originals and snapshots',{timeout:60000},()=>runPreview('headings'));
test('desktop Preview locates linked source lines in Markdown and plain text', {timeout:60000},()=>runPreview('lines'));
test('desktop Preview more actions follow the current document and real native viewport', {timeout:120000},()=>runPreview('more'));
test('native Preview AI lock preserves page input and ordinary continuation', {timeout:60000},()=>runPreview('lock'));
test('native Preview yields to overlapping popups and full-window modals',{timeout:60000},()=>runPreview('overlays'));
async function choosePreviewAction(host,name){
 const more=host.locator('#canvas-panel').getByRole('button',{name:'更多',exact:true});
 await more.click();
 await host.getByRole('menuitem',{name,exact:true}).click();
}
async function runPreview(mode='.'){
 const linksOnly=mode==='links',modalOnly=mode==='modal',linesOnly=mode==='lines',moreOnly=mode==='more',lockOnly=mode==='lock';
 const historyOnly=mode==='history-view',headingsOnly=mode==='headings';
 const scratch=await mkdtemp('/private/tmp/homer-preview-product-'),out=resolve(evidence,mode);await mkdir(out,{recursive:true});
 const openFilesDirectory=join(scratch,'exports'),oldExport=join(openFilesDirectory,'snapshot-staled');
 if(moreOnly){await mkdir(oldExport,{recursive:true});await writeFile(join(oldExport,'Preview.md'),'external edits');await utimes(oldExport,1,1);}
 const f=fixture();let electron,web,site,electronClosed=false;const checks=[],errors=[];let claimed,claimRelease,watchdog,releaseSlowPage,captureError,webScreenshotRef;
 const slowPage=new Promise(resolve=>{releaseSlowPage=resolve;});
 const record=(name,detail)=>{checks.push({name,detail});console.log('PASS',name);};
 async function call(peer,name,args,id){const role=peer.options.role==='worker'?'worker':'main',argv=peer.options.interactionMcp.args;peer.emit('hostMcpToolStarted',{threadId:peer.threadId,turnId:peer.turnId,itemId:id,tool:name,arguments:args});const response=await mcpCall(argv[argv.indexOf(role)-1],name,args,{callId:id,'x-codex-turn-metadata':{turn_id:peer.turnId}});if(response.error)throw Error(response.error);return response.result;}
 try{
  const printHtml=`<!doctype html><style>.paper{display:none}@media print{main{display:none}.paper{display:block}.next{break-before:page}}</style>
   <script>window.pickers=[typeof showSaveFilePicker,typeof showOpenFilePicker,typeof showDirectoryPicker];onbeforeprint=()=>document.querySelector('span').textContent='LIVE_STATE'</script>
   <main>SCREEN_ONLY</main><div class="paper">PRINT_ONLY <span></span></div><div class="paper next">PAGE_TWO</div>`;
  site=createServer(async(req,res)=>{
   if(req.url==='/start'||req.url==='/explicit-start')await slowPage;
   if(req.url==='/lock-stall'){await slowPage;res.destroy();return;}
   res.setHeader('Content-Type','text/html; charset=utf-8');res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'");
   if(req.url==='/plain'){res.setHeader('Content-Type','text/plain');res.end('HTTP_PLAIN_TEXT');return;}
   if(req.url==='/print'||req.url==='/frame'){
    res.setHeader('Content-Security-Policy',"default-src 'self'; style-src 'unsafe-inline'; script-src 'unsafe-inline'");
    res.end(printHtml+(req.url==='/print'?'<iframe hidden src="/frame"></iframe>':''));return;
   }
   if(req.url==='/link-source'){
    res.end('<!doctype html><meta charset="utf-8"><title>链接来源页</title><a href="/link-target" target="_blank">打开新页</a> <a href="/link-target">当前页跳转</a>');
    return;
   }
   if(req.url==='/link-target'||req.url==='/script-popup'){
    res.end('<!doctype html><meta charset="utf-8"><title>'+(req.url==='/link-target'?'新页目标':'脚本新页')+'</title>');
    return;
   }
   res.end('<!doctype html><meta charset="utf-8"><title>合成业务页面</title><style>body{font:18px/1.7 system-ui;padding:40px;background:#faf9f6;color:#233044}article{margin:24px 0;padding:24px;border:1px solid #ddd;background:white}input,button{font:inherit}h1{font-size:32px}</style><h1 id="heading">网页内容操作</h1><p>隔离产品源码验收 · 无真实账号</p><label>任务输入 <input aria-label="任务输入"></label><article><h2 id="target">需要完善的结论</h2><p>请在这里标记、备注并回到原对话草稿。</p></article><select aria-label="任务选项"><option value="a">甲</option><option value="b">乙</option></select><button id="business" onclick="this.textContent=\'已完成点击\'">业务操作</button><p><a href="/next">下一页</a></p><div style="height:500px"></div><h2 id="lower">页面下方的建议</h2>');
  });await new Promise(r=>site.listen(0,'127.0.0.1',r));const url='http://127.0.0.1:'+site.address().port;
  const preload=await readFile('packaging/electron/preload.cjs','utf8');
  const bridge=name=>preload.match(new RegExp(" contextBridge\\.exposeInMainWorld\\('"+name+"',\\{[\\s\\S]*?\\n \\}\\);"))[0];
  const legacyBridge="const{contextBridge:nativeBridge,ipcRenderer,webUtils}=require('electron');\n"
   +"const contextBridge={exposeInMainWorld(name,api){delete api.file;delete api.fileLink;delete api.openWeb;nativeBridge.exposeInMainWorld(name,api);}};\n";
  await writeFile(join(scratch,'preload.cjs'),headingsOnly?preload:legacyBridge+bridge('homerBrowserPreview')+(linksOnly?'\n'+bridge('homerDesktopFiles'):''));
  await writeFile(join(scratch,'main.cjs'),`const{app,BrowserWindow,ipcMain,session,shell}=require('electron');app.setPath('userData',${JSON.stringify(join(scratch,'profile'))});
  globalThis.revealRequests=[];shell.showItemInFolder=path=>globalThis.revealRequests.push(path);
  globalThis.openRequests=[];globalThis.browserRequests=[];globalThis.failOpen=false;
  shell.openPath=async path=>{globalThis.openRequests.push(path);return globalThis.failOpen?'simulated system failure':'';};
  shell.openExternal=async url=>{globalThis.browserRequests.push(url);if(globalThis.failOpen)throw Error('simulated system failure');};
  (async()=>{const{registerPreviewScheme,createBrowserPreview}=await import(${JSON.stringify(pathToFileURL(resolve('packaging/electron/preview-pages.mjs')).href)});registerPreviewScheme();await app.whenReady();
  const localReaders=${linksOnly||moreOnly||headingsOnly}?await import(${JSON.stringify(pathToFileURL(resolve('dist/preview-local-html.js')).href)}):{};
  const window=new BrowserWindow({width:1280,height:900,show:${!historyOnly},useContentSize:true,webPreferences:{preload:${JSON.stringify(join(scratch,'preload.cjs'))},contextIsolation:true,nodeIntegration:false,sandbox:true}});
  globalThis.previewPresentRevision=0;
  const register=ipcMain.handle.bind(ipcMain);
  ipcMain.handle=(channel,listener)=>register(channel,channel==='homer:preview:present'?async (...args)=>{
   const applied=await listener(...args);
   if(applied)globalThis.previewPresentRevision++;
   return applied;
  }:listener);
  const access={'X-Homer-Desktop-Access':process.env.TEST_ACCESS};
  ipcMain.handle('homer:files:select',async(event,scope,paths)=>{
    if(event.sender!==window.webContents||event.senderFrame!==window.webContents.mainFrame)throw Error('media_scope_denied');
    const response=await fetch(process.env.TEST_ORIGIN+'/api/uploads/local',{method:'POST',headers:{...access,Origin:process.env.TEST_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({...scope,paths})});
    if(!response.ok)throw Error('file_selection_failed');
    return response.json();
  });
  window.webContents.session.webRequest.onBeforeSendHeaders({urls:[process.env.TEST_ORIGIN+'/api/*']},(details,callback)=>callback({requestHeaders:{...details.requestHeaders,...access}}));
  const messageFile=(suffix,input)=>fetch(process.env.TEST_ORIGIN+'/api/preview/message-file'+suffix,{method:'POST',headers:{...access,Origin:process.env.TEST_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify(input)});
  if(${lockOnly}){
   const browserSession=session.fromPartition('persist:homer-preview');
   browserSession.protocol.handle('https',()=>new Response('<button id="location">位置</button>',{headers:{'Content-Type':'text/html'}}));
   const registerPermission=browserSession.setPermissionRequestHandler.bind(browserSession);
   browserSession.setPermissionRequestHandler=handler=>{
    globalThis.requestLocation=contents=>handler(contents,'geolocation',allow=>{globalThis.locationAllowed=allow;},
      {isMainFrame:true,requestingUrl:contents.getURL()});
    registerPermission(handler);
   };
  }
  globalThis.testWindow=window;globalThis.preview=createBrowserPreview({window:()=>window,runtimeDirectory:${JSON.stringify(resolve(runtime))},preload:${JSON.stringify(resolve('packaging/electron/preview-content-preload.cjs'))},ipcMain,uiCaller:event=>event.sender===window.webContents&&event.senderFrame===window.webContents.mainFrame,
    openFilesDirectory:${JSON.stringify(openFilesDirectory)},fileCanOpen:${previewFileCanOpen.toString()},
    ...localReaders,permissionEvent:${lockOnly}?request=>{globalThis.locationRequest=request;return true;}:undefined,
    actOnMessageFile:async(action,input)=>{const res=await messageFile('/'+action,input),result=await res.json();if(!res.ok)throw Error(result.error);return result;},
    fetchMessageFile:(threadId,{messageId,destination},resource,path)=>path?fetch(process.env.TEST_ORIGIN+'/api/preview/agent-file',{method:'POST',headers:{...access,Origin:process.env.TEST_ORIGIN,'Content-Type':'application/json'},body:JSON.stringify({path,resource})}):messageFile('',{threadId,messageId,destination,resource}),
    fetchAttachment:(s,resource)=>fetch(process.env.TEST_ORIGIN+'/api/media/'+[s.messageId,s.assetId,s.revision].map(encodeURIComponent).join('/')+(resource?'/resource/'+encodeURIComponent(resource):''),{headers:access})});
  await window.loadURL(process.env.TEST_ORIGIN);window.on('closed',()=>{globalThis.preview.close();app.quit();});})().catch(e=>{console.error(e.stack);app.exit(1)});`);
  let beforeReveal;
  f.app.bindBrowserPreview(async(actor,action,input)=>{
   if(action==='reveal-file')await beforeReveal?.(input);
   try{return await electron.evaluate((_,a)=>globalThis.preview.execute(a.actor,a.action,a.input),{actor,action,input});}
   catch(error){throw Error(error.message.match(/(?:preview|artifact|media|message_file)_[a-z_]+/)?.[0]??'preview_result_unconfirmed');}
  });
  const quoteText='合成原文用于核对跨栏批注。'.repeat(10);
  f.setScript(async(main,text)=>{
   if(text.includes('接续任务页')){const pageId=text.match(/page-[a-f0-9-]{36}/)?.[0];assert.ok(pageId);const locator=await call(main,'preview_open',{pageId},'locate-user-reference');
    assert.equal(locator.pageId,pageId);
    await assert.rejects(call(main,'preview_act',{pageId,document:locator.document,selector:'#business',action:'click'},'needs-fresh-read'),/preview_read_required/);
    claimed=await call(main,'preview_read',{pageId},'read-user-reference');await new Promise(resolve=>{claimRelease=resolve;});return{status:'completed',text:'已接续同一页面'};}
   if(text==='Delegate both pages'){for(const [index,goal] of ['Operate page A','Operate page B'].entries()){const {taskId}=await main.call('task_create',{title:goal,goal});await main.call('worker_open',{taskId,...(index===0&&webScreenshotRef?{message:'Read '+f.app.media.originalPath(webScreenshotRef)}:{})});}return{status:'completed',text:'两个合成任务已创建'};}
   if(text.includes('用户批注：补充可核对的数据和下一步行动。')){assert.equal((await f.app.capabilities()).currentInput.nativeImagesSubmitted,0);}
   const final={itemId:'preview-final',phase:'final_answer',text:text.includes('核对本地 HTML 的标题')||text.includes('核对第二处本地文本')||text.includes('测试本地图片批注')?'收到本地批注':text==='Emit Quote'?`${quoteText}\n\n[打开引用验收网页](${url}/quote)`:text==='Emit ZIP'?`[打开交付压缩包](${pathToFileURL(join(f.app.config.workspace,'delivered.zip')).href})`:text==='Emit Linked HTML'?`[打开附件方案](${pathToFileURL(join(f.app.config.workspace,'preview-linked.html')).href})`:text==='Emit HTML'?`HTML 已交付 [preview.html](${pathToFileURL(join(f.app.config.workspace,'preview.html')).href})`:`[打开业务网页](${url}/start)`};
   main.emit('agentMessage',{threadId:main.threadId,turnId:main.turnId,...final,completed:true});
   return{status:'completed',text:final.text,messages:[final]};
  });await f.app.start();await f.app.message('打开合成网页并批注','preview-fixture-source');
  const localPath=join(scratch,'current.md');
  const demoPath=join(scratch,'demo.html');
  await writeFile(localPath,'# 合成本地原文');
  f.app.history.record('desktop-local-fixture',f.app.store.meta('mainThread'),`[打开本地文档](${pathToFileURL(localPath).href})`);
  if(linksOnly){
   await writeFile(demoPath,`<!doctype html><title>本地 Demo</title><h1>交互页面</h1><a href="${url}/link-source">打开外部网页</a>`);
   await writeFile(localPath,'# 合成本地原文\n\n[交互 Demo](demo.html)');
   f.app.history.record('desktop-local-linked',f.app.store.meta('mainThread'),`[打开附有 Demo 的方案](${pathToFileURL(localPath).href}) · [已交付 Demo](${pathToFileURL(demoPath).href})`);
   f.app.history.record('desktop-link-source',f.app.store.meta('mainThread'),`[打开链接来源页](${url}/link-source)`);
  }
  const localHtml=join(scratch,'local.html');
  await writeFile(localHtml,'<!doctype html><meta charset="utf-8"><title>本地批注</title><h1 id="local-heading">合成本地 HTML</h1>');
  f.app.history.record('desktop-html-fixture',f.app.store.meta('mainThread'),`[打开本地 HTML](${pathToFileURL(localHtml).href})`);
  const archivePath=join(await realpath(scratch),'test-build.zip');
  await writeFile(archivePath,Buffer.from([80,75,3,4]));await truncate(archivePath,412*1024*1024);
  f.app.history.record('desktop-archive-fixture',f.app.store.meta('mainThread'),`[打开测试安装包](${pathToFileURL(archivePath).href})`);
  const codeString='`first\nsecond ${1}`';
  const codeTarget='\t跨行 <>& 检查\r\n*/ const value = '+codeString+';';
  const wrappedLine='// '+'wrap '.repeat(60);
  const codeSource='// context\r\n'.repeat(136)+wrappedLine+'\r\n/* before\r'+codeTarget+'\r\n';
  const codeBytes=Buffer.from('\uFEFF'+codeSource);
  const denseSource=('1;'.repeat(50)+'\n').repeat(320)+'const dense = 1;';
  const largeSource='// '+'x'.repeat(300)+'\r\n';
  if(headingsOnly){
   const thread=f.app.store.meta('mainThread'),gap='段落。\n\n'.repeat(40);
   const text='# 目录\n\n'+gap+'## 自定义**推理**模型\n\n[下一节](#重复-2)\n\n'+gap+
    '## 重复-1\n\n## 重复\n\n'+gap+'## 重复\n\n[相对链接](other%23file.md#english-heading)\n\n'+gap;
   await writeFile(localPath,text);
   await writeFile(join(scratch,'other#file.md'),gap+'## English Heading\n\n[无此标题](#unknown)\n\n'+gap);
   f.app.history.record('desktop-heading',thread,'[中文标题](<'+localPath+'#自定义推理模型>)');
   const sent=commitSyntheticMessage(f.app,thread,'固定版本',[
    {filename:'index.md',mime:'text/markdown',content:'[快照标题](report.md#自定义推理模型)'},
    {filename:'report.md',mime:'text/markdown',content:text},
   ]);
   const key=f.app.media.asset(sent.attachments[0]).originOperationKey;
   const inputs=['index.md','report.md'].map(name=>({path:join(scratch,name)}));
   f.app.store.db.prepare('UPDATE operations SET detailsJson=? WHERE id=?').run(JSON.stringify({inputs,sources:[null,null]}),key);
  }
  if(linesOnly){
   const documentPath=join(scratch,'source.md'),plainPath=join(scratch,'source.txt');
   const paragraphs=Array.from({length:16},(_,index)=>`第 ${index+1} 段上下文。\n\n`).join('');
   await writeFile(documentPath,'# 合成产品定义\n\n'+paragraphs+'7. 前一项\n\n'+
    '8. **工具能力、权限与协作机制对 LLM 透明。** 优先删除不必要的隐性业务限制。\n\n'+paragraphs);
   await writeFile(plainPath,'A\r\n'.repeat(2000)+'目标文本');
   const shapes=join(scratch,'shapes.md'),shapeLink=pathToFileURL(shapes).href;
   await writeFile(shapes,['- 父项','  - 子项甲','  - 子项乙','','| 题 |','| --- |','| 数据 |','','```js','const value = 1;','```','','折行 $x','+y$ 公式正文','','$$','x^2','$$','','- 父项正文','  ## 项内标题','  项内尾段','  - 子项'].join('\n'));
   const md=pathToFileURL(documentPath).href,html=pathToFileURL(localHtml).href;
   const codePath=join(scratch,'source.ts'),densePath=join(scratch,'dense.ts'),largePath=join(scratch,'large.js');
   await writeFile(codePath,codeBytes);await writeFile(densePath,denseSource);
   await writeFile(largePath,largeSource.repeat(120)+'const large = 1;');
   f.app.history.record('desktop-syntax-fixture',f.app.store.meta('mainThread'),
    `[打开源码行](${pathToFileURL(codePath).href}:139) · [打开源码范围](${pathToFileURL(codePath).href}:139-141) · [打开高密度源码](${pathToFileURL(densePath).href}:321) · [打开长源码](${pathToFileURL(largePath).href}:121)`);
   await writeFile(localHtml,'<!doctype html>\n<meta charset="utf-8">\n<title>源码定位测试</title>\n<h1>页面原样</h1>');
   f.app.history.record('desktop-line-fixture',f.app.store.meta('mainThread'),
    `[打开第 37 行](${md}:37:3) · [打开跨段范围](${md}:35-37) · [打开空行](${md}:36) · [打开文本末行](${pathToFileURL(plainPath).href}:2001) · [打开 HTML 源码](${html}:4) · [打开列表范围](${shapeLink}:1-2) · [打开表格与代码范围](${shapeLink}:7-10) · [打开公式段落](${shapeLink}:13-14) · [打开显示公式](${shapeLink}:17) · [打开项内范围](${shapeLink}:21-22) · [打开越界范围](${shapeLink}:9-30)`);
  }
  if(historyOnly){
   const threadId=f.app.store.meta('mainThread'),messageId='native-history-source';
   f.app.history.record(messageId,threadId,`[合成历史网页](${url}/start)`);
   f.app.history.accept(threadId,{requestId:'native-history-annotation',text:'打开已保存的网页批注',resourceReferences:[{
    kind:'web',source:{kind:'browser',messageId,url:url+'/start',title:'合成历史网页'},annotations:[
     {id:'target-history',element:'需要完善的结论',elementPath:'#target',comment:'只读网页历史备注',x:0,y:0},
     {id:'lower-history',element:'页面下方的建议',elementPath:'#lower',comment:'第二条只读网页备注',x:0,y:0},
    ],
   }]});
  }
  const desktopAccessToken='a'.repeat(64);
  web=await createWebServer({bridge:homerWebBridge(f.app),port:0,uiDirectory:resolve(ui),desktopAccessToken});
  const env={...process.env,TEST_ORIGIN:web.url,TEST_ACCESS:desktopAccessToken};delete env.ELECTRON_RUN_AS_NODE;
  electron=await _electron.launch({executablePath:require('electron'),args:[join(scratch,'main.cjs')],env,timeout:30000});
  watchdog=setTimeout(()=>electron.process()?.kill('SIGKILL'),110000);
  const host=await electron.firstWindow();host.on('pageerror',e=>errors.push(e.message));
  const electronExit=new Promise(resolve=>electron.process().once('exit',(code,signal)=>resolve({code,signal})));
  const nativePage=pageId=>host.evaluate(async({threadId,pageId})=>(await window.homerBrowserPreview.list(threadId)).find(p=>p.id===pageId),{threadId:f.app.store.meta('mainThread'),pageId});
  const waitPage=async target=>{let p;await until(()=>!!(p=electron.context().pages().find(p=>p.url()===target)));return p;};
  async function annotationMode(active){const button=host.getByRole('button',{name:'批注',exact:true});await button.click();await host.waitForFunction(active=>document.querySelector('.preview-annotation-button')?.getAttribute('aria-pressed')===String(active),active);await host.waitForFunction(()=>document.querySelector('.preview-annotation-button')?.getAttribute('aria-busy')==='false');}
  async function hoverMatch(target,selector){await target.locator(selector).hover();await target.waitForFunction(selector=>{const h=document.querySelector('[data-homer-annotation]')?.shadowRoot?.querySelector('.annotation-hover-outline'),e=document.querySelector(selector);if(!h||!e)return false;const a=h.getBoundingClientRect(),b=e.getBoundingClientRect();return Math.abs(a.x-b.x)<1&&Math.abs(a.y-b.y)<1&&Math.abs(a.width-b.width)<1&&Math.abs(a.height-b.height)<1;},selector);}
  if(mode==='pdf'){
   await f.app.message('Delegate both pages','preview-pdf-source');
   await until(()=>f.engines.filter(e=>e.options.role==='worker'&&e.finish).length===2);
   const [worker,other]=f.engines.filter(e=>e.options.role==='worker');
   const {getDocument}=await import('pdfjs-dist/legacy/build/pdf.mjs');
   await writeFile(localHtml,printHtml);
   for(const [name,source] of [['web',{url:url+'/print'}],['local',{path:localHtml}]]){
    const {pageId,document}=await call(worker,'preview_open',source,name+'-open'),target={pageId,document};
    const read=await call(worker,'preview_read',target,name+'-read');
    assert.match(read.content,/SCREEN_ONLY/);
    if(name==='web'){
     const page=await waitPage(source.url);
     assert.equal(page.frames().length,2);
     for(const frame of page.frames())assert.deepEqual(await frame.evaluate(()=>window.pickers),['undefined','undefined','undefined']);
     assert.equal(await page.evaluate(async()=>(await navigator.storage.getDirectory()).kind),'directory');
    }
    await assert.rejects(call(other,'preview_export_pdf',target,name+'-other'),/preview_read_required/);
    await assert.rejects(call(worker,'preview_export_pdf',{...target,document:document+1},name+'-stale'),/preview_document_changed/);
    const receipt=await call(worker,'preview_export_pdf',target,name+'-export');
    const data=await readFile(receipt.path);
    assert.equal(receipt.bytes,data.length);
    const pdf=await getDocument({data:new Uint8Array(data),useSystemFonts:true}).promise;
    try{
     assert.equal(pdf.numPages,2);
     const text=async n=>(await (await pdf.getPage(n)).getTextContent()).items.map(i=>i.str).join(' ');
     assert.match(await text(1),/PRINT_ONLY\s+LIVE_STATE/);
     assert.doesNotMatch(await text(1),/SCREEN_ONLY/);
     assert.match(await text(2),/PAGE_TWO/);
    }finally{await pdf.destroy();}
    await assert.rejects(call(worker,'preview_export_pdf',target,name+'-again'),/preview_read_required/);
    if(name==='web'){
     await electron.evaluate((_,href)=>{
      const contents=testWindow.contentView.children.find(v=>v.webContents.getURL()===href).webContents;
      const print=contents.printToPDF.bind(contents);
      contents.printToPDF=async()=>{contents.printToPDF=print;return Buffer.alloc(12*1024*1024);};
     },source.url);
     await call(worker,'preview_read',target,'read-large');
     await assert.rejects(call(worker,'preview_export_pdf',target,'large'),/preview_pdf_too_large/);
     await electron.evaluate((_,href)=>{
      const contents=testWindow.contentView.children.find(v=>v.webContents.getURL()===href).webContents;
      const print=contents.printToPDF.bind(contents);
      contents.printToPDF=async options=>{
       contents.printToPDF=print;
       const data=await print(options);
       await contents.loadURL(href+'#changed');
       return data;
      };
     },source.url);
     await call(worker,'preview_read',target,'read-race');
     await assert.rejects(call(worker,'preview_export_pdf',target,'race'),/preview_result_unconfirmed/);
     assert.deepEqual(await readdir(dirname(receipt.path)),[basename(receipt.path)]);
    }
    record(name+' print CSS, live state, two PDF pages, caller and document checks');
   }
   const {pageId,document}=await call(worker,'preview_open',{url:url+'/plain'},'plain-open');
   const target={pageId,document};
   await call(worker,'preview_read',target,'plain-read');
   const receipt=await call(worker,'preview_export_pdf',target,'plain-pdf');
   const plain=await getDocument({data:new Uint8Array(await readFile(receipt.path)),useSystemFonts:true}).promise;
   try{assert.match((await (await plain.getPage(1)).getTextContent()).items.map(i=>i.str).join(' '),/HTTP_PLAIN_TEXT/);}
   finally{await plain.destroy();}
   record('HTTP text/plain is exported from the rendered document');
   await electron.close();const exit=await electronExit;
   clearTimeout(watchdog);electronClosed=true;
   assert.deepEqual(exit,{code:0,signal:null});assert.deepEqual(errors,[]);
   await writeFile(join(out,'pdf-report.json'),JSON.stringify({checks,errors,exit,watchdog:false},null,2));
   return;
  }
  if(historyOnly){
   const card=host.getByRole('region',{name:'合成历史网页',exact:true});
   await card.getByRole('button',{name:'需要完善的结论',exact:true}).click();
   releaseSlowPage();
   const page=await waitPage(url+'/start');
   page.on('pageerror',error=>errors.push(error.message));
   const remark=host.locator('.annotation-comment-read');
   await remark.getByText('只读网页历史备注',{exact:true}).waitFor();
   await page.locator('[data-homer-annotation] .annotation-outline').waitFor();
   assert.equal(await page.locator('[data-homer-annotation] .annotation-marker').textContent(),'1');
   assert.doesNotMatch(await page.locator('[data-homer-annotation]').evaluate(element=>element.shadowRoot?.textContent??''),/只读网页历史备注/);
   const visible=()=>electron.evaluate((_,href)=>testWindow.contentView.children.some(view=>view.webContents?.getURL()===href&&view.getVisible()),page.url());
   assert.equal(await visible(),true);
   await host.screenshot({path:join(out,'history-host.png')});
   await page.screenshot({path:join(out,'history-page.png')});
   await remark.getByRole('button',{name:'关闭批注'}).click();
   await remark.waitFor({state:'hidden'});
   const marker=host.getByRole('button',{name:'查看批注 1',exact:true});
   await marker.press('Enter');
   await remark.waitFor();
   await marker.press('Escape');
   await remark.waitFor({state:'hidden'});
   assert.equal(await marker.evaluate(element=>element===document.activeElement),true);
   assert.equal(await visible(),true);
   await card.getByRole('button',{name:'页面下方的建议',exact:true}).click();
   await remark.getByText('第二条只读网页备注',{exact:true}).waitFor();
   await page.waitForFunction(()=>document.querySelector('[data-homer-annotation]')?.shadowRoot?.querySelector('.annotation-marker')?.textContent==='2');
   await card.getByRole('button',{name:'合成历史网页',exact:true}).click();
   await remark.waitFor({state:'hidden'});
   await page.locator('[data-homer-annotation] .annotation-outline').waitFor({state:'hidden'});
   record('native annotation history uses host remark without covering native page or exposing remark to the website');
   await electron.close();const exit=await electronExit;
   clearTimeout(watchdog);electronClosed=true;
   await writeFile(join(out,'history-report.json'),JSON.stringify({checks,errors,exit,watchdog:false},null,2));
   assert.deepEqual(exit,{code:0,signal:null});assert.deepEqual(errors,[]);
   return;
  }
  if(mode==='overlays'){
   f.app.history.record('overlay-fixture',f.app.store.meta('mainThread'),`[打开浮层验收网页](${url}/overlays)`);
   await host.getByRole('link',{name:'打开浮层验收网页'}).click();
   const target=await waitPage(url+'/overlays');
   const native=()=>electron.evaluate((_,url)=>{
    const view=testWindow.contentView.children.find(view=>view.webContents.getURL()===url);
    return {id:view.webContents.id,visible:view.getVisible(),bounds:view.getBounds()};
   },target.url());
   await until(async()=> (await native()).visible);
   const before=await native();
   const input=target.getByRole('textbox',{name:'任务输入'});
   await input.fill('保留网页输入');
   const frames=()=>host.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   await frames();
   const revision=()=>electron.evaluate(()=>globalThis.previewPresentRevision);
   const beforeRevision=await revision();
   const installPopup=()=>host.evaluate(()=>{
    const rect=document.querySelector('.browser-preview-viewport').getBoundingClientRect();
    const popup=document.createElement('div');
    popup.id='overlay-probe';popup.role='menu';popup.textContent='局部菜单';
    Object.assign(popup.style,{position:'fixed',zIndex:'1000',width:'80px',height:'30px',
     left:`${rect.left-80}px`,top:`${rect.top+20}px`});
    document.body.append(popup);
   });
   await installPopup();
   await frames();
   assert.deepEqual(await native(),before,'edge contact keeps the native view visible');
   assert.equal(await revision(),beforeRevision,'unchanged bounds send no additional IPC');
   const popup=host.locator('#overlay-probe');
   await popup.evaluate(el=>{el.style.left=`${parseFloat(el.style.left)+10}px`;});
   await until(async()=>!(await native()).visible);
   await popup.evaluate(el=>{el.style.visibility='hidden';});
   await until(async()=> (await native()).visible);
   await popup.evaluate(el=>{
    el.style.visibility='visible';
    el.style.top=`${document.querySelector('.browser-preview-viewport').getBoundingClientRect().top-30}px`;
   });
   await frames();
   assert.deepEqual(await native(),before,'horizontal overlap alone keeps the native view visible');
   await popup.evaluate(el=>{el.style.top=`${parseFloat(el.style.top)+10}px`;});
   await until(async()=>!(await native()).visible);
   await popup.evaluate(el=>{
    const viewport=document.querySelector('.browser-preview-viewport').getBoundingClientRect();
    el.style.left=`${viewport.left-80}px`;
    el.style.top=`${viewport.top+20}px`;
    el.style.transition='transform 900ms linear';
   });
   await until(async()=> (await native()).visible);
   const transition=()=>popup.evaluate(el=>{el.style.transform='translateX(60px)';});
   const animate=()=>popup.evaluate(el=>{el.style.animation='overlay-probe-move 900ms linear both';});
   const enterViewport=async start=>{
    await start();
    await host.waitForFunction(()=>{
     const popup=document.querySelector('#overlay-probe'),viewport=document.querySelector('.browser-preview-viewport');
     return popup.getAnimations().some(animation=>animation.playState==='running')&&
      popup.getBoundingClientRect().right>viewport.getBoundingClientRect().left+20;
    });
    await frames();
    assert.equal((await native()).visible,false,'the view yields during the position animation');
   };
   await enterViewport(transition);
   await popup.evaluate(el=>{el.style.transition='none';el.style.transform='none';});
   await until(async()=> (await native()).visible);
   await popup.evaluate(el=>{el.style.transition='transform 900ms linear';});
   await frames();
   await enterViewport(transition);
   await popup.evaluate(el=>el.remove());
   await until(async()=> (await native()).visible);
   const restoredRevision=await revision();
   await frames();
   assert.equal(await revision(),restoredRevision,'removing a moving popup leaves no repeated layout submissions');
   await host.addStyleTag({content:`
    @keyframes overlay-probe-move { from { transform: translateX(-40px) } to { transform: translateX(60px) } }
    @keyframes overlay-probe-opacity { from { opacity: .7; transform: translateX(0px) } to { opacity: 1; transform: translateX(0px) } }
   `});
   await installPopup();
   await frames();
   await enterViewport(animate);
   await popup.evaluate(el=>{el.style.animation='none';});
   await until(async()=> (await native()).visible);
   await popup.evaluate(el=>{
    const rect=el.getBoundingClientRect.bind(el);
    el.reads=0;el.getBoundingClientRect=()=>{el.reads++;return rect();};
   });
   const assertNoFrameMeasurements=async()=>{
    await frames();
    const before=await popup.evaluate(el=>el.reads);
    await frames();await frames();
    assert.equal(await popup.evaluate(el=>el.reads),before,'stationary overlays are not measured per frame');
   };
   await assertNoFrameMeasurements();
   await popup.evaluate(el=>{el.style.animation='overlay-probe-opacity 900ms linear both';});
   await host.waitForFunction(()=>document.querySelector('#overlay-probe').getAnimations().some(animation=>animation.currentTime>100));
   await assertNoFrameMeasurements();
   await popup.evaluate(el=>el.remove());
   assert.deepEqual(await native(),before);
   const settings=host.getByRole('button',{name:'设置',exact:true});
   const focusOwner=()=>electron.evaluate(({webContents})=>({
    window:testWindow.isFocused(),id:webContents.getFocusedWebContents()?.id,
    host:testWindow.webContents.id,
   }));
   await electron.evaluate((_,id)=>testWindow.contentView.children.find(view=>view.webContents.id===id).webContents.focus(),before.id);
   await input.focus();
   const viewFocus=await focusOwner();
   if(viewFocus.window)assert.equal(viewFocus.id,before.id);
   await settings.evaluate(button=>button.click());
   await until(async()=>!(await native()).visible);
   if(viewFocus.window)await until(async()=>{const focus=await focusOwner();return focus.id===focus.host;});
   await host.getByRole('button',{name:'关闭设置',exact:true}).click();
   await until(async()=> (await native()).visible);
   assert.equal(await settings.evaluate(el=>el===document.activeElement),true);
   assert.equal(await input.inputValue(),'保留网页输入');
   assert.deepEqual(await native(),before);
   record('local popup geometry and settings modality preserve native identity and input');
   await f.app.message('Emit Quote','overlay-quote-fixture');
   const source=host.getByText(quoteText,{exact:true});
   await source.scrollIntoViewIfNeeded();
   await source.evaluate(element=>{
    const range=document.createRange();
    range.setStart(element.firstChild,0);range.setEnd(element.firstChild,10);
    const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
   });
   const selection=host.locator('[data-slot=selection-toolbar-quote]');
   await selection.waitFor();await frames();
   assert.deepEqual(await native(),before);
   await selection.click();
   const quote=host.getByRole('dialog',{name:'引用评论'});
   await quote.locator('textarea').fill('浮层没有盖住原生网页');
   await frames();
   assert.deepEqual(await native(),before);
   await quote.getByRole('button',{name:'取消',exact:true}).click();
   await quote.waitFor({state:'hidden'});
   const divider=await host.locator('.preview-separator').boundingBox();
   await host.mouse.move(divider.x+divider.width/2,divider.y+divider.height/2);
   await host.mouse.down();await host.mouse.move(divider.x-250,divider.y+divider.height/2,{steps:5});await host.mouse.up();
   const status=host.locator('#task-status-trigger');
   await status.press('Enter');
   const statusPopup=host.getByRole('dialog',{name:'工作状态卡片'});
   await statusPopup.waitFor();
   await statusPopup.getByRole('button',{name:'已归档',exact:true}).click();
   await frames();
   assert.equal((await native()).visible,true);
   await host.keyboard.press('Escape');await statusPopup.waitFor({state:'hidden'});
   for(const [width,scale] of [[700,1],[699,1],[960,1.25]]){
    await electron.evaluate((_,{width,scale})=>{
     testWindow.webContents.setZoomFactor(scale);testWindow.setContentSize(width,900);
    },{width,scale});
    await host.waitForFunction(({width,scale})=>Math.abs(innerWidth-width/scale)<1.5,{width,scale});
    await until(async()=>{
     const css=await host.locator('.browser-preview-viewport').boundingBox(),view=await native();
     return view.id===before.id&&view.visible&&Math.abs(view.bounds.x-css.x*scale)<=1&&Math.abs(view.bounds.width-css.width*scale)<=1;
    });
   }
   assert.equal(await input.inputValue(),'保留网页输入');
   record('selection, conversation quote and floating work status keep the same page across split resizing, zoom and narrow Preview');
   await installPopup();
   await frames();
   await enterViewport(animate);
   await host.getByRole('button',{name:'收起预览',exact:true}).click();
   await host.locator('.browser-preview-viewport').waitFor({state:'detached'});
   await frames();
   const collapsedRevision=await revision();
   await popup.evaluate(el=>Promise.all(el.getAnimations().map(animation=>animation.finished)).then(()=>el.remove()));
   await frames();
   assert.equal(await revision(),collapsedRevision,'an unmounted Preview submits no stale layout');
   assert.equal((await native()).visible,false);
   await host.locator('.conversation-header button[aria-controls="canvas-panel"]').click();
   await until(async()=> (await native()).visible);
   assert.equal((await native()).id,before.id);
   assert.equal(await input.inputValue(),'保留网页输入');
   record('position transitions and keyframes yield mid-flight, release on cancel, removal and unmount, and leave stationary overlays idle');
   assert.deepEqual(errors,[]);
   await electron.close();const exit=await electronExit;
   clearTimeout(watchdog);electronClosed=true;
   assert.deepEqual(exit,{code:0,signal:null});
   await writeFile(join(out,'overlays-report.json'),JSON.stringify({checks,errors,exit,watchdog:false},null,2));
   return;
  }
  if(lockOnly){
   await f.app.message('Delegate both pages','preview-lock-fixture');
   await until(()=>f.engines.filter(p=>p.options.role==='worker'&&p.finish).length===2);
   const [worker,other]=f.engines.filter(p=>p.options.role==='worker');
   const opened=await nativePage((await call(worker,'preview_open',{url:url+'/lock-target'},'open-lock')).pageId);
   const otherPage=await nativePage((await call(other,'preview_open',{url:url+'/lock-other'},'open-other')).pageId);
   const hold=(url,phase)=>electron.evaluate(({webContents},{url,phase})=>{
    const contents=webContents.getAllWebContents().find(view=>view.getURL()===url);
    const object=phase==='press'?contents.debugger:contents;
    const key=phase==='press'?'sendCommand':'executeJavaScriptInIsolatedWorld';
    const original=object[key];
    let unblock;
    const gate=new Promise(resolve=>{unblock=resolve;});
    globalThis.dispatchProbe={entered:false,unblock};
    object[key]=async function(...args){
     const matches=phase==='press'?args[0]==='Input.dispatchMouseEvent'&&args[1].type==='mousePressed':
      args[0]===998&&(phase==='engine'||args[1][0].code.includes('engine.fill'));
     if(!matches)return original.apply(this,args);
     object[key]=original;
     if(phase==='engine'){
      globalThis.dispatchProbe.entered=true;
      await gate;
      return original.apply(this,args);
     }
     const result=await original.apply(this,args);
     globalThis.dispatchProbe.entered=true;
     await gate;
     return result;
    };
   },{url,phase});
   const unblock=()=>electron.evaluate(()=>globalThis.dispatchProbe.unblock());
   const execute=(actor,action,input={})=>electron.evaluate((_,args)=>globalThis.preview.execute(args.actor,args.action,args.input),{actor,action,input});
   const {pageId,document}=await call(worker,'preview_read',{pageId:opened.id},'read-lock');
   await call(worker,'preview_show',{pageId},'show-before-write');
   const run=async(action,selector,value,id)=>{
    const read=await call(worker,'preview_read',{pageId},'before-'+id);
    return call(worker,'preview_act',{pageId,document:read.document,action,selector,...(value===undefined?{}:{value})},id);
   };
   const nativeActor={threadId:opened.threadId,owner:opened.owner,turnId:'held-native-click'};
   const heldRead=await execute(nativeActor,'read',{pageId});
   const target=await waitPage(url+'/lock-target');
   await hold(opened.url,'press');
   const held=execute(nativeActor,'act',{pageId,document:heldRead.document,action:'click',selector:'#business'});
   void held.catch(()=>{});
   await until(()=>electron.evaluate(()=>globalThis.dispatchProbe.entered));
   const shown=await call(worker,'preview_show',{pageId},'show-during-write');
   assert.equal(shown.displayRequested,true);
   await assert.rejects(call(worker,'preview_show',{pageId,control:'release'},'release-during-write'),/preview_page_busy/);
   assert.equal((await nativePage(pageId)).locked,true);
   await host.getByRole('status').filter({hasText:'AI 正在操作此页'}).waitFor();
   await until(()=>electron.evaluate(()=>globalThis.testWindow.contentView.children.at(-1)?.webContents.getURL().startsWith('data:text/html')));
   const layer=await electron.evaluate((_,url)=>{
    const views=globalThis.testWindow.contentView.children;
    const page=views.find(view=>view.webContents.getURL()===url),cover=views.at(-1);
    return {visible:page.getVisible()&&cover.getVisible(),sameBounds:JSON.stringify(page.getBounds())===JSON.stringify(cover.getBounds()),above:page!==cover&&cover.webContents.getURL().startsWith('data:text/html')};
   },url+'/lock-target');
   assert.deepEqual(layer,{visible:true,sameBounds:true,above:true});
   const lockLayers=()=>electron.evaluate((_,url)=>{
    const [page,cover]=[testWindow.contentView.children.find(view=>view.webContents.getURL()===url),testWindow.contentView.children.at(-1)];
    return [page,cover].map(view=>({id:view.webContents.id,visible:view.getVisible(),bounds:view.getBounds()}));
   },target.url());
   const beforeSettings=await lockLayers();
   await host.getByRole('button',{name:'设置',exact:true}).click();
   await until(async()=> (await lockLayers()).every(view=>!view.visible));
   await host.getByRole('button',{name:'关闭设置',exact:true}).click();
   await until(async()=> (await lockLayers()).every(view=>view.visible));
   assert.deepEqual(await lockLayers(),beforeSettings);

   const coverAction=code=>electron.evaluate((_,code)=>globalThis.testWindow.contentView.children.at(-1).webContents.executeJavaScript(code),code);
   assert.equal(await coverAction('getComputedStyle(document.body).cursor'),'not-allowed');
   assert.equal(await host.getByRole('button',{name:'批注',exact:true}).isDisabled(),true);
   const captureGuard=await electron.evaluate(async({webContents},{url,document})=>{
    const contents=webContents.getAllWebContents().find(view=>view.getURL()===url);
    const original=contents.capturePage;
    let captures=0;
    contents.capturePage=(...args)=>{captures++;return original.apply(contents,args);};
    try{
     const result=await contents.executeJavaScriptInIsolatedWorld(999,[{code:`Promise.allSettled([
      globalThis.homerAnnotationBridge.begin(),globalThis.homerAnnotationBridge.capture(${document})
     ]).then(results=>results.map(result=>result.status==='rejected'?result.reason.message:result.status))`}]);
     return {result,captures};
    }finally{contents.capturePage=original;}
   },{url:url+'/lock-target',document});
   assert.match(captureGuard.result[0],/preview_user_control/);
   assert.match(captureGuard.result[1],/preview_document_changed/);
   assert.equal(captureGuard.captures,0);
   record('native lock disables annotation and rejects screenshot IPC without invoking capturePage');
   await assert.rejects(host.evaluate(page=>window.homerBrowserPreview.control({threadId:page.threadId,pageId:page.id,action:'close'}),opened),/preview_user_control/);
   await assert.rejects(host.evaluate(page=>window.homerBrowserPreview.control({threadId:page.threadId,pageId:page.id,action:'reload'}),opened),/preview_user_control/);
   const parallel=await call(other,'preview_read',{pageId:otherPage.id},'read-other');
   await call(other,'preview_act',{pageId:parallel.pageId,document:parallel.document,action:'click',selector:'#business'},'click-other');
   assert.equal(await (await waitPage(url+'/lock-other')).locator('#business').textContent(),'已完成点击');
   const coverState=()=>coverAction(`(()=>{
    const bounds=id=>{const {x,y,width,height}=document.getElementById(id).getBoundingClientRect();return{x,y,width,height};};
    return {hint:bounds('hint'),message:bounds('message'),visible:hint.hasAttribute('data-visible'),
     fill:getComputedStyle(message).backgroundColor,shade:getComputedStyle(document.body).backgroundColor,width:innerWidth,height:innerHeight};
   })()`);
   let coverPage;
   await until(()=>!!(coverPage=electron.context().pages().find(page=>page.url().startsWith('data:text/html'))));
   const coverInput=await electron.context().newCDPSession(coverPage);
   const move=async(x,y)=>{
    await coverInput.send('Input.dispatchMouseEvent',{type:'mouseMoved',x,y});
    await coverAction('new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))');
   };
   const captureErrors=[];
   const capture=async name=>{
    if(process.platform!=='darwin')return;
    const id=await electron.evaluate(({app})=>{
     app.focus({steal:true});
     globalThis.testWindow.focus();
     return globalThis.testWindow.getMediaSourceId().split(':')[1];
    });
    try{execFileSync('/usr/sbin/screencapture',['-x','-l',id,join(out,name)],{timeout:10000});}
    catch(error){captureErrors.push({name,error:error.message});}
   };
   const viewport=host.locator('.browser-preview-viewport');
   for(const width of [1280,390]){
    await electron.evaluate((_,width)=>globalThis.testWindow.setContentSize(width,840),width);
    await until(async()=>Math.abs((await coverState()).width-(await viewport.boundingBox()).width)<=1);
    await target.evaluate(dark=>{
     document.body.style.background=dark?'#16212d':'#faf9f6';
     document.body.style.color=dark?'#f9eddb':'#233044';
     document.querySelector('article').style.background=dark?'#243344':'white';
     document.querySelector('a').style.color=dark?'#a6c9f1':'';
     window.scrollTo(0,0);
    },width===390);
    await host.evaluate(dark=>{document.documentElement.dataset.theme=dark?'dark':'light';},width===390);
    const {width:w,height:h,shade}=await coverState();
    if(width===390)assert.ok(w<=390);
    const tab=host.getByRole('tab').first();
    await tab.focus();
    assert.equal(await tab.evaluate(node=>document.activeElement===node),true);
    await move(10,60);
    await until(async()=>{const {visible,hint}=await coverState();return visible&&hint.x===26&&hint.y===76;});
    const entered=await coverState();
    assert.equal(entered.shade,shade);
    assert.equal(entered.fill,'rgb(255, 250, 240)');
    await move(Math.floor(w/2),h-20);
    await until(async()=>{
     const {hint,message}=await coverState();
     return hint.x>30&&hint.y>76&&hint.y+hint.height<=message.y;
    });
    await move(w-12,h-20);
    const {hint,message,visible}=await coverState();
    assert.ok(visible&&hint.x>=0&&hint.y>=0&&hint.x+hint.width<w-12&&hint.y+hint.height<=h,JSON.stringify({hint,message,w,h}));
    assert.ok(hint.y+hint.height<=message.y||hint.x>=message.x+message.width);
    await capture(width===390?'lock-cursor-dark-narrow.png':'lock-cursor-light.png');
    await move(-1,-1);
    await until(async()=>{const {visible,fill}=await coverState();return !visible&&fill==='rgb(37, 40, 35)';});
    await capture(width===390?'lock-bottom-dark-narrow.png':'lock-bottom-light.png');
   }
   await coverAction("document.body.addEventListener('pointerdown',event=>document.body.dataset.input=event.pointerType,{once:true})");
   await coverInput.send('Emulation.setTouchEmulationEnabled',{enabled:true});
   await coverInput.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[{x:20,y:61}]});
   await coverInput.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
   await until(async()=>await coverAction('document.body.dataset.input')==='touch');
   assert.equal((await coverState()).visible,false);
   await coverInput.send('Emulation.setTouchEmulationEnabled',{enabled:false});
   await coverInput.send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
   await move(12,61);
   assert.equal(await coverAction("getComputedStyle(hint).display"),'none');
   assert.equal(await coverAction('getComputedStyle(document.body).cursor'),'not-allowed');
   await coverInput.send('Emulation.setEmulatedMedia',{features:[]});
   await electron.evaluate(()=>globalThis.testWindow.setContentSize(1280,840));
   record('mouse hint stays inside the natural wide and narrow native view, leaves the bottom notice clear, and yields to touch and reduced motion');
   await assert.rejects(call(other,'preview_read',{pageId},'busy-read'),/preview_page_busy/);
   await assert.rejects(call(other,'preview_screenshot',{pageId},'busy-screenshot'),/preview_page_busy/);
   await assert.rejects(call(other,'preview_act',{pageId,document,action:'click',selector:'#business'},'busy-click'),/preview_page_busy/);
   await unblock();await held;
   assert.equal((await nativePage(pageId)).locked,false);
   record('show reaches the native viewport during a dispatched write and keeps the lock until settlement');
   await assert.rejects(call(other,'preview_act',{pageId,document,action:'click',selector:'#business'},'retry-without-read'),/preview_read_required/);
   await run('fill','role=textbox[name="任务输入"]','需要清空','fill-lock');
   assert.equal(await target.getByLabel('任务输入').inputValue(),'需要清空');
   await run('fill','role=textbox[name="任务输入"]','','clear-lock');
   assert.equal(await target.getByLabel('任务输入').inputValue(),'');
   await run('select','role=combobox[name="任务选项"]','b','select-lock');
   assert.equal(await target.getByLabel('任务选项').inputValue(),'b');
   await run('click','#business',undefined,'click-lock');
   assert.equal(await target.locator('#business').textContent(),'已完成点击');
   const shared=await call(other,'preview_read',{pageId},'other-worker-same-page');
   assert.equal(shared.pageId,pageId);
   await call(other,'preview_act',{pageId,document:shared.document,action:'fill',selector:'input',value:'另一执行者'},'shared-page-write');
   assert.equal(await target.getByLabel('任务输入').inputValue(),'另一执行者');
   const beforeUserInput=await call(worker,'preview_read',{pageId},'read-before-user-input');
   const legacyShow=await call(worker,'preview_show',{pageId,control:'request-user'},'legacy-show');
   assert.equal(legacyShow.displayRequested,true);
   assert.equal((await nativePage(pageId)).locked,false);
   assert.equal((await call(worker,'preview_show',{pageId,control:'release'},'legacy-release')).released,true);
   await host.getByRole('button',{name:'重新加载',exact:true}).waitFor();
   assert.equal(await host.getByRole('button',{name:'重新加载',exact:true}).isEnabled(),true);
   const field=target.getByLabel('任务输入');
   await field.click();
   await field.press('End');
   await field.press('1');
   assert.equal(await field.inputValue(),'另一执行者1');
   const resumedInput={pageId,document:beforeUserInput.document,action:'fill',selector:'role=textbox[name="任务输入"]',value:'续办'};
   await assert.rejects(call(worker,'preview_act',resumedInput,'stale-after-user-input'),/preview_read_required/);
   const resumedActor={threadId:opened.threadId,owner:opened.owner,turnId:'later-turn'};
   await execute(resumedActor,'open',{pageId});
   await assert.rejects(execute(resumedActor,'act',resumedInput),/preview_read_required/);
   await execute(resumedActor,'read',{pageId});
   await execute(resumedActor,'act',resumedInput);
   assert.equal(await field.inputValue(),'续办');
   record('native user input invalidates the old read; an ordinary read in a later turn resumes the same page');
   const bounds={x:300,y:140,width:440,height:400};
   const present=(page,revision,bounds)=>host.evaluate(value=>window.homerBrowserPreview.present(value),{pageId:page.id,threadId:page.threadId,revision,bounds});
   await host.evaluate(page=>window.homerBrowserPreview.control({threadId:page.threadId,pageId:page.id,action:'close'}),opened);
   await assert.rejects(present(opened,1_000_005,bounds),/preview_page_unavailable/);
   const otherState=()=>host.evaluate(async id=>(await window.homerBrowserPreview.list(id.threadId)).find(p=>p.id===id.id),otherPage);
   const actor={threadId:otherPage.threadId,owner:otherPage.owner,turnId:other.turnId};
   await execute(actor,'read',{pageId:otherPage.id});
   const raw=electron.evaluate((_,args)=>globalThis.preview.execute(args.actor,'navigate',args.input),{actor,input:{pageId:otherPage.id,document:parallel.document,url:url+'/lock-stall'}});
   const navigation=assert.rejects(raw,/preview_result_unconfirmed/);
   try{
    await until(async()=>(await otherState())?.loading===true);
    other.finish({status:'completed',text:'结束隔离用例'});
    await electron.evaluate((_,actor)=>globalThis.preview.execute(actor,'turn-ended',{}),actor);
    const competingWrite=electron.evaluate((_,args)=>globalThis.preview.execute(args.actor,'navigate',args.input),{
     actor:{...actor,turnId:'waiting-turn'},input:{pageId:otherPage.id,document:(await otherState()).document,url:url+'/must-not-navigate'},
    });
    const rejectedWrite=assert.rejects(competingWrite,/preview_page_busy/);
    assert.equal((await otherState()).locked,true);
    await navigation;
    await rejectedWrite;
    assert.match((await otherState()).error,/未确认/);
    assert.equal((await otherState()).locked,true);
    assert.equal(await present(otherPage,1_000_006,bounds),true);
    await until(async()=>await coverAction('label.textContent')==='操作结果待核对');
    await move(12,64);
    await until(async()=>(await coverState()).visible);
    assert.equal(await coverAction('hint.textContent'),'结果待核对');
   } finally {releaseSlowPage();await navigation.catch(()=>{});}
   await until(async()=>(await otherState())?.locked===false);
   assert.match((await otherState()).error,/未确认/);
   assert(!electron.context().pages().some(page=>page.url().endsWith('/must-not-navigate')));
   record('terminal release waits for the raw navigation, and a rejected competing write does not navigate later');
   await coverInput.detach();

   const probeUrl=url+'/dispatch-probe';
   const openActor={threadId:opened.threadId,owner:opened.owner,turnId:'probe-open'};
   const probeSource={kind:'browser',requestId:'preview-lock-fixture',url:probeUrl,title:'Probe'};
   const probe=await execute(openActor,'open',{source:probeSource,user:true,show:false});
   const probePage=await waitPage(probeUrl);
   await probePage.evaluate(()=>document.querySelector('#business').addEventListener('click',()=>{
    document.body.dataset.submissions=String(Number(document.body.dataset.submissions??0)+1);
   }));
   await hold(probeUrl,'engine');
   const reader={...openActor,owner:'main:'+openActor.threadId,turnId:'cancel-read'};
   const lateRead=assert.rejects(execute(reader,'read',{pageId:probe.id}),/preview_call_expired/);
   try{
    await until(()=>electron.evaluate(()=>globalThis.dispatchProbe.entered));
    await execute(reader,'pause');
    await assert.rejects(execute(openActor,'read',{pageId:probe.id}),/preview_page_busy/);
   }finally{await unblock();}
   await lateRead;
   const count=()=>probePage.evaluate(()=>Number(document.body.dataset.submissions??0));
   const readProbe=actor=>execute(actor,'read',{pageId:probe.id});
   const runProbe=(actor,action,selector,value)=>execute(actor,'act',{pageId:probe.id,document:probe.document,action,selector,value});
   const later={...openActor,owner:'main:'+openActor.threadId,turnId:'probe-early'};
   await readProbe(later);
   await hold(probeUrl,'engine');
   const resultOf=promise=>promise.then(()=>'',error=>error.message);
   const before=resultOf(runProbe(later,'click','#business'));
   try{
    await until(()=>electron.evaluate(()=>globalThis.dispatchProbe.entered));
    await execute(later,'pause');
   }finally{await unblock();}
   assert.match(await before,/preview_call_expired/);
   assert.equal(await count(),0);

   const fillActor={...openActor,turnId:'probe-fill'};
   await readProbe(fillActor);
   await probePage.locator('input').evaluate(input=>{input.type='date';});
   await hold(probeUrl,'fill');
   const fill=resultOf(runProbe(fillActor,'fill','input','2026-12-02'));
   try{
    await until(()=>electron.evaluate(()=>globalThis.dispatchProbe.entered));
    assert.equal(await probePage.getByLabel('任务输入').inputValue(),'2026-12-02');
    await execute(fillActor,'pause');
   }finally{await unblock();}
   assert.match(await fill,/preview_result_unconfirmed/);
   assert.equal((await readProbe(fillActor)).resultUnknown,true);
   await probePage.locator('input').evaluate(input=>{input.type='text';});

   const clickActor={...openActor,turnId:'probe-click'};
   await readProbe(clickActor);
   await hold(probeUrl,'press');
   const pressed=resultOf(runProbe(clickActor,'click','#business'));
   try{
    await until(()=>electron.evaluate(()=>globalThis.dispatchProbe.entered));
    assert.equal((await execute(clickActor,'show',{pageId:probe.id,control:'request-user'})).displayRequested,true);
    assert.equal((await nativePage(probe.id)).locked,true);
    const otherTurn={...openActor,turnId:'same-page-competitor'};
    await assert.rejects(runProbe(otherTurn,'click','#business'),/preview_page_busy/);
    await execute(clickActor,'pause');
    await assert.rejects(readProbe(otherTurn),/preview_page_busy/);
   }finally{await unblock();}
   assert.match(await pressed,/preview_result_unconfirmed/);
   assert.equal(await count(),1);

   const recovery={...openActor,turnId:'probe-recovery'};
   assert.equal((await readProbe(recovery)).resultUnknown,true);
   await runProbe(recovery,'fill','input','new value');
   await execute(clickActor,'pause');
   assert.equal((await nativePage(probe.id)).locked,false);
   assert.equal((await readProbe(recovery)).resultUnknown,true);
   assert.equal(await count(),1);
   record('dispatch cancellation, partial fill, show during press, contention and late stop preserve exactly one submission',{submissions:await count()});

   let mainChecked=false;
   f.setScript(async(main,text)=>{
    if(text==='Continue original probe'){
     const located=await call(main,'preview_open',{pageId:probe.id},'locate-original');
     assert.equal(located.pageId,probe.id);
     assert.equal((await nativePage(probe.id)).owner,openActor.owner);
     await assert.rejects(call(main,'preview_act',{pageId:probe.id,document:located.document,action:'click',selector:'#business'},'write-before-read'),/preview_read_required/);
     const read=await call(main,'preview_read',{pageId:probe.id},'continue-original');
     for(const field of ['control','owner','locked','agentAssigned'])assert(!Object.hasOwn(read,field));
     assert.equal(read.resultUnknown,true);
     assert.equal((await nativePage(probe.id)).owner,openActor.owner);
     await call(main,'preview_act',{pageId:probe.id,document:read.document,action:'fill',selector:'input',value:'cross-role continuation'},'continue-fill');
     assert.equal((await call(main,'preview_read',{pageId:probe.id},'verify-original')).resultUnknown,true);
     mainChecked=true;
    }
    return {status:'completed',text:'Checked'};
   });
   await f.app.message('Continue original probe','probe-continue');
   assert.equal(mainChecked,true);
   assert.equal((await readProbe(recovery)).id,probe.id);
   assert.equal(await probePage.getByLabel('任务输入').inputValue(),'cross-role continuation');
   assert.equal(await count(),1);
   record('a plain Main reply resumes the original page and preserves the unresolved submission');
   const locationUrl='https://preview-location.test/';
   const location=await execute(recovery,'open',{source:{kind:'browser',url:locationUrl,title:'Location'},user:true,show:false});
   const locationPage=await waitPage(locationUrl);
   const requestLocation=()=>electron.evaluate(({webContents},url)=>{
    globalThis.locationAllowed=undefined;
    globalThis.requestLocation(webContents.getAllWebContents().find(contents=>contents.getURL().startsWith(url)));
    return globalThis.locationRequest;
   },locationUrl);
   const permission=await requestLocation();
   assert.equal(permission.pageId,location.id);
   const locationRead=await execute(recovery,'read',{pageId:location.id});
   await execute(recovery,'location-card',{id:permission.id,cardId:'synthetic-location',pageId:location.id,document:locationRead.document});
   const locationShow=await execute(recovery,'show',{pageId:location.id,control:'request-user'});
   assert.equal(locationShow.displayRequested,true);
   assert.equal(locationShow.locationApproval,'synthetic-location');
   await assert.rejects(execute(recovery,'act',{pageId:location.id,document:locationRead.document,action:'click',selector:'#location'}),/preview_permission_pending/);
   assert.equal(await electron.evaluate(()=>globalThis.locationAllowed),undefined);
   await locationPage.evaluate(()=>history.pushState({},'', '#new-document'));
   await until(async()=>(await nativePage(location.id)).document>locationRead.document);
   assert.equal(await electron.evaluate(()=>globalThis.locationAllowed),false);
   await assert.rejects(execute(recovery,'location-decision',{id:permission.id,allow:true}),/preview_permission_expired/);
   const nextPermission=await requestLocation();
   const newRead=await execute(recovery,'read',{pageId:location.id});
   assert.equal(nextPermission.document,newRead.document);
   await execute(recovery,'close',{pageId:location.id,document:newRead.document});
   assert.equal(await electron.evaluate(()=>globalThis.locationAllowed),false);
   await assert.rejects(execute(recovery,'location-decision',{id:nextPermission.id,allow:true}),/preview_permission_expired/);
   record('show leaves native location approval pending; document change and close reject late decisions');
   record('native cover, trusted AI click/fill/clear/select, separate pages and ordinary continuation');
   await electron.close();const exit=await electronExit;
   clearTimeout(watchdog);electronClosed=true;
   await writeFile(join(out,'lock-report.json'),JSON.stringify({checks,errors,captureErrors,exit,watchdog:false},null,2));
   assert.deepEqual(exit,{code:0,signal:null});assert.deepEqual(errors,[]);assert.deepEqual(captureErrors,[]);
   return;
  }
  if(modalOnly){
   await host.getByRole('link',{name:'打开业务网页',exact:true}).click();releaseSlowPage();
   const page=await waitPage(url+'/start');page.on('pageerror',error=>errors.push(error.message));
   const editor=page.locator('[data-homer-annotation] .editor');
   const input=page.getByRole('textbox',{name:'网页元素批注'});
   const editorBounds=()=>editor.evaluate(element=>{
    const {left,top,right,bottom}=element.getBoundingClientRect();
    return {left,top,right,bottom,width:innerWidth,height:innerHeight};
   });
   async function fittingEditor(){
    await input.waitFor();
    await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
    const bounds=await editorBounds();
    const {left,top,right,bottom,width,height}=bounds;
    assert.ok(left>=-1&&top>=-1&&right<=width+1&&bottom<=height+1,JSON.stringify(bounds));
    return bounds;
   }
   const focusNativePage=async()=>{
    await electron.evaluate(({app})=>{
     if(process.platform==='darwin')app.focus({steal:true});
     globalThis.testWindow.focus();
    });
    await until(()=>electron.evaluate(()=>globalThis.testWindow.isFocused()));
    await electron.evaluate(({webContents},url)=>{
     webContents.getAllWebContents().find(contents=>contents.getURL()===url).focus();
    },page.url());
    await until(()=>electron.evaluate(({webContents},url)=>webContents.getAllWebContents().find(contents=>contents.getURL()===url).isFocused(),page.url()));
   };
   await annotationMode(true);
   await focusNativePage();
   const pageInput=page.getByRole('textbox',{name:'任务输入'});
   await pageInput.fill('网页原输入');
   await pageInput.evaluate(element=>element.addEventListener('blur',()=>{element.dataset.blurred='yes';},{once:true}));
   await page.locator('#target').click();
   const small=await fittingEditor();
   assert.ok(Math.abs(small.top-(await page.locator('#target').evaluate(element=>element.getBoundingClientRect().bottom))-8)<2);
   assert.ok(await input.evaluate(element=>element.getRootNode().activeElement===element),'new annotation focuses its textarea');
   assert.equal(await pageInput.getAttribute('data-blurred'),'yes');
   await page.keyboard.insertText('普通网页对照');
   assert.equal(await input.inputValue(),'普通网页对照');
   assert.equal(await pageInput.inputValue(),'网页原输入');
   await focusNativePage();
   await page.keyboard.press('Enter');
   await host.locator('.annotation-chip').filter({hasText:'普通网页对照'}).waitFor();
   const composer=host.getByRole('textbox',{name:'给荷马发消息'});
   await until(()=>composer.evaluate(element=>document.hasFocus()&&element.contains(document.activeElement)));
   await host.keyboard.insertText('网页保存后继续输入');
   assert.equal(await composer.textContent(),'网页保存后继续输入');
   await composer.fill('');
   record('native page save hands the real keyboard back to the Composer');
   const originalSize=await electron.evaluate(()=>globalThis.testWindow.getContentSize());
   await electron.evaluate(()=>globalThis.testWindow.setContentSize(1160,410));
   await page.waitForFunction(()=>innerHeight>=270&&innerHeight<=345);
   await page.evaluate(()=>{
    const target=document.createElement('article');
    target.id='long-target';target.textContent='用于验证裁切的高元素';
    target.style.cssText='position:absolute;top:160px;right:0;width:90px;height:900px;margin:0;padding:0';
    const end=document.createElement('div');
    end.style.height='1800px';
    document.body.append(target,end);scrollTo(0,0);
   });
   const longTarget=page.locator('#long-target');
   await longTarget.click({position:{x:40,y:24}});
   const anchor=await longTarget.evaluate(element=>{
    const {top,bottom}=element.getBoundingClientRect();
    return {top,bottom};
   });
   assert.deepEqual(anchor,{top:160,bottom:1062});
   const compact=await fittingEditor();
   await input.fill('边缘位置的草稿');
   if(process.platform==='darwin'){
    const id=await electron.evaluate(()=>globalThis.testWindow.getMediaSourceId().split(':')[1]);
    execFileSync('/usr/sbin/screencapture',['-x','-l',id,join(out,'web-editor-native-window.png')],{timeout:10000});
   }
   await input.press('Shift+Enter');
   await page.keyboard.insertText('滚动后仍可编辑');
   await page.evaluate(()=>scrollTo(0,1200));
   await page.waitForFunction(()=>document.querySelector('#long-target').getBoundingClientRect().bottom<0);
   const offscreen=await fittingEditor();
   assert.ok(offscreen.top<compact.top);
   assert.equal(await input.inputValue(),'边缘位置的草稿\n滚动后仍可编辑');
   assert.equal(await input.evaluate(element=>element.getRootNode().activeElement===element),true);
   await page.evaluate(()=>scrollTo(0,0));
   await until(async()=>Math.abs((await editorBounds()).top-compact.top)<2);
   const pageZoom=await electron.evaluate(({webContents},url)=>{
    const contents=webContents.getAllWebContents().find(contents=>contents.getURL()===url);
    contents.setZoomFactor(1.25);return contents.getZoomFactor();
   },page.url());
   assert.equal(pageZoom,1.25);
   await page.waitForFunction(height=>innerHeight<height,compact.height);
   const zoomed=await fittingEditor();
   const hostScale=await host.evaluate(()=>devicePixelRatio);
   await electron.evaluate(({webContents},url)=>{
    webContents.getAllWebContents().find(contents=>contents.getURL()===url).setZoomFactor(1);
    globalThis.testWindow.webContents.setZoomFactor(1.25);
   },page.url());
   await host.waitForFunction(scale=>Math.abs(devicePixelRatio-scale*1.25)<0.01,hostScale);
   await page.waitForFunction(height=>innerHeight>height,zoomed.height);
   const hostZoomed=await fittingEditor();
   await electron.evaluate(()=>globalThis.testWindow.setContentSize(1160,270));
   await page.waitForFunction(()=>innerHeight<190);
   const short=await fittingEditor();
   assert.equal(await input.inputValue(),'边缘位置的草稿\n滚动后仍可编辑');
   await input.press('Tab');
   const cancel=page.getByRole('button',{name:'取消',exact:true});
   assert.ok(await cancel.evaluate(element=>element.getRootNode().activeElement===element));
   assert.ok(await cancel.evaluate(element=>element.closest('form').scrollTop>0));
   await page.keyboard.press('Escape');
   await input.waitFor({state:'detached'});
   assert.equal(await host.locator('.annotation-chip').filter({hasText:'边缘位置的草稿'}).count(),0);
   await longTarget.evaluate(element=>{
    element.textContent='底部长摘录'.repeat(40);
    element.style.cssText='position:fixed;bottom:0;left:0;width:120px;height:26px;margin:0;padding:0;overflow:hidden';
    scrollTo(0,420);
   });
   await longTarget.click();
   const bottomEdge=await fittingEditor();
   assert.ok(await input.evaluate(element=>element.getRootNode().activeElement===element));
   assert.ok(await input.evaluate(element=>{
    const input=element.getBoundingClientRect(),form=element.form.getBoundingClientRect();
    return input.top>=form.top&&input.bottom<=form.bottom;
   }),'the textarea opens fully visible even below a long excerpt');
   assert.equal(await page.evaluate(()=>scrollY),420);
   await cancel.click();
   await input.waitFor({state:'detached'});
   await electron.evaluate((_,size)=>{
    globalThis.testWindow.webContents.setZoomFactor(1);globalThis.testWindow.setContentSize(...size);
   },originalSize);
   await page.waitForFunction(height=>innerHeight>height,compact.height);
   record('long and offscreen targets keep the real editor in the native viewport through scroll and zoom',{small,anchor,compact,offscreen,zoomed,hostZoomed,short,bottomEdge});
   await page.evaluate(()=>{
    const lower=document.createElement('dialog'),upper=document.createElement('dialog');
    lower.id='annotation-modal';upper.id='annotation-upper';
    lower.style.cssText='width:350px;max-height:70vh;transform:translateX(22px);overflow:hidden';
    lower.innerHTML='<div id="annotation-scroll" style="height:220px;overflow:auto"><p style="height:40px">网页模态</p><button id="modal-target">模态内的原始内容</button><div style="height:400px"></div></div>';
    upper.innerHTML='<button autofocus>上层网页模态</button>';
    document.body.append(lower,upper);lower.showModal();
   });
   await hoverMatch(page,'#modal-target');
   const modalHost=page.locator('#annotation-modal > [data-homer-annotation]:popover-open');
   await modalHost.waitFor({state:'attached',timeout:3000});
   assert.equal(await modalHost.locator('.annotation-marker').count(),0);
   await page.locator('#modal-target').click();
   const modalBounds=await fittingEditor();
   const modalAnchorBottom=await page.locator('#modal-target').evaluate(element=>element.getBoundingClientRect().bottom);
   assert.ok(Math.abs(modalBounds.top-modalAnchorBottom-8)<2,JSON.stringify({modalBounds,modalAnchorBottom}));
   const modalInput=modalHost.getByRole('textbox',{name:'网页元素批注'});
   await page.keyboard.insertText('下层草稿不可丢失');
   assert.equal(await modalInput.inputValue(),'下层草稿不可丢失');
   await page.screenshot({path:join(out,'web-modal-editor.png')});
   await page.evaluate(()=>document.querySelector('#annotation-upper').showModal());
   assert.equal(await page.evaluate(()=>document.activeElement?.textContent),'上层网页模态');
   assert.equal(await modalInput.inputValue(),'下层草稿不可丢失');
   assert.equal(await modalInput.evaluate(element=>{const rect=element.getBoundingClientRect();return document.elementFromPoint(rect.x+10,rect.y+10)===element.getRootNode().host;}),false);
   await page.evaluate(()=>{const lower=document.querySelector('#annotation-modal');lower.tabIndex=-1;document.querySelector('#annotation-upper').close();lower.focus();});
   assert.equal(await modalInput.inputValue(),'下层草稿不可丢失');
   assert.equal(await page.evaluate(()=>document.activeElement?.id),'annotation-modal');
   const popupTop=await modalInput.evaluate(element=>element.getBoundingClientRect().top);
   await page.evaluate(()=>{document.querySelector('#annotation-scroll').scrollTop=35;});
   await until(async()=>Math.abs(await modalInput.evaluate(element=>element.getBoundingClientRect().top)-popupTop+35)<2);
   await electron.evaluate(()=>{
    const contents=globalThis.testWindow.webContents,send=contents.send;
    contents.send=function(channel,...args){
     if(channel==='homer:preview:annotation'){
      contents.send=send;
      args[0]={...args[0],baseRevision:-1};
     }
     return send.call(contents,channel,...args);
    };
   });
   await modalHost.getByRole('button',{name:'保存',exact:true}).click();
   await modalHost.getByRole('alert').filter({hasText:'输入已保留'}).waitFor();
   assert.equal(await modalInput.inputValue(),'下层草稿不可丢失');
   assert.equal(await host.locator('.annotation-chip').filter({hasText:'下层草稿不可丢失'}).count(),0);
   await modalHost.getByRole('button',{name:'保存',exact:true}).click();
   await host.locator('.annotation-chip').filter({hasText:'下层草稿不可丢失'}).waitFor();
   await focusNativePage();
   await modalHost.getByRole('button',{name:'批注 2',exact:true}).click();
   await fittingEditor();
   assert.ok(await modalInput.evaluate(element=>element.getRootNode().activeElement===element),'editing an existing annotation focuses its textarea');
   await page.keyboard.press('ControlOrMeta+A');
   await page.keyboard.insertText('替换目标后仍保留草稿');
   await page.evaluate(()=>{const target=document.querySelector('#modal-target');const replacement=target.cloneNode(true);replacement.textContent='替换后的内容';target.replaceWith(replacement);});
   assert.equal(await modalInput.inputValue(),'替换目标后仍保留草稿');
   assert.equal(await modalHost.locator('blockquote').textContent(),'模态内的原始内容');
   await page.evaluate(()=>document.querySelector('#annotation-modal').close());
   const documentHost=page.locator('body > [data-homer-annotation]');
   await documentHost.getByRole('textbox',{name:'网页元素批注'}).waitFor();
   assert.equal(await documentHost.getByRole('textbox',{name:'网页元素批注'}).inputValue(),'替换目标后仍保留草稿');
   await documentHost.getByRole('button',{name:'取消',exact:true}).click();
   assert.equal(await host.locator('.annotation-chip').filter({hasText:'替换目标后仍保留草稿'}).count(),0);
   assert.equal(await documentHost.getByRole('button',{name:'批注 2',exact:true}).count(),0);
   await host.locator('.composer-area .annotation-chip').filter({hasText:'下层草稿不可丢失'}).locator('.annotation-chip-remove').click();
   await page.evaluate(()=>{document.querySelector('#annotation-modal').remove();document.querySelector('#annotation-upper').remove();});
   record('native dialog annotations keep lower drafts, anchor during scroll, and do not rebind removed targets',{modalBounds,modalAnchorBottom});
   await page.evaluate(()=>{
    const portal=document.createElement('div');
    portal.setAttribute('role','dialog');portal.style.cssText='position:fixed;inset:20% auto auto 20%;z-index:50;transform:translateX(10px);background:white;padding:20px';
    portal.innerHTML='<button id="portal-target">CSS 弹窗内容</button>';document.body.append(portal);
   });
   await hoverMatch(page,'#portal-target');
   await page.locator('#portal-target').click();
   await documentHost.getByRole('textbox',{name:'网页元素批注'}).fill('普通 CSS 弹窗对照');
   await documentHost.getByRole('button',{name:'取消',exact:true}).click();
   assert.equal(await documentHost.evaluate(element=>element.hasAttribute('popover')),false);
   record('CSS portal keeps the existing body annotation path');
   await page.locator('#portal-target').evaluate(element=>element.parentElement.remove());
   await page.evaluate(()=>scrollTo(0,0));
   await focusNativePage();
   await electron.evaluate(({webContents},url)=>{
    const source=webContents.getAllWebContents().find(contents=>contents.getURL()===url);
    const capture=source.capturePage.bind(source);
    source.capturePage=async (...args)=>{
     source.capturePage=capture;
     await new Promise(resolve=>{globalThis.releaseAnnotationCapture=resolve;});
     return capture(...args);
    };
   },page.url());
   await hoverMatch(page,'#heading');
   await page.locator('#heading').click();
   await input.fill('截图期间换焦点');
   await focusNativePage();
   await input.press('Enter');
   await until(()=>electron.evaluate(()=>typeof globalThis.releaseAnnotationCapture==='function'));
   await electron.evaluate(()=>globalThis.testWindow.webContents.focus());
   const schedule=host.getByRole('button',{name:'定时任务',exact:true});
   await schedule.focus();
   await electron.evaluate(()=>globalThis.releaseAnnotationCapture());
   await host.locator('.annotation-chip').filter({hasText:'截图期间换焦点'}).waitFor();
   await input.waitFor({state:'detached'});
   await host.evaluate(()=>new Promise(requestAnimationFrame));
   assert.equal(await schedule.evaluate(element=>element===document.activeElement),true);
   record('focus moved during the initial screenshot is kept after saving the annotation');
   await electron.evaluate(()=>globalThis.testWindow.setContentSize(430,750));
   await host.locator('#canvas-panel[aria-modal=true]').waitFor();
   await page.evaluate(()=>scrollTo(0,0));
   await focusNativePage();
   await page.locator('#heading').click({timeout:5000});
   await input.fill('窄窗原生网页回焦');
   await focusNativePage();
   await input.press('Enter');
   await host.locator('.annotation-chip').filter({hasText:'窄窗原生网页回焦'}).waitFor();
   await host.locator('#canvas-panel').waitFor({state:'detached'});
   await until(()=>composer.evaluate(element=>document.hasFocus()&&element.contains(document.activeElement)));
   await host.getByRole('button',{name:/^预览，已打开/}).click();
   await host.getByRole('tab',{name:'合成业务页面'}).waitFor();
   record('narrow native page save closes the modal and keeps the page tab');
   assert.deepEqual(errors,[]);
   const versions=await electron.evaluate(()=>({electron:process.versions.electron,chromium:process.versions.chrome}));
   await electron.close();const exit=await electronExit;assert.deepEqual(exit,{code:0,signal:null});
   clearTimeout(watchdog);electronClosed=true;
   await writeFile(join(out,'modal-report.json'),JSON.stringify({checks,versions,errors,exit,watchdog:false},null,2));
   return;
  }
  if(headingsOnly){
   const panel=host.locator('#canvas-panel'),body=panel.locator('[data-slot=canvas-split-body]');
   const click=name=>host.getByRole('link',{name,exact:true}).click({timeout:4000});
   async function visible(text,index=0){
    await host.waitForFunction(({text,index})=>{
     const reader=document.querySelector('#canvas-panel [data-slot=canvas-split-body]');
     const title=[...reader?.querySelectorAll('.canvas-markdown h2')??[]].filter(node=>node.textContent===text)[index];
     return title&&reader.scrollTop>0&&Math.abs(title.getBoundingClientRect().top-reader.getBoundingClientRect().top-reader.clientHeight/4)<4;
    },{text,index},{timeout:4000});
   }
   await click('中文标题');await visible('自定义推理模型');
   const count=await panel.getByRole('tab').count();
   await body.evaluate(node=>node.scrollTop=0);
   await click('中文标题');await visible('自定义推理模型');
   assert.equal(await panel.getByRole('tab').count(),count);
   await click('下一节');await visible('重复',1);
   await click('相对链接');await visible('English Heading');
   await click('无此标题');await visible('English Heading');
   await host.screenshot({path:join(out,'relative.png')});
   for(let n=0;n<2;n++){
    await host.getByRole('button',{name:'预览 index.md',exact:true}).click({timeout:4000});
    await click('快照标题');await visible('自定义推理模型');
    if(n===0)await host.screenshot({path:join(out,'snapshot.png')});
    await body.evaluate(node=>node.scrollTop=0);
   }
   record('original, same-tab, duplicate, relative, unknown and fixed snapshot heading navigation');
   assert.deepEqual(errors,[]);
   await electron.close();
   const exit=await electronExit;assert.deepEqual(exit,{code:0,signal:null});
   clearTimeout(watchdog);electronClosed=true;
   await writeFile(join(out,'heading-report.json'),JSON.stringify({checks,errors,exit,watchdog:false},null,2));
   return;
  }
  await host.getByRole('link',{name:'打开本地文档',exact:true}).click();
  await host.getByRole('heading',{name:'合成本地原文',exact:true}).waitFor();
  if(moreOnly){
   const more=host.locator('#canvas-panel').getByRole('button',{name:'更多',exact:true});
   const item=name=>host.getByRole('menuitem',{name,exact:true});
   const menu=host.locator('[role="menu"].preview-more-menu');
   const closeTab=name=>host.getByRole('button',{name:'关闭'+name,exact:true}).click();
   const snapshot=await realpath(localPath);
   const dispatches=()=>electron.evaluate(()=>({files:globalThis.openRequests,urls:globalThis.browserRequests,reveal:globalThis.revealRequests}));
   assert.equal(await more.locator('svg.lucide-ellipsis-vertical').count(),1);
   await more.press('ArrowDown');
   await until(()=>item('查看源码').evaluate(el=>el===document.activeElement));
   await item('查看源码').press('Escape');
   await until(()=>more.evaluate(el=>el===document.activeElement));
   await more.click();
   const composerInput=host.getByRole('textbox',{name:'给荷马发消息'});
   await composerInput.click();
   await menu.waitFor({state:'hidden'});
   assert.equal(await composerInput.evaluate(el=>el===document.activeElement),true);
   await more.press('ArrowDown');
   await item('查看源码').press('End');
   await item('用默认应用打开').press('Enter');
   await host.getByText('已向系统发送打开请求。',{exact:true}).waitFor();
   assert.deepEqual((await dispatches()).files,[snapshot]);
   await more.click();
   await item('在 Finder 中显示').click();
   await host.getByText('已请求在系统中显示文件。',{exact:true}).waitFor();
   assert.deepEqual((await dispatches()).reveal,[snapshot]);
   await more.click();await menu.waitFor();
   await item('用默认应用打开').evaluate(el=>el.click());
   assert.equal((await dispatches()).files.length,1);
   await rm(localPath);
   await more.click();await item('用默认应用打开').click();
   await host.getByText('找不到本地原件。',{exact:true}).waitFor();
   assert.equal((await dispatches()).files.length,1);
   await closeTab('current.md');
   await host.getByRole('link',{name:'打开本地 HTML',exact:true}).click();
   await (await waitNative('/local/index.html')).getByRole('heading',{name:'合成本地 HTML'}).waitFor();
   await more.click();await item('用默认应用打开').click();
   await until(async()=>(await dispatches()).files.length===2);
   assert.equal((await dispatches()).files[1],await realpath(localHtml));
   await closeTab('本地批注');
   const disguised=join(scratch,'disguised.md');
   await writeFile(disguised,'#!synthetic\n');
   f.app.history.record('desktop-disguised-fixture',f.app.store.meta('mainThread'),`[打开伪装文件](${pathToFileURL(disguised).href})`);
   await host.getByRole('link',{name:'打开伪装文件',exact:true}).click();
   await more.click();await item('用默认应用打开').click();
   await host.getByText('此文件类型暂不支持用默认应用打开。',{exact:true}).waitFor();
   assert.equal((await dispatches()).files.length,2);
   await closeTab('disguised.md');
   const managedBinary=join(f.app.config.runtime,'managed-binary.md');
   await writeFile(managedBinary,Buffer.from([0,1,2,3]));
   f.app.history.record('desktop-managed-binary',f.app.store.meta('mainThread'),`[打开管理目录二进制](${pathToFileURL(managedBinary).href})`);
   await host.getByRole('link',{name:'打开管理目录二进制',exact:true}).click();
   const managedReveal=host.getByRole('button',{name:revealLabel});
   await managedReveal.waitFor();
   await host.getByRole('button',{name:'用默认应用打开',exact:true}).click();
   await host.getByText('已向系统发送打开请求。',{exact:true}).waitFor();
   assert.equal((await dispatches()).files.at(-1),await realpath(managedBinary));
   await electron.evaluate(()=>{globalThis.openRequests.pop();});
   await managedReveal.click();
   await host.getByText('已请求在系统中显示文件。',{exact:true}).waitFor();
   assert.equal((await dispatches()).reveal.at(-1),await realpath(managedBinary));
   await electron.evaluate(()=>{globalThis.revealRequests.pop();});
   await closeTab('managed-binary.md');
   const managed=join(f.app.config.runtime,'managed-preview.html');
   await writeFile(managed,'<meta charset="utf-8"><title>管理目录预览</title><h1>合成管理文件</h1>');
   const managedUrl=pathToFileURL(managed).href;
   const threadId=f.app.store.meta('mainThread');
   f.app.history.record('desktop-managed-html',threadId,`[打开管理文件](${managedUrl})`);
   await host.getByRole('link',{name:'打开管理文件',exact:true}).click();
   const managedPage=await waitNative('/local/index.html');
   await managedPage.getByRole('heading',{name:'合成管理文件'}).waitFor();
   const managedSource=(await host.evaluate(id=>window.homerBrowserPreview.list(id),threadId)).find(page=>page.source.destination===managedUrl);
   assert.ok(managedSource);
   const read=await electron.evaluate((_,page)=>globalThis.preview.execute({owner:page.owner,threadId:page.threadId},'read',{pageId:page.id,document:page.document}),managedSource);
   assert.match(read.content,/合成管理文件/);
   if(process.platform!=='win32'&&process.getuid?.()!==0){
    await chmod(managed,0);
    try{
     await host.getByRole('button',{name:'重新加载',exact:true}).click();
     await host.getByText('本地文件访问受限。',{exact:true}).waitFor();
     await host.screenshot({path:join(out,'managed-html-read-denied.png')});
     await host.getByRole('button',{name:revealLabel}).click();
     await host.getByText('已请求在系统中显示文件。',{exact:true}).waitFor();
     assert.equal((await dispatches()).reveal.at(-1),await realpath(managed));
     await electron.evaluate(()=>{globalThis.revealRequests.pop();});
    }finally{await chmod(managed,0o600);}
   }
   await closeTab(process.platform!=='win32'&&process.getuid?.()!==0?'managed-preview.html':'管理目录预览');
   record('managed HTML supports Agent reads and falls back to reveal after OS read denial');
   record('trusted keyboard and pointer actions revalidate and dispatch the current original, including native local HTML');
   const zip=join(scratch,'资料.zip');
   await writeFile(zip,Buffer.from([80,75,3,4,0]));
   f.app.history.record('desktop-zip-fixture',f.app.store.meta('mainThread'),`[打开本地压缩包](${pathToFileURL(zip).href})`);
   await host.getByRole('link',{name:'打开本地压缩包',exact:true}).click();
   const reveal=host.getByRole('button',{name:revealLabel});
   await reveal.waitFor();
   assert.equal(await more.count(),0);
   assert.equal(await host.locator('#canvas-panel .preview-toolbar').isVisible(),false);
   await host.getByRole('button',{name:'用默认应用打开'}).click();
   assert.equal((await dispatches()).files.at(-1),await realpath(zip));
   assert.equal(await host.getByRole('button',{name:'下载文件'}).count(),0);
   await reveal.press('Enter');
   await host.getByText('已请求在系统中显示文件。',{exact:true}).waitFor();
   assert.deepEqual((await dispatches()).reveal,[snapshot,await realpath(zip)]);
   await host.screenshot({path:join(out,'file-fallback-1280.png')});
   await electron.evaluate(()=>globalThis.testWindow.setContentSize(390,760));
   await until(()=>host.evaluate(()=>innerWidth===390));
   assert.ok((await reveal.boundingBox()).height>=44);
   await host.screenshot({path:join(out,'file-fallback-390.png')});
   await electron.evaluate(()=>globalThis.testWindow.setContentSize(1280,900));
   const replacement=join(scratch,'replacement.zip');
   await writeFile(replacement,Buffer.from([80,75,3,4,1]));
   beforeReveal=()=>rename(replacement,zip);
   await reveal.click();
   await host.getByRole('alert').filter({hasText:/本地文件访问受限|无法读取本地文件/}).waitFor();
   assert.equal((await dispatches()).reveal.length,2);
   beforeReveal=undefined;
   await host.getByRole('link',{name:'打开本地压缩包',exact:true}).click();
   await reveal.waitFor();
   await rm(zip);
   await reveal.click();
   await host.getByRole('alert').filter({hasText:'找不到本地文件'}).waitFor();
   assert.equal(await reveal.count(),0);
   assert.equal((await dispatches()).reveal.length,2);
   await writeFile(zip,Buffer.from([80,75,3,4,0]));
   await host.getByRole('button',{name:'重试读取',exact:true}).click();
   await reveal.waitFor();
   await rm(zip);
   await mkdir(zip);
   await reveal.click();
   await host.getByRole('alert').filter({hasText:'普通文件'}).waitFor();
   assert.equal(await reveal.count(),0);
   assert.equal((await dispatches()).reveal.length,2);
   await closeTab('资料.zip');
   record('local ZIP opens and reveals the current file without a download');

   const deliveredZip=join(f.app.config.workspace,'delivered.zip');
   const deliveredBytes=Buffer.from([80,75,3,4,1,2,3]);
   await writeFile(deliveredZip,deliveredBytes);
   await f.app.message('Emit ZIP','more-zip-fixture');
   await host.getByRole('link',{name:'打开交付压缩包',exact:true}).click();
   const zipOpen=host.getByRole('button',{name:'用默认应用打开',exact:true});
   await zipOpen.waitFor();
   assert.equal(await more.count(),0);
   assert.equal(await host.getByRole('button',{name:'下载文件'}).count(),0);
   assert.equal(await host.locator('#canvas-panel [data-slot="file-download"]').count(),0);
   await zipOpen.click();
   assert.equal((await dispatches()).files.at(-1),await realpath(deliveredZip));
   await rm(deliveredZip);
   await zipOpen.click();
   await host.getByRole('alert').filter({hasText:'找不到本地文件'}).waitFor();
   await closeTab('delivered.zip');
   record('finalized ZIP opens the original and reports its removal');

   const original=join(f.app.config.workspace,'preview-linked.html');
   const delivered='<meta charset="utf-8"><title>附件方案</title><link rel="stylesheet" href="style.css"><a href="child.html">打开相邻 HTML</a>';
   await writeFile(original,delivered);
   await writeFile(join(f.app.config.workspace,'child.html'),'<meta charset="utf-8"><title>附件相邻页</title>');
   await writeFile(join(f.app.config.workspace,'style.css'),'body { background-color: rgb(1, 2, 3); }');
   await f.app.message('Emit Linked HTML','more-html-fixture');
   await host.getByRole('link',{name:'打开附件方案',exact:true}).click();
   const localPage=await waitNative('/local/index.html');
   await localPage.waitForFunction(()=>getComputedStyle(document.body).backgroundColor==='rgb(1, 2, 3)');
   const siblingLink=await localPage.getByRole('link',{name:'打开相邻 HTML'}).boundingBox();
   await localPage.mouse.click(siblingLink.x+siblingLink.width/2,siblingLink.y+siblingLink.height/2);
   await host.getByRole('tab',{name:'附件相邻页',selected:true}).waitFor();
   await more.click();
   await item('在 Finder 中显示').click();
   assert.equal((await dispatches()).reveal.at(-1),await realpath(join(f.app.config.workspace,'child.html')));
   await closeTab('附件相邻页');
   await writeFile(original,delivered.replace('附件方案','改动文件'));
   await host.getByRole('link',{name:'打开附件方案',exact:true}).click();
   await until(()=>localPage.title().then(title=>title==='改动文件'));
   await more.click();
   assert.equal(await item('下载').count(),0);
   await item('用默认应用打开').click();
   assert.equal((await dispatches()).files.at(-1),await realpath(original));
   assert.deepEqual(await readdir(openFilesDirectory),['snapshot-staled']);
   assert.equal(await readFile(join(oldExport,'Preview.md'),'utf8'),'external edits');
   await host.screenshot({path:join(out,'local-html-original.png')});
   const replyId=f.app.store.db.prepare("SELECT replyId FROM conversation_inputs WHERE requestId='more-html-fixture'").get().replyId;
   f.app.history.revokeMessage(f.app.store.meta('mainThread'),replyId);
   const beforeOpen=(await dispatches()).files.length;
   await more.click();await item('用默认应用打开').click();
   await until(async()=>(await dispatches()).files.length===beforeOpen+1);
   assert.equal((await dispatches()).files.at(-1),await realpath(original));
   await closeTab('改动文件');
   record('native HTML and its ordinary links retain the original after message withdrawal');

   const wav=Buffer.alloc(44+16000);
   wav.write('RIFF');wav.writeUInt32LE(wav.length-8,4);wav.write('WAVEfmt ',8);wav.writeUInt32LE(16,16);
   wav.writeUInt16LE(1,20);wav.writeUInt16LE(1,22);wav.writeUInt32LE(8000,24);wav.writeUInt32LE(16000,28);
   wav.writeUInt16LE(2,32);wav.writeUInt16LE(16,34);wav.write('data',36);wav.writeUInt32LE(16000,40);
   const png=Buffer.from(await host.evaluate(()=>document.createElement('canvas').toDataURL('image/png').split(',')[1]),'base64');
   let pdf='%PDF-1.4\n';
   const offsets=[0];
   for(const [index,body] of [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 72 72] /Resources << >> >>',
   ].entries()){
    offsets.push(pdf.length);
    pdf+=`${index+1} 0 obj\n${body}\nendobj\n`;
   }
   const xref=pdf.length;
   pdf+='xref\n0 4\n0000000000 65535 f \n'+offsets.slice(1).map(offset=>String(offset).padStart(10,'0')+' 00000 n \n').join('');
   pdf+=`trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
   const formats=[
    ['check.png',png,'img[src^="blob:"]'],
    ['check.pdf',pdf,'iframe[src$="#toolbar=0"]'],
    ['check.wav',wav,'audio[controlslist="nodownload"]'],
    ['check.patch','--- a/file.txt\n+++ b/file.txt\n@@ -1 +1 @@\n-before\n+after\n','summary'],
   ];
   for(const [name,bytes,selector] of formats){
    const path=join(scratch,name);
    await writeFile(path,bytes);
    f.app.history.record('local-format:'+name,f.app.store.meta('mainThread'),`[${name}](${pathToFileURL(path).href})`);
    await host.getByRole('link',{name,exact:true}).click();
    const panel=host.locator('#canvas-panel');
    await panel.locator(selector).first().waitFor();
    if(name.endsWith('.patch'))await panel.getByText('原始补丁文本',{exact:true}).click();
    assert.equal(await panel.locator('[data-slot="file-download"],a[download]').count(),0,name);
    await more.click();
    assert.equal(await item('下载').count(),0,name);
    await item('用默认应用打开').click();
    assert.equal((await dispatches()).files.at(-1),await realpath(path));
    await closeTab(name);
   }
   const brokenVideo=join(scratch,'不可播放.mp4');
   const container=Buffer.alloc(32);container.write('ftyp',4);
   await writeFile(brokenVideo,container);
   f.app.history.record('local-video-fallback',f.app.store.meta('mainThread'),`[打开不可播放视频](${pathToFileURL(brokenVideo).href})`);
   await host.getByRole('link',{name:'打开不可播放视频',exact:true}).click();
   await host.getByRole('button',{name:'用默认应用打开',exact:true}).click();
   assert.equal((await dispatches()).files.at(-1),await realpath(brokenVideo));
   assert.equal(await host.locator('#canvas-panel [data-slot="file-download"],#canvas-panel a[download]').count(),0);
   await closeTab('不可播放.mp4');
   record('local PNG, PDF, WAV, patch and unplayable MP4 open the original without a download');

   commitSyntheticMessage(f.app,f.app.store.meta('mainThread'),'独立附件',
    [{filename:'received.txt',content:'received bytes'}]);
   await host.getByRole('button',{name:'预览 received.txt',exact:true}).click();
   await more.click();
   assert.equal(await item('用默认应用打开').count(),0);
   const downloaded=join(scratch,'received-download.txt');
   await electron.evaluate((_,path)=>testWindow.webContents.session.once('will-download',(_event,download)=>download.setSavePath(path)),downloaded);
   await item('下载').click();
   await until(async()=>await readFile(downloaded,'utf8').catch(()=>undefined)==='received bytes');
   await host.getByRole('button',{name:'关闭文件：received.txt',exact:true}).click();
   record('an attachment without a local source still downloads its exact bytes');

   await host.getByRole('link',{name:'打开业务网页',exact:true}).click();releaseSlowPage();
   const native=await waitPage(url+'/start');
   const nativeState=()=>electron.evaluate((_,address)=>{
    const view=globalThis.testWindow.contentView.children.find(view=>view.webContents?.getURL()===address);
    return view&&{bounds:view.getBounds(),visible:view.getVisible()};
   },native.url());
   for(const width of [1280,390]){
    await electron.evaluate((_,width)=>globalThis.testWindow.setContentSize(width,840),width);
    await until(()=>host.evaluate(width=>innerWidth===width,width));
    const viewport=host.locator('.browser-preview-viewport');
    await until(async()=>Math.abs((await nativeState()).bounds.y-(await viewport.boundingBox()).y)<=1);
    const base=(await nativeState()).bounds;
    await more.press('ArrowDown');await menu.waitFor();
    await until(async()=>{
     const {visible,bounds}=await nativeState(),box=await menu.boundingBox();
     return visible&&bounds.y>=box.y+box.height-1&&bounds.y>base.y;
    });
    const box=await menu.boundingBox();
    assert.ok(box.x>=0&&box.x+box.width<=width);
    await host.screenshot({path:join(out,'web-menu-'+width+'.png')});
    await item('在默认浏览器中打开').press('Escape');
    await menu.waitFor({state:'hidden'});
    await until(async()=>await more.evaluate(el=>el===document.activeElement)&&(await nativeState()).bounds.y===base.y);
   }
   await more.click();await menu.waitFor();
   await item('在默认浏览器中打开').press('Tab');
   await menu.waitFor({state:'hidden'});
   await more.click();await menu.waitFor();
   await native.mouse.click(12,32);
   await menu.waitFor({state:'hidden',timeout:3000});
   const target=url+'/next?x=%2F&y=2#part';
   await more.click();await menu.waitFor();
   await native.evaluate(address=>history.pushState({},'',address),target);
   await menu.waitFor({state:'hidden'});
   await more.click();await item('在默认浏览器中打开').click();
   await until(async()=>(await dispatches()).urls.length===1);
   assert.deepEqual((await dispatches()).urls,[target]);
   await electron.evaluate(()=>globalThis.testWindow.setContentSize(1280,840));
   await more.click();await menu.waitFor();
   await host.getByRole('button',{name:'定时任务',exact:true}).click();
   await host.getByRole('tab',{name:'定时任务',selected:true}).waitFor();
   assert.equal(await more.count(),0);
   record('wide and narrow native views yield actual space, Escape restores focus, original URL survives navigation');
   assert.deepEqual(errors,[]);
   await electron.close();const exit=await electronExit;assert.deepEqual(exit,{code:0,signal:null});
   clearTimeout(watchdog);electronClosed=true;
   await writeFile(join(out,'more-report.json'),JSON.stringify({checks,errors,exit,watchdog:false},null,2));
   return;
  }
  async function waitNative(suffix){
   let view;await until(()=>!!(view=electron.context().pages().find(page=>page.url().endsWith(suffix))));return view;
  }
  if(linesOnly){
   const panel=host.locator('#canvas-panel'),body=panel.locator('[data-slot=canvas-split-body]');
   const target=body.locator('[data-preview-source-target]');
   async function located(text,tag,count=1){
    await host.waitForFunction(({text,tag,count})=>{
     const body=document.querySelector('#canvas-panel [data-slot=canvas-split-body]');
     const target=body?.querySelector('[data-preview-source-target]');
     if(!target||target.tagName!==tag||!target.textContent.includes(text))return false;
     const box=target.getBoundingClientRect(),view=body.getBoundingClientRect();
     return box.top>=view.top && box.top<view.bottom && body.querySelectorAll('[data-preview-source-target]').length===count;
    },{text,tag,count},{timeout:3500});
   }
   const open=host.getByRole('link',{name:'打开第 37 行',exact:true});
   await open.click();
   await panel.getByText('源文件第 37 行',{exact:true}).waitFor({timeout:3500});
   await located('工具能力、权限与协作机制','P');
   await host.screenshot({path:join(out,'markdown-wide.png')});
   const tabCount=await panel.getByRole('tab').count();
   await body.evaluate(node=>node.scrollTop=0);
   const reread=host.waitForResponse(response=>new URL(response.url()).pathname==='/api/preview/message-file');
   await open.focus();await open.press('Enter');
   assert.equal((await reread).status(),200);
   await located('工具能力、权限与协作机制','P');
   assert.equal(await panel.getByRole('tab').count(),tabCount);
   await electron.evaluate(()=>testWindow.setContentSize(760,800));
   await panel.getByRole('button',{name:'收起预览',exact:true}).click();
   await open.focus();await open.press('Enter');
   await located('工具能力、权限与协作机制','P');
   await host.screenshot({path:join(out,'markdown-narrow.png')});
   async function openOther(name){
    await panel.getByRole('button',{name:'收起预览',exact:true}).click();
    await host.getByRole('link',{name,exact:true}).click();
   }
   for(const [width,name,label] of [[1280,'打开源码行','139'],[760,'打开源码范围','139–141']]){
    await electron.evaluate((_,width)=>testWindow.setContentSize(width,800),width);
    await openOther(name);
    await panel.getByText(`源文件第 ${label} 行`,{exact:true}).waitFor();
    await located('跨行 <>& 检查','MARK');
    const source=body.locator('pre[data-preview-text]');
    assert.equal(await source.textContent(),codeSource);
    assert.equal(await target.textContent(),width===760?codeTarget:'\t跨行 <>& 检查');
    assert.equal(await target.locator('.hljs-comment').count(),1);
    assert.equal(await target.locator('.hljs-comment').textContent(),width===760?'\t跨行 <>& 检查\r\n*/':'\t跨行 <>& 检查');
    assert.equal(await source.locator('.hljs-keyword').textContent(),'const');
    assert.equal(await source.locator('.hljs-string').textContent(),codeString);
    assert.equal(await source.locator('.hljs-string .hljs-subst').textContent(),'${1}');
    assert.ok(await source.locator('.hljs-comment').filter({hasText:wrappedLine.trim()}).evaluate(element=>element.getClientRects().length>1));
    assert.equal(await source.evaluate(element=>{const range=document.createRange();range.selectNodeContents(element);return range.toString();}),codeSource);
    assert.ok(await target.evaluate(mark=>{
     const luminance=color=>color.match(/\d+/g).slice(0,3).map(Number).map(value=>value/255)
      .map(value=>value<=0.04045?value/12.92:((value+0.055)/1.055)**2.4)
      .reduce((sum,value,index)=>sum+value*[0.2126,0.7152,0.0722][index],0);
     const background=luminance(getComputedStyle(mark).backgroundColor);
     return [...mark.querySelectorAll('span')].every(span=>(background+0.05)/(luminance(getComputedStyle(span).color)+0.05)>=4.5);
    }));
    await host.screenshot({path:join(out,`syntax-${width}.png`)});
   }
   const selectedCode='const value = '+codeString;
   assert.equal(await target.evaluate(mark=>{
    const range=document.createRange();
    const start=mark.querySelector('.hljs-keyword').firstChild,end=mark.querySelector('.hljs-string').lastChild;
    range.setStart(start,0);range.setEnd(end,end.length);
    const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
    return range.toString();
   }),selectedCode);
   await host.locator('[data-slot=selection-toolbar-quote]').click();
   await host.getByRole('textbox',{name:/文件批注/}).fill('保留跨语法标记的源码选区');
   await host.getByRole('button',{name:'保存',exact:true}).click();
   await host.locator('.composer-area .annotation-chip').filter({hasText:'保留跨语法标记的源码选区'}).waitFor();
   await host.waitForFunction(code=>[...CSS.highlights.values()].some(highlight=>[...highlight].some(range=>range.toString()===code)),selectedCode);
   assert.equal(await panel.locator('[data-slot=file-download]').count(),0);
   let opened=performance.now();
   await openOther('打开高密度源码');
   await located('const dense = 1;','MARK');
   const denseOpenMs=Math.round(performance.now()-opened);
   assert.equal(await body.locator('pre').textContent(),denseSource);
   assert.equal(await body.locator('pre span').count(),0);
   opened=performance.now();
   await openOther('打开长源码');
   await located('const large = 1;','MARK');
   const largeOpenMs=Math.round(performance.now()-opened);
   assert.equal(await body.locator('pre').textContent(),largeSource.repeat(120)+'const large = 1;');
   assert.equal(await body.locator('pre span').count(),0);
   record('TypeScript retains mixed line endings and cross-line tokens at 1280/760px, preserves annotation offsets, and falls back on dense and large files with their targets intact',{denseOpenMs,largeOpenMs});
   await openOther('打开跨段范围');
   await panel.getByText('源文件第 35–37 行',{exact:true}).waitFor({timeout:3500});
   await located('前一项','P',2);
   assert.match(await target.first().textContent(),/前一项/);
   assert.match(await target.last().textContent(),/工具能力/);
   await host.screenshot({path:join(out,'range-narrow.png')});
   await choosePreviewAction(host,'查看源码');
   await located('7. 前一项\n\n8. **工具能力','MARK');
   assert.match(await target.textContent(),/^7\. 前一项[\s\S]*隐性业务限制。$/);
   await openOther('打开列表范围');
   await located('父项','SPAN',2);
   assert.match(await target.last().textContent(),/子项甲/);
   assert.doesNotMatch(await target.allTextContents().then(values=>values.join(' ')),/子项乙/);
   await openOther('打开表格与代码范围');
   await located('数据','TR',2);
   assert.match(await target.last().textContent(),/const value = 1/);
   await openOther('打开公式段落');
   await located('公式正文','P');
   await openOther('打开显示公式');
   await located('x','SPAN');
   await openOther('打开项内范围');
   await located('项内标题','H2',2);
   assert.match(await target.last().textContent(),/项内尾段/);
   await openOther('打开越界范围');
   await panel.getByText('第 9–30 行超出范围（共 23 行）',{exact:true}).waitFor();
   assert.equal(await target.count(),0);
   await openOther('打开空行');
   await located('','MARK');
   await panel.getByText('源文件第 36 行',{exact:true}).waitFor({timeout:3500});
   assert.equal(await target.textContent(),'');
   await openOther('打开文本末行');
   await located('目标文本','MARK');
   assert.equal(await body.locator('pre').evaluate(node=>node.childElementCount),1);
   assert.equal(await body.locator('pre').textContent(),'A\r\n'.repeat(2000)+'目标文本');
   const fileRoute='**/api/preview/message-file';
   let release,entered;
   const hold=new Promise(resolve=>{release=resolve;});
   const seen=new Promise(resolve=>{entered=resolve;});
   const delay=async route=>{
    if(route.request().postDataJSON()?.destination?.endsWith(':2001')){entered();await hold;}
    await route.continue().catch(()=>{});
   };
   await host.route(fileRoute,delay);
   try{
    await openOther('打开文本末行');
    await seen;
    await panel.getByRole('tab',{name:'source.md:35-37',exact:true}).click();
    await located('前一项','P',2);
    release();await host.unroute(fileRoute,delay);
    await located('前一项','P',2);
   }finally{release();await host.unroute(fileRoute,delay);}
   await openOther('打开 HTML 源码');
   await located('<h1>页面原样</h1>','MARK');
   await choosePreviewAction(host,'查看页面');
   await until(()=>electron.context().pages().some(page=>page.url().startsWith('homer-preview:')));
   const page=electron.context().pages().find(page=>page.url().startsWith('homer-preview:'));
   await page.getByRole('heading',{name:'页面原样',exact:true}).waitFor();
   const htmlSource=panel.getByRole('tab',{name:'local.html:4',exact:true});
   await htmlSource.click();
   await located('<h1>页面原样</h1>','MARK');
   record('real link clicks locate Markdown, plain text and HTML at desktop and narrow widths, highlight ranges across blocks, repeat in the existing tab and preserve source text');
   assert.deepEqual(errors,[]);
   await electron.close();
   const exit=await electronExit;assert.deepEqual(exit,{code:0,signal:null});
   clearTimeout(watchdog);electronClosed=true;
   await writeFile(join(out,'line-report.json'),JSON.stringify({checks,errors,exit,watchdog:false},null,2));
   return;
  }
  if(linksOnly){
   await host.getByRole('link',{name:'交互 Demo',exact:true}).click();
   await host.getByRole('tab',{name:'本地 Demo',exact:true,selected:true}).waitFor();
   await host.getByRole('button',{name:'关闭本地 Demo',exact:true}).click();
   await host.getByRole('button',{name:'关闭current.md',exact:true}).click();
   await host.getByRole('link',{name:'打开附有 Demo 的方案',exact:true}).click();
   if(process.platform!=='win32'&&process.getuid?.()!==0){
    await chmod(demoPath,0);
    try{
     await host.getByRole('link',{name:'交互 Demo',exact:true}).click();
     await host.getByText('本地文件访问受限。',{exact:true}).waitFor();
     await host.getByRole('button',{name:revealLabel}).click();
     await host.getByText('已请求在系统中显示文件。',{exact:true}).waitFor();
     assert.equal(await electron.evaluate(()=>globalThis.revealRequests.at(-1)),await realpath(demoPath));
     await host.getByRole('button',{name:'关闭demo.html',exact:true}).click();
    }finally{await chmod(demoPath,0o600);}
    record('an unreadable linked original reports the OS error and remains locatable');
   }
   await host.getByRole('link',{name:'交互 Demo',exact:true}).click();
   await host.getByRole('tab',{name:'本地 Demo',exact:true,selected:true}).waitFor();
   let demoPage;await until(()=>!!(demoPage=electron.context().pages().find(page=>page.url().endsWith('/local/index.html'))));
   await demoPage.getByRole('heading',{name:'交互页面'}).waitFor();
   const websiteLink=await demoPage.getByRole('link',{name:'打开外部网页',exact:true}).boundingBox();
   await demoPage.mouse.click(websiteLink.x+websiteLink.width/2,websiteLink.y+websiteLink.height/2);
   await host.getByRole('tab',{name:'链接来源页',exact:true,selected:true}).waitFor();
   await host.getByRole('button',{name:'关闭链接来源页',exact:true}).click();
   await host.getByRole('tab',{name:'本地 Demo',exact:true,selected:true}).waitFor();
   await host.getByRole('button',{name:'关闭本地 Demo',exact:true}).click();
   await host.getByRole('tab',{name:'current.md',exact:true,selected:true}).waitFor();
   await host.getByRole('button',{name:'关闭current.md',exact:true}).click();
   record('an explicit relative Markdown link opens the demo with or without a source record');
   await host.getByRole('link',{name:'打开链接来源页',exact:true}).click();
   const selected=(name)=>host.getByRole('tab',{name,exact:true,selected:true}).waitFor();
   const close=(name)=>host.getByRole('button',{name:'关闭'+name,exact:true}).click();
   await selected('链接来源页');
   let linkSource;await until(()=>!!(linkSource=electron.context().pages().find(page=>page.url()===url+'/link-source')));
   await host.evaluate(()=>{
    const status=document.querySelector('.canvas-tabs > [role=status]');
    window.tabNotices=[];
    new MutationObserver(()=>window.tabNotices.push(status.textContent)).observe(status,{childList:true});
   });
   const notices=()=>host.evaluate(()=>window.tabNotices);
   await linkSource.getByRole('link',{name:'打开新页',exact:true}).press('Enter');
   await selected('新页目标');
   assert.deepEqual(await notices(),['已新建第 2 个标签']);
   await close('新页目标');await selected('链接来源页');
   await linkSource.getByRole('link',{name:'当前页跳转',exact:true}).click();
   await selected('新页目标');
   await host.getByRole('button',{name:'后退',exact:true}).click();
   await selected('链接来源页');
   assert.equal((await notices()).length,1);
   await linkSource.evaluate(()=>{window.open('/script-popup');});
   await host.getByRole('tab',{name:'脚本新页',exact:true,selected:false}).waitFor();
   await selected('链接来源页');
   assert.deepEqual(await notices(),['已新建第 2 个标签','已新建第 2 个标签']);
   await close('脚本新页');
   const current=await host.evaluate(async threadId=>(await window.homerBrowserPreview.list(threadId)).find(page=>page.title==='链接来源页'),f.app.store.meta('mainThread'));
   const actor={threadId:current.threadId,owner:current.owner,requestId:'link-probe',turnId:'link-turn'};
   const execute=(action,input)=>electron.evaluate((_,value)=>globalThis.preview.execute(value.actor,value.action,value.input),{actor,action,input:{access:{requestId:actor.requestId},...input}});
   await execute('read',{pageId:current.id,access:{url:current.url,requestId:actor.requestId,directReference:true}});
   await execute('act',{pageId:current.id,document:current.document,action:'click',selector:'a[target="_blank"]'});
   await host.getByRole('tab',{name:'新页目标',exact:true,selected:false}).waitFor();
   await selected('链接来源页');
   await execute('show',{pageId:current.id,control:'release'});
   assert.equal((await notices()).length,2,'Agent popup does not trigger user feedback');
   await close('新页目标');await close('链接来源页');
   await host.getByRole('link',{name:'打开附有 Demo 的方案',exact:true}).click();
   let requestSeen,continueRequest;
   const waiting=new Promise(resolve=>{requestSeen=resolve;}),continueLink=new Promise(resolve=>{continueRequest=resolve;});
   const holdLink=async route=>{requestSeen();await continueLink;await route.continue();};
   await host.route('**/api/preview/open',holdLink);
   try{
    await host.getByRole('link',{name:'交互 Demo',exact:true}).click();
    await waiting;
    await close('current.md');
    await host.getByRole('link',{name:'打开本地文档',exact:true}).click();
    continueRequest();
    await host.getByRole('tab',{name:'本地 Demo',exact:true,selected:false}).waitFor();
    await selected('current.md');
    await close('本地 Demo');await close('current.md');
   }finally{continueRequest();await host.unroute('**/api/preview/open',holdLink);}
   await writeFile(join(f.app.config.workspace,'preview-linked.html'),'<meta charset="utf-8"><title>附件方案</title><a href="子页%20%23.html">打开相邻 HTML</a>');
   await writeFile(join(f.app.config.workspace,'子页 #.html'),'<meta charset="utf-8"><title>附件相邻页</title><h1>读取匹配的相邻文件</h1>');
   await f.app.message('Emit Linked HTML','linked-html-fixture');
   await host.getByRole('link',{name:'打开附件方案',exact:true}).click();
   await selected('附件方案');
   let linkedAttachment;await until(()=>!!(linkedAttachment=electron.context().pages().find(page=>page.url().endsWith('/local/index.html'))));
   const siblingLink=await linkedAttachment.getByRole('link',{name:'打开相邻 HTML',exact:true}).boundingBox();
   await linkedAttachment.mouse.click(siblingLink.x+siblingLink.width/2,siblingLink.y+siblingLink.height/2);
   await selected('附件相邻页');
   const siblingTarget=await host.evaluate(async threadId=>(await window.homerBrowserPreview.list(threadId)).find(page=>page.title==='附件相邻页'),f.app.store.meta('mainThread'));
   const sibling=await waitPage(siblingTarget.url);
   await sibling.getByRole('heading',{name:'读取匹配的相邻文件',exact:true}).waitFor();
   await close('附件相邻页');await selected('附件方案');
   await close('附件方案');
   record('native user link selects a Preview tab while script and Agent popups stay in background; Chromium keeps same-page history and late results stay in background');
   const threadId=f.app.store.meta('mainThread'),requestId='isolated-uploaded-html';
   const plainTarget=join(scratch,'unregistered-target.html');
   await writeFile(plainTarget,'<title>普通原件目标</title><h1>固定附件中的独立原件</h1>');
   const sample='<title>上传的 HTML</title><p>原件预览</p><a href="'+pathToFileURL(plainTarget).href+'">打开固定附件中的普通原件</a><script>document.body.dataset.ready="yes";try{localStorage.secret}catch(e){document.body.dataset.storage=e.name}</script>';
   const attachment=await f.app.uploadAttachment({threadId,requestId,uploadId:'uploaded-html',filename:'uploaded.html',data:Buffer.from(sample).toString('base64')});
   f.app.submitMessage({requestId,text:'打开合成 HTML 附件',attachments:[attachment]});
   await f.app.idle();
   await host.getByRole('button',{name:'预览 uploaded.html',exact:true}).click();
   await selected('上传的 HTML');
   let uploadedPage;await until(()=>!!(uploadedPage=electron.context().pages().find(page=>page.url().endsWith('/attachment/index.html'))));
   assert.deepEqual(await uploadedPage.locator('body').evaluate(body=>[body.dataset.ready,body.dataset.storage]),['yes','SecurityError']);
   assert.equal(await electron.evaluate(({session,webContents},url)=>webContents.getAllWebContents().find(contents=>contents.getURL()===url).session===session.fromPartition('homer-local-preview'),uploadedPage.url()),true);
   const listed=await host.evaluate(async id=>(await window.homerBrowserPreview.list(id)).find(page=>page.title==='上传的 HTML'),threadId);
   await assert.rejects(()=>electron.evaluate((_,args)=>globalThis.preview.execute(args.actor,'navigate',args.input),{
    actor:{threadId:listed.threadId,owner:listed.owner,turnId:'unread-local-navigation'},input:{pageId:listed.id,document:listed.document,url}
   }),/preview_read_required/);
   await uploadedPage.screenshot({path:join(out,'isolated-uploaded-html.png')});
   const fixedLink=await uploadedPage.getByRole('link',{name:'打开固定附件中的普通原件'}).boundingBox();
   await uploadedPage.mouse.click(fixedLink.x+fixedLink.width/2,fixedLink.y+fixedLink.height/2);
   await selected('普通原件目标');
   const target=await host.evaluate(async id=>(await window.homerBrowserPreview.list(id)).find(page=>page.title==='普通原件目标'),threadId);
   await (await waitPage(target.url)).getByRole('heading',{name:'固定附件中的独立原件',exact:true}).waitFor();
   await close('普通原件目标');await selected('上传的 HTML');
   await close('上传的 HTML');
   record('uploaded HTML keeps an opaque origin and can open an explicit ordinary target');

   const local=join(f.app.config.workspace,'dropped.txt');
   await writeFile(local,'original desktop file');
   await host.evaluate(()=>{const input=document.createElement('input');input.type='file';input.id='synthetic-drop-file';document.body.append(input);});
   await host.locator('#synthetic-drop-file').setInputFiles(local);
   const [selectedOriginal]=await host.evaluate(scope=>window.homerDesktopFiles.drop([...document.querySelector('#synthetic-drop-file').files],scope),{threadId,requestId:'desktop-drop'});
   assert.equal(selectedOriginal.filename,'dropped.txt');
   assert.equal(f.app.media.originalPath(selectedOriginal),local);
   await host.locator('#synthetic-drop-file').evaluate(input=>input.remove());
   const archive=Buffer.from([80,75,3,4,0,1]);
   const fixed=await f.app.uploadAttachment({threadId,requestId:'desktop-drop',uploadId:'fixed-zip',filename:'fixed.zip',data:archive.toString('base64')});
   f.app.submitMessage({requestId:'desktop-drop',text:'查看文件',attachments:[selectedOriginal,fixed]});
   await f.app.idle();
   const card=name=>host.getByRole('button',{name:'预览 '+name,exact:true});
   const panel=host.locator('#canvas-panel');
   await card('dropped.txt').press('Enter');
   await panel.getByText('original desktop file',{exact:true}).waitFor();
   await close('dropped.txt');
   await writeFile(local,'changed desktop file');
   await card('dropped.txt').press('Space');
   await panel.getByText('changed desktop file',{exact:true}).waitFor();
   await close('dropped.txt');
   await card('fixed.zip').click();
   await panel.getByText('此文件暂不支持预览。',{exact:true}).waitFor();
   const saved=join(scratch,'downloaded.zip');
   await electron.evaluate((_,path)=>testWindow.webContents.session.once('will-download',(_event,download)=>download.setSavePath(path)),saved);
   await panel.getByRole('button',{name:'下载文件',exact:true}).click();
   await until(async()=>archive.equals(await readFile(saved).catch(()=>Buffer.alloc(0))));
   record('file cards reopen the current original and offer exact fixed ZIP bytes in Preview');
   record('real native-backed File survives the trusted drop bridge without upload');
   assert.deepEqual(errors,[]);
   await electron.close();
   assert.deepEqual(await electronExit,{code:0,signal:null});
   clearTimeout(watchdog);electronClosed=true;
   return;
  }
  await host.getByRole('button',{name:'关闭current.md',exact:true}).click();
  record('desktop local file link renders current bytes');
  const localImage=join(scratch,'local.png');
  const png=async(color)=>Buffer.from(await host.evaluate(color=>{
   const canvas=document.createElement('canvas');canvas.width=240;canvas.height=180;
   const ctx=canvas.getContext('2d');ctx.fillStyle=color;ctx.fillRect(0,0,240,180);
   return canvas.toDataURL('image/png').split(',')[1];
  },color),'base64');
  await writeFile(localImage,await png('blue'));
  f.app.history.record('desktop-image-fixture',f.app.store.meta('mainThread'),`[打开本地图片](${pathToFileURL(localImage).href})`);
  await host.getByRole('link',{name:'打开本地图片',exact:true}).click();
  async function noteLocalImage(note,x=20){
   await host.locator('.image-annotation-toggle').click();
   const box=await host.locator('.image-annotation img').boundingBox();
   await host.mouse.move(box.x+x,box.y+20);await host.mouse.down();
   await host.mouse.move(box.x+x+80,box.y+90,{steps:6});await host.mouse.up();
   await host.locator('.image-annotation textarea').fill(note);
   await host.locator('.image-annotation button[type="submit"]').click();
   await host.locator('.annotation-chip').filter({hasText:note}).waitFor();
  }
  await noteLocalImage('测试本地图片批注');
  await noteLocalImage('同一张本地图片的第二条批注',120);
  await host.locator('.composer-area button[type="submit"]').click();
  await until(()=>f.inputs.some(text=>text.includes('测试本地图片批注')&&text.includes('批注时所见')));
  await host.getByRole('button',{name:'关闭local.png',exact:true}).click();
  const reopenImage=host.locator('.image-reference').filter({hasText:'测试本地图片批注'}).getByRole('button',{name:'定位第 1 条批注',exact:true});
  await reopenImage.click();await host.locator('.image-region-number').first().waitFor();
  const highlight=host.locator('.image-history-highlight');
  await highlight.waitFor();
  const firstHighlight=await highlight.getAttribute('data-annotation-id');
  const second=f.app.history.list(f.app.store.meta('mainThread')).find(m=>m.resourceReferences?.some(ref=>ref.kind==='image'&&ref.annotations?.some(note=>note.comment==='同一张本地图片的第二条批注')));
  const secondId=second?.resourceReferences?.find(ref=>ref.kind==='image')?.annotations?.[1]?.id;
  assert(secondId&&secondId!==firstHighlight);
  await host.locator('.image-reference').filter({hasText:'同一张本地图片的第二条批注'}).getByRole('button',{name:'定位第 2 条批注',exact:true}).click();
  await host.locator('.image-history-highlight[data-annotation-id='+JSON.stringify(secondId)+']').waitFor();
  assert.equal(await host.locator('.image-annotation.is-annotating').count(),0);
  await host.getByRole('button',{name:'关闭local.png',exact:true}).click();
  await host.getByRole('link',{name:'打开本地图片',exact:true}).click();
  await noteLocalImage('当前草稿标框',100);
  await host.getByRole('button',{name:'关闭local.png',exact:true}).click();
  const db=f.app.store.db;
  const history=db.prepare('SELECT quote FROM conversation_messages WHERE id=?').get(second.id).quote;
  const {annotations:[firstRegion],...image}=second.resourceReferences.find(ref=>ref.kind==='image');
  db.prepare('UPDATE conversation_messages SET quote=? WHERE id=?').run(JSON.stringify({resourceReferences:[{...image,region:firstRegion.region,comment:'旧单框历史批注'}]}),second.id);
  await host.reload();
  const draftBox=host.locator('.composer-context .annotation-chip').filter({hasText:'当前草稿标框'});
  await draftBox.waitFor();
  await host.locator('.image-reference').filter({hasText:'旧单框历史批注'}).locator('button.message-image-action').click();
  await host.locator('.image-history-highlight[data-annotation-id="legacy"]').waitFor();
  assert.equal(await host.locator('.image-region-number').count(),1);
  assert.match(await host.locator('.image-region-number').getAttribute('title'),/旧单框历史批注/);
  await host.getByRole('button',{name:'关闭local.png',exact:true}).click();
  await draftBox.locator('.annotation-chip-remove').click();
  await draftBox.waitFor({state:'detached'});
  db.prepare('UPDATE conversation_messages SET quote=? WHERE id=?').run(history,second.id);
  await host.reload();
  record('legacy single-region history opens its own read-only frame while a current draft exists');
  await writeFile(localImage,await png('red'));
  await reopenImage.click();
  await host.getByText('当前预览无法准确定位这条批注，原摘录与备注已保留。').waitFor();
  assert.equal(await host.locator('.image-region-number').count(),0);
  await host.getByRole('button',{name:'关闭local.png',exact:true}).click();
  record('local PNG draws, sends and reopens without restoring the old box on a same-size replacement');
  await host.getByRole('link',{name:'打开本地图片',exact:true}).click();
  await noteLocalImage('测试本地图片批注只保留备注');
  await writeFile(localImage,await png('green'));
  await host.locator('.composer-area button[type="submit"]').click();
  await host.getByRole('button',{name:'只保留本地图片批注备注',exact:true}).click();
  await host.locator('.composer-area button[type="submit"]').click();
  await until(()=>f.inputs.includes('测试本地图片批注只保留备注'));
  await host.getByRole('button',{name:'关闭local.png',exact:true}).click();
  await truncate(localImage,8*1024*1024+1);
  await host.getByRole('link',{name:'打开本地图片',exact:true}).click();
  await host.getByText('图片超过草稿附件的 8 MiB 上限，可预览。',{exact:true}).waitFor();
  assert.equal(await host.locator('.image-annotation-toggle').count(),0);
  await host.getByRole('button',{name:'关闭local.png',exact:true}).click();
  record('local PNG replacement keeps the draft and can send only its note; oversized files still preview');
  await writeFile(localImage,await png('green'));
  await host.getByRole('link',{name:'打开本地图片',exact:true}).click();
  await noteLocalImage('从输入区删除本地图批注');
  const draftImage=host.locator('.context-attachment-item').filter({hasText:'local.png'});
  await draftImage.waitFor();
  await host.getByRole('button',{name:/删除 local\.png 的批注/}).click();
  await draftImage.waitFor({state:'detached'});
  await host.getByRole('button',{name:'关闭local.png',exact:true}).click();
  await host.getByRole('link',{name:'打开本地图片',exact:true}).click();
  await noteLocalImage('从 Preview 删除本地图批注');
  await host.getByRole('button',{name:/打开 local\.png 的批注 .*从 Preview 删除本地图批注/}).click();
  await host.getByRole('button',{name:'删除此批注',exact:true}).click();
  await draftImage.waitFor({state:'detached'});
  await host.getByRole('button',{name:'关闭local.png',exact:true}).click();
  record('deleting the final local image annotation removes its draft attachment from both entry points');

  await host.getByRole('link',{name:'打开本地 HTML',exact:true}).click();
  let localPage;
  await until(()=>!!(localPage=electron.context().pages().find(page=>page.url().endsWith('/local/index.html'))));
  await localPage.getByRole('heading',{name:'合成本地 HTML'}).waitFor();
  const localSessionIsSeparate=await electron.evaluate(({webContents,session})=>{
   const local=webContents.getAllWebContents().find(view=>view.getURL().endsWith('/local/index.html'));
   return local?.session===session.fromPartition('homer-local-preview')&&local.session!==session.fromPartition('persist:homer-preview');
  });
  assert.equal(localSessionIsSeparate,true);
  await host.getByRole('button',{name:'批注',exact:true}).click();
  await host.waitForFunction(()=>document.querySelector('.preview-annotation-button')?.getAttribute('aria-busy')==='false');
  await localPage.locator('#local-heading').evaluate(element=>element.click());
  assert.equal(await localPage.getByRole('textbox',{name:'网页元素批注'}).count(),0);
  await localPage.locator('#local-heading').click();
  await localPage.getByRole('textbox',{name:'网页元素批注'}).fill('核对本地 HTML 的标题');
  await localPage.getByRole('button',{name:'保存',exact:true}).click();
  const htmlDraft=host.locator('.annotation-chip').filter({hasText:'核对本地 HTML 的标题'});
  await htmlDraft.waitFor();
  await host.getByRole('button',{name:'关闭本地批注',exact:true}).click();
  await htmlDraft.locator('.annotation-chip-open').click();
  await until(()=>!!(localPage=electron.context().pages().find(page=>page.url().endsWith('/local/index.html'))));
  await localPage.locator('.annotation-outline').waitFor();
  await host.locator('.composer-area button[type="submit"]').click();
  await until(()=>f.inputs.some(input=>input.includes('核对本地 HTML 的标题')&&input.includes('desktop-html-fixture')));
  await host.getByRole('button',{name:'关闭本地批注',exact:true}).click();
  const htmlHistory=host.locator('.user-message-bubble .web-annotation-reference').filter({hasText:'核对本地 HTML 的标题'});
  assert.equal(await htmlHistory.locator('.web-annotation-title').textContent(),'本地批注');
  assert.equal(await htmlHistory.locator('.web-annotation-element').textContent(),'合成本地 HTML');
  await htmlHistory.getByText('核对本地 HTML 的标题',{exact:true}).waitFor();
  const openHistoryHtml=htmlHistory.getByRole('button',{name:'本地批注',exact:true});
  await openHistoryHtml.click();
  await until(()=>!!(localPage=electron.context().pages().find(page=>page.url().endsWith('/local/index.html'))));
  assert.equal(await localPage.locator('.annotation-outline').count(),0);
  await host.locator('.conversation-header').getByRole('button',{name:'定时任务',exact:true}).click();
  await host.getByRole('tab',{name:'定时任务',exact:true}).waitFor();
  await electron.evaluate(()=>testWindow.setContentSize(650,900));
  await host.waitForFunction(()=>document.querySelector('#canvas-panel')?.getAttribute('role')==='dialog');
  await host.getByRole('tab',{name:'本地批注',exact:true}).click();
  await host.getByRole('button',{name:'收起预览',exact:true}).click();
  await host.waitForFunction(()=>document.activeElement?.matches('.annotation-source-action')&&document.activeElement.textContent==='本地批注');
  await electron.evaluate(()=>testWindow.setContentSize(1200,900));
  await host.waitForFunction(()=>innerWidth===1200);
  const allowedHistoryOpen=host.waitForResponse(response=>new URL(response.url()).pathname==='/api/preview/open');
  await openHistoryHtml.click();
  assert.equal((await allowedHistoryOpen).ok(),true);
  record('historical webpage title recovers focus after switching back to its narrow Preview tab');
  assert(f.app.history.revokeMessage(f.app.store.meta('mainThread'),'desktop-html-fixture'));
  const deniedHistoryOpen=host.waitForResponse(response=>new URL(response.url()).pathname==='/api/preview/open');
  await openHistoryHtml.click();
  assert.equal((await deniedHistoryOpen).ok(),false);
  await host.getByRole('button',{name:'关闭本地批注',exact:true}).click();
  await host.getByRole('button',{name:'关闭定时任务',exact:true}).click();
  record('historical HTML title opens without selecting a note and revalidates an already-open source after revocation');
  const noteBlock='第二处前文。'.repeat(8)+'重复文字。'+'第二处后文。'.repeat(8);
  await writeFile(localPath,'# 合成本地原文\n\n第一处重复文字。\n\n'+noteBlock);
  await host.getByRole('link',{name:'打开本地文档',exact:true}).click();
  await host.getByText(noteBlock,{exact:true}).evaluate(element=>{
   const value='重复文字。',at=element.textContent.indexOf(value),range=document.createRange();
   range.setStart(element.firstChild,at);range.setEnd(element.firstChild,at+value.length);
   getSelection().removeAllRanges();getSelection().addRange(range);
   document.dispatchEvent(new Event('selectionchange'));
  });
  await host.locator('[data-slot=selection-toolbar-quote]').click();
  await host.getByRole('textbox',{name:'文件批注 · current.md'}).fill('核对第二处本地文本');
  await host.getByRole('button',{name:'保存',exact:true}).click();
  await host.locator('.composer-area .annotation-chip').filter({hasText:'核对第二处本地文本'}).waitFor();
  await host.locator('.composer-area button[type="submit"]').click();
  await until(()=>f.inputs.some(input=>input.includes('核对第二处本地文本')&&input.includes('批注时所见')));
  await host.getByRole('button',{name:'关闭current.md',exact:true}).click();
  const historicalText=host.locator('.preview-reference').filter({hasText:'核对第二处本地文本'}).getByRole('button',{name:'重复文字。',exact:true});
  await writeFile(localPath,'# 新增标题\n\n'+noteBlock);
  await historicalText.click();
  await host.waitForFunction(()=>[...CSS.highlights.values()].some(highlight=>[...highlight].some(range=>range.toString()==='重复文字。')));
  await host.getByRole('button',{name:'关闭current.md',exact:true}).click();
  await writeFile(localPath,noteBlock+'\n\n'+noteBlock);
  await historicalText.click();
  await host.getByText('原文暂无法准确定位；摘录与批注已保留。',{exact:true}).waitFor();
  await host.getByRole('button',{name:'关闭current.md',exact:true}).click();
  record('local Markdown restores a unique moved anchor and leaves duplicate anchors unresolved');


  const archiveRead=host.waitForResponse(response=>new URL(response.url()).pathname==='/api/preview/message-file');
  await host.getByRole('link',{name:'打开测试安装包',exact:true}).click();
  assert.deepEqual(await (await archiveRead).json(),{error:'file_type_or_size_denied'});
  await host.getByRole('heading',{name:'test-build.zip',exact:true}).waitFor();
  await host.getByText('本地文件 · 412.0 MiB',{exact:true}).waitFor();
  await host.getByText('文件超过 50 MiB 的预览上限。',{exact:true}).waitFor();
  assert.deepEqual(await electron.evaluate(()=>globalThis.revealRequests),[]);
  if(['darwin','win32','linux'].includes(process.platform)){
   await host.getByRole('button',{name:revealLabel}).click();
   await host.getByText('已请求在系统中显示文件。',{exact:true}).waitFor();
   assert.deepEqual(await electron.evaluate(()=>globalThis.revealRequests),[archivePath]);
  }
  await host.getByRole('button',{name:'关闭test-build.zip',exact:true}).click();
  record('large local ZIP shows metadata and only trusted click dispatches native reveal');
  await host.getByRole('link',{name:'打开业务网页',exact:true}).click();
  try{
   await host.getByLabel('内置网页内容').waitFor({timeout:4000});
   await host.getByRole('link',{name:'打开业务网页',exact:true}).click();
   const pages=await host.evaluate(threadId=>window.homerBrowserPreview.list(threadId),f.app.store.meta('mainThread'));
   assert.equal(pages.length,1);assert.equal(pages[0].loading,true);
   const started=performance.now();
   const open={threadId:pages[0].threadId,source:pages[0].source,url:url+'/explicit-start'};
   const first=await f.app.openBrowserPreview(open),second=await f.app.openBrowserPreview(open);
   assert.equal(first.id,second.id);
   assert.equal(first.loading,true);
   await host.evaluate(({id,threadId})=>window.homerBrowserPreview.control({pageId:id,threadId,action:'close'}),first);
   record('slow-page-receipt', {explicitOpenAndReuseMs:performance.now()-started});
  }finally{releaseSlowPage();}
  const page=await waitPage(url+'/start');page.on('pageerror',e=>errors.push(e.message));

  await host.locator('.preview-toolbar-navigation').waitFor();assert.equal(await host.getByRole('button',{name:'交还 AI',exact:true}).count(),0);assert.equal(await host.locator('.preview-toolbar-navigation button').count(),3);assert.equal(await host.locator('.preview-toolbar-navigation button svg').count(),3);
  await annotationMode(true);await hoverMatch(page,'#heading');await hoverMatch(page,'#target');await page.screenshot({path:join(out,'web-hover.png')});await annotationMode(false);await page.locator('.annotation-hover-outline').waitFor({state:'detached'});await page.locator('#business').click();assert.equal(await page.locator('#business').innerText(),'已完成点击');await annotationMode(true);await page.locator('#target').click();
  assert.equal(await page.locator('.mode').count(),0);assert.equal(await host.getByRole('button',{name:'批注',exact:true}).getAttribute('aria-pressed'),'true');
  const annotationInput=page.getByRole('textbox',{name:'网页元素批注'});
  const saveAnnotation=page.getByRole('button',{name:'保存',exact:true});
  const composerText=host.locator('.composer-area [contenteditable=true]');
  await annotationInput.fill('原元素被替换后只保留文字');
  await page.locator('#target').evaluate(node=>node.replaceWith(node.cloneNode(true)));
  await saveAnnotation.click();
  await host.locator('.annotation-chip').filter({hasText:'原元素被替换后只保留文字'}).waitFor();
  assert.equal(await host.getByRole('button',{name:'移除附件 网页批注.png',exact:true}).count(),0);
  await page.getByRole('button',{name:'批注 1',exact:true}).click();
  await page.getByRole('button',{name:'删除此批注',exact:true}).click();
  await page.locator('#target').click();
  record('replacement nodes cannot acquire screenshots');
  const upload=f.app.uploadAttachment.bind(f.app);
  let uploaded,releaseUpload;
  const uploadReady=new Promise(resolve=>{uploaded=resolve;});
  const uploadGate=new Promise(resolve=>{releaseUpload=resolve;});
  f.app.uploadAttachment=async value=>{
   const asset=await upload(value);
   uploaded();
   await uploadGate;
   return asset;
  };
  const discard=f.app.discardAttachment.bind(f.app);
  let failedDiscard;
  f.app.discardAttachment=value=>{
   f.app.discardAttachment=discard;
   failedDiscard=value;
   throw Error('synthetic_discard_failed');
  };
  try{
   await annotationInput.fill('拒绝保存的截图批注');
   await saveAnnotation.click();
   await Promise.race([uploadReady,new Promise((_,reject)=>setTimeout(()=>reject(Error('expected_screenshot_upload')),5000))]);
   await composerText.fill('测'.repeat(24000));
  }finally{
   releaseUpload();
   f.app.uploadAttachment=upload;
  }
  await page.getByRole('alert').filter({hasText:'合计过长'}).waitFor();
  await host.getByRole('button',{name:'移除附件 网页批注.png',exact:true}).waitFor({state:'detached',timeout:4000});
  assert(failedDiscard?.assetId,'the screenshot was locally removed despite a failed reclaim');
  assert.equal(await annotationInput.inputValue(),'拒绝保存的截图批注');
  await composerText.fill('');
  record('rejected post-upload save leaves no attachment despite failed reclaim');
  await page.getByRole('textbox',{name:'网页元素批注'}).fill('补充可核对的数据和下一步行动。');await page.getByRole('button',{name:'保存',exact:true}).click();
  await host.locator('.annotation-chip').filter({hasText:'补充可核对的数据'}).waitFor();
  await page.locator('#heading').click();await page.getByRole('textbox',{name:'网页元素批注'}).fill('第二条备注');await page.getByRole('button',{name:'保存',exact:true}).click();
  await host.locator('.annotation-chip').filter({hasText:'第二条备注'}).waitFor();
  assert.equal(await host.getByRole('button',{name:'移除附件 网页批注.png',exact:true}).count(),1,'identical viewport captures reuse one draft attachment');
  await page.getByRole('button',{name:'批注 2',exact:true}).click();await page.getByRole('textbox',{name:'网页元素批注'}).fill('修改后的第二条');await page.getByRole('button',{name:'保存',exact:true}).click();await host.locator('.annotation-chip').filter({hasText:'修改后的第二条'}).waitFor();
  await page.getByRole('button',{name:'批注 2',exact:true}).click();await page.getByRole('button',{name:'删除此批注',exact:true}).click();await until(async()=>await host.locator('.composer-area .annotation-chip').count()===1);
  await page.evaluate(()=>scrollTo(0,500));
  await page.locator('#lower').click();
  await page.getByRole('textbox',{name:'网页元素批注'}).fill('滚动后的独立视口');
  await page.getByRole('button',{name:'保存',exact:true}).click();
  await host.locator('.annotation-chip').filter({hasText:'滚动后的独立视口'}).waitFor();
  assert.equal(await host.getByRole('button',{name:'移除附件 网页批注.png',exact:true}).count(),2);
  await host.locator('.composer-area .annotation-chip-open').filter({hasText:'补充可核对的数据'}).click();await until(async()=>await page.locator('#target').evaluate(e=>e.getBoundingClientRect().top)>=0&&await page.locator('#target').evaluate(e=>e.getBoundingClientRect().bottom)<await page.evaluate(()=>innerHeight));
  record('message link opens real WCV; React Grab and existing composer produce a saved chip');
  await page.getByRole('button',{name:'批注 1',exact:true}).click();await page.screenshot({path:join(out,'product-page-editor.png')});await page.getByRole('button',{name:'取消',exact:true}).click();
  if(process.platform==='darwin'){
   await electron.evaluate(()=>{globalThis.testWindow.show();globalThis.testWindow.focus();});
   await host.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));
   const id=await electron.evaluate(()=>globalThis.testWindow.getMediaSourceId().split(':')[1]);
   try{
    execFileSync('/usr/sbin/screencapture',['-x','-l',id,join(out,'product-native-window.png')],{timeout:10000});
    record('native window screenshot includes real WebContentsView, without compositing renderers');
   }catch(error){
    const access=await electron.evaluate(({systemPreferences})=>systemPreferences.getMediaAccessStatus('screen'));
    captureError=Error('Native window capture failed (Electron screen access: '+access+')',{cause:error});
   }
  }
  await host.screenshot({path:join(out,'product-preview-host.png')});
  const input=host.locator('.composer-area [contenteditable=true]');await input.fill('请按网页批注处理');
  // Use the actual composer's submit button, then validate persisted source and prompt.
  await host.locator('.composer-area button[type="submit"]').click();
  await until(()=>f.inputs.some(text=>text.includes('用户批注：补充可核对的数据和下一步行动。')));
  const accepted=f.app.history.list(f.app.store.meta('mainThread')).find(m=>m.role==='user'&&m.text==='请按网页批注处理');
  assert(accepted);assert.equal(accepted.resourceReferences[0].source.kind,'browser');assert.equal(accepted.resourceReferences[0].page.url,url+'/start');record('actual composer submission passes real service provenance and reaches synthetic Main prompt');
  const [{screenshot}]=accepted.resourceReferences[0].annotations;
  assert(screenshot,'the browser save prepares a real viewport attachment');
  assert(!accepted.attachments.some(ref=>ref.assetId===failedDiscard.assetId));
  assert.equal(f.app.media.asset(screenshot).hash,f.app.media.asset(failedDiscard).hash,'retry must capture identical PNG bytes using a new asset');
  assert(!JSON.stringify(accepted.resourceReferences).includes(failedDiscard.assetId));
  assert.equal(accepted.attachments.length,2,'deleting one note keeps the shared image, and scroll captures a distinct frame');
  assert.notEqual(accepted.resourceReferences[0].annotations[1].screenshot.assetId,screenshot.assetId);
  assert.equal(accepted.attachments[0].assetId,screenshot.assetId);
  assert(screenshot.region.x+screenshot.region.width<=screenshot.width);
  assert(screenshot.region.y+screenshot.region.height<=screenshot.height);
  assert(f.inputs.some(text=>text.includes('Image #1')&&text.includes('Image #2')));
  webScreenshotRef=accepted.attachments[0];
  record('web annotation pairs viewport image with coordinates and a model-readable attachment reference');
  {
   let notifyUploaded,releaseUpload,notifyDiscarded;
   const uploaded=new Promise(resolve=>{notifyUploaded=resolve;});
   const gate=new Promise(resolve=>{releaseUpload=resolve;});
   const discarded=new Promise(resolve=>{notifyDiscarded=resolve;});
   const discard=f.app.discardAttachment.bind(f.app);
   f.app.uploadAttachment=async value=>{
    const asset=await upload(value);
    notifyUploaded(asset);
    await gate;
    return asset;
   };
   f.app.discardAttachment=async value=>{
    const result=await discard(value);
    notifyDiscarded(value);
    return result;
   };
   try{
    const annotation=host.getByRole('button',{name:'批注',exact:true});
    if(await annotation.getAttribute('aria-pressed')!=='true')await annotationMode(true);
    await page.locator('#target').click();
    await annotationInput.fill('切页期间迟到的截图批注');
    await saveAnnotation.click();
    const asset=await Promise.race([uploaded,new Promise((_,reject)=>setTimeout(()=>reject(Error('expected_switch_upload')),5000))]);
    await host.getByRole('link',{name:'打开本地文档',exact:true}).click();
    await host.getByRole('tab',{name:'current.md',exact:true,selected:true}).waitFor();
    releaseUpload();
    const removed=await Promise.race([discarded,new Promise((_,reject)=>setTimeout(()=>reject(Error('expected_switch_discard')),5000))]);
    assert.equal(removed.assetId,asset.assetId);
    await host.getByRole('button',{name:'移除附件 网页批注.png',exact:true}).waitFor({state:'detached'});
    assert.equal(await host.locator('.annotation-chip').filter({hasText:'切页期间迟到的截图批注'}).count(),0);
   }finally{
    releaseUpload();
    f.app.uploadAttachment=upload;
    f.app.discardAttachment=discard;
   }
   record('switching Preview tabs invalidates a late screenshot upload and keeps it out of the draft');
  }

  await f.app.message('Delegate both pages','delegate-browser-fixture');await until(()=>f.engines.filter(p=>p.options.role==='worker'&&p.finish).length===2);
  const workers=f.engines.filter(p=>p.options.role==='worker');
  const originalScreenshot=f.app.media.originalPath(webScreenshotRef);
  assert(workers[0].input.includes(originalScreenshot));
  assert(!workers[1].input.includes(originalScreenshot));
  const receipt=await call(workers[0],'stage_file_result',{path:originalScreenshot,filename:'viewport.png'},'view-web-shot');
  assert.deepEqual(await readFile(receipt.path),await readFile(originalScreenshot));
  const screenshotSource=accepted.resourceReferences[0].source;
  assert.equal(screenshotSource.kind,'browser');assert(screenshotSource.messageId);
  f.app.history.revokeMessage(f.app.store.meta('mainThread'),screenshotSource.messageId);
  await assert.rejects(call(workers[0],'stage_file_result',{path:originalScreenshot,filename:'revoked.png'},'revoked-web-shot'),/media_scope_denied/);

  record('dispatch contains the selected screenshot path and export verifies the exact bytes');
  const opened=await Promise.all(workers.map(async(w,i)=>nativePage((await call(w,'preview_open',{url:url+'/worker-'+i},'open-'+i)).pageId)));
  const snapshots=await Promise.all(workers.map((w,i)=>call(w,'preview_read',{pageId:opened[i].id},'read-'+i)));
  await assert.rejects(call(workers[0],'preview_act',{pageId:opened[0].id,document:snapshots[0].document,selector:'#does-not-exist',action:'click'},'missing-target'),/preview_target_missing/);
  const perfStart=performance.now();for(let i=0;i<10;i++)await Promise.all(workers.map((w,j)=>call(w,'preview_read',{pageId:opened[j].id},'perf-'+i+'-'+j)));record('20 reads across two hidden Worker pages', {elapsedMs:performance.now()-perfStart});
  await Promise.all(workers.map((w,i)=>call(w,'preview_act',{pageId:opened[i].id,document:snapshots[i].document,selector:'role=textbox[name="任务输入"]',action:'fill',value:'任务 '+i},'fill-'+i)));
  for(let i=0;i<2;i++){const p=await waitPage(url+'/worker-'+i);assert.equal(await p.getByLabel('任务输入').inputValue(),'任务 '+i);}
  await call(workers[0],'preview_read',{pageId:opened[0].id},'before-hidden-click');
  await call(workers[0],'preview_act',{pageId:opened[0].id,document:snapshots[0].document,selector:'#business',action:'click'},'hidden-click');
  const hidden=await waitPage(url+'/worker-0');assert.match(await hidden.locator('#business').textContent(),/已完成点击/);
  record('two actual Worker MCP endpoints control distinct hidden WCVs using pinned injected engine');
  assert.equal((await call(workers[0],'preview_read',{pageId:opened[1].id},'shared-other-page')).pageId,opened[1].id);
  await call(workers[0],'preview_show',{pageId:opened[0].id},'show-task-page');
  assert.equal((await nativePage(opened[0].id)).locked,false);
  assert.equal(await host.getByRole('button',{name:'用户接手',exact:true}).count(),0);
  const taskPage=await waitPage(url+'/worker-0');assert.equal(await taskPage.locator('#business').textContent(),'已完成点击');
  const aria=await call(workers[0],'preview_read',{pageId:opened[0].id},'snapshot-refs');assert.match(aria.content,/ref=/);
  const buttonRef=aria.content.split("\n").find(line=>line.includes('button "已完成点击"'))?.match(/\[ref=([^\]]+)\]/)?.[1];assert.ok(buttonRef,aria.content);await call(workers[0],'preview_act',{pageId:opened[0].id,document:aria.document,selector:'aria-ref='+buttonRef,action:'click'},'click-aria-reference');
  await call(workers[0],'preview_read',{pageId:opened[0].id},'before-select-option');
  await call(workers[0],'preview_act',{pageId:opened[0].id,document:aria.document,selector:'role=combobox[name=\"任务选项\"]',action:'select',value:'b'},'select-option');assert.equal(await taskPage.getByLabel('任务选项').inputValue(),'b');
  await taskPage.screenshot({path:join(out,'product-worker-page.png')});record('trusted CDP click and ARIA targets preserve the native page');
  await taskPage.evaluate(()=>history.pushState({},'', '/spa'));const spa=await call(workers[0],'preview_read',{pageId:opened[0].id},'read-spa');assert(spa.document>aria.document);await assert.rejects(call(workers[0],'preview_act',{pageId:opened[0].id,document:aria.document,selector:'#business',action:'click'},'stale-spa'),/preview_document_changed/);
  await call(workers[0],'preview_navigate',{pageId:opened[0].id,document:spa.document,url:url+'/next'},'navigate');
  await assert.rejects(call(workers[0],'preview_act',{pageId:opened[0].id,document:aria.document,selector:'#business',action:'click'},'stale-doc'),/preview_document_changed/);
  await call(workers[1],'preview_read',{pageId:opened[1].id},'before-close-page');
  await call(workers[1],'preview_close',{pageId:opened[1].id},'close-page');
  await assert.rejects(call(workers[1],'preview_read',{pageId:opened[1].id},'read-closed'),/preview_page_unavailable/);record('navigation invalidates stale document; closed page cannot be read');
  await call(workers[0],'preview_show',{pageId:opened[0].id},'show-original-page');
  await host.getByRole('button',{name:'批注',exact:true}).click();await taskPage.locator('#target').click();
  await taskPage.getByRole('textbox',{name:'网页元素批注'}).fill('接续这一个任务页面');await taskPage.getByRole('button',{name:'保存',exact:true}).click();await host.locator('.annotation-chip').filter({hasText:'接续这一个任务页面'}).waitFor();
  await input.fill('接续任务页');await host.locator('.composer-area button[type="submit"]').click();await until(()=>!!claimed);
  assert.equal(claimed.pageId,opened[0].id);
  const assigned=await nativePage(claimed.pageId);
  assert.equal(assigned.owner,opened[0].owner);
  const main=f.engines.find(p=>p.options.role!=='worker');
  await call(main,'preview_act',{pageId:claimed.pageId,document:claimed.document,selector:'#business',action:'click'},'write-after-direct-read');
  await call(main,'preview_show',{pageId:claimed.pageId,control:'release'},'release-main-page');
  assert.equal((await call(workers[0],'preview_read',{pageId:opened[0].id},'worker-after-main')).pageId,opened[0].id);
  record('a real submitted annotation lets Main continue on the same DOM by reading it');
  await taskPage.evaluate(()=>{window.open(location.origin+'/popup');});let popup;await until(async()=>{const view=await call(main,'preview_read',{pageId:claimed.pageId},'find-popup-'+Date.now());popup=view.relatedPages.find(p=>p.url.endsWith('/popup'));return !!popup;});
  const popupPage=await call(main,'preview_read',{pageId:popup.pageId},'read-popup');assert.equal((await nativePage(popupPage.pageId)).owner,assigned.owner);assert((await nativePage(popupPage.pageId)).agentAssigned);const popupContent=await waitPage(popupPage.url);assert.equal(await popupContent.evaluate(()=>window.opener.location.href),taskPage.url());const popupSecurity=await electron.evaluate(async({webContents},{url,parentUrl})=>{const child=webContents.getAllWebContents().find(c=>c.getURL()===url),parent=webContents.getAllWebContents().find(c=>c.getURL()===parentUrl),prefs=child.getLastWebPreferences();return{sandbox:prefs.sandbox,contextIsolation:prefs.contextIsolation,nodeIntegration:prefs.nodeIntegration,sameSession:child.session===parent.session,bridge:await child.executeJavaScriptInIsolatedWorld(999,[{code:"typeof globalThis.homerAnnotationBridge?.read==='function'"}])}},{url:popupPage.url,parentUrl:taskPage.url()});assert.deepEqual(popupSecurity,{sandbox:true,contextIsolation:true,nodeIntegration:false,sameSession:true,bridge:true});assert.equal((await call(workers[0],'preview_read',{pageId:popup.pageId},'worker-popup')).pageId,popup.pageId);record('same popup is shared by Main and Worker');claimRelease();

  await writeFile(join(f.app.config.workspace,'preview.html'),'<html><head><meta charset="utf-8"><title>HTML 附件</title><link rel="stylesheet" href="./preview.css"></head><body><h1 id="html-title">HTML 附件内容</h1><p id="ready">等待资源</p><script src="./preview.js"></script></body></html>');
  await writeFile(join(f.app.config.workspace,'preview.css'),'body{background:rgb(13,21,34);color:white;padding:36px;font:20px system-ui}');
  await writeFile(join(f.app.config.workspace,'preview.js'),'document.getElementById("ready").textContent="资源脚本已加载";');
  await f.app.message('Emit HTML','html-fixture');
  const latestMessages=host.getByRole('button',{name:/最新消息/});
  if(await latestMessages.isVisible())await latestMessages.click();
  const htmlReplyId=f.app.store.db.prepare("SELECT replyId FROM conversation_inputs WHERE requestId='html-fixture'").get().replyId;
  await host.locator(`[data-conversation-message="${htmlReplyId}"]`).getByRole('link',{name:'preview.html',exact:true}).click();
  await host.waitForFunction(()=>Array.from(document.querySelectorAll('a')).filter(link=>link.textContent==='preview.html').length===1);
  let html;await until(()=>!!(html=electron.context().pages().find(p=>p.url().endsWith('/local/index.html'))));
  await html.getByText('资源脚本已加载',{exact:true}).waitFor();assert.equal(await html.locator('body').evaluate(e=>getComputedStyle(e).backgroundColor),'rgb(13, 21, 34)');
  await annotationMode(true);assert.equal(await host.locator('.preview-toolbar:visible').count(),1);await hoverMatch(html,'#ready');await hoverMatch(html,'#html-title');await html.screenshot({path:join(out,'html-hover.png')});await annotationMode(false);await html.locator('.annotation-hover-outline').waitFor({state:'detached'});await annotationMode(true);await html.locator('#html-title').click();
  await html.getByRole('textbox',{name:'网页元素批注'}).fill('HTML 备注同时引用原始附件');await html.getByRole('button',{name:'保存',exact:true}).click();
  await host.locator('.annotation-chip').filter({hasText:'HTML 备注同时引用原始附件'}).waitFor();await html.screenshot({path:join(out,'product-html-attachment.png')});
  await input.fill('按 HTML 标记处理');await host.locator('.composer-area button[type="submit"]').click();
  await until(()=>f.inputs.some(text=>text.includes('用户批注：HTML 备注同时引用原始附件')));
  record('local HTML, relative CSS/JS and annotation submission pass existing source authorization');
  record('web and HTML hover, exit and single native toolbar');
  host.setDefaultTimeout(5000);
  await f.app.message('Emit Quote','quote-fixture');
  const source=host.getByText(quoteText,{exact:true});
  const quote=host.getByRole('dialog',{name:'引用评论'});
  const nativeState=target=>electron.evaluate((_,target)=>{
   const view=testWindow.contentView.children.find(child=>child.webContents?.getURL()===target);
   return view&&{id:view.webContents.id,visible:view.getVisible()};
  },target);
  const quoteFits=()=>host.waitForFunction(()=>{
   const popup=document.querySelector('.message-quote-editor')?.getBoundingClientRect();
   const left=document.querySelector('.conversation-panel').getBoundingClientRect();
   return popup&&popup.left>=left.left&&popup.right<=left.right;
  });
  const selectionTool=host.locator('[data-slot=selection-toolbar-quote]');
  const statusTrigger=host.locator('#task-status-trigger');
  const statusAside=host.getByRole('complementary',{name:'工作状态卡片'});
  async function verifyStatus(target,screenshot){
   const before=await nativeState(target.url());
   assert.equal(before.visible,true);
   await statusAside.waitFor();
   assert.equal((await statusAside.boundingBox()).width,300);
   const archive=statusAside.getByRole('button',{name:'已归档',exact:true});
   await archive.focus();
   await host.keyboard.press('Enter');
   assert.equal(await archive.getAttribute('aria-expanded'),'true');
   assert.deepEqual(await nativeState(target.url()),before);
   if(screenshot&&process.platform==='darwin'){
    const id=await electron.evaluate(()=>testWindow.getMediaSourceId().split(':')[1]);
    execFileSync('/usr/sbin/screencapture',['-x','-l',id,join(out,screenshot)],{timeout:10000});
   }
   await host.keyboard.press('Enter');
   assert.equal(await archive.getAttribute('aria-expanded'),'false');
   await statusTrigger.focus();await host.keyboard.press('Enter');
   await statusAside.waitFor({state:'hidden'});
   assert.deepEqual(await nativeState(target.url()),before);
   await host.keyboard.press('Enter');await statusAside.waitFor();
  }
  async function verifyFloatingStatus(target,screenshot){
   const currentView=()=>electron.evaluate((_,url)=>{
    const view=testWindow.contentView.children.find(child=>child.webContents?.getURL()===url);
    return {id:view.webContents.id,visible:view.getVisible(),bounds:view.getBounds()};
   },target.url());
   const before=await currentView();
   assert.equal(before.visible,true);
   await statusAside.waitFor({state:'hidden'});
   await statusTrigger.focus();await host.keyboard.press('Enter');
   const popup=host.getByRole('dialog',{name:'工作状态卡片'});
   await popup.waitFor();
   const [box,left]=await Promise.all([popup.boundingBox(),host.locator('.preview-main-panel').boundingBox()]);
   assert.ok(box.x>=left.x&&box.x+box.width<=left.x+left.width);
   await popup.getByRole('button',{name:'已归档',exact:true}).click();
   assert.equal(await popup.getByRole('button',{name:'已归档',exact:true}).getAttribute('aria-expanded'),'true');
   await host.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.deepEqual(await currentView(),before);
   if(screenshot&&process.platform==='darwin'){
    const id=await electron.evaluate(()=>testWindow.getMediaSourceId().split(':')[1]);
    execFileSync('/usr/sbin/screencapture',['-x','-l',id,join(out,screenshot)],{timeout:10000});
   }
   await host.keyboard.press('Escape');await popup.waitFor({state:'hidden'});
  }
  async function verifyQuote(target,save){
   const before=await nativeState(target.url());
   assert.equal(before.visible,true);
   const latest=host.locator('.scroll-latest:enabled');
   if(await latest.isVisible())await latest.click();
   await source.scrollIntoViewIfNeeded();
   await source.evaluate(element=>{
    const range=document.createRange(),text=element.firstChild;
    let start=0,right=0;
    for(let index=0;index<text.length-8;index+=4){
     range.setStart(text,index);range.setEnd(text,index+8);
     const box=range.getBoundingClientRect();
     if(box.right>right){start=index;right=box.right;}
    }
    range.setStart(text,start);range.setEnd(text,start+8);
    const selection=getSelection();selection.removeAllRanges();selection.addRange(range);
    document.dispatchEvent(new Event('selectionchange'));
   });
   await selectionTool.waitFor();
   await host.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.deepEqual(await nativeState(target.url()),before);
   await selectionTool.click();
   await quote.locator('textarea').fill('跨栏编辑期间保留原生页面');
   await host.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve))));
   assert.deepEqual(await nativeState(target.url()),before);
   await quoteFits();
   if(save){
    await electron.evaluate(()=>{
     testWindow.setContentSize(840,900);
     testWindow.webContents.setZoomFactor(0.95);
    });
    await quoteFits();
    await host.locator('.thread-viewport').evaluate(node=>node.scrollTo(0,0));
    await quoteFits();
    assert.deepEqual(await nativeState(target.url()),before);
    if(process.platform==='darwin'){
     const id=await electron.evaluate(()=>testWindow.getMediaSourceId().split(':')[1]);
     execFileSync('/usr/sbin/screencapture',['-x','-l',id,join(out,'product-conversation-quote.png')],{timeout:10000});
    }
   }
   await quote.getByRole('button',{name:save?'保存':'取消',exact:true}).click();
   await quote.waitFor({state:'hidden'});
   assert.deepEqual(await nativeState(target.url()),before);
  }
  await host.getByRole('link',{name:'打开引用验收网页',exact:true}).click();
  const quotePage=await waitPage(url+'/quote');
  await until(async()=>!!(await nativeState(quotePage.url()))?.visible);
  await quotePage.getByLabel('任务输入').fill('保留网页输入');
  const wideDivider=await host.locator('.preview-separator').boundingBox();
  const wideY=wideDivider.y+wideDivider.height/2;
  await host.mouse.move(wideDivider.x+wideDivider.width/2,wideY);
  await host.mouse.down();await host.mouse.move(670,wideY,{steps:8});await host.mouse.up();
  await statusTrigger.click();
  await verifyStatus(quotePage,'product-task-status-three-columns.png');
  await verifyQuote(quotePage,false);
  assert.equal(await quotePage.getByLabel('任务输入').inputValue(),'保留网页输入');
  await host.locator(`[data-conversation-message="${htmlReplyId}"]`).getByRole('link',{name:'preview.html',exact:true}).click();
  await until(async()=>!!(await nativeState(html.url()))?.visible);
  assert.equal((await nativeState(quotePage.url())).visible,false);
  const gutter=await host.locator('.preview-separator').boundingBox();
  const separatorX=gutter.x+gutter.width/2,separatorY=gutter.y+gutter.height/2;
  await host.mouse.move(separatorX,separatorY);
  await host.mouse.down();
  await host.mouse.move(separatorX-400,separatorY,{steps:8});
  await host.mouse.up();
  await host.waitForFunction(()=>Math.abs(document.querySelector('.conversation-panel').getBoundingClientRect().width-300)<.5);
  await verifyFloatingStatus(html,'product-task-status-left-300-popup.png');
  await html.evaluate(()=>{window.quoteProbe=42;});
  await verifyQuote(html,true);
  assert.equal(await html.evaluate(()=>window.quoteProbe),42);
  await host.getByRole('button',{name:'编辑引用 1'}).click();
  await quoteFits();
  await quote.getByRole('button',{name:'取消',exact:true}).click();
  await host.getByRole('button',{name:'设置',exact:true}).click();
  await until(async()=>!(await nativeState(html.url())).visible);
  await host.getByRole('button',{name:'关闭设置',exact:true}).click();
  await until(async()=>(await nativeState(html.url())).visible);
  await electron.evaluate(()=>{
   testWindow.webContents.setZoomFactor(1);
   testWindow.setContentSize(960,900);
  });
  await host.waitForFunction(()=>innerWidth===960);
  await verifyFloatingStatus(html);
  const beforeResize=await nativeState(html.url());
  await html.locator('#ready').evaluate(el=>el.addEventListener('click',()=>{window.narrowClick=true;}));
  for(const width of [700,699,700]){
   await electron.evaluate((_,width)=>testWindow.setContentSize(width,900),width);
   await host.waitForFunction(width=>innerWidth===width&&
     document.querySelector('#canvas-panel')?.getAttribute('role')===(width<700?'dialog':'complementary'),width);
   if(width===700){
    await verifyFloatingStatus(html);
    await until(async()=>{
     const viewport=await host.locator('.browser-preview-viewport').boundingBox();
     const bounds=await electron.evaluate((_,url)=>testWindow.contentView.children.find(child=>child.webContents?.getURL()===url)?.getBounds(),html.url());
     return viewport&&viewport.x>=299.5&&viewport.width>=179&&bounds&&
      Math.abs(bounds.x-viewport.x)<=1&&Math.abs(bounds.width-viewport.width)<=1;
    });
    assert.equal(await host.locator('.browser-preview .preview-toolbar').evaluate(toolbar=>{
     const rect=toolbar.getBoundingClientRect();
     return [...toolbar.querySelectorAll('button:not([hidden])')].filter(button=>button.getClientRects().length).every(button=>{
      const box=button.getBoundingClientRect();
      return box.left>=rect.left&&box.right<=rect.right&&box.bottom<=rect.bottom;
     });
    }),true);
    assert.equal(await host.locator('.composer-context .annotation-chip-remove').first().evaluate(button=>{
     const tile=button.closest('.composer-reference-strip').getBoundingClientRect();
     return button.getBoundingClientRect().right<=tile.right;
    }),true);
    await html.evaluate(()=>{window.narrowClick=false;});
    await html.locator('#ready').click();
    assert.equal(await html.evaluate(()=>window.narrowClick),true);
    if(process.platform==='darwin'){
     const id=await electron.evaluate(()=>testWindow.getMediaSourceId().split(':')[1]);
     execFileSync('/usr/sbin/screencapture',['-x','-l',id,join(out,'product-two-columns-700.png')],{timeout:10000});
    }
   }else await statusAside.waitFor({state:'hidden'});
   assert.deepEqual(await nativeState(html.url()),beforeResize);
   assert.equal(await html.evaluate(()=>window.quoteProbe),42);
  }
  record('narrow work status popup and same native view persist through 699 / 700, with matching bounds');
  record('conversation quote stays in its panel while the same web and HTML views remain visible');

  assert.deepEqual(errors,[]);
  if(captureError)throw captureError;
  const versions=await electron.evaluate(()=>({electron:process.versions.electron,chromium:process.versions.chrome}));
  await electron.close();
  const exit=await electronExit;assert.deepEqual(exit,{code:0,signal:null});
  clearTimeout(watchdog);electronClosed=true;
  await writeFile(join(out,'product-report.json'),JSON.stringify({status:'passed',checks,versions,errors,exit,boundary:'Actual source UI/service/MCP/native page modules with synthetic engines; test harness forwards browser transport through Electron inspector. Production stdio transport, installed app, real Codex/LLM, Windows, IME and real login remain separately verified or unverified.'},null,2));
 }catch(error){const pages=[];if(electron)for(const [i,page]of electron.context().pages().entries()){pages.push({url:page.url(),text:await page.locator('body').innerText().catch(()=>'' )});await page.screenshot({path:join(out,'failure-'+i+'.png')}).catch(()=>{});}await writeFile(join(out,'product-failure.json'),JSON.stringify({message:error.stack,checks,errors,pages},null,2));throw error;}
 finally{clearTimeout(watchdog);claimRelease?.();if(electron&&!electronClosed)await electron.close();if(web)await web.close();await f.close();if(site)await new Promise(r=>site.close(r));await rm(scratch,{recursive:true,force:true});}
}

async function runLocalOfflinePreview(skillCards=false,closeCommand=false){
 const scratch=await realpath(await mkdtemp(join(tmpdir(),'homer-preview-local-')));
 const privateFolder=join(scratch,'inaccessible');
 const f=fixture();
 let electron,web,watchdog,releaseFrame,watchdogFired=false;
 const oldFrame=createServer((request,response)=>{
  if(request.url==='/offline-web'){
   response.writeHead(302,{Location:'/offline-destination'});response.end();return;
  }
  if(request.url==='/offline-destination'){
   response.setHeader('Content-Type','text/html');response.end('<title>Offline web destination</title>');return;
  }
  releaseFrame=()=>{if(!response.writableEnded)response.end('Old frame');};});
 try{
  await new Promise(resolve=>oldFrame.listen(0,'127.0.0.1',resolve));
  await f.app.start();
  const threadId=f.app.store.meta('mainThread'),file=join(scratch,'direct.html'),css=join(scratch,'style.css');
  const skillName='local-test:check.test';
  const skillSuffix=' 核对记录。';
  const skillText='请先用 $'+skillName+skillSuffix;
  const skillFile=join(scratch,'Skill 文档 #1','SKILL.md');
  const skill={name:skillName,path:skillFile};
  if(skillCards){
   await mkdir(resolve(skillFile,'..'));
   await writeFile(skillFile,'# 合成 Skill 原件\n\n只读核对内容。');
   for(const [requestId,text,skills] of [
    ['skill-prefix','仅保存短名：$'+skillName,[{...skill,name:'local-test:check'}]],
    ['skill-selected',skillText,[skill]],
    ['skill-plain',skillText,undefined],
    ['skill-repeat','$'+skillName+' 再用 $'+skillName,[skill]],
    ['skill-conflict',skillText,[skill,{...skill,path:join(scratch,'SKILL.md')}]],
    ['skill-code','先读 `$'+skillName+'`',[skill]],
    ['skill-math','计算 $'+skillName+'$',[skill]],
   ])f.app.history.accept(threadId,{requestId,text,skills});
  }
  const homeFile=join(scratch,'home.md');
  await writeFile(homeFile,'# 首页选件原文\n\n![相邻图片](relative.png)');
  await mkdir(join(scratch,'nested'));
  await writeFile(css,'@import "nested/color.css";');
  await writeFile(join(scratch,'nested/color.css'),'h1 { color: rgb(1, 2, 3) }');
  const posixPermissions=process.platform!=='win32'&&process.getuid?.()!==0;
  const useSymlinks=process.platform!=='win32';
  const bundleReason=process.platform==='darwin'?'macOS 应用包无法预览。':'此文件夹无法预览。';
  const html=title=>'<!doctype html><title>'+title+'</title><link rel="stylesheet" href="style.css"><h1>Local fixture</h1><a href="./style.css">Adjacent CSS</a> <a href="./资料目录">打开文档目录</a>';
  await writeFile(file,html('First original'));
  const legacy=join(scratch,'agent-preview.html');
  await writeFile(legacy,'<title>Agent original</title><a href="./agent.css">Agent resource</a>');
  await writeFile(join(scratch,'agent.css'),'body { color: navy; }');
  const agentSource={kind:'message-file',messageId:'legacy-agent-preview',destination:pathToFileURL(legacy).href,title:'Agent original'};
  f.app.history.record(agentSource.messageId,threadId,'[Agent source]('+agentSource.destination+')');
  f.app.bindBrowserPreview((actor,action,input)=>electron.evaluate((_,a)=>
   globalThis.testPreview.execute(a.actor,a.action,a.input),{actor,action,input}));
  const fixed=commitSyntheticMessage(f.app,threadId,'固定交付测试',[{
   filename:'fixed-preview.html',mime:'text/html',content:'<title>Fixed delivery</title><p>Saved version</p>',
  }]);
  const text=join(scratch,'direct.md'),picture=join(scratch,'wrong-extension.txt');
  await writeFile(text,'# Offline Markdown\n\n[相邻样式](style.css)\n\nLine three');
  await writeFile(picture,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVR4nGMAAQAABQABDQottAAAAABJRU5ErkJggg==','base64'));
  const inline=join(f.app.config.codexHome,'inline-managed.png'),deniedImage=join(scratch,'unreadable.png'),hard=join(scratch,'hard.md');
  const associated=join(scratch,'document.rtf'),script=join(scratch,'disguised.rtf'),launcher=join(scratch,process.platform==='darwin'?'launcher.tool':'launcher.command');
  await writeFile(associated,'{\\rtf1 Ordinary original}');
  if(process.platform!=='win32')await chmod(associated,0o700);
  await writeFile(script,'#!synthetic\n');
  await writeFile(launcher,'synthetic launcher');
  await mkdir(f.app.config.codexHome,{recursive:true});
  await writeFile(inline,Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGP4z8AAAAMBAQDJ/pLvAAAAAElFTkSuQmCC','base64'));
  await writeFile(deniedImage,await readFile(picture),{mode:0o000});
  const hardOriginal=join(scratch,'hard-original.md');
  await writeFile(hardOriginal,'# Offline Markdown');
  await linkFile(hardOriginal,hard);
  const folder=join(scratch,'资料目录'),bundle=join(scratch,'Fixture.app'),archive=join(scratch,'large.zip');
  const folderEntry=useSymlinks?join(scratch,'folder-alias'):folder,htmlAlias=join(scratch,'html-alias.html'),otherHtml=join(scratch,'other.html');
  const unreadable=join(scratch,'unreadable.txt');
  await mkdir(folder);await mkdir(bundle);
  await writeFile(archive,'');await truncate(archive,51*1024*1024);
  if(posixPermissions){
   await mkdir(privateFolder);
   await writeFile(unreadable,'synthetic',{mode:0o000});
   await writeFile(join(privateFolder,'private.txt'),'synthetic');
   await chmod(privateFolder,0);
  }
  if(useSymlinks){
   await symlink(folder,folderEntry);
   await symlink(file,htmlAlias);
  }else await writeFile(htmlAlias,html('Keyboard original'));
  await writeFile(otherHtml,html('Retargeted HTML'));
  if(!skillCards)f.app.history.record('direct-html-fixture',threadId,[
   '[离线原件]('+pathToFileURL(file).href+')',
   '[离线 HTML 源码]('+pathToFileURL(file).href+':1)',
   '[离线 Markdown]('+pathToFileURL(text).href+')',
   '[离线样式]('+pathToFileURL(css).href+')',
   '[错误扩展名]('+pathToFileURL(picture).href+')',
   '![管理目录内联图]('+pathToFileURL(inline).href+')',
   ...(posixPermissions?['![系统拒读内联图]('+pathToFileURL(deniedImage).href+')']:[]),
   '[硬链接原件]('+pathToFileURL(hard).href+')',
   '[系统关联文档]('+pathToFileURL(associated).href+')',
   '[伪装系统关联文档]('+pathToFileURL(script).href+')',
   '[可执行入口]('+pathToFileURL(launcher).href+')',
   '[本地目录]('+pathToFileURL(folderEntry).href+')',
   '[应用包]('+pathToFileURL(bundle).href+')',
   '[本地超限 ZIP]('+pathToFileURL(archive).href+')',
   ...(posixPermissions?[
    '[读盘失败]('+pathToFileURL(unreadable).href+')',
    '[核验失败]('+pathToFileURL(join(privateFolder,'private.txt')).href+')',
   ]:[]),
   '[原生路径]('+pathToFileURL(htmlAlias).href+')',
   '[离线网页](http://127.0.0.1:'+oldFrame.address().port+'/offline-web)',
  ].join('  \n'));
  const token='d'.repeat(64),bridge=homerWebBridge(f.app);
  web=await createWebServer({bridge,port:0,uiDirectory:resolve(ui),desktopAccessToken:token});
  const address=web.url;
  await writeFile(join(scratch,'main.cjs'),`const{app,BrowserWindow,ipcMain,shell}=require('electron');
globalThis.systemActions=[];
shell.openPath=async path=>{globalThis.systemActions.push({kind:'open',path});return '';};
shell.showItemInFolder=path=>globalThis.systemActions.push({kind:'reveal',path});
app.setPath('userData',${JSON.stringify(join(scratch,'profile'))});
(async()=>{
 const{registerPreviewScheme,createBrowserPreview}=await import(${JSON.stringify(pathToFileURL(resolve('packaging/electron/preview-pages.mjs')).href)});
 const{decodePreviewText}=await import(${JSON.stringify(pathToFileURL(resolve('dist/preview-text.js')).href)});
 const{readLocalFile,readLocalFileResource,resolvePreviewFileLink}=await import(${JSON.stringify(pathToFileURL(resolve('dist/preview-local-html.js')).href)});
 registerPreviewScheme();await app.whenReady();
 const window=new BrowserWindow({width:1280,height:900,webPreferences:{preload:${JSON.stringify(resolve('packaging/electron/preload.cjs'))},contextIsolation:true,sandbox:true}});
 window.webContents.session.webRequest.onBeforeSendHeaders({urls:[${JSON.stringify(address+'/api/*')}]},(d,done)=>done({requestHeaders:{...d.requestHeaders,'X-Homer-Desktop-Access':${JSON.stringify(token)}}}));
 globalThis.reads=0;globalThis.resourceReads=0;globalThis.fixedReads=0;globalThis.testWindow=window;
 const preview=createBrowserPreview({window:()=>window,runtimeDirectory:${JSON.stringify(resolve(runtime))},preload:${JSON.stringify(resolve('packaging/electron/preview-content-preload.cjs'))},
 ipcMain:{on:ipcMain.on.bind(ipcMain),handle(name,handler){
  if(name==='homer:preview:open-home')globalThis.probePendingHome=input=>handler({sender:window.webContents,senderFrame:window.webContents.mainFrame},input);
  ipcMain.handle(name,async(event,input)=>{
  try{
  const result=await handler(event,input);
  if(name==='homer:preview:open-home')globalThis.lastHomeOpen=result;
  if(name==='homer:preview:control'&&input.action==='accept-home'&&globalThis.holdHomeAccept){
   await new Promise(resolve=>{globalThis.releaseHomeAccept=resolve;});
  }
  if(name==='homer:preview:control'&&input.action==='close')globalThis.lastPreviewClose=input.pageId;
  return result;
  }catch(error){globalThis.lastPreviewError=name+': '+error.message;throw error;}
 });}},
 uiCaller:event=>event.sender===window.webContents&&event.senderFrame===window.webContents.mainFrame,
 pickPreviewFile:()=>new Promise(resolve=>{globalThis.finishPreviewPicker=path=>{delete globalThis.finishPreviewPicker;resolve(path);};}),
 readLocalFile:async(...args)=>{
  if(!args[4])globalThis.reads++;
  if(args[4]&&args[0]===globalThis.holdFileInfo){
   await new Promise(resolve=>{globalThis.releaseFileInfo=()=>{delete globalThis.holdFileInfo;delete globalThis.releaseFileInfo;resolve();};});
  }
  return readLocalFile(...args);
 },
 readLocalFileResource:(...args)=>{globalThis.resourceReads++;return readLocalFileResource(...args);},
 fileCanOpen:(path,platform)=>(${previewFileCanOpen.toString()})(path,globalThis.testFileOpenPlatform??platform),resolvePreviewFileLink,decodePreviewText,
 fetchMessageFile:(threadId,{messageId,destination},resource,path)=>fetch(${JSON.stringify(address)}+
  (path?'/api/preview/agent-file':'/api/preview/message-file'),{method:'POST',
   headers:{'X-Homer-Desktop-Access':${JSON.stringify(token)},Origin:${JSON.stringify(address)},'Content-Type':'application/json'},
   body:JSON.stringify(path?{path,resource}:{threadId,messageId,destination,resource})}),
 fetchAttachment:(source,resource,signal)=>{
  globalThis.fixedReads++;
  const path='/api/media/'+[source.messageId,source.assetId,source.revision].map(encodeURIComponent).join('/')+
   (resource?'/resource/'+encodeURIComponent(resource):'');
  return fetch(${JSON.stringify(address)}+path,{signal,headers:{'X-Homer-Desktop-Access':${JSON.stringify(token)}}});
 }});
 globalThis.testPreview=preview;
 app.on('before-quit',()=>preview.close());
 await window.loadURL(${JSON.stringify(address)});
})().catch(error=>{console.error(error);app.exit(1)});`);
  electron=await _electron.launch({executablePath:require('electron'),args:[join(scratch,'main.cjs')],
   env:{PATH:process.env.PATH,HOME:scratch,TMPDIR:scratch},timeout:30000});
  const exit=new Promise(resolve=>electron.process().once('exit',(code,signal)=>resolve({code,signal})));
  watchdog=setTimeout(()=>{watchdogFired=true;electron.process().kill('SIGKILL');},45000);
  const pythonFiles=await Promise.all(['py','pyw','pyc'].map(async extension=>{
   const file=join(scratch,'sample.'+extension);
   await writeFile(file,extension==='pyc'?Buffer.from([0xa7,0x0d,0x0d,0x0a]):'pass\n');
   const path=await realpath(file),{dev,ino}=await stat(path);
   return {extension,path,dev,ino};
  }));
  const windowsPython=await electron.evaluate(async(_,{threadId,files})=>{
   const before=globalThis.systemActions.length;
   globalThis.testFileOpenPlatform='win32';
   try{
    const results=[];
    for(const {extension,...file} of files){
     try{
      await globalThis.testPreview.execute({threadId,owner:'main:'+threadId},'open-file',file);
      results.push({extension,result:'dispatched'});
     }catch(error){results.push({extension,result:error.message});}
    }
    return {results,dispatches:globalThis.systemActions.length-before};
   }finally{delete globalThis.testFileOpenPlatform;}
  },{threadId,files:pythonFiles});
  assert.deepEqual(windowsPython,{
   results:pythonFiles.map(({extension})=>({extension,result:'preview_file_open_unsupported'})),dispatches:0,
  });
  console.log('PASS Windows Python Launcher associations never reach the system open stub');
  const host=await electron.firstWindow(),link=host.getByRole('link',{name:'离线原件',exact:true});
  const pages=()=>host.evaluate(thread=>window.homerBrowserPreview.list(thread),threadId);
  await host.waitForFunction(async id=>{const response=await fetch('/api/history/state');return response.ok&&(await response.json()).threadId===id;},threadId);
  const openPreview=host.getByRole('button',{name:'预览',exact:true});
  const home=host.locator('#canvas-panel');
  if(closeCommand){
   host.setDefaultTimeout(5000);
   await electron.evaluate(({ipcMain})=>{
    ipcMain.handle('homer:preview:hide-window',()=>globalThis.testWindow.hide());
   });
   const close=()=>electron.evaluate(()=>globalThis.testWindow.webContents.mainFrame.send('homer:preview:close-current'));
   const visible=()=>electron.evaluate(()=>globalThis.testWindow.isVisible());
   const markdown=host.getByRole('link',{name:'离线 Markdown',exact:true});
   await markdown.click();
   const heading=home.getByRole('heading',{name:'Offline Markdown'});
   await heading.waitFor();
   await host.getByRole('link',{name:'离线样式',exact:true}).click();
   await home.getByText(/nested.*color/).first().waitFor();
   await writeFile(text,'# Changed on disk');
   await host.getByRole('button',{name:'设置',exact:true}).click();
   await host.getByRole('button',{name:'关闭设置',exact:true}).waitFor();
   await close();
   await host.waitForTimeout(5100);
   assert.equal(await home.locator('.canvas-tab-close').count(),2);
   await host.getByRole('button',{name:'关闭设置',exact:true}).click();
   await host.waitForFunction(()=>!document.querySelector('[data-preview-settings-open],.desktop-settings-backdrop'));
   await host.locator('.composer-area [contenteditable=true]').first().focus();
   const reads=await electron.evaluate(()=>globalThis.reads);
   await close();
   await heading.waitFor();
   assert.equal(await electron.evaluate(()=>globalThis.reads),reads);
   await choosePreviewAction(host,'重新读取');
   const changed=home.getByRole('heading',{name:'Changed on disk'});
   await changed.waitFor();
   const cover=async()=>{
    await host.getByRole('link',{name:'离线样式',exact:true}).click();
    await home.getByText(/nested.*color/).first().waitFor();
    await close();
   };
   await host.getByRole('link',{name:'离线 HTML 源码',exact:true}).click();
   const source=home.locator('[data-preview-text]').getByText('First original',{exact:false}).first();
   await source.waitFor();
   await cover();await source.waitFor();
   await choosePreviewAction(host,'查看页面');
   await until(async()=>(await pages()).some(p=>p.title==='First original'&&!p.loading));
   await close();await changed.waitFor();
   await host.getByRole('link',{name:'本地目录',exact:true}).click();
   const directory=home.getByText('此文件夹无法预览。',{exact:true});
   await directory.waitFor();
   await cover();await directory.waitFor();
   await rename(folder,join(scratch,'previous-folder'));
   await home.getByRole('button',{name:revealLabel}).first().click();
   await home.getByRole('alert').first().waitFor();
   await cover();await home.getByRole('alert').first().waitFor();
   assert.equal(await directory.count(),0);
   await close();await changed.waitFor();
   await electron.evaluate(()=>globalThis.testWindow.setContentSize(500,780));
   await host.locator('#canvas-panel[aria-modal=true]').waitFor();
   await close();
   await home.waitFor({state:'detached'});
   assert.equal(await visible(),true);
   await close();
   await until(async()=>!await visible());
   await electron.evaluate(()=>{globalThis.testWindow.show();});
   assert.equal(await visible(),true);
   await electron.close();electron=undefined;
   assert.deepEqual(await exit,{code:0,signal:null});
   assert.equal(watchdogFired,false);
   return;
  }
  if(skillCards){
   const errors=[];
   host.on('pageerror',error=>errors.push(error.message));
   const chip=host.getByRole('link',{name:'$'+skillName,exact:true});
   await chip.waitFor({timeout:5000});
   await host.getByText('仅保存短名：$'+skillName,{exact:true}).waitFor({timeout:5000});
   assert.equal(await host.locator('.message-skill-chip').count(),1);
   assert.equal(await chip.locator('svg[aria-hidden=true]').count(),1);
   assert.equal(await chip.getAttribute('data-preview-target'),pathToFileURL(skillFile).href);
   await chip.scrollIntoViewIfNeeded();
   const drag=await chip.evaluate(el=>{
    const range=document.createRange();
    range.setStart(el.lastChild,0);
    range.setEnd(el.lastChild,1);
    const start=range.getBoundingClientRect();
    const tail=el.nextSibling;
    range.setStart(tail,tail.length-1);
    range.setEnd(tail,tail.length);
    const end=range.getBoundingClientRect();
    return {from:{x:start.left+1,y:start.top+start.height/2},to:{x:end.right,y:end.top+end.height/2}};
   });
   await host.mouse.move(drag.from.x,drag.from.y);
   await host.mouse.down();
   await host.mouse.move(drag.to.x,drag.to.y,{steps:12});
   await host.mouse.up();
   const selected='$'+skillName+skillSuffix;
   assert.equal(await host.evaluate(()=>window.getSelection().toString()),selected);
   assert.equal(await home.isVisible(),false);
   await host.keyboard.press(process.platform==='darwin'?'Meta+c':'Control+c');
   await until(async()=>await electron.evaluate(({clipboard})=>clipboard.readText())===selected);
   await host.screenshot({path:join(evidence,'message-skill-selection.png')});
   await host.evaluate(()=>window.getSelection().removeAllRanges());
   await chip.evaluate(el=>{
    el.click();
    el.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));
   });
   assert.equal(await home.isVisible(),false);
   await host.screenshot({path:join(evidence,'message-skill-card.png')});
   await chip.click();
   await home.getByRole('heading',{name:'合成 Skill 原件'}).waitFor();
   await host.screenshot({path:join(evidence,'message-skill-preview.png')});
   await home.getByRole('button',{name:'关闭SKILL.md',exact:true}).click();
   await home.waitFor({state:'hidden'});
   await host.waitForFunction(()=>document.activeElement?.matches('.message-skill-chip'));
   await host.keyboard.press('Enter');
   await home.getByRole('heading',{name:'合成 Skill 原件'}).waitFor();
   assert.deepEqual(errors,[]);
   await electron.close();electron=undefined;
   assert.deepEqual(await exit,{code:0,signal:null});
   assert.equal(watchdogFired,false);
   await writeFile(join(evidence,'message-skill-report.json'),JSON.stringify({exit:{code:0,signal:null},watchdog:watchdogFired}));
   return;
  }
  await link.waitFor();
  const newTab=home.getByRole('button',{name:'新建标签页',exact:true});
  const homeTab=home.getByRole('tab',{name:'打开内容',exact:true});
  const addressButton=home.getByRole('button',{name:/^打开网页/});
  const pickFile=home.getByRole('button',{name:/^查看文件/});
  const selectFile=async path=>{
   await until(()=>electron.evaluate(()=>typeof globalThis.finishPreviewPicker==='function'));
   await electron.evaluate((_,path)=>globalThis.finishPreviewPicker(path),path);
  };
  await openPreview.click();
  await home.getByRole('button',{name:/^收藏/}).waitFor();
  await host.screenshot({path:join(evidence,'desktop-preview-home.png')});
  const favoriteEntry=home.getByRole('button',{name:/^收藏/});
  await favoriteEntry.click();
  await home.getByRole('tab',{name:'收藏',selected:true}).waitFor();
  assert.equal(await homeTab.count(),0);
  await home.getByRole('button',{name:'关闭收藏',exact:true}).click();
  await openPreview.click();
  await host.locator('.conversation-header').getByRole('button',{name:'收藏',exact:true}).click();
  await newTab.click();
  await addressButton.click();
  const urlInput=host.getByRole('textbox',{name:'网页地址'});
  await urlInput.waitFor();
  await host.keyboard.press('Escape');
  await urlInput.waitFor({state:'hidden'});
  await host.waitForFunction(()=>document.activeElement?.textContent.includes('打开网页'));
  await addressButton.click();
  await urlInput.fill('file:///tmp/forbidden');
  await urlInput.press('Enter');
  await host.getByRole('alert').filter({hasText:'有效的 HTTP 或 HTTPS'}).waitFor();
  const localWeb='http://127.0.0.1:'+oldFrame.address().port+'/offline-destination';
  await electron.evaluate(()=>{globalThis.holdHomeAccept=true;});
  await urlInput.fill(localWeb);
  await urlInput.press('Enter');
  await home.locator('[role=tab][aria-label="Offline web destination"][aria-selected=false]').waitFor();
  await electron.evaluate(()=>{globalThis.holdHomeAccept=false;globalThis.releaseHomeAccept();});
  await home.getByRole('tab',{name:'Offline web destination',selected:true}).waitFor();
  assert.deepEqual(await home.getByRole('tab').evaluateAll(tabs=>tabs.map(tab=>tab.getAttribute('aria-label'))),['Offline web destination','收藏']);
  assert.equal(await homeTab.count(),0);
  assert.equal(await home.getByRole('tab',{name:'收藏',exact:true}).count(),1);
  const webPageId=(await pages()).find(page=>page.title==='Offline web destination').id;
  await newTab.click();
  await addressButton.click();
  await urlInput.fill(localWeb);
  await urlInput.press('Enter');
  await home.getByRole('tab',{name:'Offline web destination',selected:true}).waitFor();
  assert.equal(await homeTab.count(),0);
  assert.deepEqual((await pages()).map(page=>page.id),[webPageId]);
  await home.getByRole('button',{name:'关闭Offline web destination',exact:true}).click();
  await home.getByRole('tab',{name:'收藏',selected:true}).waitFor();
  await home.getByRole('button',{name:'关闭收藏',exact:true}).click();
  await home.waitFor({state:'hidden'});
  await openPreview.click();
  await pickFile.click();
  await selectFile(null);
  await host.waitForFunction(()=>document.activeElement?.textContent.includes('查看文件'));
  assert.deepEqual(await pages(),[]);
  await pickFile.click();
  await home.getByRole('button',{name:'收起预览'}).click();
  const beforeLateSelection=await electron.evaluate(()=>globalThis.reads);
  await selectFile(homeFile);
  await until(()=>electron.evaluate(()=>globalThis.lastHomeOpen?.page.source.messageId==='local-preview'&&globalThis.lastHomeOpen.page.id===globalThis.lastPreviewClose))
   .catch(async error=>{throw Error(error.message+' '+JSON.stringify(await electron.evaluate(()=>({opened:globalThis.lastHomeOpen,closed:globalThis.lastPreviewClose,error:globalThis.lastPreviewError}))));});
  assert.equal(await electron.evaluate(async(_,threadId)=>{
   try{
    await globalThis.testPreview.execute({threadId,owner:'main:'+threadId},'open',{pageId:globalThis.lastPreviewClose});
    return 'still-open';
   }catch(error){return error.message;}
  },threadId),'preview_page_unavailable');
  assert.equal(await electron.evaluate(()=>globalThis.reads),beforeLateSelection);
  await until(async()=>!(await pages()).length&&await openPreview.count()===1);
  await openPreview.click();
  await home.getByRole('heading',{name:'打开内容'}).waitFor();
  const sourceReads=[];
  const watchHomeRequest=request=>{if(new URL(request.url()).pathname==='/api/preview/message-file')sourceReads.push(request.url());};
  host.on('request',watchHomeRequest);
  await pickFile.click();
  await selectFile(homeFile);
  await home.getByRole('heading',{name:'首页选件原文'}).waitFor();
  assert.equal(await home.getByRole('button',{name:'批注',exact:true}).count(),0);
  assert.deepEqual(sourceReads,[]);
  host.off('request',watchHomeRequest);
  const accepted=(await pages()).find(page=>page.title==='home.md');
  const pending=await electron.evaluate((_,input)=>globalThis.probePendingHome(input),{threadId,url:localWeb});
  assert.equal(pending.created,true);
  assert.equal(pending.page.url,'');
  assert.ok(!(await pages()).some(page=>page.id===pending.page.id));
  const inspected=await electron.evaluate((_,{threadId,id})=>
   globalThis.testPreview.execute({threadId,owner:'main:'+threadId},'read',{pageId:id}),{threadId,id:accepted.id});
  assert.deepEqual(inspected.relatedPages,[]);
  await host.evaluate(input=>window.homerBrowserPreview.control(input),{threadId,pageId:pending.page.id,action:'close'});
  await host.evaluate(input=>window.homerBrowserPreview.control(input),{threadId,pageId:accepted.id,action:'close'});
  await home.getByRole('heading',{name:'打开内容',exact:true}).waitFor();
  await home.getByRole('button',{name:'收起预览',exact:true}).click();
  await home.waitFor({state:'hidden'});
  console.log('PASS Preview home URL, cancel, Markdown origin and late native selection');
  const fixedMessage=host.locator('[data-conversation-message="'+fixed.messageId+'"]');
  await fixedMessage.getByRole('button',{name:'预览 fixed-preview.html',exact:true}).click();
  await until(async()=>(await pages()).some(page=>page.title==='Fixed delivery'&&!page.loading));
  assert.equal(await electron.evaluate(()=>globalThis.fixedReads),1,'fixed HTML main document is read once');
  await host.locator('#canvas-panel').getByRole('button',{name:'更多',exact:true}).press('ArrowDown');
  await host.getByRole('menuitem',{name:'查看源码',exact:true}).press('Enter');
  await host.waitForFunction(()=>document.querySelector('#canvas-panel [data-preview-text]')?.textContent.includes('Saved version'),undefined,{timeout:5000})
   .catch(async error=>{throw Error((await host.locator('body').innerText()).slice(-3000)+'\n'+error.message);});
  assert.equal(await electron.evaluate(()=>globalThis.fixedReads),1,'fixed HTML source uses the same bytes');
  await until(()=>host.locator('#canvas-panel').getByRole('button',{name:'更多',exact:true}).evaluate(el=>el===document.activeElement));
  await host.locator('#canvas-panel').getByRole('button',{name:'更多',exact:true}).press('ArrowDown');
  await host.getByRole('menuitem',{name:'查看页面',exact:true}).press('Enter');
  await host.getByRole('button',{name:'重新加载'}).waitFor();
  await until(()=>host.locator('#canvas-panel').getByRole('button',{name:'更多',exact:true}).evaluate(el=>el===document.activeElement));
  await host.getByRole('button',{name:'重新加载'}).click();
  await until(async()=>(await pages()).some(page=>page.title==='Fixed delivery'&&!page.loading)&&await electron.evaluate(()=>globalThis.fixedReads)===2);
  f.app.store.db.prepare("UPDATE conversation_messages SET revokedAt=? WHERE id=?").run(Date.now(),fixed.messageId);
  await host.getByRole('button',{name:'重新加载'}).click();
  await host.getByRole('alert').filter({hasText:'交付版本不可用'}).waitFor();
  const handedOff=await electron.evaluate(async(_,{threadId,source,path})=>{
   const actor={threadId,owner:'main:'+threadId,requestId:'synthetic-legacy-origin',turnId:'synthetic-legacy-turn'};
   const preview=globalThis.testPreview;
   const page=await preview.execute(actor,'open',{source,localPath:path});
   return preview.execute(actor,'show',{pageId:page.id,control:'request-user'});
  },{threadId,source:agentSource,path:legacy});
  await host.getByRole('tab',{name:'Agent original',selected:true}).waitFor();
  const agentPage=electron.context().pages().find(page=>page.url().includes(handedOff.id));
  assert.ok(agentPage);
  await agentPage.getByRole('link',{name:'Agent resource',exact:true}).click();
  await host.waitForFunction(()=>document.querySelector('#canvas-panel [data-preview-text]')?.textContent.includes('color: navy'),undefined,{timeout:5000});
  const managedImage=host.getByRole('button',{name:'预览 管理目录内联图',exact:true});
  await managedImage.scrollIntoViewIfNeeded();
  await host.waitForFunction(()=>[...document.querySelectorAll('.message-image-action img')].some(img=>
   img.alt==='管理目录内联图'&&img.complete&&img.naturalWidth>0),undefined,{timeout:7000});
  const imageRequests=[];
  const onImageRequest=request=>{
   if(new URL(request.url()).pathname==='/api/preview/message-file')imageRequests.push(request.url());
  };
  host.on('request',onImageRequest);
  await managedImage.click();
  await host.waitForFunction(()=>[...document.querySelectorAll('#canvas-panel img')].some(img=>img.complete&&img.naturalWidth>0),undefined,{timeout:7000})
   .catch(async error=>{throw Error((await host.locator('#canvas-panel').innerText())+'\n'+error.message);});
  if(posixPermissions){
   await host.getByRole('button',{name:'预览 系统拒读内联图',exact:true}).click();
   await host.locator('#canvas-panel').getByText('本地文件访问受限',{exact:false}).first().waitFor();
  }
  host.off('request',onImageRequest);
  assert.deepEqual(imageRequests,[],'explicit inline image reads do not use the message-file gateway');
  console.log('PASS managed inline thumbnail loads, the native reader opens it, and OS denial remains visible');
  const readsBeforeOffline=await electron.evaluate(()=>globalThis.reads);
  await link.evaluate(anchor=>anchor.click());
  assert.equal(await electron.evaluate(()=>globalThis.reads),readsBeforeOffline,'script activation cannot open a file');
  await web.close();web=undefined;
  await link.click();
  function view(title){
   return electron.evaluate(async(_,title)=>{
    const contents=globalThis.testWindow.contentView.children.find(child=>child.webContents?.getTitle()===title)?.webContents;
    return contents&&await contents.executeJavaScript("getComputedStyle(document.querySelector('h1')).color");
   },title);
  }
  await until(async()=>await view('First original')==='rgb(1, 2, 3)');
  assert.equal(await electron.evaluate(()=>globalThis.reads),readsBeforeOffline+1);
  assert.equal(await electron.evaluate(()=>globalThis.resourceReads),2);
  const opened=(await pages()).find(page=>page.title==='First original');
  const claimed=await electron.evaluate(async(_,{threadId,pageId})=>{
   const actor={threadId,owner:'main:'+threadId,requestId:'synthetic-preview-handoff',turnId:'synthetic-preview-turn'};
   const preview=globalThis.testPreview;
   const page=await preview.execute(actor,'open',{pageId});
   const read=await preview.execute(actor,'read',{pageId,document:page.document});
   const foreign=await preview.execute({...actor,requestId:'synthetic-other-request'},'read',{pageId})
    .then(()=> 'allowed',error=>error.message);
   await preview.execute(actor,'show',{pageId,control:'release'});
   return {id:page.id,content:read.content,foreign};
  },{threadId,pageId:opened.id,url:opened.url});
  assert.equal(claimed.id,opened.id);
  assert.match(claimed.content,/Local fixture/);
  assert.equal(claimed.foreign,'allowed');
  const crossType=await electron.evaluate(async(_,{threadId,pageId,url})=>{
   const actor={threadId,owner:'main:'+threadId,requestId:'synthetic-cross-type',turnId:'synthetic-cross-type-turn'};
   const preview=globalThis.testPreview;
   const before=await preview.execute(actor,'read',{pageId});
   const destination=await preview.execute(actor,'navigate',{pageId,document:before.document,url});
   const original=await preview.execute(actor,'open',{pageId});
   return {original,destination};
  },{threadId,pageId:opened.id,url:'http://127.0.0.1:'+oldFrame.address().port+'/offline-web'});
  assert.equal(crossType.original.id,opened.id);
  assert.notEqual(crossType.destination.id,opened.id);
  assert.equal(crossType.destination.source.kind,'browser');
  assert.match(crossType.destination.url,/\/offline-destination$/);
  console.log('PASS local Preview opens a web target in the existing browser session');

  assert.equal(await electron.evaluate(()=>globalThis.reads),readsBeforeOffline+1,'handoff keeps the original page and its loaded bytes');
  await writeFile(file,html('Second original'));
  await choosePreviewAction(host,'查看源码');
  await host.locator('[data-preview-text]').getByText('First original',{exact:false}).first().waitFor();
  assert.equal(await electron.evaluate(()=>globalThis.reads),readsBeforeOffline+1,'source uses original loaded bytes');
  await host.getByRole('tab',{name:/First original/}).click();
  await host.getByRole('button',{name:'重新加载'}).click();
  await until(async()=>await view('Second original')==='rgb(1, 2, 3)');
  assert.equal(await electron.evaluate(()=>globalThis.reads),readsBeforeOffline+2,'refresh rereads the file exactly once');
  await host.waitForFunction(()=>!navigator.userActivation.isActive,undefined,{timeout:7000});
  const native=electron.context().pages().find(page=>page.url().includes(opened.id));
  assert.ok(native);
  await native.getByRole('link',{name:'Adjacent CSS',exact:true}).click();
  await host.locator('[data-preview-text]').getByText('nested/color.css',{exact:false}).first().waitFor();
  await choosePreviewAction(host,'重新读取');
  await host.locator('[data-preview-text]').getByText('nested/color.css',{exact:false}).first().waitFor();
  await host.getByRole('tab',{name:'Second original',exact:true}).click();
  const stale=await host.evaluate(input=>window.homerBrowserPreview.file(input),{threadId,page:{pageId:opened.id,document:opened.document}});
  assert.equal(stale.error,'preview_document_changed');
  await writeFile(file,'Plain text replaced native HTML');
  await host.getByRole('button',{name:'重新加载'}).click();
  await host.locator('[data-preview-text]').getByText('Plain text replaced native HTML',{exact:false}).first().waitFor();
  await writeFile(file,html('HTML restored'));
  await choosePreviewAction(host,'重新读取');
  await until(async()=>await view('HTML restored')==='rgb(1, 2, 3)');
  await until(()=>host.locator('#canvas-panel').getByRole('button',{name:'更多',exact:true}).evaluate(el=>el===document.activeElement));
  await writeFile(file,Buffer.from([0,1,2]));
  await host.getByRole('button',{name:'重新加载'}).click();
  await host.getByRole('alert').filter({hasText:'此文件暂不支持预览'}).waitFor();
  const fallback=host.locator('#canvas-panel .canvas-file-fallback:visible');
  const reveal=()=>fallback.getByRole('button',{name:revealLabel});
  const retry=fallback.getByRole('button',{name:'重试读取',exact:true});
  await reveal().waitFor();
  await writeFile(file,html('Delayed original')+'<iframe src="http://127.0.0.1:'+oldFrame.address().port+'"></iframe>');
  await retry.click();
  await until(()=>!!releaseFrame);
  await rm(file);
  await host.getByRole('button',{name:'重新加载'}).click();
  const missing=host.getByRole('alert').filter({hasText:'找不到本地文件'});
  await missing.waitFor();
  releaseFrame();
  await until(()=>electron.evaluate(()=>globalThis.testWindow.contentView.children
   .some(child=>child.webContents?.getTitle()==='Delayed original'&&!child.webContents.isLoading())));
  assert.equal(await missing.isVisible(),true,'old navigation cannot erase a newer file failure');
  await writeFile(file,html('Keyboard original'));
  await link.press('Enter');
  await until(async()=>await view('Keyboard original')==='rgb(1, 2, 3)');
  const htmlReadCount=await electron.evaluate(()=>globalThis.reads);
  const requests=[];
  host.on('request',request=>{if(new URL(request.url()).pathname.startsWith('/api/preview/'))requests.push(request.url());});
  await host.getByRole('link',{name:'离线 HTML 源码',exact:true}).click();
  await host.locator('[data-preview-text]').getByText('Keyboard original',{exact:false}).first().waitFor();
  await choosePreviewAction(host,'查看页面');
  await until(async()=>(await pages()).some(page=>page.title==='Keyboard original'&&page.id!==opened.id&&!page.loading));
  assert.equal(await electron.evaluate(()=>globalThis.reads),htmlReadCount+1,'HTML with source lines opens its page from the same read');
  await host.getByRole('link',{name:'离线 Markdown',exact:true}).click();
  await host.getByRole('heading',{name:'Offline Markdown'}).waitFor();
  const more=host.locator('#canvas-panel').getByRole('button',{name:'更多',exact:true});
  await choosePreviewAction(host,'查看源码');
  await host.locator('[data-preview-text=source]').waitFor();
  await choosePreviewAction(host,'查看排版');
  await host.getByRole('heading',{name:'Offline Markdown'}).waitFor();
  await writeFile(text,(await readFile(text,'utf8'))+'\n\nReloaded via Space');
  await more.click();
  await host.getByRole('menuitem',{name:'重新读取',exact:true}).press('Space');
  await host.getByText('Reloaded via Space',{exact:true}).waitFor();
  await until(()=>more.evaluate(el=>el===document.activeElement));
  await more.click();
  await host.getByRole('menuitem',{name:'用默认应用打开',exact:true}).click();
  await until(()=>electron.evaluate(()=>globalThis.systemActions.length===1));
  await more.click();
  await host.getByRole('menuitem',{name:/在\s*(Finder|文件资源管理器|文件夹)\s*中显示/}).click();
  await until(()=>electron.evaluate(()=>globalThis.systemActions.length===2));
  assert.deepEqual(await electron.evaluate(()=>globalThis.systemActions),[
   {kind:'open',path:await realpath(text)},{kind:'reveal',path:await realpath(text)},
  ]);
  await host.getByRole('link',{name:'相邻样式',exact:true}).click();
  await host.locator('[data-preview-text]').getByText('nested/color.css',{exact:false}).first().waitFor();
  const oldFallback=join(scratch,'fallback.html');
  await writeFile(oldFallback,'<title>Fallback direct original</title><h1>Original</h1>');
  const oldFallbackId=await electron.evaluate(async(_,{threadId,destination})=>{
   const preview=globalThis.testPreview;
   const page=await preview.execute({threadId,owner:'main:'+threadId},'open',{user:true,source:{kind:'message-file',messageId:'fixture-legacy',destination,title:'Fallback file'}});
   return page.id;
  },{threadId,destination:pathToFileURL(oldFallback).href});
  await until(async()=>(await pages()).some(page=>page.id===oldFallbackId&&page.directFile&&!page.loading&&page.title==='Fallback direct original'));
  console.log('PASS legacy desktop file open reuses native disk reading with the gateway closed');
  await host.getByRole('link',{name:'硬链接原件',exact:true}).click();
  await host.getByRole('heading',{name:'Offline Markdown'}).waitFor();
  await host.locator('#canvas-panel').getByRole('button',{name:'更多',exact:true}).click();
  await host.getByRole('menuitem',{name:/在\s*(Finder|文件资源管理器|文件夹)\s*中显示/}).click();
  await until(()=>electron.evaluate((_,path)=>globalThis.systemActions.some(action=>action.kind==='reveal'&&action.path===path),hard));
  const openDefault=async()=>{
   await more.click();
   await host.getByRole('menuitem',{name:'用默认应用打开',exact:true}).click();
  };
  await openDefault();
  await host.getByText('已向系统发送打开请求。',{exact:true}).waitFor({timeout:5000});
  await host.getByRole('link',{name:'系统关联文档',exact:true}).click();
  await host.locator('[data-preview-text]').getByText(/Ordinary original/).waitFor();
  await openDefault();
  await host.getByText('已向系统发送打开请求。',{exact:true}).waitFor();
  await host.getByRole('link',{name:'伪装系统关联文档',exact:true}).click();
  await host.locator('[data-preview-text]').getByText(/synthetic/).waitFor();
  await openDefault();
  await host.getByText('此文件类型暂不支持用默认应用打开。',{exact:true}).waitFor();
  await host.getByRole('link',{name:'可执行入口',exact:true}).click();
  await host.locator('[data-preview-text]').getByText('synthetic launcher',{exact:true}).waitFor();
  await more.click();
  await host.getByRole('menuitem',{name:/在\s*(Finder|文件资源管理器|文件夹)\s*中显示/}).waitFor();
  assert.equal(await host.getByRole('menuitem',{name:'用默认应用打开',exact:true}).count(),0);
  await host.keyboard.press('Escape');
  const systemActions=await electron.evaluate(()=>globalThis.systemActions);
  assert.deepEqual(systemActions,[
   {kind:'open',path:await realpath(text)},{kind:'reveal',path:await realpath(text)},
   {kind:'reveal',path:await realpath(hard)},{kind:'open',path:await realpath(hard)},
   {kind:'open',path:await realpath(associated)},
  ]);
  console.log('PASS native default application receives ordinary hard links and association-selected documents only');
  await host.getByRole('link',{name:'错误扩展名',exact:true}).click();
  await host.waitForFunction(()=>[...document.querySelectorAll('#canvas-panel img')].some(img=>img.complete&&img.naturalWidth>0),undefined,{timeout:8000})
   .catch(async error=>{throw Error((await host.locator('#canvas-panel').innerText())+'\n'+error.message);});
  await electron.evaluate(()=>globalThis.testWindow.setContentSize(390,760));
  await host.waitForFunction(()=>window.innerWidth===390);
  const toolbar=host.locator('#canvas-panel .preview-toolbar:visible');
  assert.equal(await toolbar.getByRole('button',{name:'缩小图片',exact:true}).count(),1);
  await more.click();
  await host.getByRole('menuitem',{name:'重新读取',exact:true}).waitFor();
  assert.ok(await more.evaluate(button=>{
   const geometry=button.getBoundingClientRect(),toolbar=button.closest('.preview-toolbar');
   return toolbar.getBoundingClientRect().right-geometry.right<=12
    && [...toolbar.querySelectorAll('button')].every(control=>(control.closest('.canvas-image-controls')??control).getBoundingClientRect().right<=geometry.right);
  }));
  await host.screenshot({path:join(evidence,'image-more-narrow.png')});
  await host.keyboard.press('Escape');
  await electron.evaluate(()=>globalThis.testWindow.setContentSize(1280,900));
  await host.getByRole('link',{name:'离线网页',exact:true}).click();
  await until(()=>electron.evaluate(()=>globalThis.testWindow.contentView.children.some(child=>child.webContents?.getTitle()==='Offline web destination')));
  const selectLink=name=>host.getByRole('link',{name,exact:true}).click();
  const dispatched=()=>electron.evaluate(()=>globalThis.systemActions.slice(5));
  const markdownTab=host.getByRole('tab',{name:'direct.md',exact:true});
  const assertRevealOnly=async()=>{assert.equal(await fallback.getByRole('button').count(),1);await reveal().waitFor();};
  const expectedReveals=[];
  const expectDispatch=async path=>{
   expectedReveals.push({kind:'reveal',path:await realpath(path)});
   await until(async()=>(await dispatched()).length===expectedReveals.length);
  };
  const folderDestination=pathToFileURL(folder).href;
  const agentDirectory=await electron.evaluate(async(_,{threadId,destination,folder})=>{
   const actor={threadId,owner:'worker:directory-fixture:1'};
   return globalThis.testPreview.execute(actor,'open',{localPath:folder,source:{
    kind:'message-file',messageId:'local-preview',destination,title:'Agent directory',
   }});
  },{threadId,destination:folderDestination,folder});
  assert.equal(agentDirectory.fileError,'file_type_or_size_denied');
  assert.equal(agentDirectory.hasOriginal,undefined);

  await link.click();
  await until(async()=>await view('Keyboard original')==='rgb(1, 2, 3)');
  await electron.context().pages().find(page=>page.url().includes(opened.id))
   .getByRole('link',{name:'打开文档目录',exact:true}).click();
  await fallback.getByRole('heading',{name:'资料目录',exact:true}).waitFor();
  await assertRevealOnly();
  await reveal().click();
  await expectDispatch(folder);

  await selectLink('本地目录');
  await fallback.getByRole('heading',{name:'资料目录',exact:true}).waitFor();
  await fallback.getByText('此文件夹无法预览。',{exact:true}).waitFor();
  await assertRevealOnly();
  assert.equal(await host.locator('#canvas-panel .preview-toolbar:visible').count(),0);
  await reveal().evaluate(button=>button.click());
  assert.deepEqual(await dispatched(),expectedReveals);
  const {dev,ino}=await stat(folder),destination=pathToFileURL(folderEntry).href;
  await host.evaluate(({threadId,destination,dev,ino})=>{
   const trigger=document.createElement('button');
   trigger.textContent='校验定位目标';
   trigger.dataset.previewTarget=destination+'-different';
   trigger.dataset.previewMessage='direct-html-fixture';
   trigger.style.cssText='position:fixed;top:100px;left:10px;z-index:2147483647';
   trigger.addEventListener('click',async event=>{
    const trusted=event.isTrusted&&navigator.userActivation.isActive;
    const result=await window.homerBrowserPreview.more({threadId,action:'reveal',
     file:{messageId:'direct-html-fixture',destination},localIdentity:{dev,ino,directory:true},
    }).then(()=> 'requested',error=>error.message);
    trigger.dataset.result=trusted+':'+result;
   },{once:true});
   document.body.append(trigger);
  },{threadId,destination,dev,ino});
  const mismatch=host.getByRole('button',{name:'校验定位目标'});
  await mismatch.click();
  await host.waitForFunction(()=>document.querySelector('[data-preview-target$="-different"]')?.dataset.result);
  assert.equal(await mismatch.getAttribute('data-result'),'true:preview_user_action_required');
  await mismatch.evaluate(button=>button.remove());
  assert.deepEqual(await dispatched(),expectedReveals);

  const held=destination=>electron.evaluate((_,value)=>{globalThis.holdFileInfo=value;},destination);
  const waitHeld=()=>until(()=>electron.evaluate(()=>!!globalThis.releaseFileInfo));
  const releaseHeld=()=>electron.evaluate(()=>globalThis.releaseFileInfo());
  await held(destination);
  await reveal().click();await waitHeld();
  await markdownTab.click();await host.getByRole('heading',{name:'Offline Markdown'}).waitFor();
  await releaseHeld();
  await expectDispatch(folder);
  assert.equal(await host.getByText('已请求在系统中显示文件。',{exact:true}).count(),0);
  await selectLink('本地目录');
  await reveal().waitFor();
  if(useSymlinks){
   await rm(folderEntry);await symlink(bundle,folderEntry);
  }else{
   await rename(folder,join(scratch,'previous-folder'));await mkdir(folder);
  }
  await reveal().click();
  await fallback.getByRole('alert').filter({hasText:'发生变化'}).waitFor();
  assert.equal(await reveal().count(),0);
  assert.deepEqual(await dispatched(),expectedReveals);
  await retry.click();
  await fallback.getByRole('heading',{name:useSymlinks?'Fixture.app':'资料目录',exact:true}).waitFor();
  await fallback.getByText(useSymlinks?bundleReason:'此文件夹无法预览。',{exact:true}).waitFor();
  await assertRevealOnly();
  await reveal().press('Enter');
  await expectDispatch(useSymlinks?bundle:folder);
  if(useSymlinks)await rm(folderEntry);else await rm(folder,{recursive:true});
  await reveal().click();
  await fallback.getByRole('alert').filter({hasText:'找不到本地文件'}).waitFor();
  if(useSymlinks)await symlink(folder,folderEntry);else await mkdir(folder);
  await retry.click();
  await fallback.getByRole('heading',{name:'资料目录',exact:true}).waitFor();
  await selectLink('应用包');
  await fallback.getByText(bundleReason,{exact:true}).waitFor();
  await assertRevealOnly();
  await selectLink('本地超限 ZIP');
  await fallback.getByText('本地文件 · 51.0 MiB',{exact:true}).waitFor();
  await fallback.getByText('文件超过 50 MiB 的预览上限。',{exact:true}).waitFor();
  await reveal().click();
  await expectDispatch(archive);
  if(posixPermissions){
   await selectLink('读盘失败');
   await fallback.getByRole('alert').filter({hasText:'本地文件访问受限'}).waitFor();
   await assertRevealOnly();
   await reveal().click();
   await expectDispatch(unreadable);
   await selectLink('核验失败');
   await fallback.getByRole('alert').filter({hasText:'本地文件访问受限'}).waitFor();
   assert.equal(await fallback.getByRole('button').count(),0);
   await chmod(privateFolder,0o700);
  }
  await selectLink('原生路径');
  await until(async()=>(await pages()).some(page=>page.title==='Keyboard original'&&page.source.destination===pathToFileURL(htmlAlias).href&&!page.loading));
  await held(pathToFileURL(htmlAlias).href);
  await choosePreviewAction(host,revealLabel);await waitHeld();
  await markdownTab.click();await host.getByRole('heading',{name:'Offline Markdown'}).waitFor();
  await releaseHeld();
  await until(()=>electron.evaluate(()=>globalThis.lastPreviewError?.endsWith('preview_document_changed')));
  assert.deepEqual(await dispatched(),expectedReveals);
  await selectLink('原生路径');
  await host.getByRole('button',{name:'重新加载'}).waitFor();
  if(useSymlinks){
   await rm(htmlAlias);await symlink(otherHtml,htmlAlias);
  }else{
   await rename(htmlAlias,join(scratch,'previous.html'));await rename(otherHtml,htmlAlias);
  }
  await choosePreviewAction(host,revealLabel);
  await fallback.getByRole('alert').filter({hasText:'发生变化'}).waitFor();
  assert.equal(await reveal().count(),0);
  await retry.click();
  await until(async()=>(await pages()).some(page=>page.title==='Retargeted HTML'&&!page.loading));
  await rm(htmlAlias);
  if(useSymlinks)await symlink(bundle,htmlAlias);else await mkdir(htmlAlias);
  await host.getByRole('button',{name:'重新加载'}).click();
  await fallback.getByText(useSymlinks?bundleReason:'此文件夹无法预览。',{exact:true}).waitFor();
  await assertRevealOnly();
  await reveal().click();
  await expectDispatch(useSymlinks?bundle:htmlAlias);
  const fallbackActions=await dispatched();
  assert.deepEqual(fallbackActions,expectedReveals);
  await host.screenshot({path:join(evidence,'local-application-bundle-fallback.png')});
  assert.deepEqual(requests,[]);
  await electron.close();electron=undefined;
  assert.deepEqual(await exit,{code:0,signal:null});
  assert.equal(watchdogFired,false);
  await writeFile(join(evidence,'desktop-direct-report.json'),JSON.stringify({exit:{code:0,signal:null},watchdog:watchdogFired,systemActions,fallbackActions,windowsPython,
   checks:['Preview home opens favorites and HTTP, cancels selection and discards stale selection without reading, displays unassociated Markdown',
    'fixed-version one read, source reuse, refresh and revoked version','offline local HTML, CSS and nested CSS',
    'source from loaded bytes','refresh across MIME change','legacy Agent page opens its resource after user handoff','known direct HTML page is readable by distinct requests','stale native document rejected','offline line-linked HTML, Markdown, native image and HTTP redirect',
    'offline system dispatch receives the canonical original','directory and application bundle fallback, ZIP budget and read/metadata denial',
    'original path rechecked for Canvas and native page, replacement and deletion recover on retry, switching suppresses stale native dispatch and Canvas feedback',
    'trusted activation on an unrelated target cannot reveal a directory, authenticated document links can, Agent directory open remains restricted',
    'zero Preview gateway requests after gateway exit']},null,2));
 }finally{
  clearTimeout(watchdog);
  releaseFrame?.();oldFrame.closeAllConnections();await new Promise(resolve=>oldFrame.close(resolve));
  if(electron)await electron.close();
  if(web)await web.close();
  await f.close();
  await chmod(privateFolder,0o700).catch(error=>{if(error.code!=='ENOENT')throw error;});
  await rm(scratch,{recursive:true,force:true});
 }
}
