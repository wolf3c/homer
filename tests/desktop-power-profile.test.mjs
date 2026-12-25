import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,rmSync,symlinkSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {recordDesktopPowerBuild,readDesktopPowerConfig,saveDesktopPowerConfig} from '../scripts/desktop-profile.mjs';

test('power preferences reuse the private desktop profile atomic update without losing other fields',t=>{
 const scratch=resolve('.codex/scratch/power-implementation/profile-tests');mkdirSync(scratch,{recursive:true});
 const root=mkdtempSync(join(scratch,'case-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const path=join(root,'desktop-profile.json'),before={format:2,modelSource:'codex',captureShortcut:'Control+1'};
 writeFileSync(path,JSON.stringify(before),{mode:0o600});assert.equal(readDesktopPowerConfig(root),undefined);
 const power={instanceId:'a'.repeat(64),preferences:{keepAwake:false,pollMessages:true,wakeScheduled:true,pollIntervalMinutes:15}};
 saveDesktopPowerConfig(root,power);assert.deepEqual(readDesktopPowerConfig(root),power);
 assert.deepEqual(JSON.parse(readFileSync(path,'utf8')),{...before,power});
 assert.equal(recordDesktopPowerBuild(root,342),true);
 assert.equal(recordDesktopPowerBuild(root,342),false);
 assert.equal(recordDesktopPowerBuild(root,341),false);
 assert.equal(recordDesktopPowerBuild(root,343),true);
 assert.deepEqual(JSON.parse(readFileSync(path,'utf8')),{...before,power,powerBuild:343});
 saveDesktopPowerConfig(root,power,344);
 assert.equal(recordDesktopPowerBuild(root,344),false);
 const other=join(root,'other.json');writeFileSync(other,'{}',{mode:0o600});rmSync(path);symlinkSync(other,path);
 assert.throws(()=>saveDesktopPowerConfig(root,power),/private_file/);assert.equal(readFileSync(other,'utf8'),'{}');
});
