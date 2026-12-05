import { createContext,useContext,useEffect,useLayoutEffect, useRef, useState, type ReactNode,type MouseEvent } from 'react';
import {PreviewActionsContext} from './preview-reference';
import {useAuiState} from '@assistant-ui/react';
import {useComposerInputFocus} from './homer-composer-input';
import type { ConversationMessage } from '../src/web-history';
import './message-details.css';
import {useMessageFavorite} from './message-favorites';
import {Bookmark,Check,Copy,Ellipsis,MessageSquareReply} from 'lucide-react';
import {Menu} from '@base-ui/react/menu';
import {hasMessageBody,previewQuoteText,sourceQuote,sourceMessageText} from '../src/message-quote';
import {MessageActions} from './vendor/assistant-ui/message-actions';
import {MessageTimestamp} from './message-timestamps';
import {webSourceUrl} from '../src/preview-reference';
import {Sources} from './vendor/assistant-ui/sources';

export const TaskMessageOriginContext=createContext<{open:(id:string)=>void;pendingId?:string}|undefined>(undefined);

let titleWidths: ResizeObserver | undefined;

export function MessageBubble({side,messageId,fitTitle,children}:{
  side:'user'|'assistant';messageId:string;fitTitle?:boolean;children:ReactNode;
}){
  const ref=useRef<HTMLDivElement>(null);
  const favorite=useMessageFavorite(messageId);
  useLayoutEffect(()=>{
    if(!fitTitle||typeof ResizeObserver==='undefined')return;
    const bubble=ref.current;
    const message=bubble?.closest<HTMLElement>('.message');
    if(!bubble||!message)return;
    // One observer for titled bubbles. The title stays in its existing flow position.
    titleWidths??=new ResizeObserver(entries=>{
      for(const {target,borderBoxSize} of entries){
        target.closest<HTMLElement>('.message')?.style.setProperty('--message-bubble-width',`${borderBoxSize[0].inlineSize}px`);
      }
    });
    const observer=titleWidths;
    observer.observe(bubble,{box:'border-box'});
    return ()=>{
      observer.unobserve(bubble);
      message.style.removeProperty('--message-bubble-width');
    };
  },[fitTitle]);
  return <div ref={ref} className={side+'-message-bubble'}>
    {children}
    <MessageTimestamp messageId={messageId}/>
    {favorite?.selected&&<span className="message-favorite-status" role="img" aria-label="已收藏"><Bookmark aria-hidden fill="currentColor"/></span>}
  </div>;
}

const desktopActions='(hover:hover) and (pointer:fine) and (not (any-pointer:coarse))';

export function MessageDetails({ message, runtime = false, children, afterBubble }: { message: import('../src/conversation-projection').DisplayMessage; runtime?: boolean; children?: ReactNode; afterBubble?: ReactNode }) {
  const hasBody=hasMessageBody(message);
  const [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const [favoriteFeedback,setFavoriteFeedback]=useState('');
  const favoriteFeedbackRef=useRef<HTMLSpanElement>(null);
  const copying = useRef(false), current=useRef(message.id);
  const favorite=useMessageFavorite(message.id);
  const [menu,setMenu]=useState<boolean|{getBoundingClientRect:()=>DOMRect}>(false);
  const rowRef=useRef<HTMLDivElement>(null);
  const focusAfterMenu=useRef<HTMLElement|null>(null);
  useEffect(()=>{
    if(typeof menu!=='object')return;
    function closeOnScroll(event:Event){
      if(event.target instanceof Element&&event.target.contains(rowRef.current))setMenu(false);
    }
    window.addEventListener('scroll',closeOnScroll,true);
    return ()=>window.removeEventListener('scroll',closeOnScroll,true);
  },[menu]);
  useLayoutEffect(()=>{current.current=message.id;copying.current=false;setBusy(false);setNotice('');setFavoriteFeedback('');setMenu(false);focusAfterMenu.current=null;},[message.id]);
  useLayoutEffect(()=>{
    const feedback=favoriteFeedbackRef.current,bar=feedback?.parentElement;
    if(!feedback||!bar)return;
    const scroller=feedback.closest('.thread-viewport');
    const viewport=scroller?.getBoundingClientRect();
    const bounds=feedback.getBoundingClientRect();
    if(window.matchMedia(desktopActions).matches){
      feedback.toggleAttribute('data-above',bounds.bottom>(viewport?.bottom??window.innerHeight));
      return;
    }

    // Short user bubbles can leave the spare space outside their own action bar.
    const buttons=[...bar.querySelectorAll(':scope > .aui-message-action')].map(button=>button.getBoundingClientRect());
    let before=Math.min(...buttons.map(button=>button.left))-bounds.width-4;
    let after=Math.max(...buttons.map(button=>button.right))+4;
    const latest=scroller?.querySelector('.scroll-latest:not(:disabled)')?.getBoundingClientRect();
    if(latest&&latest.top<bounds.bottom&&latest.bottom>bounds.top){
      if(before<latest.right&&before+bounds.width>latest.left)before=latest.left-bounds.width-4;
      if(after<latest.right&&after+bounds.width>latest.left)after=latest.right+4;
    }
    const fitsAfter=after+bounds.width<=(viewport?.right??window.innerWidth);
    const preferBefore=feedback.closest('.user-message')&&before>=(viewport?.left??0);
    feedback.style.left=((!fitsAfter||preferBefore?before:after)-bar.getBoundingClientRect().left)+'px';
  },[favoriteFeedback]);
  useEffect(()=>{
    if(!favoriteFeedback)return;
    const timer=setTimeout(()=>setFavoriteFeedback(''),2400);
    return ()=>clearTimeout(timer);
  },[favoriteFeedback]);
  useLayoutEffect(()=>{
    if(typeof ResizeObserver==='undefined')return;
    const row=rowRef.current, list=row?.closest('.messages');
    if(!row||!list)return;
    const bubble=row.firstElementChild;
    const body=bubble&&[...bubble.children].filter(child=>!child.matches('.message-timestamp, .message-favorite-status, .message-attachments:empty'));
    const markdown=body?.length===1&&body[0].matches('[data-aui-quote-selectable]')&&body[0].querySelectorAll('.markdown');
    const paragraph=markdown&&markdown.length===1&&markdown[0].children.length===1&&markdown[0].firstElementChild;
    if(!hasBody||!paragraph||!paragraph.matches('p')){
      row.removeAttribute('data-single-line');
      return;
    }

    const desktop=window.matchMedia(desktopActions);
    const measure=()=>{
      row.toggleAttribute('data-single-line',desktop.matches);
      // Measure with the horizontal rail in place so it cannot force a new wrap.
      if(desktop.matches&&paragraph.getBoundingClientRect().height>parseFloat(getComputedStyle(paragraph).lineHeight)+1)
        row.removeAttribute('data-single-line');
    };
    let width=list.getBoundingClientRect().width;
    const observer=new ResizeObserver(([entry])=>{
      const next=entry.contentRect.width;
      if(next===width)return;
      width=next;
      measure();
    });
    observer.observe(list);
    desktop.addEventListener('change',measure);
    measure();
    return ()=>{observer.disconnect();desktop.removeEventListener('change',measure);};
  },[children,message.text,message.finalAnswers]);
  async function copy() {
    if (copying.current) return;
    const id=message.id;
    copying.current = true; setBusy(true); setNotice('');
    try {
      if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') throw new Error('当前环境不支持剪贴板，请手动选择文本复制');
      await navigator.clipboard.writeText(sourceMessageText(message));
      if(current.current===id)setNotice('已复制');
    } catch (e) {
      if(current.current===id)setNotice('复制失败：' + (e instanceof Error ? e.message : '请重试或手动选择文本复制'));
    } finally {
      if(current.current===id){copying.current = false; setBusy(false);}
    }
  }
  const openOrigin=useContext(TaskMessageOriginContext);
  const sources = !!message.sources?.length && <MessageSources key={JSON.stringify([message.threadId,message.id])} sources={message.sources}/>;
  const more=(hasBody||favorite)&&<><Menu.Root modal={false} open={!!menu} onOpenChange={setMenu}>
    <Menu.Trigger className="aui-message-action" aria-label="更多" title="更多">
      <Ellipsis aria-hidden/>{notice==='已复制'&&<Check className="message-copy-confirmed" aria-hidden/>}
    </Menu.Trigger>
    <Menu.Portal><Menu.Positioner anchor={typeof menu==='object'?menu:undefined} sideOffset={4} align={typeof menu==='object'?'start':'end'} className="preview-more-positioner">
      <Menu.Popup className="preview-more-menu" aria-label="消息菜单" finalFocus={()=>{
        const target=focusAfterMenu.current;
        focusAfterMenu.current=null;
        return target??true;
      }}>
        {hasBody&&<Menu.Item className="preview-more-item message-menu-item" disabled={busy} onClick={()=>void copy()}>
          <Copy size={18} aria-hidden/>复制消息
        </Menu.Item>}
        {favorite&&<Menu.Item className="preview-more-item message-menu-item" disabled={favorite.disabled} onClick={async ()=>{
          const id=message.id;
          if(favorite.selected)focusAfterMenu.current=rowRef.current?.closest<HTMLElement>('.favorite-history')??null;
          setFavoriteFeedback('');
          if(await favorite.toggle()&&current.current===id)
            setFavoriteFeedback(favorite.selected?'已取消收藏':'已收藏');
        }}>
          <Bookmark size={18} aria-hidden fill={favorite.selected?'currentColor':'none'}/>{favorite.label}
        </Menu.Item>}
      </Menu.Popup>
    </Menu.Positioner></Menu.Portal>
  </Menu.Root>
    {favoriteFeedback&&<span ref={favoriteFeedbackRef} className="message-favorite-feedback" role="status">{favoriteFeedback}</span>}
  </>;
  function openContextMenu(event:MouseEvent<HTMLDivElement>){
    const bubble=event.currentTarget.firstElementChild;
    if(!more||!window.matchMedia(desktopActions).matches||
      ('pointerType' in event.nativeEvent&&event.nativeEvent.pointerType==='touch')||
      (event.button!==2&&!event.ctrlKey)||
      !bubble?.matches('.assistant-message-bubble,.user-message-bubble')||
      !(event.target instanceof Element)||!bubble.contains(event.target)||
      event.target.closest('a,button,input,textarea,select,summary,img,video,audio,[role="button"],[contenteditable]')||
      window.getSelection()?.isCollapsed===false)return;
    event.preventDefault();
    const {clientX,clientY}=event;
    setMenu(clientX||clientY?{getBoundingClientRect:()=>new DOMRect(clientX,clientY,0,0)}:true);
  }
  const actions = runtime
    ? (more||openOrigin)&&<RuntimeMessageActions message={message} more={more} onNotice={setNotice} showTimestamp={!children}/>
    : more&&<MessageActions className="message-actions" aria-label="消息操作">{more}{!children&&<MessageTimestamp messageId={message.id}/>}</MessageActions>;
  const feedback=notice&&<p className={'message-action-notice'+(notice==='已复制'?' sr-only':'')} role="status">{notice}</p>;
  return children||afterBubble
    ? <><div ref={rowRef} className="message-bubble-row" onContextMenu={openContextMenu}>{children}{afterBubble}{actions}{feedback}</div>{sources}</>
    : <>{sources}{actions}{feedback}</>;
}
export function hasRuntimeMessageActions(message:Pick<import('../src/conversation-projection').DisplayMessage,'text'|'finalAnswers'>,hasOrigin=false){
  return hasMessageBody(message)||hasOrigin;
}
export function visibleMessageSources(sources:NonNullable<ConversationMessage['sources']> = []){
  return sources.filter(source=>webSourceUrl(source.url));
}

function MessageSources({sources}:{sources:NonNullable<ConversationMessage['sources']>}){
  const [open,setOpen]=useState(false);
  const visible=visibleMessageSources(sources);
  if(!visible.length)return null;
  return <div className="message-link-sources"><Sources sources={visible} open={open} onOpenChange={setOpen} layout="list" locale="zh-CN"/>{open&&<p className="message-source-note">来自本条回复中的链接，未经独立核验。</p>}</div>;
}
function RuntimeMessageActions({message,more,onNotice,showTimestamp}:{message:import('../src/conversation-projection').DisplayMessage;more:ReactNode;onNotice:(text:string)=>void;showTimestamp:boolean}){
  const {canQuote,appendQuote}=useContext(PreviewActionsContext);
  const openOrigin=useContext(TaskMessageOriginContext);
  const originLabel='在主对话查看';
  const disabled=useAuiState(s=>s.thread.isDisabled),focusInput=useComposerInputFocus();
  function quote(){
    if(disabled)return;
    const parts=message.finalAnswers,selected=parts?sourceQuote(parts):{text:previewQuoteText(message.text)},text=selected.text.trim();
    if(!text){onNotice('本条消息没有可引用的正文。');return;}
    if(!canQuote())return;
    appendQuote({messageId:message.id,text,whole:true,...('itemIds' in selected&&selected.itemIds.length&&parts?.every(part=>part.turnId&&part.itemId)?{itemIds:selected.itemIds}:{})});
    onNotice(!!parts&&'itemIds' in selected&&parts.length>selected.itemIds.length?'正文较长，已引用可核验的前段。':'');
    window.getSelection()?.removeAllRanges();focusInput();
  }
  const hasBody=hasMessageBody(message);
  return <MessageActions className="message-actions" aria-label="消息操作" onQuote={hasBody?quote:undefined} quoteDisabled={disabled}>
    {more}
    {openOrigin&&<button type="button" className="aui-message-action task-message-origin-action" aria-label={originLabel} title={originLabel}
      aria-busy={openOrigin.pendingId===message.id||undefined} onClick={()=>openOrigin.open(message.id)}><MessageSquareReply aria-hidden="true"/></button>}
    {showTimestamp&&hasBody&&<MessageTimestamp messageId={message.id}/>}</MessageActions>;
}
