// Prepare the existing backend, then let Forge own the app and ZIP lifecycle.
import {readFileSync,writeFileSync,readdirSync,mkdirSync,cpSync,lstatSync,symlinkSync,statSync,realpathSync} from 'node:fs';
import {resolve,join,dirname,relative,basename} from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {execFileSync} from 'node:child_process';
import {createHash,createPublicKey,verify} from 'node:crypto';
import {prepareDependencies,CODEX_VERSION} from './prepare-desktop-dependencies.mjs';
import {prepareDesktopSource} from './desktop-source.mjs';
const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
if(process.version!=='v22.22.0'||!(process.platform==='darwin'&&['arm64','x64'].includes(process.arch)||['win32','linux'].includes(process.platform)&&process.arch==='x64'))throw Error('desktop_build_runtime_required');
const option=name=>{const at=process.argv.indexOf(name);if(at<0)return;if(!process.argv[at+1]||process.argv[at+1].startsWith('--'))throw Error('desktop_build_option_missing');return process.argv[at+1];};
const websiteOrigin=option('--website-origin'),gatewayOrigin=option('--gateway-origin');
const windows=process.platform==='win32',linux=process.platform==='linux',mac=process.platform==='darwin',git=windows?'git.exe':'/usr/bin/git';
const arch=process.arch,minimumMacOS=option('--minimum-macos')??(arch==='arm64'?'27.0':undefined);
if(mac&&!/^\d+\.\d+$/.test(minimumMacOS??''))throw Error('desktop_explicit_minimum_macos_required');
if(!websiteOrigin||!gatewayOrigin)throw Error('desktop_account_origins_required');
if(linux&&process.argv.includes('--distribution'))throw Error('desktop_linux_distribution_unverified');
const unsignedWindows=process.argv.includes('--unsigned-windows');
const distribution=process.argv.includes('--distribution')?{identity:windows?process.env.HOMER_WINDOWS_CERT_SHA1:process.env.HOMER_MAC_SIGNING_IDENTITY,publisher:windows?process.env.HOMER_WINDOWS_PUBLISHER:undefined,keychainProfile:process.env.HOMER_NOTARY_KEYCHAIN_PROFILE,releaseTag:option('--release-tag'),...(unsignedWindows?{unsignedWindows:true}:{})}:undefined;
const appleSilicon=mac&&arch==='arm64';
const rtcCandidate=process.argv.includes('--with-mobile-rtc');
if(rtcCandidate&&!mac)throw Error('desktop_mobile_rtc_platform_invalid');
const buildMobileRtc=mac&&Boolean(distribution||rtcCandidate||!appleSilicon&&minimumMacOS==='13.0');
if(buildMobileRtc&&Number(minimumMacOS.split('.')[0])<(appleSilicon?27:13))throw Error('desktop_mobile_rtc_minimum_macos_required');
if(unsignedWindows&&(!windows||!distribution))throw Error('desktop_unsigned_windows_invalid');
if(distribution&&(!unsignedWindows&&(!/^[0-9A-Fa-f]{40}$/.test(distribution.identity??'')||(!windows&&!distribution.keychainProfile)||(windows&&!/^CN=.+,/.test(distribution.publisher??'')))||!/^v?[0-9][A-Za-z0-9._-]*$/.test(distribution.releaseTag??'')||process.argv.includes('--prepare-candidate')||process.argv.includes('--local-working-tree')))throw Error('desktop_distribution_inputs_required');
const requestedBuild=option('--build-number');
if(distribution&&(!/^[1-9][0-9]*$/.test(requestedBuild??'')||!Number.isSafeInteger(Number(requestedBuild))))throw Error('desktop_distribution_build_number_required');
if(!distribution&&requestedBuild!==undefined)throw Error('desktop_candidate_build_number_not_allowed');
if(distribution)distribution.build=Number(requestedBuild);
const sparklePublicKey=option('--sparkle-public-key'),sparkleSigningKey=option('--sparkle-signing-key-file');
if(sparklePublicKey||sparkleSigningKey){
 if(!mac||!distribution||!/^[A-Za-z0-9+/]{43}=$/.test(sparklePublicKey??'')||!sparkleSigningKey)throw Error('desktop_sparkle_distribution_inputs_required');
 distribution.sparklePublicKey=sparklePublicKey;
}
const sourceSha=option('--source-sha'),scratch=resolve(option('--scratch')??join(root,'.codex/scratch/electron-desktop')),maintenance=option('--maintenance');
if(!maintenance)throw Error('desktop_explicit_maintenance_required');
if(!scratch.startsWith(join(root,'.codex/scratch/')))throw Error('desktop_build_scratch_required');
mkdirSync(scratch,{recursive:true});
if(realpathSync(scratch)!==scratch)throw Error('desktop_source_symlink_denied');
const stage=join(scratch,'compiled-product'),payload=join(scratch,'payload'),shell=join(scratch,'shell');
const provenance=prepareDesktopSource({root,sourceSha,stage,prepareCandidate:process.argv.includes('--prepare-candidate'),localWorkingTree:process.argv.includes('--local-working-tree')});
const hash=bytes=>createHash('sha256').update(bytes).digest('hex'),digest=value=>hash(JSON.stringify(value));
const modules=realpathSync(join(resolve(maintenance),'node_modules'));
const lock=JSON.parse(readFileSync(join(stage,'package-lock.json')));
for(const name of ['typescript','vite','electron','@electron-forge/core','@electron-forge/maker-zip','electron-updater',...(mac?[]:['electron-builder','sharp']),...(windows?['js-yaml']:[])]){
 const version=JSON.parse(readFileSync(join(modules,name,'package.json'))).version;
 if(version!==lock.packages?.['node_modules/'+name]?.version)throw Error('desktop_toolchain_lock_mismatch:'+name);
}
symlinkSync(modules,join(stage,'node_modules'),windows?'junction':'dir');
const sources=[];
function visit(directory,prefix,accept){for(const name of readdirSync(directory).sort()){
 if(['.DS_Store','node_modules'].includes(name))continue;
 const path=join(directory,name),rel=join(prefix,name),stat=lstatSync(path);
 if(stat.isSymbolicLink())throw Error('desktop_source_symlink_denied');
 if(stat.isDirectory())visit(path,rel,accept);else if(stat.isFile())accept(path,rel);
}}
visit(stage,'',(path,rel)=>sources.push({path:rel,sha256:hash(readFileSync(path))}));
const run=(bin,args,cwd=stage)=>execFileSync(bin,args,{cwd,stdio:'inherit',env:{...(windows?{SystemRoot:process.env.SystemRoot,TEMP:join(scratch,'build-tmp'),TMP:join(scratch,'build-tmp')}:{ }),PATH:dirname(process.execPath)+(windows?';'+join(process.env.SystemRoot,'System32')+ ';'+process.env.PATH:':/usr/bin:/bin'),HOME:join(scratch,'build-home'),TMPDIR:join(scratch,'build-tmp'),LANG:'en_US.UTF-8'},timeout:180000});
for(const directory of ['build-home','build-tmp','payload','shell'])mkdirSync(join(scratch,directory),{recursive:true});
run(process.execPath,[join(modules,'typescript/bin/tsc'),'-p',join(stage,'tsconfig.json')]);
run(process.execPath,[join(modules,'typescript/bin/tsc'),'--noEmit','-p',join(stage,'ui/tsconfig.json')]);
run(process.execPath,[join(stage,'scripts/copy-media-readers.mjs')]);
run(process.execPath,[join(stage,'scripts/build-preview-annotation.mjs')]);
const uiHash=digest(sources.filter(x=>x.path.replaceAll('\\','/').startsWith('ui/')||x.path.replaceAll('\\','/').startsWith('assets/branding/')));
run(process.execPath,[join(modules,'vite/bin/vite.js'),'build','--configLoader','runner','--base',`/ui/${uiHash}/`,'--config',join(stage,'ui/vite.config.ts')],join(stage,'ui'));
run(process.execPath,[join(modules,'vite/bin/vite.js'),'build','--config',join(stage,'ui/capture-panel-vite.config.mjs')],join(stage,'ui'));
const archiveSource=option('--archive-source')?resolve(option('--archive-source')):undefined;
const dependencies=prepareDependencies(scratch,{archiveSource});
const homer=join(payload,'homer');
for(const part of ['dist','prompts','assets','package.json','package-lock.json','.codex/skills'])cpSync(join(stage,part),join(homer,part),{recursive:true,filter:path=>path!==join(stage,'dist/update-review-page.js')});
for(const name of ['dev.mjs','trusted-build.mjs','pinned-build.mjs','dev-ingress.mjs','state-refresh-timings.mjs','desktop-runtime.mjs','desktop-profile.mjs','windows-security.mjs','macos-power.mjs','windows-power.mjs','desktop-wake.mjs']){mkdirSync(join(homer,'scripts'),{recursive:true});cpSync(join(stage,'scripts',name),join(homer,'scripts',name));}
mkdirSync(join(homer,'packaging/windows'),{recursive:true});cpSync(join(stage,'packaging/windows/power-task.ps1'),join(homer,'packaging/windows/power-task.ps1'));
const {dependencyIdentity,dependencyFilesHash,pinnedInventory}=await import(pathToFileURL(join(stage,'scripts/pinned-build.mjs')).href);
const identity=dependencyIdentity(stage),notices=[];
if(linux&&['@img/sharp-linux-x64','@img/sharp-libvips-linux-x64'].some(name=>!identity.packages.some(pkg=>pkg.name===name)))throw Error('desktop_linux_image_dependency_missing');
if(windows&&!identity.packages.some(pkg=>pkg.name==='@img/sharp-win32-x64'&&pkg.version==='0.35.5'))throw Error('desktop_windows_image_dependency_missing');
for(const pkg of identity.packages){
 const rel=relative(modules,pkg.path);if(rel.startsWith('..'))throw Error('desktop_external_dependency');
 cpSync(pkg.path,join(homer,'node_modules',rel),{recursive:true,dereference:false,filter:path=>path===pkg.path||!relative(pkg.path,path).split(/[\\/]/).includes('node_modules')});
 notices.push({name:pkg.name,version:pkg.version,license:JSON.parse(readFileSync(join(pkg.path,'package.json'))).license,contentsHash:pkg.filesHash,path:rel});
}
const mobileRtc=buildMobileRtc?await import(pathToFileURL(join(stage,'scripts/desktop-mobile-rtc.mjs')).href):undefined;
if(mobileRtc){
 const addonPath=mobileRtc.desktopMobileRtcAddon(arch),addon=join(homer,'node_modules',addonPath);
 const nativePackage=notices.find(pkg=>pkg.path===dirname(addonPath));
 if(!nativePackage||!lstatSync(addon).isFile())throw Error('desktop_mobile_rtc_dependency_missing');
 const nativeBuild=join(scratch,'mobile-rtc-addon');
 const proxyEnv=Object.fromEntries(Object.entries(process.env).filter(([name])=>/^(https?|all|no)_proxy$/i.test(name)));
 execFileSync('/bin/bash',[join(stage,'scripts/build-mobile-rtc-addon.sh'),appleSilicon?(option('--rtc-openssl-root')??'/opt/homebrew/opt/openssl@3'):'-',nativeBuild],{
  cwd:stage,stdio:'inherit',timeout:appleSilicon?600000:1200000,env:{...proxyEnv,PATH:dirname(process.execPath)+':/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',HOME:join(scratch,'build-home'),TMPDIR:join(scratch,'build-tmp'),LANG:'en_US.UTF-8'},
 });
 cpSync(join(nativeBuild,'node_datachannel.node'),addon);
 nativePackage.contentsHash=dependencyFilesHash(dirname(addon));
}
cpSync(join(dependencies.node,windows?'node.exe':'bin/node'),join(payload,windows?'node.exe':'node'));
if(distribution&&mac){
 console.log('Signing bundled Node.js');
 execFileSync('/usr/bin/codesign',['--force','--sign',distribution.identity,'--timestamp=http://timestamp.apple.com/ts01','--options','runtime','--entitlements',join(stage,'packaging/electron/node-entitlements.plist'),join(payload,'node')],{stdio:'inherit',timeout:180000,killSignal:'SIGKILL'});
 console.log('Bundled Node.js signed');
}
mkdirSync(join(payload,'runtime'),{recursive:true});mkdirSync(join(payload,'licenses'),{recursive:true});
if(buildMobileRtc&&!appleSilicon)cpSync(join(scratch,'mobile-rtc-addon/OpenSSL-LICENSE'),join(payload,'licenses/OpenSSL-LICENSE'));
cpSync(dependencies.codex,join(payload,'runtime/codex'),{recursive:true});cpSync(dependencies.cli,join(payload,'runtime/codex-cli'),{recursive:true});
if(dependencies.cua){
 if(!windows)execFileSync('/usr/bin/codesign',['--verify','--strict',join(dependencies.cua,'cua-driver')],{stdio:'inherit'});
 cpSync(dependencies.cua,join(payload,'runtime/cua'),{recursive:true});
 if(windows){
  const framework=join(process.env.SystemRoot,'Microsoft.NET/Framework64/v4.0.30319');
  run(join(framework,'csc.exe'),['/nologo','/target:winexe','/platform:x64','/optimize+',
   ...['System.Web.Extensions.dll','WPF/WindowsBase.dll','WPF/UIAutomationClient.dll','WPF/UIAutomationTypes.dll'].map(file=>'/reference:'+join(framework,file)),
   '/out:'+join(payload,'runtime/cua/homer-cua-windows.exe'),join(stage,'packaging/windows/CuaWindows.cs')]);
 }else run('/usr/bin/xcrun',['swiftc','-O','-target','arm64-apple-macos'+minimumMacOS,'-module-cache-path',join(scratch,'native-build/module-cache'),join(stage,'packaging/macos/ChromeViewport.swift'),'-o',join(payload,'runtime/cua/chrome-viewport')]);
}
for(const [source,name]of [[join(dependencies.node,'LICENSE'),'Node-LICENSE'],[join(scratch,'codex-LICENSE'),'Codex-LICENSE'],[join(scratch,'codex-NOTICE'),'Codex-NOTICE']])cpSync(source,join(payload,'licenses',name));
cpSync(join(modules,'electron/LICENSE'),join(payload,'licenses/Electron-LICENSE'));
cpSync(join(stage,'dist/office-preview/NOTICES.txt'),join(payload,'licenses/Office-Preview-NOTICES.txt'));
cpSync(join(modules,'electron/dist/LICENSES.chromium.html'),join(payload,'licenses/Chromium-LICENSES.html'));
let macUpdateSdk;
if(!mac){
 cpSync(join(stage,'packaging/windows/image-decoder.mjs'),join(payload,'homer-image-decoder.mjs'));
}else{
 const {buildMacPower}=await import(pathToFileURL(join(stage,'scripts/build-macos-power.mjs')).href);
 buildMacPower({root:stage,output:payload,arch,minimumMacOS,identity:distribution?.identity??'-',run:(bin,args)=>bin==='/usr/bin/codesign'?execFileSync(bin,args,{stdio:'inherit'}):run(bin,args)});
 if(sparklePublicKey){
  const {buildMacUpdate}=await import(pathToFileURL(join(stage,'scripts/build-macos-update.mjs')).href);
  macUpdateSdk=buildMacUpdate({root:stage,output:payload,scratch,archiveSource:option('--archive-source')?resolve(option('--archive-source')):undefined,arch,minimumMacOS,run});
  execFileSync('/usr/bin/codesign',['--force','--sign',distribution.identity,'--timestamp=http://timestamp.apple.com/ts01','--options','runtime',join(payload,'HomerUpdate.app')],{stdio:'inherit'});
 }
 for(const [name,source] of [['homer-image-decoder','ImageDecoder.swift'],['homer-window-capture','WindowCapture.swift']]){
  const executable=join(payload,name);
  run('/usr/bin/xcrun',['swiftc','-O',...(name==='homer-window-capture'?['-parse-as-library']:[]),'-target',`${arch==='arm64'?'arm64':'x86_64'}-apple-macos${minimumMacOS}`,'-module-cache-path',join(scratch,'native-build/module-cache'),join(stage,'packaging/macos',source),'-o',executable]);
  execFileSync('/usr/bin/codesign',['--force','--sign',distribution?.identity??'-',...(distribution?['--timestamp=http://timestamp.apple.com/ts01','--options','runtime']:[]),executable],{stdio:'inherit'});
 }
}
const vendor=join(payload,'runtime/codex/vendor',dependencies.vendor),voice=JSON.parse(readFileSync(join(vendor,'codex-resources/voice/manifest.json')));
for(const [path,sha]of Object.entries(voice.sha256))if(hash(readFileSync(join(vendor,path)))!==sha)throw Error('desktop_codex_original_manifest_changed');
const files=pinnedInventory(homer),sourceHash=digest({sources,provenance}),manifest=digest(files);
writeFileSync(join(homer,'build-manifest.json'),JSON.stringify({sourceHash,manifest,files})+'\n');
const {schemaHash,sourceSnapshot}=await import(pathToFileURL(join(stage,'scripts/dev-build.mjs')).href);
const {MAIN_TOOLS_HASH}=await import(pathToFileURL(join(homer,'dist/recursive-tools.js')).href);
const product=JSON.parse(readFileSync(join(stage,'package.json'))),electron=product.devDependencies.electron;
const build=distribution?.build??Number(execFileSync(git,['rev-list','--count',sourceSha],{cwd:root,encoding:'utf8'}));
const {validateHomerOrigins}=await import(pathToFileURL(join(homer,'dist/homer-account.js')).href);
const account=validateHomerOrigins({websiteOrigin,gatewayOrigin},provenance.preparation);
const metadata={account,arch,...(mac?{minimumMacOS}:{}),...(!linux?{powerWake:1}:{}),...(sparklePublicKey?{sparkleUpdate:1}:{}),...(mac?{}:{platform:process.platform}),...(distribution?{appId:'app.homer.desktop',releaseChannel:'stable'}:{}),...(provenance.localWorkingTree?{localWorkingTree:true}:{}),format:2,version:product.version,build,gitSha:sourceSha,preparation:provenance.preparation,publishable:!linux&&provenance.publishable,sourceHash,manifest,uiHash,schema:schemaHash(sourceSnapshot(stage)),toolsHash:MAIN_TOOLS_HASH,node:'22.22.0',codex:CODEX_VERSION,electron};
cpSync(join(stage,'packaging/electron/main.mjs'),join(shell,'main.mjs'));
cpSync(join(stage,'packaging/electron/preload.cjs'),join(shell,'preload.cjs'));
cpSync(join(stage,'packaging/electron/capture-panel-preload.cjs'),join(shell,'capture-panel-preload.cjs'));
for(const name of ['preview-pages.mjs','office-preview.mjs','preview-automation.mjs','preview-content-preload.cjs','performance-trace.mjs','desktop-update.mjs'])cpSync(join(stage,'packaging/electron',name),join(shell,name));
if(linux&&archiveSource){
 const zip=`electron-v${electron}-linux-x64.zip`;
 const expected=JSON.parse(readFileSync(join(modules,'electron/checksums.json'),'utf8'))[zip];
 if(!expected||hash(readFileSync(join(archiveSource,zip)))!==expected)throw Error('desktop_electron_integrity_failed');
}
writeFileSync(join(shell,'package.json'),JSON.stringify({...(linux?{desktopName:'homer-desktop.desktop'}:{}),dependencies:{'electron-updater':product.devDependencies['electron-updater'],...(windows?{'js-yaml':product.devDependencies['js-yaml']}:{})},name:'homer-desktop',author:'Homer',version:product.version,private:true,type:'module',main:'main.mjs',devDependencies:{electron}})+'\n');
const {createDesktopIcon}=await import(pathToFileURL(join(stage,'scripts/desktop-icon.mjs')).href);
const icon=windows?undefined:linux?join(stage,'assets/branding/odysseus-20261030/homer-odysseus-1024.png'):createDesktopIcon({source:join(stage,'assets/branding/odysseus-20261030/homer-odysseus-1024.png'),directory:join(scratch,'icons'),run});
const {default:config,windowsInstallerConfig,windowsRelease,assertWindowsPayload,desktopUpdateConfig,writeDesktopManifest}=await import(pathToFileURL(join(stage,'packaging/electron/forge.config.mjs')).href);
const {api,utils}=await import(pathToFileURL(join(modules,'@electron-forge/core/dist/api/index.js')).href);
utils.registerForgeConfigForDirectory(shell,config({payload,metadata,icon,distribution,electronZipDir:archiveSource}));
{
 // Carry runtime dependencies into the generated shell before ASAR sealing.
 const shellInputs=join(scratch,'shell-dependencies');mkdirSync(shellInputs);writeFileSync(join(shellInputs,'package.json'),readFileSync(join(shell,'package.json')));cpSync(join(stage,'package-lock.json'),join(shellInputs,'package-lock.json'));symlinkSync(modules,join(shellInputs,'node_modules'),windows?'junction':'dir');
 for(const pkg of dependencyIdentity(shellInputs).packages){const rel=relative(modules,pkg.path);notices.push({name:pkg.name,version:pkg.version,license:JSON.parse(readFileSync(join(pkg.path,'package.json'))).license,contentsHash:pkg.filesHash,path:'app.asar/node_modules/'+rel});cpSync(pkg.path,join(shell,'node_modules',rel),{recursive:true,dereference:false,filter:path=>path===pkg.path||!relative(pkg.path,path).split(/[\\/]/).includes('node_modules')});}

}
const updateConfig=desktopUpdateConfig(metadata,distribution);
if(updateConfig)writeFileSync(join(payload,'app-update.yml'),JSON.stringify(updateConfig)+'\n');
writeFileSync(join(payload,'licenses/Homer-runtime-notices.json'),JSON.stringify({dependencies:notices,official:dependencies.components},null,2)+'\n');
let result;
try{
 const input={dir:shell,outDir:join(scratch,'forge'),platform:process.platform,arch};
 result=mac?await api.make(input):await api.package(input);
}
finally{utils.unregisterForgeConfigForDirectory(shell);}
let artifacts=mac?result.flatMap(item=>item.artifacts):[];
const bundle=join(scratch,`forge/Homer-${process.platform}-${arch}`,mac?'Homer.app':'');
if(macUpdateSdk){
 const zip=artifacts.find(path=>path.endsWith('.zip'));
 if(!zip)throw Error('desktop_sparkle_archive_missing');
 let signature;
 try{signature=execFileSync(join(macUpdateSdk,'bin/sign_update'),['-p','--ed-key-file',resolve(sparkleSigningKey),zip],{encoding:'utf8',timeout:60000,stdio:['ignore','pipe','ignore']}).trim();}
 catch{throw Error('desktop_sparkle_signing_failed');}
 if(!/^[A-Za-z0-9+/]{86}==$/.test(signature))throw Error('desktop_sparkle_signature_invalid');
 const publicKey=createPublicKey({key:{kty:'OKP',crv:'Ed25519',x:Buffer.from(sparklePublicKey,'base64').toString('base64url')},format:'jwk'});
 if(!verify(null,readFileSync(zip),publicKey,Buffer.from(signature,'base64')))throw Error('desktop_sparkle_signature_invalid');
 const feed=join(dirname(zip),`sparkle-${arch}.xml`);
 const url=`https://github.com/wolf3c/homer/releases/download/${distribution.releaseTag}/Homer-mac-${arch}.zip`;
 const {sparkleAppcast}=await import(pathToFileURL(join(stage,'scripts/build-macos-update.mjs')).href);
 writeFileSync(feed,sparkleAppcast({version:metadata.version,build,minimumMacOS,url,bytes:statSync(zip).size,signature}));
 artifacts.push(feed);
}
if(windows){
 const {build}=await import(pathToFileURL(join(modules,'electron-builder/out/index.js')).href);
 const output=join(scratch,'nsis');artifacts=await build({prepackaged:bundle,publish:'never',config:{...windowsInstallerConfig({metadata,distribution}),directories:{output,app:shell}}});
 assertWindowsPayload(bundle);
 if(distribution){const {load,dump}=(await import(pathToFileURL(join(modules,'js-yaml/index.js')).href)).default;const feed=join(output,'latest.yml'),native=load(readFileSync(feed,'utf8')),installer=artifacts.find(path=>path.endsWith('.exe'));writeFileSync(feed,dump(windowsRelease(native,installer,metadata,distribution.releaseTag)));artifacts.push(feed);}
}
if(linux){
 const {build}=await import(pathToFileURL(join(modules,'electron-builder/out/index.js')).href);
 const output=join(scratch,'deb');
 artifacts=await build({
  projectDir:shell,prepackaged:bundle,publish:'never',
  config:{
   appId:'app.homer.desktop.candidate',productName:'Homer',electronVersion:electron,
   extraMetadata:{description:'Homer desktop',homepage:'https://github.com/wolf3c/homer'},
   directories:{output},linux:{target:[{target:'deb',arch:['x64']}],executableName:'homer-desktop',icon,category:'Utility'},
   deb:{artifactName:'Homer-linux-amd64-${version}.deb',maintainer:'Homer',
    depends:['libgtk-3-0t64','libnotify4','libnss3','libxss1','libxtst6','xdg-utils','libatspi2.0-0t64','libuuid1','libsecret-1-0','libasound2t64','libgbm1','libdrm2','libxkbcommon0','procps','apparmor','bubblewrap']},
  },
  // FPM has added resources/apparmor-profile when it calls this hook.
  effectiveOptionComputed:async()=>{
   if(!lstatSync(join(bundle,'resources/apparmor-profile')).isFile())throw Error('desktop_linux_apparmor_profile_missing');
   writeDesktopManifest(bundle,metadata);
   return false;
  },
 });
 if(artifacts.length!==1||!artifacts[0].endsWith('.deb'))throw Error('desktop_linux_artifact_missing');
 const deb=artifacts[0],checksum=deb+'.sha256';
 writeFileSync(checksum,hash(readFileSync(deb))+'  '+basename(deb)+'\n');
 artifacts.push(checksum);
}
if(JSON.stringify(JSON.parse(readFileSync(join(bundle,mac?'Contents/Resources/desktop-manifest.json':'resources/desktop-manifest.json'),'utf8')).account)!==JSON.stringify(account))throw Error('desktop_account_manifest_mismatch');
let mobileRtcProof;
if(mobileRtc){
 const zip=artifacts.find(path=>path.endsWith('.zip'));
 if(!zip)throw Error('desktop_mobile_rtc_archive_missing');
 mobileRtcProof=mobileRtc.verifyDesktopMobileRtcArchive(zip,scratch,{arch,notarized:Boolean(distribution)});
}
const receipt={...metadata,provenance,bundle,signature:linux?'unsigned Linux candidate':distribution?(windows?(unsignedWindows?'unsigned Windows; native acceptance unverified':'Authenticode NSIS; native acceptance unverified'):'Developer ID; notarized and stapled'):'ad-hoc local candidate; not Developer ID or notarized',artifacts:artifacts.map(path=>({path,bytes:statSync(path).size,sha256:hash(readFileSync(path))})),runtimePackages:identity.packages.length,...(mobileRtcProof?{mobileRtc:mobileRtcProof}:{})};
writeFileSync(join(scratch,'desktop-build-result.json'),JSON.stringify(receipt,null,2)+'\n');
console.log(JSON.stringify(receipt,null,2));
