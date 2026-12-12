import type {ReactNode} from 'react';
import type {ProcessNode} from '../src/main-process';
import type {WebState} from '../src/web-contract';
import {isWorkerMessageProgressLabel} from '../src/main-progress';
import './process-nodes.css';

export function InactiveInteractionNotes({items=[]}:{items?:WebState['inactiveInteractions']}) {
  return <>{items.map(item=><p key={item.id} className="message-state" style={{display:'block'}}>{item.code==='interaction_user_cancelled'?'用户已取消本次请求。':item.code==='capability_approval_timeout'?'等待用户确认已超时。':item.kind==='authorization'?'原授权请求已失效，旧决定不能恢复此回调。':'原提问回调已失效，旧卡片不能继续提交。'}可在原事项对话核对当前状态。</p>)}</>;
}
export function ProcessMessageContent({node,children,showWorkerMessages=false}:{node?:ProcessNode;children:ReactNode;showWorkerMessages?:boolean}) {
  return <>
    {node&&<ProcessNodeView node={node} showWorkerMessages={showWorkerMessages}/>}
    {children}
  </>;
}

export const processStartFailure=(item:ProcessNode['items'][number])=>
  item.kind==='workerEvent'&&item.event?.eventKind==='start_failed'?item.event:undefined;

export function ProcessNodeView({node,showWorkerMessages=false}:{node:ProcessNode;showWorkerMessages?:boolean}){
  return <>{node.items.map(item=>{
    if(showWorkerMessages&&item.kind==='tool'&&isWorkerMessageProgressLabel(item.label))
      return <p key={item.id} className="process-record-note" role="status">{item.label}</p>;
    const event=processStartFailure(item);
    return event&&<p key={item.id} className="process-record-note">{event.title} · {event.body}</p>;
  })}</>;
}
