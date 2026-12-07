import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

const [binary, receipt] = process.argv.slice(2);
const { SIGNING_IDENTITY: identity, ...env } = process.env;
assert.match(identity ?? '', /^[0-9a-f]{40}$/i);
const sha = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const evidence = {
  arch: process.arch, unsignedSha256: sha(binary), policy:process.env.QA_POLICY,
  initial:process.env.QA_INITIAL, after540Seconds:process.env.QA_DELAYED,
  reunlocked:process.env.QA_REUNLOCKED === 'true'
};
const started = performance.now();

function summarizeStall(pid) {
  const ps = spawnSync('/bin/ps', ['-p',String(pid),'-o','state=','-o','time='], { encoding:'utf8', timeout:2500,env });
  const state = (ps.stdout ?? '').trim();
  const samplePath = join(dirname(receipt),'codesign.sample');
  const sampled = spawnSync('/usr/bin/sample',[String(pid),'2','1','-file',samplePath],{stdio:'ignore',timeout:5000,env});
  let categories;
  try {
    const stack = readFileSync(samplePath,'utf8');
    categories = {
      keychainOrSecurityAgent: /SecKeychain|SecurityAgent|securityd/i.test(stack),
      networking: /CFNetwork|Network\.framework|URLSession|timestamp/i.test(stack),
      kernelWait: /mach_msg|semaphore_wait|__psynch/i.test(stack)
    };
  } catch {}
  rmSync(samplePath,{force:true});
  return { processState:/^[A-Za-z+<>Ns]+\s+[0-9:.]+$/.test(state) ? state : null, sampleCollected:sampled.status===0, stackCategories:categories };
}
async function sign() {
  const child = spawn('/usr/bin/codesign', [
    '--force','--sign',identity,'--timestamp=http://timestamp.apple.com/ts01','--options','runtime',
    '--entitlements','packaging/electron/node-entitlements.plist',binary
  ], { stdio:'ignore', env });
  await new Promise((resolve,reject) => {
    const timeout = setTimeout(() => {
      evidence.stall = summarizeStall(child.pid);
      child.kill('SIGKILL');
      reject({ code:'ETIMEDOUT' });
    },180000);
    child.once('error',error => {clearTimeout(timeout);reject(error);});
    child.once('close',code => {
      clearTimeout(timeout);
      if(code===0) resolve();
      else reject({ code:'sign_failed',status:code });
    });
  });
}
try {
  await sign();
  evidence.signMilliseconds = Math.round(performance.now()-started);
  execFileSync('/usr/bin/codesign',['--verify','--strict',binary],{stdio:'pipe',timeout:30000,env});
  const details=spawnSync('/usr/bin/codesign',['-dv','--verbose=4',binary],{encoding:'utf8',timeout:30000,env});
  assert.equal(details.status,0);
  assert.match(details.stderr,/^Timestamp=/m);
  assert.match(details.stderr,/^Authority=Developer ID Application:/m);
  assert.match(details.stderr,/flags=.*runtime/);
  evidence.signedSha256=sha(binary);
  assert.notEqual(evidence.signedSha256,evidence.unsignedSha256);
  evidence.timestamp=true;
  evidence.developerId=true;
  evidence.verified=true;
} catch (error) {
  evidence.errorCode=error?.code==='ETIMEDOUT'?'ETIMEDOUT':typeof error?.status==='number'?`exit_${error.status}`:'verification_failed';
  process.exitCode=1;
} finally {
  evidence.totalMilliseconds=Math.round(performance.now()-started);
  const result=JSON.stringify(evidence,null,2)+'\n';
  writeFileSync(receipt,result);
  console.log(result);
}
