import {useEffect,useRef,useState} from 'react';
import {ChevronLeft,ChevronRight,KeyRound,Table2,X} from 'lucide-react';
import type {Cell,Page} from './sqlite-reader';
import './sqlite-preview.css';

function label(value:Cell){
  if(value===null)return 'NULL';
  if(value==='')return '""';
  if(value instanceof Uint8Array)return 'BLOB · '+value.length.toLocaleString()+' 字节';
  return String(value).slice(0,160).replace(/\r?\n/g,' ↵ ');
}

function Segments({value}:{value:string|Uint8Array}){
  const [start,setStart]=useState(0),chunk=16384;
  // Keep a UTF-16 surrogate pair in the same segment.
  const boundary=(n:number)=>typeof value==='string'&&/[\uDC00-\uDFFF]/.test(value.charAt(n))?n-1:n;
  const part=value.slice(boundary(start),boundary(start+chunk));
  return <>{value.length>chunk&&<span className="sqlite-segments">
    <button disabled={!start} onClick={()=>setStart(start-chunk)}>上一段</button>
    {start/chunk+1} / {Math.ceil(value.length/chunk)}
    <button disabled={start+chunk>=value.length} onClick={()=>setStart(start+chunk)}>下一段</button>
  </span>}{typeof part==='string'?part:Array.from(part,n=>n.toString(16).padStart(2,'0')).join(' ')}</>;
}

function Binary({bytes}:{bytes:Uint8Array}){
  const [url,setUrl]=useState('');
  const [zoom,setZoom]=useState(false);
  useEffect(()=>{
    const type=bytes[0]===137&&bytes[1]===80&&bytes[2]===78&&bytes[3]===71?'image/png':
      bytes[0]===255&&bytes[1]===216&&bytes[2]===255?'image/jpeg':'';
    if(!type)return;
    const src=URL.createObjectURL(new Blob([bytes.slice()],{type}));
    setUrl(src);
    return ()=>URL.revokeObjectURL(src);
  },[bytes]);
  return url?<button className="sqlite-image" aria-label="切换图片原始尺寸" aria-pressed={zoom} onClick={()=>setZoom(!zoom)}>
    <img alt="单元格图片" src={url} onError={()=>setUrl('')}/></button>:
    <Segments value={bytes}/>;
}

export function SqlitePreview({blob}:{blob:Blob}){
  const [page,setPage]=useState<Page>();
  const [error,setError]=useState('');
  const [schema,setSchema]=useState(false);
  const [detail,setDetail]=useState<{row:number;field:string;value:Cell;button:HTMLButtonElement}>();
  const request=useRef<(table:string,offset:number,size:number)=>void>(()=>{});
  useEffect(()=>{
    const worker=new Worker(new URL('./sqlite-worker.ts',import.meta.url),{type:'module'});
    let timer:number;
    function stop(){clearTimeout(timer);worker.terminate();}
    function fail(message:string){stop();setError(message);}
    function send(table?:string,offset=0,size=20){
      setPage(undefined);setDetail(undefined);
      timer=window.setTimeout(()=>fail('读取 SQLite 超时，请打开较小的快照。'),10000);
      worker.postMessage({table,offset,size,blob:table===undefined?blob:undefined});
    }
    request.current=send;
    worker.onmessage=({data}:MessageEvent<Page|{error:string}>)=>{
      clearTimeout(timer);
      if('error'in data)fail(data.error);
      else setPage(data);
    };
    worker.onerror=()=>fail('SQLite 阅读器加载失败，请重新打开文件。');
    send();
    return stop;
  },[blob]);
  function close(){detail?.button.focus();setDetail(undefined);}
  if(error)return <p role="alert">{error}</p>;
  if(!page)return <p role="status">正在读取 SQLite…</p>;
  const {tables,table,fields,rows,count,offset,size}=page;
  function select(name:string){setSchema(false);request.current(name,0,size);}
  const columns=schema?['字段名','声明类型','主键顺序','NOT NULL'].map(name=>({name,key:0,type:''})):fields;
  const data=schema?fields.map(f=>[f.name,f.type||'未声明',f.key||'—',f.required?'是':'否']):rows;
  const start=schema?0:offset;
  const value=detail?.value;
  return <div className="sqlite" onKeyDown={event=>{
    if(event.key==='Escape'&&detail){event.stopPropagation();event.preventDefault();close();}
  }}>
    <div className="sqlite-note">SQLite · 只读主文件，未合并日志，数据可能不完整。</div>
    {!tables.length?<p>没有可预览的普通表。</p>:<div className="sqlite-body">
      <aside><small>表 · {tables.length}</small>{tables.map(name=>
        <button key={name} aria-pressed={name===table} onClick={()=>select(name)}><Table2 size={15}/><span>{name}</span></button>)}</aside>
      <article>
        <header><strong title={table}>{table}</strong>
          <select aria-label="选择表" value={table} onChange={e=>select(e.target.value)}>{tables.map(name=><option key={name} value={name}>{name}</option>)}</select>
          <small>{count!==undefined&&count+' 行 · '}{fields.length} 字段</small>
          {['数据','字段'].map((name,i)=><button key={name} aria-pressed={schema===!!i} onClick={()=>{setDetail(undefined);setSchema(!!i);}}>{name}</button>)}
        </header>
        <div className="sqlite-grid" key={String(schema)}>
          <table><thead><tr><th>#</th>{columns.map((f,i)=><th key={i}>{!!f.key&&<KeyRound size={13} aria-label={'主键 '+f.key}/>}{f.name}
            {!schema&&<small>{f.type||'未声明'}</small>}</th>)}</tr></thead>
            <tbody>{data.map((row,i)=><tr key={i}><td>{start+i+1}</td>{row.map((cell,j)=>
              <td key={j}><button className={cell===null||cell===''?'empty':''} aria-pressed={detail?.row===start+i+1&&detail.field===columns[j]!.name}
                onClick={e=>setDetail({row:start+i+1,field:columns[j]!.name,value:cell,button:e.currentTarget})}>{label(cell)}</button></td>)}</tr>)}</tbody>
          </table>
          {!schema&&page.problem?<p role="alert">{page.problem}</p>:!data.length&&<p>此表暂无数据</p>}
        </div>
        {detail&&<section>
          <header><b>{detail.field}</b><small>第 {detail.row} 行 · {value instanceof Uint8Array?label(value):value===null?'NULL':typeof value==='string'?'TEXT':typeof value==='bigint'?'INTEGER':'REAL'}</small>
            <button aria-label="关闭详情" onClick={close}><X size={16}/></button></header>
          <pre key={detail.row+':'+detail.field}>{value instanceof Uint8Array?<Binary bytes={value}/>:value===null?'NULL（无值）':value===''?'""（空字符串）':typeof value==='string'?<Segments value={value}/>:String(value)}</pre>
        </section>}
        {!schema&&count!==undefined&&<footer>
          <small>{page.problem?'—':count?offset+1+'–'+(offset+rows.length):0} / {count} 行</small>
          <select aria-label="每页行数" value={size} onChange={e=>request.current(table,0,Number(e.target.value))}>
            {page.sizes.map(n=><option key={n} value={n}>{n} 行/页</option>)}</select>
          <button aria-label="上一页" disabled={!offset} onClick={()=>request.current(table,offset-size,size)}><ChevronLeft size={16}/></button>
          {1+offset/size} / {Math.max(1,Math.ceil(count/size))}
          <button aria-label="下一页" disabled={offset+size>=count} onClick={()=>request.current(table,offset+size,size)}><ChevronRight size={16}/></button>
        </footer>}
      </article>
    </div>}
  </div>;
}
