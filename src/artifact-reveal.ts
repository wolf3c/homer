import {execFile} from 'node:child_process';
import type {DatabaseSync} from 'node:sqlite';
import {promisify} from 'node:util';
import type {MediaAsset} from './media-store.js';

const execute=promisify(execFile);
const finder=async(command:string,args:string[])=>{await execute(command,args,{timeout:10000,maxBuffer:4096});};
type RevealTarget = {path:string;target:'source'|'snapshot'};

export function attachmentSourcePath(db:DatabaseSync,asset:MediaAsset,explicitOnly=false):string|undefined{
 if(asset.sourcePath)return asset.sourcePath;
 if(!asset.originOperationKey)return;
 const operation=db.prepare(`SELECT detailsJson,responseJson FROM operations
  WHERE id=? AND kind='attachment_stage' AND state='confirmed'`).get(asset.originOperationKey);
 if(!operation)return;
 try{
  const refs=JSON.parse(String(operation.responseJson));
  const {inputs,destinations}=JSON.parse(String(operation.detailsJson));
  if(explicitOnly&&destinations!==undefined)return;
  if(!Array.isArray(refs)||!Array.isArray(inputs)||refs.length!==inputs.length)return;
  const index=refs.findIndex(ref=>ref?.assetId===asset.id&&ref?.revision===asset.revision);
  const original=inputs[index]?.path;
  return typeof original==='string'?original:undefined;
 }catch{return;}
}

export function attachmentRevealTarget(
 db:DatabaseSync, asset:MediaAsset, verifySource:(path:string)=>unknown,
):RevealTarget{
 const original=attachmentSourcePath(db,asset,true);
 if(!original)throw Error('artifact_source_unavailable');
 verifySource(original);
 return {path:original,target:'source'};
}

// This is a local user action, never an agent tool or a path/command API.
export async function revealAttachmentFile({path,target}:RevealTarget,{platform=process.platform,launch=finder}:{platform?:string;launch?:(command:string,args:string[])=>Promise<void>}={}){
 if(platform!=='darwin')throw Error('artifact_reveal_unsupported');
 try{await launch('/usr/bin/open',['-R',path]);}
 catch{throw Error('artifact_reveal_failed');}
 // open's exit code acknowledges dispatch, not a visible Finder window.
 return {target,device:'homer-host' as const};
}
