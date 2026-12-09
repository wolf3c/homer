import {build} from 'vite';
import {createRequire} from 'node:module';
import {cpSync,mkdirSync} from 'node:fs';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';

const require=createRequire(import.meta.url);
const library=dirname(require.resolve('pdfjs-dist/package.json'));
const root=fileURLToPath(new URL('../ui/pdf-reader/',import.meta.url));
const outDir=fileURLToPath(new URL('../dist/pdf-preview/',import.meta.url));
await build({root,base:'./',configFile:false,logLevel:'warn',build:{
 outDir,emptyOutDir:true,target:'es2022',
 rolldownOptions:{external:['pdfjs-dist'],output:{paths:{'pdfjs-dist':'../vendor/pdf.mjs'}}},
}});
mkdirSync(join(outDir,'vendor'));
for(const name of ['pdf.mjs','pdf.worker.mjs'])cpSync(join(library,'build',name),join(outDir,'vendor',name));
for(const name of ['cmaps','standard_fonts','wasm','iccs','LICENSE'])cpSync(join(library,name),join(outDir,'vendor',name),{recursive:true});
