import {createContext,useCallback,useContext,useEffect,useLayoutEffect,useMemo,useRef,useState,type RefObject} from 'react';
import {createPortal} from 'react-dom';
import {
  ComposerPrimitive as Composer,unstable_useTriggerPopoverScopeContext,
  type TriggerAdapter,type TriggerItem,type DirectiveFormatter,
} from '@assistant-ui/react';
import {$createDirectiveNode,$isDirectiveNode,type DirectiveChipProps} from '@assistant-ui/react-lexical';
import {useLexicalComposerContext} from '@lexical/react/LexicalComposerContext';
import {$createParagraphNode,$createTextNode,$getRoot,$getSelection,$isElementNode,$isRangeSelection,$isTextNode,HISTORY_MERGE_TAG,SKIP_DOM_SELECTION_TAG,type LexicalEditor} from 'lexical';
import {BookOpen} from 'lucide-react';
import fuzzysort from 'fuzzysort';
import type {ComposerSkill,ComposerSkillChoice,ComposerSkillList} from '../src/composer-skills.js';
import type {WebSendScope} from '../src/web-contract.js';
import type {DraftSkill} from './conversation-client';
import {connectionFetch} from './web-connection-client';
import './homer-skill-picker.css';

const triggerChars=['$','¥','￥','@'];
const skillType='homer-skill';
const skillText=(name:string)=>'$'+name;
const searchText=(value:string)=>value.normalize('NFKC').toLowerCase();
const withoutSeparators=(value:string)=>value.replace(/[\s_:-]/gu,'');
export const skillFormatter:DirectiveFormatter={
  serialize:item=>skillText(item.label),
  parse:text=>[{kind:'text',text}],
};
type SkillItem = TriggerItem & {metadata:{source:string;displayName?:string;path?:string}};

export function matchComposerSkill(text:string,marker:string,endOffset:number){
  const prefix=text.slice(0,endOffset);
  const match=/(?:^|[\s（(，、:：])([$¥￥@])([\p{L}_][\p{L}\p{N}_:-]*)?$/u.exec(prefix);
  if(!match||match[1]!==marker||/^[\p{L}\p{N}_:-]/u.test(text.slice(endOffset)))return null;
  const query=match[2]??'';
  if(marker!=='@'&&/^(PATH|HOME|USER|SHELL|PWD|TMPDIR|TEMP|TMP|LANG|TERM|XDG_CONFIG_HOME)$/i.test(query))return null;
  const offset=endOffset-query.length-1;
  if(prefix.slice(0,offset).split('\x60').length%2===0)return null;
  return {query,offset,endOffset};
}

const itemFor=(item:ComposerSkill|ComposerSkillChoice):SkillItem=>({
  id:item.id,type:skillType,label:item.name,description:item.description,
  metadata:{source:item.source,...(item.displayName===undefined?{}:{displayName:item.displayName}),...('path' in item?{path:item.path}:{})},
});

function $readSkills(){
  const skills:DraftSkill[]=[];
  let offset=0;
  for(const paragraph of $getRoot().getChildren()){
    if(!$isElementNode(paragraph))continue;
    for(const node of paragraph.getChildren()){
      if($isDirectiveNode(node)){
        const {id,type,label,metadata}=node.getDirectiveItem();
        if(type===skillType&&typeof metadata?.path==='string'&&typeof metadata.source==='string')
          skills.push({id,name:label,source:metadata.source,path:metadata.path,offset});
      }
      offset+=node.getTextContentSize();
    }
    offset++;
  }
  return skills.length?skills:undefined;
}

export function restoreSkillDraft(editor:LexicalEditor,text:string,skills:readonly DraftSkill[]){
  editor.update(()=>{
    const root=$getRoot();
    root.clear();
    let offset=0,index=0;
    for(const line of text.split('\n')){
      const paragraph=$createParagraphNode();
      let start=0;
      while(index<skills.length&&skills[index]!.offset<offset+line.length){
        const skill=skills[index++]!;
        if(typeof skill.name!=='string'||typeof skill.path!=='string'||typeof skill.source!=='string'||
          typeof skill.id!=='string'||!Number.isSafeInteger(skill.offset))continue;
        const from=skill.offset-offset,token=skillText(skill.name);
        if(from<start||line.slice(from,from+token.length)!==token)continue;
        if(from>start)paragraph.append($createTextNode(line.slice(start,from)));
        paragraph.append($createDirectiveNode(itemFor(skill),token));
        start=from+token.length;
      }
      if(start<line.length)paragraph.append($createTextNode(line.slice(start)));
      root.append(paragraph);
      offset+=line.length+1;
    }
    root.selectEnd();
  },{discrete:true,tag:[HISTORY_MERGE_TAG,SKIP_DOM_SELECTION_TAG]});
}

export function SkillDraftPlugin({editorRef,onChange}:{
  editorRef:RefObject<LexicalEditor|null>;onChange:(skills:DraftSkill[]|undefined)=>void;
}){
  const [editor]=useLexicalComposerContext();
  useEffect(()=>{
    editorRef.current=editor;
    let previous:string|undefined;
    const unregister=editor.registerUpdateListener(({editorState,dirtyElements,dirtyLeaves})=>{
      if(!dirtyElements.size&&!dirtyLeaves.size)return;
      const skills=editorState.read($readSkills);
      const next=JSON.stringify(skills);
      if(next!==previous){previous=next;onChange(skills);}
    });
    return ()=>{unregister();if(editorRef.current===editor)editorRef.current=null;};
  },[editor,editorRef,onChange]);
  return null;
}

export const SkillDraftSources=createContext<readonly DraftSkill[]|undefined>(undefined);

export function SkillChip({label,directiveId,directiveType}:DirectiveChipProps){
  const source=useContext(SkillDraftSources)?.find(skill=>skill.id===directiveId)?.source;
  if(directiveType!==skillType)return label;
  return <span className="composer-skill-chip" title={source}><BookOpen size={13} aria-hidden/><span>{label}</span>{source&&<small>{source}</small>}</span>;
}

async function requestSkills(scope:WebSendScope,id?:string){
  const response=await connectionFetch('/api/composer/skills',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...scope,...(id?{id}:{})}),
  });
  if(!response.ok)throw Error('skill_candidates_unavailable');
  return response.json();
}

function PickerRows({items,anchor,popover,load,status,limited}:{
  items:readonly TriggerItem[];anchor:RefObject<HTMLDivElement|null>;popover:RefObject<HTMLElement|null>;load:()=>void;
  status:'loading'|'ready'|'failed';limited:boolean;
}){
  const list=useRef<HTMLDivElement|null>(null);
  const {close,highlightedIndex}=unstable_useTriggerPopoverScopeContext();
  useEffect(load,[load]);
  useLayoutEffect(()=>{
    const popup=list.current?.closest<HTMLElement>('.composer-skill-picker');
    const area=anchor.current?.closest('form');
    if(!popup||!area)return;
    popover.current=popup;
    const place=()=>{
      const box=area.getBoundingClientRect(),viewport=window.visualViewport;
      const bottom=viewport?viewport.height+viewport.offsetTop:window.innerHeight;
      popup.style.left=box.left+'px';
      popup.style.width=box.width+'px';
      popup.style.bottom=Math.max(0,window.innerHeight-box.top+7)+'px';
      popup.style.setProperty('--skill-rows-height',Math.max(48,Math.min(box.top-(viewport?.offsetTop??0)-72,bottom*.38))+'px');
    };
    const outside=(event:Event)=>{
      if(event.target instanceof Node&&!popup.contains(event.target)&&!anchor.current?.contains(event.target))close();
    };
    place();
    const observer=new ResizeObserver(place);
    observer.observe(area);
    window.addEventListener('resize',place);
    window.addEventListener('scroll',place,true);
    window.visualViewport?.addEventListener('resize',place);
    window.visualViewport?.addEventListener('scroll',place);
    document.addEventListener('pointerdown',outside,true);
    document.addEventListener('focusin',outside,true);
    return ()=>{
      if(popover.current===popup)popover.current=null;
      observer.disconnect();
      window.removeEventListener('resize',place);
      window.removeEventListener('scroll',place,true);
      window.visualViewport?.removeEventListener('resize',place);
      window.visualViewport?.removeEventListener('scroll',place);
      document.removeEventListener('pointerdown',outside,true);
      document.removeEventListener('focusin',outside,true);
    };
  },[anchor,close,popover]);
  useLayoutEffect(()=>{
    const rows=list.current,row=rows?.children[highlightedIndex];
    if(!rows||!(row instanceof HTMLElement))return;
    if(row.offsetTop<rows.scrollTop)rows.scrollTop=row.offsetTop;
    if(row.offsetTop+row.offsetHeight>rows.scrollTop+rows.clientHeight)
      rows.scrollTop=row.offsetTop+row.offsetHeight-rows.clientHeight;
  },[items,highlightedIndex]);
  return <>
    <div className="composer-skill-heading"><span>选择 Skill</span><span>↑ ↓ 选择 · Enter 确认</span></div>
    <div className="composer-skill-rows" ref={list}>
      {items.map(item=><Composer.TriggerPopoverItem className="composer-skill-row" key={item.id} item={item} tabIndex={-1} onMouseDown={event=>event.preventDefault()}>
        <span className="composer-skill-glyph"><BookOpen size={17} strokeWidth={1.65} aria-hidden/></span>
        <span className="composer-skill-detail"><strong title={(item as SkillItem).metadata.displayName??item.label}>{(item as SkillItem).metadata.displayName??item.label}</strong>{item.description&&<span title={item.description}>{item.description}</span>}</span>
        <span className="composer-skill-source" title={(item as SkillItem).metadata.source}>{(item as SkillItem).metadata.source}</span>
      </Composer.TriggerPopoverItem>)}
      {!items.length&&<p className="composer-skill-status" role="status">{status==='loading'?'正在发现 Skill…':status==='failed'?'暂时无法读取 Skill':'找不到匹配的 Skill'}</p>}
    </div>
    {status==='ready'&&limited&&<div className="composer-skill-status">发现范围有限</div>}
  </>;
}

export function ComposerSkillPicker({scope,anchor,popover,editorRef,composing,onResolving,onFailure}:{
  scope:WebSendScope;anchor:RefObject<HTMLDivElement|null>;popover:RefObject<HTMLElement|null>;editorRef:RefObject<LexicalEditor|null>;
  composing:boolean;onResolving:(pending:boolean)=>void;onFailure:()=>void;
}){
  const [catalog,setCatalog]=useState<ComposerSkillList>();
  const [failed,setFailed]=useState(false);
  const lastRead=useRef(0);
  const pending=useRef<Promise<unknown>|null>(null);
  const mounted=useRef(true);
  const {threadId,readEpoch}=scope;
  useEffect(()=>{
    mounted.current=true;
    return ()=>{mounted.current=false;};
  },[]);
  const load=useMemo(()=>()=>{
    if(pending.current||Date.now()-lastRead.current<10_000)return;
    lastRead.current=Date.now();
    setFailed(false);
    pending.current=requestSkills({threadId,readEpoch}).then((list:ComposerSkillList)=>{
      if(mounted.current)setCatalog(list);
    }).catch(()=>{if(mounted.current)setFailed(true);}).finally(()=>{pending.current=null;});
  },[threadId,readEpoch]);
  const adapter=useMemo<TriggerAdapter>(()=>{
    const entries=(catalog?.items??[]).map(candidate=>{
      const names=[...new Set([candidate.name,candidate.displayName??candidate.name].map(searchText))];
      return {
        item:itemFor(candidate),names,compact:names.map(withoutSeparators),prepared:names.map(name=>fuzzysort.prepare(name)),
        project:withoutSeparators(searchText(candidate.projectName??'')),
        source:searchText(candidate.source),description:searchText(candidate.description??''),
      };
    });
    const items=entries.map(entry=>entry.item);
    const maxMixedLength=Math.max(0,...entries.map(({project,compact})=>
      project?project.length+Math.max(...compact.map(name=>name.length)):0));
    return {categories:()=>[],categoryItems:()=>[],search:value=>{
      const query=searchText(value);
      if(!query)return items;
      const compact=withoutSeparators(query);
      const letters=query.length<=maxMixedLength&&/^[\p{L}\p{N}]{4,}$/u.test(query)?[...query]:[];
      const splits=letters.slice(2,-1).map((_,index)=>[
        letters.slice(0,index+2).join(''),letters.slice(index+2).join(''),
      ] as const);
      const results:{item:SkillItem;rank:number;score:number}[]=[];
      const scores=new Map<string,number>();
      for(const entry of entries){
        let rank:number;
        let score=0;
        if(entry.names.includes(query))rank=0;
        else if(entry.names.some(name=>name.startsWith(query)))rank=1;
        else if(entry.names.some(name=>name.includes(query)))rank=2;
        else if(compact&&entry.compact.some(name=>name.startsWith(compact)))rank=3;
        else if(compact&&entry.compact.some(name=>name.includes(compact)))rank=4;
        else if(entry.project&&splits.some(([left,right])=>
          entry.project.includes(left)&&entry.compact.some(name=>name.includes(right))||
          entry.project.includes(right)&&entry.compact.some(name=>name.includes(left))
        ))rank=5;
        else{
          for(const name of entry.prepared){
            let match=scores.get(name.target);
            if(match===undefined){
              match=fuzzysort.single(query,name)?.score??0;
              scores.set(name.target,match);
            }
            score=Math.max(score,match);
          }
          if(score>=0.20)rank=6;
          else if(entry.source.includes(query))rank=7;
          else if(entry.description.includes(query))rank=8;
          else continue;
        }
        results.push({item:entry.item,rank,score});
      }
      return results.sort((a,b)=>a.rank-b.rank||(a.rank===6?b.score-a.score:0)).map(result=>result.item);
    }};
  },[catalog]);
  const matcher=useCallback((text:string,char:string,offset:number)=>{
    const match=matchComposerSkill(text,char,offset);
    if(!match)return null;
    const editor=editorRef.current;
    if(!editor||editor.isComposing())return null;
    const atText=editor.getEditorState().read(()=>{
      const selection=$getSelection();
      return $isRangeSelection(selection)&&selection.isCollapsed()&&selection.anchor.type==='text';
    });
    return atText?match:null;
  },[editorRef]);
  const resolutions=useRef(new Map<string,()=>void>());
  useEffect(()=>()=>{
    for(const cancel of resolutions.current.values())cancel();
    resolutions.current.clear();
    onResolving(false);
  },[onResolving]);
  function chosen(item:TriggerItem){
    const editor=editorRef.current;
    if(!editor)return;
    editor.update(()=>{
      const selection=$getSelection();
      if(!$isRangeSelection(selection)||!selection.isCollapsed())return;
      const text=selection.anchor.getNode();
      const previous=text.getPreviousSibling();
      if(!$isTextNode(text)||!$isDirectiveNode(previous))return;
      const directive=previous.getDirectiveItem();
      if(directive.type===skillType&&directive.id===item.id&&!directive.metadata?.path)text.select(0,0);
    },{discrete:true,tag:HISTORY_MERGE_TAG});
    if(resolutions.current.has(item.id))return;
    const replace=(choice?:ComposerSkillChoice)=>{
      if(!mounted.current||editorRef.current!==editor)return;
      editor.update(()=>{
        for(const paragraph of $getRoot().getChildren()){
          if(!$isElementNode(paragraph))continue;
          for(const node of paragraph.getChildren()){
            if(!$isDirectiveNode(node)||node.getDirectiveItem().id!==item.id||node.getDirectiveItem().type!==skillType||
              node.getDirectiveItem().metadata?.path)continue;
            node.replace(choice?$createDirectiveNode(itemFor(choice),node.getTextContent()):$createTextNode(node.getTextContent()));
          }
        }
      },{discrete:true,tag:editor.getRootElement()===document.activeElement&&!editor.isComposing()
        ?HISTORY_MERGE_TAG:[HISTORY_MERGE_TAG,SKIP_DOM_SELECTION_TAG]});
    };
    const settled=()=>{
      resolutions.current.delete(item.id);
      if(mounted.current)onResolving(resolutions.current.size>0);
    };
    const fallback=()=>{
      replace();
      if(mounted.current)onFailure();
      settled();
    };
    resolutions.current.set(item.id,()=>{});
    onResolving(true);
    void requestSkills({threadId,readEpoch},item.id).then(choice=>{
      replace(choice);
      settled();
    }).catch(()=>{
      if(!mounted.current||!editor.isComposing()){
        fallback();
        return;
      }
      // The browser's compositionend can precede Lexical's final input update.
      const cancel=editor.registerUpdateListener(()=>{
        if(editor.isComposing())return;
        cancel();
        fallback();
      });
      resolutions.current.set(item.id,cancel);
    });
  }
  return createPortal(triggerChars.map(char=><Composer.TriggerPopover key={char} char={char} matcher={matcher}
    hidden={composing} adapter={composing?undefined:adapter} aria-label="选择 Skill" className="composer-skill-picker">
    <Composer.TriggerPopover.Directive formatter={skillFormatter} onInserted={chosen}/>
    <Composer.TriggerPopoverItems>{items=><PickerRows items={items} anchor={anchor} popover={popover} load={load}
      status={catalog?'ready':failed?'failed':'loading'} limited={!!catalog?.limited}/>}</Composer.TriggerPopoverItems>
  </Composer.TriggerPopover>),document.body);
}
