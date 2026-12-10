import test from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {mkdtempSync,rmSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {basename,dirname,isAbsolute,join} from 'node:path';
import {fileURLToPath} from 'node:url';

test('Sparkle refuses a staged candidate different from the current selection before using standard UI',t=>{
 assert.equal(process.platform,'darwin');
 const framework=process.env.HOMER_TEST_SPARKLE_FRAMEWORK;
 assert.ok(framework&&isAbsolute(framework)&&basename(framework)==='Sparkle.framework',
  'HOMER_TEST_SPARKLE_FRAMEWORK must point to the pinned Sparkle 2.10.1 framework');
 const version=execFileSync('/usr/libexec/PlistBuddy',['-c','Print CFBundleShortVersionString',join(framework,'Resources/Info.plist')],{encoding:'utf8',timeout:5000});
 assert.equal(version.trim(),'2.10.1');
 const work=mkdtempSync(join(tmpdir(),'homer-sparkle-regression-'));
 t.after(()=>rmSync(work,{recursive:true,force:true}));
 const executable=join(work,'sparkle-test'), sdk=dirname(framework);
 const fixture=fileURLToPath(new URL('./fixtures/desktop-update-sparkle.m',import.meta.url));
 execFileSync('/usr/bin/xcrun',['clang','-fobjc-arc','-F',sdk,'-framework','AppKit','-framework','Sparkle',
  '-Xlinker','-rpath','-Xlinker',sdk,fixture,'-o',executable],{timeout:60000});
 execFileSync(executable,{timeout:10000});
});
