import {createHash} from 'node:crypto';
import {access,lstat,open,readdir,realpath} from 'node:fs/promises';
import {constants} from 'node:fs';
import {basename,dirname,isAbsolute,join,relative,sep} from 'node:path';
import {inside} from './files.js';
import {isWorkDirectoryChild,type WorkDirectoryFacts} from './work-directories.js';
import {indexedSkillFiles} from './composer-skill-index.js';
import type {SkillReference} from './web-history.js';

export type ComposerSkill = {id:string;name:string;displayName?:string;source:string;description?:string;projectName?:string};
export type ComposerSkillChoice = ComposerSkill & Pick<SkillReference,'path'>;
export type ComposerSkillList = {items:ComposerSkill[];limited:boolean};
type Root = {base:string;layout:string[];source:string;nativeOnly?:true;recursive?:true};
type NativeSkill = {name:string;path:string;scope?:string;description?:string;enabled?:boolean;pluginId?:string};
const skillId=(name:string,path:string)=>createHash('sha256').update(JSON.stringify([name,path])).digest('hex');
function validSkill(name:unknown,path:unknown):path is string{
  return typeof name==='string'&&!!name.trim()&&name.length<=256&&typeof path==='string'&&path.length<=4096&&
    isAbsolute(path)&&!/\0/.test(path);
}

const layouts=['.agents','.codex','.claude','.gemini'];
const limit=400;
const systemFolders=new Set(['applications','bin','cores','dev','etc','library','private','sbin','system','usr','var','volumes',
  'users','windows','program files','program files (x86)','programdata','system volume information','$recycle.bin']);
const searchKey=(cwd:string,known:readonly string[])=>JSON.stringify([cwd,[...new Set(known)].sort()]);
const localPath=(path:string)=>isAbsolute(path)&&!(process.platform==='win32'&&path.startsWith('\\\\'));
const searchablePath=(file:string)=>file.split(sep).every((part,index,parts)=>
  isWorkDirectoryChild(part)||layouts.includes(part)&&parts[index+1]==='skills'
);

async function readableSkillFile(file:string,device:number,checkedParents:Set<string>){
  try{
    const info=await lstat(file);
    if(!info.isFile()||info.dev!==device||await realpath(file)!==file)return false;
    const parent=dirname(file);
    if(!checkedParents.has(parent)){
      // Actual enumeration checks listing access, including Windows ACLs.
      const entries=await readdir(parent,{withFileTypes:true});
      if(!entries.some(entry=>entry.name==='SKILL.md'&&entry.isFile()))return false;
      checkedParents.add(parent);
    }
    if(process.platform!=='win32')await access(file,constants.R_OK);
    return true;
  }catch{return false;}
}

async function pluginDisplayName(version:string,namespace:string,deadline:number){
  for(const file of [join(version,'.codex-plugin','plugin.json'),join(version,'plugin.json')]){
    if(Date.now()>=deadline)break;
    try{
      const info=await lstat(file);
      if(!info.isFile()||info.size>32_768||await realpath(file)!==file||Date.now()>=deadline)continue;
      const handle=await open(file,constants.O_RDONLY|constants.O_NOFOLLOW|constants.O_NONBLOCK);
      try{
        if(!(await handle.stat()).isFile())continue;
        const {buffer,bytesRead}=await handle.read(Buffer.alloc(32_769));
        if(bytesRead>32_768||Date.now()>=deadline)continue;
        const manifest=JSON.parse(buffer.toString('utf8',0,bytesRead));
        const label=manifest.interface?.displayName??manifest.extensions?.['com.openai']?.interface?.displayName;
        if(manifest.name===namespace&&typeof label==='string'&&label.trim()&&!/[\p{Cc}\p{Cf}]/u.test(label))
          return label.trim().slice(0,80);
      }finally{await handle.close();}
    }catch{/* Missing or unreadable manifests leave the generic plugin source. */}
  }
}

export class ComposerSkills {
  private snapshot?:{key:string;at:number;pending:ReturnType<ComposerSkills["discover"]>;controller:AbortController};
  private shown?:{key:string;entries:ComposerSkillChoice[];native:unknown;files:Map<string,ComposerSkillChoice>};

  constructor(private workspace:string,private personal:Root[],
    private options:{facts?:()=>Promise<WorkDirectoryFacts>;active?:()=>boolean;index?:typeof indexedSkillFiles;exclude?:string[]}={}){}

  private active(){return this.options.active?.()??true;}

  private scan(cwd:string,known:readonly string[]){
    const key=searchKey(cwd,known);
    if(this.snapshot?.key===key&&Date.now()-this.snapshot.at<30_000)return this.snapshot.pending;
    this.snapshot?.controller.abort();
    if(this.shown?.key!==key)this.shown=undefined;
    const controller=new AbortController();
    const pending=this.discover(cwd,known,controller.signal);
    this.snapshot={key,at:Date.now(),pending,controller};
    return pending;
  }

  async list(cwd:string,catalog?:{cwd:string;data:unknown},known:readonly string[]=[]):Promise<ComposerSkillList>{
    const key=searchKey(cwd,known),pending=this.scan(cwd,known);
    const {found,roots,projectRoots,personalRoots,excluded,isLocal,home}=await pending;
    if(this.snapshot?.pending!==pending||!this.active())throw Error('skill_candidates_unavailable');
    const native=catalog?.cwd===cwd?catalog.data:undefined;
    if(this.shown?.key===key&&this.shown.files===found&&this.shown.native===native)
      return this.visible(this.shown.entries);
    const byFile=new Map(found);
    const listed:ComposerSkillChoice[]=[];
    const checkedParents=new Set<string>();
    const metadataDeadline=Date.now()+350;
    const pluginRoots=personalRoots.filter((_,index)=>{
      const {layout}=this.personal[index]!;
      return layout.length===2&&layout[0]==='plugins'&&layout[1]==='cache';
    });
    const pluginsById=new Map<string,{folder:string;namespace:string}>();
    const knownProjects=[...new Set([cwd,this.workspace,...known])].filter(root=>root!==home).sort((a,b)=>b.length-a.length);
    const projectNameFor=(path:string)=>{
      const root=knownProjects.find(root=>{
        if(!inside(root,path))return false;
        const [layout,kind]=relative(root,path).split(sep);
        return (layout==='.agents'||layout==='.codex')&&kind==='skills';
      });
      return root?basename(root):undefined;
    };
    const group=Array.isArray(native)?native.find(group=>group?.cwd===cwd):undefined;
    for(const skill of (Array.isArray(group?.skills)?group.skills:[]) as NativeSkill[]){
      if(this.snapshot?.pending!==pending||!this.active())throw Error('skill_candidates_unavailable');
      if(listed.length>=limit||Date.now()>=metadataDeadline)break;
      if(!skill||!validSkill(skill.name,skill.path))continue;
      // The engine may include ancestors or linked targets outside the
      // configured roots. This projection never queries a new native catalog.
      if(!isLocal(skill.path)||!roots.some(root=>root&&inside(root,skill.path)))continue;
      const path=await realpath(skill.path).catch(()=>undefined);
      if(!path||basename(path)!=='SKILL.md'||!isLocal(path))continue;
      const file=byFile.get(path);
      if(!file){
        let root=personalRoots.find(candidate=>candidate&&inside(candidate,path));
        if(!root){
          if(excluded.some(candidate=>candidate===path||inside(candidate,path)))continue;
          root=projectRoots.find(candidate=>inside(candidate,path)&&searchablePath(relative(candidate,path)));
          const parts=root?relative(root,path).split(sep):[];
          if(!parts.some((part,index)=>layouts.includes(part)&&parts[index+1]==='skills'))continue;
        }
        const owner=root&&await lstat(root).catch(()=>undefined);
        if(!owner||!await readableSkillFile(path,owner.dev,checkedParents))continue;
      }
      byFile.delete(path);
      if(skill.enabled!==true)continue;
      const id=skillId(skill.name,path);
      const projectName=skill.scope==='repo'&&!skill.pluginId?projectNameFor(path):undefined;
      let source=skill.scope==='repo'?(projectName?'项目 · '+projectName:'项目')
        :skill.scope==='user'?'个人':skill.scope==='admin'?'管理员':skill.scope==='system'?'系统':file?.source??'文件发现';
      let displayName:string|undefined;
      if(skill.pluginId){
        source='插件';
        const separator=skill.name.indexOf(':');
        if(separator>0&&separator<skill.name.length-1){
          const namespace=skill.name.slice(0,separator);
          displayName=skill.name.slice(separator+1);
          const cache=pluginRoots.find(root=>root&&inside(root,path));
          if(cache){
            const [market,plugin,version,...asset]=relative(cache,path).split(sep);
            if(market&&plugin===namespace&&version&&asset.length){
              const folder=join(cache,market,plugin,version);
              pluginsById.set(id,{folder,namespace});
            }
          }
        }
      }
      listed.push({id,name:skill.name,path:skill.path,source,...(displayName?{displayName}:{}),
        ...(projectName?{projectName}:{}),
        ...(typeof skill.description==='string'?{description:skill.description.slice(0,280)}:{})});
    }
    const pluginNames=new Map<string,string|undefined>();
    for(const item of listed){
      if(Date.now()>=metadataDeadline||this.snapshot?.pending!==pending||!this.active())break;
      const plugin=pluginsById.get(item.id);
      if(!plugin)continue;
      const {folder,namespace}=plugin;
      if(!pluginNames.has(folder))pluginNames.set(folder,await pluginDisplayName(folder,namespace,metadataDeadline));
      item.source=pluginNames.get(folder)??item.source;
    }
    const discovered=[...byFile.values()].map(item=>{
      if(!item.source.startsWith('文件发现')||/ · (Claude Code|Gemini CLI)$/.test(item.source))return item;
      const projectName=projectNameFor(item.path);
      return projectName?{...item,projectName,source:'项目 · '+projectName}:{...item,source:'文件发现'};
    });
    const all=[...new Map([...listed,...discovered].map(item=>[item.id,item])).values()].slice(0,limit);
    const shortName=(item:ComposerSkillChoice)=>item.displayName??item.name;
    const duplicates=new Map<string,string[]>();
    for(const item of all){
      const key=shortName(item);
      const group=duplicates.get(key)??[];
      group.push(item.id);
      duplicates.set(key,group);
    }
    for(const group of duplicates.values())group.sort();
    const entries=all.map(item=>{
      const group=duplicates.get(shortName(item))!;
      if(group.length<2)return item;
      const position=group.indexOf(item.id)+1;
      return {...item,source:(position<=20?String.fromCodePoint(0x245f+position):position)+' · '+item.source};
    });
    if(this.snapshot?.pending!==pending||!this.active())throw Error('skill_candidates_unavailable');
    this.shown={key,entries,native,files:found};
    return this.visible(entries);
  }

  private visible(entries:ComposerSkillChoice[]):ComposerSkillList{
    return {items:entries.map(({path,...item})=>item),limited:true};
  }

  select(cwd:string,id:string,known:readonly string[]=[]):ComposerSkillChoice{
    const match=this.shown?.key===searchKey(cwd,known)&&this.shown.entries.find(item=>item.id===id);
    if(!match)throw Error('skill_candidate_unavailable');
    return match;
  }
  private async discover(cwd:string,known:readonly string[],signal:AbortSignal){
    const found=new Map<string,ComposerSkillChoice>();
    const deadline=Date.now()+(process.platform==='win32'?1800:1200);
    const remaining=()=>deadline-Date.now();
    const current=()=>!signal.aborted&&this.active()&&remaining()>0&&found.size<limit;
    const local=await this.options.facts?.().catch(()=>undefined);
    const isLocal=(path:string)=>localPath(path)&&!local?.nonLocalVolumes?.some(root=>root===path||inside(root,path))&&
      (process.platform!=='win32'||local?.volumeInventory!==false||
       /^[A-Za-z]:$/.test(process.env.SystemDrive??'')&&path.slice(0,2).toLowerCase()===process.env.SystemDrive!.toLowerCase());
    const canonical=async(path:string)=>{
      if(!current()||!isLocal(path))return;
      try{
        const actual=await realpath(path);
        if(isLocal(actual)&&(await lstat(actual)).isDirectory())return actual;
      }catch{/* The directory may be offline or unreadable. */}
    };
    const excluded=await Promise.all((this.options.exclude??[]).map(path=>realpath(path).catch(()=>path)));
    const searchableProject=(path:string)=>!excluded.some(root=>root===path||inside(root,path));
    const projectRoots:string[]=[];
    async function addProject(path:string){
      if(!current())return;
      const actual=await canonical(path);
      if(actual&&searchableProject(actual)&&dirname(actual)!==actual&&!local?.localVolumes?.includes(actual)&&!projectRoots.includes(actual))projectRoots.push(actual);
    }
    const checkedParents=new Set<string>();
    const readableFile=async(file:string,device:number)=>
      current()&&await readableSkillFile(file,device,checkedParents)&&current();
    for(const path of new Set([cwd,this.workspace,...known,...(local?.folders??[]),...(local?[local.home]:[])]))
      await addProject(path);
    for(const volume of local?.localVolumes??[]){
      if(!current())break;
      const root=await canonical(volume);
      if(!root)continue;
      try{
        const info=await lstat(root);
        for(const entry of await readdir(root,{withFileTypes:true})){
          if(!current())break;
          if(!entry.isDirectory()||systemFolders.has(entry.name.toLowerCase())||!isWorkDirectoryChild(entry.name))continue;
          const path=join(root,entry.name);
          if(await realpath(path).catch(()=>undefined)===path&&(await lstat(path).catch(()=>undefined))?.dev===info.dev)
            await addProject(path);
        }
        if(process.platform==='darwin'&&volume==='/System/Volumes/Data')await addProject('/Users/Shared');
        if(process.platform==='win32'&&local?.home)await addProject(join(dirname(local.home),'Public'));
      }catch{/* Keep the local roots already discovered. */}
    }
    const personalRoots=await Promise.all(this.personal.map(async ({base,layout})=>{
      const actual=await canonical(base);
      if(!actual)return;
      const expected=join(actual,...layout);
      return await canonical(expected)===expected?expected:undefined;
    }));
    const roots=[...projectRoots,...personalRoots];
    const visitedLayouts=new Set<string>();
    const add=(file:string,source:string)=>{
      const name=basename(dirname(file));
      if(!validSkill(name,file))return;
      const id=skillId(name,file);
      if(!found.has(file)||found.get(file)?.source==='文件发现')found.set(file,{id,name,path:file,source});
    };
    async function scanLayout(path:string,source:string,device:number){
      if(!current()||visitedLayouts.has(path))return;
      visitedLayouts.add(path);
      try{
        if(await realpath(path)!==path||(await lstat(path)).dev!==device)return;
        for(const entry of await readdir(path,{withFileTypes:true})){
          if(!current())break;
          if(entry.name.startsWith('.')||!entry.isDirectory())continue;
          const file=join(path,entry.name,'SKILL.md');
          if(await readableFile(file,device))add(file,source);
        }
      }catch{/* An absent or unreadable layout has no candidates. */}
    }
    async function project(path:string){
      const info=await lstat(path).catch(()=>undefined);
      if(!info)return;
      for(const layout of layouts){
        const label=layout==='.claude'?'Claude Code':layout==='.gemini'?'Gemini CLI':basename(path);
        await scanLayout(join(path,layout,'skills'),'文件发现 · '+label,info.dev);
      }
    }

    const focus=await canonical(cwd);
    if(focus){
      for(let parent=dirname(focus);current()&&projectRoots.some(root=>parent===root||inside(root,parent));parent=dirname(parent)){
        await project(parent);
        if(dirname(parent)===parent)break;
      }
    }
    for(const root of projectRoots)await project(root);
    for(let index=0;index<this.personal.length;index++){
      const root=personalRoots[index],config=this.personal[index]!;
      if(root&&!config.nativeOnly&&!config.recursive){
        const info=await lstat(root).catch(()=>undefined);
        if(info)await scanLayout(root,config.source,info.dev);
      }
    }
    const seeds=projectRoots.map(path=>({path,root:path,source:'文件发现'}));
    for(let index=0;index<this.personal.length;index++){
      const root=personalRoots[index],config=this.personal[index]!;
      if(root&&config.recursive)seeds.unshift({path:root,root,source:config.source});
    }
    const devices=new Map<string,number>();
    for(const {root} of seeds){
      if(!current())break;
      const info=await lstat(root).catch(()=>undefined);
      if(info)devices.set(root,info.dev);
    }
    if(current()){
      try{
        const files=await (this.options.index??indexedSkillFiles)([...devices.keys()],Math.min(remaining(),process.platform==='win32'?650:350),signal);
        for(const file of files){
          if(!current())break;
          if(basename(file)!=='SKILL.md'||!localPath(file))continue;
          const seed=seeds.find(({root,source})=>inside(root,file)&&searchablePath(relative(root,file))&&
            (source!=='文件发现'||searchableProject(file)));
          if(seed&&devices.has(seed.root)&&await readableFile(file,devices.get(seed.root)!))add(file,seed.source);
        }
      }catch{/* The bounded walk also covers unindexed directories. */}
    }
    const queue=seeds.slice(0,1000);
    const visited=new Set<string>();
    for(let index=0;index<queue.length&&current();index++){
      const {path,root,source}=queue[index]!;
      if(visited.has(path)||source==='文件发现'&&!searchableProject(path))continue;
      try{
        const info=await lstat(path);
        if(!info.isDirectory()||info.dev!==devices.get(root)||await realpath(path)!==path)continue;
        visited.add(path);
        if(source==='文件发现')await project(path);
        for(const entry of await readdir(path,{withFileTypes:true})){
          if(!current())break;
          if(entry.name==='SKILL.md'&&entry.isFile()&&await readableFile(join(path,entry.name),info.dev))add(join(path,entry.name),source);
          if(queue.length<1000&&entry.isDirectory()&&isWorkDirectoryChild(entry.name))
            queue.push({path:join(path,entry.name),root,source});
        }
      }catch{/* Keep any candidates already discovered. */}
    }
    return {found,roots,projectRoots,personalRoots,excluded,isLocal,home:local?.home};
  }
}
