import {Monitor,Moon,Sun} from 'lucide-react';
import {useId,useLayoutEffect,useRef,useSyncExternalStore} from 'react';

type Theme='light'|'dark';
type Preference=Theme|'system';
type Appearance={preference:Preference;theme:Theme};
export type DesktopAppearance={
 getAppearance:()=>Promise<Appearance>;
 saveAppearance:(preference:Preference)=>Promise<Appearance>;
 onAppearance:(callback:(value:Appearance)=>void)=>()=>void;
};

type SettingsState={appearance:Appearance|null;pending:boolean;error:boolean};
let state:SettingsState={appearance:null,pending:false,error:false};
const listeners=new Set<()=>void>();
const subscribe=(listener:()=>void)=>{listeners.add(listener);return()=>{listeners.delete(listener);};};
let mobileDocument:string|undefined,mobileRequest=0;
let pendingMobile:number|undefined;

function update(fields:Partial<SettingsState>){
 state={...state,...fields};
 listeners.forEach(listener=>listener());
}
function apply(appearance:Appearance){
 const root=document.documentElement;
 root.dataset.theme=appearance.theme;
 delete root.dataset.themePending;
 update({appearance});
}

export function initializeAppearance():Promise<void>|void{
 const root=document.documentElement;
 if(document.querySelector('meta[name="homer-mobile"]')){
  root.dataset.mobile='';
  const bridge=window.ReactNativeWebView;
  if(bridge){
   window.addEventListener('homer-mobile-appearance',event=>{
    const {appearance,document:documentId,request,failed}=(event as CustomEvent<{
     appearance:Appearance;document:string;request?:number;failed?:boolean;
    }>).detail;
    const first=mobileDocument!==documentId;
    mobileDocument=documentId;
    apply(appearance);
    if(first)bridge.postMessage(JSON.stringify({type:'appearance-applied',document:documentId}));
    if(request!==undefined&&request===pendingMobile){
     pendingMobile=undefined;
     update({pending:false,error:failed===true});
    }
   });
   bridge.postMessage(JSON.stringify({type:'appearance-ready'}));
   return;
  }
 }
 const system=window.matchMedia?.('(prefers-color-scheme: dark)');
 const followSystem=()=>apply({preference:'system',theme:system?.matches?'dark':'light'});
 const desktop=window.homerDesktopSettings;
 if(!desktop?.getAppearance||!desktop.onAppearance){followSystem();system?.addEventListener('change',followSystem);return;}
 let notified=false;
 desktop.onAppearance(value=>{notified=true;apply(value);});
 return desktop.getAppearance().then(value=>{if(!notified)apply(value);},()=>{if(!notified)followSystem();});
}

async function save(preference:Preference){
 if(state.pending||!state.appearance||state.appearance.preference===preference)return;
 update({pending:true,error:false});
 try{
  if(document.documentElement.hasAttribute('data-mobile')){
   const bridge=window.ReactNativeWebView;
   if(!bridge||!mobileDocument)throw Error('appearance_unavailable');
   const request=++mobileRequest;
   pendingMobile=request;
   bridge.postMessage(JSON.stringify({type:'appearance-save',preference,request,document:mobileDocument}));
   return;
  }
  const desktop=window.homerDesktopSettings;
  if(!desktop?.saveAppearance)throw Error('appearance_unavailable');
  apply(await desktop.saveAppearance(preference));
  update({pending:false});
 }catch{
  pendingMobile=undefined;
  update({pending:false,error:true});
 }
}

const options=[['light','浅色',Sun],['dark','深色',Moon],['system','跟随系统',Monitor]] as const;
export function AppearanceSettings({hideHeading=false}:{hideHeading?:boolean}={}){
 const {appearance,pending,error}=useSyncExternalStore(subscribe,()=>state);
 const name=useId(),previousFocus=useRef<HTMLInputElement|null>(null);
 useLayoutEffect(()=>{
  if(pending)return;
  const input=previousFocus.current;
  previousFocus.current=null;
  if(input?.isConnected&&document.activeElement===document.body)input.focus({preventScroll:true});
 },[pending]);
 return <fieldset className="appearance-settings" disabled={pending||!appearance} aria-busy={pending}>
  <legend className={hideHeading?'sr-only':undefined}>外观</legend>
  <div className="settings-list">
   {options.map(([value,text,Icon])=><label className="settings-row" key={value}>
    <Icon size={18} aria-hidden/><span className="settings-row-label">{text}</span>
    <input type="radio" name={name} checked={appearance?.preference===value} onChange={event=>{
     const input=event.currentTarget;
     previousFocus.current=document.activeElement===input?input:null;
     void save(value);
    }}/>
   </label>)}
  </div>
  {error&&<p role="alert">无法保存外观设置，请重试。</p>}
 </fieldset>;
}
