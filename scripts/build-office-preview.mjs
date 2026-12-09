import {build} from 'vite';
import {createRequire} from 'node:module';
import {cpSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync} from 'node:fs';
import {dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createHash} from 'node:crypto';

const root=fileURLToPath(new URL('../',import.meta.url));
const require=createRequire(import.meta.url);
const library=dirname(require.resolve('@silurus/ooxml/docx'));
const reader=join(root,'ui/office-reader');
const importPattern=/^@silurus\/ooxml\/(docx|xlsx|pptx)$/;
const policy="default-src 'none'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self' blob: data:; style-src 'unsafe-inline'; img-src blob: data:; font-src blob: data:; base-uri 'none'; form-action 'none'; object-src 'none'";

export async function buildOfficePreview(directory,inlineFile){
 const out=resolve(root,directory);
 const html=readFileSync(join(reader,'index.html'),'utf8');
 const notices=['LICENSE','THIRD_PARTY_NOTICES.md'].map(name=>readFileSync(join(library,'..',name),'utf8')).join('\n\n')+
  '\n\n'+readFileSync(join(reader,'NOTICES.txt'),'utf8');
 const config={root,configFile:false,logLevel:'warn',resolve:{dedupe:['react','react-dom']},
  define:{'process.env.NODE_ENV':'"production"'}};
 const onwarn=(warning,forward)=>{if(warning.code!=='MODULE_LEVEL_DIRECTIVE')forward(warning);};
 await build({...config,
  build:{outDir:out,emptyOutDir:true,target:'es2022',lib:{entry:join(reader,'entry.ts'),formats:['es'],fileName:()=> 'entry.js',cssFileName:'entry'},
   rolldownOptions:{onwarn,external:importPattern,output:{paths:id=>id.replace(importPattern,'./vendor/$1.mjs')}}}});
 mkdirSync(join(out,'vendor'),{recursive:true});
 for(const name of readdirSync(library)){
  if(name==='types'||name==='node.mjs')continue;
  cpSync(join(library,name),join(out,'vendor',name),{recursive:true});
 }
 const cssFile=join(out,'entry.css');
 const styledHtml=html.replace('</head>',()=>'<style>'+readFileSync(cssFile,'utf8')+'</style></head>');
 rmSync(cssFile);
 writeFileSync(join(out,'index.html'),styledHtml);
 writeFileSync(join(out,'NOTICES.txt'),notices);
 if(!inlineFile)return;
 const bundled=await build({...config,base:'./',
  build:{write:false,target:'es2022',assetsInlineLimit:Number.MAX_SAFE_INTEGER,lib:{entry:join(reader,'entry.ts'),formats:['es']},rolldownOptions:{onwarn,output:{codeSplitting:false}}}});
 const script=(Array.isArray(bundled)?bundled[0]:bundled).output.find(item=>item.type==='chunk').code.replace(/<\/script/gi,'<\\/script');
 const hash=createHash('sha256').update(script).digest('base64');
 const strictPolicy=policy.replace("script-src 'self'", "script-src 'sha256-"+hash+"'");
 const standalone=styledHtml.replace('<head>','<head><meta http-equiv="Content-Security-Policy" content="'+strictPolicy+'">')
  .replace('<script type="module" src="./entry.js"></script>',()=>'<script type="module">'+script+'</script>')
  .replace('</body>',()=>'<script type="application/json" id="homer-office-notices">'+JSON.stringify(notices).replace(/</g,'\\u003c')+'</script></body>');
 mkdirSync(dirname(inlineFile),{recursive:true});
 writeFileSync(inlineFile,standalone);
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
 await buildOfficePreview(process.argv[2]??'dist/office-preview',process.argv[3]);
