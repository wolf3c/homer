import assert from 'node:assert/strict';
import {execFile, execFileSync} from 'node:child_process';
import {mkdtemp, mkdir, readFile, rm, stat, writeFile} from 'node:fs/promises';
import {createRequire} from 'node:module';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {promisify} from 'node:util';
import test from 'node:test';

const require = createRequire(import.meta.url);
const processor = process.env.HOMER_TRACE_PROCESSOR;
if (!processor) throw Error('performance_electron_requires_explicit_trace_processor');
const run = promisify(execFile);
const modulePath = resolve('packaging/electron/performance-trace.mjs');

test('isolated Electron records main and Preview during matched workloads', {timeout: 45_000}, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'homer-performance-electron-'));
  t.after(() => rm(directory, {recursive:true, force:true}));
  const home = join(directory, 'home');
  const profile = join(directory, 'profile');
  const entry = join(directory, 'main.cjs');
  await mkdir(home);
  await writeFile(entry, `
const {app, BrowserWindow, WebContentsView, contentTracing} = require('electron');
const {writeFile, stat} = require('node:fs/promises');
const {join} = require('node:path');
const {setTimeout: wait} = require('node:timers/promises');
app.setPath('userData', ${JSON.stringify(profile)});
app.whenReady().then(async () => {
  const {createDesktopPerformanceTrace} = await import(require('node:url').pathToFileURL(${JSON.stringify(modulePath)}).href);
  const directory = ${JSON.stringify(directory)};
  const main = new BrowserWindow({width:700,height:420,show:false,webPreferences:{sandbox:true,backgroundThrottling:false}});
  const preview = new WebContentsView({webPreferences:{sandbox:true,backgroundThrottling:false}});
  main.contentView.addChildView(preview);
  preview.setBounds({x:380,y:0,width:320,height:420});
  const views=[main.webContents,preview.webContents];
  const source='<title>synthetic-title-marker</title><div id="target">synthetic-message-marker</div>';
  await Promise.all(views.map(view=>view.loadURL('data:text/html,'+encodeURIComponent(source))));
  main.showInactive();
  const pids=views.map(view=>view.getOSProcessId());
  if(process.argv.includes('--homer-test-quit-pending-trace')){
    const dispatched=Promise.withResolvers();
    const pending=new Promise(()=>{});
    const recorder=createDesktopPerformanceTrace({directory:join(directory,'quit-pending'),tracing:{
      async startRecording(config){await contentTracing.startRecording(config);dispatched.resolve();return pending;},
      stopRecording(){console.log('QUIT_STOP_REQUESTED');return pending;}
    }});
    app.on('will-quit',()=>void recorder.stop());
    void recorder.start();
    await dispatched.promise;
    app.quit();
    return;
  }
  if(process.argv.includes('--homer-test-force-exit')){
    const force=createDesktopPerformanceTrace({tracing:contentTracing,directory:join(directory,'force')});
    await force.start();
    process.kill(process.pid,'SIGKILL');
    return;
  }
  const results=[];
  const trace=createDesktopPerformanceTrace({tracing:contentTracing,directory:join(directory,'captures'),report:value=>results.push(value)});
  const measurements=[];
  for(const recording of [false,true,true,false,false,true]){
    if(recording)await trace.start();
    const totalCPU=()=>app.getAppMetrics().reduce((sum,item)=>sum+item.cpu.cumulativeCPUUsage,0);
    const cpuBefore=totalCPU();
    const responseMs=[];
    let memoryKiB=0;
    for(let i=0;i<18;i++){
      const before=performance.now();
      await Promise.all(views.map(view=>view.executeJavaScript(\`
        (()=>{const target=document.getElementById('target');
        target.style.width=(target.clientWidth%150+20)+'px';target.offsetHeight;
        const end=performance.now()+22;while(performance.now()<end){}})()
      \`)));
      responseMs.push(performance.now()-before);
      memoryKiB=Math.max(memoryKiB,app.getAppMetrics().reduce((sum,item)=>sum+item.memory.workingSetSize,0));
      await wait(20);
    }
    const cpuSeconds=totalCPU()-cpuBefore;
    const stopAt=performance.now();
    if(recording)await trace.stop();
    responseMs.sort((a,b)=>a-b);
    measurements.push({recording,p95Ms:responseMs[Math.ceil(responseMs.length*.95)-1],memoryKiB,cpuSeconds,stopMs:performance.now()-stopAt,
      bytes:recording?(await stat(trace.file)).size:0});
  }
  const published=trace.file;
  let resolveExpiry;
  const expiryResult=new Promise(resolve=>{resolveExpiry=resolve;});
  const nativeStarted=Promise.withResolvers();
  const expiry=createDesktopPerformanceTrace({tracing:{
    async startRecording(config){await contentTracing.startRecording(config);nativeStarted.resolve();return new Promise(()=>{});},
    stopRecording:path=>contentTracing.stopRecording(path)
  },directory:join(directory,'expiry'),
    durationMs:700,report:resolveExpiry});
  void expiry.start();
  await nativeStarted.promise;
  preview.webContents.forcefullyCrashRenderer();
  const expiryStatus=(await expiryResult).status;
  const blocked=join(directory,'not-a-directory');
  await writeFile(blocked,'synthetic');
  const rejected=[];
  const failure=createDesktopPerformanceTrace({tracing:contentTracing,directory:blocked,report:value=>rejected.push(value.status)});
  await failure.start();
  await writeFile(join(directory,'receipt.json'),JSON.stringify({published,pids,mainPid:process.pid,measurements,
    statuses:results.map(result=>result.status),expiryStatus,rejected}));
  app.quit();
}).catch(error=>{console.error(error);app.exit(1);});
`);
  const binary = require('electron');
  const args = ['--use-mock-keychain', '--user-data-dir='+profile, entry];
  const env = {...process.env, HOME:home, USERPROFILE:home};
  await run(binary, args, {timeout:35_000,env});
  const receipt = JSON.parse(await readFile(join(directory,'receipt.json'),'utf8'));
  assert.deepEqual(receipt.statuses, ['saved','saved','saved']);
  assert.equal(receipt.expiryStatus, 'saved');
  assert.deepEqual(receipt.rejected, ['failed']);
  const quit=await run(binary,[...args,'--homer-test-quit-pending-trace'],{timeout:12_000,env});
  assert.equal(quit.stdout.match(/^QUIT_STOP_REQUESTED$/gm)?.length,1);
  await assert.rejects(stat(join(directory,'quit-pending','latest.pftrace')), {code:'ENOENT'});
  if (process.platform !== 'win32') {
    await assert.rejects(run(binary,[...args,'--homer-test-force-exit'],{timeout:12_000,env}),
      error=>error.signal==='SIGKILL');
    await assert.rejects(stat(join(directory,'force','latest.pftrace')), {code:'ENOENT'});
  }
  assert.equal(new Set(receipt.pids).size, 2);
  const sql = `select process.pid, count(*) as slices from slice
    join thread_track on slice.track_id=thread_track.id join thread using(utid) join process using(upid)
    where process.pid in (${[receipt.mainPid,...receipt.pids].join(',')}) group by process.pid;`;
  const query = statement => execFileSync(processor, ['query',receipt.published,statement], {encoding:'utf8'});
  const tracks = query(sql);
  for (const pid of [receipt.mainPid,...receipt.pids]) assert.match(tracks,new RegExp('\\b'+pid+'\\b'));
  if (process.platform !== 'win32') assert.equal((await stat(receipt.published)).mode & 0o777,0o600);
  t.diagnostic(JSON.stringify({measurements:receipt.measurements,tracks,
    traceStats:query("select name, sum(value) from stats where name in ('traced_buf_chunks_discarded','traced_buf_chunks_overwritten','traced_buf_trace_writer_packet_loss') group by name;"),
    markersInRawFile:(await readFile(receipt.published)).includes('synthetic-message-marker')}));
});
