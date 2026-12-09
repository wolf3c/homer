import {copyFileSync} from 'node:fs';
copyFileSync(new URL('../src/media-documents.py',import.meta.url),new URL('../dist/media-documents.py',import.meta.url));
for(const name of ['preview-office-worker.mjs','preview-office-word.mjs','preview-pdf-worker.mjs'])
  copyFileSync(new URL('../src/'+name,import.meta.url),new URL('../dist/'+name,import.meta.url));
