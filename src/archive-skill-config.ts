import {getStaticTOMLValue, parseTOML, type AST} from 'toml-eslint-parser';

const keys=(key:AST.TOMLKey)=>key.keys.map(part=>part.type==='TOMLBare'?part.name:part.value);
type SkillsConfig={skills?:{config?:{path?:string;enabled?:boolean}[]}};
const field=(body:AST.TOMLKeyValue[],name:string)=>body.find(entry=>keys(entry.key).join('.')===name)?.value;

// Edit only the selected user Skill entries. Keep other config text and comments verbatim.
export function renameArchiveSkillDisable(text:string,oldPath:string,newPath:string):string{
  const ast=parseTOML(text);
  const config=(getStaticTOMLValue(ast) as SkillsConfig).skills?.config;
  if(!Array.isArray(config)||!config.some(entry=>entry?.path===oldPath&&entry.enabled===false))return text;
  const hasNewSetting=config.some(entry=>entry?.path===newPath&&typeof entry.enabled==='boolean');
  const entries:(AST.TOMLTable|AST.TOMLInlineTable)[]=[];
  for(const entry of ast.body[0].body){
    if(entry.type==='TOMLTable'&&entry.kind==='array'&&entry.resolvedKey.slice(0,-1).join('.')==='skills.config'){
      entries.push(entry);
      continue;
    }
    const values=entry.type==='TOMLTable'?entry.body:[entry];
    for(const value of values){
      const key=[...(entry.type==='TOMLTable'?entry.resolvedKey:[]),...keys(value.key)].join('.');
      const array=key==='skills.config'?value.value
        :key==='skills'&&value.value.type==='TOMLInlineTable'?field(value.value.body,'config'):undefined;
      if(array?.type==='TOMLArray')for(const item of array.elements)if(item.type==='TOMLInlineTable')entries.push(item);
    }
  }
  const edits=new Map<number,{end:number;replacement:string}>();
  let migrated=hasNewSetting;
  for(const entry of entries){
    const path=field(entry.body,'path'),enabled=field(entry.body,'enabled');
    if(path?.type!=='TOMLValue'||path.value!==oldPath||enabled?.type!=='TOMLValue'||enabled.value!==false)continue;
    if(!migrated){
      edits.set(path.range[0],{end:path.range[1],replacement:JSON.stringify(newPath)});
      migrated=true;
      continue;
    }
    edits.set(entry.range[0],{end:entry.range[1],replacement:''});
    if(entry.type==='TOMLInlineTable'){
      const after=ast.tokens.find(token=>token.range[0]>=entry.range[1]);
      const comma=after?.value===','?after:ast.tokens.findLast(token=>token.range[1]<=entry.range[0]);
      if(comma?.value===',')edits.set(comma.range[0],{end:comma.range[1],replacement:''});
    }
  }
  for(const [start,{end,replacement}] of [...edits].sort(([a],[b])=>b-a))
    text=text.slice(0,start)+replacement+text.slice(end);
  const result=(getStaticTOMLValue(parseTOML(text)) as SkillsConfig).skills?.config??[];
  if(result.some(entry=>entry.path===oldPath&&entry.enabled===false)||
     !result.some(entry=>entry.path===newPath&&typeof entry.enabled==='boolean'))
    throw Error('skill_disable_migration_unavailable');
  return text;
}
