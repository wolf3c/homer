import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,mkdtempSync,writeFileSync,readFileSync,existsSync,rmSync} from 'node:fs';
import {resolve,join} from 'node:path';
import forgeConfig,* as packaging from '../packaging/electron/forge.config.mjs';
import {DESKTOP_CANDIDATE_PATHS} from '../scripts/desktop-source.mjs';
import {createHash} from 'node:crypto';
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
 const {runInNewContext}=await import('node:vm');
 const {EventEmitter}=await import('node:events');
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
 const native=new EventEmitter(),calls=[];
 native.setFeedURL=()=>calls.push('native-feed');
 native.checkForUpdates=()=>calls.push('native-stage');
 const fakeServer=new EventEmitter();
 fakeServer.listen=(_port,_host,callback)=>{callback();return fakeServer;};
 fakeServer.address=()=>({port:43210});fakeServer.close=callback=>callback();
 const module={exports:{}};
 runInNewContext(readFileSync(entry,'utf8'),{exports:module.exports,process:{arch},Buffer,URL,console,require:name=>{
  if(name==='electron')return {autoUpdater:native};
  if(name==='http')return {createServer:()=>fakeServer};
  if(name==='child_process')return {execFileSync:()=>arch==='arm64'?'ARM':''};
  return locked(name);
 }},{filename:entry});
 const updater=new module.exports.MacUpdater(config,{version:'0.1.0',name:'Homer fixture',baseCachePath:root,appUpdateConfigPath:path});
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
