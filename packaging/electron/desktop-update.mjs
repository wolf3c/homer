import {randomUUID} from 'node:crypto';
import {constants,createWriteStream} from 'node:fs';
import {copyFile,lstat,mkdir,readdir,unlink} from 'node:fs/promises';
import {release} from 'node:os';
import {join} from 'node:path';
import {pipeline} from 'node:stream/promises';

const versionPattern=/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;
export function validVersion(value){
 return typeof value==='string'&&versionPattern.test(value)&&value.split('.').every(n=>Number.isSafeInteger(Number(n)));
}
export function newer(version,previous){
 const a=version.split('.'),b=previous.split('.');
 for(let i=0;i<3;i++)if(a[i]!==b[i])return Number(a[i])>Number(b[i]);
 return false;
}

export function packageOffer(updater,result,platform,arch,kernel=release()){
 const info=result?.updateInfo,source=updater.updateInfoAndProvider;
 const file=Array.isArray(info?.files)&&info.files.length===1&&info.files[0];
 const mac=platform==='darwin',name=mac?'Homer-mac-'+arch+'.zip':'Homer-windows-x64.exe';
 if(!file||result.isUpdateAvailable!==true||info!==source?.info||!validVersion(info.version)
  ||info.packages!=null||info.isAdminRightsRequired||file.isAdminRightsRequired
  ||!Number.isSafeInteger(file.size)||file.size<=0||typeof file.sha512!=='string'||!/^[A-Za-z0-9+/]{85}[AQgw]==$/.test(file.sha512)
  ||!['v',''].some(prefix=>file.url==='https://github.com/wolf3c/homer/releases/download/'+prefix+info.version+'/'+name)
  ||mac&&(!validVersion(info.minimumSystemVersion)||!validVersion(kernel)||newer(info.minimumSystemVersion,kernel)))throw Error('update_check_failed');
 return {version:info.version,name,url:file.url,size:file.size,sha512:file.sha512,
  source:{info:structuredClone(info),provider:source.provider},token:result.cancellationToken};
}

// Only the single-instance desktop owner uses this directory. Library pending files live elsewhere.
export async function updateCache(home,arch){
 const directory=join(home,'update-cache-'+arch);
 await mkdir(directory,{recursive:true,mode:0o700});
 if(!(await lstat(directory)).isDirectory())throw Error('update_cache_invalid');
 for(const name of await readdir(directory))if(/^[0-9a-f-]{36}\.(zip|exe)$/.test(name))await discardPackage(join(directory,name));
 return directory;
}
export const discardPackage=path=>unlink(path).catch(()=>{});

export async function downloadPackage(net,session,directory,offer,signal){
 signal.throwIfAborted();
 const path=join(directory,randomUUID()+offer.name.slice(-4));
 const request=net.request({url:offer.url,session,redirect:'manual',credentials:'omit'});
 const stop=new AbortController();
 const transfer=AbortSignal.any([signal,stop.signal]);
 let redirects=0,timer;
 let output,closed,created=false;
 const reset=()=>{clearTimeout(timer);timer=setTimeout(()=>stop.abort(),60_000);};
 const abort=()=>request.abort();
 transfer.addEventListener('abort',abort,{once:true});
 try{
  const response=await new Promise((resolve,reject)=>{
   transfer.addEventListener('abort',()=>reject(Error('update_download_failed')),{once:true});
   request.on('redirect',(_status,_method,url)=>{
    if(++redirects>10||!url.startsWith('https://'))return stop.abort();
    request.followRedirect();
   });
   request.on('error',()=>stop.abort());
   request.once('response',resolve);
   reset();
   request.end();
  });
  if(response.statusCode!==200)throw Error('update_download_failed');
  output=createWriteStream(path,{flags:'wx',mode:0o600});
  output.once('open',()=>{created=true;});
  // Abort can reject pipeline before the exclusive open completes.
  closed=new Promise(resolve=>output.once('close',resolve));
  let bytes=0;
  await pipeline(response,async function*(chunks){
   for await(const chunk of chunks){
    bytes+=chunk.length;
    if(bytes>offer.size)throw Error('update_integrity_failed');
    reset();
    yield chunk;
   }
   if(bytes!==offer.size)throw Error('update_integrity_failed');
  },output,{signal:transfer});
  return path;
 }catch(error){
  stop.abort();
  output?.destroy();
  await closed;
  if(created)await discardPackage(path);
  throw error;
 }finally{
  clearTimeout(timer);
  transfer.removeEventListener('abort',abort);
 }
}

// 6.8.11 downloadUpdate() uses the last check, even when the token came from a different release.
export function packageUpdater(Updater,config,verify){
 return new class extends Updater{
  async stage(offer){
   const {info}=offer.source;
   if(info.version!==offer.version||!await this.isUpdateSupported(info)||!await this.isUserWithinRollout(info))throw Error('update_check_failed');
   const {updateFile}=await this.doDownloadUpdate({updateInfoAndProvider:offer.source,cancellationToken:offer.token,
    requestHeaders:{},disableWebInstaller:true,disableDifferentialDownload:true,offer});
   if(config.channel==='latest'){
    if(this.installerPath!==updateFile)throw Error('update_integrity_failed');
    await this.verifyFinal(updateFile,offer);
   }
   return updateFile;
  }
  async verifyFinal(path,offer){
   if(path!==join(this.downloadedUpdateHelper.cacheDirForPendingUpdate,offer.name))throw Error('update_integrity_failed');
   if(await verify(path,offer)){
    await discardPackage(path);
    throw Error('update_integrity_failed');
   }
  }
  executeDownload(options){
   const {offer}=options.downloadUpdateOptions;
   const {fileInfo,done}=options;
   if(fileInfo.url.href!==offer.url||fileInfo.packageInfo||fileInfo.info.size!==offer.size||fileInfo.info.sha512!==offer.sha512)throw Error('update_integrity_failed');
   return super.executeDownload({...options,
    task:async path=>{
     await copyFile(offer.path,path,constants.COPYFILE_EXCL);
     if(await verify(path,offer))throw Error('update_integrity_failed');
    },
    // Mac binds its local proxy here, including on cache hits which bypass task.
    done:done&&(async event=>{await this.verifyFinal(event.downloadedFile,offer);await done(event);})
   });
  }
 }(config);
}
