import {test} from 'node:test';
import assert from 'node:assert/strict';
import {PassThrough} from 'node:stream';
import {EventEmitter,once} from 'node:events';
import {tmpdir} from 'node:os';
import fs,{open,readdirSync,mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {resolve,join} from 'node:path';
import forgeConfig,* as packaging from '../packaging/electron/forge.config.mjs';
import {DESKTOP_CANDIDATE_PATHS} from '../scripts/desktop-source.mjs';
import {createHash} from 'node:crypto';
import {newer,packageOffer,packageUpdater,downloadPackage} from '../packaging/electron/desktop-update.mjs';
test('final resource inventory includes bytes changed by native addon signing',t=>{
 const parent=resolve('.codex/scratch/electron-package-tests');mkdirSync(parent,{recursive:true});
 const root=mkdtempSync(join(parent,'signed-addon-')),bundle=join(root,'Homer.app'),resources=join(bundle,'Contents/Resources');t.after(()=>rmSync(root,{recursive:true,force:true}));
 mkdirSync(resources,{recursive:true});mkdirSync(join(bundle,'Contents/MacOS'));
 for(const name of ['node','homer-image-decoder','homer-window-capture'])writeFileSync(join(bundle,'Contents/MacOS',name),'synthetic-helper');
 const addon=join(resources,'synthetic.node');writeFileSync(addon,'synthetic-original');
 assert.equal(typeof packaging.writeDesktopManifest,'function');
 packaging.writeDesktopManifest(bundle,{format:2});writeFileSync(addon,'synthetic-signed-bytes');
 packaging.writeDesktopManifest(bundle,{format:2});
 const manifest=JSON.parse(readFileSync(join(resources,'desktop-manifest.json')));
 assert.deepEqual(manifest.files,[{path:'synthetic.node',sha256:createHash('sha256').update('synthetic-signed-bytes').digest('hex')}]);
});

test('Linux x64 candidate seals Chromium and resources supplied by FPM',t=>{
 const root=mkdtempSync(join(tmpdir(),'homer-linux-package-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const metadata={platform:'linux',arch:'x64',format:2,publishable:false},resources=join(root,'resources');
 const config=forgeConfig({payload:root,metadata});
 assert.equal(config.packagerConfig.executableName,'homer-desktop');
 assert.equal(config.makers.length,0);
 assert.equal(packaging.desktopUpdateConfig(metadata,{}),undefined);
 assert.throws(()=>forgeConfig({payload:root,metadata,distribution:{}}),/desktop_linux_distribution_unverified/);
 mkdirSync(resources);
 for(const name of ['homer-desktop','chrome-sandbox','resources/app.asar','resources/apparmor-profile','resources/node'])
  writeFileSync(join(root,name),name);
 packaging.writeDesktopManifest(root,metadata);
 const manifest=JSON.parse(readFileSync(join(resources,'desktop-manifest.json'),'utf8'));
 assert.deepEqual(manifest.codeFiles.map(file=>file.path),['homer-desktop','chrome-sandbox']);
 assert.deepEqual(manifest.files.map(file=>file.path),['app.asar','apparmor-profile','node']);
});

test('Forge places existing helpers in the app and inventories its finalized ASAR before signing',async(t)=>{
 const parent=resolve('.codex/scratch/electron-package-tests');mkdirSync(parent,{recursive:true});
 const root=mkdtempSync(join(parent,'synthetic-')),payload=join(root,'payload'),bundle=join(root,'packager/Homer.app');t.after(()=>rmSync(root,{recursive:true,force:true}));
 mkdirSync(payload);mkdirSync(join(bundle,'Contents/Resources'),{recursive:true});mkdirSync(join(bundle,'Contents/MacOS'));
 for(const name of ['node','homer-image-decoder','homer-window-capture'])writeFileSync(join(payload,name),'synthetic-'+name);
 writeFileSync(join(bundle,'Contents/Resources/app.asar'),'synthetic-asar');
 writeFileSync(join(bundle,'Contents/MacOS/Homer'),Buffer.from('cffaedfe07000001030000000200000000000000000000000000000000000000','hex'));
 const config=forgeConfig({payload,metadata:{format:2,preparation:true,publishable:false,electron:'45.0.0'},icon:''});
 await config.packagerConfig.afterCopyExtraResources[0]({buildPath:join(root,'packager')});
 for(const name of ['node','homer-image-decoder','homer-window-capture'])assert.equal(readFileSync(join(bundle,'Contents/MacOS',name),'utf8'),'synthetic-'+name);
 const manifest=JSON.parse(readFileSync(join(bundle,'Contents/Resources/desktop-manifest.json')));
 assert.equal(manifest.files[0].path,'app.asar');assert.equal(manifest.codeFiles.length,3);assert.equal(manifest.publishable,false);
 assert.equal(existsSync(join(root,'packager/Contents')),false);
 assert.equal(config.packagerConfig.osxSign.continueOnError,false);
 assert.equal(config.packagerConfig.osxSign.ignore(join(bundle,'Contents/MacOS/node')),true);
 assert.equal(config.packagerConfig.osxSign.ignore(join(bundle,'Contents/MacOS/homer-window-capture')),true);
 assert.equal(config.packagerConfig.osxSign.ignore(join(bundle,'Contents/MacOS/Homer')),false);
 const runtime=join(bundle,'Contents/Resources/runtime');
 assert.equal(config.packagerConfig.osxSign.ignore(join(runtime,'cua/cua-driver')),true);
 assert.equal(config.packagerConfig.osxSign.ignore(join(runtime,'cua/chrome-viewport')),false);
 assert.equal(config.packagerConfig.osxSign.ignore(join(runtime,'cua/node_modules/@trycua/cua-driver/dist/index.js')),true);
 for(const name of ['cua_driver_node_runtime.node','libcua_driver_sdk.dylib']){
  assert.equal(config.packagerConfig.osxSign.ignore(join(runtime,'cua/node_modules/@trycua/cua-driver-darwin-arm64',name)),false);
 }
});

for(const arch of ['arm64','x64'])test('formal '+arch+' configuration uses an immutable tag and finalizes native Forge JSON only',async(t)=>{
 const parent=resolve('.codex/scratch/electron-package-tests');mkdirSync(parent,{recursive:true});const root=mkdtempSync(join(parent,'update-'+arch+'-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const metadata={version:'0.2.0',build:200,appId:'app.homer.desktop',releaseChannel:'stable',publishable:true,preparation:false,arch,minimumMacOS:'14.0'};
 const distribution={identity:'a'.repeat(40),keychainProfile:'synthetic',releaseTag:'v0.2.0'};
 const config=forgeConfig({payload:root,metadata,icon:'',distribution});
 assert.equal(config.packagerConfig.appBundleId,'app.homer.desktop');assert.equal(config.packagerConfig.extendInfo.LSMinimumSystemVersion,'14.0');
 const maker=config.makers[0].config;
 assert.equal(maker.macUpdateManifestBaseUrl,'https://github.com/wolf3c/homer/releases/download/v0.2.0');
 const zip=join(root,`Homer-darwin-${arch}-0.2.0.zip`),feed=join(root,'RELEASES.json');writeFileSync(zip,'synthetic-zip');
 writeFileSync(feed,JSON.stringify({currentRelease:'0.2.0',releases:[{version:'0.1.0',updateTo:{version:'0.1.0',url:'https://old.invalid'}},{version:'0.2.0',updateTo:{version:'0.2.0',name:'Homer v0.2.0',notes:'ignored',pub_date:'2026-11-04T00:00:00.000Z',url:'https://wrong.invalid'}}]}));
 const results=[{platform:'darwin',arch,artifacts:[zip,feed]}];assert.equal(await config.hooks.postMake({},results),results);
 const parsed=JSON.parse(readFileSync(feed));assert.equal(parsed.currentRelease,'0.2.0');assert.equal(parsed.releases.length,1);
 assert.deepEqual(parsed.releases[0].updateTo,{version:'0.2.0',name:'0.2.0',pub_date:'2026-11-04T00:00:00.000Z',url:`https://github.com/wolf3c/homer/releases/download/v0.2.0/Homer-darwin-${arch}-0.2.0.zip`});
 await assert.rejects(()=>config.hooks.postMake({},[{platform:'darwin',arch:'unknown',artifacts:[zip,feed]}]),/desktop_update_artifacts_invalid/);
});
test('candidate config never generates a stable feed; formal config requires frozen identity, tag and architecture',()=>{
 const candidate=forgeConfig({payload:'/fixture',metadata:{preparation:true,publishable:false},icon:''});assert.equal(candidate.makers[0].config.macUpdateManifestBaseUrl,undefined);assert.equal(candidate.packagerConfig.appBundleId,'app.homer.desktop.candidate');
 const metadata={version:'0.2.0',build:200,appId:'app.homer.desktop',releaseChannel:'stable',publishable:true,preparation:false,arch:'arm64',minimumMacOS:'27.0'},distribution={identity:'a'.repeat(40),keychainProfile:'synthetic',releaseTag:'v0.2.0'};
 for(const extra of [{appId:'wrong'},{arch:'ia32'},{releaseChannel:'qa'},{version:'0.2.0-beta'}])assert.throws(()=>forgeConfig({payload:'/fixture',metadata:{...metadata,...extra},distribution}),/desktop_distribution_inputs_required/);
 for(const releaseTag of [undefined,'latest','a/b',''])assert.throws(()=>forgeConfig({payload:'/fixture',metadata,distribution:{...distribution,releaseTag}}),/desktop_distribution_inputs_required/);
 assert.throws(()=>forgeConfig({payload:'/fixture',metadata}),/desktop_distribution_inputs_required/);
});

test('root-executed dependency preparation and pins participate in the existing source freeze guard',()=>{
 for(const path of ['scripts/prepare-desktop-dependencies.mjs','packaging/macos/dependencies-lock.json'])assert.ok(DESKTOP_CANDIDATE_PATHS.includes(path),path);
});

test('Windows config seals per-user NSIS payload without elevation helper',()=>{
 const metadata={platform:'win32',arch:'x64',version:'0.2.0',build:200,preparation:true,publishable:false};
 const config=forgeConfig({payload:'/fixture',metadata,icon:''});assert.equal(config.packagerConfig.osxSign,undefined);assert.equal(config.packagerConfig.executableName,'Homer');assert.equal(config.makers.length,0);
 const nsis=packaging.windowsInstallerConfig({metadata});assert.deepEqual(nsis.nsis,{oneClick:true,perMachine:false,packElevateHelper:false,deleteAppDataOnUninstall:false,differentialPackage:false});assert.equal(nsis.win.requestedExecutionLevel,'asInvoker');assert.equal(nsis.publish.url,'https://github.com/wolf3c/homer/releases/latest/download/');
});
test('explicit unsigned Windows release carries update configuration without enabling signing',()=>{
 const metadata={platform:'win32',arch:'x64',version:'0.2.0',build:269,preparation:false,publishable:true,appId:'app.homer.desktop',releaseChannel:'stable'};
 const distribution={unsignedWindows:true,releaseTag:'v0.2.0'};
 const forge=forgeConfig({payload:'/fixture',metadata,distribution});
 assert.equal(forge.packagerConfig.windowsSign,undefined);
 assert.ok(forge.packagerConfig.extraResource.some(p=>p.endsWith('app-update.yml')));
 const nsis=packaging.windowsInstallerConfig({metadata,distribution});
 assert.equal(nsis.forceCodeSigning,undefined);assert.equal(nsis.win.signtoolOptions,undefined);assert.equal(nsis.win.signExecutable,false);
 assert.equal(nsis.win.verifyUpdateCodeSignature,false);assert.equal(nsis.win.publisherName,undefined);
 const signed={identity:'a'.repeat(40),publisher:'CN=Homer, O=Homer, C=CN',releaseTag:'v0.2.0'};
 const signedConfig=packaging.windowsInstallerConfig({metadata,distribution:signed});
 assert.equal(signedConfig.forceCodeSigning,true);assert.equal(signedConfig.win.verifyUpdateCodeSignature,true);
 assert.equal(signedConfig.win.publisherName,signed.publisher);
 const candidate=forgeConfig({payload:'/fixture',metadata:{...metadata,appId:'app.homer.desktop.candidate',releaseChannel:undefined,publishable:false,preparation:true}});
 assert.ok(!candidate.packagerConfig.extraResource.some(p=>p.endsWith('app-update.yml')));
 assert.throws(()=>packaging.windowsInstallerConfig({metadata,distribution:{releaseTag:'v0.2.0'}}),/desktop_distribution_inputs_required/);
});
test('Windows resource seal refuses elevate helper and records finalized native helpers',t=>{
 const parent=resolve('.codex/scratch/electron-package-tests');mkdirSync(parent,{recursive:true});const root=mkdtempSync(join(parent,'windows-'));t.after(()=>rmSync(root,{recursive:true,force:true}));mkdirSync(join(root,'resources'));for(const name of ['node.exe','homer-image-decoder.mjs'])writeFileSync(join(root,'resources',name),'signed-synthetic');writeFileSync(join(root,'Homer.exe'),'signed-shell');
 const cua=join(root,'resources/runtime/cua');mkdirSync(cua,{recursive:true});writeFileSync(join(cua,'homer-cua-windows.exe'),'signed-cua');
 packaging.writeDesktopManifest(root,{platform:'win32',format:2});const sealed=readFileSync(join(root,'resources/desktop-manifest.json'),'utf8');assert.ok(JSON.parse(sealed).files.some(f=>f.path==='node.exe'));
 assert.doesNotThrow(()=>packaging.assertWindowsPayload(root));
 writeFileSync(join(cua,'homer-cua-windows.exe'),'tampered-cua');
 assert.throws(()=>packaging.assertWindowsPayload(root),/desktop_resource_changed/);
 writeFileSync(join(root,'resources/elevate.exe'),'injected');assert.throws(()=>packaging.writeDesktopManifest(root,{platform:'win32',format:2}),/desktop_elevation_helper_denied/);assert.equal(readFileSync(join(root,'resources/desktop-manifest.json'),'utf8'),sealed);
});

test('Windows native manifest keeps hashes and moves every installer URL to the same immutable asset',t=>{
 const parent=resolve('.codex/scratch/electron-package-tests');mkdirSync(parent,{recursive:true});const root=mkdtempSync(join(parent,'latest-')),installer=join(root,'Homer-win32-x64-0.2.0.exe');t.after(()=>rmSync(root,{recursive:true,force:true}));writeFileSync(installer,'signed-synthetic-installer');
 const sha512=createHash('sha512').update(readFileSync(installer)).digest('base64');const native={version:'0.2.0',files:[{url:'Homer-win32-x64-0.2.0.exe',sha512,size:readFileSync(installer).length}],path:'Homer-win32-x64-0.2.0.exe',sha512,releaseNotes:'discarded'};
 const noSize={version:native.version,files:[{url:native.path,sha512}],path:native.path,sha512};assert.equal(packaging.windowsRelease(noSize,installer,{version:'0.2.0'},'v0.2.0').files[0].size,readFileSync(installer).length);
 const final=packaging.windowsRelease(native,installer,{version:'0.2.0'},'v0.2.0');assert.equal(final.files[0].url,'https://github.com/wolf3c/homer/releases/download/v0.2.0/Homer-win32-x64-0.2.0.exe');assert.equal(final.path,final.files[0].url);assert.equal(final.sha512,sha512);assert.equal(final.releaseNotes,undefined);
 for(const bad of [{...final,version:'0.1.0'},{...final,sha512:'wrong'},{...final,files:[{...final.files[0],size:0}]},{...final,files:[{...final.files[0],isAdminRightsRequired:true}]}])assert.throws(()=>packaging.windowsRelease(bad,installer,{version:'0.2.0'},'v0.2.0'),/desktop_update_artifacts_invalid/);
});
test('NSIS cannot mutate an already sealed Windows payload',t=>{
 const parent=resolve('.codex/scratch/electron-package-tests');mkdirSync(parent,{recursive:true});const root=mkdtempSync(join(parent,'sealed-'));t.after(()=>rmSync(root,{recursive:true,force:true}));mkdirSync(join(root,'resources'));writeFileSync(join(root,'Homer.exe'),'signed-shell');writeFileSync(join(root,'resources/node.exe'),'signed-node');packaging.writeDesktopManifest(root,{format:2,platform:'win32'});packaging.assertWindowsPayload(root);
 writeFileSync(join(root,'resources/node.exe'),'mutated');assert.throws(()=>packaging.assertWindowsPayload(root),/desktop_resource_changed/);
});
test('Windows resource seal covers the capture panel and the shell archive that carries its preload',t=>{
 const parent=resolve('.codex/scratch/electron-package-tests');mkdirSync(parent,{recursive:true});
 const root=mkdtempSync(join(parent,'capture-panel-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const resources=join(root,'resources'),panel='homer/dist/capture-panel/capture-panel.html';
 mkdirSync(join(resources,'homer/dist/capture-panel'),{recursive:true});
 writeFileSync(join(root,'Homer.exe'),'synthetic-shell');
 writeFileSync(join(resources,'app.asar'),'synthetic-preload-archive');
 writeFileSync(join(resources,panel),'synthetic-capture-page');
 packaging.writeDesktopManifest(root,{format:2,platform:'win32'});
 const manifest=JSON.parse(readFileSync(join(resources,'desktop-manifest.json'),'utf8'));
 assert.deepEqual(manifest.files.map(file=>file.path),['app.asar',panel]);
 packaging.assertWindowsPayload(root);
 writeFileSync(join(resources,panel),'mutated');
 assert.throws(()=>packaging.assertWindowsPayload(root),/desktop_resource_changed/);
});

for(const arch of ['arm64','x64'])test('locked MacUpdater reads packaged config and verifies '+arch+' ZIP before native staging',async t=>{
 const {createRequire}=await import('node:module');
 const {Readable}=await import('node:stream');
 const {pipeline}=await import('node:stream/promises');
 const {createWriteStream}=await import('node:fs');
 const require=createRequire(import.meta.url),entry=require.resolve('electron-updater/out/MacUpdater.js'),locked=createRequire(entry);
 assert.equal(require('electron-updater/package.json').version,'6.8.11');
 const {GenericProvider}=locked('./providers/GenericProvider');
 const {DigestTransform,CancellationToken}=locked('builder-util-runtime');
 const parent=resolve('.codex/scratch/electron-package-tests');mkdirSync(parent,{recursive:true});
 const root=mkdtempSync(join(parent,'locked-updater-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
 const metadata={version:'0.2.0',build:200,appId:'app.homer.desktop',releaseChannel:'stable',publishable:true,preparation:false,arch,minimumMacOS:'14.0'};
 const distribution={identity:'a'.repeat(40),keychainProfile:'synthetic',releaseTag:'v0.2.0'};
 const path=join(root,'app-update.yml'),config=packaging.desktopUpdateConfig(metadata,distribution);
 assert.ok(forgeConfig({payload:root,metadata,distribution}).packagerConfig.extraResource.includes(path));
 writeFileSync(path,JSON.stringify(config));
 const {MacUpdater,calls}=await fakeMac(arch);
 const updater=new MacUpdater(config,{version:'0.1.0',name:'Homer fixture',baseCachePath:root,appUpdateConfigPath:path});
 updater.logger=null;updater.autoInstallOnAppQuit=false;
 const filename='Homer-mac-'+arch+'.zip',zip=Buffer.from('synthetic ZIP bytes '+arch);
 const sha512=createHash('sha512').update(zip).digest('base64');
 const update={version:'0.2.0',files:[{url:filename,sha512,size:zip.length}]};
 const provider=new GenericProvider(config,updater,{platform:'darwin',executor:{request:async options=>{
  assert.match(options.path,new RegExp('latest-'+arch+'-mac\\.yml'));
  return JSON.stringify(update);
 }}});
 const info=await provider.getLatestVersion();
 let bytes=Buffer.from('wrong bytes');
 updater.httpExecutor={download:async(url,destination,{sha512})=>{
  assert.equal(new URL(url).pathname.split('/').at(-1),filename);
  await pipeline(Readable.from([bytes]),new DigestTransform(sha512),createWriteStream(destination));
 }};
 const download=()=>updater.doDownloadUpdate({updateInfoAndProvider:{info,provider},disableDifferentialDownload:true,cancellationToken:new CancellationToken()});
 await assert.rejects(download(),/checksum mismatch/);
 bytes=zip;await download();
 assert.deepEqual(readFileSync(join(root,config.updaterCacheDirName,'pending',filename)),zip);
 assert.deepEqual(calls,['native-feed']);
 updater.quitAndInstall();
 assert.deepEqual(calls,['native-feed','native-stage']);
});

async function fakeMac(arch){
 const {EventEmitter}=await import('node:events');
 const native=new EventEmitter(),calls=[];
 native.setFeedURL=()=>calls.push('native-feed');
 native.checkForUpdates=()=>calls.push('native-stage');
 const fakeServer=new EventEmitter();
 fakeServer.listen=(_port,_host,callback)=>{callback();return fakeServer;};
 fakeServer.address=()=>({port:43210});fakeServer.close=callback=>callback();
 const module={exports:{}};
 const {createRequire}=await import('node:module'),{runInNewContext}=await import('node:vm');
 const entry=createRequire(import.meta.url).resolve('electron-updater/out/MacUpdater.js'),locked=createRequire(entry);
 runInNewContext(readFileSync(entry,'utf8'),{exports:module.exports,process:{arch},Buffer,URL,console,require:name=>{
  if(name==='electron')return {autoUpdater:native};
  if(name==='http')return {createServer:()=>fakeServer};
  if(name==='child_process')return {execFileSync:()=>arch==='arm64'?'ARM':''};
  return locked(name);
 }},{filename:entry});
 return {MacUpdater:module.exports.MacUpdater,calls};
}

test('only immutable full installers for the advertised release can interrupt a transfer',()=>{
 const version='0.2.10',base='https://github.com/wolf3c/homer/releases/download/';
 const path='/Homer-windows-x64.exe',sha512=createHash('sha512').update('A').digest('base64');
 const select=(url,extra={})=>{
  const info={version,files:[{url,size:1,sha512,...extra}]};
  return packageOffer({updateInfoAndProvider:{info}},{updateInfo:info,isUpdateAvailable:true},'win32','x64');
 };
 assert.ok(newer(version,'0.2.9'));assert.equal(newer('0.2.9',version),false);
 for(const tag of [version,'v'+version])assert.equal(select(base+tag+path).version,version);
 for(const tag of ['latest','v0.2.9','v0.2.10-beta'])assert.throws(()=>select(base+tag+path),/update_check_failed/);
 for(const file of [{size:0},{sha512:'bad'},{isAdminRightsRequired:true}])assert.throws(()=>select(base+version+path,file),/update_check_failed/);
});

for(const platform of ['darwin','win32'])test('locked '+platform+' updater stages only A during and after a later check, including cache hits',async t=>{
 const mac=platform==='darwin',arch=mac?'arm64':'x64';
 const {MacUpdater,calls}=await fakeMac(arch);
 const {NsisUpdater}=await import('electron-updater');
 const root=mkdtempSync(join((await import('node:os')).tmpdir(),'homer-stage-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const config={provider:'generic',channel:mac?'latest-arm64':'latest',url:'https://github.com/wolf3c/homer/releases/latest/download/',updaterCacheDirName:'isolated'};
 const app={version:'1.0.0',name:'test',isPackaged:true,whenReady:async()=>{},userDataPath:root,appUpdateConfigPath:join(root,'app-update.yml'),baseCachePath:root};
 writeFileSync(app.appUpdateConfigPath,JSON.stringify(config));
 const digest=bytes=>createHash('sha512').update(bytes).digest('base64');
 const name=mac?'Homer-mac-arm64.zip':'Homer-windows-x64.exe';
 const manifest=(version,bytes)=>JSON.stringify({version,minimumSystemVersion:'1.0.0',files:[{
  url:'https://github.com/wolf3c/homer/releases/download/v'+version+'/'+name,sha512:digest(bytes),size:bytes.length,
 }]});
 class Adapter extends (mac?MacUpdater:NsisUpdater){constructor(){super(null,app);}}
 const updater=packageUpdater(Adapter,config,(file,offer)=>digest(readFileSync(file))!==offer.sha512);
 const b=Promise.withResolvers(),pending=Promise.withResolvers();
 let checks=0;
 updater.logger=null;updater.autoDownload=false;updater.autoInstallOnAppQuit=false;
 updater.httpExecutor={request:async()=>{
  if(++checks===1)return manifest('1.0.1','A');
  pending.resolve();return b.promise;
 }};
 updater.setFeedURL(config);
 const result=await updater.checkForUpdates();
 const offer=packageOffer(updater,result,platform,arch,'27.0.0');
 offer.path=join(root,'saved-A');writeFileSync(offer.path,'A');
 const check=updater.checkForUpdates();await pending.promise;
 const file=await updater.stage(offer);
 assert.equal(readFileSync(file,'utf8'),'A');
 b.resolve(manifest('1.0.2','B'));await check;
 assert.equal(updater.updateInfoAndProvider.info.version,'1.0.2');
 assert.equal(await updater.stage(offer),file);
 assert.equal(readFileSync(file,'utf8'),'A');
 if(!mac)assert.equal(updater.installerPath,file);
 writeFileSync(file,'B');
 await assert.rejects(updater.stage(offer),/update_integrity_failed/);
 assert.deepEqual(calls,mac?['native-feed','native-feed']:[]);
 assert.equal(readFileSync(await updater.stage(offer),'utf8'),'A');
 assert.equal(checks,2);
});

function redirectedDownload(t){
 const root=mkdtempSync(join(tmpdir(),'homer-download-'));
 t.after(()=>rmSync(root,{recursive:true,force:true}));
 const offer={name:'Homer.zip',url:'https://example.invalid/A',size:2};
 const response=new PassThrough();response.statusCode=200;
 const controller=new AbortController();
 let aborts=0;
 const request=Object.assign(new EventEmitter(),{
  end(){this.emit('redirect',302,'GET','https://example.invalid/asset');},
  followRedirect(){this.emit('response',response);},
  abort(){aborts++;},
 });
 const net={request:()=>request};
 const pending=downloadPackage(net,null,root,offer,controller.signal);
 return {root,response,controller,pending,assertClean(){
  assert.ok(response.destroyed);assert.equal(aborts,1);assert.deepEqual(readdirSync(root),[]);
 }};
}

test('aborting a redirected transfer waits for a delayed exclusive open before cleanup',async t=>{
 const opened=Promise.withResolvers();
 t.mock.method(fs,'open',(path,flags,mode,callback)=>{
  setTimeout(()=>open(path,flags,mode,(error,fd)=>{callback(error,fd);opened.resolve();}),20);
 });
 const {response,controller,pending,assertClean}=redirectedDownload(t);
 const read=once(response,'data');response.write('A');await read;
 controller.abort();
 await assert.rejects(pending,{name:'AbortError'});
 await opened.promise;
 assertClean();
});

test('aborting a redirected transfer removes its partially written file',async t=>{
 const {root,response,controller,pending,assertClean}=redirectedDownload(t);
 response.write('A');
 await t.waitFor(()=>assert.equal(readFileSync(join(root,readdirSync(root)[0]),'utf8'),'A'));
 controller.abort();
 await assert.rejects(pending,{name:'AbortError'});
 assertClean();
});

test('a failed exclusive open preserves the existing file',async t=>{
 t.mock.method(fs,'open',(path,...args)=>{
  writeFileSync(path,'existing');
  open(path,...args);
 });
 const {root,response,pending}=redirectedDownload(t);
 response.end('AB');
 await assert.rejects(pending,{code:'EEXIST'});
 const [file]=readdirSync(root);
 assert.ok(file,'pre-existing file was removed');
 assert.equal(readFileSync(join(root,file),'utf8'),'existing');
});

test('a truncated redirected transfer fails integrity and removes the partial file',async t=>{
 const {response,pending,assertClean}=redirectedDownload(t);
 response.end('A');
 await assert.rejects(pending,/update_integrity_failed/);
 assertClean();
});

test('a redirected transfer cleans up after a response error',async t=>{
 const {response,pending,assertClean}=redirectedDownload(t);
 await new Promise(resolve=>setImmediate(resolve));
 response.destroy(Error('connection lost'));
 await assert.rejects(pending,/connection lost/);
 assertClean();
});

test('a complete redirected transfer keeps the downloaded bytes',async t=>{
 const {response,pending}=redirectedDownload(t);
 response.end('AB');
 assert.equal(readFileSync(await pending,'utf8'),'AB');
});
