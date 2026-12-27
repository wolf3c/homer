import {cpSync,readFileSync,writeFileSync,readdirSync,lstatSync,realpathSync,mkdirSync} from 'node:fs';
import {join,basename} from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';

const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const macCode=['homer-image-decoder','homer-window-capture','node'].map(name=>'Contents/MacOS/'+name);
const powerCode=['homer-power-client','homer-power-helper'].map(name=>'Contents/MacOS/'+name);
const powerPlist='Contents/Library/LaunchDaemons/app.homer.desktop.power.plist';
const updateHelper='Contents/Helpers/HomerUpdate.app';
const macFiles=metadata=>[...macCode,...(metadata.powerWake===1?[...powerCode,powerPlist]:[])];
function desktopManifest(bundle,metadata){
 const windows=metadata.platform==='win32',linux=metadata.platform==='linux',resources=join(bundle,windows||linux?'resources':'Contents/Resources'),files=[];
 if(windows&&lstatSync(join(resources,'elevate.exe'),{throwIfNoEntry:false}))throw Error('desktop_elevation_helper_denied');
 function visit(directory,prefix=''){
  for(const name of readdirSync(directory).sort()){
   if(name==='.DS_Store'||!prefix&&name==='desktop-manifest.json')continue;
   const path=join(directory,name),relative=join(prefix,name),stat=lstatSync(path);
   if(stat.isSymbolicLink())throw Error('desktop_resource_symlink_denied');
   if(stat.isDirectory())visit(path,relative);else if(stat.isFile())files.push({path:relative,sha256:sha(readFileSync(path))});else throw Error('desktop_resource_type_invalid');
  }
 }
 visit(resources);
 const codeFiles=(windows?['Homer.exe']:linux?['homer-desktop','chrome-sandbox']:[...macFiles(metadata),...(metadata.sparkleUpdate===1?[updateHelper+'/Contents/MacOS/homer-update']:[])]).map(path=>({path,sha256:sha(readFileSync(join(bundle,path)))}));
 return {...metadata,codeFiles,files};
}
export function writeDesktopManifest(bundle,metadata){
 const resources=join(bundle,['win32','linux'].includes(metadata.platform)?'resources':'Contents/Resources');
 writeFileSync(join(resources,'desktop-manifest.json'),JSON.stringify(desktopManifest(bundle,metadata),null,2)+'\n');
}
export function desktopUpdateConfig(metadata,distribution){
 if(!distribution||metadata.platform==='linux')return;
 const common={provider:'generic',url:'https://github.com/wolf3c/homer/releases/latest/download/'};
 if(metadata.platform==='win32')return {...common,channel:'latest',...(distribution.unsignedWindows?{verifyUpdateCodeSignature:false}:{publisherName:[distribution.publisher]})};
 return {...common,channel:'latest-'+metadata.arch,updaterCacheDirName:'homer-updater-'+metadata.arch};
}

// Build configuration only; the generated shell carries its own runtime dependencies.
export default function forgeConfig({payload,metadata,icon,distribution,electronZipDir}){
 if(metadata.platform==='linux'){
  if(distribution||metadata.arch!=='x64'||metadata.releaseChannel==='stable')throw Error('desktop_linux_distribution_unverified');
  return {packagerConfig:{
   name:'Homer',executableName:'homer-desktop',appVersion:metadata.version,asar:true,prune:false,
   tmpdir:join(payload,'../packager-tmp'),...(electronZipDir?{electronZipDir}:{}),
   extraResource:['homer','runtime','licenses','node','homer-image-decoder.mjs'].map(name=>join(payload,name)),
  },makers:[]};
 }
 if(metadata.platform==='win32'){
  windowsInstallerConfig({metadata,distribution});
  const signed=distribution&&!distribution.unsignedWindows;
  return {packagerConfig:{name:'Homer',executableName:'Homer',appVersion:metadata.version,buildVersion:String(metadata.build),asar:true,prune:false,extraResource:['homer','runtime','licenses','node.exe','homer-image-decoder.mjs',...(distribution?['app-update.yml']:[])].map(name=>join(payload,name)),...(signed?{windowsSign:{certificateSha1:distribution.identity}}:{})},makers:[],hooks:{postPackage:async(_config,{outputPaths})=>{for(const directory of outputPaths)writeDesktopManifest(directory,metadata);}}};
 }
 if(distribution&&(!/^[0-9A-Fa-f]{40}$/.test(distribution.identity??'')||!distribution.keychainProfile||metadata.preparation||metadata.localWorkingTree||metadata.publishable!==true||metadata.appId!=='app.homer.desktop'||metadata.releaseChannel!=='stable'||!['arm64','x64'].includes(metadata.arch)||!/^\d+\.\d+\.\d+$/.test(metadata.version??'')||!/^\d+\.\d+$/.test(metadata.minimumMacOS??'')||!Number.isSafeInteger(metadata.build)||metadata.build<1||!/^v?[0-9][A-Za-z0-9._-]*$/.test(distribution.releaseTag??'')))throw Error('desktop_distribution_inputs_required');
 if(!distribution&&metadata.releaseChannel==='stable')throw Error('desktop_distribution_inputs_required');
 if(metadata.sparkleUpdate===1&&!/^[A-Za-z0-9+/]{43}=$/.test(distribution?.sparklePublicKey??''))throw Error('desktop_sparkle_distribution_inputs_required');
 const releaseBase=distribution?`https://github.com/wolf3c/homer/releases/download/${distribution.releaseTag}`:undefined;
 return {
  packagerConfig:{
   name:'Homer',executableName:'Homer',appBundleId:distribution?metadata.appId:'app.homer.desktop.candidate',appVersion:metadata.version,buildVersion:String(metadata.build),appCategoryType:'public.app-category.productivity',darwinDarkModeSupport:true,
   extendInfo:{CFBundleDisplayName:'荷马',LSMinimumSystemVersion:metadata.minimumMacOS??'27.0',NSScreenCaptureUsageDescription:'截取你选择的窗口或区域，用于图片批注。',NSLocationUsageDescription:'当你允许预览中的网站使用位置时，荷马需要访问此 Mac 的位置。',...(metadata.sparkleUpdate===1?{SUPublicEDKey:distribution.sparklePublicKey,SUFeedURL:`https://github.com/wolf3c/homer/releases/latest/download/sparkle-${metadata.arch}.xml`,SUEnableAutomaticChecks:false,SUAllowsAutomaticUpdates:false,SUVerifyUpdateBeforeExtraction:true}:{})},icon,asar:true,prune:false,
   extraResource:['homer','runtime','licenses',...(distribution?['app-update.yml']:[])].map(name=>join(payload,name)),
   tmpdir:join(payload,'../packager-tmp'),
   // Keep upstream executable signatures. The Cua SDK addons load inside Electron and need its team signature.
   osxSign:{identity:distribution?.identity??'-',identityValidation:!!distribution,continueOnError:false,preAutoEntitlements:false,preEmbedProvisioningProfile:false,
    optionsForFile:()=>distribution?{hardenedRuntime:true,timestamp:'http://timestamp.apple.com/ts01'}:{hardenedRuntime:false,timestamp:'none'},
    ignore:path=>path.includes('/Contents/Resources/runtime/')
      ?!/\/Contents\/Resources\/runtime\/cua\/(?:chrome-viewport$|node_modules\/.*\.(?:node|dylib)$)/.test(path)
      :macFiles(metadata).some(file=>path.endsWith('/'+file))||path.includes('/'+updateHelper)||lstatSync(path).isFile()&&!execFileSync('/usr/bin/file',['--brief',path],{encoding:'utf8'}).startsWith('Mach-O'),
   },
   afterCopyExtraResources:[async({buildPath})=>{
    const bundle=join(buildPath,'Homer.app');
    for(const file of macFiles(metadata)){mkdirSync(join(bundle,file,'..'),{recursive:true});cpSync(join(payload,basename(file)),join(bundle,file));}
    if(metadata.sparkleUpdate===1){
     mkdirSync(join(bundle,'Contents/Helpers'),{recursive:true});
     cpSync(join(payload,'HomerUpdate.app'),join(bundle,updateHelper),{recursive:true});
     cpSync(join(payload,'Sparkle.framework'),join(bundle,'Contents/Frameworks/Sparkle.framework'),{recursive:true,verbatimSymlinks:true});
    }
    writeDesktopManifest(bundle,metadata);
   }],
  },
  makers:[{name:'@electron-forge/maker-zip',platforms:['darwin'],config:releaseBase?{macUpdateManifestBaseUrl:releaseBase}:{}}],
  hooks:{postMake:async(_config,results)=>{
   if(!distribution)return results;
   for(const result of results){
    const zip=result.artifacts.find(path=>basename(path)===`Homer-darwin-${metadata.arch}-${metadata.version}.zip`),feed=result.artifacts.find(path=>basename(path)==='RELEASES.json');
    if(result.platform!=='darwin'||result.arch!==metadata.arch||!zip||!feed)throw Error('desktop_update_artifacts_invalid');
    const native=JSON.parse(readFileSync(feed,'utf8'));
    const releases=native.releases?.filter(release=>release.version===metadata.version);
    if(native.currentRelease!==metadata.version||releases?.length!==1||releases[0].updateTo?.version!==metadata.version)throw Error('desktop_update_artifacts_invalid');
    const update=releases[0].updateTo;update.name=metadata.version;update.url=releaseBase+'/'+basename(zip);delete update.notes;
    writeFileSync(feed,JSON.stringify({currentRelease:native.currentRelease,releases},null,2)+'\n');
   }
   return results;
  },postPackage:async(_config,{outputPaths})=>{
   for(const app of outputPaths){
    // Forge returns a platform directory containing the .app.
    const bundle=join(app,'Homer.app');
    // Nested native addons are signed by Forge; seal their final bytes in the outer signature.
    writeDesktopManifest(bundle,metadata);
    execFileSync('/usr/bin/codesign',['--force','--sign',distribution?.identity??'-',...(distribution?['--timestamp=http://timestamp.apple.com/ts01','--options','runtime','--preserve-metadata=entitlements']:['--timestamp=none']),bundle],{stdio:'inherit'});
    for(const path of [bundle,...macCode.map(file=>join(bundle,file)),...(metadata.powerWake===1?powerCode.map(file=>join(bundle,file)):[])])execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',path],{stdio:'inherit'});
    if(realpathSync(bundle)!==bundle)throw Error('desktop_bundle_symlink_denied');
    if(distribution){
     const archive=join(app,'Homer-notary.zip');
     execFileSync('/usr/bin/ditto',['-c','-k','--keepParent',bundle,archive]);
     execFileSync('/usr/bin/xcrun',['notarytool','submit',archive,'--keychain-profile',distribution.keychainProfile,'--wait'],{stdio:'inherit',timeout:900000});
     execFileSync('/usr/bin/xcrun',['stapler','staple',bundle],{stdio:'inherit'});
     execFileSync('/usr/bin/xcrun',['stapler','validate',bundle],{stdio:'inherit'});
     execFileSync('/usr/sbin/spctl',['--assess','--type','execute',bundle],{stdio:'inherit'});
    }
   }
  }},
 };
}

export function windowsInstallerConfig({metadata,distribution}){
 if(metadata.arch!=='x64'||distribution&&((!distribution.unsignedWindows&&(!/^[a-f0-9]{40}$/i.test(distribution.identity??'')||!/^CN=.+,/.test(distribution.publisher??'')))||!/^v?[0-9][A-Za-z0-9._-]*$/.test(distribution.releaseTag??'')||!/^\d+\.\d+\.\d+$/.test(metadata.version??'')||!Number.isSafeInteger(metadata.build)||metadata.build<1||metadata.preparation||metadata.localWorkingTree||metadata.publishable!==true||metadata.appId!=='app.homer.desktop'||metadata.releaseChannel!=='stable')||!distribution&&metadata.releaseChannel==='stable')throw Error('desktop_distribution_inputs_required');
 const signed=distribution&&!distribution.unsignedWindows;
 return {appId:distribution?'app.homer.desktop':'app.homer.desktop.candidate',productName:'Homer',...(signed?{forceCodeSigning:true}:{}),electronVersion:metadata.electron,artifactName:'Homer-win32-x64-${version}.exe',publish:{provider:'generic',url:'https://github.com/wolf3c/homer/releases/latest/download/',channel:'latest'},nsis:{oneClick:true,perMachine:false,packElevateHelper:false,deleteAppDataOnUninstall:false,differentialPackage:false},win:{target:[{target:'nsis',arch:['x64']}],requestedExecutionLevel:'asInvoker',verifyUpdateCodeSignature:!distribution?.unsignedWindows,...(distribution?.unsignedWindows?{signExecutable:false}:{}),...(signed?{publisherName:distribution.publisher,signtoolOptions:{certificateSha1:distribution.identity}}:{})}};
}

export function assertWindowsPayload(bundle){
 const manifest=JSON.parse(readFileSync(join(bundle,'resources/desktop-manifest.json'),'utf8'));
 if(JSON.stringify(desktopManifest(bundle,manifest))!==JSON.stringify(manifest))throw Error('desktop_resource_changed');
}

export function windowsRelease(native,installer,metadata,releaseTag){
 if(!installer||basename(installer)!==`Homer-win32-x64-${metadata.version}.exe`||native?.version!==metadata.version||!Array.isArray(native.files)||native.files.length!==1||!/^v?[0-9][A-Za-z0-9._-]*$/.test(releaseTag??''))throw Error('desktop_update_artifacts_invalid');
 const bytes=readFileSync(installer),digest=createHash('sha512').update(bytes).digest('base64'),file=native.files[0];
 if(file.sha512!==digest||native.sha512!==undefined&&native.sha512!==digest)throw Error('desktop_update_artifacts_invalid: sha512');
 if(file.size!==undefined&&file.size!==bytes.length)throw Error('desktop_update_artifacts_invalid: size');
 if(basename(file.url)!==basename(installer)||native.path!==undefined&&basename(native.path)!==basename(installer))throw Error('desktop_update_artifacts_invalid: installer_reference');
 if(native.isAdminRightsRequired===true||file.isAdminRightsRequired===true)throw Error('desktop_update_artifacts_invalid: elevation');
 if(native.packages)throw Error('desktop_update_artifacts_invalid: packages');
 file.size=bytes.length;
 const url=`https://github.com/wolf3c/homer/releases/download/${releaseTag}/${basename(installer)}`;
 file.url=url;if(native.path!==undefined)native.path=url;delete native.releaseNotes;delete native.releaseName;
 return native;
}
