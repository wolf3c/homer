import {randomUUID} from 'node:crypto';
import type {PairedTransferOwner} from './paired-transfer.js';
import type {MobileDevices} from './mobile-devices.js';
import {mobileChannel,type MobileChannelPort} from './mobile-channel.js';
import {WEB_PROTOCOL} from './web-contract.js';

export type MobileSessionScope=PairedTransferOwner&{signal:AbortSignal};
export type MobileSessionCall=(op:string,input:unknown,scope:MobileSessionScope)=>Promise<unknown>;

// Credentials and approval stay with the existing device owner, never signaling.
export function openMobileSession({devices,port,call}:{devices:MobileDevices;port:MobileChannelPort;call:MobileSessionCall}){
 let credential:string|undefined,deviceId:string|undefined,closed=false,inFlight=0;
 const connectionId=randomUUID(),abort=new AbortController();
 let boundDevice:string|undefined;
 const code=(error:unknown)=>error instanceof Error&&/^[a-z][a-z0-9_]{1,70}$/.test(error.message)?error.message:'mobile_request_failed';
 const close=()=>{if(closed)return;closed=true;unsubscribe();credential=undefined;abort.abort();channel.close();};
 const channel=mobileChannel(port,value=>{
  if(closed)return;
  if(!value||typeof value!=='object'||Array.isArray(value)){close();return;}
  const packet=value as {id?:unknown;op?:unknown;input?:unknown};
  if(typeof packet.id!=='string'||!/^\d{1,9}$/.test(packet.id)||typeof packet.op!=='string'||!/^[a-z][a-z.]{0,63}$/.test(packet.op)){close();return;}
  const {id,op,input}=packet;
  if(inFlight>=8){void channel.send({id,error:'mobile_request_busy'}).catch(close);return;}
  inFlight++;
  void (async()=>{
   try{
    let result:unknown;
    if(op==='pair'||op==='status'||op==='pair.cancel'){
     if(!input||typeof input!=='object'||Array.isArray(input))throw Error('mobile_pairing_invalid');
     const fields=input as {credential?:unknown;invitation?:unknown;deviceName?:unknown;protocol?:unknown};
     if(fields.credential!==undefined&&(typeof fields.credential!=='string'||!/^[A-Za-z0-9_-]{43}$/.test(fields.credential)))throw Error('mobile_credential_invalid');
     if(op==='pair.cancel'){
      if(typeof fields.credential!=='string')throw Error('mobile_credential_invalid');
      result={status:devices.cancelPairing(fields.credential),protocol:WEB_PROTOCOL};
     }else if(op==='pair'&&fields.protocol!==WEB_PROTOCOL){
      result={status:'incompatible',protocol:WEB_PROTOCOL};
     }else if(op==='pair'){
      const paired=devices.pair(fields.invitation,fields.credential as string|undefined,fields.deviceName);
      credential=paired.credential;deviceId=devices.authorize(credential);result={...paired,protocol:WEB_PROTOCOL};
     }else{
      credential=fields.credential as string|undefined??credential;deviceId=devices.authorize(credential);
      result={status:devices.status(credential),protocol:WEB_PROTOCOL};
     }
    }else{
     deviceId=devices.authorize(credential);
     if(!deviceId)throw Error('mobile_device_denied');
     result=await call(op,input,{deviceId,connectionId,signal:abort.signal});
    }
    if(boundDevice&&boundDevice!==deviceId){close();return;}
    if(deviceId)boundDevice=deviceId;
    if(!closed){
     if(op==='history.state')await sendState(result??{},state=>({id,result:state}));
     else await channel.send({id,result:result??{}});
    }
   }catch(error){if(!closed)await channel.send({id,error:code(error)});}
   finally{inFlight--;}
  })().catch(close);
 });
 // The transport measures the actual UTF-8 envelope. If only the optional
 // revision map pushes a state packet over budget, keep the legacy snapshot.
 function sendState(value:unknown,packet:(state:unknown)=>object){
  const fallback=value&&typeof value==='object'&&Object.hasOwn(value,'taskHistoryRevisions')?()=>{
   const {taskHistoryRevisions:_,...state}=value as {taskHistoryRevisions:unknown};
   return packet(state);
  }:undefined;
  return channel.send(packet(value),fallback);
 }
 const unsubscribe=devices.onRevoke(id=>{if(id===(boundDevice??deviceId))close();});
 return {close,get authorized(){return !closed&&!!devices.authorize(credential);},async event(event:string,value:unknown){if(closed||!devices.authorize(credential))return;
  if(event==='state')await sendState(value,state=>({event,value:state}));
  else await channel.send({event,value});}};
}
