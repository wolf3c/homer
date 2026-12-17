// Internal product defaults shared by the main Agent, Workers and presentation.
// Store only the environment variable name for a key, never a credential value.
// Explicit local configuration and HOMER_* overrides are resolved in config.ts.
// Fixed native protocol accepts a non-empty advertised effort string.
export type ReasoningEffort = string;
export const validReasoningEffort=(value:unknown):value is string=>typeof value==='string'&&/^[\x21-\x7e]{1,64}$/.test(value);
export type ModelRole = "main" | "worker";
export type ChatGPTModelConfig={model:string;effort:ReasoningEffort;serviceTier:string|null};
export const auxiliaryDefaults={
  extract:{model:'gpt-6-luna',effort:'low'},
  consolidate:{model:'gpt-6.1-terra',effort:'medium'},
  review:{model:'gpt-6-luna',effort:'low'},
} as const;
export const customUses=['main','worker','extract','consolidate','review'] as const;
export type CustomUse=typeof customUses[number];
// A missing native auxiliary effort must not prevent saving the only available model.
export function customChoices<T>(available:T[],fixed:string|undefined,supports:(entry:T,effort:string)=>boolean){
  const matching=fixed?available.filter(entry=>supports(entry,fixed)):available;
  return matching.length?matching:available;
}
export type ServiceBatch={available:string[];compatible:string[];engine:string;catalog:string};
export type CustomSelection={batch?:ServiceBatch;model:string;effort:string;url:string;version:string;savedAt:number;disabled?:true;unavailable?:true};
export type CustomRows=Partial<Record<CustomUse,CustomSelection>>;
export function customModelUrl(input:string){
  if(typeof input!=='string'||!/^https?:\/\/[^/]/i.test(input)||/[\x00-\x20\x7f]/.test(input)||input.length>2048||/[?#\\]/.test(input))throw Error('custom_address_invalid');
  const url=new URL(input);
  if(url.username||url.password)throw Error('custom_address_invalid');
  if(url.href.length>2048)throw Error('custom_address_invalid');
  return url.href.replace(/\/+$/,'');
}
export type ModelRowEdit={role:ModelRole;selection:ChatGPTModelConfig|null};
export type ChatGPTModelOverrides=Partial<Record<ModelRole,ChatGPTModelConfig>>;
export type ChatGPTModelApplication={revision:number;changes:Partial<Record<ModelRole,ChatGPTModelConfig|null>>};
const modelRoles=['main','worker'] as const;
export const CHATGPT_MODEL_DEFAULTS:Readonly<Record<ModelRole,Readonly<ChatGPTModelConfig>>>=Object.freeze({
  main:Object.freeze({model:'gpt-6.1-terra',effort:'medium',serviceTier:null}),
  worker:Object.freeze({model:'gpt-6.1-sol',effort:'high',serviceTier:null}),
});
export type NativeModel={isDefault?:boolean;model:string;displayName:string;defaultReasoningEffort:string;supportedReasoningEfforts:{reasoningEffort:string}[];serviceTiers:{id:string;name:string}[]};
export type NativeModelSettings={customStale?:boolean;customExpired?:boolean;custom?:CustomRows;current:ChatGPTModelOverrides;defaults:ChatGPTModelOverrides;models?:NativeModel[];inherited?:Record<ModelRole,boolean>;unavailable?:ModelRole[];revision?:number;error?:string};
export const CHATGPT_MODEL_ERRORS:Record<string,string>={
  custom_legacy_queued:'旧版配置仍有未启动的派工，暂不能安全重启。未保存，已保留原派工。',
  custom_switch_busy:'仍有工作或操作结果待确认，暂不能安全重启。未保存，已保留原配置。',
  custom_storage_failed:'无法从安全存储读取密钥，原设置已保留。请检查后重试。',
  custom_model_pending:'正在检测或保存，请等待当前操作结束。',
  chatgpt_model_config_invalid:'模型参数无效，请重新选择。',
  chatgpt_model_selection_unavailable:'所选模型、思考深度或速度已不可用，请重新选择。',
  chatgpt_model_save_failed:'模型设置未能保存，原设置已保留，请检查磁盘后重试。',
  chatgpt_model_source_changed:'模型来源已变化，请重新打开账号设置。',
  native_models_unconfirmed:'模型列表暂时无法确认，请重试。',
  native_account_not_connected:'ChatGPT 登录状态未确认，请重新检查登录。',
  chatgpt_model_apply_unconfirmed:'模型设置保存结果未确认，请重试。',
};
export const chatgptModelError=(message:unknown)=>Object.keys(CHATGPT_MODEL_ERRORS).find(code=>typeof message==='string'&&(message===code||message.endsWith(': '+code)))??'chatgpt_model_apply_unconfirmed';

function chatgptModelOverrides(value:unknown):ChatGPTModelOverrides{
  if(value!==undefined&&(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).some(key=>key!=='main'&&key!=='worker')))throw Error('chatgpt_model_config_invalid');
  const result:ChatGPTModelOverrides={};
  for(const role of modelRoles){
    const selected=(value as ChatGPTModelOverrides|undefined)?.[role];
    if(selected===undefined)continue;
    if(!selected||typeof selected!=='object'||Array.isArray(selected)||Object.keys(selected).length!==3||Object.keys(selected).some(key=>!['model','effort','serviceTier'].includes(key))||
       typeof selected.model!=='string'||! /^[\x21-\x7e]{1,200}$/.test(selected.model)||!validReasoningEffort(selected.effort)||selected.serviceTier!==null&&!validReasoningEffort(selected.serviceTier))throw Error('chatgpt_model_config_invalid');
    result[role]={model:selected.model,effort:selected.effort,serviceTier:selected.serviceTier};
  }
  return result;
}

export function chatgptModelConfig(value:unknown=undefined):Record<ModelRole,ChatGPTModelConfig>{
  return {main:{...CHATGPT_MODEL_DEFAULTS.main},worker:{...CHATGPT_MODEL_DEFAULTS.worker},...chatgptModelOverrides(value)};
}

export function modelRowEdit(value:unknown):ModelRowEdit|undefined {
  if(!value||typeof value!=='object'||!('role' in value))return;
  if(Object.keys(value).length!==2||(value.role!=='main'&&value.role!=='worker')||!('selection' in value)||value.selection===undefined)throw Error('chatgpt_model_config_invalid');
  return {role:value.role,selection:value.selection===null?null:chatgptModelConfig({[value.role]:value.selection})[value.role]};
}

export function chatgptModelApplication(value:unknown):ChatGPTModelApplication|undefined{
  if(!value||typeof value!=='object'||!('revision' in value))return;
  const {revision,changes}=value as ChatGPTModelApplication;
  if(Object.keys(value).length!==2||!Number.isSafeInteger(revision)||revision<0||!changes||typeof changes!=='object'||Array.isArray(changes))throw Error('chatgpt_model_config_invalid');
  return {revision,changes:Object.fromEntries(Object.entries(changes).map(([role,selection])=>{
    const edit=modelRowEdit({role,selection})!;
    return [edit.role,edit.selection];
  }))};
}

function supportsEffort(model:NativeModel,effort:string){
  return model.supportedReasoningEfforts.length
    ?model.supportedReasoningEfforts.some(option=>option.reasoningEffort===effort)
    :model.defaultReasoningEffort===effort;
}
export function supportsChatGPTModel(selected:ChatGPTModelConfig,models:NativeModel[]){
  const model=models.find(entry=>entry.model===selected.model);
  return !!model&&supportsEffort(model,selected.effort)&&
    (selected.serviceTier===null||model.serviceTiers.some(tier=>tier.id===selected.serviceTier));
}

export function resolveChatGPTModels(overrides:ChatGPTModelOverrides|undefined,models:NativeModel[]|undefined):NativeModelSettings{
  const defaults:ChatGPTModelOverrides={},current=chatgptModelOverrides(overrides),unavailable:ModelRole[]=[];
  const inherited={main:!overrides?.main,worker:!overrides?.worker};
  const recommended=models?.find(model=>model.isDefault)??models?.[0];
  for(const role of modelRoles){
    const preset=CHATGPT_MODEL_DEFAULTS[role];
    const model=models?.find(entry=>entry.model===preset.model)??recommended;
    if(model){
      const effort=supportsEffort(model,preset.effort)?preset.effort:model.defaultReasoningEffort;
      if(supportsEffort(model,effort))defaults[role]={model:model.model,effort,serviceTier:null};
    }
    const selected=current[role]??defaults[role];
    if(selected)current[role]=selected;
    if(models&&(!selected||!supportsChatGPTModel(selected,models)))unavailable.push(role);
  }
  return {current,defaults,models,inherited,unavailable};
}

export function applyChatGPTModelChanges(overrides:ChatGPTModelOverrides|undefined,changes:ChatGPTModelApplication['changes'],models:NativeModel[],fallbackToDefault=false){
  const next=chatgptModelOverrides(overrides);
  const {defaults}=resolveChatGPTModels(undefined,models);
  for(const role of modelRoles){
    const edit=changes[role];
    if(edit===undefined&&!fallbackToDefault)continue;
    const selection=edit===undefined?next[role]:edit;
    if(selection&&supportsChatGPTModel(selection,models)){
      next[role]=selection;
      continue;
    }
    if(selection&&!fallbackToDefault)throw Error('chatgpt_model_selection_unavailable');
    if(!defaults[role])throw Error('native_models_unconfirmed');
    delete next[role];
  }
  return next;
}
export const PRODUCT_MODEL_DEFAULTS: Readonly<{
  model: string;
  effort: ReasoningEffort;
  workerEffort: ReasoningEffort;
  fast: boolean;
  workerFast: boolean;
  baseUrl?: string;
  keyEnv?: string;
  requiresOpenaiAuth: boolean;
}> = Object.freeze({
  model: "gpt-6.1-sol",
  effort: "medium",
  workerEffort: "high",
  fast: true,
  workerFast: true,
  baseUrl: undefined,
  keyEnv: undefined,
  requiresOpenaiAuth: true,
});

// Shared by execution and caller-facing configuration projections.
export function effectiveEffort(effort: ReasoningEffort | null | undefined, role: ModelRole = "main"): ReasoningEffort | null {
  return effort===null?null:effort ?? (role === "worker" ? PRODUCT_MODEL_DEFAULTS.workerEffort : PRODUCT_MODEL_DEFAULTS.effort);
}

export function effectiveFast(fast: boolean | undefined, role: ModelRole = "main"): boolean {
  return fast ?? (role === "worker" ? PRODUCT_MODEL_DEFAULTS.workerFast : PRODUCT_MODEL_DEFAULTS.fast);
}
