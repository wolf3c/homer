import {createHash} from 'node:crypto';
import {setImmediate} from 'node:timers/promises';
import {historyMessageParts} from './conversation-projection.js';
import {previewQuoteText} from './message-quote.js';
import {withInteractionResponses} from './web-homer.js';
import type {WebHistoryPages} from './web-history-pages.js';
import {historyMessageHref} from './internal-link.js';

type Scope={thread:string;epoch:string};
export type HistorySearchInput={query:string;from?:string;to?:string;role?:'user'|'assistant';limit?:number;cursor?:string};
type MessageKey=[position:number,role:number,id:string];
type SearchItem={messageId:string;role:'user'|'assistant';createdAt:number;snippet:string;href?:string};

function dateBound(value:string|undefined){
 if(value===undefined)return;
 const parts=/^(\d{4}-\d\d-\d\d)T([01]\d|2[0-3]):([0-5]\d):([0-5]\d)(?:\.\d{1,3})?(Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/.exec(value);
 const date=Date.parse(value);
 if(!parts||parts[5]==='-00:00'||!Number.isFinite(date)||
   new Date(parts[1]+'T00:00:00Z').toISOString().slice(0,10)!==parts[1])throw Error('invalid_tool_arguments');
 return date;
}

function searchBoundary(cursor:string|undefined,scope:string,filters:string):MessageKey|undefined{
 if(cursor===undefined)return;
 let data:unknown;
 try{data=JSON.parse(Buffer.from(cursor,'base64url').toString('utf8'));}catch{throw Error('history_cursor_invalid');}
 if(!Array.isArray(data)||data.length!==4||data[0]!==1||typeof data[1]!=='string'||typeof data[2]!=='string'||!Array.isArray(data[3])||
   data[3].length!==3||!Number.isSafeInteger(data[3][0])||data[3][0]<1||
   ![-1,0,1].includes(data[3][1])||typeof data[3][2]!=='string')throw Error('history_cursor_invalid');
 if(data[1]!==scope)throw Error('history_cursor_expired');
 if(data[2]!==filters)throw Error('history_cursor_invalid');
 return data[3] as MessageKey;
}

const lowercaseAscii=(value:string)=>value.replace(/[A-Z]/g,char=>char.toLowerCase());
const fingerprint=(value:unknown[])=>createHash('sha256').update(JSON.stringify(value)).digest('base64url');
function snippet(text:string,query:string){
 const start=lowercaseAscii(text).indexOf(lowercaseAscii(query));
 const before=Array.from(text.slice(Math.max(0,start-160),start)).slice(-60).join('');
 const matchEnd=start+query.length;
 const after=Array.from(text.slice(matchEnd,matchEnd+160)).slice(0,80).join('');
 return (start>before.length?'…':'')+before+text.slice(start,matchEnd)+after+(matchEnd+after.length<text.length?'…':'');
}

export async function searchHistory(reader:WebHistoryPages,scope:Scope,input:HistorySearchInput,assertCurrent?:()=>void){
 const query=input.query.trim(),from=dateBound(input.from),to=dateBound(input.to),limit=input.limit??10;
 if(!query||query.includes('\0')||from!==undefined&&to!==undefined&&from>=to)throw Error('invalid_tool_arguments');
 const scopeKey=fingerprint([scope.thread,scope.epoch]),filters=fingerprint([query,from,to,input.role]);
 let edge=searchBoundary(input.cursor,scopeKey,filters);
 const deadline=performance.now()+240;
 let yieldAt=performance.now()+40;
 const items:SearchItem[]=[];
 const match=reader.database.prepare("SELECT key FROM json_each(?) WHERE value LIKE ? ESCAPE '!' ORDER BY key");
 const pattern='%'+query.replace(/[!%_]/g,'!$&')+'%';
 // Letters, digits and punctuation appear in source order, including when
 // separated by Markdown spans. Entities are handled by the candidate filter.
 // This coarse filter only decides which units to project, never what matches.
 const characters=query.match(/[\p{L}\p{N}\p{P}]/gu);
 const bodyCandidate={literal:pattern,ordered:characters?'%'+characters.join('%')+'%':'%',ignoreEmphasis:!/[*_~]/.test(query)};
 for(;;){
  const window=reader.searchWindow(scope.thread,edge?.[0]);
  const batch=reader.read(scope.thread,{limit:40},false,{lower:window.first,upper:edge?.[0],from,to,bodyCandidate});
  const nextPosition=batch.scanned?.more?batch.scanned.first:window.more?window.first:undefined;
  const nextEdge:MessageKey|undefined=nextPosition===undefined?undefined:[nextPosition,-1,''];
  const messages=withInteractionResponses(reader.database,batch.messages,scope.thread);
  const positions=new Map(reader.favoriteCandidates(scope.thread,{ids:messages.map(message=>message.id)}).map(row=>[row.messageId,row.position]));
  const candidates=messages.flatMap(message=>{
   const position=positions.get(message.id),role=Number(message.role==='assistant');
   if(position===undefined||input.role&&input.role!==message.role||from!==undefined&&message.createdAt<from||to!==undefined&&message.createdAt>=to||
     edge&&position===edge[0]&&(role>edge[1]||role===edge[1]&&message.id>=edge[2]))return [];
   return historyMessageParts(message).map(part=>({message,position,role,text:previewQuoteText(part)}));
  });
  const matches=new Map<string,typeof candidates[number]>();
  for(const row of match.all(JSON.stringify(candidates.map(part=>part.text)),pattern)){
   const part=candidates[Number(row.key)]!;
   if(!matches.has(part.message.id))matches.set(part.message.id,part);
  }
  const hits=[...matches.values()].reverse();
  for(const [index,{message,position,role,text}] of hits.entries()){
   items.push({messageId:message.id,role:message.role,createdAt:message.createdAt,snippet:snippet(text,query),href:historyMessageHref(message.id)});
   if(items.length===limit){
    const next=hits.length>index+1?[position,role,message.id] as MessageKey:nextEdge;
    return result(next);
   }
  }
  edge=nextEdge;
  if(!edge)return result();
  const now=performance.now();
  if(now>=deadline||items.length&&now>=yieldAt)return result(edge);
  if(now>=yieldAt){
   // No hits are retained across the yield. The next window reads live state.
   await setImmediate();
   assertCurrent?.();
   yieldAt=performance.now()+40;
  }
 }
 function result(next?:MessageKey){
  return {items,nextCursor:next?Buffer.from(JSON.stringify([1,scopeKey,filters,next])).toString('base64url'):null};
 }
}

export function inspectHistoryBody(reader:WebHistoryPages,scope:Scope,messageId:string,offset:number){
 const page=reader.read(scope.thread,{around:messageId,limit:1});
 const message=withInteractionResponses(reader.database,page.messages,scope.thread).find(message=>message.id===messageId);
 const parts=message?historyMessageParts(message):[];
 if(!parts.length)throw Error('history_message_not_found');
 const text=parts.map(part=>previewQuoteText(part)).join('\n\n');
 if(offset<0||offset>text.length||/[\uDC00-\uDFFF]/.test(text[offset]??''))throw Error('invalid_tool_arguments');
 let end=Math.min(text.length,offset+4000);
 if(/[\uDC00-\uDFFF]/.test(text[end]??''))end--;
 return {messageId,text:text.slice(offset,end),nextOffset:end<text.length?end:null};
}
