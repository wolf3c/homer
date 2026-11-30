import rtc,{type PeerConnection,type DataChannel} from 'node-datachannel';
import {openSync,closeSync,fstatSync,ftruncateSync,writeSync,constants} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import type {createMobileTurn} from './mobile-turn.js';
import {answerMobileRelay} from './mobile-relay.js';
import type {MobileDevices} from './mobile-devices.js';
import type {mobileRoute} from './mobile-route.js';
import {openMobileSignal,type MobileSignalEvent} from './mobile-signaling.js';
import {openMobileSession} from './mobile-session.js';

const candidateType=(value:string|undefined)=>['host','srflx','prflx','relay'].includes(value??'')?value!:'unknown';
// Only fixed metadata reaches this private, bounded log; diagnostic I/O cannot fail RTC.
function diagnostic(stage:string,value:string){
 try{
  const fd=openSync(join(tmpdir(),'homer-mobile-rtc.log'),constants.O_WRONLY|constants.O_CREAT|constants.O_APPEND|(constants.O_NOFOLLOW??0)|(constants.O_NONBLOCK??0),0o600);
  try{
   const stat=fstatSync(fd);
   if(!stat.isFile()||stat.nlink!==1||(stat.mode&0o077)!==0||process.getuid&&stat.uid!==process.getuid())return;
   if(stat.size>262144)ftruncateSync(fd,0);
   writeSync(fd,JSON.stringify({time:Date.now(),stage,value})+'\n');
  }finally{closeSync(fd);}
 }catch{/* Diagnostics must never change connection or cleanup behavior. */}
}

// The stable gateway owns all Node RTC peers; signaling never sees device secrets.
export function startMobileRtc({signalOrigin,route,devices,call,turn,iceServers=['stun:stun.l.google.com:19302']}:{signalOrigin:string;route:ReturnType<typeof mobileRoute>;devices:MobileDevices;call:import('./mobile-session.js').MobileSessionCall;iceServers?:string[];turn?:Pick<ReturnType<typeof createMobileTurn>,'get'|'networkChanged'|'mobileRelay'>}){
 const origin=new URL(signalOrigin);
 if(origin.origin!==signalOrigin||origin.username||origin.password||!(origin.protocol==='https:'||origin.protocol==='http:'&&origin.hostname==='127.0.0.1'))throw Error('mobile_signal_origin_invalid');
 if(iceServers.some(value=>!/^stun:[a-z0-9.-]+(?::[0-9]{1,5})?$/i.test(value)))throw Error('mobile_stun_invalid');
 const mobileRelaySupported=rtc.getLibraryVersion?.()==='0.24.6+homer-ice-role';
 const address=signalOrigin.replace(/^http/,'ws')+'/homer/rtc',abort=new AbortController();
 type Signal=Awaited<ReturnType<typeof openMobileSignal>>;
 type Peer={peer:PeerConnection;client:Signal;channel:DataChannel;session?:ReturnType<typeof openMobileSession>;timer:ReturnType<typeof setTimeout>};
 const peers=new Map<string,Peer>();let generation=0,closed=false,link:Signal|undefined,retry:ReturnType<typeof setTimeout>|undefined;
 const hasIcePath=(peer:PeerConnection)=>{const state=peer.iceState();return state==='connected'||state==='completed';};
 const remove=(id:string,owner?:PeerConnection)=>{const current=peers.get(id);if(!current||(owner&&current.peer!==owner))return;peers.delete(id);clearTimeout(current.timer);current.session?.close();current.channel.close();current.peer.close();};
 function schedule(){if(closed||retry)return;retry=setTimeout(()=>{retry=undefined;void register().catch(schedule);},5000);retry.unref?.();}
 async function handle(client:Signal,event:MobileSignalEvent){
  if(closed)return;
  const id=event.sessionId;
  if(event.type==='session'){
   diagnostic('signaling','session');
   if(peers.has(id))return;
   if(peers.size>=8){void client.call('close',{sessionId:id}).catch(()=>{});return;}
   const observed=generation,started=Date.now();
   const relay=await turn?.get()??[];
   diagnostic('turn',relay.length?'available':'unavailable');
   if(closed||client.closed||observed!==generation)return;
   const mobileRelay=mobileRelaySupported?turn?.mobileRelay:undefined;
   const grant=mobileRelay&&typeof event.relay==='string'
    ?await answerMobileRelay(route.routeId,event.relay,id,()=>closed||observed!==generation?[]:devices.relayCredentialHashes(),mobileRelay).catch(()=>undefined)
    :undefined;
   if(closed||client.closed||observed!==generation)return;
   const peer=new rtc.PeerConnection('homer-mobile',{iceServers:[...iceServers,...relay]});
   const closePeer=()=>remove(id,peer);
   const send=(value:unknown,trickle=false)=>void client.call('send',value).catch(()=>{
    const current=peers.get(id);
    if(current?.peer!==peer)return;
    diagnostic('signaling','send-failed');
    if(!current.session&&!(trickle&&hasIcePath(peer)))closePeer();
   });
   peer.onLocalDescription((sdp,type)=>{diagnostic('local-description',['offer','answer','pranswer'].includes(type)?type:'unknown');send({sessionId:id,description:{type,sdp},...(grant&&type==='offer'?{relay:grant}:{})});});
   peer.onLocalCandidate((candidate,sdpMid)=>{diagnostic('local-candidate',candidateType(/\btyp (host|srflx|prflx|relay)\b/.exec(candidate)?.[1]));send({sessionId:id,candidate:{candidate:candidate.replace(/^a=/,''),sdpMid,sdpMLineIndex:0,usernameFragment:null}},true);});
   peer.onGatheringStateChange(state=>diagnostic('gathering',['new','gathering','in-progress','complete'].includes(state)?state:'unknown'));
   peer.onIceStateChange(state=>diagnostic('ice',['new','checking','connected','completed','disconnected','failed','closed'].includes(state)?state:'unknown'));
   peer.onStateChange(state=>{diagnostic('peer',['new','connecting','connected','disconnected','failed','closed'].includes(state)?state:'unknown');if(state==='closed'||state==='failed'||state==='disconnected')closePeer();});
   const channel=peer.createDataChannel('homer'),timer=setTimeout(()=>{diagnostic('peer','deadline');closePeer();},Math.max(1,30000-(Date.now()-started)));timer.unref?.();
   const current:Peer={peer,client,channel,timer};peers.set(id,current);
   channel.onClosed(()=>{diagnostic('channel','closed');closePeer();});channel.onError(()=>{diagnostic('channel','error');closePeer();});
   channel.onOpen(()=>{
    if(closed||peers.get(id)!==current){channel.close();return;}
    clearTimeout(current.timer);
    diagnostic('channel','open');
    try{const pair=peer.getSelectedCandidatePair();diagnostic('selected-pair',candidateType(pair?.local.type)+'/'+candidateType(pair?.remote.type));}catch{diagnostic('selected-pair','unavailable');}
    current.session=openMobileSession({devices,call,port:{
     // false means SCTP queued the bytes; mobileChannel already waits on bufferedAmount.
     send:value=>{channel.sendMessageBinary(value);},
     buffered:()=>channel.bufferedAmount(),closed:()=>!channel.isOpen(),close:closePeer,
     receive:fn=>channel.onMessage(value=>{if(typeof value==='string')closePeer();else fn(new Uint8Array(value));})
    }});
    current.timer=setTimeout(()=>{if(!current.session?.authorized)closePeer();},5*60*1000);current.timer.unref?.();
   });
  }else if(event.type==='closed'){
   diagnostic('signaling','session-closed');
   const reason=event.reason==='expired'||event.reason==='peer_disconnected'||event.reason==='closed'?event.reason:'unknown';
   diagnostic('signal-close-reason',reason);
   const transient=reason==='expired'||reason==='peer_disconnected';
   const current=peers.get(id);
   // Once ICE has a path, DTLS/SCTP can finish within the existing deadline.
   if(current?.client===client&&!current.session&&!(transient&&hasIcePath(current.peer)))remove(id,current.peer);
  }else{
   const current=peers.get(id);if(current?.client!==client)return;
   try{if(event.description){diagnostic('remote-description',['offer','answer','pranswer'].includes(event.description.type)?event.description.type:'unknown');current.peer.setRemoteDescription(event.description.sdp,event.description.type);}else if(event.candidate?.candidate){diagnostic('remote-candidate',candidateType(/\btyp (host|srflx|prflx|relay)\b/.exec(event.candidate.candidate)?.[1]));current.peer.addRemoteCandidate(event.candidate.candidate,event.candidate.sdpMid??'0');}}catch{diagnostic('signaling','remote-signal-failed');remove(id);}
  }
 }
 async function register(){
  diagnostic('signaling','connecting');
  let current:Signal|undefined;
  current=await openMobileSignal(address,'host',event=>current&&handle(current,event),cause=>{
   diagnostic('signaling','closed');
   diagnostic('signal-socket-close',cause);
   for(const [id,peer] of peers)if(peer.client===current&&!peer.session&&!(cause==='transport'&&hasIcePath(peer.peer)))remove(id);
   schedule();
  },abort.signal).catch(error=>{diagnostic('signaling','connect-failed');throw error;});
  if(closed){current.close();return;}
  link=current;
  try{const challenge=await current.call('challenge',{routeId:route.routeId});await current.call('register',route.prove(challenge));diagnostic('signaling','registered');turn?.networkChanged();}
  catch(error){diagnostic('signaling','register-failed');current.close();throw error;}
 }
 const ready=register();void ready.catch(schedule);
 return {ready,routeId:route.routeId,
  get connected(){return [...peers.values()].some(peer=>peer.session?.authorized);},
  disconnect(){generation++;for(const id of peers.keys())remove(id);},
  async event(name:string,value:unknown){await Promise.all([...peers].map(async([id,peer])=>{try{await peer.session?.event(name,value);}catch{remove(id,peer.peer);}}));},
  close(){if(closed)return;closed=true;abort.abort();link?.close();if(retry)clearTimeout(retry);for(const id of peers.keys())remove(id);rtc.cleanup();}
 };
}
