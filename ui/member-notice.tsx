import {useEffect,type ReactNode} from 'react';
import {Gift,X} from 'lucide-react';
import {useDesktopAccount} from './desktop-account-state';

function HomeBanner({label,closeLabel,icon,children,onClose}:{label:string;closeLabel:string;icon:ReactNode;children:ReactNode;onClose:()=>void}){
 return <aside className="home-banner" aria-label={label}>
  {icon}<strong role="status">{children}</strong>
  <button type="button" aria-label={closeLabel} onClick={onClose}><X size={18} aria-hidden/></button>
 </aside>;
}

export function MemberNotice({onCustomInvalid}:{onCustomInvalid?:(revision?:number)=>void}){
 const {state}=useDesktopAccount({currentSourceOnly:true,withWallet:false});
 const notice=state?.memberNotice,revision=state?.memberRevision;
 useEffect(()=>onCustomInvalid?.(state?.customInvalid?revision:undefined),[onCustomInvalid,state?.customInvalid,revision]);
 if(notice!=='welcome200-v1'||revision===undefined)return null;
 return <HomeBanner label="赠送到账提醒" closeLabel="关闭到账提醒" icon={<Gift size={22} strokeWidth={1.8} aria-hidden/>}
  onClose={()=>void window.homerDesktopAccount?.dismissNotice({notice,revision}).catch(()=>{})}>
  登录赠送的 <b>200 积分</b> 已到账
 </HomeBanner>;
}
