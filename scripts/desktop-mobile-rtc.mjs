import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {mkdtempSync,readFileSync,rmSync} from 'node:fs';
import {join,resolve} from 'node:path';

export const desktopMobileRtcAddon=arch=>`@node-datachannel/darwin-${arch}/node_datachannel.node`;
const expectedVersion='0.24.6+homer-ice-role';

export function verifyDesktopMobileRtc(node,homer,arch=process.arch){
 const addon=resolve(homer,'node_modules',desktopMobileRtcAddon(arch));
 const probe=`import rtc from 'node-datachannel';
import {createRequire} from 'node:module';
import {realpathSync} from 'node:fs';
if(!createRequire(import.meta.url).cache[realpathSync(process.argv[1])])process.exit(2);
process.stdout.write(rtc.getLibraryVersion());`;
 let version;
 try{
  version=execFileSync(node,['--input-type=module','--eval',probe,addon],{
   cwd:homer,encoding:'utf8',env:{...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot}:{}),LANG:'C'},timeout:10000,
  });
 }catch(error){throw Error('desktop_mobile_rtc_load_failed',{cause:error});}
 if(version!==expectedVersion)throw Error('desktop_mobile_rtc_patch_missing');
 return {version,sha256:createHash('sha256').update(readFileSync(addon)).digest('hex')};
}

export function verifyDesktopMobileRtcArchive(zip,scratch,{arch=process.arch,notarized=false}={}){
 const directory=mkdtempSync(join(scratch,'rtc-zip-check-'));
 try{
  execFileSync('/usr/bin/ditto',['-x','-k',zip,directory],{timeout:120000});
  const app=join(directory,'Homer.app'),contents=join(app,'Contents');
  execFileSync('/usr/bin/codesign',['--verify','--deep','--strict',app],{timeout:120000});
  if(notarized)execFileSync('/usr/bin/xcrun',['stapler','validate',app],{timeout:120000});
  const resources=join(contents,'Resources');
  const proof=verifyDesktopMobileRtc(join(contents,'MacOS','node'),join(resources,'homer'),arch);
  const manifest=JSON.parse(readFileSync(join(resources,'desktop-manifest.json'),'utf8'));
  const entry=manifest.files.find(file=>file.path==='homer/node_modules/'+desktopMobileRtcAddon(arch));
  if(entry?.sha256!==proof.sha256)throw Error('desktop_mobile_rtc_manifest_mismatch');
  return proof;
 }finally{rmSync(directory,{recursive:true,force:true});}
}
