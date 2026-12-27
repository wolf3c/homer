import {readFileSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';

// Only the verified release entry supplies this in-memory identity. loadConfig
// intentionally does not accept it from JSON or inherited environment.
export type DesktopResourceIdentity={bundleRoot:string;manifestSha256:string};
export function verifiedDesktopResources(identity:DesktopResourceIdentity){
 const root=resolve(identity.bundleRoot),windows=process.platform==='win32',linux=process.platform==='linux',resources=join(root,windows||linux?'resources':'Contents/Resources');
 const node=windows?'node.exe':'node';
 if(realpathSync(root)!==root||realpathSync(process.execPath)!==(windows||linux?join(resources,node):join(root,'Contents/MacOS/node')))throw Error('desktop_resource_identity_invalid');
 const manifestBytes=readFileSync(join(resources,'desktop-manifest.json'));
 if(createHash('sha256').update(manifestBytes).digest('hex')!==identity.manifestSha256)throw Error('desktop_resource_changed');
 const manifest=JSON.parse(manifestBytes.toString('utf8'));
 const helper=windows||linux?join(resources,'homer-image-decoder.mjs'):join(root,'Contents/MacOS/homer-image-decoder');
 const codeFiles=(windows?['Homer.exe']:linux?['homer-desktop','chrome-sandbox']:['Contents/MacOS/homer-image-decoder','Contents/MacOS/homer-window-capture','Contents/MacOS/node',...(manifest.powerWake===1?['Contents/MacOS/homer-power-client','Contents/MacOS/homer-power-helper','Contents/Library/LaunchDaemons/app.homer.desktop.power.plist']:[])]).map(path=>{
  const file=join(root,path);if(realpathSync(file)!==file)throw Error('desktop_resource_changed');
  return {path,sha256:createHash('sha256').update(readFileSync(file)).digest('hex')};
 });
 if(JSON.stringify(codeFiles)!==JSON.stringify(manifest.codeFiles))throw Error('desktop_resource_changed');
 const expected=(windows||linux?manifest.files:manifest.codeFiles)?.find((file:{path:string;sha256:string})=>file.path===(windows||linux?'homer-image-decoder.mjs':'Contents/MacOS/homer-image-decoder'))?.sha256;
 if(windows||linux)for(const name of [node,'homer-image-decoder.mjs'])if(manifest.files?.find((file:{path:string;sha256:string})=>file.path===name)?.sha256!==createHash('sha256').update(readFileSync(join(resources,name))).digest('hex'))throw Error('desktop_resource_changed');
 if(manifest.format!==2||manifest.node!=='22.22.0'||manifest.codex!=='0.180.0'||!expected||realpathSync(helper)!==helper||createHash('sha256').update(readFileSync(helper)).digest('hex')!==expected)throw Error('desktop_resource_changed');
 const files:{path:string;sha256:string}[]=Array.isArray(manifest.files)?manifest.files:[];
 return {bundleRoot:root,resources,files,imageDecoder:helper,imageDecoderSha256:expected as string};
}
