import {taskReferencesOf} from '../src/web-contract.js';
import type {ComposerSkillChoice} from '../src/composer-skills.js';

export type DraftSkill=ComposerSkillChoice&{offset:number};
import {resourceHasComment,referencesOf,type ResourceReference} from '../src/preview-reference.js';
import {scheduleMessageText,scheduleMessageBody,type ScheduleReference} from '../src/schedule-reference.js';
import {quoteContent} from '../src/message-quote.js';
import {previewIntentTooLong} from '../src/user-intent.js';
import type { ConversationInput, MessageQuote, AnnotatedQuote, TaskReference } from "../src/web-history.js";

// Keep a request's identity through an uncertain network receipt. Editing either
// the text or its source quote is a new user request, never an automatic replay.
export function draftQuotes(value: { quote?: MessageQuote; quotes?: AnnotatedQuote[] }): AnnotatedQuote[] {
  return value.quotes ?? (value.quote ? [{ ...value.quote, annotation: "" }] : []);
}
export type ScheduleContext=ScheduleReference;
export {scheduleMessageText};
export type ComposerDraft = { skillDraft?:DraftSkill[]; taskReferences?:TaskReference[]; scheduleContext?:ScheduleContext; text: string; quotes: AnnotatedQuote[]; resourceReference?:ResourceReference; resourceReferences?:ResourceReference[]; requestId?:string; attachments?:import('../src/media-store.js').MediaView[] };
export type QuoteDraft=AnnotatedQuote&{draftId:string};
export function quoteDrafts(quotes:readonly AnnotatedQuote[],newId:()=>string):QuoteDraft[]{
 const used=new Set<string>();return quotes.map(q=>{let id=(q as QuoteDraft).draftId;if(typeof id!=='string'||!id||used.has(id))id=newId();used.add(id);return {...q,draftId:id};});
}
export function protocolQuote({messageId,text,itemIds,position,whole}:MessageQuote):MessageQuote{
 return {messageId,text,...(whole?{whole}:{}),...(itemIds?{itemIds:[...itemIds]}:{}),...(position?{position:(( {format,representation,start,end,exact,prefix,suffix,sourceHash})=>({format,representation,start,end,exact,prefix,suffix,sourceHash}))(position)}:{})};
}
export function protocolQuotes(quotes:readonly AnnotatedQuote[]):AnnotatedQuote[]{return quotes.map(q=>({...protocolQuote(q),annotation:q.annotation}));}
function sameQuoteContent(a:readonly AnnotatedQuote[],b:readonly AnnotatedQuote[]){
 return JSON.stringify(protocolQuotes(a).map(quoteContent))===JSON.stringify(protocolQuotes(b).map(quoteContent));
}
export function singleComposerDraft(draft:ComposerDraft):ComposerDraft&{notice?:string}{return draft;}
export type PendingDraftSnapshot=ComposerDraft & Pick<import('./annotation-draft.js').AnnotationDraftState,'htmlMetadata'|'imageAssets'> & {contextOrder:string[]};
export type UnconfirmedInput={input:ConversationInput;taskScope?:string;answerRevision?:string;pauseId?:string;rejected?:true;resumeRejected?:true;target?:{messageId:string;generationId:string};draft?:{
  clearedRequestId:string;
} & ({snapshot:PendingDraftSnapshot} | {
  snapshot?:undefined;skillDraft?:DraftSkill[];attachments:NonNullable<ComposerDraft['attachments']>;quotes:QuoteDraft[];contextOrder:string[];
  resources:Pick<PendingDraftSnapshot,'htmlMetadata'|'imageAssets'>;
})};
// Normalize only the decoded objects so confirmed pending snapshots retain identity.
export function normalizeTaskDraft<T>(value:T):T{
  if(value && typeof value==='object' && 'taskReference' in value){
    const draft=value as {taskReference?:TaskReference;taskReferences?:TaskReference[]};
    draft.taskReferences=taskReferencesOf(draft);
    delete draft.taskReference;
  }
  return value;
}
export function normalizePendingTasks(items:UnconfirmedInput[]|undefined){
  for(const item of items??[]){
    normalizeTaskDraft(item.input);
    normalizeTaskDraft(item.draft?.snapshot);
  }
  return items;
}
export function scopedTask(input:ConversationInput){
  return input.taskReferences?.length===1?input.taskReferences[0]:undefined;
}
export function unconfirmedInputs(items:readonly UnconfirmedInput[],accepted:readonly (string|{role:string;requestId?:string|null})[]):UnconfirmedInput[]{
  const ids=new Set(accepted.flatMap(item=>typeof item==='string'?[item]:item.role==='user'&&item.requestId?[item.requestId]:[]));
  return items.filter(item=>!ids.has(item.input.requestId));
}
export function restoreComposerDraft(draft: { skillDraft?:DraftSkill[];taskReferences?:TaskReference[]; scheduleContext?:ScheduleContext; text: string; quote?: MessageQuote; quotes?: AnnotatedQuote[];resourceReference?:ResourceReference; resourceReferences?:ResourceReference[];requestId?:string;attachments?:ComposerDraft['attachments'] } | undefined, pending: ConversationInput | undefined, accepted: boolean): ComposerDraft | undefined {
  const current = draft ? { text: draft.text, quotes: draftQuotes(draft),...(draft.skillDraft?.length?{skillDraft:draft.skillDraft}:{}),...(draft.taskReferences?{taskReferences:draft.taskReferences}:{}),...(draft.scheduleContext?{scheduleContext:draft.scheduleContext}:{}),...(draft.resourceReference?{resourceReference:draft.resourceReference}:{}),...(draft.resourceReferences?{resourceReferences:draft.resourceReferences}:{}),...(draft.requestId?{requestId:draft.requestId}:{}),...(draft.attachments?.length?{attachments:draft.attachments}:{}) } : undefined;
  if (!pending) return current;
  const previous = { ...scheduleDraft(pending), quotes: draftQuotes(pending),...(pending.taskReferences?{taskReferences:pending.taskReferences}:{}),...(pending.resourceReference?{resourceReference:pending.resourceReference}:{}),...(pending.resourceReferences?{resourceReferences:pending.resourceReferences}:{}) };
  const same = current && (!current.requestId||current.requestId===pending.requestId)&&JSON.stringify(current.taskReferences)===JSON.stringify(pending.taskReferences)&&JSON.stringify(current.resourceReference)===JSON.stringify(pending.resourceReference)&&JSON.stringify(current.resourceReferences)===JSON.stringify(pending.resourceReferences)&& scheduleMessageText(current.text,current.scheduleContext) === pending.text && JSON.stringify(current.attachments?.map(({assetId,revision})=>({assetId,revision}))??[])===JSON.stringify(pending.attachments??[])&&sameQuoteContent(current.quotes,previous.quotes)&&JSON.stringify(skillReferences(current.skillDraft))===JSON.stringify(pending.skills??[]);
  if (accepted) return same ? undefined : current;
  return current ?? previous;
}
export function skillReferences(skills:readonly DraftSkill[]|undefined){
  return [...new Map(skills?.map(({name,path})=>[JSON.stringify([name,path]),{name,path}])).values()];
}
function scheduleDraft(input:ConversationInput){
  const body=scheduleMessageBody(input.text,input.scheduleReference);
  return body===undefined?{text:input.text}:{text:body,scheduleContext:input.scheduleReference};
}
export const homerFeedbackPrompt='请把下面的问题反馈给 Homer 团队。';

export function canSubmitMessage(text: string, quotes: readonly AnnotatedQuote[], attachments: Readonly<NonNullable<ConversationInput['attachments']>>=[],resourceReference?:ResourceReference,resourceReferences?:ResourceReference[]): boolean {
  if(text.trim()===homerFeedbackPrompt||text.length>16000||previewIntentTooLong({text,quotes:[...quotes],resourceReference,resourceReferences}))return false;
  if(referencesOf({resourceReference,resourceReferences}).some(r=>r.kind==='image'&&!attachments.some(ref=>ref.assetId===r.image.assetId&&ref.revision===r.image.revision)))return false;
  return !!text.trim() || quotes.some(quote => !!quote.annotation.trim()) || attachments.length>0 || referencesOf({resourceReference,resourceReferences}).some(resourceHasComment);
}
export function prepareMessage(text: string, quote: MessageQuote | AnnotatedQuote[] | undefined, pending: ConversationInput | undefined, newId: () => string,attachments:NonNullable<ConversationInput['attachments']>=[],resourceReference?:ResourceReference,resourceReferences?:ResourceReference[],taskReferences?:TaskReference[]): ConversationInput {
  const quotes = Array.isArray(quote) ? protocolQuotes(quote) : undefined;
  const current = quotes ?? (quote&&!Array.isArray(quote) ? [{ ...quote, annotation: "" }] : []);
  if (pending && JSON.stringify(pending.taskReferences)===JSON.stringify(taskReferences)&&JSON.stringify(pending.resourceReference)===JSON.stringify(resourceReference)&&JSON.stringify(pending.resourceReferences)===JSON.stringify(resourceReferences)&& !pending.interactionId && pending.text === text && JSON.stringify(pending.attachments??[])===JSON.stringify(attachments)&&sameQuoteContent(draftQuotes(pending),current)) return pending;
  return structuredClone({ requestId: newId(), text,...(taskReferences?.length?{taskReferences}:{}),...(resourceReference?{resourceReference}:{}),...(resourceReferences?.length?{resourceReferences}:{}), ...(attachments.length?{attachments:attachments.map(({assetId,revision})=>({assetId,revision}))}:{}),...(quotes?.length ? { quotes: quotes.map(item => ({ ...item })) } : quote && !Array.isArray(quote) ? { quote: protocolQuote(quote) } : {}) });
}

// Question responses use the direct interaction endpoint. Service refusal
// happens before submission; an interrupted request has no such evidence.
export function isInteractionRefusal(code:string,question=true){
 return ['interaction_answer_scope','invalid_message','interaction_response_kind','interaction_not_live','interaction_not_waiting_user','interaction_already_resolved'].includes(code)||
   question&&['service_upgrading','desktop_chat_not_ready','main_engine_unavailable'].includes(code);
}

export function prepareInteractionResponse(text: string, interactionId: string, pending: ConversationInput | undefined, newId: () => string,questionAnswers?:ConversationInput['questionAnswers']): ConversationInput {
  const canonical=(answers:ConversationInput['questionAnswers'])=>answers?Object.fromEntries(Object.entries(answers).sort(([a],[b])=>a<b?-1:a>b?1:0)):undefined;
  if (pending?.text === text && pending.interactionId === interactionId && !pending.quote && !pending.quotes?.length&&JSON.stringify(canonical(pending.questionAnswers))===JSON.stringify(canonical(questionAnswers))) return pending;
  return { requestId: newId(), text, interactionId,...(questionAnswers?{questionAnswers:canonical(questionAnswers)}:{}) };
}

// New gateways explicitly advertise durable transport acceptance. Older hosts
// keep their existing running-only behavior.
export function canAcceptInput(connected: boolean, upgrade: {phase: string; accepting?: boolean}): boolean {
  return connected && (upgrade.accepting ?? upgrade.phase === 'running');
}

// A definitive source rejection may restore the optimistically cleared editor.
// Its original payload also remains in pending storage; never replace newer work.
export function restoreRejectedSourceDraft(current:{taskReferences?:TaskReference[];scheduleContext?:ScheduleContext;text:string;quotes:readonly AnnotatedQuote[];requestId:string;attachments?:readonly unknown[];uploading?:boolean;resourceReference?:ResourceReference;resourceReferences?:ResourceReference[]},input:ConversationInput,clearedRequestId:string){
 if(current.requestId!==clearedRequestId||current.text||current.taskReferences||current.scheduleContext||current.quotes.length||current.uploading||current.attachments?.length||referencesOf(current).length)return;
 return {...scheduleDraft(input),quotes:draftQuotes(input),requestId:input.requestId,...(input.taskReferences?{taskReferences:input.taskReferences}:{}),...(input.attachments?{attachments:input.attachments}:{}),...(input.resourceReference?{resourceReference:input.resourceReference}:{}),...(input.resourceReferences?{resourceReferences:input.resourceReferences}:{})};
}
