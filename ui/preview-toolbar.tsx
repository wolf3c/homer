import type{ReactNode,Ref}from'react';
import './preview-toolbar.css';
/** Shared Preview strip: identity, scene controls, then primary actions. Tabs stay separate. */
export function PreviewToolbar({title,detail,leading,identityStart,identityEnd,children,more,moreRef}:{title:string;detail?:string;leading?:ReactNode;identityStart?:ReactNode;identityEnd?:ReactNode;children?:ReactNode;more?:ReactNode;moreRef?:Ref<HTMLDivElement>}){
 const identity=<div className="preview-toolbar-identity" title={[title,detail].filter(Boolean).join(' · ')}><span>{title}</span>{detail&&<small>{detail}</small>}</div>;
 return <div className="preview-toolbar" role="group" aria-label="预览状态与操作">{leading&&<div className="preview-toolbar-navigation">{leading}</div>}{identityStart||identityEnd?<div className="preview-toolbar-site">{identityStart}{identity}{identityEnd}</div>:identity}<div className="preview-toolbar-actions">{children}</div>{(more||moreRef)&&<div ref={moreRef} className="preview-toolbar-more">{more}</div>}</div>;
}
