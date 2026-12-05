import {Bookmark} from 'lucide-react';
import {createContext,useContext,useEffect,useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import type {FavoritePage,FavoritePageQuery,FavoriteStatus,WebSendScope,WebState} from '../src/web-contract';
import {connectionFetch,mobileView} from './web-connection-client';
import {mobileEvents} from './mobile-connection';
import './message-favorites.css';

async function request<T>(action:string,input:WebSendScope&Record<string,unknown>):Promise<T>{
 const response=await connectionFetch('/api/favorites/'+action,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(input),
 });
 const value=await response.json();
 if(!response.ok)throw Error(value.error??'favorites_unavailable');
 return value;
}

const FavoritesContext=createContext<ReturnType<typeof useFavorites>|undefined>(undefined);
export const FavoritesProvider=FavoritesContext.Provider;
export const FavoriteStatusContext=createContext<{values:FavoriteStatus;verified:boolean}>({values:{},verified:false});

export function useFavorites(scope:WebSendScope|undefined,connected:boolean,visibilityRevision:number|undefined){
 const key=scope?JSON.stringify([scope.threadId,scope.readEpoch]):'';
 const current=useRef({key,connected});
 useLayoutEffect(()=>{current.current={key,connected};if(connected)invalidate(value=>value+1);},[key,connected]);
 const pending=useRef(new Map<string,Set<string>>());
 const [version,invalidate]=useState(0);
 const refresh=()=>invalidate(value=>value+1);
 const [notice,setNotice]=useState<{key:string;text:string}>();
 useEffect(()=>{
  if(!scope)return;
  const events=mobileView?mobileEvents:document;
  const event=mobileView?'foreground':'visibilitychange';
  const visible=()=>{if(document.visibilityState!=='hidden')refresh();};
  events.addEventListener(event,visible);
  return ()=>events.removeEventListener(event,visible);
 },[key]);
 async function set(messageId:string,favorite:boolean){
  if(!scope||!current.current.connected||current.current.key!==key)return;
  const inFlight=pending.current.get(key)??new Set<string>();
  if(inFlight.has(messageId))return;
  pending.current.set(key,inFlight);
  inFlight.add(messageId);
  setNotice({key,text:''});
  try{
   const result=await request<{favorite:boolean}>('set',{...scope,messageId,favorite});
   if(result.favorite!==favorite)throw Error('favorite_state_unconfirmed');
   return current.current.key===key&&current.current.connected;
  }catch(error){
   if(current.current.key===key)setNotice({key,text:error instanceof Error&&error.message==='favorite_message_unavailable'
    ?'原消息已无法收藏。':'收藏操作未确认，以重新读取的状态为准。'});
  }finally{
   inFlight.delete(messageId);
   if(!inFlight.size)pending.current.delete(key);
   if(current.current.key===key)invalidate(value=>value+1);
  }
 }
 return {key,scope,connected,version,visibilityRevision,refresh,pending:pending.current.get(key),notice:notice?.key===key?notice.text:undefined,set};
}

export function FavoriteMessageScope({messages,children}:{messages:readonly WebState['messages'][number][];children:ReactNode}){
 const favorites=useContext(FavoritesContext);
 const idsKey=JSON.stringify(messages.filter(m=>m.status==='completed'&&m.revokedAt==null&&!m.interaction).map(m=>m.id));
 const key=JSON.stringify([favorites?.key,favorites?.version,favorites?.visibilityRevision,idsKey]);
 const [state,setState]=useState<{key:string;scopeKey:string;status:FavoriteStatus;error?:true}>();
 const connected=favorites?.connected,scope=favorites?.scope,scopeKey=favorites?.key;
 useEffect(()=>{
  if(!scope||!scopeKey||!connected||idsKey==='[]')return;
  let current=true;
  async function load(){
   const ids=JSON.parse(idsKey) as string[],entries:[string,boolean][]=[];
   for(let offset=0;current&&offset<ids.length;offset+=80){
    const status=await request<FavoriteStatus>('status',{...scope!,ids:ids.slice(offset,offset+80)});
    entries.push(...Object.entries(status));
   }
   if(current)setState({key,scopeKey:scopeKey!,status:Object.fromEntries(entries)});
  }
  const timer=setTimeout(()=>void load().catch(()=>{
   if(current)setState(old=>({key,scopeKey,status:old?.scopeKey===scopeKey?old.status:{},error:true}));
  }),70);
  return ()=>{current=false;clearTimeout(timer);};
 },[key,connected]);
 const values=state?.scopeKey===scopeKey?state?.status??{}:{};
 return <FavoriteStatusContext.Provider value={{values,verified:!!connected&&state?.key===key&&!state.error}}>
  {connected&&state?.key===key&&state.error&&<p className="favorite-history-note" role="status">
   收藏状态未能核对。 <button type="button" onClick={favorites?.refresh}>重试</button>
  </p>}
  {children}
 </FavoriteStatusContext.Provider>;
}

export function useMessageFavorite(messageId:string,unavailable=false){
 const favorites=useContext(FavoritesContext),status=useContext(FavoriteStatusContext);
 if(!favorites||!Object.hasOwn(status.values,messageId)&&!unavailable)return null;
 const selected=unavailable||status.values[messageId]===true;
 const disabled=!favorites.connected||!status.verified&&!unavailable||favorites.pending?.has(messageId);
 return {selected,disabled,label:selected?'取消收藏':'收藏消息',toggle:()=>disabled?undefined:favorites.set(messageId,!selected)};
}

export function FavoriteBookmark({messageId}:{messageId:string}){
 const favorite=useMessageFavorite(messageId,true);
 if(!favorite)return null;
 const {label,disabled,toggle}=favorite;
 return <button type="button" className="message-bookmark" aria-label={label} title={label} aria-pressed="true"
   aria-disabled={disabled||undefined} onClick={toggle}>
   <Bookmark aria-hidden fill="currentColor"/>
 </button>;
}

export function useFavoritePage(){
 const favorites=useContext(FavoritesContext);
 const scope=favorites?.scope;
 const key=JSON.stringify([favorites?.key,favorites?.version,favorites?.visibilityRevision,favorites?.connected]);
 const active=useRef<{key:string;pending:boolean}>({key,pending:false});
 const [state,setState]=useState<{key:string;page?:FavoritePage;error?:true}>();
 const [busy,setBusy]=useState(false);
 useLayoutEffect(()=>{
  const owner={key,pending:false};active.current=owner;
  return ()=>{if(active.current===owner)active.current={key:'',pending:false};};
 },[key]);
 async function load(query:FavoritePageQuery={before:null},beforeCommit?:()=>void){
  const owner=active.current;
  if(!scope||!favorites?.connected||owner.key!==key||owner.pending)return;
  owner.pending=true;
  setBusy(true);
  try{
   const page=await request<FavoritePage>('page',{...scope,...query});
   if(active.current!==owner)return;
   beforeCommit?.();
   setState(previous=>{
    const current=previous?.key===key?previous.page:undefined;
    if(!current||!query.before&&!query.after)return {key,page};
    return {key,page:{...page,
     items:query.before?[...page.items,...current.items]:[...current.items,...page.items],
     artifacts:[...current.artifacts,...page.artifacts]}};
   });
  }catch{
   if(active.current===owner)setState(previous=>({key,error:true,page:previous?.key===key?previous.page:undefined}));
  }finally{
   owner.pending=false;
   if(active.current===owner)setBusy(false);
  }
 }
 useEffect(()=>{void load();},[key]);
 return {page:state?.key===key?state?.page:undefined,error:state?.key===key&&state.error,
  connected:favorites?.connected,notice:favorites?.notice,busy,load};
}
