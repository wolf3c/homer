import {useId,useState,type ReactNode} from 'react';
import {ChevronRight,ExternalLink,Github,Globe,MessageSquare} from 'lucide-react';

const aboutLinks=[
 {id:'website',label:'官网',icon:Globe,url:'https://super-tree.com/homer'},
 {id:'github',label:'GitHub',icon:Github,url:'https://github.com/wolf3c/homer'},
 {id:'issue',label:'在 GitHub 提交 Issue',icon:Github,url:'https://github.com/wolf3c/homer/issues/new?template=bug_report.yml'},
] as const;

export type AboutLink=(typeof aboutLinks)[number]['id'];
export type StartFeedback=(closeSettings:()=>void)=>string|void;

export function SettingsAbout({openLink,startFeedback,closeSettings,privacy}:{
 openLink?:(link:AboutLink)=>Promise<void>;
 startFeedback?:StartFeedback;
 closeSettings:()=>void;
 privacy?:ReactNode;
}){
 const [notice,setNotice]=useState(''),heading=useId();
 function link({id,label,url,icon:Icon}:(typeof aboutLinks)[number]){
  const content=<><Icon size={18} aria-hidden/><span className="settings-row-label">{label}</span><span className="settings-about-external">{id==='issue'&&<small>公开反馈</small>}<ExternalLink size={16} aria-hidden/></span></>;
  return openLink
   ? <button className="settings-row" type="button" key={id} onClick={()=>{
      setNotice('');
      void openLink(id).catch(()=>setNotice('未能打开链接，请重试。'));
     }}>{content}</button>
   : <a className="settings-row" key={id} href={url} target="_blank" rel="noopener noreferrer">{content}</a>;
 }
 const links=<section aria-labelledby={heading}>
  <h3 id={heading}>{privacy?'关于':'项目信息'}</h3>
  <div className="settings-list">{aboutLinks.slice(0,2).map(link)}{privacy}</div>
 </section>;
 const feedback=<section aria-label="问题反馈">
  <h3>问题反馈</h3>
  <div className="settings-list">
   <button className="settings-row" type="button" disabled={!startFeedback} onClick={()=>{
    const error=startFeedback?.(closeSettings);
    if(error)setNotice(error);
   }}><MessageSquare size={18} aria-hidden/><span className="settings-row-label">通过 Homer 反馈</span><ChevronRight size={16} aria-hidden/></button>
   {link(aboutLinks[2])}
  </div>
 </section>;
 return <div className="settings-about">
  {privacy?<>{feedback}{links}</>:<>{links}{feedback}</>}
  {notice&&<p role="status">{notice}</p>}
 </div>;
}
