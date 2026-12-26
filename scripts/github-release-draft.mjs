import {createHash} from 'node:crypto';
import {copyFileSync,createReadStream,lstatSync,mkdirSync,readdirSync,readFileSync,realpathSync,writeFileSync} from 'node:fs';
import {basename,isAbsolute,relative,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {planBuild} from './github-build-plan.mjs';
import {windowsRelease} from '../packaging/electron/forge.config.mjs';
import {sparkleAppcast} from './build-macos-update.mjs';

const json=value=>Buffer.from(JSON.stringify(value,null,2)+'\n');
async function hashStream(stream){
 const hash=createHash('sha256'),updateHash=createHash('sha512');let bytes=0;
 for await(const chunk of stream){bytes+=chunk.length;hash.update(chunk);updateHash.update(chunk);}
 return {bytes,sha256:hash.digest('hex'),sha512:updateHash.digest('base64')};
}
const bufferAsset=(name,body)=>({name,body,bytes:body.length,sha256:createHash('sha256').update(body).digest('hex')});
const sameFile=(asset,file)=>asset.state==='uploaded'&&asset.size===file.bytes&&asset.digest==='sha256:'+file.sha256;
const macFloors={arm64:{product:'27.0',kernel:'27.0.0'},x64:{product:'13.0',kernel:'22.0.0'}};

export async function runReleaseDraft(mode,context,{fetch=globalThis.fetch,token,receiptPath,directory,stageDirectory}={}){
 const {repository,sha,version,tag,build,runId,attempt,target}=context;
 if(!['check','prepare','stage','upload','finalize'].includes(mode)||(mode!=='stage'&&!token)||!/^[\w.-]+\/[\w.-]+$/.test(repository??'')||!/^v?\d+\.\d+\.\d+$/.test(tag??'')||tag.replace(/^v/,'')!==version||!Number.isSafeInteger(build)||build<1||!/^\d+$/.test(runId??'')||!Number.isSafeInteger(attempt)||attempt<1)throw Error('release_inputs_invalid');
 const {include}=planBuild({kind:'desktop',target,expectedSha:sha,actualSha:sha});
 const api=`https://api.github.com/repos/${repository}`,downloadBase=`https://github.com/${repository}/releases/download/${tag}/`;
 const identity={version,build,repository,gitSha:sha,runId,attempt};
 const signatureFor=platform=>platform==='win32'?'unsigned Windows; native acceptance unverified':'Developer ID; notarized and stapled';
 const receiptName=platform=>`release-manifest-${platform}.json`;
 if(mode==='stage')return stage();
 async function request(url,{method='GET',body,binary=false,bytes}={}){
  const response=await fetch(url,{method,headers:{authorization:'Bearer '+token,accept:binary&&method==='GET'?'application/octet-stream':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28',...(body?{'content-type':binary?'application/octet-stream':'application/json',...(bytes===undefined?{}:{'content-length':String(bytes)})}:{})},...(body?{body:binary?body:JSON.stringify(body),...(binary?{duplex:'half'}:{})}:{})});
  if(!response.ok)throw Error('release_request_failed: '+response.status);
  return binary&&method==='GET'?response:response.json();
 }
 // Resolve annotated tags too; never let Release creation manufacture or move a tag.
 async function checkTag(){
  let ref=(await request(`${api}/git/ref/tags/${tag}`)).object;
  for(let depth=0;ref.type==='tag'&&depth<5;depth++)ref=(await request(`${api}/git/tags/${ref.sha}`)).object;
  if(ref.type!=='commit'||ref.sha!==sha)throw Error('release_tag_sha_mismatch');
 }
 await checkTag();
 const planned=mode==='upload'||mode==='finalize';
 if(planned&&(!Number.isSafeInteger(context.releaseId)||context.releaseId<1||context.releaseAttempt!==attempt))throw Error('release_plan_invalid');
 let release,sparklePublished=false;
 async function lookup(){
  let match;
  for(let page=1;;page++){
   const rows=await request(`${api}/releases?per_page=100&page=${page}`);
   for(const row of rows)if(row.tag_name===tag){
    if(match)throw Error('release_tag_ambiguous');
    match=row;
   }
   sparklePublished||=rows.some(row=>!row.draft&&!row.prerelease&&row.assets?.some(asset=>/^sparkle-(arm64|x64)\.xml$/.test(asset.name)));
   if(rows.length<100)return match;
  }
 }
 async function draft(){
  const current=await request(`${api}/releases/${release.id}`);
  if(current.id!==release.id||!current.draft||current.tag_name!==tag)throw Error('release_must_remain_draft');
  return current;
 }
 release=await lookup();
 if(planned&&release?.id!==context.releaseId)throw Error('release_plan_invalid');
 if(release)await draft();
 const sparkleRequired=context.sparkleUpdates===true||sparklePublished;
 if(sparkleRequired&&target!=='desktop-three')throw Error('release_sparkle_requires_all_desktop_targets');
 if(!planned&&sparklePublished&&context.sparkleUpdates!==true)throw Error('release_sparkle_feeds_required');
 async function listAssets(){
  const assets=[];
  for(let page=1;;page++){
   const rows=await request(`${api}/releases/${release.id}/assets?per_page=100&page=${page}`);
   assets.push(...rows);
   if(rows.length<100)break;
  }
  if(new Set(assets.map(file=>file.name)).size!==assets.length)throw Error('release_asset_duplicate');
  return assets;
 }
 const remote=release?await listAssets():[];
 async function confirmAssets(){
  const current=await listAssets();
  if(current.length!==remote.length||remote.some(file=>!current.some(row=>row.id===file.id&&row.name===file.name&&row.state==='uploaded'&&row.digest===file.digest&&row.size===file.size)))throw Error('release_assets_changed');
 }
 function find(name){const file=remote.find(row=>row.name===name);if(!file)throw Error('release_asset_missing: '+name);return file;}
 async function download(file){return request(`${api}/releases/assets/${file.id}`,{binary:true});}
 async function verify(file,expected){
  if(file.name!==expected.name||!sameFile(file,expected))throw Error('release_asset_conflict: '+file.name);
  const response=await download(file),actual=await hashStream(response.body);
  if(actual.bytes!==expected.bytes||actual.sha256!==expected.sha256)throw Error('release_download_hash_mismatch: '+file.name);
 }
 function parseManifest(body){
  const part=JSON.parse(body);
  if(part.assets?.[0]?.runId!==runId||part.assets[0].attempt!==attempt||Object.entries(identity).some(([key,value])=>part[key]!==value))throw Error('release_manifest_identity_invalid');
  return part;
 }
 const parts=new Map();
 for(const file of remote.filter(file=>file.name.startsWith('release-manifest-')&&file.name.endsWith('.json'))){
  if(file.state!=='uploaded')throw Error('release_draft_incomplete');
  if(file.size>65536)throw Error('release_manifest_size_invalid');
  const response=await download(file),body=Buffer.from(await response.arrayBuffer());
  if(!sameFile(file,bufferAsset(file.name,body)))throw Error('release_download_hash_mismatch: '+file.name);
  parts.set(file.name,{part:parseManifest(body),body});
 }
 if(!planned){
  if(remote.length&&!parts.size)throw Error('release_draft_incomplete');
  if(mode==='check')return;
  // Each new plan starts empty. Identical retries belong to the same planned upload.
  if(remote.length)throw Error('release_draft_occupied');
  const header=`Source: ${sha}\nBuild: ${build}`;
  if(!release){
   release=await request(`${api}/releases`,{method:'POST',body:{tag_name:tag,target_commitish:sha,name:`Homer ${version}`,body:`${header}\nAwaiting acceptance; do not publish incomplete assets.`,draft:true,prerelease:false,make_latest:'false'}});
   if(!Number.isSafeInteger(release.id)||release.id<1||(await lookup())?.id!==release.id)throw Error('release_plan_invalid');
  }
  const current=await draft();
  if(current.body?.split(/\r?\n/).filter(line=>/^(Source|Build):/.test(line)).join('\n')!==header)throw Error('release_draft_metadata_mismatch');
  await confirmAssets();
  return {releaseId:release.id};
 }
 async function stage(){
  if(include.length!==1)throw Error('release_stage_requires_one_target');
  const uploads=[];
  const row=include[0],windows=row.platform==='win32',receipt=JSON.parse(readFileSync(receiptPath,'utf8'));
  const signature=signatureFor(row.platform);
  if(receipt.version!==version||receipt.build!==build||receipt.gitSha!==sha||receipt.arch!==row.arch||(receipt.platform??'darwin')!==row.platform||receipt.preparation!==false||receipt.publishable!==true||receipt.appId!=='app.homer.desktop'||receipt.releaseChannel!=='stable'||receipt.signature!==signature||(!windows&&!/^\d+\.\d+$/.test(receipt.minimumMacOS??'')))throw Error('release_receipt_identity_invalid');
  // Legacy static JSON clients cannot filter a package by the minimum OS.
  if(!windows&&receipt.minimumMacOS!==macFloors[row.arch].product)throw Error('release_legacy_macos_floor_changed');
  const root=realpathSync(directory);
  async function artifact(name){
   const matches=receipt.artifacts.filter(file=>basename(file.path)===name);
   if(matches.length!==1)throw Error('release_receipt_artifact_missing: '+name);
   const file=matches[0],path=realpathSync(file.path),rel=relative(root,path);
   if(!rel||rel==='..'||rel.startsWith('..'+(process.platform==='win32'?'\\':'/'))||isAbsolute(rel))throw Error('release_artifact_outside_directory');
   const actual=await hashStream(createReadStream(path));
   if(actual.bytes!==file.bytes||actual.sha256!==file.sha256)throw Error('release_receipt_hash_mismatch: '+name);
   if(actual.bytes===0||actual.bytes>=2**31)throw Error('release_asset_size_invalid: '+name);
   return {path,...actual};
  }
  const originalName=`Homer-${row.platform}-${row.arch}-${version}.${windows?'exe':'zip'}`;
  const name=`Homer-${windows?'windows':'mac'}-${row.arch}.${windows?'exe':'zip'}`;
  const pkg={name,...await artifact(originalName)};uploads.push(pkg);
  const assets=[{platform:target,originalName,name,bytes:pkg.bytes,sha256:pkg.sha256,url:downloadBase+name,signature,minimumSystem:windows?'Windows 11':receipt.minimumMacOS,runId,attempt}],updateFeeds=[];
  if(!windows){
   const source=await artifact('RELEASES.json'),legacyFeed=JSON.parse(readFileSync(source.path,'utf8'));
   const release=legacyFeed?.releases?.[0];
   if(legacyFeed?.currentRelease!==version||!Array.isArray(legacyFeed.releases)||legacyFeed.releases.length!==1||release?.version!==version||release.updateTo?.version!==version)throw Error('release_update_feed_invalid');
   const url=downloadBase+name;
   legacyFeed.releases[0].updateTo.url=url;
   const feed={version,files:[{url,sha512:pkg.sha512,size:pkg.bytes}],minimumSystemVersion:macFloors[row.arch].kernel};
   // JSON is a valid YAML document for the generic electron-updater provider.
   for(const file of [
    bufferAsset(`latest-${row.arch}-mac.yml`,json(feed)),
    bufferAsset(`RELEASES-darwin-${row.arch}.json`,json(legacyFeed)),
   ]){
    const {body,...info}=file;
    uploads.push(file);updateFeeds.push({arch:row.arch,...info,url:downloadBase+info.name});
   }
   if(receipt.sparkleUpdate===1){
    const feedName=`sparkle-${row.arch}.xml`,source=await artifact(feedName);
    if(source.bytes>16384)throw Error('release_update_feed_invalid');
    const body=readFileSync(source.path),text=body.toString('utf8');
    const signature=text.match(/sparkle:edSignature="([A-Za-z0-9+/]{86}==)"/)?.[1];
    if(text!==sparkleAppcast({version,build,minimumMacOS:receipt.minimumMacOS,url,bytes:pkg.bytes,signature}))throw Error('release_update_feed_invalid');
    const {body:contents,...info}=bufferAsset(feedName,body);
    uploads.push({...info,body:contents});updateFeeds.push({arch:row.arch,...info,url:downloadBase+feedName});
   }
  }else{
   const {load,dump}=(await import('js-yaml')).default,source=await artifact('latest.yml');
   const feed=windowsRelease(load(readFileSync(source.path,'utf8')),pkg.path,receipt,tag);
   feed.files[0].url=downloadBase+name;if(feed.path!==undefined)feed.path=downloadBase+name;
   const {body,...info}=bufferAsset('latest.yml',Buffer.from(dump(feed)));
   uploads.push({...info,body});updateFeeds.push({arch:row.arch,...info,url:downloadBase+info.name});
  }
  uploads.push(bufferAsset(receiptName(target),json({...identity,assets,updateFeeds})));
  mkdirSync(stageDirectory);
  for(const file of uploads){
   const dest=resolve(stageDirectory,file.name);
   if(file.path)copyFileSync(file.path,dest);
   else writeFileSync(dest,file.body);
  }
 }
 const uploads=[],manifests=[];
 const folder=row=>`desktop-stage-${row.target}-${sha}-${runId}-${attempt}`;
 function checkEntries(root,names,directories=false){
  const entries=readdirSync(root,{withFileTypes:true});
  if(entries.length!==names.length||entries.some(entry=>!names.includes(entry.name)||!(directories?entry.isDirectory():entry.isFile())))throw Error('release_stage_invalid');
 }
 if(mode==='finalize')for(const row of include)find(receiptName(row.target));
 if(!stageDirectory)throw Error('release_stage_invalid');
 if(include.length>1)checkEntries(stageDirectory,include.map(folder),true);
 for(const row of include){
  const receipt=receiptName(row.target);
  // download-artifact v8 flattens a single match, even when using a pattern.
  const root=include.length===1?stageDirectory:resolve(stageDirectory,folder(row));
  const path=resolve(root,receipt),stat=lstatSync(path);
  if(!stat.isFile()||stat.size>65536)throw Error('release_manifest_size_invalid');
  const body=readFileSync(path);
  const part=mode==='upload'?parseManifest(body):parts.get(receipt).part;
  const mac=row.platform==='darwin';
  if(part.assets?.length!==1||part.assets[0].platform!==row.target||!Array.isArray(part.updateFeeds))throw Error('release_manifest_identity_invalid');
  const pkg=part.assets[0];
  if(pkg.signature!==signatureFor(row.platform)||pkg.minimumSystem!==(mac?macFloors[row.arch].product:'Windows 11')||!(mac?[2,3]:[1]).includes(part.updateFeeds.length))throw Error('release_manifest_identity_invalid');
  const sparkle=mac&&part.updateFeeds.length===3;
  const names=mac
   ?[`Homer-mac-${row.arch}.zip`,`latest-${row.arch}-mac.yml`,`RELEASES-darwin-${row.arch}.json`,...(sparkle?[`sparkle-${row.arch}.xml`]:[])]
   :[`Homer-windows-${row.arch}.exe`,'latest.yml'];
  const platformFiles=[pkg,...part.updateFeeds];
  if(platformFiles.some((file,i)=>file.name!==names[i]||file.url!==downloadBase+file.name))throw Error('release_manifest_assets_invalid');
  if(mode==='upload'){
   checkEntries(root,[...names,receipt]);
   for(const file of platformFiles){
    const path=resolve(root,file.name),actual=await hashStream(createReadStream(path));
    if(!actual.bytes||actual.bytes>=2**31||actual.bytes!==file.bytes||actual.sha256!==file.sha256)throw Error('release_stage_hash_mismatch: '+file.name);
    uploads.push({name:file.name,path,...actual});
   }
   uploads.push(bufferAsset(receipt,body));
  }else if(!body.equals(parts.get(receipt).body))throw Error('release_stage_manifest_mismatch: '+receipt);
  manifests.push(part);
 }
 const macManifests=manifests.filter(part=>part.assets[0].platform.startsWith('macos-'));
 if(new Set(macManifests.map(part=>part.updateFeeds.length)).size>1)throw Error('release_sparkle_arches_mismatch');
 if(sparkleRequired||macManifests.some(part=>part.updateFeeds.length===3)){
  if(target!=='desktop-three')throw Error('release_sparkle_requires_all_desktop_targets');
  if(macManifests.some(part=>part.updateFeeds.length!==3))throw Error('release_sparkle_feeds_required');
 }
 const manifest={...identity,assets:manifests.flatMap(part=>part.assets),updateFeeds:manifests.flatMap(part=>part.updateFeeds)};
 const files=[...manifest.assets,...manifest.updateFeeds],allowed=new Set([...files.map(file=>file.name),...include.map(row=>receiptName(row.target)),'SHA256SUMS','release-manifest.json']);
 if(remote.some(file=>!allowed.has(file.name)))throw Error('release_unexpected_asset');
 if(mode==='finalize'){
  for(const file of files){const asset=find(file.name);await verify(asset,file);file.assetId=asset.id;}
  await confirmAssets();
  uploads.push(bufferAsset('SHA256SUMS',Buffer.from(files.map(file=>`${file.sha256}  ${file.name}\n`).join(''))),bufferAsset('release-manifest.json',json(manifest)));
 }
 for(const file of uploads){
  const existing=remote.find(row=>row.name===file.name);
  if(existing&&!sameFile(existing,file))throw Error('release_asset_conflict: '+file.name);
 }
 if(mode==='upload'){
  if(remote.length&&(remote.length!==uploads.length||remote.some(row=>!uploads.some(file=>file.name===row.name))))throw Error('release_draft_incomplete');
  await checkTag();
  await confirmAssets();
 }
 for(const file of uploads){
  await draft();
  let uploaded=remote.find(row=>row.name===file.name);
  if(!uploaded){
   uploaded=await request(`https://uploads.github.com/repos/${repository}/releases/${release.id}/assets?name=${encodeURIComponent(file.name)}`,{method:'POST',binary:true,body:file.path?createReadStream(file.path):file.body,bytes:file.bytes});remote.push(uploaded);
  }
  // Finalize streams the large packages once from GitHub; no second local copy is needed.
  if(mode==='finalize'||!file.path)await verify(uploaded,file);
  else if(uploaded.name!==file.name||!sameFile(uploaded,file))throw Error('release_asset_conflict: '+file.name);
 }
 if(mode==='finalize'){
  await checkTag();
  if((await lookup())?.id!==release.id)throw Error('release_plan_invalid');
  await confirmAssets();
 }
 await draft();
 return {releaseId:release.id,manifest};
}

if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
 try{
  const env=process.env,context={releaseId:Number(env.HOMER_RELEASE_ID),releaseAttempt:Number(env.HOMER_RELEASE_ATTEMPT),repository:env.GITHUB_REPOSITORY,sha:env.GITHUB_SHA,version:JSON.parse(readFileSync('package.json','utf8')).version,tag:env.HOMER_RELEASE_TAG,build:Number(env.HOMER_BUILD_NUMBER),runId:env.GITHUB_RUN_ID,attempt:Number(env.GITHUB_RUN_ATTEMPT),target:env.HOMER_BUILD_TARGET,sparkleUpdates:env.HOMER_SPARKLE_UPDATES==='true'};
  const result=await runReleaseDraft(process.argv[2],context,{token:env.GH_TOKEN,receiptPath:env.HOMER_RELEASE_RECEIPT,directory:env.HOMER_RELEASE_DIRECTORY,stageDirectory:env.HOMER_RELEASE_STAGE});
  if(process.argv[2]==='stage')console.log('Release files staged');
  else if(process.argv[2]==='prepare')console.log(`release_id=${result.releaseId}\nrelease_attempt=${context.attempt}`);
  else console.log(process.argv[2]==='check'?'Release preflight passed':`Release draft ${result.releaseId}: ${process.argv[2]} complete`);
 }catch(error){console.error(error.message);process.exitCode=1;}
}
