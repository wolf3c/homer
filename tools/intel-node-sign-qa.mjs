import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const [binary, receipt] = process.argv.slice(2);
assert.match(process.env.SIGNING_IDENTITY ?? '', /^[0-9a-f]{40}$/i);
const hash = path => createHash('sha256').update(readFileSync(path)).digest('hex');
const started = performance.now();
const evidence = { arch: process.arch, unsignedSha256: hash(binary) };
let stage = 'sign';
try {
  console.log('Signing bundled Intel Node');
  execFileSync('/usr/bin/codesign', [
    '--force', '--sign', process.env.SIGNING_IDENTITY,
    '--timestamp=http://timestamp.apple.com/ts01', '--options', 'runtime',
    '--entitlements', 'packaging/electron/node-entitlements.plist', binary
  ], { stdio:'pipe', timeout:180000, killSignal:'SIGKILL' });
  evidence.signMilliseconds = Math.round(performance.now() - started);
  stage = 'verify';
  execFileSync('/usr/bin/codesign', ['--verify','--strict',binary], { stdio:'pipe', timeout:30000 });
  const digest = hash(binary);
  assert.notEqual(digest,evidence.unsignedSha256);
  evidence.signedSha256 = digest;
  stage = 'timestamp';
  const check = spawnSync('/usr/bin/codesign',['-dv','--verbose=4',binary],{encoding:'utf8',timeout:30000});
  assert.equal(check.status,0);
  assert.match(check.stderr,/^Timestamp=/m);
  assert.match(check.stderr,/^Authority=Developer ID Application:/m);
  assert.match(check.stderr,/flags=.*runtime/);
  evidence.timestamp = true;
  evidence.developerId = true;
  evidence.verified = true;
  console.log('Intel Node Developer ID signature, hardened runtime and timestamp verified');
} catch (error) {
  evidence.stage = stage;
  evidence.errorCode = error?.code === 'ETIMEDOUT' ? 'ETIMEDOUT' : typeof error?.status === 'number' ? `exit_${error.status}` : 'verification_failed';
  console.error(`Intel Node signing probe failed in ${stage}: ${evidence.errorCode}`);
  process.exitCode = 1;
} finally {
  evidence.totalMilliseconds = Math.round(performance.now() - started);
  writeFileSync(receipt,JSON.stringify(evidence,null,2)+'\n');
}
