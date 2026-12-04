import {execFile,type ExecFileOptions} from 'node:child_process';
import {promisify} from 'node:util';
import {fileURLToPath} from 'node:url';

const run=promisify(execFile);
type IndexCommand=(file:string,args:string[],options:ExecFileOptions&{encoding:'utf8'})=>Promise<{stdout:string}>;

export async function indexedSkillFiles(roots:readonly string[],timeout:number,signal?:AbortSignal,platform=process.platform,execute:IndexCommand=run):Promise<string[]>{
  if(!roots.length||timeout<=0)return [];
  const options={timeout,maxBuffer:512*1024,windowsHide:true,encoding:'utf8' as const,signal};
  if(platform==='darwin'){
    const end=Date.now()+timeout,files:string[]=[];
    // Each query stays within one scope. Bounded waves share a single deadline.
    for(let index=0;index<roots.length&&!signal?.aborted&&files.length<401;index+=4){
      const remaining=end-Date.now();
      if(remaining<=0)break;
      const batch=await Promise.allSettled(roots.slice(index,index+4).map(root=>
        execute('/usr/bin/mdfind',['-0','-onlyin',root,'kMDItemFSName == "SKILL.md"'],{...options,timeout:remaining})));
      for(const result of batch)if(result.status==='fulfilled')files.push(...result.value.stdout.split('\0').filter(Boolean).slice(0,401-files.length));
    }
    return files;
  }
  if(platform==='win32'){
    const scopes=roots.map(path=>"SCOPE='file:"+path.replaceAll('\\','/').replaceAll("'","''")+"'");
    const query="SELECT TOP 401 System.ItemUrl FROM SystemIndex WHERE System.FileName = 'SKILL.md' AND ("+scopes.join(' OR ')+')';
    const script=`$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$c = New-Object -ComObject ADODB.Connection
$c.Open('Provider=Search.CollatorDSO;Extended Properties="Application=Windows";')
$r = $c.Execute($env:HOMER_SKILL_INDEX_QUERY)
$roots = ConvertFrom-Json -InputObject $env:HOMER_SKILL_INDEX_ROOTS
try {
 while (!$r.EOF) {
  $url = [string]$r.Fields.Item('System.ItemUrl').Value
  $r.MoveNext()
  if (!$url.StartsWith('file:', [StringComparison]::OrdinalIgnoreCase)) { continue }
  $uri = [Uri]$url
  if (!$uri.IsFile -or $uri.IsUnc) { continue }
  $within = $false
  foreach ($root in $roots) {
   if ($uri.LocalPath.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) { $within = $true; break }
  }
  if (!$within) { continue }
  try { $attributes = [IO.File]::GetAttributes($uri.LocalPath) } catch { continue }
  # Offline, recall-on-open and recall-on-data-access are metadata flags.
  if (([int]$attributes -band 0x441000) -eq 0) { $uri.AbsoluteUri }
 }
} finally { $r.Close(); $c.Close() }`;
    const {stdout}=await execute('powershell.exe',['-NoProfile','-NonInteractive','-Command',script],
      {...options,env:{...process.env,HOMER_SKILL_INDEX_QUERY:query,HOMER_SKILL_INDEX_ROOTS:JSON.stringify(roots.map(root=>root.endsWith('\\')?root:root+'\\'))}});
    return stdout.split(/\r?\n/).flatMap(url=>{
      try{return [fileURLToPath(url,{windows:true})];}catch{return [];}
    });
  }
  return [];
}
