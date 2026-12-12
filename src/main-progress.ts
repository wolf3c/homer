const workerMessageLabels={
 sending:'正在发送协作消息',
 received:'已补充到 Worker 当前轮',
 queued:'已排入 Worker 下一轮',
 sent:'已送达 Worker 续办轮',
 blocked:'协作消息未发送，当前受阻',
 failed:'协作消息发送失败',
 notSent:'协作消息未发送',
 unknown:'协作消息送达待核实',
} as const;
const workerMessageProgressLabels:readonly string[]=Object.values(workerMessageLabels);
export const isWorkerMessageProgressLabel=(label:string)=>workerMessageProgressLabels.includes(label);
export const PROGRESS_LABELS=['检查资料','执行任务','核对成果','发送消息','创建任务','任务已创建','未创建任务','创建结果待核对','检查协作请求','答复协作请求','转交用户确认','发送协作消息','调用工具',...Object.values(workerMessageLabels)] as const;
export type MainProgress={id:string;label:typeof PROGRESS_LABELS[number]}&({phase:'start'}|{phase:'end';status:'completed'|'failed'|'blocked'});
type ProgressResult=Pick<Extract<MainProgress,{phase:'end'}>,'label'|'status'>;

export function unsettledProgressLabel<T extends string>(label:T):T|'创建结果待核对'|typeof workerMessageLabels.unknown{
 if(label==='创建任务')return '创建结果待核对';
 if(label===workerMessageLabels.sending)return workerMessageLabels.unknown;
 return label;
}

export function workerMessageProgress(receipt:unknown,args:unknown):ProgressResult{
 const {route,state,operationKey}=receipt&&typeof receipt==='object'?receipt as Record<string,unknown>:{};
 const waitingId=args&&typeof args==='object'?(args as Record<string,unknown>).waitingId:undefined;
 if(route==='blocked'&&state==='blocked')return {label:workerMessageLabels.blocked,status:'blocked'};
 if(route==='steer'&&state==='received')return {label:workerMessageLabels.received,status:'completed'};
 if(route==='steer'&&state==='failed')return {label:workerMessageLabels.failed,status:'failed'};
 if(route==='followup'&&state==='queued')return {label:workerMessageLabels.queued,status:'completed'};
 // A Waiting receipt can belong to an earlier worker_open, which has no route.
 if(typeof waitingId==='string'&&typeof operationKey==='string'&&(route===undefined||route==='followup')){
  if(state==='queued')return {label:workerMessageLabels.queued,status:'completed'};
  if(state==='sent')return {label:workerMessageLabels.sent,status:'completed'};
  if(state==='not_sent')return {label:workerMessageLabels.notSent,status:'failed'};
 }
 return {label:workerMessageLabels.unknown,status:'blocked'};
}

export function progressLabel(tool:string):MainProgress['label']{
 if(['inspect_attachment','work_inspect','worker_read','list_work'].includes(tool))return '检查资料';
 if(tool==='task_create')return '创建任务';
 if(['task_update','worker_open','worker_interrupt'].includes(tool))return '执行任务';
 if(tool==='send_user_message')return '发送消息';
 if(tool==='inspect_interaction')return '检查协作请求';
 if(tool==='respond_interaction')return '答复协作请求';
 if(tool==='escalate_interaction')return '转交用户确认';
 if(tool==='worker_message')return workerMessageLabels.sending;
 if(tool==='worker_send')return '发送协作消息';
 return '调用工具';
}
