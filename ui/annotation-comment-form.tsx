import {forwardRef,useId,useRef} from 'react';
import {Button} from '@base-ui/react/button';
import {Popover} from '@base-ui/react/popover';
import './annotation-comment-form.css';

type Props={
 title:string;
 excerpt?:string;
 value:string;
 onChange:(value:string)=>void;
 onSave:()=>void;
 onCancel:()=>void;
 onDelete?:()=>void;
 error?:string;
 busy?:boolean;
 trustedInput?:boolean;
};

// Content only. The text and image owners retain positioning, drafts,
// validation and the transaction that commits or rolls back an annotation.
export const AnnotationCommentForm=forwardRef<HTMLTextAreaElement,Props>(function AnnotationCommentForm({title,excerpt,value,onChange,onSave,onCancel,onDelete,error,busy=false,trustedInput=false},ref){
 const id=useId(),composing=useRef(false);
 const tooLong=value.length>16000;
 const message=tooLong?'批注超过16000字符，请缩短后保存。':error;
 const canSave=!busy&&!tooLong&&!!value.trim();
 return <form className="annotation-comment-form" aria-label={title} aria-busy={busy}
  onCompositionStart={()=>{composing.current=true;}} onCompositionEnd={()=>{composing.current=false;}}
  onKeyDown={event=>{
   // Candidate confirmation/cancellation belongs to the IME. Do not let
   // the enclosing Popover/Dialog treat its Escape as a dismissal.
   if((composing.current||event.nativeEvent.isComposing||event.keyCode===229)&&(event.key==='Escape'||event.key==='Enter'))event.stopPropagation();
  }}
  onSubmit={event=>{event.preventDefault();if(!trustedInput&&canSave&&!composing.current)onSave();}}>
  <label id={id+'-label'} htmlFor={id} title={title}>{title}</label>
  {excerpt&&<blockquote id={id+'-excerpt'} tabIndex={0} aria-label="选中文字">{excerpt}</blockquote>}
  <textarea ref={ref} id={id} rows={2} placeholder="希望这里怎么改？" disabled={busy} value={value}
   title="Enter保存，Shift+Enter换行" aria-description="Enter保存，Shift+Enter换行"
   aria-invalid={!!message} aria-describedby={[excerpt?id+'-excerpt':'',message?id+'-error':''].filter(Boolean).join(' ')||undefined}
   onKeyDown={event=>{
    if(composing.current||event.nativeEvent.isComposing||event.keyCode===229)return;
    if(event.key==='Enter'&&!event.shiftKey){
     event.preventDefault();event.stopPropagation();
     if(canSave){
      if(!trustedInput)event.currentTarget.form?.requestSubmit();
      else if(event.nativeEvent.isTrusted)onSave();
     }
    }
   }}
   onChange={event=>{if(!trustedInput||event.nativeEvent.isTrusted)onChange(event.target.value);}}/>
  {message&&<p id={id+'-error'} role="alert">{message}</p>}
  <div className="annotation-comment-actions">
   {onDelete&&<Button type="button" className="delete-note quiet" aria-label="删除此批注" disabled={busy} onClick={event=>{if(!composing.current&&(!trustedInput||event.nativeEvent.isTrusted))onDelete();}}>删除</Button>}
   <Button type="button" className="quiet" disabled={busy} onClick={()=>{if(!composing.current)onCancel();}}>取消</Button>
   <Button type="submit" className="primary" disabled={!canSave} onClick={event=>{if(trustedInput&&event.nativeEvent.isTrusted&&canSave&&!composing.current)onSave();}}>保存</Button>
  </div>
 </form>;
});

type ReadProps = {
 title:string;
 excerpt?:string;
 comment:string;
 onClose:()=>void;
};

export function AnnotationCommentView({title,excerpt,comment,onClose}:ReadProps){
 return <section className="annotation-comment-form annotation-comment-read" aria-label={title}>
  <header>
   <h2 title={title}>{title}</h2>
   <Button type="button" aria-label="关闭批注" onClick={onClose}>×</Button>
  </header>
  {excerpt&&<blockquote tabIndex={0} aria-label="选中文字">{excerpt}</blockquote>}
  <div className="annotation-comment-text" tabIndex={0} aria-label="批注正文">{comment}</div>
 </section>;
}

export function AnnotationReadPopover({anchor,container,boundary,returnFocus,initialFocus,side='top',onClose,...view}:ReadProps&{
 anchor:HTMLElement|{getBoundingClientRect():DOMRect};
 container?:HTMLElement|null;
 boundary?:HTMLElement|null;
 returnFocus?:HTMLElement|null;
 initialFocus?:boolean;
 side?:'top'|'right';
}){
 function close(restore:boolean){
  onClose();
  if(restore&&returnFocus)requestAnimationFrame(()=>{
   if(returnFocus.isConnected)returnFocus.focus({preventScroll:true});
  });
 }
 return <Popover.Root open onOpenChange={(open,details)=>{
  if(!open)close(details.reason==='escape-key');
 }}>
  <Popover.Portal container={container??undefined}>
   <Popover.Positioner className="annotation-read-positioner" anchor={anchor} positionMethod="fixed"
    side={side} align="start" sideOffset={6} collisionBoundary={boundary??undefined} collisionPadding={8}
    collisionAvoidance={{side:'flip',align:'shift'}} sticky>
    <Popover.Popup aria-label={view.title} initialFocus={initialFocus} finalFocus={false} onKeyDown={event=>{
     if(event.key==='Escape'){event.stopPropagation();close(true);}
    }}>
     <AnnotationCommentView {...view} onClose={()=>close(true)}/>
    </Popover.Popup>
   </Popover.Positioner>
  </Popover.Portal>
 </Popover.Root>;
}
