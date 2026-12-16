import {createHash, randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {DatabaseSync} from 'node:sqlite';
import {setImmediate as yieldTurn, setTimeout as delay} from 'node:timers/promises';
import type {Homer} from './service.js';
import type {TelegramContextMessage} from './telegram-context.js';
import type {AttachmentRef} from './media-store.js';
import {conversationInput} from './web-history.js';
import type {MessageReceipt} from './conversation-projection.js';
import {hasNonWebMessageLink,stripHomerMessageLinks} from './message-links.js';

export type ChannelAddress = {
  adapterId: string;
  accountKey: string;
  senderKey: string;
  conversationKey: string;
};
export type ChannelPeer = Pick<ChannelAddress,'senderKey'|'conversationKey'> & {kind:'direct'|'group'};
export type ChannelSender={name?:string;id?:string};
type ChannelInput = ChannelAddress & {eventId:string; text:string;kind?:ChannelPeer['kind'];sender?:ChannelSender};
type TelegramGroupRoute = {chatId:number; changeId:number; messageId:number; topicId:number|null};
type TelegramBackground = () => Promise<readonly TelegramContextMessage[]>;
type ChannelEvent = Pick<ChannelInput,'senderKey'|'conversationKey'|'eventId'|'text'|'sender'>;
type Binding = ChannelAddress & {id:string;createdAt:number;parentId:string|null;kind:ChannelPeer['kind'];displayName?:string|null};
type Request = {id:string; bindingId:string; inputHash:string; pendingText:string|null};
type Subscription = {id:string; bindingId:string; taskId:string; requests:string; baseline:string; revokedAt:number|null};
type Route = {bindingId:string; requestId:string} | {bindingId:string; subscriptionId:string};
type Outbox = {messageId:string; bindingId:string; requestId:string|null; subscriptionId:string|null;
  taskVersion:number|null; nextPart:number; receipts:string;notice:string|null;directSourceRequestId?:string|null};
type DirectChannelGrant = {requestId:string;destinationId:string;text:string;userName?:string;isCurrent:()=>boolean};
export type TelegramImage = {fileId:string;filename:string;size?:number};
export type TelegramImageMember = {messageId:number;caption:string;image?:TelegramImage;ref:AttachmentRef};
type TelegramMediaRow = {requestId:string;firstAt:number;lastAt:number;sealed:number;state:string;members:string};
type Committed = NonNullable<ReturnType<Homer['readCommittedMessage']>>;
type Attachment = ReturnType<Homer['readAttachment']>;
type Part = {kind:'text'; text:string} | ({kind:'attachment'} & Attachment);
export type ChannelPacket = {address:ChannelAddress; messageId:string; attemptId:string; part:Part; kind?:ChannelPeer['kind']; canSend?:()=>boolean; telegramGroup?:TelegramGroupRoute; telegramReply?:false; literalText?:true};
type TransportResult = {state:'sent'|'failed'|'unknown'|'revoked'; receipt?:string};
export type ChannelHealth='checking'|'ready'|'setup'|'offline'|'reauthorize';
export type ChannelStatus={adapterId:string;accountKey:string;label:string;state:ChannelHealth;failed:number;unknown:number};
export type ChannelConnection=Omit<ChannelStatus,'failed'|'unknown'>;

export type ChannelAdapter = {
  id:string;
  // Set only when the upstream retains messages created while disconnected.
  offlineReplayMs?:number;
  connectionState?: (accountKey:string) => ChannelHealth;
  accountLabel?: (accountKey:string) => string | undefined;
  // Both operations must settle after stopping on abort. The adapter owns protocol recovery.
  send: (packet:ChannelPacket, signal:AbortSignal) => Promise<TransportResult>;
  connect?: (address:Readonly<ChannelAddress>, receive:(event:ChannelEvent)=>string, signal:AbortSignal, boundAt:number, bindingId?:string) => Promise<void>;
};
export type ChannelMessageSource = {source:string;entryLabel:string;entryState?:'sole'|'removed';sender?:ChannelSender};

export function senderSnapshot(sender:ChannelSender|undefined){
  const name=typeof sender?.name==='string'?sender.name.trim():undefined;
  const id=typeof sender?.id==='string'?sender.id:undefined;
  const validName=name&&[...name].length<=128&&!/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u.test(name)?name:undefined;
  const validId=id&&id.length<=256&&!/[\s\p{Cc}\p{Cf}]/u.test(id)?id:undefined;
  return validName||validId?{...(validName?{name:validName}:{}),...(validId?{id:validId}:{})}:undefined;
}

const subscriptionTool = {
  type:'function', name:'set_notification_destination',
  description:'Subscribe a verified chat to future user-facing background messages and attachments for the task. Use the current channel chat or pass the visible user messageId for the requested destination in a background turn. Call only when the user explicitly asks for that delivery. Ordinary replies retain their routes.',
  inputSchema:{type:'object',properties:{taskId:{type:'string',minLength:1,maxLength:200},messageId:{type:'string',minLength:1,maxLength:200}},required:['taskId'],additionalProperties:false},
} as const;

// Adapters submit verified private-conversation identities. Binding is a trusted
// management action, outside the model and the untrusted inbound event.
export class ChannelPlugin {
  private readonly db:DatabaseSync;
  private readonly adapters:Map<string,ChannelAdapter>;
  private readonly telegramSync=new Map<string,'ready'|'offline'>();
  private readonly telegramBackground=new Map<string,{bindingId:string;route:TelegramGroupRoute;load:TelegramBackground}>();
  private readonly abort = new AbortController();
  private readonly connections = new Map<string,{abort:AbortController;done:Promise<void>}>();
  private invitation?:{rootId:string;kind:ChannelPeer['kind'];command:string;signal:AbortSignal;
    accept:(peer:ChannelPeer & {label:string})=>void};
  private timer?:NodeJS.Timeout;
  private unsubscribe?:()=>void;
  private dirty=true;
  private running?:Promise<void>;
  private shutdown?:Promise<void>;
  private changing?:Promise<void>;
  private readonly paused=new Set<string>();
  private readonly activeDirectSends=new Map<string,()=>boolean>();
  private readonly directPumps=new Set<Promise<void>>();
  lastSyncError: 'channel_sync_failed' | null = null;
  lastConnectionError: 'channel_connect_failed' | null = null;

  constructor(private readonly app:Homer, adapters:readonly ChannelAdapter[], private readonly wakeInputs:()=>void=()=>{},
    private readonly refreshSources:()=>void=()=>{}) {
    this.adapters=new Map(adapters.map(adapter=>[adapter.id,adapter]));
    if(this.adapters.size!==adapters.length||adapters.some(adapter=>!this.validKey(adapter.id)))
      throw Error('channel_adapter_invalid');
    this.db=new DatabaseSync(join(app.config.runtime,'channels.sqlite'));
    try {
      this.db.exec(`PRAGMA foreign_keys=ON;
        CREATE TABLE IF NOT EXISTS channel_bindings (
          id TEXT PRIMARY KEY, adapterId TEXT NOT NULL, accountKey TEXT NOT NULL,
          senderKey TEXT NOT NULL, conversationKey TEXT NOT NULL, createdAt INTEGER NOT NULL, revokedAt INTEGER);
        CREATE UNIQUE INDEX IF NOT EXISTS channel_live_binding ON channel_bindings(adapterId,accountKey) WHERE revokedAt IS NULL;
        CREATE TABLE IF NOT EXISTS channel_requests (
          id TEXT PRIMARY KEY, bindingId TEXT NOT NULL REFERENCES channel_bindings(id),
          eventKey TEXT UNIQUE NOT NULL, inputHash TEXT NOT NULL, pendingText TEXT);
        CREATE INDEX IF NOT EXISTS channel_pending_text ON channel_requests(bindingId) WHERE pendingText IS NOT NULL;
        CREATE TABLE IF NOT EXISTS telegram_group_routes (
          requestId TEXT PRIMARY KEY REFERENCES channel_requests(id), chatId INTEGER NOT NULL,
          changeId INTEGER NOT NULL, messageId INTEGER NOT NULL, topicId INTEGER);
        CREATE TABLE IF NOT EXISTS telegram_media (
          requestId TEXT PRIMARY KEY REFERENCES channel_requests(id), firstAt INTEGER NOT NULL, lastAt INTEGER NOT NULL,
          sealed INTEGER NOT NULL DEFAULT 0, state TEXT NOT NULL DEFAULT 'pending', members TEXT NOT NULL);
        CREATE INDEX IF NOT EXISTS telegram_unfinished_media ON telegram_media(state) WHERE state='pending' OR state='failed';
        CREATE TABLE IF NOT EXISTS channel_subscriptions (
          id TEXT PRIMARY KEY, bindingId TEXT NOT NULL REFERENCES channel_bindings(id),
          taskId TEXT NOT NULL, requests TEXT NOT NULL, baseline TEXT NOT NULL, revokedAt INTEGER);
        CREATE UNIQUE INDEX IF NOT EXISTS channel_live_subscription ON channel_subscriptions(taskId) WHERE revokedAt IS NULL;
        CREATE TABLE IF NOT EXISTS channel_outbox (
          messageId TEXT PRIMARY KEY, bindingId TEXT NOT NULL REFERENCES channel_bindings(id),
          requestId TEXT REFERENCES channel_requests(id), subscriptionId TEXT REFERENCES channel_subscriptions(id),
          taskVersion INTEGER, state TEXT NOT NULL, attemptId TEXT, nextPart INTEGER NOT NULL DEFAULT 0,
          receipts TEXT NOT NULL DEFAULT '[]', CHECK((requestId IS NULL) <> (subscriptionId IS NULL)));`);
      const bindingColumns=this.db.prepare('PRAGMA table_info(channel_bindings)').all();
      if(!bindingColumns.some(column=>column.name==='parentId')){
        this.db.exec(`BEGIN IMMEDIATE;
          ALTER TABLE channel_bindings ADD COLUMN parentId TEXT REFERENCES channel_bindings(id);
          ALTER TABLE channel_bindings ADD COLUMN kind TEXT NOT NULL DEFAULT 'direct';
          DROP INDEX channel_live_binding;
          CREATE UNIQUE INDEX channel_live_binding ON channel_bindings(adapterId,accountKey) WHERE revokedAt IS NULL AND parentId IS NULL;
          CREATE UNIQUE INDEX channel_live_peer ON channel_bindings(parentId,kind,senderKey,conversationKey) WHERE revokedAt IS NULL AND parentId IS NOT NULL;
          COMMIT;`);
      }
      if(!bindingColumns.some(column=>column.name==='displayName'))
        this.db.exec('ALTER TABLE channel_bindings ADD COLUMN displayName TEXT');
      if(!this.db.prepare('PRAGMA table_info(channel_requests)').all().some(column=>column.name==='sender'))
        this.db.exec('ALTER TABLE channel_requests ADD COLUMN sender TEXT');
      if(!this.db.prepare('PRAGMA table_info(channel_outbox)').all().some(column=>column.name==='notice'))
        this.db.exec('ALTER TABLE channel_outbox ADD COLUMN notice TEXT');
      for(const row of this.db.prepare(`SELECT r.id,r.bindingId FROM telegram_media m JOIN channel_requests r ON r.id=m.requestId
        JOIN channel_bindings b ON b.id=r.bindingId WHERE m.state='pending' AND b.revokedAt IS NULL`).all()){
        if(!app.hasAcceptedTelegramImages(String(row.id)))this.telegramNotice(String(row.id),String(row.bindingId),'failure','图片准备已中断，请重发。');
      }
      this.db.prepare("UPDATE telegram_media SET state='cleaned',members='[]' WHERE state IN ('pending','failed')").run();
      this.recoverSending();
      this.revokePendingDirectSends();
      app.registerMainPluginTool({...subscriptionTool},(args,context)=>{
        const {taskId,messageId}=args as {taskId:string;messageId?:string};
        this.requireOpen();
        context.authorizeTask(taskId);
        const destination=messageId?context.readChannelMessage(messageId):undefined;
        if(context.requestId&&this.db.prepare('SELECT 1 FROM channel_requests WHERE id=?').get(context.requestId)&&destination!==undefined&&destination!==context.requestId)
          throw Error('channel_binding_denied');
        const requestId=destination??context.requestId;
        if(!requestId)throw Error('channel_destination_required');
        return this.subscribe(taskId,requestId);
      });
    } catch (error) { this.db.close(); throw error; }
  }

  private validKey(value:unknown):value is string {
    return typeof value==='string'&&value.length>0&&value.length<=256;
  }
  private requireOpen() { if(this.shutdown)throw Error('channel_plugin_closed'); }

  directTargets(){
    this.requireOpen();
    const bindings=this.db.prepare(`SELECT b.*,coalesce(b.displayName,(
        SELECT json_extract(r.sender,'$.name') FROM channel_requests r
        WHERE r.bindingId=b.id AND json_extract(r.sender,'$.id')=b.senderKey
          AND json_type(r.sender,'$.name')='text'
          AND NOT EXISTS (SELECT 1 FROM telegram_group_routes g WHERE g.requestId=r.id)
        ORDER BY r.rowid DESC LIMIT 1)) AS recipientName
      FROM channel_bindings b WHERE b.revokedAt IS NULL AND b.kind='direct'
        AND b.adapterId IN ('dingtalk','telegram') ORDER BY b.rowid`).all() as (Binding&{recipientName:string|null})[];
    return bindings.flatMap(({id,adapterId,accountKey,recipientName})=>{
      const adapter=this.adapters.get(adapterId);
      if(!recipientName||!adapter)return [];
      const connectionLabel=adapter.accountLabel?.(accountKey);
      return [{destinationId:id,channel:adapterId,label:recipientName,kind:'direct' as const,
        capability:this.changing||this.paused.has(adapterId)?'unavailable':'ready',...(connectionLabel?{connectionLabel}:{})}];
    });
  }

  directReceipts(requestIds:readonly string[]){
    const result=new Map<string,Extract<MessageReceipt,{kind:'channel-send'}>>();
    if(!requestIds.length||!this.db.prepare('PRAGMA table_info(channel_outbox)').all().some(col=>col.name==='directSourceRequestId'))return result;
    const keys=requestIds.map(requestId=>'direct:'+createHash('sha256').update(requestId).digest('hex'));
    const rows=this.db.prepare(`SELECT o.messageId,o.directSourceRequestId,o.notice,b.adapterId,
      coalesce(json_extract(o.receipts,'$[0].userName'),b.displayName) AS displayName
      FROM json_each(?) k JOIN channel_outbox o ON o.messageId=k.value JOIN channel_bindings b ON b.id=o.bindingId
      WHERE o.directSourceRequestId IS NOT NULL AND o.state IN ('sent','unknown')`).all(JSON.stringify(keys));
    for(const row of rows){
      if((row.adapterId!=='dingtalk'&&row.adapterId!=='telegram')||typeof row.notice!=='string')continue;
      result.set(String(row.directSourceRequestId),{kind:'channel-send',key:String(row.messageId),channel:row.adapterId,text:row.notice,
        ...(typeof row.displayName==='string'?{userName:row.displayName}:{})});
    }
    return result;
  }

  // Called by the host only after it has bound the exact payload to a verified
  // original user request. The model has no access to this entry point.
  previousDirectSend({requestId,destinationId,text}:Omit<DirectChannelGrant,'isCurrent'>){
    this.requireOpen();
    if(!this.validKey(requestId))throw Error('channel_scope_denied');
    const sendId='direct:'+createHash('sha256').update(requestId).digest('hex');
    const prior=this.db.prepare('SELECT state,bindingId,notice FROM channel_outbox WHERE messageId=?').get(sendId);
    if(!prior)return;
    if(prior.bindingId!==destinationId||prior.notice!==text)throw Error('channel_send_conflict');
    return {sendId,destinationId,state:prior.state==='direct_pending'?'queued':String(prior.state)};
  }

  async sendDirect({requestId,destinationId,text,userName,isCurrent}:DirectChannelGrant){
    const envelope={requestId,destinationId,text};
    const prior=this.previousDirectSend(envelope);
    if(prior)return prior;
    if(!isCurrent())throw Error('channel_scope_denied');
    const binding=this.binding(destinationId);
    if(!binding||binding.kind!=='direct')throw Error('channel_destination_not_found');
    if(binding.adapterId!=='dingtalk'&&binding.adapterId!=='telegram')throw Error('channel_unsupported');
    if(this.changing||this.paused.has(binding.adapterId)||!this.adapters.has(binding.adapterId))throw Error('channel_unavailable');
    this.validateDirectText(text);
    const sendId='direct:'+createHash('sha256').update(requestId).digest('hex');
    this.ensureDirectOutbox();
    // Older runtimes may open this database, but only scan ordinary queued
    // rows. A direct item without a live grant must never be sent on rollback.
    this.db.prepare(`INSERT INTO channel_outbox(messageId,bindingId,directSourceRequestId,state,notice,receipts)
      VALUES(?,?,?,'direct_pending',?,?)`).run(sendId,destinationId,requestId,text,JSON.stringify(userName?[{userName}]:[]));
    this.activeDirectSends.set(sendId,isCurrent);
    const pump=Promise.resolve().then(async()=>{
      // An existing pass may already have taken its snapshot of queued rows.
      await this.running;
      if(!this.shutdown)await this.synchronize();
    }).catch(()=>{
      this.lastSyncError='channel_sync_failed';
    }).finally(()=>{
      this.activeDirectSends.delete(sendId);
      if(!this.shutdown){
        this.revokePendingDirectSends(sendId);
        this.refreshSources();
      }
      this.directPumps.delete(pump);
    });
    this.directPumps.add(pump);
    await Promise.race([pump,delay(750,undefined,{ref:false})]);
    return this.previousDirectSend(envelope)!;
  }

  validateDirectText(text:string){
    if(!text.trim()||text.length>500||/[\p{Cc}\p{Cs}]/u.test(text.replace(/[\n\t]/g,''))||
      /#homer\/v\d+\//i.test(text)||hasNonWebMessageLink(text)||stripHomerMessageLinks(text)!==text)
      throw Error('channel_invalid_text');
  }

  private revokePendingDirectSends(sendId:string|null=null){
    this.db.prepare("UPDATE channel_outbox SET state='revoked' WHERE state='direct_pending' AND (? IS NULL OR messageId=?)").run(sendId,sendId);
  }

  private ensureDirectOutbox(){
    if(this.db.prepare('PRAGMA table_info(channel_outbox)').all().some(column=>column.name==='directSourceRequestId'))return;
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.db.exec(`ALTER TABLE channel_outbox RENAME TO old_channel_outbox;
        CREATE TABLE channel_outbox (
          messageId TEXT PRIMARY KEY, bindingId TEXT NOT NULL REFERENCES channel_bindings(id),
          requestId TEXT REFERENCES channel_requests(id), subscriptionId TEXT REFERENCES channel_subscriptions(id),
          taskVersion INTEGER, state TEXT NOT NULL, attemptId TEXT, nextPart INTEGER NOT NULL DEFAULT 0,
          receipts TEXT NOT NULL DEFAULT '[]', notice TEXT, directSourceRequestId TEXT,
          CHECK((requestId IS NOT NULL)+(subscriptionId IS NOT NULL)+(directSourceRequestId IS NOT NULL)=1));
        INSERT INTO channel_outbox(messageId,bindingId,requestId,subscriptionId,taskVersion,state,attemptId,nextPart,receipts,notice)
          SELECT messageId,bindingId,requestId,subscriptionId,taskVersion,state,attemptId,nextPart,receipts,notice FROM old_channel_outbox;
        DROP TABLE old_channel_outbox;
        COMMIT;`);
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }

  private recoverSending(adapterId:string|null=null){
    this.db.prepare(`UPDATE channel_outbox SET state='unknown',
      receipts=CASE WHEN json_extract(receipts,'$[#-1].attemptId')=attemptId
        AND json_extract(receipts,'$[#-1].state')='sending'
        THEN json_set(receipts,'$[#-1].state','unknown') ELSE receipts END
      WHERE state='sending' AND (? IS NULL OR bindingId IN (SELECT id FROM channel_bindings WHERE adapterId=?))`).run(adapterId,adapterId);
  }

  reconfigure(adapterId:string,save:()=>void,create:()=>ChannelAdapter&{applyBindings:(plugin:ChannelPlugin)=>void}):Promise<void>{
    this.requireOpen();
    if(this.changing)return Promise.reject(Error('channel_flow_busy'));
    if(!this.adapters.has(adapterId))return Promise.reject(Error('channel_adapter_invalid'));
    this.paused.add(adapterId);
    const connections=[...this.connections].filter(([key])=>JSON.parse(key)[0]===adapterId).map(([,value])=>value);
    for(const connection of connections)connection.abort.abort();
    const running=this.running;
    let saved=false,recovered=false;
    this.changing=Promise.resolve().then(async()=>{
      await Promise.allSettled([running,...connections.map(connection=>connection.done)]);
      this.requireOpen();
      this.recoverSending(adapterId);recovered=true;
      save();saved=true;
      const next=create();
      if(next.id!==adapterId)throw Error('channel_adapter_invalid');
      next.applyBindings(this);
      this.adapters.set(adapterId,next);
      this.paused.delete(adapterId);
      this.refreshSources();
    }).catch(error=>{
      if(!saved&&recovered&&!this.shutdown)this.paused.delete(adapterId);
      throw error;
    }).finally(()=>{
      this.changing=undefined;this.dirty=true;
      if(this.shutdown)return;
      if(adapterId==='telegram')for(const row of this.db.prepare('SELECT id FROM channel_bindings WHERE adapterId=?').all(adapterId))this.telegramSync.delete(String(row.id));
      if(this.unsubscribe)for(const binding of this.db.prepare('SELECT * FROM channel_bindings WHERE adapterId=? AND revokedAt IS NULL AND parentId IS NULL').all(adapterId) as Binding[])this.connect(binding);
      this.wakeInputs();
    });
    return this.changing;
  }

  private accountKey({adapterId,accountKey}:Pick<ChannelAddress,'adapterId'|'accountKey'>) {
    return JSON.stringify([adapterId,accountKey]);
  }
  private binding(id:string) {
    return this.db.prepare('SELECT * FROM channel_bindings WHERE id=? AND revokedAt IS NULL').get(id) as Binding|undefined;
  }

  private describeConnection({adapterId,accountKey}:Pick<ChannelAddress,'adapterId'|'accountKey'>):ChannelConnection{
    const adapter=this.adapters.get(adapterId);
    return {adapterId,accountKey,label:adapter?.accountLabel?.(accountKey)??accountKey,
      state:this.paused.has(adapterId)?this.changing?'checking':'offline':adapter?.connectionState?.(accountKey)??'checking'};
  }

  connectionHealth():ChannelConnection[]{
    this.requireOpen();
    const rows=this.db.prepare('SELECT adapterId,accountKey FROM channel_bindings WHERE revokedAt IS NULL AND parentId IS NULL').all();
    return rows.map(row=>this.describeConnection(row as Pick<ChannelAddress,'adapterId'|'accountKey'>));
  }

  connectionStatus():ChannelStatus[]{
    this.requireOpen();
    const rows=this.db.prepare(`SELECT b.adapterId,b.accountKey,
      COALESCE(o.failed,0) AS failed,COALESCE(o.unknown,0) AS unknown
      FROM channel_bindings b LEFT JOIN (
        SELECT COALESCE(dest.parentId,dest.id) AS rootId,COUNT(CASE WHEN o.state='failed' THEN 1 END) AS failed,
          COUNT(CASE WHEN o.state='unknown' THEN 1 END) AS unknown
        FROM channel_outbox o JOIN channel_bindings dest ON dest.id=o.bindingId
        WHERE o.state IN ('failed','unknown') GROUP BY rootId
      ) o ON o.rootId=b.id WHERE b.revokedAt IS NULL AND b.parentId IS NULL ORDER BY b.rowid`).all();
    return rows.map(row=>{
      const binding=row as Pick<ChannelStatus,'adapterId'|'accountKey'|'failed'|'unknown'>;
      return {...this.describeConnection(binding),failed:binding.failed,unknown:binding.unknown};
    });
  }

  private wakePollingBindings():Binding[]{
    if(this.shutdown)return [];
    const rows=this.db.prepare('SELECT * FROM channel_bindings WHERE revokedAt IS NULL AND parentId IS NULL').all() as Binding[];
    return rows.filter(({adapterId,accountKey})=>{
      const adapter=this.adapters.get(adapterId),health=adapter?.connectionState?.(accountKey);
      return !this.paused.has(adapterId)&&typeof adapter?.connect==='function'&&Number.isFinite(adapter.offlineReplayMs)&&adapter.offlineReplayMs!>=60*60_000+20_000&&health!=='setup'&&health!=='reauthorize';
    });
  }

  wakePollingChannels():string[]{
    if(!this.unsubscribe)return [];
    return [...new Set(this.wakePollingBindings().map(row=>row.adapterId))].sort();
  }

  invalidateGroupSyncAfterSleep(){this.telegramSync.clear();}

  async resumeAfterSleep(force=true){
    await this.changing?.catch(()=>{});
    if(this.shutdown||!this.unsubscribe)return;
    const bindings=this.wakePollingBindings(),accounts=new Set(bindings.map(binding=>this.accountKey(binding)));
    const connections=[...this.connections].filter(([key])=>{const [adapterId,accountKey]=JSON.parse(key);return accounts.has(key)&&(force||this.adapters.get(adapterId)?.connectionState?.(accountKey)!=='ready');}).map(([,connection])=>connection);
    for(const connection of connections)connection.abort.abort();
    await Promise.allSettled(connections.map(connection=>connection.done));
    if(this.shutdown)return;
    for(const binding of bindings)if(this.binding(binding.id))this.connect(binding);
    const deadline=Date.now()+15_000;
    while(!this.shutdown&&Date.now()<deadline&&bindings.some(binding=>this.adapters.get(binding.adapterId)?.connectionState?.(binding.accountKey)==='checking'))await new Promise(resolve=>setTimeout(resolve,50));
    if(!this.shutdown)await this.synchronize();
  }

  readMessageSources(requestIds:readonly string[],activeOnly:boolean):Map<string,ChannelMessageSource> {
    const sources=new Map<string,ChannelMessageSource>();
    if(this.shutdown||!requestIds.length)return sources;
    let rows:{
        requestId:string;bindingId:string;adapterId:string;accountKey:string;revokedAt:number|null;sender:string|null;
        rootId:string|null;rootRevokedAt:number|null;activeCount:number|null;
      }[];
    try{
      rows=this.db.prepare(`WITH counts AS (
          SELECT adapterId,count(*) AS activeCount FROM channel_bindings
          WHERE parentId IS NULL AND revokedAt IS NULL GROUP BY adapterId
        )
        SELECT r.id AS requestId,b.id AS bindingId,b.adapterId,root.accountKey,b.revokedAt,r.sender,
          root.id AS rootId,root.revokedAt AS rootRevokedAt,counts.activeCount
        FROM channel_requests r JOIN channel_bindings b ON b.id=r.bindingId
        LEFT JOIN channel_bindings root ON root.id=coalesce(b.parentId,b.id) AND root.parentId IS NULL AND root.adapterId=b.adapterId
        LEFT JOIN counts ON counts.adapterId=b.adapterId
        WHERE r.id IN (${requestIds.map(()=>'?').join(',')})`).all(...requestIds) as typeof rows;
    }catch{
      // Source context is optional. Routing and authorization still check their own records.
      return sources;
    }
    for(const {requestId,bindingId,adapterId,accountKey,revokedAt,sender,rootId,rootRevokedAt,activeCount} of rows){
      const adapter=this.adapters.get(adapterId);
      if((activeOnly&&(revokedAt!==null||rootRevokedAt!==null||!adapter))||!/^[-\w]+$/.test(adapterId))continue;
      const entryState=rootRevokedAt!==null?'removed':rootId&&activeCount===1?'sole':undefined;
      const label=rootId&&rootRevokedAt===null?adapter?.accountLabel?.(accountKey):undefined;
      const botId=adapterId==='telegram'&&/^[1-9]\d{0,15}$/.test(accountKey)?accountKey:undefined;
      const entryLabel=label&&label.length<=128&&!/^@|[\p{Cc}\p{Cf}]/u.test(label)&&label.trim()===label?label:botId??rootId??bindingId;
      let snapshot:ChannelSender|undefined;
      if(sender)try{snapshot=senderSnapshot(JSON.parse(sender));}catch{/* Keep the channel label. */}
      sources.set(requestId,{source:adapterId,entryLabel,...(entryState?{entryState}:{}),...(snapshot?{sender:snapshot}:{})});
    }
    return sources;
  }
  hasFileDeliveryRoute(scope:{requestId:string}|{taskId:string}){
    const match='requestId' in scope
      ?this.db.prepare('SELECT bindingId,id AS requestId FROM channel_requests WHERE id=?').get(scope.requestId)
      :this.db.prepare("SELECT bindingId,json_extract(requests,'$[0]') AS requestId FROM channel_subscriptions WHERE taskId=? AND revokedAt IS NULL").get(scope.taskId);
    if(!match||typeof match.requestId!=='string'||typeof match.bindingId!=='string')return false;
    const binding=this.binding(match.bindingId);
    return !!binding&&this.groupAllowed(binding.id,this.groupRoute(match.requestId));
  }

  private subscription(id:string) {
    return this.db.prepare('SELECT * FROM channel_subscriptions WHERE id=? AND revokedAt IS NULL').get(id) as Subscription|undefined;
  }

  bind(address:ChannelAddress) {
    this.requireOpen();
    const {adapterId,accountKey,senderKey,conversationKey}=address;
    if(!this.adapters.has(adapterId)||![accountKey,senderKey,conversationKey].every(key=>this.validKey(key)))
      throw Error('channel_binding_invalid');
    const id=randomUUID(),createdAt=Date.now();
    this.db.prepare('INSERT INTO channel_bindings(id,adapterId,accountKey,senderKey,conversationKey,createdAt) VALUES(?,?,?,?,?,?)')
      .run(id,adapterId,accountKey,senderKey,conversationKey,createdAt);
    if(this.unsubscribe)this.connect({id,adapterId,accountKey,senderKey,conversationKey,createdAt,parentId:null,kind:'direct'});
    return id;
  }

  // Trusted declarative configuration is applied before any connections start.
  configureBindings(adapterId:string, addresses:readonly ChannelAddress[]) {
    this.requireOpen();
    if(this.unsubscribe&&!this.paused.has(adapterId)||!this.adapters.has(adapterId))throw Error('channel_configuration_unavailable');
    const next=new Map(addresses.map(address=>[address.accountKey,address]));
    if(next.size!==addresses.length||addresses.some(address=>address.adapterId!==adapterId))throw Error('channel_binding_invalid');
    const active=this.db.prepare('SELECT * FROM channel_bindings WHERE adapterId=? AND revokedAt IS NULL AND parentId IS NULL').all(adapterId) as Binding[];
    this.db.exec('BEGIN IMMEDIATE');
    try{
      for(const binding of active){
        const desired=next.get(binding.accountKey);
        if(desired?.senderKey===binding.senderKey&&desired.conversationKey===binding.conversationKey)next.delete(binding.accountKey);
        else this.revokeBinding(binding.id);
      }
      for(const address of next.values())this.bind(address);
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }
  rootBinding(adapterId:string,accountKey:string){
    return this.db.prepare(`SELECT * FROM channel_bindings WHERE adapterId=? AND accountKey=? AND revokedAt IS NULL AND parentId IS NULL`)
      .get(adapterId,accountKey) as Binding|undefined;
  }

  peers(rootId:string){
    return this.db.prepare(`SELECT * FROM channel_bindings WHERE parentId=? AND revokedAt IS NULL ORDER BY rowid`).all(rootId) as Binding[];
  }

  findPeer(rootId:string,{kind,senderKey,conversationKey}:ChannelPeer){
    const root=this.binding(rootId);
    if(!root||root.parentId||this.paused.has(root.adapterId))return;
    if(kind==='direct'&&root.senderKey===senderKey&&root.conversationKey===conversationKey)return root;
    return this.db.prepare(`SELECT * FROM channel_bindings WHERE parentId=? AND kind=? AND senderKey=? AND conversationKey=? AND revokedAt IS NULL`)
      .get(rootId,kind,kind==='group'?conversationKey:senderKey,conversationKey) as Binding|undefined;
  }

  waitForPeer(rootId:string,kind:ChannelPeer['kind'],command:string,signal:AbortSignal){
    this.requireOpen();
    signal=AbortSignal.any([signal,this.abort.signal]);
    signal.throwIfAborted();
    if(this.invitation||!this.binding(rootId))throw Error('channel_binding_conflict');
    return new Promise<ChannelPeer & {label:string}>((resolve,reject)=>{
      const dispose=()=>{this.invitation=undefined;signal.removeEventListener('abort',cancel);};
      const cancel=()=>{dispose();reject(signal.reason);};
      this.invitation={rootId,kind,command,signal,accept:peer=>{dispose();resolve(peer);}};
      signal.addEventListener('abort',cancel,{once:true});
    });
  }

  capturePeer(rootId:string,peer:ChannelPeer,text:string,label:string){
    const invite=this.invitation,root=this.binding(rootId);
    if(!root||invite?.rootId!==rootId||invite.kind!==peer.kind||invite.signal.aborted||invite.command!==text.trim()||
      this.paused.has(root.adapterId)||peer.kind==='group'&&peer.senderKey!==root.senderKey)return false;
    if(!this.findPeer(rootId,peer))invite.accept({...peer,label});
    return true;
  }

  authorizePeer(rootId:string,peer:ChannelPeer & {label?:string}){
    this.requireOpen();
    const root=this.binding(rootId);
    if(!root||root.parentId||this.paused.has(root.adapterId)||
      (root.adapterId!=='telegram'&&root.adapterId!=='dingtalk')||
      (peer.kind!=='direct'&&(peer.kind!=='group'||root.adapterId!=='dingtalk'))||
      ![peer.senderKey,peer.conversationKey].every(value=>this.validKey(value))||this.findPeer(rootId,peer))
      throw Error('channel_binding_conflict');
    const id=randomUUID();
    const senderKey=peer.kind==='group'?peer.conversationKey:peer.senderKey;
    this.db.prepare(`INSERT INTO channel_bindings(id,adapterId,accountKey,senderKey,conversationKey,createdAt,parentId,kind,displayName) VALUES(?,?,?,?,?,?,?,?,?)`)
      .run(id,root.adapterId,root.accountKey,senderKey,peer.conversationKey,Date.now(),rootId,peer.kind,senderSnapshot({name:peer.label})?.name??null);
    return id;
  }

  revokePeer(rootId:string,id:string){
    if(this.binding(id)?.parentId!==rootId)throw Error('channel_binding_denied');
    this.revokeBinding(id);
  }

  revokeBinding(id:string) {
    this.requireOpen();
    const account=this.binding(id);
    if(!account)return;
    this.db.prepare('UPDATE channel_bindings SET revokedAt=? WHERE (id=? OR parentId=?) AND revokedAt IS NULL')
      .run(Date.now(),id,id);
    this.dirty=true;
    for(const [requestId,entry] of this.telegramBackground)if(entry.bindingId===id)this.telegramBackground.delete(requestId);
    this.telegramSync.delete(id);
    if(!account.parentId)this.connections.get(this.accountKey(account))?.abort.abort();
    if(this.unsubscribe)this.wakeInputs();
  }

  private connect(binding:Binding) {
    const {adapterId,accountKey,senderKey,conversationKey}=binding;
    const adapter=this.adapters.get(adapterId),key=this.accountKey(binding);
    if(this.paused.has(adapterId)||!adapter?.connect||this.connections.has(key))return;
    const abort=new AbortController();
    const signal=AbortSignal.any([this.abort.signal,abort.signal]);
    const address=Object.freeze({adapterId,accountKey,senderKey,conversationKey});
    const done=Promise.resolve().then(()=>{
      if(this.shutdown||signal.aborted)return;
      return adapter.connect!(address,event=>{
        if(signal.aborted||event.senderKey!==senderKey||event.conversationKey!==conversationKey)
          throw Error('channel_binding_denied');
        return this.receiveText({...address,eventId:event.eventId,text:event.text,sender:event.sender});
      },signal,binding.createdAt,binding.id);
    }).catch(()=>{
      if(!signal.aborted)this.lastConnectionError='channel_connect_failed';
    }).finally(()=>{
      this.connections.delete(key);
      const revoked=abort.signal.aborted;
      abort.abort();
      // A replacement may have been authorized while the old transport was stopping.
      if(this.shutdown||!revoked)return;
      const next=this.rootBinding(adapterId,accountKey);
      if(next)this.connect(next);
    }).catch(()=>{this.lastConnectionError='channel_connect_failed';});
    this.connections.set(key,{abort,done});
  }

  telegramGroups() {
    this.requireOpen();
    this.db.exec(`CREATE TABLE IF NOT EXISTS telegram_group_sync (
      bindingId TEXT PRIMARY KEY REFERENCES channel_bindings(id), polledAt INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS telegram_groups (
        bindingId TEXT NOT NULL REFERENCES channel_bindings(id), chatId INTEGER NOT NULL,
        active INTEGER NOT NULL, changedAt INTEGER NOT NULL, changeId INTEGER NOT NULL,
        PRIMARY KEY(bindingId,chatId));`);
    const grant=this.db.prepare(`SELECT changeId FROM telegram_groups WHERE bindingId=? AND chatId=? AND active=1
      AND (changedAt,changeId)<(?,?)`);
    const lastPoll=this.db.prepare('SELECT polledAt FROM telegram_group_sync WHERE bindingId=?');
    const savePoll=this.db.prepare(`INSERT INTO telegram_group_sync VALUES(?,?)
      ON CONFLICT(bindingId) DO UPDATE SET polledAt=excluded.polledAt`);
    const expire=this.db.prepare('UPDATE telegram_groups SET active=0 WHERE bindingId=? AND active=1 AND changedAt<=?');
    const changeId=(bindingId:string,chatId:number,date:number,updateId:number)=>{
      const row=grant.get(bindingId,chatId,date,updateId);
      return row?Number(row.changeId):undefined;
    };
    return {
      changeId,
      polled: (bindingId:string,full=false) => {
        const cutoff=Date.now()-86_400_000;
        const prior=lastPoll.get(bindingId);
        // A grant made within the retained window can still be checked for later removal.
        const expired=!prior||Number(prior.polledAt)<=cutoff;
        if(full||expired||this.telegramSync.get(bindingId)==='offline')this.telegramSync.delete(bindingId);
        return expired&&!!expire.run(bindingId,Math.floor(cutoff/1000)).changes;
      },
      caughtUp: (bindingId:string,polledAt=Date.now()) => {
        // A response can contain a removal. Persist the watermark only after processing it.
        savePoll.run(bindingId,polledAt);
        if(this.telegramSync.get(bindingId)!=='ready'){
          this.telegramSync.set(bindingId,'ready');
          this.dirty=true;
          this.wakeInputs();
        }
      },
      disconnected: (bindingId:string) => {
        if(this.telegramSync.get(bindingId)==='offline')return;
        this.telegramSync.set(bindingId,'offline');
        this.wakeInputs();
      },
      membership: (bindingId:string,chatId:number,active:boolean,date:number,updateId:number) => {
        const prior=this.db.prepare('SELECT 1 FROM telegram_groups WHERE bindingId=? AND chatId=?').get(bindingId,chatId);
        if(!active&&!prior)return;
        const changed=!!this.db.prepare(`INSERT INTO telegram_groups(bindingId,chatId,active,changedAt,changeId) VALUES(?,?,?,?,?)
          ON CONFLICT(bindingId,chatId) DO UPDATE SET active=excluded.active,changedAt=excluded.changedAt,changeId=excluded.changeId
          WHERE (excluded.changedAt,excluded.changeId)>(telegram_groups.changedAt,telegram_groups.changeId)`)
          .run(bindingId,chatId,Number(active),date,updateId).changes;
        if(changed)for(const [id,entry] of this.telegramBackground){
          if(entry.bindingId===bindingId&&entry.route.chatId===chatId)this.telegramBackground.delete(id);
        }
        return changed;
      },
      submit: (bindingId:string,chatId:number,date:number,updateId:number,messageId:number,topicId:number|null,text:string,background?:TelegramBackground,sender?:ChannelSender) => {
        const binding=this.binding(bindingId);
        if(binding?.adapterId!=='telegram')return;
        const generation=changeId(bindingId,chatId,date,updateId);
        if(generation!==undefined)this.receiveBound(binding,`group:${chatId}:${messageId}`,text,
          {chatId,changeId:generation,messageId,topicId},background,sender);
      },
    };
  }


  channelInputState(requestId:string,scheduled=false){
    if(this.shutdown)return scheduled?'preparing':'denied';
    const row=this.db.prepare(`SELECT r.bindingId,b.adapterId,b.revokedAt,g.chatId,g.changeId FROM channel_requests r
      JOIN channel_bindings b ON b.id=r.bindingId LEFT JOIN telegram_group_routes g ON g.requestId=r.id WHERE r.id=?`).get(requestId) as
      (Pick<TelegramGroupRoute,'chatId'|'changeId'> & {bindingId:string;adapterId:string;revokedAt:number|null})|undefined;
    if(!row)return;
    if(row.revokedAt!==null)return 'denied';
    if(!this.adapters.has(row.adapterId))return scheduled?'preparing':'denied';
    if(this.paused.has(row.adapterId))return 'preparing';
    if(row.chatId===null)return 'ready';
    if(!this.groupAllowed(row.bindingId,row))return 'denied';
    const sync=this.telegramSync.get(row.bindingId);
    return sync==='offline'?(scheduled?'preparing':'denied'):sync??'preparing';
  }

  discardTelegramBackground(requestId:string){this.telegramBackground.delete(requestId);}

  takeTelegramBackground(requestId:string){
    const entry=this.telegramBackground.get(requestId);
    if(!entry)return;
    // The queued input can still defer before its native turn starts.
    // Completion, cancellation and membership changes discard this entry.
    const allowed=()=>this.channelInputState(requestId)==='ready';
    if(!allowed())return;
    return entry.load().then(messages=>allowed()?messages:undefined,()=>undefined);
  }

  receiveText(input:ChannelInput) {
    this.requireOpen();
    if(!this.validKey(input.eventId)||'attachments' in input||'interactionId' in input)
      throw Error('channel_input_invalid');
    const root=this.rootBinding(input.adapterId,input.accountKey);
    const binding=root&&this.findPeer(root.id,{...input,kind:input.kind??'direct'});
    if(!binding||!this.adapters.has(input.adapterId))throw Error('channel_binding_denied');
    return this.receiveBound(binding,input.eventId,input.text,undefined,undefined,input.sender);
  }

  allowsTelegramImage(requestId:string,bindingId:string,ref?:AttachmentRef){
    return !this.shutdown&&!this.paused.has('telegram')&&!!this.db.prepare(`SELECT 1 FROM telegram_media m
      JOIN channel_requests r ON r.id=m.requestId JOIN channel_bindings b ON b.id=r.bindingId
      WHERE r.id=? AND b.id=? AND b.adapterId='telegram' AND b.revokedAt IS NULL AND m.state='pending'
      AND (? IS NULL OR EXISTS(SELECT 1 FROM json_each(m.members) WHERE m.sealed=1
        AND json_extract(value,'$.ref.assetId')=? AND json_extract(value,'$.ref.revision')=?))`)
      .get(requestId,bindingId,ref?.assetId??null,ref?.assetId??null,ref?.revision??null);
  }

  private telegramNotice(requestId:string,bindingId:string,kind:string,notice:string){
    this.db.prepare(`INSERT INTO channel_outbox(messageId,bindingId,requestId,state,notice)
      VALUES(?,?,?,'queued',?) ON CONFLICT(messageId) DO NOTHING`).run(requestId+':'+kind,bindingId,requestId,notice);
    this.dirty=true;
  }

  receiveTelegramImage(bindingId:string,groupId:string|undefined,member:Omit<TelegramImageMember,'ref'>,sender?:ChannelSender){
    this.requireOpen();
    const binding=this.binding(bindingId);
    if(binding?.adapterId!=='telegram'||this.paused.has('telegram'))throw Error('channel_binding_denied');
    const eventKey=JSON.stringify(['telegram',binding.accountKey,bindingId,groupId===undefined?['message',member.messageId]:['album',groupId]]);
    const row=this.db.prepare(`SELECT m.* FROM telegram_media m JOIN channel_requests r ON r.id=m.requestId
      WHERE r.eventKey=?`).get(eventKey) as TelegramMediaRow|undefined;
    const now=Date.now();
    const item={...member,ref:{assetId:'asset-'+randomUUID(),revision:1}};
    if(row){
      const members=JSON.parse(row.members) as TelegramImageMember[];
      if(members.some(item=>item.messageId===member.messageId)||row.state==='failed'||row.state==='cleaned')return;
      if(row.sealed){
        this.telegramNotice(row.requestId,bindingId,'late','相册可能不完整，后到的图片未加入原请求。如需处理，请重发整组。');
        return;
      }
      if(members.length>=10){
        this.finishTelegramImages(row.requestId,bindingId,'相册超过 10 个文件，请分组重发。');
        return;
      }
      members.push(item);
      this.db.prepare('UPDATE telegram_media SET members=?,lastAt=? WHERE requestId=?')
        .run(JSON.stringify(members),now,row.requestId);
      return;
    }
    const id='channel-'+randomUUID();
    const full=Number(this.db.prepare(`SELECT COUNT(*) AS n FROM telegram_media m JOIN channel_requests r ON r.id=m.requestId
      WHERE r.bindingId=? AND m.state='pending'`).get(bindingId)?.n)>=32;
    this.db.exec('BEGIN IMMEDIATE');
    try{
      const snapshot=senderSnapshot(sender);
      this.db.prepare('INSERT INTO channel_requests(id,bindingId,eventKey,inputHash,pendingText,sender) VALUES(?,?,?,?,NULL,?)')
        .run(id,bindingId,eventKey,'',snapshot?JSON.stringify(snapshot):null);
      this.db.prepare('INSERT INTO telegram_media VALUES(?,?,?,?,?,?)').run(id,now,now,Number(full||groupId===undefined),
        full?'cleaned':'pending',JSON.stringify(full?[{messageId:member.messageId}]:[item]));
      if(full)this.telegramNotice(id,bindingId,'failure','图片处理队列已满，请稍后重发。');
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
  }

  nextTelegramImages(bindingId:string){
    if(this.shutdown||this.paused.has('telegram')||this.binding(bindingId)?.adapterId!=='telegram')return;
    const row=this.db.prepare(`SELECT m.*,r.rowid AS position FROM telegram_media m CROSS JOIN channel_requests r
      ON r.id=m.requestId WHERE r.bindingId=? AND m.state='pending' ORDER BY r.rowid LIMIT 1`).get(bindingId) as
      (TelegramMediaRow&{position:number})|undefined;
    if(!row)return;
    const deadline=row.firstAt+60_000;
    const now=Date.now();
    if(!row.sealed&&now<Math.min(row.firstAt+5000,row.lastAt+1000))return {wait:true as const};
    if(now<deadline&&this.hasEarlierTelegramText(bindingId,row.position))return {wait:true as const};
    if(!row.sealed)this.db.prepare('UPDATE telegram_media SET sealed=1 WHERE requestId=?').run(row.requestId);
    return {requestId:row.requestId,deadline,members:(JSON.parse(row.members) as TelegramImageMember[]).sort((a,b)=>a.messageId-b.messageId)};
  }

  acceptedTelegramImages(requestId:string){return this.app.hasAcceptedTelegramImages(requestId);}
  storeTelegramImage(requestId:string,bindingId:string,ref:AttachmentRef,filename:string,bytes:Buffer,mime:string){
    this.app.storeTelegramImage(requestId,bindingId,ref,filename,bytes,mime);
  }
  submitTelegramImages(requestId:string,bindingId:string,text:string,refs:AttachmentRef[]){
    this.app.submitTelegramImages(requestId,bindingId,text,refs);
  }

  finishTelegramImages(requestId:string,bindingId:string,notice?:string){
    if(!this.allowsTelegramImage(requestId,bindingId))return;
    const row=this.db.prepare('SELECT members FROM telegram_media WHERE requestId=?').get(requestId)!;
    const members=(JSON.parse(String(row.members)) as TelegramImageMember[]).map(({messageId})=>({messageId}));
    this.db.exec('BEGIN IMMEDIATE');
    try{
      this.db.prepare('UPDATE telegram_media SET state=?,sealed=1,members=? WHERE requestId=?')
        .run(notice?'failed':'accepted',JSON.stringify(members),requestId);
      if(notice)this.telegramNotice(requestId,bindingId,'failure',notice);
      this.db.exec('COMMIT');
    }catch(error){this.db.exec('ROLLBACK');throw error;}
    this.dirty=true;
  }

  private groupRoute(requestId:string) {
    return this.db.prepare('SELECT chatId,changeId,messageId,topicId FROM telegram_group_routes WHERE requestId=?')
      .get(requestId) as TelegramGroupRoute|undefined;
  }

  private groupAllowed(bindingId:string,route:Pick<TelegramGroupRoute,'chatId'|'changeId'>|undefined){
    return !route||!!this.db.prepare('SELECT 1 FROM telegram_groups WHERE bindingId=? AND chatId=? AND changeId=? AND active=1')
      .get(bindingId,route.chatId,route.changeId);
  }

  private receiveBound(binding:Binding,eventId:string,body:string,group?:TelegramGroupRoute,background?:TelegramBackground,sender?:ChannelSender){
    const eventKey=JSON.stringify(binding.parentId
      ?[binding.adapterId,binding.accountKey,binding.kind,binding.conversationKey,eventId]
      :[binding.adapterId,binding.accountKey,eventId]);
    const {requestId,text}=conversationInput({requestId:'channel-'+randomUUID(),text:body});
    const inputHash=createHash('sha256').update(text).digest('hex');
    const prior=this.db.prepare('SELECT * FROM channel_requests WHERE eventKey=?').get(eventKey) as Request|undefined;
    if(prior){
      if(prior.bindingId!==binding.id||prior.inputHash!==inputHash)throw Error('channel_event_conflict');
      if(prior.pendingText!==null)this.dirty=true;
      this.accept(prior);
      return prior.id;
    }
    const request={id:requestId,bindingId:String(binding.id),inputHash,pendingText:text};
    const snapshot=senderSnapshot(sender);
    const insert=()=>this.db.prepare('INSERT INTO channel_requests(id,bindingId,eventKey,inputHash,pendingText,sender) VALUES(?,?,?,?,?,?)')
      .run(requestId,request.bindingId,eventKey,inputHash,text,snapshot?JSON.stringify(snapshot):null);
    if(group){
      this.db.exec('BEGIN IMMEDIATE');
      try{
        insert();
        this.db.prepare('INSERT INTO telegram_group_routes VALUES(?,?,?,?,?)')
          .run(requestId,group.chatId,group.changeId,group.messageId,group.topicId);
        this.db.exec('COMMIT');
      }catch(error){this.db.exec('ROLLBACK');throw error;}
    }else insert();
    if(group&&background){
      let loaded:ReturnType<TelegramBackground>|undefined;
      this.telegramBackground.set(requestId,{bindingId:binding.id,route:group,load:()=>loaded??=background()});
    }
    this.dirty=true;
    this.accept(request);
    return requestId;
  }

  private accept(request:Request) {
    if(request.pendingText===null)return;
    const binding=this.binding(request.bindingId);
    if(binding&&(!this.adapters.has(binding.adapterId)||this.paused.has(binding.adapterId)))return;
    const group=this.groupRoute(request.id);
    if(binding?.adapterId==='telegram'&&!group){
      const position=Number(this.db.prepare('SELECT rowid FROM channel_requests WHERE id=?').get(request.id)!.rowid);
      if(this.hasEarlierTelegramText(binding.id,position)||this.db.prepare(`SELECT 1 FROM telegram_media m
        CROSS JOIN channel_requests earlier ON earlier.id=m.requestId
        WHERE m.state='pending' AND earlier.bindingId=? AND earlier.rowid<? LIMIT 1`).get(binding.id,position))return;
    }
    if(binding&&group&&this.telegramSync.get(binding.id)!=='ready')return;
    if(binding&&this.groupAllowed(binding.id,group))
      this.app.submitMessage({requestId:request.id,text:request.pendingText},{source:'channel_plugin',persist:()=>{}});
    else this.discardTelegramBackground(request.id);
    this.db.prepare('UPDATE channel_requests SET pendingText=NULL WHERE id=?').run(request.id);
  }

  private hasEarlierTelegramText(bindingId:string,position:number){
    return !!this.db.prepare(`SELECT 1 FROM channel_requests prior
      WHERE prior.bindingId=? AND prior.rowid<? AND prior.pendingText IS NOT NULL
      AND NOT EXISTS(SELECT 1 FROM telegram_group_routes g WHERE g.requestId=prior.id) LIMIT 1`).get(bindingId,position);
  }

  private subscribe(taskId:string,requestId:string) {
    const request=this.db.prepare('SELECT * FROM channel_requests WHERE id=?').get(requestId) as Request|undefined;
    const binding=request&&this.binding(request.bindingId);
    if(!request||!binding||!this.adapters.has(binding.adapterId))throw Error('channel_binding_denied');
    const group=this.groupRoute(requestId);
    if(!this.groupAllowed(binding.id,group))throw Error('channel_binding_denied');
    const prior=this.db.prepare(`SELECT s.* FROM channel_subscriptions s,json_each(s.requests) r
      WHERE s.taskId=? AND r.value=?`).get(taskId,requestId) as Subscription|undefined;
    if(prior)return {taskId,subscriptionId:prior.id,state:prior.revokedAt===null?'active':'superseded'};
    const current=this.db.prepare('SELECT * FROM channel_subscriptions WHERE taskId=? AND revokedAt IS NULL').get(taskId) as Subscription|undefined;
    const currentGroup=current&&this.groupRoute(JSON.parse(current.requests)[0]);
    if(current?.bindingId===request.bindingId&&currentGroup?.chatId===group?.chatId&&
      currentGroup?.changeId===group?.changeId&&currentGroup?.topicId===group?.topicId){
      this.db.prepare("UPDATE channel_subscriptions SET requests=json_insert(requests,'$[#]',?) WHERE id=?").run(requestId,current.id);
      return {taskId,subscriptionId:current.id,state:'active'};
    }
    // Reading the baseline and activating the subscription are synchronous on
    // the one writer. A message can only commit before both or after both.
    const baseline:string[]=[];
    let after:number|null=0;
    do {
      const page=this.app.listCommittedMessages({taskId},after);
      baseline.push(...page.items.map(item=>item.messageId));
      after=page.after;
    } while(after!==null);
    const id=randomUUID();
    this.db.exec('BEGIN IMMEDIATE');
    try {
      if(current)this.db.prepare('UPDATE channel_subscriptions SET revokedAt=? WHERE id=?').run(Date.now(),current.id);
      this.db.prepare('INSERT INTO channel_subscriptions VALUES(?,?,?,?,?,NULL)')
        .run(id,request.bindingId,taskId,JSON.stringify([requestId]),JSON.stringify(baseline));
      this.db.exec('COMMIT');
    } catch(error) { this.db.exec('ROLLBACK');throw error; }
    return {taskId,subscriptionId:id,state:'active'};
  }

  start() {
    this.requireOpen();
    if(this.unsubscribe)return;
    const bindings=this.db.prepare('SELECT * FROM channel_bindings WHERE revokedAt IS NULL AND parentId IS NULL ORDER BY rowid').all() as Binding[];
    const wake=()=>{
      if(!this.shutdown&&!this.changing&&this.dirty&&!this.running)void this.synchronize().catch(()=>{this.lastSyncError='channel_sync_failed';});
    };
    const unwatch=this.app.onStateChange(()=>{this.dirty=true;});
    const unhook=this.app.hooks.on('message.committed',()=>{this.dirty=true;wake();});
    this.unsubscribe=()=>{unwatch();unhook();};
    this.dirty=true;
    this.timer=setInterval(wake,1000);
    this.timer.unref();
    for(const binding of bindings)this.connect(binding);
    wake();
  }
  synchronize() {
    this.requireOpen();
    if(this.changing){this.dirty=true;return Promise.resolve();}
    if(this.running)return this.running;
    this.dirty=false;
    return this.running=Promise.resolve().then(()=>this.catchUp()).catch(error=>{
      this.dirty=true;
      throw error;
    }).finally(()=>{this.running=undefined;});
  }
  get settingsRestartBlocked(){
    return !!this.shutdown||!!this.changing||!!this.db.prepare(
      "SELECT 1 FROM channel_outbox WHERE state IN ('direct_pending','sending') LIMIT 1").get();
  }
  close() {
    return this.shutdown??=Promise.resolve().then(()=>this.stop());
  }
  private async stop() {
    this.unsubscribe?.();
    clearInterval(this.timer);
    this.abort.abort();
    this.telegramBackground.clear();
    await this.changing?.catch(()=>{});
    await Promise.allSettled([this.running,...Array.from(this.connections.values(),connection=>connection.done)]);
    await Promise.allSettled(this.directPumps);
    this.revokePendingDirectSends();
    this.db.close();
  }

  private async catchUp() {
    if(this.shutdown||this.changing)return;
    for(const row of this.db.prepare(`SELECT r.id,r.bindingId FROM telegram_media m JOIN channel_requests r ON r.id=m.requestId
      JOIN channel_bindings b ON b.id=r.bindingId WHERE m.state='failed' OR (m.state='pending' AND b.revokedAt IS NOT NULL)`).all()){
      this.db.prepare("UPDATE telegram_media SET state='cleaned',members='[]' WHERE requestId=?").run(row.id!);
    }
    // Existing outbox entries already own these message IDs in every send state.
    const outboxIds=new Set(this.db.prepare('SELECT messageId FROM channel_outbox').all().map(row=>String(row.messageId)));
    let acceptFailed=false;
    for(const request of this.db.prepare('SELECT * FROM channel_requests ORDER BY rowid').all() as Request[]){
      if(this.shutdown||this.changing)return;
      try { this.accept(request); } catch { acceptFailed=true; }
      if(this.binding(request.bindingId))
        await this.scan({requestId:request.id},{requestId:request.id,bindingId:request.bindingId},outboxIds);
    }
    for(const subscription of this.db.prepare('SELECT * FROM channel_subscriptions WHERE revokedAt IS NULL').all() as Subscription[]){
      if(this.shutdown||this.changing)return;
      await this.scan({taskId:subscription.taskId},{subscriptionId:subscription.id,bindingId:subscription.bindingId},outboxIds,
        new Set<string>(JSON.parse(subscription.baseline)));
    }
    if(this.shutdown||this.changing)return;
    for(const row of this.db.prepare("SELECT messageId FROM channel_outbox WHERE state IN ('queued','direct_pending') ORDER BY rowid").all()){
      if(this.shutdown||this.changing)return;
      await this.send(String(row.messageId));
    }
    if(acceptFailed)this.dirty=true;
    this.lastSyncError=acceptFailed?'channel_sync_failed':null;
  }

  private async scan(scope:{requestId:string}|{taskId:string},route:Route,outboxIds:ReadonlySet<string>,baseline?:Set<string>) {
    const add=this.db.prepare(`INSERT INTO channel_outbox(messageId,bindingId,requestId,subscriptionId,taskVersion,state)
      VALUES(?,?,?,?,?,'queued') ON CONFLICT(messageId) DO NOTHING`);
    let after:number|null=0;
    do {
      if(this.shutdown||this.changing||!this.binding(route.bindingId)||'subscriptionId' in route&&!this.subscription(route.subscriptionId))return;
      const page=this.app.listCommittedMessages(scope,after,outboxIds);
      for(const message of page.items)if(!baseline?.has(message.messageId))
        add.run(message.messageId,route.bindingId,'requestId' in route?route.requestId:null,
          'subscriptionId' in route?route.subscriptionId:null,'taskVersion' in message?message.taskVersion??null:null);
      after=page.after;
      await yieldTurn();
    } while(after!==null);
  }

  private message(row:Outbox):Committed|undefined {
    if(row.requestId)return this.app.readCommittedMessage(row.messageId,{requestId:row.requestId});
    const subscription=row.subscriptionId&&this.subscription(row.subscriptionId);
    if(subscription&&subscription.bindingId===row.bindingId&&row.taskVersion!==null)
      return this.app.readCommittedMessage(row.messageId,{taskId:subscription.taskId,taskVersion:row.taskVersion});
  }
  private async send(messageId:string) {
    const next=this.db.prepare("SELECT * FROM channel_outbox WHERE messageId=? AND state IN ('queued','direct_pending')");
    while(!this.shutdown&&!this.changing){
      const row=next.get(messageId) as Outbox|undefined;
      if(!row)return;
      const binding=this.binding(row.bindingId),message=binding&&(row.notice===null?this.message(row):{text:row.notice});
      const adapter=binding&&this.adapters.get(binding.adapterId);
      const subscription=row.subscriptionId?this.subscription(row.subscriptionId):undefined;
      const directAllowed=()=>row.directSourceRequestId==null||this.activeDirectSends.get(messageId)?.()===true;
      const origin=row.requestId??(subscription&&JSON.parse(subscription.requests)[0]);
      const group=origin?this.groupRoute(origin):undefined;
      if(binding&&group&&this.telegramSync.get(binding.id)!=='ready')return;
      if(!binding||!message||!directAllowed()||!this.groupAllowed(binding.id,group)){this.db.prepare("UPDATE channel_outbox SET state='revoked' WHERE messageId=?").run(messageId);return;}
      if(!adapter||this.paused.has(binding.adapterId))return;
      const text='text' in message?message.text:message.status==='failed'?'Homer 未能完成本次请求。':'Homer 已中断本次回复。';
      const attachments='parts' in message&&message.parts?message.parts:'attachments' in message?message.attachments??[]:[];
      const offset=text?1:0,count=offset+attachments.length,ref=attachments[row.nextPart-offset];
      let part:Part;
      try{
        if(row.nextPart===0&&text)part={kind:'text',text};
        else if(ref)part={kind:'attachment',...('path' in ref?this.app.readChannelFile(ref.path):this.app.readAttachment({messageId,...ref}))};
        else throw Error('channel_message_empty');
      }catch{this.db.prepare("UPDATE channel_outbox SET state='failed' WHERE messageId=?").run(messageId);return;}
      const attemptId=randomUUID();
      const receipts=JSON.parse(row.receipts) as unknown[];
      const attempt={attemptId,part:row.nextPart,...(ref?{attachment:ref}:{})};
      receipts.push({...attempt,state:'sending'});
      this.db.prepare("UPDATE channel_outbox SET state='sending',attemptId=?,receipts=? WHERE messageId=?")
        .run(attemptId,JSON.stringify(receipts),messageId);
      const {adapterId,accountKey,senderKey,conversationKey}=binding;
      const canSend=()=>!!this.binding(binding.id)&&
        (!row.subscriptionId||!!this.subscription(row.subscriptionId))&&this.groupAllowed(binding.id,group)&&
        directAllowed()&&(row.notice!==null||!!this.message(row));
      const result=await this.transport(adapter,{address:{adapterId,accountKey,senderKey,conversationKey},messageId,attemptId,part,canSend,
        ...(row.directSourceRequestId?{literalText:true}:{}),
        ...(binding.kind==='group'?{kind:binding.kind}:{}),...(group?{telegramGroup:group,...(!row.requestId?{telegramReply:false}:{})}:{})});
      receipts[receipts.length-1]={...attempt,state:result.state,
        ...(this.validKey(result.receipt)?{receipt:result.receipt}:{})};
      const step=row.nextPart+(result.state==='sent'?1:0);
      const state=result.state==='sent'&&step<count?'queued':result.state;
      this.db.prepare('UPDATE channel_outbox SET state=?,nextPart=?,receipts=? WHERE messageId=? AND attemptId=?')
        .run(state,step,JSON.stringify(receipts),messageId,attemptId);
    }
  }

  private async transport(adapter:ChannelAdapter,packet:ChannelPacket):Promise<TransportResult> {
    const signal=AbortSignal.any([this.abort.signal,AbortSignal.timeout(30_000)]);
    try {
      const result=await adapter.send(packet,signal);
      return ['sent','failed','unknown','revoked'].includes(result?.state)?result:{state:'unknown'};
    }catch{return {state:'unknown'};}
  }
}
