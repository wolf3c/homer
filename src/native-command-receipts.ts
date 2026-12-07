import {lstatSync,realpathSync} from 'node:fs';
import {join,resolve} from 'node:path';
import {DatabaseSync} from 'node:sqlite';

export function nativeCommandsEnded(codexHome:string,commands:{nativeId:string;turnId:string;itemId:string}[]):boolean {
  const path=join(codexHome,'thread_history_1.sqlite');
  let db:DatabaseSync|undefined;
  try{
    const stat=lstatSync(path);
    if(!stat.isFile()||stat.nlink!==1||realpathSync(path)!==resolve(path))return false;
    db=new DatabaseSync(path,{readOnly:true});
    const item=db.prepare(`SELECT CASE WHEN json_valid(item_json) THEN
      json_extract(item_json,'$.id')=item_id AND json_extract(item_json,'$.type')='commandExecution'
      AND json_extract(item_json,'$.status') IN ('completed','failed','declined','interrupted')
      END AS ended FROM thread_items
      WHERE thread_id=? AND turn_id=? AND item_id=? AND item_type='commandExecution'
      AND typeof(completed_at_ms)='integer' AND completed_at_ms>0`);
    return commands.every(({nativeId,turnId,itemId})=>item.get(nativeId,turnId,itemId)?.ended===1);
  }catch{return false;}finally{db?.close();}
}
