import {DatabaseSync} from 'node:sqlite';
import {lstatSync,readdirSync} from 'node:fs';
import {join} from 'node:path';

// A terminal list or an empty HTTP queue misses the interval between memory
// requests. On 0.177.3 both v1 and v2 claim jobs by writing their own DB.
export async function retireInference(home:string,stop:()=>Promise<boolean>){
  const locks:DatabaseSync[]=[];
  const files=()=>readdirSync(home).filter(name=>/^memories.*\.sqlite$/.test(name)).sort();
  try{
    const before=files();
    if(!before.includes('memories_1.sqlite'))throw Error();
    for(const name of before){
      const path=join(home,name);
      if(!['memories_1.sqlite','memories_v2_1.sqlite'].includes(name)||!lstatSync(path).isFile())throw Error();
      const db=new DatabaseSync(path);locks.push(db);
      db.exec('BEGIN IMMEDIATE');
      if(db.prepare(`SELECT 1 FROM jobs WHERE kind NOT IN ('memory_stage1','memory_consolidate_global')
        OR status IS NOT 'done' OR retry_at IS NOT NULL OR lease_until IS NOT NULL OR finished_at IS NULL LIMIT 1`).get())throw Error();
    }
    if(!await stop()||String(files())!==String(before))throw Error();
  }catch{throw Error('custom_switch_busy');}
  finally{for(const db of locks)db.close();}
}
