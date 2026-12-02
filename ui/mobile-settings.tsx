import {useEffect,useRef,useState} from 'react';
import {Dialog} from '@base-ui/react/dialog';
import {ChevronRight,ExternalLink,Scan,Settings,ShieldCheck} from 'lucide-react';

import {AppearanceSettings} from './appearance';
import {SettingsAbout,type StartFeedback} from './settings-about';

export function MobileSettings({startFeedback}:{startFeedback?:StartFeedback}={}){
 const [open,setOpen]=useState(false),feedbackClose=useRef(false);
 useEffect(()=>{
  if(!open)return;
  const nonce=window.__homerMobileNonce;
  const connect=()=>{if(window.__homerMobileNonce!==nonce)setOpen(false);};
  window.addEventListener('homer-mobile-connect',connect);
  return()=>window.removeEventListener('homer-mobile-connect',connect);
 },[open]);
 const send=(type:'open-scanner'|'open-privacy')=>window.ReactNativeWebView?.postMessage(JSON.stringify({type,nonce:window.__homerMobileNonce}));
 return <Dialog.Root open={open} onOpenChange={next=>{if(next)feedbackClose.current=false;setOpen(next);}}>
  <Dialog.Trigger aria-label="设置" title="设置"><Settings size={18}/></Dialog.Trigger>
  <Dialog.Portal><Dialog.Popup className="mobile-settings-page" finalFocus={()=>!feedbackClose.current}>
   <header className="mobile-settings-page-header"><Dialog.Title><Settings size={18} aria-hidden/>设置</Dialog.Title><Dialog.Close>完成</Dialog.Close></header>
   <div className="mobile-settings-page-content">
    <section aria-labelledby="mobile-settings-connection"><h2 id="mobile-settings-connection">连接电脑</h2><div className="settings-list"><button className="settings-row" type="button" onClick={()=>send('open-scanner')}><Scan size={18} aria-hidden/><span className="settings-row-label">重新扫码</span><ChevronRight size={16} aria-hidden/></button></div></section>
    <section aria-labelledby="mobile-settings-appearance"><h2 id="mobile-settings-appearance">外观</h2><AppearanceSettings hideHeading/></section>
    <SettingsAbout startFeedback={startFeedback} closeSettings={()=>{feedbackClose.current=true;setOpen(false);}}
     privacy={<button className="settings-row" type="button" onClick={()=>send('open-privacy')}><ShieldCheck size={18} aria-hidden/><span className="settings-row-label">隐私政策</span><ExternalLink size={16} aria-hidden/></button>}/>
   </div>
  </Dialog.Popup></Dialog.Portal>
 </Dialog.Root>;
}
