import {useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {Collapsible} from '@base-ui/react/collapsible';
import {Popover} from '@base-ui/react/popover';
import {ArrowLeft,ChevronDown,ChevronRight,CircleAlert,ExternalLink,Info,Plus} from 'lucide-react';
import wechatLogo from '../assets/branding/chat-apps/wechat.png';
import telegramLogo from '../assets/branding/chat-apps/telegram.svg';
import dingtalkLogo from '../assets/branding/chat-apps/dingtalk.png';
import type {DesktopChannel,DesktopChannelStart,DesktopChannelState} from '../src/desktop-channels';
import type {ChannelConnection,ChannelStatus} from '../src/channel-plugin';

type BindingInput={channel:DesktopChannel;key:string};
type Bridge={
  state:(refresh:boolean)=>Promise<DesktopChannelState>;
  health?:()=>Promise<ChannelConnection[]>;
  start:(input:DesktopChannelStart)=>Promise<string>;
  code:(input:{id:string;code:string})=>Promise<void>;
  confirm:(input:{id:string})=>Promise<void>;
  cancel:(input:{id:string})=>Promise<void>;
  remove:(input:BindingInput&{id:string;peerId?:string})=>Promise<void>;
  apply:()=>Promise<void>;
};
declare global{interface Window{homerDesktopChatApps?:Bridge;}}

const names={wechat:'微信',telegram:'Telegram',dingtalk:'钉钉'};
const logos={wechat:wechatLogo,telegram:telegramLogo,dingtalk:dingtalkLogo};
const tracksHealth=({adapterId}:ChannelConnection)=>adapterId==='wechat'||adapterId==='telegram'||adapterId==='dingtalk';
const connectionKey=({adapterId,accountKey}:ChannelConnection)=>adapterId+':'+accountKey;
// The Electron request can still be in flight when the panel unmounts.
let reading:Promise<unknown>|undefined;
const status={ready:'已连接',setup:'待发送首条消息',reauthorize:'需重新授权',offline:'暂时无法连接',checking:'等待连接'};
const phase={
  starting:'正在核验',scan:'等待扫码',scanned:'等待手机确认',code:'输入手机验证码',pair:'在 Bot 私聊里发起配对',
  confirm:'确认是你的私聊',applying:'正在应用连接变更',error:'操作未完成',
};
const authErrors:Record<string,string>={
  wechat_qr_expired:'二维码已过期。请生成新的二维码。',
  channel_auth_timeout:'授权已超时，请重新开始。',
  telegram_pair_conflict:'Bot 已设置 webhook 或正在由其他程序接收消息。请处理冲突后重试。',
  telegram_token_unchanged:'请输入同一个 Bot 的新 Token。',
  telegram_token_invalid:'Bot Token 格式不正确。请在 BotFather 中核对。',
  dingtalk_credentials_invalid:'请在钉钉开发者后台核对 AppKey 和 AppSecret。',
  dingtalk_secret_unchanged:'请输入同一个机器人的新 AppSecret。',
  dingtalk_stream_conflict:'机器人正在由其他程序接收消息。请停止旧连接后重试。',
  channel_binding_conflict:'这个账号已有绑定或绑定已变化，请返回列表核对。',
  channel_save_failed:'连接变更未保存，原配置已保留。可以重试。',
  channel_apply_failed:'已保存，连接尚未应用。请重试应用。',
  channel_wrong_account:'该凭据对应另一个 Bot。请核对当前绑定。',
  wechat_unbind_before_replacing_account:'扫码账号与原绑定不一致，请用原微信账号重新扫码。',
};

function BotGuide({telegram}:{telegram:boolean}){
  return <Collapsible.Root className="chat-apps-guide">
    <div className="chat-apps-actions">
      <a href={telegram?'https://t.me/BotFather':'https://open-dev.dingtalk.com/fe/app'} target="_blank" rel="noopener noreferrer">
        {telegram?'打开 @BotFather':'打开钉钉开发者后台'} <ExternalLink size={14} aria-hidden/>
      </a>
      <Collapsible.Trigger type="button" className="chat-apps-quiet" render={(props,{open})=>
        <button {...props}>{open?'收起帮助':'更多帮助'}<ChevronDown size={14} aria-hidden/></button>}/>
    </div>
    <Collapsible.Panel>
      {telegram?<ol>
        <li><strong>创建 Bot</strong>　在 Telegram 打开认证的 @BotFather，首次使用点「开始」，发送 <code>/newbot</code>。</li>
        <li><strong>设置名称和用户名</strong>　先发显示名称，再发未被占用的用户名。用户名用 5–32 个英文字母、数字或下划线，以 <code>bot</code> 结尾，例如 <code>my_homer_bot</code>。</li>
        <li><strong>复制 Token</strong>　从 BotFather 的回复中完整复制 HTTP API Token，粘贴到下方。</li>
      </ol>:<ol>
        <li><strong>创建应用</strong>　登录后选择组织，进入「应用开发 → 企业内部应用 → 钉钉应用」，点「创建应用」，填写名称和描述后保存。</li>
        <li><strong>启用机器人</strong>　在「添加应用能力」中添加「机器人」。在「应用能力 → 机器人」（或「机器人与消息推送」）开启配置，填写机器人名称和其他必填项，消息接收模式选 <strong>Stream</strong>，按提示保存或发布机器人。</li>
        <li><strong>申请发送权限</strong>　在「权限管理」搜索并申请「企业内机器人发送消息权限」，用于回复私聊。</li>
        <li><strong>发布应用</strong>　在「版本管理与发布」创建新版本，勾选机器人，将自己纳入可见范围。按组织要求完成审批，确认版本已发布。</li>
      </ol>}
    </Collapsible.Panel>
  </Collapsible.Root>;
}

export function DesktopChatApps(){
  const bridge=window.homerDesktopChatApps!;
  const [state,setState]=useState<DesktopChannelState>();
  const [selected,setSelected]=useState<BindingInput>();
  const [form,setForm]=useState<{channel:DesktopChannel;target?:string;peerKind?:DesktopChannelStart['peerKind']}>();
  const [remove,setRemove]=useState<string|true>();
  const [pending,setPending]=useState(false);
  const [notice,setNotice]=useState('');
  const [applying,setApplying]=useState(false);
  const [healthError,setHealthError]=useState(false);
  const alive=useRef(false),flowId=useRef<string|undefined>(undefined),request=useRef(0),mutating=useRef(false);
  const heading=useRef<HTMLHeadingElement>(null);
  const focusOrigin=useRef<{channel:DesktopChannel;key?:string}|undefined>(undefined);
  const id=useId();
  const entryId=(channel:DesktopChannel,key?:string)=>id+channel+(key===undefined?'':'-'+encodeURIComponent(key));
  const mounted=()=>alive.current;
  const busy=pending||applying||!!state?.busy;

  async function read(refresh:boolean){
    const id=++request.current;
    if(reading)await reading.catch(()=>{});
    if(!mounted()||id!==request.current)return;
    const response=Promise.resolve().then(()=>bridge.state(refresh));
    reading=response;
    try{
      const next=await response;
      if(!mounted()||id!==request.current)return;
      setState(next);
      setHealthError(false);
      if(!next.readError&&!next.busy)setApplying(false);
      if(next.busy&&next.flow&&!flowId.current)flowId.current=next.flow.id;
      if(!next.readError&&next.flow&&next.flow.id===flowId.current&&!next.result){
        const flow=next.flow;
        setForm(current=>current?.channel===flow.channel&&current.target===flow.target&&current.peerKind===flow.peerKind?current:
          {channel:flow.channel,target:flow.target,peerKind:flow.peerKind});
        setNotice('');
      }
      if(next.result&&!next.busy&&next.result.id===flowId.current){
        setApplying(false);if(next.result.applied){flowId.current=undefined;setForm(undefined);if(!next.result.local)setSelected(undefined);setNotice('连接变更已应用。');}
      }
      return next;
    }catch{
      if(mounted()&&id===request.current)setNotice('连接状态未能读取，请重新检查。');
    }finally{reading=undefined;}
  }

  useEffect(()=>{
    alive.current=true;
    void read(true);
    return ()=>{
      alive.current=false;
      request.current++;
      if(flowId.current)void bridge.cancel({id:flowId.current}).catch(()=>{});
    };
  },[bridge]);

  const flow=state?.flow;
  const addingBot=form&&!form.target&&!form.peerKind&&form.channel!=='wechat';
  const watching=!!state?.busy||!!form&&!!flow&&['starting','scan','scanned','pair','applying'].includes(flow.phase);
  const watchingOperation=watching||applying;
  useEffect(()=>{
    if(!watchingOperation||pending)return;
    let disposed=false,timer:ReturnType<typeof setTimeout>;
    const schedule=(delay:number)=>{
      clearTimeout(timer);
      if(!disposed&&!document.hidden)timer=setTimeout(tick,delay);
    };
    const tick=async()=>{
      if(document.hidden||mutating.current)return;
      const next=await read(false);
      if(disposed)return;
      if(!next?.busy&&next?.result?.id===flowId.current&&next?.result?.error){setApplying(false);return;}
      schedule(500);
    };
    const visibility=()=>schedule(0);
    schedule(500);
    document.addEventListener('visibilitychange',visibility);
    return ()=>{disposed=true;clearTimeout(timer);document.removeEventListener('visibilitychange',visibility);};
  },[watchingOperation,pending,bridge]);

  const hasHealth=!!state&&!state.readError&&!state.stopped&&state.bindings.some(tracksHealth);
  const checking=!!state?.bindings.some(row=>tracksHealth(row)&&row.state==='checking');
  useEffect(()=>{
    const health=bridge.health;
    if(!health||!hasHealth||watchingOperation||pending||form)return;
    let disposed=false,timer:ReturnType<typeof setTimeout>,visibilityEpoch=0,failures=0;
    const fastUntil=Date.now()+60_000;
    const schedule=(delay:number)=>{
      clearTimeout(timer);
      if(!disposed&&!document.hidden)timer=setTimeout(tick,delay);
    };
    const tick=async()=>{
      if(disposed||document.hidden||mutating.current)return;
      if(reading){schedule(2_000);return;}
      const id=request.current,epoch=visibilityEpoch;
      const current=()=>!disposed&&!document.hidden&&id===request.current&&epoch===visibilityEpoch;
      const response=Promise.resolve().then(health);
      reading=response;
      let delay=10_000;
      try{
        const connections=await response;
        if(!current())return;
        failures=0;
        setHealthError(false);
        const byKey=new Map(connections.map(connection=>[connectionKey(connection),connection]));
        setState(previous=>{
          if(!previous||!current())return previous;
          const bindings=previous.bindings.map(row=>{
            if(!tracksHealth(row)||previous.result?.saved&&previous.result.error&&previous.result.channel===row.adapterId)return row;
            const latest=byKey.get(connectionKey(row));
            const label=latest?.label??row.label,state=latest?.state??'checking';
            return row.label===label&&row.state===state?row:{...row,label,state};
          });
          return bindings.some((row,index)=>row!==previous.bindings[index])?{...previous,bindings}:previous;
        });
        if(Date.now()<fastUntil&&connections.some(row=>tracksHealth(row)&&row.state==='checking'))delay=2_000;
      }catch{
        if(!current())return;
        setHealthError(true);
        delay=Math.min(++failures*10_000,30_000);
      }finally{
        reading=undefined;
        if(current())schedule(delay);
        else if(!disposed&&!document.hidden&&epoch===visibilityEpoch)schedule(2_000);
      }
    };
    const visibility=()=>{visibilityEpoch++;schedule(0);};
    schedule(checking?2_000:10_000);
    document.addEventListener('visibilitychange',visibility);
    return ()=>{disposed=true;clearTimeout(timer);document.removeEventListener('visibilitychange',visibility);};
  },[hasHealth,watchingOperation,pending,form,bridge]);

  useEffect(()=>{if(selected||form)heading.current?.focus();},[selected,form]);

  useEffect(()=>{
    const origin=focusOrigin.current;
    if(selected||form||!origin)return;
    if(busy)return;
    focusOrigin.current=undefined;
    const entry=document.getElementById(entryId(origin.channel,origin.key)) as HTMLButtonElement|null;
    const add=document.getElementById(entryId(origin.channel)) as HTMLButtonElement|null;
    (entry&&!entry.disabled?entry:add&&!add.disabled?add:heading.current)?.focus();
  },[selected,form,busy,id]);

  async function act(run:()=>Promise<unknown>,failure='操作未能完成，请重新检查后重试。'){
    if(mutating.current)return;
    mutating.current=true;
    request.current++;
    setPending(true);
    setNotice('');
    try{
      if(reading)await reading.catch(()=>{});
      if(!mounted())return;
      await run();
      if(mounted())await read(false);
    }
    catch{if(mounted()){setNotice(failure);await read(false);}}
    finally{mutating.current=false;if(mounted())setPending(false);}
  }

  function begin(channel:DesktopChannel,target?:string,token?:string,credentials?:DesktopChannelStart['credentials'],peerKind?:DesktopChannelStart['peerKind']){
    return act(async()=>{
      if(flowId.current){await bridge.cancel({id:flowId.current});flowId.current=undefined;}
      const id=crypto.randomUUID();flowId.current=id;
      await bridge.start({id,channel,target,token,peerKind,...(credentials?{credentials}:{})});
      if(!mounted()){await bridge.cancel({id});return;}
      flowId.current=id;
      setForm({channel,target,peerKind});
    });
  }

  function back(){
    if(form){
      setForm(undefined);
      if(flowId.current){
        const id=flowId.current;
        flowId.current=undefined;
        void act(()=>bridge.cancel({id}));
      }
    }else{setSelected(undefined);setRemove(undefined);}
  }

  function secret(event:FormEvent<HTMLFormElement>,name:string){
    event.preventDefault();
    const value=String(new FormData(event.currentTarget).get(name)??'').trim();
    event.currentTarget.reset();
    return value;
  }

  const rows=(channel:DesktopChannel)=>(state?.bindings??[]).filter(row=>row.adapterId===channel);
  const row=selected&&rows(selected.channel).find(binding=>binding.accountKey===selected.key);
  const telegramInvite=form?.peerKind==='direct'&&form.channel==='telegram'&&row&&row.label!==row.accountKey&&
    /^[a-zA-Z0-9_]{5,32}$/.test(row.label)&&flow?.command?.startsWith('/start ')
    ?`https://t.me/${row.label}?start=${encodeURIComponent(flow.command.slice(7))}`:undefined;
  const label=(channel:DesktopChannel,binding:ChannelStatus)=>channel==='telegram'&&binding.label!==binding.accountKey?'@'+binding.label:binding.label;
  const pill=(binding:ChannelStatus)=>{
    const unconfirmed=state?.readError||healthError&&tracksHealth(binding);
    return <span className="chat-apps-status" data-state={unconfirmed?'offline':binding.state}>{unconfirmed?'状态未确认':status[binding.state]}</span>;
  };

  return <div className="chat-apps" aria-busy={busy}>
    <header className={row||form?'chat-apps-detail-heading':'chat-apps-heading'}>
      {(row||form)&&<button className="chat-apps-quiet chat-apps-back" type="button" onClick={back} disabled={busy}><ArrowLeft size={16} aria-hidden/>返回聊天应用</button>}
      <h2 ref={heading} tabIndex={-1}>{form?form.peerKind==='group'?'授权钉钉群':form.peerKind==='direct'?'邀请私聊':form.target?'重新授权 '+names[form.channel]:form.channel==='wechat'?'绑定微信':form.channel==='dingtalk'?'添加钉钉机器人':'添加 Telegram Bot':row?'绑定详情':'连接聊天应用'}</h2>
      {!form&&!row&&<button className="chat-apps-quiet" type="button" disabled={busy} onClick={()=>{setNotice('');void read(true);}}>重新检查</button>}
    </header>
    {notice&&<p role="alert">{notice}</p>}
      {state?.stopped&&<p role="status">运行服务未连接，请重新检查。</p>}
      {(state?.busy||applying)&&<div className="chat-apps-banner" role="status"><span>正在应用连接变更，等待旧连接和发送结束…</span></div>}
      {state?.result?.error&&!state.busy&&<div className="chat-apps-banner" role="alert">
        <span>{state.result.saved?'已保存，连接尚未应用。该渠道暂时停止收发。':'连接变更未保存，原配置已保留。'}</span>
        <div className="chat-apps-actions">
          {!state.result.saved&&<button type="button" disabled={busy} onClick={()=>void act(()=>bridge.cancel({id:state.result!.id}))}>取消此次变更</button>}
          <button className="primary-button" type="button" disabled={busy} onClick={()=>void act(async()=>{
            flowId.current=state.result!.id;setApplying(true);await bridge.apply();
          })}>重试应用</button>
        </div>
      </div>}
    {form?<section className="chat-apps-card" aria-live="polite">
      {flow&&<h3>{flow.phase==='pair'&&addingBot&&form.channel==='dingtalk'?'在钉钉机器人私聊里发起配对':phase[flow.phase]}</h3>}
      {!flow&&addingBot&&<BotGuide telegram={form.channel==='telegram'}/>}
      {!flow&&!form.peerKind&&form.channel==='telegram'&&<form onSubmit={event=>void begin(form.channel,form.target,secret(event,'token'))}>
        {form.target?<p>请输入同一 Bot 的新 Token。</p>:<>
          <h3>填写 Bot Token</h3>
          <p>请使用荷马专用的 Bot，避免与其他程序同时收消息。</p>
        </>}
        <label>Bot Token<input name="token" type="password" autoComplete="off" maxLength={146} required disabled={busy}/></label>
        {!form.target&&<p>请勿在聊天或截图中分享 Token。验证后还需与要绑定的 Bot 私聊配对。</p>}
        <button className="primary-button" disabled={busy}>验证 Bot</button>
      </form>}
      {!flow&&!form.peerKind&&form.channel==='dingtalk'&&<form onSubmit={event=>{
        event.preventDefault();
        const data=new FormData(event.currentTarget);
        const credentials={appKey:String(data.get('appKey')??'').trim(),appSecret:String(data.get('appSecret')??'').trim()};
        event.currentTarget.reset();
        void begin('dingtalk',form.target,undefined,credentials);
      }}>
        {form.target?<p>请输入同一应用的 AppKey 和新 AppSecret。</p>:<>
          <h3>填写应用凭据</h3>
          <p>请使用组织已批准、专供荷马使用的 Stream 机器人。群自定义 Webhook 机器人不适用。在同一应用的「凭证与基础信息」或「应用信息」中复制以下两项。</p>
        </>}
        <div className="chat-apps-credentials">
          <label>Client ID（AppKey）<input name="appKey" type="password" autoComplete="off" maxLength={104} required disabled={busy}/></label>
          <label>Client Secret（AppSecret）<input name="appSecret" type="password" autoComplete="off" maxLength={200} required disabled={busy}/></label>
        </div>
        {!form.target&&<p>请勿在聊天或截图中分享密钥。验证后还需在机器人私聊中配对。</p>}
        <button className="primary-button" disabled={busy}>验证机器人</button>
      </form>}
      {!flow&&!form.peerKind&&form.channel==='wechat'&&<button type="button" onClick={()=>void begin(form.channel,form.target)} disabled={busy}>生成二维码</button>}
      {flow?.qr&&['scan','scanned','code'].includes(flow.phase)&&<div className="chat-apps-qr">
        <img src={flow.qr} width={180} height={180} alt="微信扫码授权二维码"/>
        <p>{flow.phase==='scan'?'用要绑定的微信账号扫码。':'请在手机微信中完成授权。'}</p>
      </div>}
      {flow?.phase==='code'&&<form onSubmit={event=>{const code=secret(event,'code');void act(()=>bridge.code({id:flow.id,code}),'验证码格式不正确，请重新输入。');}}>
        <label>验证码<input name="code" inputMode="numeric" autoComplete="off" pattern="[0-9]{4,12}" maxLength={12} required disabled={busy}/></label>
        <button className="primary-button" disabled={busy}>确认验证码</button>
      </form>}
      {flow?.phase==='pair'&&<>
        {addingBot?<p>{form.channel==='dingtalk'?'在钉钉搜索机器人名称，打开单聊，发送下方完整指令。':'点 BotFather 回复中的链接，或搜索用户名，打开要绑定的 Bot 私聊。按提示点「开始」，将下方完整指令发给它，别发给 BotFather。'}</p>:
          <p>{form.peerKind==='group'?'先添加机器人，再由原绑定员工在钉钉群里 @机器人 并发送下方指令。':'请在这个机器人的私聊中发送下方一次性指令。'}</p>}
        <code className="chat-apps-command">{flow.command}</code>
        {addingBot&&<p>指令仅供本人使用，请勿转发或发到群里。从开始验证起，请在 5 分钟内返回荷马确认绑定。</p>}
        {telegramInvite&&<p>也可将此链接发给受邀者 <a href={telegramInvite} target="_blank" rel="noopener noreferrer">打开 Bot 并配对</a></p>}
      </>}
      {flow?.phase==='confirm'&&<>
        <p>{form.peerKind?'核对邀请对象。所有入口共用 Homer 的历史和事项，群回复对群成员可见。':flow.target?'确认继续使用这个机器人的原私聊。':'请确认刚才是你本人在该机器人私聊中发送了配对指令。绑定后，这个入口与桌面共用荷马的历史和事项。'}</p>
        <dl><dt>{form.channel==='telegram'?'Bot':form.peerKind?'机器人':'绑定编号'}</dt><dd>{flow.label}</dd><dt>{form.peerKind==='group'?'群聊':'私聊'}</dt><dd>{flow.peer}</dd></dl>
        <button className="primary-button" type="button" disabled={busy} onClick={()=>void act(async()=>{
          setApplying(true);await bridge.confirm({id:flow.id});setForm(undefined);if(!form.peerKind)setSelected(undefined);
        })}>确认并绑定</button>
      </>}
      {flow?.phase==='error'&&!state?.result?.error&&<>
        <p role="alert">{authErrors[flow.error??'']??'未能完成授权，请核对凭据和网络后重试。'}</p>
        <button type="button" disabled={busy} onClick={()=>form.peerKind?void begin(form.channel,form.target,undefined,undefined,form.peerKind):form.channel==='wechat'?void begin(form.channel,form.target):
          void act(async()=>{await bridge.cancel({id:flow.id});flowId.current=undefined;})}>
          {form.peerKind?'生成新指令':form.channel==='wechat'?'生成新二维码':form.channel==='dingtalk'?'重新输入凭据':'重新输入 Token'}
        </button>
      </>}
      <button className="chat-apps-quiet" type="button" disabled={busy} onClick={back}>取消</button>
      {!flow&&addingBot&&<Collapsible.Root className="chat-apps-faq">
        <Collapsible.Trigger type="button" className="chat-apps-quiet">
          <ChevronRight size={14} aria-hidden/>{form.channel==='telegram'?'验证时提示 Bot 冲突？':'没有创建权限，或搜不到机器人？'}
        </Collapsible.Trigger>
        <Collapsible.Panel><p>{form.channel==='telegram'?'如果 Bot 已设置 Webhook 或有其他程序在接收消息，建议为荷马另建一个 Bot。':'请联系组织管理员协助创建或授权。确认应用已发布、你在可见范围内，再切到对应组织搜索机器人名称。'}</p></Collapsible.Panel>
      </Collapsible.Root>}
    </section>:row&&selected?<div>
      <section className="chat-apps-card">
        <h3>{names[selected.channel]}@{row.label}</h3>
        <p>{pill(row)} 私聊入口</p>
        {row.state==='setup'&&<p>请先在该微信的 ClawBot 私聊里发一条消息。</p>}
        <div className="chat-apps-actions">

            {(row.state==='reauthorize'||selected.channel==='dingtalk')&&<button className="primary-button" type="button" disabled={busy||state?.stopped} onClick={()=>
              selected.channel==='wechat'?void begin('wechat',selected.key):setForm({channel:selected.channel,target:selected.key})
            }>重新授权</button>}
            <button className="chat-apps-danger" type="button" disabled={busy||state?.stopped} onClick={()=>setRemove(true)}>解除绑定</button>

        </div>
      </section>
      <section className="chat-apps-card">
        <h3>发送情况</h3>
        {state?.readError||state?.stopped?<p>暂时无法确认发送情况。</p>:row.failed||row.unknown?<>
          <p>{row.failed} 条发送失败。消息仍可在荷马会话中查看。</p>
          <p>{row.unknown} 条结果待确认。请先到原聊天核对。</p>
        </>:<p>目前没有发送失败或结果待确认的消息。</p>}
      </section>
      {selected.channel!=='wechat'&&<section className="chat-apps-card">
        <h3>其他授权入口</h3>
        <div className="chat-apps-actions">
          <button type="button" disabled={busy||state?.stopped||row.state!=='ready'} onClick={()=>
            void begin(selected.channel,selected.key,undefined,undefined,'direct')}>邀请私聊</button>
          {selected.channel==='dingtalk'&&<button type="button" disabled={busy||state?.stopped||row.state!=='ready'} onClick={()=>
            void begin(selected.channel,selected.key,undefined,undefined,'group')}>授权群聊</button>}
        </div>
        {(state?.peers??[]).filter(peer=>peer.channel===selected.channel&&peer.key===selected.key).map(peer=>
          <div className="chat-apps-actions" key={peer.id}>
            <span>{peer.kind==='group'?'群聊':'私聊'} {peer.label&&peer.label+' · '}ID {peer.address}</span>
            <button type="button" disabled={busy||state?.stopped} onClick={()=>setRemove(peer.id)}>移除授权</button>
          </div>)}
      </section>}
      {remove&&<section className="chat-apps-card">
        <h3>{remove===true?'解除这个绑定？':'移除此入口的授权？'}</h3>
        <p>{remove===true?'这个机器人及其授权入口将停止收发。历史记录会保留。':'此入口将停止收发，其他入口和历史记录会保留。'}</p>
        <div className="chat-apps-actions">
          <button type="button" onClick={()=>setRemove(undefined)} disabled={busy}>取消</button>
          <button className="chat-apps-danger" type="button" disabled={busy} onClick={()=>{
            // Keep focus inside the dialog when the confirmation button disappears.
            heading.current?.focus();
            void act(async()=>{
              const id=crypto.randomUUID();flowId.current=id;setApplying(true);await bridge.remove({...selected,id,...(typeof remove==='string'?{peerId:remove}:{})});setRemove(undefined);if(remove===true)setSelected(undefined);
            });
          }}>确认解绑</button>
        </div>
      </section>}
    </div>:<>
      <p>连接聊天应用，就能在微信、Telegram 或钉钉里和荷马对话。</p>
      {state?.readError&&<p role="status">连接状态未确认，请重新检查。</p>}

      {(['wechat','telegram','dingtalk'] as const).map(channel=>{
        const bindings=rows(channel);
        return <section className="chat-apps-group" key={channel}>
          <header className="chat-apps-heading chat-apps-group-heading">
            <h3><img className="chat-apps-logo" src={logos[channel]} alt="" width={18} height={18}/>{names[channel]}</h3>
            <button className="chat-apps-add" id={entryId(channel)} type="button" aria-label={'添加'+names[channel]} title={'添加'+names[channel]}
              disabled={busy||!state||state.stopped||!!state.result?.error} onClick={()=>{
                focusOrigin.current={channel};
                if(channel==='wechat')void begin(channel);
                else setForm({channel});
              }}><Plus size={16} aria-hidden/>添加</button>
          </header>
          {channel==='telegram'&&<p>
            Telegram Bot 可加入群聊，成员可随时 @ 它（需关闭群隐私模式）{' '}
            <Popover.Root>
              <Popover.Trigger className="chat-apps-help" aria-label="如何关闭 Telegram 群隐私模式"><CircleAlert size={16} aria-hidden="true"/></Popover.Trigger>
              <Popover.Portal>
                <Popover.Positioner side="bottom" align="end" sideOffset={4} collisionPadding={12} className="chat-apps-privacy-positioner">
                  <Popover.Popup className="chat-apps-privacy-tip">
                    <Popover.Title>关闭群隐私模式</Popover.Title>
                    <ol>
                      <li><a href="https://t.me/BotFather?startapp" target="_blank" rel="noopener noreferrer">打开 BotFather 小程序</a>，选中 Bot，在设置里关闭群隐私模式。</li>
                      <li>用绑定荷马的 Telegram 账号加群。已入群的 Bot 需先移出再加回。</li>
                    </ol>
                    <p>也可在 BotFather 私聊发送 <code>/setprivacy</code>，选中 Bot 后点 <strong>Disable</strong>。</p>
                    <p>关闭后，Bot 会收到普通群消息。启用群聊背景时，这些消息可用作上下文。</p>
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>
          </p>}
          <div className="chat-apps-list">
            {bindings.map(binding=>{
              const target={channel,key:binding.accountKey};
              return <button className="settings-row chat-apps-row" id={entryId(channel,binding.accountKey)} key={binding.accountKey} type="button"
                disabled={busy} onClick={()=>{focusOrigin.current=target;setSelected(target);}}>
                <span className="settings-row-label"><strong>{label(channel,binding)}</strong><small>{binding.failed||binding.unknown?binding.failed+' 条发送失败 · '+binding.unknown+' 条结果待确认':'私聊入口'}</small></span>
                {pill(binding)}<ChevronRight size={16} aria-hidden/>
              </button>;
            })}
            {!bindings.length&&<p className="chat-apps-empty">{!state?'正在读取连接…':state.readError?'绑定状态未确认。':'尚未添加绑定。'}</p>}
          </div>
        </section>;
      })}
      <p className="chat-apps-note"><Info size={16}/>普通回复回到发起消息的入口。后台通知和附件发往该事项当前订阅的入口。</p>
    </>}
  </div>;
}
