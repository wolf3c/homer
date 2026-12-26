import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdirSync,mkdtempSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {createServer} from 'node:http';
import {createRequire} from 'node:module';
import os from 'node:os';
import {join,resolve} from 'node:path';
import {runReleaseDraft} from '../scripts/github-release-draft.mjs';
import {sparkleAppcast} from '../scripts/build-macos-update.mjs';
import yaml from 'js-yaml';

const context={repository:'wolf3c/homer',sha:'a'.repeat(40),version:'1.2.3',tag:'v1.2.3',build:300,runId:'123',attempt:1,target:'desktop-three'};
const targets=['macos-arm64','macos-x64','windows-x64'];
const digest=data=>createHash('sha256').update(data).digest('hex');

function fixture(t,prepared=true){
 const parent=resolve('.codex/scratch');mkdirSync(parent,{recursive:true});
 const root=mkdtempSync(join(parent,'release-draft-test-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 let release=prepared?{id:10,tag_name:context.tag,draft:true,body:`Source: ${context.sha}\nBuild: ${context.build}`,assets:[]}:undefined;const files=new Map(),calls=[],priorReleases=[];let tagSha=context.sha,corruptDownload=false;
 const fetch=async(url,options={})=>{
  const u=new URL(url),method=options.method??'GET';calls.push({path:u.pathname,method});
  const json=(value,status=200)=>new Response(JSON.stringify(value),{status,headers:{'content-type':'application/json'}});
  if(u.pathname.endsWith('/git/ref/tags/'+context.tag))return json({object:{type:'commit',sha:tagSha}});
  if(u.pathname.endsWith('/releases')&&method==='GET')return json([...(release?[release]:[]),...priorReleases]);
  if(u.pathname.endsWith('/releases')&&method==='POST'){
   if(release)return json({},422);
   const body=JSON.parse(options.body);assert.equal(body.draft,true);assert.equal(body.make_latest,'false');
   release={...body,id:10,assets:[]};return json(release,201);
  }
  if(u.pathname.endsWith('/releases/10')&&method==='GET')return release?json(release):json({},404);
  if(u.pathname.endsWith('/releases/10/assets')&&method==='GET')return json(release.assets);
  if(u.hostname==='uploads.github.com'&&method==='POST'){
   const name=u.searchParams.get('name');assert.ok(!files.has(name),'must not overwrite');
   const chunks=[];if(Buffer.isBuffer(options.body))chunks.push(options.body);else for await(const chunk of options.body)chunks.push(Buffer.from(chunk));
   const data=Buffer.concat(chunks),asset={id:files.size+1,name,size:data.length,digest:'sha256:'+digest(data),state:'uploaded'};
   files.set(name,data);release.assets.push(asset);return json(asset,201);
  }
  const id=Number(u.pathname.split('/').at(-1)),asset=release?.assets.find(row=>row.id===id);
  if(asset&&method==='GET')return new Response(corruptDownload?Buffer.from('corrupt'):files.get(asset.name));
  throw Error('unexpected_request: '+method+' '+u.pathname);
 };
 function receipt(target,sparkle=false,minimumMacOS){
  const windows=target==='windows-x64',arch=target.endsWith('arm64')?'arm64':'x64';
  const directory=join(root,target);mkdirSync(directory,{recursive:true});
  const artifacts=[],add=(name,data)=>{const path=join(directory,name);writeFileSync(path,data);artifacts.push({path,bytes:Buffer.byteLength(data),sha256:digest(data)});};
  add(`Homer-${windows?'win32':'darwin'}-${arch}-${context.version}.${windows?'exe':'zip'}`,'synthetic sealed package '+target);
  if(windows){const name=`Homer-win32-x64-${context.version}.exe`,body=readFileSync(join(directory,name)),sha512=createHash('sha512').update(body).digest('base64');add('latest.yml',yaml.dump({version:context.version,files:[{url:name,sha512,size:body.length}],path:name,sha512}));}
  if(!windows)add('RELEASES.json',JSON.stringify({currentRelease:context.version,releases:[{version:context.version,updateTo:{version:context.version,pub_date:'2026-11-05T00:00:00Z',url:'https://example.invalid/old-name.zip'}}]}));
  const value={version:context.version,build:context.build,gitSha:context.sha,arch,...(windows?{platform:'win32'}:{minimumMacOS:minimumMacOS??(arch==='arm64'?'27.0':'13.0')}),preparation:false,publishable:true,appId:'app.homer.desktop',releaseChannel:'stable',signature:windows?'unsigned Windows; native acceptance unverified':'Developer ID; notarized and stapled',bundle:'/private/runner/app',artifacts};
  if(sparkle){
   value.sparkleUpdate=1;
   add(`sparkle-${arch}.xml`,sparkleAppcast({...value,bytes:artifacts[0].bytes,
    url:`https://github.com/${context.repository}/releases/download/${context.tag}/Homer-mac-${arch}.zip`,signature:'A'.repeat(86)+'=='}));
  }
  const receiptPath=join(directory,'desktop-build-result.json');writeFileSync(receiptPath,JSON.stringify(value));
  return {directory,receiptPath,value};
 }
 let staged;
 const run=async(mode,changes={},input={})=>{
  const params={...context,releaseId:10,releaseAttempt:changes.attempt??context.attempt,...changes};
  if(mode==='upload'&&input.receiptPath){
   const stageDirectory=join(mkdtempSync(join(root,'single-')),'stage');
   await runReleaseDraft('stage',params,{...input,stageDirectory});
   input={stageDirectory,fetch:input.fetch??fetch};
  }
  if(mode==='upload')staged=input.stageDirectory;
  return runReleaseDraft(mode,params,{fetch,token:'synthetic',stageDirectory:staged,...input});
 };
 async function stageAll({selected=targets,sparkle=()=>false,attempt=1}={}){
  const stageDirectory=mkdtempSync(join(root,'transfer-'));
  const folder=target=>join(stageDirectory,`desktop-stage-${target}-${context.sha}-${context.runId}-${attempt}`);
  await Promise.all(selected.map(target=>runReleaseDraft('stage',{...context,target,attempt},{
   ...receipt(target,sparkle(target)),stageDirectory:folder(target),fetch:()=>assert.fail('no network during staging'),
  })));
  return {stageDirectory,folder};
 }
 function setAsset(name,body){
  const asset=release.assets.find(file=>file.name===name);
  Object.assign(asset,{size:body.length,digest:'sha256:'+digest(body)});files.set(name,body);
 }
 function removeAsset(name){files.delete(name);release.assets=release.assets.filter(file=>file.name!==name);}
 return {run,stageAll,receipt,files,calls,priorReleases,assets:()=>release.assets,transport:fetch,setAsset,removeAsset,published:()=>{release.draft=false;},wrongTag:()=>{tagSha='b'.repeat(40);},corrupt:()=>{corruptDownload=true;}};
}

test('Sparkle adds both architecture feeds while preserving the two legacy macOS update feeds',async t=>{
 const f=fixture(t);
 await f.run('upload',{sparkleUpdates:true},await f.stageAll({sparkle:target=>target.startsWith('macos-')}));
 await f.run('finalize');
 assert.equal(f.files.size,15);
 const manifest=JSON.parse(f.files.get('release-manifest.json'));
 for(const arch of ['arm64','x64']){
  const feed=f.files.get(`sparkle-${arch}.xml`).toString();
  assert.ok(feed.includes('/releases/download/v1.2.3/Homer-mac-'+arch+'.zip'));
  assert.ok(feed.includes('<sparkle:version>300</sparkle:version>'));
  assert.ok(manifest.updateFeeds.some(file=>file.name===`sparkle-${arch}.xml`));
  assert.ok(f.files.has(`latest-${arch}-mac.yml`)&&f.files.has(`RELEASES-darwin-${arch}.json`));
 }
});

test('release refuses to enable Sparkle on only one macOS architecture',async t=>{
 const f=fixture(t);
 const input=await f.stageAll({sparkle:target=>target==='macos-arm64'});
 await assert.rejects(()=>f.run('upload',{},input),/release_sparkle_arches_mismatch/);
 assert.equal(f.files.size,0);
 assert.ok(!f.files.has('release-manifest.json'));
});

test('prior public Sparkle release keeps both appcasts required even if Latest goes back',async t=>{
 const f=fixture(t);
 f.priorReleases.push(
  {tag_name:'v1.0.0',draft:false,assets:[]},
  {tag_name:'v1.1.0',draft:false,assets:[{name:'sparkle-arm64.xml'},{name:'sparkle-x64.xml'}]},
 );
 await assert.rejects(()=>f.run('check'),/release_sparkle_feeds_required/);
 await assert.rejects(()=>f.run('check',{target:'macos-x64',sparkleUpdates:true}),/release_sparkle_requires_all_desktop_targets/);
 await f.run('check',{sparkleUpdates:true});
 const input=await f.stageAll();
 await assert.rejects(()=>f.run('upload',{},input),/release_sparkle_feeds_required/);
 assert.equal(f.files.size,0);
 assert.ok(!f.files.has('release-manifest.json'));
});

test('macOS 14 Intel receipt cannot reach the Ventura legacy feeds',async t=>{
 const f=fixture(t),target='macos-x64';
 await assert.rejects(()=>f.run('upload',{target},f.receipt(target,false,'14.0')),/release_legacy_macos_floor_changed/);
 assert.ok(f.calls.every(row=>row.method==='GET'));
});

test('preflight is read only and rejects a moved tag before building',async t=>{
 const f=fixture(t);await f.run('check');assert.ok(f.calls.every(row=>row.method==='GET'));
 f.wrongTag();await assert.rejects(()=>f.run('check'),/release_tag_sha_mismatch/);
});

test('preflight resolves annotated tags and finds releases beyond the first page',async t=>{
 const f=fixture(t);await f.run('upload',{target:'windows-x64'},f.receipt('windows-x64'));f.published();
 const transport=(url,options)=>{
  const u=new URL(url),json=value=>new Response(JSON.stringify(value));
  if(u.pathname.includes('/git/ref/tags/'))return json({object:{type:'tag',sha:'c'.repeat(40)}});
  if(u.pathname.includes('/git/tags/'))return json({object:{type:'commit',sha:context.sha}});
  if(u.pathname.endsWith('/releases')&&u.searchParams.get('page')==='1')return json(Array.from({length:100},(_,i)=>({tag_name:'other-'+i})));
  return f.transport(url,options);
 };
 await assert.rejects(()=>f.run('check',{}, {fetch:transport}),/release_must_remain_draft/);
});

test('preflight rejects an occupied draft from another attempt before rebuilding',async t=>{
 const f=fixture(t);await f.run('upload',{target:'macos-arm64'},f.receipt('macos-arm64'));
 const count=f.calls.length;
 await assert.rejects(()=>f.run('check',{attempt:2}),/release_manifest_identity_invalid/);
 for(const change of [{attempt:2},{runId:'234'},{build:301}])await assert.rejects(()=>f.run('prepare',change),/release_manifest_identity_invalid/);
 assert.ok(f.calls.slice(count).every(row=>row.method==='GET'));
 await f.run('check');
});

test('preflight refuses a partial upload without a provenance manifest',async t=>{
 const f=fixture(t),transport=(url,options)=>new URL(url).searchParams.get('name')==='release-manifest-macos-arm64.json'?new Response('',{status:503}):f.transport(url,options);
 await assert.rejects(()=>f.run('upload',{target:'macos-arm64'},{...f.receipt('macos-arm64'),fetch:transport}),/release_request_failed: 503/);
 await assert.rejects(()=>f.run('check'),/release_draft_incomplete/);
 assert.ok(!f.files.has('release-manifest.json'));
});

test('only prepare creates a draft, reuses an empty one and stops on ambiguous tags or a creation conflict',async t=>{
 const f=fixture(t,false);
 await assert.rejects(()=>f.run('upload',{target:'windows-x64'},f.receipt('windows-x64')),/release_plan_invalid/);
 assert.ok(f.calls.every(row=>row.method==='GET'));
 let creates=0;
 const transport=(url,options)=>{
  if(options.method==='POST'){creates++;return new Response('',{status:422});}
  return f.transport(url,options);
 };
 await assert.rejects(()=>f.run('prepare',{},{fetch:transport}),/release_request_failed: 422/);
 assert.equal(creates,1);
 await f.run('prepare');
 const count=f.calls.length;
 assert.deepEqual(await f.run('prepare',{attempt:2}),{releaseId:10});
 f.priorReleases.push({tag_name:context.tag,draft:true,id:11});
 await assert.rejects(()=>f.run('prepare'),/release_tag_ambiguous/);
 assert.ok(f.calls.slice(count).every(row=>row.method==='GET'));
});

test('prepare never reuses an empty draft across builds or with ambiguous metadata',async t=>{
 const f=fixture(t,false);
 await f.run('prepare');
 const count=f.calls.length;
 await assert.rejects(()=>f.run('prepare',{build:301}),/release_draft_metadata_mismatch/);
 for(const body of [undefined,'Build: 300',`Source: ${context.sha}\nBuild: 300\nBuild: 301`,`Source: ${'b'.repeat(40)}\nBuild: 300`]){
  const transport=(url,options)=>url.endsWith('/releases/10')
   ?new Response(JSON.stringify({id:10,tag_name:context.tag,draft:true,body})):f.transport(url,options);
  await assert.rejects(()=>f.run('prepare',{},{fetch:transport}),/release_draft_metadata_mismatch/);
 }
 assert.ok(f.calls.slice(count).every(call=>call.method==='GET'));
 assert.deepEqual(await f.run('prepare',{attempt:2}),{releaseId:10});
});

test('partial reruns, absent plan outputs and mismatched release IDs cannot write',async t=>{
 const f=fixture(t),target='windows-x64',input=f.receipt(target);
 for(const changes of [{releaseId:undefined},{releaseAttempt:undefined},{attempt:2,releaseAttempt:1}]){
  for(const mode of ['upload','finalize'])await assert.rejects(()=>f.run(mode,{target,...changes},input),/release_plan_invalid/);
 }
 await assert.rejects(()=>f.run('finalize',{target,releaseId:11}),/release_plan_invalid/);
 assert.ok(f.calls.every(row=>row.method==='GET'));
});

test('a starter blocks batch upload, finalization and a new plan',async t=>{
 const f=fixture(t);
 f.assets().push({id:99,name:'release-manifest-macos-arm64.json',state:'starter'});
 const count=f.calls.length,input=await f.stageAll();
 await assert.rejects(()=>f.run('upload',{},input),/release_draft_incomplete/);
 await assert.rejects(()=>f.run('finalize'),/release_draft_incomplete/);
 await assert.rejects(()=>f.run('prepare'),/release_draft_incomplete/);
 assert.ok(f.calls.slice(count).every(row=>row.method==='GET'));
 assert.ok(!f.files.has('SHA256SUMS'));
});

test('a missing runner leaves the draft empty and a whole new attempt can reuse it',async t=>{
 const f=fixture(t),partial=await f.stageAll({selected:targets.slice(1)});
 await assert.rejects(()=>f.run('upload',{},partial),/release_stage_invalid/);
 assert.equal(f.files.size,0);
 const attempt=2;
 assert.deepEqual(await f.run('prepare',{attempt}),{releaseId:10});
 const input=await f.stageAll({attempt});
 await assert.rejects(()=>f.run('upload',{},input),/release_stage_invalid/);
 assert.ok(f.calls.every(call=>call.method==='GET'));
 await f.run('upload',{attempt},input);
 await f.run('finalize',{attempt});
 assert.equal(f.files.size,13);
});

for(const problem of ['attempt','runId','gitSha','signature','url','extra','corrupt','missing'])test('last platform blocks every write on '+problem,async t=>{
 const f=fixture(t),input=await f.stageAll(),root=input.folder('windows-x64');
 const path=join(root,'release-manifest-windows-x64.json');
 if(problem==='corrupt')writeFileSync(join(root,'Homer-windows-x64.exe'),'changed');
 else if(problem==='missing')rmSync(join(root,'latest.yml'));
 else if(problem==='extra')writeFileSync(join(root,'unapproved.txt'),'other');
 else{
  const part=JSON.parse(readFileSync(path));
  if(['signature','url'].includes(problem))part.assets[0][problem]='other';
  else part[problem]='other';
  writeFileSync(path,JSON.stringify(part));
 }
 await assert.rejects(()=>f.run('upload',{},input),/release_stage_invalid|release_stage_hash_mismatch|release_manifest_identity_invalid|release_manifest_assets_invalid/);
 assert.equal(f.files.size,0);
 assert.ok(f.calls.every(call=>call.method==='GET'));
});

test('a draft changed during preflight receives no additional files',async t=>{
 const f=fixture(t),input=await f.stageAll();
 let lists=0;
 const transport=(url,options)=>{
  if(new URL(url).pathname.endsWith('/releases/10/assets')&&++lists===2)f.assets().push({id:99,name:'extra',state:'starter'});
  return f.transport(url,options);
 };
 await assert.rejects(()=>f.run('upload',{},{...input,fetch:transport}),/release_assets_changed/);
 assert.ok(f.calls.every(row=>row.method==='GET'));
});

test('a failed batch upload preserves existing assets and refuses to resume a partial batch',async t=>{
 const f=fixture(t),input=await f.stageAll();
 const transport=(url,options)=>new URL(url).searchParams.get('name')==='release-manifest-macos-x64.json'?new Response('',{status:503}):f.transport(url,options);
 await assert.rejects(()=>f.run('upload',{},{...input,fetch:transport}),/503/);
 assert.equal(f.files.size,7);
 const count=f.calls.length;
 await assert.rejects(()=>f.run('prepare'),/release_draft_occupied/);
 await assert.rejects(()=>f.run('upload',{},input),/release_draft_incomplete/);
 await assert.rejects(()=>f.run('finalize'),/release_asset_missing/);
 assert.ok(f.calls.slice(count).every(row=>row.method==='GET'));
});

test('finalization requires the local stage even for a single platform',async t=>{
 const f=fixture(t),target='windows-x64';
 await f.run('upload',{target},f.receipt(target));
 const count=f.calls.length;
 await assert.rejects(()=>f.run('finalize',{target},{stageDirectory:undefined}),/release_stage_invalid/);
 assert.ok(f.calls.slice(count).every(call=>call.method==='GET'));
});

for(const change of ['package and manifest','manifest whitespace'])test('finalization compares staged bytes after replacement of '+change,async t=>{
 const f=fixture(t),input=await f.stageAll(),name='release-manifest-windows-x64.json';
 await f.run('upload',{},input);
 const part=JSON.parse(f.files.get(name)),pkg=part.assets[0];
 if(change==='package and manifest'){
  const replacement=Buffer.from('replacement package');
  f.setAsset(pkg.name,replacement);
  f.assets().find(asset=>asset.name===pkg.name).id=901;
  Object.assign(pkg,{bytes:replacement.length,sha256:digest(replacement)});
 }
 f.setAsset(name,Buffer.from(change==='package and manifest'?JSON.stringify(part,null,2)+'\n':JSON.stringify(part)));
 f.assets().find(asset=>asset.name===name).id=902;
 const count=f.calls.length;
 await assert.rejects(()=>f.run('finalize',{},input),/release_stage_manifest_mismatch/);
 assert.ok(f.calls.slice(count).every(call=>call.method==='GET'));
 assert.equal(f.files.size,11);
 assert.ok(!f.files.has('SHA256SUMS')&&!f.files.has('release-manifest.json'));
});

test('finalization rejects mixed package provenance and a tag moved during verification',async t=>{
 const f=fixture(t),target='windows-x64',name='release-manifest-windows-x64.json';
 await f.run('upload',{target},f.receipt(target));
 const original=f.files.get(name),manifest=JSON.parse(original);
 manifest.assets[0].attempt++;
 f.setAsset(name,Buffer.from(JSON.stringify(manifest)));
 await assert.rejects(()=>f.run('finalize',{target}),/release_manifest_identity_invalid/);
 f.setAsset(name,original);
 const transport=(url,options)=>{
  if(url.endsWith('/assets/1'))f.wrongTag();
  return f.transport(url,options);
 };
 await assert.rejects(()=>f.run('finalize',{target},{fetch:transport}),/release_tag_sha_mismatch/);
});

for(const phase of ['download','aggregate'])test('finalization detects attachment changes during '+phase,async t=>{
 const f=fixture(t),target='windows-x64';
 await f.run('upload',{target},f.receipt(target));
 const transport=async(url,options)=>{
  const response=await f.transport(url,options);
  if(phase==='download'?url.endsWith('/assets/1'):url.endsWith('?name=release-manifest.json'))f.assets()[0].id=99;
  return response;
 };
 await assert.rejects(()=>f.run('finalize',{target},{fetch:transport}),/release_assets_changed/);
 assert.equal(f.files.has('SHA256SUMS'),phase==='aggregate');
 assert.ok(f.calls.every(row=>['GET','POST'].includes(row.method)));
});

test('three targets upload unchanged packages and native feeds, then verify all thirteen draft assets',async t=>{
 const f=fixture(t,false);
 const {releaseId}=await f.run('prepare');
 assert.equal(releaseId,10);
 const input=await f.stageAll();
 assert.equal(f.files.size,0);
 assert.equal((await f.run('upload',{releaseId},input)).releaseId,releaseId);
 await f.run('finalize',{releaseId});
 assert.equal(f.calls.filter(call=>call.method==='POST'&&call.path.endsWith('/releases')).length,1);
 const manifest=JSON.parse(f.files.get('release-manifest.json'));
 assert.deepEqual(manifest.assets.map(row=>row.name),['Homer-mac-arm64.zip','Homer-mac-x64.zip','Homer-windows-x64.exe']);
 assert.equal(manifest.build,context.build);assert.equal(manifest.gitSha,context.sha);
 for(const row of manifest.assets){assert.equal(digest(f.files.get(row.name)),row.sha256);assert.equal(row.runId,context.runId);assert.equal(row.attempt,1);assert.ok(row.assetId>0);}
 for(const arch of ['arm64','x64']){
  const feed=yaml.load(f.files.get(`latest-${arch}-mac.yml`).toString()),zip=f.files.get(`Homer-mac-${arch}.zip`);
  const legacy=JSON.parse(f.files.get(`RELEASES-darwin-${arch}.json`));
  assert.equal(legacy.currentRelease,context.version);
  assert.deepEqual(legacy.releases,[{version:context.version,updateTo:{
   version:context.version,pub_date:'2026-11-05T00:00:00Z',url:feed.files[0].url,
  }}]);
  assert.equal(feed.version,context.version);
  assert.equal(feed.minimumSystemVersion,arch==='x64'?'22.0.0':'27.0.0');
  if(arch==='x64'){
   const {AppUpdater}=createRequire(import.meta.url)('electron-updater/out/AppUpdater.js');
   const target=t.mock.method(os,'release',()=> '21.6.0');
   const updater={_logger:{info(){},warn(){}}};
   assert.equal(AppUpdater.prototype.checkIfUpdateSupported.call(updater,feed),false);
   target.mock.mockImplementation(()=> '22.0.0');
   assert.equal(AppUpdater.prototype.checkIfUpdateSupported.call(updater,feed),true);
   target.mock.restore();
  }
  assert.deepEqual(feed.files,[{url:`https://github.com/wolf3c/homer/releases/download/v1.2.3/Homer-mac-${arch}.zip`,size:zip.length,sha512:createHash('sha512').update(zip).digest('base64')}]);
 }
 const windowsFeed=yaml.load(f.files.get('latest.yml').toString()),windowsBody=f.files.get('Homer-windows-x64.exe');
 assert.equal(windowsFeed.files[0].url,'https://github.com/wolf3c/homer/releases/download/v1.2.3/Homer-windows-x64.exe');
 assert.equal(windowsFeed.path,windowsFeed.files[0].url);assert.equal(windowsFeed.files[0].size,windowsBody.length);
 assert.equal(windowsFeed.files[0].sha512,createHash('sha512').update(windowsBody).digest('base64'));
 assert.deepEqual(manifest.updateFeeds.map(row=>row.name),[
  'latest-arm64-mac.yml','RELEASES-darwin-arm64.json',
  'latest-x64-mac.yml','RELEASES-darwin-x64.json','latest.yml',
 ]);
 assert.equal(f.files.size,13);
 for(const [name,data]of f.files)if(name.endsWith('.json'))assert.ok(!data.toString().includes('/private/runner'));
 const checked=[...manifest.assets,...manifest.updateFeeds];
 assert.equal(f.files.get('SHA256SUMS').toString(),checked.map(row=>`${digest(f.files.get(row.name))}  ${row.name}\n`).join(''));
 const count=f.calls.length;
 await f.run('finalize');
 assert.ok(f.calls.slice(count).every(row=>row.method==='GET'));
 assert.ok(f.calls.every(row=>['GET','POST'].includes(row.method)),'no publish, replacement or deletion');
});

test('a published release is rejected without writing or overwriting attachments',async t=>{
 const f=fixture(t),input=f.receipt('macos-arm64');await f.run('upload',{target:'macos-arm64'},input);f.published();
 const count=f.calls.length;await assert.rejects(()=>f.run('upload',{target:'macos-arm64'},input),/release_must_remain_draft/);
 await assert.rejects(()=>f.run('prepare'),/release_must_remain_draft/);
 await assert.rejects(()=>f.run('finalize'),/release_must_remain_draft/);
 assert.ok(f.calls.slice(count).every(row=>row.method==='GET'));
});

test('identical uploads are reusable but changed bytes and mixed attempts cannot overwrite a draft',async t=>{
 const f=fixture(t),input=f.receipt('macos-arm64');await f.run('upload',{target:'macos-arm64'},input);
 const count=f.calls.length;await f.run('upload',{target:'macos-arm64'},input);
 assert.ok(f.calls.slice(count).every(row=>row.method==='GET'));
 await assert.rejects(()=>f.run('upload',{target:'macos-arm64',attempt:2},input),/release_manifest_identity_invalid/);
 writeFileSync(input.value.artifacts[0].path,'changed');await assert.rejects(()=>f.run('upload',{target:'macos-arm64'},input),/release_receipt_hash_mismatch/);
});

for(const problem of ['missing','hash','version'])test('legacy Mac feed rejects '+problem+' before upload',async t=>{
 const f=fixture(t),input=f.receipt('macos-arm64'),source=input.value.artifacts.find(file=>file.path.endsWith('/RELEASES.json'));
 if(problem==='missing')input.value.artifacts=input.value.artifacts.filter(file=>file!==source);
 else{
  const feed=JSON.parse(readFileSync(source.path));
  feed.releases[0].updateTo.version='1.2.2';
  const body=JSON.stringify(feed);writeFileSync(source.path,body);
  if(problem==='version'){source.bytes=Buffer.byteLength(body);source.sha256=digest(body);}
 }
 writeFileSync(input.receiptPath,JSON.stringify(input.value));
 const error={missing:/release_receipt_artifact_missing/,hash:/release_receipt_hash_mismatch/,version:/release_update_feed_invalid/}[problem];
 await assert.rejects(()=>f.run('upload',{target:'macos-arm64'},input),error);
 assert.ok(f.calls.every(row=>row.method==='GET'));
});

test('existing manifest from a YAML-only draft blocks retrofitting before any upload',async t=>{
 const f=fixture(t),target='macos-arm64',input=f.receipt(target);
 const legacy='RELEASES-darwin-arm64.json',manifestName='release-manifest-macos-arm64.json';
 await f.run('upload',{target},input);
 const manifest=JSON.parse(f.files.get(manifestName));
 manifest.updateFeeds=manifest.updateFeeds.filter(feed=>feed.name!==legacy);
 f.setAsset(manifestName,Buffer.from(JSON.stringify(manifest,null,2)+'\n'));
 f.removeAsset(legacy);
 assert.ok(f.files.has(manifestName));
 await assert.rejects(()=>f.run('finalize',{target}),/release_manifest_identity_invalid/);
 const count=f.calls.length;
 await assert.rejects(()=>f.run('upload',{target},input),/release_asset_conflict: release-manifest-macos-arm64.json/);
 assert.ok(f.calls.slice(count).every(row=>row.method==='GET'));
});

test('receipt identity, signature and artifact directory are checked before any write',async t=>{
 const f=fixture(t),input=f.receipt('macos-arm64');
 for(const change of [{gitSha:'b'.repeat(40)},{build:1},{arch:'x64'},{preparation:true},{signature:'ad-hoc'},{publishable:false}]){
  writeFileSync(input.receiptPath,JSON.stringify({...input.value,...change}));
  await assert.rejects(()=>f.run('upload',{target:'macos-arm64'},input),/release_receipt_identity_invalid/);
 }
 writeFileSync(input.receiptPath,JSON.stringify(input.value));
 const other=join(input.directory,'other');mkdirSync(other);
 await assert.rejects(()=>f.run('upload',{target:'macos-arm64'},{...input,directory:other}),/release_artifact_outside_directory/);
 assert.ok(f.calls.every(row=>row.method==='GET'));
});

test('missing platforms or corrupted downloads leave the release in draft and no aggregate is uploaded',async t=>{
 const f=fixture(t);await f.run('upload',{target:'macos-arm64'},f.receipt('macos-arm64'));
 await assert.rejects(()=>f.run('finalize'),/release_asset_missing/);assert.ok(!f.files.has('release-manifest.json'));
 await assert.rejects(()=>f.run('finalize',{target:'macos-arm64',attempt:2}),/release_manifest_identity_invalid/);
 f.corrupt();await assert.rejects(()=>f.run('finalize',{target:'macos-arm64'}),/release_download_hash_mismatch/);
 assert.ok(!f.files.has('release-manifest.json'));
});

test('finalize rejects a feed outside the requested platform attachment names',async t=>{
 const f=fixture(t),target='macos-arm64';
 await f.run('upload',{target},f.receipt(target));
 const transport=async(url,options)=>{
  const response=await f.transport(url,options);
  if(!new URL(url).pathname.endsWith('/releases/10/assets'))return response;
  const assets=await response.json();
  return new Response(JSON.stringify([...assets,{name:'RELEASES-darwin-x64.json'}]));
 };
 const count=f.calls.length;
 await assert.rejects(()=>f.run('finalize',{target},{fetch:transport}),/release_unexpected_asset/);
 assert.ok(f.calls.slice(count).every(row=>row.method==='GET'));
});

test('a single requested platform can finalize without unrelated packages',async t=>{
 const f=fixture(t);await f.run('upload',{target:'windows-x64'},f.receipt('windows-x64'));
 await f.run('finalize',{target:'windows-x64'});
 const manifest=JSON.parse(f.files.get('release-manifest.json'));
 assert.equal(manifest.assets.length,1);assert.equal(manifest.updateFeeds.length,1);assert.equal(manifest.updateFeeds[0].name,'latest.yml');assert.equal(f.files.size,5);
});

for(const problem of ['missing','hash','size','version','elevation','root-elevation','array-like-files','web-installer'])test('Windows native feed rejects '+problem+' before uploading any asset',async t=>{
 const f=fixture(t),input=f.receipt('windows-x64'),artifact=input.value.artifacts.find(file=>file.path.endsWith('latest.yml'));
 if(problem==='missing')input.value.artifacts=input.value.artifacts.filter(file=>file!==artifact);
 else{
  const feed=yaml.load(readFileSync(artifact.path,'utf8'));
  if(problem==='hash')feed.files[0].sha512='invalid';
  if(problem==='size')feed.files[0].size++;
  if(problem==='version')feed.version='1.0.0';
  if(problem==='elevation')feed.files[0].isAdminRightsRequired=true;
  if(problem==='root-elevation')feed.isAdminRightsRequired=true;
  if(problem==='array-like-files')feed.files={0:feed.files[0],length:1};
  if(problem==='web-installer')feed.packages={x64:{path:'web-package.7z'}};
  const body=yaml.dump(feed);writeFileSync(artifact.path,body);artifact.bytes=Buffer.byteLength(body);artifact.sha256=digest(body);
 }
 writeFileSync(input.receiptPath,JSON.stringify(input.value));
 await assert.rejects(()=>f.run('upload',{target:'windows-x64'},input),problem==='missing'?/release_receipt_artifact_missing/:/desktop_update_artifacts_invalid/);
 assert.equal(f.files.size,0);assert.ok(f.calls.every(row=>row.method==='GET'));
});

test('native HTTP transport streams uploads and follows binary-download redirects without changing bytes',async t=>{
 const f=fixture(t),server=createServer(async(req,res)=>{
  try{
   const url=req.headers['x-test-url'];
   if(req.method==='GET'&&req.url==='/'&&req.headers.accept==='application/octet-stream'){
    res.writeHead(302,{location:'/download'});res.end();return;
   }
   const chunks=[];for await(const chunk of req)chunks.push(chunk);
   const buffer=Buffer.concat(chunks),binary=req.headers['content-type']==='application/octet-stream';
   if(req.method==='POST'&&new URL(url).hostname==='uploads.github.com'&&req.headers.accept!=='application/vnd.github+json'){
    res.writeHead(415);res.end();return;
   }
   const response=await f.transport(url,{method:req.method,...(buffer.length?{body:binary?buffer:buffer.toString()}:{})});
   res.writeHead(response.status);res.end(Buffer.from(await response.arrayBuffer()));
  }catch{res.writeHead(500);res.end();}
 });
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
 t.after(()=>new Promise(resolve=>server.close(resolve)));
 const transport=(url,options)=>fetch(`http://127.0.0.1:${server.address().port}/`,{...options,headers:{...options.headers,'x-test-url':url}});
 await f.run('upload',{target:'windows-x64'},{...f.receipt('windows-x64'),fetch:transport});
 await f.run('finalize',{target:'windows-x64'},{fetch:transport});
 assert.equal(f.files.get('Homer-windows-x64.exe').toString(),'synthetic sealed package windows-x64');
});

test('workflow defaults to draft upload, retains a build-only option and verifies after all builds',()=>{
 const workflow=readFileSync('packaging/github/homer-build.yml.template','utf8');
 assert.equal(readFileSync('.github/workflows/homer-build.yml','utf8'),workflow);
 assert.match(workflow,/upload_release_draft:[\s\S]*?type: boolean\n        default: true/);
 assert.match(workflow,/cancel-in-progress: false/);
 const {plan,build,'verify-draft':verify}=yaml.load(workflow).jobs;
 assert.equal(build.needs,'plan');
 assert.equal(build.strategy['max-parallel'],"${{ inputs.target == 'desktop-three' && 3 || 1 }}");
 assert.equal(build.strategy['fail-fast'],false);
 const prepare=plan.steps.find(step=>step.id==='draft');
 assert.equal(prepare.if,"inputs.kind == 'desktop' && inputs.upload_release_draft");
 assert.equal(prepare.run,'node scripts/github-release-draft.mjs prepare >> "$GITHUB_OUTPUT"');
 assert.equal(yaml.load(workflow).permissions.contents,'read');
 assert.equal(build.permissions,undefined);
 assert.ok(build.steps.every(step=>!step.env?.GH_TOKEN&&!step.run?.includes('github-release-draft.mjs upload')));
 const stage=build.steps.find(step=>step.run?.endsWith('github-release-draft.mjs stage'));
 const transfer=build.steps.find(step=>step.with?.name?.startsWith('desktop-stage-'));
 const download=verify.steps.find(step=>step.uses?.startsWith('actions/download-artifact@'));
 assert.equal(stage.if,prepare.if);
 assert.equal(transfer.if,prepare.if);
 assert.equal(transfer.with['retention-days'],1);
 assert.equal(transfer.with['compression-level'],0);
 assert.equal(transfer.with['if-no-files-found'],'error');
 assert.equal(transfer.with.path,stage.env.HOMER_RELEASE_STAGE+'/');
 assert.equal(transfer.with.name,'desktop-stage-${{ matrix.target }}-${{ github.sha }}-${{ github.run_id }}-${{ github.run_attempt }}');
 assert.equal(download.with.pattern,transfer.with.name.replace('${{ matrix.target }}','*'));
 assert.equal(download.with['digest-mismatch'],'error');
 assert.equal(download.with['github-token'],undefined);
 assert.equal(verify.if,prepare.if);
 assert.deepEqual(verify.needs,['plan','build']);
 assert.equal(verify.permissions.contents,'write');
 const step=verify.steps.find(step=>step.run?.includes('github-release-draft.mjs upload'));
 assert.ok(verify.steps.indexOf(download)<verify.steps.indexOf(step));
 assert.equal(step.env.HOMER_RELEASE_STAGE,download.with.path);
 assert.equal(step.run.trim(),'node scripts/github-release-draft.mjs upload\nnode scripts/github-release-draft.mjs finalize');
 for(const key of ['release_id','release_attempt']){
  assert.equal(plan.outputs[key],'${{ steps.draft.outputs.'+key+' }}');
  assert.equal(step.env['HOMER_'+key.toUpperCase()],'${{ needs.plan.outputs.'+key+' }}');
 }
 const largeArtifact=workflow.split('      - name: Upload desktop package\n')[1].split('\n      - ')[0];
 assert.match(largeArtifact,/if: inputs.kind == 'desktop' && !inputs.upload_release_draft/);
 assert.match(largeArtifact,/retention-days: 1/);
 assert.match(workflow,/GH_TOKEN: \$\{\{ github.token \}\}/);
 assert.match(workflow,/verify-draft:[\s\S]*?needs: \[plan, build\]/);
 assert.doesNotMatch(workflow,/gh release edit|--draft=false|--clobber/);
 for(const [,action]of workflow.matchAll(/uses: (\S+)/g))assert.match(action,/@[a-f0-9]{40}$/);
});
