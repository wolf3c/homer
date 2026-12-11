// Real product component + data hook in an isolated page; all task data synthetic.
// No Homer service/runtime, account, models, business writes or application restart.
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {mkdtemp,readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {resolve,join} from 'node:path';
import {build} from 'esbuild';
import {openBrowser} from './helpers/image-zoom-browser.mjs';
import {overviewTask as task} from './task-status-browser-data.mjs';
const destination=resolve(process.env.HOMER_BROWSER_EVIDENCE??'.codex/scratch/task-status-count');
await mkdir(destination,{recursive:true});
const scratch=await mkdtemp(join(destination,'fixture-'));
const checks=[],errors=[];let chrome,server,page,performanceEvidence;
const roots=n=>({tasks:Array.from({length:n},(_,i)=>task('root-'+i,{creationOrder:49-i}))});
const ordinary=task('ordinary',{title:'整理采购要求',creationOrder:52,goal:'不应显示的目标',notes:'不应显示的工作笔记',workers:[]});
const mixed=task('mixed',{title:'核对供应商报价',creationOrder:51,hasExecutingWorker:true}),active=mixed.workers[0];
const uncertain={...active,id:'uncertain',run:{...active.run,workerId:'uncertain',id:'uncertain',phase:'uncertain'}};
mixed.workers.push(uncertain);
const stopping=task('stopping',{title:'修订合同条款',creationOrder:50});stopping.workers[0].run.stopRequestedAt=1;
const archived=task('archived',{title:'去年报价',creationOrder:70,state:'paused',historyState:'archived',hasExecutingWorker:true});archived.workers[0].run.status='succeeded';archived.workers[0].run.phase='ended';
const olderTitle='需要完整阅读的已归档事项标题'.repeat(4);
let snapshot={tasks:[ordinary,mixed,stopping],nextCursor:50},fail=false;
const paths=[],archivePath='/api/tasks/list/archived';
let historyMode='normal',releaseArchive,archiveReadHeld,liveTasks,failedPath,beforeLiveRead,recentTasks,recentRevision=1;

try{
 const entry=`import React,{useState} from 'react';import {createRoot} from 'react-dom/client';import {MessageCircle,Settings,PanelRight} from 'lucide-react';import {TaskStatusPopover} from './ui/task-status';import './ui/homer-styles.css';
 function Fixture(){const [connection,setConnection]=useState(true),[state,setState]=useState({threadId:'synthetic',interactions:[]}),[aside,setAside]=useState(null),[pinned,setPinned]=useState(true),[location,setLocation]=useState();window.statusFixture={revision:state.taskOverviewRevision,update:(connected=true,taskOverviewRevision,recent)=>{setConnection(connected);setState(s=>({...s,taskOverviewRevision,...(recent===undefined?{}:{features:recent?{taskRecentOrder:1}:{},history:{readEpoch:'epoch-fixture'}})}));},locate:taskId=>setLocation({taskId,threadId:'synthetic',readEpoch:'epoch-fixture'})};return <div className="conversation-workspace" style={{height:"100dvh"}}><div className="conversation conversation-panel"><header className="conversation-header"><span>荷马</span><div className="header-actions"><button aria-label="聊天"><MessageCircle/></button><button aria-label="设置"><Settings/></button><TaskStatusPopover wide={innerWidth>=700} pinned={pinned} onPinnedChange={setPinned} previewModal={false} state={state} location={location} onLocated={()=>setLocation(undefined)} refreshKey={state} connected={connection} asideContainer={aside} onBeforeLayoutChange={()=>{}}/><button aria-label="侧栏"><PanelRight/></button></div></header><main style={{padding:24,color:'#67645f'}}>合成任务验证 · 实际产品组件与读取逻辑</main></div><div className="status-aside-slot" ref={setAside}/></div>};createRoot(document.getElementById('root')).render(<Fixture/>);`;
 await build({stdin:{contents:entry,resolveDir:process.cwd(),sourcefile:'task-count-fixture.tsx',loader:'tsx'},bundle:true,outfile:join(scratch,'app.js'),platform:'browser',format:'esm',jsx:'automatic',loader:{'.webp':'dataurl'},logLevel:'silent'});
 const assets=new Map([['/',Buffer.from('<!doctype html><html lang="zh-CN"><meta charset="utf-8"><link rel="stylesheet" href="/app.css"><div id="root"></div><script type="module" src="/app.js"></script>')],['/app.js',await readFile(join(scratch,'app.js'))],['/app.css',await readFile(join(scratch,'app.css'))]]);
 server=createServer((req,res)=>{res.setHeader('Content-Type',req.url==='/'?'text/html; charset=utf-8':req.url==='/app.css'?'text/css':'text/javascript');if(assets.has(req.url))res.end(assets.get(req.url));else{res.statusCode=404;res.end();}});
 await new Promise(done=>server.listen(0,'127.0.0.1',done));const origin='http://127.0.0.1:'+server.address().port;
 // Exactly one launch attempt. An environment failure is recorded and never retried.
 chrome=await openBrowser(scratch,{mockKeychain:true});
 const routeFixture=async route=>{
  const url=new URL(route.request().url()),path=url.pathname;
  if(url.origin!==origin||route.request().method()!=='GET'){errors.push('unexpected_request');return route.abort();}
  if(!path.startsWith('/api/'))return route.continue();paths.push(path);
  if(recentTasks){
   const summary=path.match(/^\/api\/tasks\/([\w-]+)\/summary$/);
   if(summary){
    const item=recentTasks.find(task=>task.id===summary[1]);
    return route.fulfill({json:{historyState:item?.historyState}});
   }
   const match=path.match(/^\/api\/tasks\/list\/visible\/recent(?:\/before\/(\d+)-(\d+))?$/);
   if(path.startsWith('/api/tasks/list/around/')){
    const id=path.slice('/api/tasks/list/around/'.length),item=recentTasks.find(t=>t.id===id);
    const revision=recentRevision;
    await beforeLiveRead?.(path);
    return route.fulfill({json:{tasks:item?[item]:[],revision,readEpoch:'epoch-fixture'}});
   }
   if(match){
    await beforeLiveRead?.(path);
    if(path===failedPath)return route.fulfill({status:503});
    if(match[1]&&Number(match[1])!==recentRevision)return route.fulfill({status:409,json:{error:'task_overview_cursor_stale'}});
    const start=Number(match[2]??0),end=start+20;
    return route.fulfill({json:{tasks:recentTasks.slice(start,end),revision:recentRevision,readEpoch:'epoch-fixture',
     nextRecentCursor:recentTasks.length>end?recentRevision+'-'+end:undefined}});
   }
  }
  if(liveTasks){
   const match=path.match(/^\/api\/tasks(?:\/list\/(visible|archived)(?:\/before\/(\d+))?)?$/);
   if(!match){errors.push('unexpected_read '+path);return route.abort();}
   const view=match[1]??'visible',before=Number(match[2]??Number.MAX_SAFE_INTEGER);
   const matching=liveTasks.filter(task=>task.historyState===view&&task.creationOrder<before);
   await beforeLiveRead?.(path);
   if(path===failedPath)return route.fulfill({status:503});
   return route.fulfill({json:{tasks:matching.slice(0,20),nextCursor:matching.length>20?matching[19].creationOrder:undefined}});
  }
  if(path==='/api/tasks'){
   return fail?route.fulfill({status:503,body:'synthetic_failure'}):route.fulfill({json:snapshot});
  }
  if(path==='/api/tasks/list/visible/before/50')return route.fulfill({json:roots(20)});
  if(path===archivePath){
   const mode=historyMode;
   if(mode==='hold'||mode==='hold-empty')await new Promise(resolve=>{releaseArchive=resolve;archiveReadHeld?.();archiveReadHeld=undefined;});
   if(mode==='error')return route.fulfill({status:503});
   return route.fulfill({json:mode==='empty'||mode==='hold-empty'?{tasks:[]}:{tasks:[archived],nextCursor:70}});
  }
  if(path===archivePath+'/before/70')return route.fulfill({json:{tasks:[task('older',{title:olderTitle,creationOrder:69,historyState:'archived'})]}});
  errors.push('unexpected_read '+path);return route.abort();
 };
 const createPage=async (hasTouch,width=1440)=>{
  const context=await chrome.browser.newContext({viewport:{width,height:850},deviceScaleFactor:2,hasTouch});
  await context.route('**/*',routeFixture);
  const next=await context.newPage();next.setDefaultTimeout(10000);
  next.on('pageerror',error=>errors.push(error.message));
  await next.goto(origin);
  return next;
 };
 page=await createPage(false);
 let trigger=page.locator('#task-status-trigger'),panel=page.locator('#task-status-panel');
 const ok=(value,name)=>{assert.ok(value,name);checks.push(name);};
 const refresh=()=>page.evaluate(()=>document.dispatchEvent(new Event('visibilitychange')));
 const holdArchive=mode=>{historyMode=mode;return new Promise(resolve=>{archiveReadHeld=resolve;});};
 for(const width of [1440,390,320]){
  if(width===390){
   await page.context().close();page=await createPage(true,width);
   trigger=page.locator('#task-status-trigger');panel=page.locator('#task-status-panel');
  }
  await page.setViewportSize({width,height:850});await trigger.waitFor();
  await page.waitForFunction(w=>document.querySelector('#task-status-trigger')?.hasAttribute('aria-haspopup')===(w<700),width);
  if(await trigger.getAttribute('aria-expanded')!=='true'){await trigger.focus();await page.keyboard.press('Enter');}
  const current=panel.getByRole('region',{name:'当前事项',exact:true}),archive=panel.getByRole('region',{name:'已归档事项',exact:true});
  const toggle=panel.getByRole('button',{name:'已归档',exact:true}),normal=current.locator('[data-todo-id="ordinary"] [data-slot="task-status-row"]');
  await normal.waitFor();ok(await normal.innerText()==='整理采购要求','ordinary matter title only '+width);
  ok(await normal.evaluate(el=>{
   const row=el.getBoundingClientRect(),title=el.firstElementChild.getBoundingClientRect();
   return el.offsetHeight>=44&&Math.abs(row.top+row.bottom-title.top-title.bottom)<1;
  })&&await normal.locator('svg').count()===0,'zero Worker title is centered without metadata '+width);
  const rowHeight=()=>normal.evaluate(el=>el.closest('[data-todo-id]').offsetHeight);
  const height=await rowHeight();
  if(width===1440)await normal.click();else await normal.tap();
  ok(await rowHeight()===height&&await current.getByText(/完整标题|不应显示的|执行记录/).count()===0,'pressing the row reveals no content '+width);
  ok(await normal.evaluate(el=>el.tagName==='DIV'&&el.tabIndex===-1&&!el.hasAttribute('aria-pressed')),'current row has no disclosure control '+width);
  await toggle.waitFor();
  ok(await toggle.getAttribute('aria-expanded')==='false'&&await archive.count()===0,'archive starts collapsed '+width);
  const layout=await toggle.evaluate(button=>{
   const row=button.closest('.status-list').querySelector('[data-slot="task-status-row"]');
   const title=document.createRange(),label=document.createRange();
   title.selectNodeContents(row);
   label.selectNode([...button.childNodes].find(node=>node.textContent==='已归档'));
   const icon=button.querySelector('svg'),box=button.getBoundingClientRect();
   return {
    alignment:label.getBoundingClientRect().left-title.getBoundingClientRect().left,
    gap:icon.getBoundingClientRect().left-label.getBoundingClientRect().right,
    rowWidth:row.getBoundingClientRect().width,width:box.width,height:box.height,
    rotation:getComputedStyle(icon).rotate,
   };
  });
  ok(Math.abs(layout.alignment)<1&&Math.abs(layout.gap-4)<1,'archive label aligns with task titles and the arrow follows 4px after it '+width);
  ok(Math.abs(layout.width-layout.rowWidth)<1&&layout.height>=44&&layout.rotation==='none','collapsed archive spans the row with a right arrow '+width);
  if(width===1440)ok(paths.filter(path=>path.startsWith(archivePath)).join(',')===archivePath,'opening reads only the first archive batch');
  for(const task of [mixed,stopping]){
   const row=current.locator('[data-todo-id="'+task.id+'"] [data-slot="task-status-row"]');
   const count=row.getByRole('img',{name:task.workers.length+' 个 Worker',exact:true});
   ok(await row.getByText(task.title,{exact:true}).isVisible()&&await count.locator('svg.lucide-bot').count()===1,'Worker count uses queue icon '+width);
   ok(await row.getByRole('img',{name:'运行中',exact:true}).count()===(task===mixed?1:0),'only confirmed worker execution shows loading '+width);
  }
  const loading=current.getByRole('img',{name:'运行中',exact:true});
  ok(await loading.locator('svg').evaluate(el=>getComputedStyle(el).animationName!=='none'),'loading rotates '+width);
  await page.emulateMedia({reducedMotion:'reduce'});
  ok(await loading.locator('svg').evaluate(el=>getComputedStyle(el).animationName==='none'),'reduced motion keeps a static icon '+width);
  await page.emulateMedia({reducedMotion:'no-preference'});
  const list=panel.getByRole('region',{name:'事项列表'});
  const scroll=()=>list.evaluate(el=>el.scrollTop);
  await current.locator('[data-todo-id="root-9"]').waitFor();
  ok(await current.locator('[data-todo-id]').count()===23&&await normal.isVisible(),'underfilled first batch appends and keeps existing rows '+width);
  ok(await panel.getByRole('button',{name:/上一页|下一页/}).count()===0,'no pagination controls '+width);
  await toggle.scrollIntoViewIfNeeded();await toggle.focus();
  const position=await scroll(),start=paths.length;
  await toggle.press('Enter');const history=archive.locator('[data-todo-id="archived"]');await history.waitFor();
  ok(await toggle.getAttribute('aria-expanded')==='true'&&await toggle.locator('svg').evaluate(icon=>getComputedStyle(icon).rotate==='90deg'),'keyboard exposes expanded state '+width);
  await list.evaluate(el=>el.scrollTop=el.scrollHeight);
  const older=archive.getByText(olderTitle,{exact:true});
  await older.waitFor();
  ok(await older.evaluate(el=>getComputedStyle(el).whiteSpace==='normal'&&el.offsetHeight>21&&el.scrollHeight===el.offsetHeight),'archived long title remains readable '+width);
  ok(paths.slice(start).filter(path=>path.startsWith(archivePath)).join(',')===archivePath+'/before/70','archives read each batch once '+width);
  await toggle.press('Space');await archive.waitFor({state:'hidden'});
  ok(await current.locator('[data-todo-id]').count()===23&&Math.abs(await scroll()-position)<=1,'current rows and scroll retained '+width);
  const reopened=paths.length;
  await toggle.click({position:{x:layout.width-8,y:layout.height/2}});await history.waitFor();
  ok(paths.length===reopened&&await older.isVisible(),'reopens archive using the already loaded batches '+width);
  const historicalRow=history.locator('[data-slot="task-status-row"]');await historicalRow.click();
  ok(await historicalRow.getByText('去年报价',{exact:true}).isVisible()&&await historicalRow.getByRole('img',{name:'1 个 Worker'}).isVisible()&&await historicalRow.locator('button, [aria-expanded], .status-task-running').count()===0,'archived row shows count without execution or disclosure '+width);
  await page.screenshot({path:join(destination,'archived-'+width+'.png')});
  await toggle.click();await normal.scrollIntoViewIfNeeded();
  if(width===1440){
   const held=holdArchive('hold');
   await refresh();await held;
   await toggle.click();
   const oldRow=archive.locator('[data-todo-id="older"]');
   await oldRow.focus();
   await list.evaluate(el=>el.scrollTop=el.scrollHeight);
   const following=page.waitForResponse(r=>new URL(r.url()).pathname===archivePath+'/before/70');
   historyMode='normal';releaseArchive();
   await following;await page.waitForFunction(()=>document.activeElement?.dataset.todoId==='older');
   ok(await oldRow.isVisible(),'reopening during folded refresh retains the old page and its focus');
   await toggle.click();await normal.scrollIntoViewIfNeeded();
  }
  ok(await page.evaluate(()=>document.documentElement.scrollWidth)===width,'no horizontal overflow '+width);
  await page.screenshot({path:join(destination,'current-'+width+'.png')});
  if(width<700){await page.keyboard.press('Escape');await panel.waitFor({state:'hidden'});await page.waitForFunction(()=>document.activeElement?.id==='task-status-trigger');ok(await trigger.evaluate(el=>el===document.activeElement),'Escape restores focus '+width);}
 }
 await trigger.click();
 const currentList=()=>panel.getByRole('region',{name:'当前事项',exact:true});
 const currentFailure=()=>currentList().getByText('显示上次记录。',{exact:true});
 await currentList().getByText('整理采购要求',{exact:true}).waitFor();
 fail=true;
 const firstFailure=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/tasks'&&r.status()===503);
 await refresh();await firstFailure;
 ok(!(await currentList().getByRole('status').textContent()),'short refresh failure stays silent');
 await currentFailure().waitFor();
 ok(await currentFailure().evaluate(el=>!!el.previousElementSibling?.classList.contains('status-list-tail')),'persistent refresh notice follows the existing rows');
 ok(await panel.getByRole('button',{name:'重试'}).count()===0,'current refresh failure has no manual recovery control');
 fail=false;await currentFailure().waitFor({state:'hidden'});
 const toggle=()=>panel.getByRole('button',{name:'已归档',exact:true}),archive=()=>panel.getByRole('region',{name:'已归档事项',exact:true});
 await toggle().waitFor();
 await toggle().click();
 await archive().getByText('去年报价',{exact:true}).waitFor();
 const staleStarted=holdArchive('hold-empty');
 await page.evaluate(()=>window.statusFixture.update(true,1));await staleStarted;
 historyMode='normal';
 await page.evaluate(()=>window.statusFixture.update(true,2));
 await page.waitForFunction(()=>window.statusFixture.revision===2);
 const freshArchive=page.waitForRequest(r=>new URL(r.url()).pathname===archivePath);
 releaseArchive();await (await freshArchive).response();
 ok(await toggle().getAttribute('aria-expanded')==='true'&&await archive().getByText('去年报价',{exact:true}).isVisible(),'superseded empty archive response preserves opened archive');
 await toggle().click();
 const started=holdArchive('hold');
 await refresh();await started;await page.waitForFunction(()=>document.querySelector('.status-archive-toggle'));
 await toggle().click();await toggle().click();releaseArchive();
 ok(await toggle().getAttribute('aria-expanded')==='false'&&await archive().count()===0,'late archive response cannot reopen history');
 historyMode='error';await refresh();
 await toggle().click();await archive().getByText('显示上次记录。',{exact:true}).waitFor();
 ok(await panel.getByText('整理采购要求',{exact:true}).isVisible()&&await archive().getByText('去年报价',{exact:true}).isVisible(),'archive failure preserves known archive and current rows');
 ok(await panel.getByRole('button',{name:'重试'}).count()===0,'archive refresh failure has no manual recovery control');
 historyMode='empty';await toggle().focus();await toggle().waitFor({state:'hidden'});
 ok(await panel.locator('.status-list').evaluate(el=>el===document.activeElement),'focus moves to list when archive disappears');

 snapshot={tasks:[]};await refresh();const empty=()=>panel.getByRole('heading',{name:'暂无事项',exact:true});
 await empty().waitFor();
 await panel.locator('[data-empty="true"]').waitFor();
 const artwork=panel.locator('.status-empty img');
 await artwork.evaluate(img=>img.decode());
 ok(await artwork.evaluate(img=>img.alt===''&&img.naturalWidth>0)&&await toggle().count()===0,'confirmed empty shows decorative artwork without archive entry');
 await page.screenshot({path:join(destination,'empty-320.png')});
 await page.context().close();
 page=await createPage(true);
 trigger=page.locator('#task-status-trigger');panel=page.locator('#task-status-panel');
 await panel.locator('[data-empty="true"]').waitFor();
 await panel.locator('.status-empty img').evaluate(img=>img.decode());
 await page.screenshot({path:join(destination,'empty-desktop.png')});
 await page.evaluate(()=>window.statusFixture.update(false));
 await empty().waitFor({state:'hidden'});
 ok(await toggle().count()===0&&!await empty().isVisible(),'disconnect invalidates a prior empty reading');

 // Retry the first read of each list without treating an error as empty().
 historyMode='error';fail=true;
 await page.context().close();page=await createPage(true);
 trigger=page.locator('#task-status-trigger');panel=page.locator('#task-status-panel');
 await currentList().getByText('暂时无法显示事项。',{exact:true}).waitFor();
 ok(await empty().count()===0&&await toggle().count()===0,'first current failure does not show confirmed empty or archive entry');
 fail=false;
 await panel.getByText('暂时无法显示已归档事项。',{exact:true}).waitFor();
 ok(await empty().count()===0,'unknown archive stays distinct from confirmed empty');
 historyMode='normal';await toggle().click();await archive().getByText('去年报价',{exact:true}).waitFor();
 await page.screenshot({path:join(destination,'empty-current-with-archive.png')});
 await toggle().click();
 ok(await empty().isVisible(),'confirmed empty current remains compatible with archive');
 const longTitle='已有事项完整标题'.repeat(15);
 snapshot={tasks:[task('long',{title:longTitle,hasExecutingWorker:true})]};
 await refresh();
 const row=panel.locator('[data-todo-id="long"] [data-slot=task-status-row]');
 const loading=row.getByRole('img',{name:'运行中',exact:true});
 await loading.waitFor();
 ok(await row.evaluate(el=>{
  const text=el.querySelector('.status-task-title'),title=text.getBoundingClientRect();
  const icon=el.querySelector('.status-task-running').getBoundingClientRect();
  const count=el.querySelector('.status-task-workers').getBoundingClientRect();
  return title.height===21&&text.scrollWidth>text.clientWidth&&getComputedStyle(text).textOverflow==='ellipsis'&&title.right<=icon.left&&Math.abs(title.top+title.bottom-icon.top-icon.bottom)<1&&icon.bottom<=count.top&&el.scrollWidth<=el.clientWidth;
 })&&(await row.getAttribute('title'))===longTitle,'long title truncates beside icon and above count');
 await row.tap();
 ok(await panel.getByText(longTitle,{exact:true}).count()===1&&await panel.locator('.status-full-title').count()===0,'touch keeps a single truncated title');
 snapshot.tasks[0].headVersion++;
 snapshot.tasks[0].hasExecutingWorker=false;
 await page.evaluate(()=>window.statusFixture.update());
 await loading.waitFor({state:'hidden'});
 ok(await row.getByText(longTitle,{exact:true}).isVisible(),'matter revision preserves the title');
 snapshot.tasks[0].hasExecutingWorker=true;
 await page.evaluate(()=>window.statusFixture.update());
 await loading.waitFor();
 ok(true,'background state refresh removes and restores the badge');
 await page.evaluate(()=>window.statusFixture.update(false));await panel.getByRole('region',{name:'当前事项'}).getByText(/显示上次记录/).waitFor();ok(await row.isVisible()&&await loading.count()===0,'offline snapshot retains the row and hides the running icon');
 const offlineReads=paths.length;await toggle().click();await archive().getByText('显示上次记录。',{exact:true}).waitFor();
 ok((await archive().getByRole('status').innerText()).includes('显示上次记录')&&paths.length===offlineReads,'opening history offline waits for connection without reading');
 const reconnected=page.waitForResponse(response=>new URL(response.url()).pathname===archivePath);
 await page.evaluate(()=>window.statusFixture.update(true));await reconnected;await archive().getByText('去年报价',{exact:true}).waitFor();
 ok(paths.slice(offlineReads).includes(archivePath),'history loads when connection returns');
 ok(paths.includes('/api/tasks/list/visible/before/50')&&paths.includes(archivePath+'/before/70')&&paths.every(path=>path==='/api/tasks'||path.startsWith('/api/tasks/list/')),'pages read only the list endpoints');
 await page.context().close();
 liveTasks=Array.from({length:200},(_,i)=>task('live-'+i,{creationOrder:200-i,workers:[]}));
 page=await createPage(false);
 await page.setViewportSize({width:1440,height:850});
 panel=page.locator('#task-status-panel');
 const current=panel.getByRole('region',{name:'当前事项',exact:true});
 const rows=current.locator('[data-todo-id]'),scrollList=panel.getByRole('region',{name:'事项列表'});
 const notify=()=>page.evaluate(()=>window.statusFixture.update());
 const requestPaths=()=>paths.filter(path=>!path.startsWith(archivePath));
 const bottom=()=>scrollList.evaluate(el=>el.scrollTop=el.scrollHeight);
 const offset=id=>current.getByRole('region',{name:'合成任务 '+id,exact:true}).evaluate(el=>el.getBoundingClientRect().top-el.closest('.status-list').getBoundingClientRect().top);
 await rows.nth(19).waitFor();
 ok(await rows.count()===20,'starts with one real-sized batch');
 const unfocusedToggle=panel.getByRole('button',{name:'已归档',exact:true});
 const pointerArchive=task('pointer-archive',{creationOrder:201,historyState:'archived',workers:[]});
 liveTasks.unshift(pointerArchive);
 await notify();await unfocusedToggle.waitFor();
 const beforeOpen=requestPaths().length;
 await unfocusedToggle.evaluate(el=>el.click());
 await panel.getByText(pointerArchive.title,{exact:true}).waitFor();
 await bottom();
 await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
 ok(await rows.count()===20&&requestPaths().length===beforeOpen,'opening and reading archive without focus does not append current tasks');
 await unfocusedToggle.evaluate(el=>el.click());
 liveTasks.shift();
 failedPath='/api/tasks/list/visible/before/181';
 await scrollList.focus();
 await page.keyboard.press('End');
 const tailFailure=current.getByText('更多事项暂未加载。',{exact:true});
 await tailFailure.waitFor();
 ok(await rows.count()===20&&await current.getByRole('button',{name:'重试'}).count()===0,'failed append preserves rows without a manual recovery control');
 const retryPath=requestPaths().at(-1);
 await scrollList.evaluate(el=>el.scrollTop=0);
 const offTailReads=requestPaths().length;
 await new Promise(resolve=>setTimeout(resolve,2100));
 ok(requestPaths().length===offTailReads,'append retries pause away from the tail');
 failedPath=undefined;
 const retried=page.waitForRequest(r=>new URL(r.url()).pathname===retryPath);
 await bottom();await retried;await rows.nth(39).waitFor();
 ok(await tailFailure.count()===0,'append success clears the persistent notice');
 ok(retryPath==='/api/tasks/list/visible/before/181','automatic append recovery reads the same cursor');
 await rows.nth(10).scrollIntoViewIfNeeded();
 await scrollList.evaluate(el=>el.scrollTop=el.querySelector('[data-todo-id="live-10"]').offsetTop);
 const beforeOffset=await offset('live-10');
 assert.equal(await rows.count(),40,'retry resumes one batch and waits for the next scroll');
 liveTasks.unshift(task('newer',{creationOrder:201,workers:[]}));
 liveTasks[3].historyState='archived';liveTasks[3].revision++;
 liveTasks.splice(liveTasks.findIndex(task=>task.creationOrder===161),1);
 const beforeRebase=requestPaths().length;
 await notify();
 await current.locator('[data-todo-id="newer"]').waitFor();
 ok(await current.locator('[data-todo-id="live-2"],[data-todo-id="live-39"]').count()===0&&Math.abs(await offset('live-10')-beforeOffset)<=1,'rebase handles new, moved and deleted rows while preserving anchor');
 ok(requestPaths()[beforeRebase]==='/api/tasks','current rebase starts from the first page');

 let releaseRefresh,enteredRefresh;
 const blocked=new Promise(resolve=>{releaseRefresh=resolve;});
 const refreshStarted=new Promise(resolve=>{enteredRefresh=resolve;});
 beforeLiveRead=path=>{
  if(path==='/api/tasks'){enteredRefresh();return blocked;}
 };
 assert.equal(await rows.count(),40,'refresh fixture starts with two loaded batches');
 await notify();await refreshStarted;
 const afterHold=paths.length;
 await bottom();await notify();await notify();
 assert.equal(await rows.count(),40,'append waits for the in-flight refresh');
 beforeLiveRead=undefined;releaseRefresh();
 await rows.nth(59).waitFor();
 assert.deepEqual(paths.slice(afterHold,afterHold+2),['/api/tasks/list/visible/before/181','/api/tasks/list/visible/before/160']);
 ok(await rows.count()>=60,'visible tail appends during repeated state notifications');
 for(let i=80;i<=199;i+=20){await bottom();await rows.nth(i-1).waitFor();}
 await bottom();await rows.nth(197).waitFor();
 const deepCount=await rows.count();
 ok(deepCount===199,'reads all available rows in the 200-item fixture');
 const readStart=requestPaths().length,rebaseStart=performance.now();
 liveTasks[0].title='深读刷新后的新标题';
 await notify();
 await current.getByText('深读刷新后的新标题',{exact:true}).waitFor();
 performanceEvidence={loadedRows:deepCount,refreshReads:requestPaths().length-readStart,elapsedMs:Math.round(performance.now()-rebaseStart)};
 ok(performanceEvidence.refreshReads===10,'one read per covered batch during deep refresh');
 const exhausted=paths.length;await bottom();
 await page.evaluate(()=>new Promise(done=>requestAnimationFrame(()=>requestAnimationFrame(done))));
 ok(paths.length===exhausted,'exhausted list does not issue more requests');
 const archiveButton=panel.getByRole('button',{name:'已归档',exact:true});
 const liveArchive=panel.getByRole('region',{name:'已归档事项',exact:true});
 await archiveButton.scrollIntoViewIfNeeded();
 const savedPosition=await scrollList.evaluate(el=>{
  const top=el.getBoundingClientRect().top;
  const row=Array.from(el.querySelectorAll('[aria-label="当前事项"] [data-todo-id]')).find(row=>row.getBoundingClientRect().bottom>top);
  return row&&{id:row.dataset.todoId,offset:row.getBoundingClientRect().top-top};
 });
 await archiveButton.click();
 await liveArchive.locator('[data-todo-id="live-2"]').waitFor();
 const restored=liveTasks.find(task=>task.id==='live-2');
 restored.historyState='visible';restored.revision++;
 await notify();
 await current.locator('[data-todo-id="live-2"]').waitFor();
 await archiveButton.waitFor({state:'hidden'});
 ok(await panel.locator('[data-todo-id="live-2"]').count()===1,'restored task reappears once in the current list');
 const actualOffset=await offset(savedPosition.id);
 const atBottom=await scrollList.evaluate(el=>Math.abs(el.scrollHeight-el.clientHeight-el.scrollTop)<=1);
 ok(Math.abs(actualOffset-savedPosition.offset)<=1||atBottom&&actualOffset>savedPosition.offset,
  'archive removal preserves the current anchor within the remaining scroll range');
 const revision=(value,connected=true)=>page.evaluate(([value,connected])=>window.statusFixture.update(connected,value),[value,connected]);
 liveTasks[0].title='版本变更后的事项';
 await revision(1);
 await current.getByText('版本变更后的事项',{exact:true}).waitFor();
 const stable=paths.length;
 await revision(1);
 await revision(1);
 // Wait through the existing two-second list throttle before checking for an extra read.
 await new Promise(resolve=>setTimeout(resolve,2100));
 ok(paths.length===stable,'progress frames with the same overview revision do not reread the list');
 await revision(1,false);
 await panel.getByRole('region',{name:'当前事项'}).getByText(/显示上次记录/).waitFor();
 liveTasks[0].title='重连后核对的事项';
 const reconnectRead=page.waitForResponse(r=>new URL(r.url()).pathname==='/api/tasks'&&r.ok());
 await revision(1);await reconnectRead;
 await current.getByText('重连后核对的事项',{exact:true}).waitFor();
 // Enable the new contract on the same component after exercising the old host paths.
 liveTasks=Array.from({length:220},(_,i)=>task('recent-'+i,{creationOrder:220-i,workers:[]}));
 recentTasks=[...liveTasks];
 const startRecent=paths.length;
 await page.evaluate(()=>window.statusFixture.update(true,1,true));
 const recentHead='/api/tasks/list/visible/recent';
 await current.locator('[data-todo-id="recent-19"]').waitFor();
 ok(paths.slice(startRecent).includes(recentHead),'host capability selects the recent list path');
 for(let i=40;i<=200;i+=20){await bottom();await rows.nth(i-1).waitFor();}
 await scrollList.evaluate(el=>{const row=el.querySelector('[data-todo-id="recent-10"]');el.scrollTop+=row.getBoundingClientRect().top-el.getBoundingClientRect().top+1;});
 const movedAnchorOffset=await offset('recent-10');
 assert.ok(movedAnchorOffset<=0&&movedAnchorOffset>=-2,'the moved item is the first partly visible row');
 recentTasks.unshift(recentTasks.splice(10,1)[0]);
 recentRevision=2;
 let invalidateRefresh=true;
 beforeLiveRead=path=>{
  if(path===recentHead+'/before/2-40'&&invalidateRefresh){
   invalidateRefresh=false;
   recentRevision=3;
   recentTasks.unshift(recentTasks.pop());
  }
 };
 const invalidatedAt=paths.length;
 await revision(2);
 await page.waitForFunction(()=>document.querySelector('[data-todo-id]')?.dataset.todoId==='recent-219');
 ok(paths.slice(invalidatedAt).filter(path=>path===recentHead).length===2&&await rows.count()===200,'deep refresh restarts automatically after a stale cursor without another state frame');
 assert.deepEqual(await rows.evaluateAll(nodes=>nodes.map(row=>row.dataset.todoId)),recentTasks.slice(0,200).map(t=>t.id));
 const afterMove=await offset('recent-10');
 ok(Math.abs(afterMove-movedAnchorOffset)<=1,'refresh retains the anchor after it moves to the head ('+movedAnchorOffset+' to '+afterMove+' px)');
 beforeLiveRead=undefined;
 await page.evaluate(()=>window.statusFixture.locate('recent-210'));
 const back=panel.getByRole('button',{name:'返回事项列表'});
 await back.waitFor();
 ok(await panel.locator('[data-todo-id="recent-210"]').count()===1&&paths.filter(path=>path==='/api/tasks/list/around/recent-210').length===1,'deep reference uses one ID read');
 await back.click();
 let releaseLocation,enterLocation;
 const locationEntered=new Promise(resolve=>{enterLocation=resolve;});
 beforeLiveRead=path=>path==='/api/tasks/list/around/recent-211'?new Promise(resolve=>{releaseLocation=resolve;enterLocation();}):undefined;
 const locationRead=page.waitForRequest(r=>new URL(r.url()).pathname==='/api/tasks/list/around/recent-211');
 await page.evaluate(()=>window.statusFixture.locate('recent-211'));
 await locationRead;
 await locationEntered;
 recentRevision=4;
 await revision(4);
 await page.waitForFunction(()=>window.statusFixture.revision===4);
 releaseLocation();
 await panel.getByText('暂时无法定位所引用的事项。').waitFor();
 ok(await back.count()===0,'a known newer revision blocks a delayed location response in the same epoch');
 beforeLiveRead=undefined;
 // Verify notice lifetime through an automatic refresh after a stale append cursor.
 await page.context().close();
 recentRevision=1;
 page=await createPage(false);
 panel=page.locator('#task-status-panel');
 const refreshPanel=panel.getByRole('region',{name:'当前事项',exact:true});
 const refreshList=panel.getByRole('region',{name:'事项列表'});
 await page.evaluate(()=>window.statusFixture.update(true,1,true));
 await refreshPanel.locator('[data-todo-id]').nth(19).waitFor();
 const appendPath=recentHead+'/before/1-20';
 failedPath=appendPath;
 await refreshList.evaluate(el=>el.scrollTop=el.scrollHeight);
 const persistentAppend=refreshPanel.getByText('更多事项暂未加载。',{exact:true});
 await persistentAppend.waitFor();
 let enterHead,releaseHead;
 const headEntered=new Promise(resolve=>{enterHead=resolve;});
 const holdHead=new Promise(resolve=>{releaseHead=resolve;});
 beforeLiveRead=path=>{
  if(path===recentHead){enterHead();return holdHead;}
 };
 recentRevision=2;
 failedPath=undefined;
 const cursorExpired=page.waitForResponse(r=>new URL(r.url()).pathname===appendPath&&r.status()===409);
 try{
  await cursorExpired;
  await headEntered;
  ok(await persistentAppend.isVisible()&&await refreshPanel.locator('[data-todo-id]').count()===20,
   'stale append cursor keeps the notice and rows until the replacement read succeeds');
 }finally{releaseHead();}
 await persistentAppend.waitFor({state:'hidden'});
 beforeLiveRead=undefined;
 ok(await refreshPanel.locator('[data-todo-id]').count()>=20,'successful replacement clears the pagination notice');
 ok(errors.length===0,'no page errors or business writes');
}catch(error){errors.push(String(error.stack??error));process.exitCode=1;}
finally{
 const exit=await chrome?.finish();
 if(exit&&(!exit.confirmed||exit.code!==0||exit.watchdog||exit.forced)){errors.push('isolated Chrome did not exit normally');process.exitCode=1;}
 await writeFile(join(destination,'browser-results.json'),JSON.stringify({synthetic:true,checks,errors,performance:performanceEvidence,chrome:exit,realBrowserVerified:!!exit&&errors.length===0},null,2));
 await new Promise(done=>server?server.close(done):done());
 await rm(scratch,{recursive:true,force:true});
}
console.log(JSON.stringify({checks:checks.length,errors:errors.length,destination}));
