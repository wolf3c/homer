export function saveDesktopModelSource(root:string,source:'codex'|'website',chatgpt?:import('../src/model-config.js').ChatGPTModelOverrides,current?:()=>boolean):void;
export function recordDesktopPowerBuild(root:string,build:number):boolean;
export function readDesktopPowerConfig(root:string):unknown;
export function saveDesktopPowerConfig(root:string,value:{instanceId:string;preferences:import('../src/desktop-power.js').PowerPreferences;authorizationAsked?:boolean},build?:number):void;

type StoredModels=import('../src/custom-models.js').StoredModels;
export function saveDesktopCustomModels(root:string,subject:string,rows:StoredModels,unchanged:(prior:StoredModels)=>boolean):void;
export function saveDesktopMemberConfig(root:string,subject:string,overrides:import('../src/member-models.js').MemberOverrides):void;
