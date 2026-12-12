import { createContext,useContext,useEffect,useLayoutEffect, useRef, useState, type ReactNode,type MouseEvent,type KeyboardEvent } from 'react';
import {PreviewActionsContext} from './preview-reference';
import {useAuiState} from '@assistant-ui/react';
import {useComposerInputFocus} from './homer-composer-input';
import type { ConversationMessage } from '../src/web-history';
import './message-details.css';
import {useMessageFavorite} from './message-favorites';
import {Bookmark,Check,Copy,Ellipsis,MessageCirclePlus,MessageSquareReply} from 'lucide-react';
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
// Each message observes its bubble and shares its conversation viewport subscription.
const actionMeasurements=new WeakMap<Element,Set<()=>void>>();
let actionSizes:ResizeObserver|undefined;
let desktopMode:MediaQueryList|undefined;
const desktopMeasurements=new Set<()=>void>();
function refreshDesktopActions(){
  for(const measure of desktopMeasurements)measure();
}

function observeActionSpace(element:Element,measure:()=>void,box:ResizeObserverBoxOptions='border-box'){
  actionSizes??=new ResizeObserver(entries=>{
    for(const {target} of entries)actionMeasurements.get(target)?.forEach(refresh=>refresh());
  });
  let measurements=actionMeasurements.get(element);
  if(!measurements){
    measurements=new Set();
    actionMeasurements.set(element,measurements);
    actionSizes.observe(element,{box});
  }
  measurements.add(measure);
  return ()=>{
    measurements.delete(measure);
    if(!measurements.size){
      actionSizes?.unobserve(element);
      actionMeasurements.delete(element);
    }
  };
}


type MessageDetailsProps={
  message:import('../src/conversation-projection').DisplayMessage;
  runtime?:boolean;
  children?:ReactNode;
  afterBubble?:ReactNode;
};
type CopySource='direct'|'menu'|'link';
type LinkCopy={element:HTMLAnchorElement;value:string};
type MessageMenuAnchor={getBoundingClientRect:()=>DOMRect;link?:LinkCopy};
function focusLinkCopyItem(item:HTMLElement|null){
  item?.focus({preventScroll:true});
}
type QuoteAction={run:()=>{notice:string;focus?:'composer'|'menu-close'}|undefined;disabled:boolean;focus:()=>void};

export function MessageDetails(props:MessageDetailsProps){
  return props.runtime?<RuntimeMessageDetails {...props}/>:<MessageActionDetails {...props}/>;
}

function MessageActionDetails({message,children,afterBubble,quote,origin}:MessageDetailsProps&{
  quote?:QuoteAction;origin?:{run:()=>void;busy:boolean};
}){
  const hasBody=hasMessageBody(message);
  const [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const copying = useRef(false), current=useRef(message.id);
  const [copyFrom,setCopyFrom]=useState<CopySource>('menu');
  const favorite=useMessageFavorite(message.id);
  const [menu,setMenu]=useState<boolean|MessageMenuAnchor>(false);
  const rowRef=useRef<HTMLDivElement>(null);
  const restoreLinkFocus=useRef<HTMLAnchorElement|null>(null);
  useEffect(()=>{
    if(typeof menu!=='object')return;
    function closeOnScroll(event:Event){
      if(event.target instanceof Element&&event.target.contains(rowRef.current)){
        setMenu(false);
        holdSlots(null);
      }
    }
    window.addEventListener('scroll',closeOnScroll,true);
    return ()=>window.removeEventListener('scroll',closeOnScroll,true);
  },[menu]);
  useLayoutEffect(()=>{current.current=message.id;copying.current=false;setBusy(false);setNotice('');setMenu(false);holdSlots(null);},[message.id]);
  const [space,setSpace]=useState<{vertical:number;horizontal:number}|null>(null);
  const [heldSlots,holdSlots]=useState<number|null>(null);
  const movedFocus=useRef(false);
  const restoreQuoteFocus=useRef<(()=>void)|null>(null);
  const menuRef=useRef<HTMLDivElement>(null);
  const moreRef=useRef<HTMLButtonElement>(null);
  const railFocus=useRef<HTMLButtonElement|null>(null);
  useLayoutEffect(()=>{
    const bubble=rowRef.current?.firstElementChild;
    if(!bubble?.matches('.assistant-message-bubble,.user-message-bubble')||typeof ResizeObserver==='undefined')return;
    const lane=bubble.closest('.messages');
    const viewport=lane?.closest('.thread-viewport');
    const user=bubble.matches('.user-message-bubble');
    const desktop=desktopMode??=window.matchMedia(desktopActions);
    const measure=()=>{
      if(!desktop.matches){setSpace(null);return;}
      const bounds=bubble.getBoundingClientRect();
      const laneBounds=lane?.getBoundingClientRect();
      const sideSpace=laneBounds?(user?bounds.left-laneBounds.left:laneBounds.right-bounds.right):0;
      // The grid reserves one 36px column and a 6px gap independently of the rail.
      const slots=(pixels:number)=>Math.max(1,Math.min(4,Math.floor((pixels+2)/38)));
      const vertical=slots(bounds.height),horizontal=slots(sideSpace-6);
      setSpace(previous=>previous?.vertical===vertical&&previous?.horizontal===horizontal?previous:{vertical,horizontal});
    };
    const stopBubble=observeActionSpace(bubble,measure);
    const stopViewport=viewport&&observeActionSpace(viewport,measure,'content-box');
    if(!desktopMeasurements.size)desktop.addEventListener('change',refreshDesktopActions);
    desktopMeasurements.add(measure);
    measure();
    return ()=>{
      stopBubble();
      stopViewport?.();
      desktopMeasurements.delete(measure);
      if(!desktopMeasurements.size)desktop.removeEventListener('change',refreshDesktopActions);
    };
  },[!!children]);
  useLayoutEffect(()=>{
    if(railFocus.current?.isConnected===false&&document.activeElement===document.body){
      rowRef.current?.querySelector<HTMLButtonElement>('.message-actions button:not(:disabled)')?.focus({preventScroll:true});
    }
  });

  useEffect(()=>{
    if(menu||!restoreQuoteFocus.current)return;
    const frame=requestAnimationFrame(()=>{
      const active=document.activeElement;
      if(active===document.body||active===moreRef.current||menuRef.current?.contains(active)){
        restoreQuoteFocus.current?.();
      }
      restoreQuoteFocus.current=null;
    });
    return ()=>cancelAnimationFrame(frame);
  },[menu]);

  async function copy(from:CopySource,value=sourceMessageText(message)) {
    if (copying.current) return;
    const id=message.id;
    copying.current = true; setBusy(true); setNotice(''); setCopyFrom(from);
    try {
      if (typeof navigator === 'undefined' || typeof navigator.clipboard?.writeText !== 'function') throw new Error('当前环境不支持剪贴板，请手动选择文本复制');
      await navigator.clipboard.writeText(value);
      if(current.current===id)setNotice('已复制');
    } catch (e) {
      if(current.current===id)setNotice(from==='link'?'复制链接失败，请重试。':'复制失败：' + (e instanceof Error ? e.message : '请重试或手动选择文本复制'));
    } finally {
      if(current.current===id){copying.current = false; setBusy(false);}
    }
  }
  const sources = !!message.sources?.length && <MessageSources key={JSON.stringify([message.threadId,message.id])} sources={message.sources}/>;
  const favoriteAction=favorite&&{
    label:favorite.label,icon:<Bookmark aria-hidden fill={favorite.selected?'currentColor':'none'}/>,
    disabled:favorite.disabled,run:()=>{
      const history=favorite.selected?rowRef.current?.closest<HTMLElement>('.favorite-history'):null;
      const owner=document.activeElement;
      void favorite.toggle()?.then(confirmed=>{
        const active=document.activeElement;
        if(confirmed&&history?.isConnected&&(active===owner||active===moreRef.current||
          menuRef.current?.contains(active)||active===document.body&&owner?.isConnected===false)){
          history.focus({preventScroll:true});
        }
      });
    },
  };
  const quoteAction=quote&&{label:'引用',icon:<MessageCirclePlus aria-hidden/>,disabled:quote.disabled,run:()=>{
    const result=quote.run();
    if(result){
      movedFocus.current=!!menu&&!!result.focus;
      if(movedFocus.current)restoreQuoteFocus.current=quote.focus;
      setNotice(result.notice);
      if(result.focus==='composer')quote.focus();
    }
  }};
  const copyAction=hasBody?{label:'复制',icon:<Copy aria-hidden/>,disabled:busy,run:()=>void copy('direct')}:undefined;
  const originAction=origin&&{label:'在主对话查看',icon:<MessageSquareReply aria-hidden/>,disabled:false,run:()=>{
    if(!menu){origin.run();return;}
    movedFocus.current=true;
    requestAnimationFrame(()=>{
      if(document.activeElement===document.body||menuRef.current?.contains(document.activeElement)){
        moreRef.current?.focus({preventScroll:true});
      }
      origin.run();
    });
  }};
  const available=[quoteAction,favoriteAction,copyAction,originAction].filter(action=>action!=null);
  const horizontal=!!space&&Math.min(space.horizontal,available.length)>space.vertical;
  const slots=space?(horizontal?space.horizontal:space.vertical):null;
  useLayoutEffect(()=>{
    // A shrinking side or bubble must give the rail back its space even with a menu open.
    if(menu&&slots!==null&&heldSlots!==null&&slots<heldSlots){
      setMenu(false);
      holdSlots(null);
    }
  },[menu,slots,heldSlots]);
  const capacity=slots===null?null:menu?(heldSlots??slots):Math.min(slots,heldSlots??slots);
  const directCount=capacity===null?0:available.length<=capacity?available.length:capacity-1;
  const direct=capacity===null?(quoteAction?[quoteAction]:[]):available.slice(0,directCount);
  const hidden=available.filter(action=>!direct.includes(action)&&(capacity!==null||action!==originAction));
  const latest=menu&&slots===null?rowRef.current?.closest('.thread')?.querySelector('.scroll-latest'):undefined;
  const header=latest&&rowRef.current?.closest('.preview-main-panel')?.querySelector('.conversation-header');
  const triggerTop=moreRef.current?.getBoundingClientRect().top??0;
  // Keep the compact menu between the page header and the latest-message button.
  const menuHeight=hidden.length*46+12;
  const compactSide=header&&triggerTop-header.getBoundingClientRect().bottom<menuHeight?'bottom':'top';
  const compactAnchor=latest&&{getBoundingClientRect:()=>{
    const trigger=moreRef.current?.getBoundingClientRect();
    const top=latest.getBoundingClientRect().top;
    return new DOMRect(trigger?.left??0,compactSide==='bottom'?(trigger?.bottom??top):Math.min(trigger?.top??top,top),trigger?.width??0,0);
  }};
  const horizontalAnchor=menu&&horizontal?{contextElement:moreRef.current??undefined,getBoundingClientRect:()=>{
    const trigger=moreRef.current?.getBoundingClientRect();
    const bubble=rowRef.current?.firstElementChild?.getBoundingClientRect();
    // An inward-aligned menu must clear the whole bubble, even if the trigger is centered.
    return trigger&&bubble?new DOMRect(trigger.x,bubble.y,trigger.width,bubble.height):trigger??new DOMRect();
  }}:undefined;
  const menuItems=typeof menu==='object'?available:hidden;
  const linkMenu=typeof menu==='object'?menu.link:undefined;
  function openContextMenu(event:MouseEvent<HTMLDivElement>|KeyboardEvent<HTMLDivElement>){
    const bubble=event.currentTarget.firstElementChild;
    const target=event.target;
    if(event.defaultPrevented||!available.length||
      !bubble?.matches('.assistant-message-bubble,.user-message-bubble')||
      !(target instanceof Element)||!bubble.contains(target)||
      window.getSelection()?.isCollapsed===false)return;

    const keyboard='key' in event;
    const control=target.closest('a,button,input,textarea,select,summary,img,video,audio,[role="button"],[contenteditable]');
    const anchor=control instanceof HTMLAnchorElement?control:undefined;
    const copyTarget=anchor?.dataset.copyLink;
    const value=copyTarget===''&&anchor&&/^https?:$/.test(anchor.protocol)?anchor.href:copyTarget;
    const link=anchor&&value?{element:anchor,value}:undefined;
    if(keyboard){
      if(!link||(event.key!=='ContextMenu'&&!(event.shiftKey&&event.key==='F10')))return;
    }else if(('pointerType' in event.nativeEvent&&event.nativeEvent.pointerType==='touch')||
      (!link&&(control||!window.matchMedia(desktopActions).matches||(event.button!==2&&!event.ctrlKey))))return;

    event.preventDefault();
    movedFocus.current=false;
    restoreLinkFocus.current=null;
    holdSlots(slots);
    const rect=keyboard?undefined:new DOMRect(event.clientX,event.clientY,0,0);
    setMenu({link,getBoundingClientRect:()=>rect&&(rect.x||rect.y)?rect:(link?.element??bubble).getBoundingClientRect()});
  }
  const actions=available.length>0&&<MessageActions className="message-actions" data-horizontal={horizontal||undefined} aria-label="消息操作"
    onFocus={event=>{
      if(event.target instanceof HTMLButtonElement){
        railFocus.current=event.target;
        if(event.target.matches(':focus-visible'))holdSlots(heldSlots??slots);
      }
    }}
    onBlur={event=>{
      if(!event.currentTarget.contains(event.relatedTarget)){
        railFocus.current=null;
        if(!menu)holdSlots(null);
      }
    }}>
    {direct.map(action=><button key={action===favoriteAction?'favorite':action.label}
      type="button" className={action===originAction?'aui-message-action task-message-origin-action':'aui-message-action'} aria-label={action.label} title={action.label}
      disabled={action===quoteAction&&action.disabled||undefined} aria-disabled={action!==quoteAction&&action.disabled||undefined}
      aria-busy={(action===originAction?origin?.busy:action===copyAction&&busy)||undefined}
      onClick={()=>{if(!action.disabled)action.run();}}>{action.icon}
      {action===copyAction&&copyFrom==='direct'&&notice==='已复制'&&<Check className="message-copy-confirmed" aria-hidden/>}</button>)}
    <Menu.Root modal={false} open={!!menu} onOpenChange={(open,details)=>{
      if(!open&&linkMenu&&(details.reason==='escape-key'||details.reason==='item-press')){
        restoreLinkFocus.current=linkMenu.element;
      }
      setMenu(open);
      if(open){
        movedFocus.current=false;
        holdSlots(capacity);
      }
      else if(details.reason==='outside-press'||details.reason==='focus-out')holdSlots(null);
    }}>
      {hidden.length>0&&<Menu.Trigger ref={moreRef} className="aui-message-action" aria-label="更多" title="更多">
        <Ellipsis aria-hidden/>{copyFrom==='menu'&&notice==='已复制'&&<Check className="message-copy-confirmed" aria-hidden/>}
      </Menu.Trigger>}
      <Menu.Portal><Menu.Positioner anchor={typeof menu==='object'?menu:compactAnchor||horizontalAnchor||undefined}
        side={compactAnchor?compactSide:undefined} sideOffset={4} align={typeof menu==='object'?'start':'end'}
        collisionAvoidance={compactAnchor?{side:'none',align:'shift'}:undefined}
        className="preview-more-positioner">
        <Menu.Popup ref={menuRef} className="preview-more-menu" aria-label={linkMenu?'链接菜单':'消息菜单'} finalFocus={()=>{
          const link=restoreLinkFocus.current;
          restoreLinkFocus.current=null;
          if(link?.isConnected)return link;
          const active=document.activeElement;
          return movedFocus.current||active!==document.body&&!menuRef.current?.contains(active)?false:moreRef.current??true;
        }}>
          {linkMenu?<Menu.Item ref={focusLinkCopyItem} className="preview-more-item message-menu-item" disabled={busy}
            onClick={()=>void copy('link',linkMenu.value)}><Copy aria-hidden/>复制链接</Menu.Item>:menuItems.map(action=><Menu.Item key={action===favoriteAction?'favorite':action.label}
            className="preview-more-item message-menu-item" disabled={action.disabled}
            aria-busy={action===originAction&&origin?.busy||undefined}
            onClick={action===copyAction?()=>void copy('menu'):action.run}>
            {action.icon}{action===copyAction?'复制消息':action.label}
          </Menu.Item>)}
        </Menu.Popup>
      </Menu.Positioner></Menu.Portal>
    </Menu.Root>
    {capacity===null&&originAction&&<button type="button" className="aui-message-action task-message-origin-action"
      aria-label={originAction.label} title={originAction.label} aria-busy={origin?.busy||undefined}
      onClick={originAction.run}>{originAction.icon}</button>}
    {!children&&(hasBody||!quote&&!origin)&&<MessageTimestamp messageId={message.id}/>}
  </MessageActions>;
  const feedback=notice&&(notice!=='已复制'||copyFrom==='link')&&
    <p className="message-action-notice" role="status">{notice==='已复制'?'已复制链接':notice}</p>;
  return children||afterBubble
    ? <><div ref={rowRef} className="message-bubble-row" onContextMenu={openContextMenu} onKeyDown={openContextMenu}>{children}{afterBubble}{actions}{feedback}</div>{sources}</>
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
function RuntimeMessageDetails(props:MessageDetailsProps){
  const {message}=props;
  const {canQuote,appendQuote,favoriteQuote}=useContext(PreviewActionsContext);
  const openOrigin=useContext(TaskMessageOriginContext);
  const disabled=useAuiState(s=>s.thread.isDisabled),localFocus=useComposerInputFocus();
  const focusInput=favoriteQuote?.focus??localFocus;
  function quote(){
    if(disabled)return;
    const parts=message.finalAnswers,selected=parts?sourceQuote(parts):{text:previewQuoteText(message.text)},text=selected.text.trim();
    if(!text)return {notice:'本条消息没有可引用的正文。',focus:favoriteQuote?undefined:'menu-close' as const};
    if(!canQuote())return;
    const value={messageId:message.id,text,whole:true as const,...('itemIds' in selected&&selected.itemIds.length&&parts?.every(part=>part.turnId&&part.itemId)?{itemIds:selected.itemIds}:{})};
    if(favoriteQuote){
      if(!favoriteQuote.append(value))return;
    }else appendQuote(value);
    window.getSelection()?.removeAllRanges();
    const notice=parts&&'itemIds' in selected&&parts.length>selected.itemIds.length?'正文较长，已引用可核验的前段。':'';
    return {notice,focus:'composer' as const};
  }
  return <MessageActionDetails {...props} quote={hasMessageBody(message)?{run:quote,disabled,focus:focusInput}:undefined}
    origin={openOrigin?{run:()=>openOrigin.open(message.id),busy:openOrigin.pendingId===message.id}:undefined}/>;
}
