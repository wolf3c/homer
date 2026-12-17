import type {Database} from 'sql.js';

export type Cell=string|number|bigint|null|Uint8Array;
export type Page={
  tables:string[];
  table:string;
  fields:{name:string;type:string;key:number;required:boolean}[];
  count?:number;
  rows:Cell[][];
  offset:number;
  size:number;
  sizes:number[];
  problem?:string;
};

export function sqliteReader(db:Database){
  // Bound SQLite allocations before inspecting the schema or evaluating generated columns.
  db.run('PRAGMA hard_heap_limit=67108864; PRAGMA trusted_schema=OFF; PRAGMA query_only=ON');
  const tables=db.exec('PRAGMA main.table_list')[0]!.values
    .filter(([,name,type])=>type==='table'&&name!=='sqlite_schema')
    .map(([,name])=>String(name))
    .sort((a,b)=>Number(a.startsWith('sqlite_'))-Number(b.startsWith('sqlite_'))||a.localeCompare(b));
  if(tables.length>1000)throw Error('limit');
  const checked=new Set<string>();
  return function page({table=tables[0],size,offset}:{table?:string;size:number;offset:number}):Page{
    const result:Page={tables,table:table??'',fields:[],rows:[],offset,size,sizes:[]};
    if(!tables.length)return result;
    if(table===undefined||!tables.includes(table))throw Error();
    const name='"'+table.replaceAll('"','""')+'"';
    try{
      result.fields=db.exec('PRAGMA main.table_xinfo('+name+')')[0]!.values.map(([,field,type,required,,key])=>
        ({name:String(field),type:String(type),key:Number(key),required:!!required}));
      result.sizes=[10,20,50,100].filter(n=>n*result.fields.length<=12000);
      if(!result.sizes.length)result.sizes=[Math.floor(12000/result.fields.length)];
      result.size=result.sizes.findLast(n=>n<=size)??result.sizes[0]!;
      if(!checked.has(table)){
        if(db.exec('PRAGMA main.quick_check('+name+')')[0]?.values[0]?.[0]!=='ok')throw Error();
        checked.add(table);
      }
      result.count=Number(db.exec('SELECT count(*) FROM main.'+name)[0]!.values[0]![0]);
      result.rows=readRows(db,name,result.size,offset);
    }catch{
      result.problem='无法读取此页，数据可能过大或损坏。可查看字段或切换表。';
    }
    return result;
  };
}

function readRows(db:Database,name:string,size:number,offset:number){
  const rows:Cell[][]=[];
  let length=0;
  const statement=db.prepare('SELECT * FROM main.'+name+' LIMIT ? OFFSET ?',[size,offset]);
  try{
    while(statement.step()){
      // sql.js supports useBigInt, which is absent from @types/sql.js.
      const row=(statement.get as (args:null,config:{useBigInt:true})=>Cell[])(null,{useBigInt:true});
      for(const cell of row){
        if(typeof cell==='string'||cell instanceof Uint8Array)length+=cell.length;
        if(length>50*1024*1024)throw Error('limit');
      }
      rows.push(row);
    }
  }finally{statement.free();}
  return rows;
}
