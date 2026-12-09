import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { safeDesktopFatalCode, writeDesktopFault, writePerformanceBatch } from '../src/desktop-fault-log.js';
import { DiagnosticBatch } from '../src/diagnostic-log.js';

const entry = new URL('../src/desktop-fault-log.ts', import.meta.url).href;

const scratch = resolve('.codex/scratch');
mkdirSync(scratch, {recursive: true});

test('diagnostics retain recent rows and report loss while the writer is blocked', () => {
  const writes:string[]=[];
  let done:(ok:boolean)=>void=()=>{};
  const batch=new DiagnosticBatch('synthetic-session',(lines,ack)=>{writes.push(lines);done=ack;});
  for(let index=0;index<300;index++)batch.write({index,event:index===100?'native_terminal':'host_work',bytes:'a'.repeat(900)});
  batch.close();
  assert.equal(writes.length,1,'one batch may be in flight');
  done(true);
  assert.equal(writes.length,2);
  assert.ok(writes.every(lines=>Buffer.byteLength(lines)<32*1024));
  const first=writes[0]!.split('\n').map(line=>JSON.parse(line));
  const last=writes[1]!.split('\n').map(line=>JSON.parse(line));
  assert.equal(first[0].index,0);
  assert.equal(last[0].event,'diagnostic_gap');
  assert.equal(first.length+last.length-1+last[0].dropped,300);
  assert.ok(last.some(row=>row.index===100&&row.event==='native_terminal'));
  assert.equal(last.at(-1).index,299);
  done(true);
});

test('electron-log preserves JSON lines across performance rotation within 2 MiB', t => {
  const runtime=mkdtempSync(join(scratch,'homer-fault-'));
  t.after(()=>rmSync(runtime,{recursive:true,force:true}));
  const folder=join(runtime,'gateway');
  const row=JSON.stringify({sample:'a'.repeat(900)});
  const batch=Array(35).fill(row).join('\n');
  for(let i=0;i<80;i++)writePerformanceBatch(runtime,batch);
  const files=readdirSync(folder).sort();
  assert.deepEqual(files,['performance.log','performance.old.log']);
  assert.ok(files.reduce((size,file)=>size+statSync(join(folder,file)).size,0)<=2*1024*1024);
  for(const name of files){
    const file=join(folder,name);
    assert.ok(readFileSync(file,'utf8').trimEnd().split(/\r?\n/).every(line=>line===row));
    if(process.platform!=='win32')assert.equal(statSync(file).mode&0o777,0o600);
  }
});

test('uncaught exception preserves the native exit and writes only approved fields', t => {
  const runtime = mkdtempSync(join(scratch,'homer-fault-'));
  t.after(() => rmSync(runtime, {recursive: true, force: true}));
  const script = `
    import {monitorDesktopFaults} from ${JSON.stringify(entry)};
    monitorDesktopFaults(process.argv[1]);
    const error = new TypeError('PRIVATE peer user content\\n    at ${new URL('../scripts/dev.mjs', import.meta.url).href}:999:1');
    error.stack += '\\n    at ${new URL('../scripts/dev.mjs', import.meta.url).href}:321:6';
    queueMicrotask(() => { throw error; });
  `;
  const child = spawnSync(process.execPath, ['--import','tsx','--input-type=module','--eval',script,runtime], {encoding:'utf8'});
  assert.equal(child.status,1,child.stderr);
  const file=join(runtime,'gateway','host-fatal.log');
  const line=readFileSync(file,'utf8');
  assert.doesNotMatch(line,/PRIVATE|file:\/\/|homer-fault-/);
  assert.deepEqual(JSON.parse(line),{
    at: JSON.parse(line).at, pid: child.pid, origin:'uncaughtException', error:'TypeError',
    module:'scripts/dev.mjs', line:321
  });
  if(process.platform!=='win32')assert.equal(statSync(file).mode&0o777,0o600);
  assert.equal(safeDesktopFatalCode('personalerrortext'),'other');
  assert.equal(safeDesktopFatalCode('engine_protocol_error'),'engine_protocol_error');
});

test('desktop logging is bounded and file failures do not emit private locations', t => {
  const runtime=mkdtempSync(join(scratch,'homer-fault-'));
  t.after(()=>rmSync(runtime,{recursive:true,force:true}));
  const folder=join(runtime,'gateway');
  mkdirSync(folder);
  for(const name of ['host-exit','host-fatal'] as const){
    writeFileSync(join(folder,name+'.log'),'x'.repeat(63*1024));
    writeDesktopFault(runtime,name,{sample:'a'.repeat(960)});
    writeDesktopFault(runtime,name,{sample:'b'.repeat(960)});
    writeDesktopFault(runtime,name,{sample:'oversized'.repeat(1024)});
  }
  const files=readdirSync(folder);
  assert.deepEqual(files.sort(),['host-exit.log','host-exit.old.log','host-fatal.log','host-fatal.old.log']);
  assert.ok(files.reduce((size,file)=>size+statSync(join(folder,file)).size,0)<=256*1024);
  const exitLog=readFileSync(join(folder,'host-exit.log'),'utf8');
  assert.deepEqual(JSON.parse(exitLog),{sample:'b'.repeat(960)});
  const blocked=join(runtime,'PRIVATE-dir');
  writeFileSync(blocked,'blocks directory creation');
  const script=`import {writeDesktopFault} from ${JSON.stringify(entry)}; writeDesktopFault(process.argv[1],'host-exit',{at:1});`;
  const child=spawnSync(process.execPath,['--import','tsx','--input-type=module','--eval',script,blocked],{encoding:'utf8'});
  assert.equal(child.status,0,child.stderr);
  assert.equal(child.stdout+child.stderr,'');
});
