import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { createReadStream, readFileSync, statSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

const root = process.argv[2];
const sha = '504ec3a0ddd1512956aac1d3cacaa2ca16756cf7';
const run = '47820251988';
const load = name => JSON.parse(readFileSync(join(root, name), 'utf8'));
const release = load('draft.json');
assert.equal(String(release.id), process.env.EXPECTED_RELEASE_ID);
assert.equal(release.tag_name, 'v0.2.9');
assert.equal(release.draft, true);
assert.equal(release.prerelease, false);
assert.equal(release.assets.length, 13);
const asset = release.assets.find(value => value.name === 'Homer-mac-arm64.zip');
assert.ok(asset);
assert.deepEqual([asset.id,asset.size,asset.digest], [845499497,468331331,'sha256:7604aebe810cafe5aefbca0aa7e1430835d856add2b17c9e00781cb12b588b6c']);
const manifest = load('release-manifest.json');
assert.deepEqual([manifest.gitSha, String(manifest.runId), manifest.attempt, manifest.version, manifest.build], [sha, run, 1, '0.2.9', 335]);
const arm = manifest.assets.find(item => item.platform === 'macos-arm64');
assert.ok(arm);
assert.deepEqual([arm.name, arm.bytes, arm.sha256, arm.minimumSystem], [asset.name, asset.size, asset.digest.replace(/^sha256:/, ''), '27.0']);
const archive = join(root, asset.name);
assert.equal(statSync(archive).size, arm.bytes);
const hash = createHash('sha256');
for await (const bytes of createReadStream(archive)) hash.update(bytes);
assert.equal(hash.digest('hex'), arm.sha256);
const sums = readFileSync(join(root, 'SHA256SUMS'), 'utf8').split('\n');
assert.ok(sums.includes(`${arm.sha256}  ${arm.name}`));
const receipt = load('desktop-build-result.json');
const entry = receipt.artifacts.find(item => basename(item.path) === arm.originalName);
assert.deepEqual([entry.bytes, entry.sha256], [arm.bytes, arm.sha256]);
assert.equal(receipt.signature, 'Developer ID; notarized and stapled');
execFileSync('/usr/bin/unzip', ['-tqq', archive], { stdio: 'inherit' });
execFileSync('/usr/bin/ditto', ['-x', '-k', archive, root], { stdio: 'inherit' });
const app = join(root, 'Homer.app');
const bundle = JSON.parse(readFileSync(join(app, 'Contents/Resources/desktop-manifest.json'), 'utf8'));
for (const record of [receipt, bundle]) {
  assert.deepEqual([record.gitSha, record.version, record.build, record.arch, record.preparation, record.publishable], [sha, '0.2.9', 335, 'arm64', false, true]);
  assert.deepEqual(record.account, { websiteOrigin: 'https://super-tree.com', gatewayOrigin: 'https://models.super-tree.com' });
}
const plist = join(app, 'Contents/Info.plist');
for (const [key,value] of [['CFBundleShortVersionString','0.2.9'],['CFBundleVersion','335'],['LSMinimumSystemVersion','27.0']]) {
  assert.equal(execFileSync('/usr/libexec/PlistBuddy', ['-c', `Print ${key}`, plist], { encoding: 'utf8' }).trim(), value);
}
execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', app], { stdio: 'inherit' });
execFileSync('/usr/bin/xcrun', ['stapler', 'validate', app], { stdio: 'inherit' });
execFileSync('/usr/sbin/spctl', ['--assess', '--type', 'execute', '--verbose=4', app], { stdio: 'inherit' });
writeFileSync(join(root, 'verified-arm.json'), JSON.stringify({ sha, run, attempt: 1, releaseId: release.id, assetId: asset.id, bytes: arm.bytes, sha256: arm.sha256, version: '0.2.9', build: 335, os: execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8' }).trim(), arch:'arm64', notarized:true, gatekeeper:true }, null, 2) + '\n');
