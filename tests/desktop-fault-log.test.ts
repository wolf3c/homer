import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { safeDesktopFatalCode, writeDesktopFault } from '../src/desktop-fault-log.js';

const entry = new URL('../src/desktop-fault-log.ts', import.meta.url).href;

const scratch = resolve('.codex/scratch');
mkdirSync(scratch, {recursive: true});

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
