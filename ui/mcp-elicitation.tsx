import {useLayoutEffect,useRef,useState} from 'react';
import {elicitationContent,type McpElicitation,type McpElicitationInput,type ElicitationValue} from '../src/mcp-elicitation';
import {ElicitationForm} from './vendor/assistant-ui/elicitation-form';

declare global {
  interface Window {
    homerElicitationLink?: {
      confirm(ticket:string,address:string):Promise<boolean>;
      open(ticket:string,address:string):Promise<boolean>;
    };
  }
}

function mobileLink(action:'confirm'|'open', ticket:string, address?:string) {
  return new Promise<boolean>((resolve,reject)=>{
    const finish=()=>{
      clearTimeout(timeout);
      window.removeEventListener('homer-elicitation-link',receive);
    };
    const receive=(event:Event)=>{
      const result=(event as CustomEvent).detail;
      if(result?.action!==action||result?.ticket!==ticket||typeof result.value!=='boolean')return;
      finish();
      resolve(result.value);
    };
    const timeout=setTimeout(()=>{finish();reject(Error('interaction_browser_result_unknown'));},action==='confirm'?180000:15000);
    window.addEventListener('homer-elicitation-link',receive);
    window.ReactNativeWebView!.postMessage(JSON.stringify({type:'elicitation-link',nonce:window.__homerMobileNonce,action,ticket,address}));
  });
}

function FormFields({form,values,change,disabled}:{
  form:Extract<McpElicitation,{mode:'form'}>;
  values:Record<string,ElicitationValue>;
  change(name:string,value?:ElicitationValue):void;
  disabled:boolean;
}) {
  return <fieldset className="mcp-form-fields" disabled={disabled}>
    {form.fields.map(field=>{
      const {name,label,required,type,options,description}=field;
      const value=Object.hasOwn(values,name)?values[name]:undefined;
      const heading=<>{label}{required?' *':''}</>;
      if(type==='array'){
        const selected=Array.isArray(value)?value:[];
        return <fieldset className="mcp-form-choices" key={name}>
          <legend>{heading}</legend>
          {description&&<small>{description}</small>}
          {options?.map(option=><label key={option.value}>
            <input type="checkbox" checked={selected.includes(option.value)} onChange={event=>change(name,event.currentTarget.checked
              ? [...selected,option.value]:selected.filter(entry=>entry!==option.value))}/>
            {option.label}
          </label>)}
          {value===undefined?(field.min??0)===0&&<button type="button" onClick={()=>change(name,[])}>空选择</button>
            :!required&&<button type="button" onClick={()=>change(name)}>省略此项</button>}
        </fieldset>;
      }
      const numeric=type==='number'||type==='integer';
      const selection=type==='boolean'?(value===undefined?'':value?'yes':'no'):String((options?.findIndex(option=>option.value===value)??-1)+1);
      return <div className="mcp-form-field" key={name}>
        <label>
          <span>{heading}</span>
          {description&&<small>{description}</small>}
          {type==='boolean'||options?<select value={selection} aria-required={required} onChange={event=>{
            const selected=event.currentTarget.value;
            change(name,type==='boolean'?(selected?selected==='yes':undefined):options?.[Number(selected)-1]?.value);
          }}>
            <option value={type==='boolean'?'':'0'}>未填写</option>
            {type==='boolean'?<><option value="yes">是</option><option value="no">否</option></>:
              options?.map((option,index)=><option key={option.value} value={index+1}>{option.label}</option>)}
          </select>:<input type={numeric?'number':field.format==='email'?'email':field.format==='date'?'date':field.format==='uri'?'url':'text'}
            value={String(value??'')} aria-required={required} min={numeric?field.min:undefined} max={numeric?field.max:undefined}
            step={numeric?(type==='number'?'any':1):undefined} placeholder={field.format==='date-time'?'2026-11-27T09:00:00+08:00':undefined}
            onChange={event=>change(name,numeric?(Number.isFinite(event.currentTarget.valueAsNumber)?event.currentTarget.valueAsNumber:undefined):event.currentTarget.value)}/>}
        </label>
        {!required&&value!==undefined&&type==='string'&&!options&&<button type="button" onClick={()=>change(name)}>省略此项</button>}
      </div>;
    })}
  </fieldset>;
}

export function McpElicitationCard({id,form,workTitle,claimed,verified,isCurrent,respond,onReceipt}:{
  id:string;form:McpElicitation;workTitle?:string;claimed?:true;verified:boolean;isCurrent():boolean;respond(input:McpElicitationInput):Promise<unknown>;
  onReceipt(message:string):void;
}) {
  const [values,setValues]=useState<Record<string,ElicitationValue>>(()=>form.mode==='form'
    ? Object.fromEntries(form.fields.flatMap(field=>field.initial===undefined?[]:[[field.name,field.initial]])): {});
  const [busy,setBusy]=useState(false),[uncertain,setUncertain]=useState(false),[notice,setNotice]=useState('');
  const owner=useRef({live:false,verified,busy:false});
  useLayoutEffect(()=>{owner.current.live=true;return()=>{owner.current.live=false;};},[id]);
  useLayoutEffect(()=>{owner.current.verified=verified;},[verified]);
  function change(name:string,value?:ElicitationValue){
    setValues(old=>{
      const next={...old};
      if(value===undefined)delete next[name];
      else Object.defineProperty(next,name,{value,enumerable:true,configurable:true});
      return next;
    });
  }
  const mobile=!!window.ReactNativeWebView&&!!window.__homerMobileNonce;
  const browser=window.homerElicitationLink;
  const browserAvailable=!!browser||mobile;
  async function decide(action:'accept'|'decline'|'cancel'){
    const current=owner.current;
    if(!current.live||!current.verified||current.busy||((claimed||uncertain)&&action!=='cancel'))return;
    current.busy=true;setBusy(true);setNotice('');
    let mayHaveOpened=false;
    try{
      if(action!=='accept')await respond({action});
      else if(form.mode==='form'){
        let content;
        try{content=elicitationContent(form,values);}
        catch{setNotice('请检查必填项、格式和取值范围。');return;}
        await respond({action,content});
      }else{
        if(!browserAvailable)return;
        const ticket=crypto.randomUUID();
        const confirmed=await (browser?browser.confirm(ticket,form.url):mobileLink('confirm',ticket,form.url));
        if(!confirmed||!current.live||!current.verified)return;
        // The original callback is checked after the system confirmation. Only one
        // deciding device can claim the browser opening while the request is live.
        await respond({action:'claim',ticket});
        if(!isCurrent())return;
        if(!current.live||!current.verified){await respond({action:'failed',ticket});return;}
        mayHaveOpened=true;
        const opened=await (browser?browser.open(ticket,form.url):mobileLink('open',ticket,form.url));
        await respond({action:opened?'opened':'failed',ticket});
        if(!opened){mayHaveOpened=false;setNotice('系统浏览器未能打开，可再次选择。');return;}
      }
      onReceipt(action==='decline'?'已提交拒绝。':action==='cancel'?'已提交取消请求。':form.mode==='url'?'已提交打开决定，后续请在系统浏览器完成。':'已提交表单。');
    }catch(error){
      const code=error instanceof Error?error.message:'';
      if(mayHaveOpened){setUncertain(true);onReceipt('浏览器打开或决定回传结果未确认。');}
      else setNotice(code==='interaction_elicitation_claimed'?'已有设备取得本次打开权限。'
        :code==='interaction_not_live'?'原请求已失效。':'本次决定未确认，请核对原请求。');
    }finally{
      current.busy=false;
      if(current.live)setBusy(false);
    }
  }
  const disabled=!verified||busy;
  const openingUnconfirmed=claimed||uncertain;
  return <section id={'task-interaction-'+id} className="interaction-question mcp-elicitation" tabIndex={-1} aria-busy={busy}>
    {workTitle&&<p className="secondary">来源 · {workTitle}</p>}
    <ElicitationForm server={form.server} message={form.message} fields={[]} state="request"
      body={form.mode==='form'?<FormFields form={form} values={values} change={change} disabled={disabled}/>
        :<div className="mcp-link-address"><p>目标域名 {form.host}</p><code>{form.url}</code>
          {openingUnconfirmed&&<p role="status">取消请求只会结束 MCP 等待。已发出的打开操作仍可能启动系统浏览器。</p>}
          {!openingUnconfirmed&&!browserAvailable&&<p>请在支持系统浏览器打开的荷马桌面或手机端处理。</p>}</div>}
      acceptLabel={form.mode==='url'?'打开系统浏览器':'提交表单'}
      disableActions={disabled} submitDisabled={openingUnconfirmed||form.mode==='url'&&!browserAvailable}
      cancel={<button type="button" disabled={disabled} onClick={()=>void decide('cancel')}>取消请求</button>}
      onDecline={openingUnconfirmed?undefined:()=>void decide('decline')} onAccept={()=>void decide('accept')}/>
    {notice&&<p role="status">{notice}</p>}
  </section>;
}
