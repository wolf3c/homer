import {readFileSync,lstatSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {MobileDevices} from './mobile-devices.js';
import {mobileRoute} from './mobile-route.js';
import {createMobileTurn} from './mobile-turn.js';
import {startMobileRtc} from './mobile-rtc.js';
import {createWebServer} from './web-server.js';
import {createWebChat} from './web-chat.js';
import {StatePublication} from './state-publication.js';

export async function createMobileGateway(options:Parameters<typeof createWebServer>[0]&{databasePath:string;signalOrigin:string;routeKeyPath?:string;onPairing?:(id:string)=>void;turnAccount?:Parameters<typeof createMobileTurn>[0]}){
 const {databasePath,signalOrigin,turnAccount,onPairing,routeKeyPath=join(dirname(databasePath),'mobile-route.pem'),...webOptions}=options;
 const origin=new URL(signalOrigin);
 if(origin.origin!==signalOrigin||origin.username||origin.password||!(origin.protocol==='https:'||origin.protocol==='http:'&&origin.hostname==='127.0.0.1'))throw Error('mobile_signal_origin_invalid');
 const turn=turnAccount?createMobileTurn(turnAccount):undefined;
 const route=mobileRoute(routeKeyPath),devices=new MobileDevices(databasePath,Date.now,onPairing);
 const chat=createWebChat({...webOptions.bridge,openPreview:undefined,submit:async (input,scope,paired)=>{
  if(!webOptions.bridge.history)throw Error('history_protocol_required');
  const state=await webOptions.bridge.history.state();
  if(state.upgrade.phase!=='running'||state.upgrade.accepting===false)throw Error('service_upgrading');
  paired?.signal.throwIfAborted();
  return webOptions.bridge.submit(input,scope,paired);
 }});
 const transferSessions=new WeakMap<AbortSignal,import('./paired-transfer.js').PairedTransferOwner>();
 const rtc=startMobileRtc({signalOrigin,route,devices,turn,call:async(op,input,scope)=>{
  if(op!=='media.transfer')return chat(op,input,scope);
  const {pairedTransfer,closePairedTransfers}=webOptions.bridge;
  if(!pairedTransfer||!closePairedTransfers)throw Error('media_unavailable');
  const {deviceId,connectionId,signal}=scope;
  signal.throwIfAborted();
  let owner=transferSessions.get(signal);
  if(!owner){
   const original={deviceId,connectionId};
   signal.addEventListener('abort',()=>{void Promise.resolve().then(()=>closePairedTransfers(original)).catch(()=>{});},{once:true});
   transferSessions.set(signal,original);owner=original;
  }
  return pairedTransfer(owner,input);
 }});
 void turn?.get();
 const publication=new StatePublication(()=>chat('history.state'),value=>{void rtc.event('state',value);},()=>{void rtc.event('unavailable',{});},()=>rtc.connected);
 const unsubscribe=webOptions.bridge.onStateChange?.(()=>publication.invalidate());
 let main:Awaited<ReturnType<typeof createWebServer>>;
 try{main=await createWebServer({...webOptions,deviceManagement:{devices,turnStatus:()=>turn?.status,invitationUrl:signalOrigin+'/homer/mobile/'+route.routeId}});}
 catch(error){unsubscribe?.();publication.close();turn?.close();rtc.close();devices.close();throw error;}
 return {url:main.url,ready:rtc.ready,
  publish(){main.publish();publication.invalidate();},reset(){main.reset();publication.reset();},
  disconnectClients(){main.disconnectClients();rtc.disconnect();},
  async close(){unsubscribe?.();publication.close();turn?.close();rtc.close();try{await main.close();}finally{devices.close();}}
 };
}

// One shared signaling service; no per-host domain or public HTTP listener.
export function readMobileConfig(path:string):{mobileSignalOrigin:string}{
 const stat=lstatSync(path,{throwIfNoEntry:false});if(!stat)return {mobileSignalOrigin:'https://super-tree.com'};
 if(!stat.isFile()||stat.isSymbolicLink())throw Error('mobile_config_invalid');
 let value;try{value=JSON.parse(readFileSync(path,'utf8'));}catch{throw Error('mobile_config_invalid');}
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>key!=='signalOrigin')||typeof value.signalOrigin!=='string')throw Error('mobile_config_invalid');
 let origin;try{origin=new URL(value.signalOrigin);}catch{throw Error('mobile_signal_origin_invalid');}
 if(origin.protocol!=='https:'||origin.origin!==value.signalOrigin||origin.username||origin.password)throw Error('mobile_signal_origin_invalid');
 return {mobileSignalOrigin:value.signalOrigin};
}
