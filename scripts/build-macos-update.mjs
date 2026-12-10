import {createHash} from 'node:crypto';
import {cpSync,existsSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';

const version='2.10.1';
const archiveName='Sparkle-'+version+'.tar.xz';
const archiveSha256='1a856d2a9edb8e628de88121d7be04cf0e2167f8641650b78fca00b14244cf27';

export function sparkleAppcast({version,build,minimumMacOS,url,bytes,signature}){
 if(!/^\d+\.\d+\.\d+$/.test(version)||!Number.isSafeInteger(build)||build<1||!/^\d+\.\d+$/.test(minimumMacOS)||
    !/^https:\/\/github\.com\/[\w.-]+\/[\w.-]+\/releases\/download\/v?\d+\.\d+\.\d+\/Homer-mac-(?:arm64|x64)\.zip$/.test(url)||
    !Number.isSafeInteger(bytes)||bytes<1||!/^[A-Za-z0-9+/]{86}==$/.test(signature))throw Error('desktop_sparkle_feed_invalid');
 const hardware=url.endsWith('-arm64.zip')?'<sparkle:hardwareRequirements>arm64</sparkle:hardwareRequirements>':'';
 return `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:sparkle="http://www.andymatuschak.org/xml-namespaces/sparkle"><channel><title>Homer</title><item><title>Homer ${version}</title><sparkle:version>${build}</sparkle:version><sparkle:shortVersionString>${version}</sparkle:shortVersionString><sparkle:minimumSystemVersion>${minimumMacOS}.0</sparkle:minimumSystemVersion>${hardware}<enclosure url="${url}" length="${bytes}" type="application/octet-stream" sparkle:edSignature="${signature}"/></item></channel></rss>
`;
}

export function buildMacUpdate({root,output,scratch,archiveSource,arch,minimumMacOS,run}){
 const archive=join(archiveSource??scratch,archiveName),sdk=join(scratch,'sparkle-sdk');
 if(!existsSync(archive)&&!archiveSource){
  run('/usr/bin/curl',['--fail','--silent','--show-error','--location','--max-time','60','--max-filesize','40000000',
   '--output',archive,`https://github.com/sparkle-project/Sparkle/releases/download/${version}/${archiveName}`]);
 }
 if(createHash('sha256').update(readFileSync(archive)).digest('hex')!==archiveSha256)throw Error('desktop_sparkle_archive_integrity_failed');
 mkdirSync(sdk,{recursive:true});
 run('/usr/bin/tar',['-xf',archive,'-C',sdk,'./Sparkle.framework','./LICENSE','./bin/sign_update']);
 const framework=join(sdk,'Sparkle.framework');
 run('/usr/bin/codesign',['--verify','--deep','--strict',framework]);
 const helper=join(output,'HomerUpdate.app','Contents');
 mkdirSync(join(helper,'MacOS'),{recursive:true});
 writeFileSync(join(helper,'Info.plist'),`<?xml version="1.0" encoding="UTF-8"?>
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>app.homer.desktop.update</string>
<key>CFBundleName</key><string>Homer Update</string>
<key>CFBundleExecutable</key><string>homer-update</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>LSMinimumSystemVersion</key><string>${minimumMacOS}</string>
<key>LSUIElement</key><true/>
</dict></plist>
`);
 run('/usr/bin/xcrun',['clang','-fobjc-arc','-target',`${arch==='arm64'?'arm64':'x86_64'}-apple-macos${minimumMacOS}`,
  '-F',sdk,'-framework','Sparkle','-framework','AppKit','-Wl,-rpath,@executable_path/../../../../Frameworks',
  join(root,'packaging/macos/DesktopUpdate.m'),'-o',join(helper,'MacOS','homer-update')]);
 cpSync(framework,join(output,'Sparkle.framework'),{recursive:true,verbatimSymlinks:true});
 cpSync(join(sdk,'LICENSE'),join(output,'licenses','Sparkle-LICENSE'));
 return sdk;
}
