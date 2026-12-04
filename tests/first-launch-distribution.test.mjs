import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {syncBuiltinESMExports} from 'node:module';
import {mkdtempSync,mkdirSync,readFileSync,writeFileSync,readdirSync,rmSync,symlinkSync,existsSync,lstatSync,renameSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {getStaticTOMLValue,parseTOML} from 'toml-eslint-parser';
import * as bundledSkills from '../src/first-launch.ts';
const {seedFirstLaunchSkills,syncDesktopBundledSkills}=bundledSkills;
const base=resolve('.codex/scratch/first-launch-distribution');mkdirSync(base,{recursive:true});
test('first-launch distribution copies all references and preserves an existing user directory',()=>{
 const dir=mkdtempSync(join(base,'complete-')),home=join(dir,'codex');try{seedFirstLaunchSkills(home);const target=join(home,'skills/homer-tool-management');assert.equal(existsSync(join(target,'.DS_Store')),false);assert.equal(readdirSync(join(target,'references')).length,8);for(const file of readdirSync(join(target,'references')))assert.equal(readFileSync(join(target,'references',file),'utf8'),readFileSync(join('.codex/skills/homer-tool-management/references',file),'utf8'));const entry=join(home,'skills/homer-tool-management/SKILL.md');writeFileSync(entry,'User maintained method');seedFirstLaunchSkills(home);assert.equal(readFileSync(entry,'utf8'),'User maintained method');}finally{rmSync(dir,{recursive:true,force:true});}
});

test('first-launch distribution refuses a linked destination and leaves outside content alone',()=>{
 const dir=mkdtempSync(join(base,'linked-')),home=join(dir,'codex'),outside=join(dir,'outside');try{mkdirSync(home);mkdirSync(outside);symlinkSync(outside,join(home,'skills'));assert.throws(()=>seedFirstLaunchSkills(home),/symlink/);assert.equal(existsSync(join(outside,'homer-tool-management')),false);}finally{rmSync(dir,{recursive:true,force:true});}
});

test('distribution rejects dangling and populated linked Skill targets without replacing them',()=>{
 const dir=mkdtempSync(join(base,'target-links-'));
 try{for(const dangling of [false,true]){const home=join(dir,String(dangling),'codex'),outside=join(dir,String(dangling),'outside');mkdirSync(join(home,'skills'),{recursive:true});if(!dangling)mkdirSync(outside);const target=join(home,'skills/homer-tool-management');symlinkSync(outside,target);assert.throws(()=>seedFirstLaunchSkills(home),/symlink/);assert.equal(lstatSync(target).isSymbolicLink(),true);if(!dangling)assert.deepEqual(readdirSync(outside),[]);}}
 finally{rmSync(dir,{recursive:true,force:true});}
});

test('distribution preserves an existing empty Skill directory without claiming it is ready',()=>{
 const dir=mkdtempSync(join(base,'existing-empty-')),home=join(dir,'codex'),target=join(home,'skills/homer-tool-management');
 try{mkdirSync(target,{recursive:true});seedFirstLaunchSkills(home);assert.deepEqual(readdirSync(target),[]);assert.equal(existsSync(join(target,'SKILL.md')),false);}
 finally{rmSync(dir,{recursive:true,force:true});}
});

test('archive Skill ships unchanged and existing edits or removal remain user-owned',()=>{
 const dir=mkdtempSync(join(base,'archive-')),home=join(dir,'codex'),entry=join(home,'skills/homer-archive-task/SKILL.md');
 try{seedFirstLaunchSkills(home);assert.equal(readFileSync(entry,'utf8'),readFileSync('.codex/skills/homer-archive-task/SKILL.md','utf8'));writeFileSync(entry,'User maintained archive method');seedFirstLaunchSkills(home);assert.equal(readFileSync(entry,'utf8'),'User maintained archive method');rmSync(entry);seedFirstLaunchSkills(home);assert.equal(existsSync(entry),false);}
 finally{rmSync(dir,{recursive:true,force:true});}
});

test('desktop startup replaces complete bundled directories and preserves everything outside their paths',()=>{
 const dir=mkdtempSync(join(base,'desktop-sync-')),home=join(dir,'codex'),skills=join(home,'skills');
 try{
  seedFirstLaunchSkills(home);
  const tool=join(skills,'homer-tool-management'),user=join(skills,'my-own-tool');
  writeFileSync(join(tool,'SKILL.md'),'local edit');
  writeFileSync(join(tool,'references/stale.md'),'removed from bundle');
  rmSync(join(skills,'homer-feedback'),{recursive:true});
  mkdirSync(user);
  writeFileSync(join(user,'SKILL.md'),'---\nname: homer-tool-management\ndescription: user skill\n---\n');
  const config='[[skills.config]]\npath = '+JSON.stringify(join(tool,'SKILL.md'))+'\nenabled = false\n';
  writeFileSync(join(home,'config.toml'),config);

  const failures=[];
  syncDesktopBundledSkills(home,(...args)=>failures.push(args));

  assert.deepEqual(failures,[]);
  assert.deepEqual(readdirSync(skills).sort(),['homer-archive-task','homer-feedback','homer-tool-management','my-own-tool']);
  assert.deepEqual(readFileSync(join(tool,'SKILL.md')),readFileSync('.codex/skills/homer-tool-management/SKILL.md'));
  assert.deepEqual(readdirSync(join(tool,'references')).sort(),readdirSync('.codex/skills/homer-tool-management/references').filter(n=>n!=='.DS_Store').sort());
  assert.deepEqual(readFileSync(join(skills,'homer-feedback/scripts/submit-feedback.mjs')),readFileSync('.codex/skills/homer-feedback/scripts/submit-feedback.mjs'));
  assert.match(readFileSync(join(user,'SKILL.md'),'utf8'),/user skill/);
  assert.equal(readFileSync(join(home,'config.toml'),'utf8'),config);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('desktop startup skips an abnormal managed path while other managed skills synchronize',()=>{
 const dir=mkdtempSync(join(base,'desktop-link-')),home=join(dir,'codex'),skills=join(home,'skills'),outside=join(dir,'outside');
 try{
  mkdirSync(skills,{recursive:true});mkdirSync(outside);
  const blocked=join(skills,'homer-tool-management');
  symlinkSync(outside,blocked,process.platform==='win32'?'junction':'dir');
  const failures=[];
  syncDesktopBundledSkills(home,(...args)=>failures.push(args));

  assert.deepEqual(failures,[['homer-tool-management','prepare']]);
  assert.equal(lstatSync(blocked).isSymbolicLink(),true);
  assert.deepEqual(readdirSync(outside),[]);
  assert.equal(existsSync(join(skills,'homer-feedback/SKILL.md')),true);
  assert.equal(existsSync(join(skills,'homer-archive-task/SKILL.md')),true);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('desktop startup repairs an interrupted directory replacement and removes its staging copy',()=>{
 const dir=mkdtempSync(join(base,'desktop-recover-')),home=join(dir,'codex');
 try{
  const fail=(...args)=>assert.fail(args.join(': '));
  syncDesktopBundledSkills(home,fail);
  const target=join(home,'skills/homer-feedback');
  const staging=join(home,'.homer-bundled-skills/homer-feedback');
  mkdirSync(join(staging,'next'),{recursive:true});
  writeFileSync(join(staging,'next/SKILL.md'),'incomplete');
  renameSync(target,join(staging,'previous'));

  syncDesktopBundledSkills(home,fail);

  assert.deepEqual(readFileSync(join(target,'SKILL.md')),readFileSync('.codex/skills/homer-feedback/SKILL.md'));
  assert.deepEqual(readFileSync(join(target,'scripts/submit-feedback.mjs')),readFileSync('.codex/skills/homer-feedback/scripts/submit-feedback.mjs'));
  assert.equal(existsSync(staging),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('desktop startup leaves unowned scratch content untouched',()=>{
 const dir=mkdtempSync(join(base,'desktop-scratch-')),home=join(dir,'codex');
 try{
  seedFirstLaunchSkills(home);
  const scratch=join(home,'.homer-bundled-skills');
  mkdirSync(scratch);
  writeFileSync(join(scratch,'user-file'),'user data');
  const skill=join(home,'skills/homer-feedback/SKILL.md');
  writeFileSync(skill,'old skill');
  const failures=[];
  syncDesktopBundledSkills(home,(...args)=>failures.push(args));

  assert.deepEqual(failures,[['skills','prepare']]);
  assert.deepEqual(readdirSync(scratch),['user-file']);
  assert.equal(readFileSync(join(scratch,'user-file'),'utf8'),'user data');
  assert.equal(readFileSync(skill,'utf8'),'old skill');
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('desktop startup never replaces a differently cased directory entry',()=>{
 const dir=mkdtempSync(join(base,'desktop-case-')),home=join(dir,'codex'),skills=join(home,'skills');
 try{
  const alias=join(skills,'HOMER-FEEDBACK');
  mkdirSync(alias,{recursive:true});
  writeFileSync(join(alias,'SKILL.md'),'user Skill');
  const aliasesCanonical=existsSync(join(skills,'homer-feedback'));
  const failures=[];
  syncDesktopBundledSkills(home,(...args)=>failures.push(args));

  assert.equal(readFileSync(join(alias,'SKILL.md'),'utf8'),'user Skill');
  assert.deepEqual(failures,aliasesCanonical?[['homer-feedback','prepare']]:[]);
  assert.equal(readdirSync(skills).includes('homer-feedback'),!aliasesCanonical);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('desktop startup restores the old directory when the new directory cannot be moved into place',t=>{
 const dir=mkdtempSync(join(base,'desktop-rollback-')),home=join(dir,'codex');
 const target=join(home,'skills/homer-feedback'),entry=join(target,'SKILL.md');
 const rename=fs.renameSync;
 try{
  seedFirstLaunchSkills(home);
  writeFileSync(entry,'previous edition');
  const failure=t.mock.method(fs,'renameSync',(source,destination)=>{
   if(destination===target&&source.endsWith(join('homer-feedback','next')))throw Error('synthetic_install_failure');
   return rename(source,destination);
  });
  syncBuiltinESMExports();
  try{
   const failures=[];
   syncDesktopBundledSkills(home,(...args)=>failures.push(args));
   assert.deepEqual(failures,[['homer-feedback','replace']]);
   assert.equal(readFileSync(entry,'utf8'),'previous edition');
  }finally{failure.mock.restore();syncBuiltinESMExports();}

  syncDesktopBundledSkills(home,(...args)=>assert.fail(args.join(': ')));
  assert.deepEqual(readFileSync(entry),readFileSync('.codex/skills/homer-feedback/SKILL.md'));
 }finally{rmSync(dir,{recursive:true,force:true});}
});

for(const [name,format,oldDirectory,explicitNew] of [
 ['native tables',entries=>entries.map(entry=>'[[skills.config]]\npath = '+JSON.stringify(entry.path)+'\nenabled = '+entry.enabled+'\n').join('\n'),true,false],
 ['inline config',entries=>'[skills]\nconfig = ['+entries.map(entry=>'{path = '+JSON.stringify(entry.path)+', enabled = '+entry.enabled+'}').join(', ')+']\n',false,true],
])test('archive Skill rename migrates an exact path disable in '+name,()=>{
 const dir=mkdtempSync(join(base,'archive-rename-')),home=join(dir,'codex'),skills=join(home,'skills');
 try{
  mkdirSync(skills,{recursive:true});
  const old=join(skills,'homer-archive-review'),next=join(skills,'homer-archive-task');
  if(oldDirectory){mkdirSync(old);writeFileSync(join(old,'SKILL.md'),'old bundle');}
  const oldPath=join(old,'SKILL.md'),newPath=join(next,'SKILL.md'),userPath=join(skills,'user-owned','SKILL.md');
  const config=join(home,'config.toml');
  writeFileSync(config,'# Keep this comment.\n'+format([{path:oldPath,enabled:false},
    {path:userPath,enabled:false},...(explicitNew?[{path:newPath,enabled:true}]:[])]));
  const failures=[];
  syncDesktopBundledSkills(home,(...args)=>failures.push(args));
  assert.deepEqual(failures,[]);
  assert.equal(existsSync(old),false);
  assert.match(readFileSync(join(next,'SKILL.md'),'utf8'),/name: homer-archive-task/);
  const migrated=readFileSync(config,'utf8');
  assert.equal(migrated.includes(oldPath),false);
  assert.ok(migrated.startsWith('# Keep this comment.\n'));
  const entries=getStaticTOMLValue(parseTOML(migrated)).skills.config;
  assert.deepEqual(entries.find(entry=>entry.path===newPath),{path:newPath,enabled:explicitNew});
  assert.deepEqual(entries.find(entry=>entry.path===userPath),{path:userPath,enabled:false});
  syncDesktopBundledSkills(home,(...args)=>failures.push(args));
  assert.deepEqual(failures,[]);
  assert.equal(readFileSync(config,'utf8'),migrated);
 }finally{rmSync(dir,{recursive:true,force:true});}
});

test('desktop cold restart completes an interrupted archive Skill rename',t=>{
 const dir=mkdtempSync(join(base,'archive-rename-retry-')),home=join(dir,'codex'),skills=join(home,'skills');
 const old=join(skills,'homer-archive-review'),target=join(skills,'homer-archive-task');
 const config=join(home,'config.toml'),rename=fs.renameSync;
 try{
  mkdirSync(old,{recursive:true});writeFileSync(join(old,'SKILL.md'),'previous edition');
  writeFileSync(config,'[[skills.config]]\npath = '+JSON.stringify(join(old,'SKILL.md'))+'\nenabled = false\n');
  const failure=t.mock.method(fs,'renameSync',(source,destination)=>{
   if(destination===target&&source.endsWith(join('homer-archive-task','next')))throw Error('synthetic_install_failure');
   return rename(source,destination);
  });
  syncBuiltinESMExports();
  try{
   const failures=[];
   syncDesktopBundledSkills(home,(...args)=>failures.push(args));
   assert.deepEqual(failures,[['homer-archive-task','replace']]);
   assert.equal(existsSync(old),false);
   assert.equal(existsSync(target),false);
   assert.equal(readFileSync(join(home,'.homer-bundled-skills/homer-archive-task/retired/SKILL.md'),'utf8'),'previous edition');
  }finally{failure.mock.restore();syncBuiltinESMExports();}
  syncDesktopBundledSkills(home,(...args)=>assert.fail(args.join(': ')));
  assert.match(readFileSync(join(target,'SKILL.md'),'utf8'),/name: homer-archive-task/);
  assert.deepEqual(getStaticTOMLValue(parseTOML(readFileSync(config,'utf8'))).skills.config,
    [{path:join(target,'SKILL.md'),enabled:false}]);
  assert.equal(existsSync(join(home,'.homer-bundled-skills/homer-archive-task')),false);
 }finally{rmSync(dir,{recursive:true,force:true});}
});
