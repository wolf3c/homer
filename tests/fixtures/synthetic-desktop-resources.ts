import {createHash} from 'node:crypto';
import {constants,copyFileSync,mkdirSync,readFileSync,writeFileSync} from 'node:fs';
import {join} from 'node:path';
import type {TestContext} from 'node:test';

export function syntheticDesktop(t:TestContext,root:string){
  const bundleRoot=join(root,'Synthetic.app');
  const executable=process.platform==='win32'?'resources/node.exe':'Contents/MacOS/node';
  const decoder=process.platform==='win32'?'resources/homer-image-decoder.mjs':'Contents/MacOS/homer-image-decoder';
  const resources=join(bundleRoot,process.platform==='win32'?'resources':'Contents/Resources');
  const hash=(value:Buffer|string)=>createHash('sha256').update(value).digest('hex');
  mkdirSync(join(bundleRoot,executable,'..'),{recursive:true});mkdirSync(resources,{recursive:true});
  copyFileSync(process.execPath,join(bundleRoot,executable),constants.COPYFILE_FICLONE);
  writeFileSync(join(bundleRoot,decoder),'synthetic decoder; never executed');
  if(process.platform==='win32')writeFileSync(join(bundleRoot,'Homer.exe'),'synthetic application');
  else writeFileSync(join(bundleRoot,'Contents/MacOS/homer-window-capture'),'synthetic capture helper');
  const file=(path:string)=>({path,sha256:hash(readFileSync(join(bundleRoot,path)))});
  const manifest=JSON.stringify({format:2,node:'22.22.0',codex:'0.171.0-alpha.7',
    codeFiles:(process.platform==='win32'?['Homer.exe']:[decoder,'Contents/MacOS/homer-window-capture',executable]).map(file),
    ...(process.platform==='win32'?{files:[file(executable),file(decoder)].map(f=>({...f,path:f.path.replace('resources/','')}))}:{})});
  writeFileSync(join(resources,'desktop-manifest.json'),manifest);
  const oldExecPath=process.execPath;
  Object.defineProperty(process,'execPath',{value:join(bundleRoot,executable)});
  t.after(()=>Object.defineProperty(process,'execPath',{value:oldExecPath}));
  return {bundleRoot,manifestSha256:hash(manifest)};
}
