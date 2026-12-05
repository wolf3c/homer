import assert from 'node:assert/strict';
import test from 'node:test';
import {previewFileMime} from '../src/preview-local-html.js';
import {parseResourceReference,type PreviewTextAnnotation} from '../src/preview-reference.js';
import {officeRendererVersion,officeSlideExcerpt} from '../src/preview-office.js';
import {officeArchive,officeWorkbook} from './fixtures/office-workbook.js';

const source={kind:'message-file',messageId:'message-office',destination:'/tmp/sheet.xlsx',
  title:'sheet.xlsx',sha256:'a'.repeat(64)};
const note:unknown={id:'note-1',comment:'核对',text:'B2 = 900',
  anchor:{format:'preview-office-v1',representation:'office',office:'xlsx',sheet:3,sheetId:4,sheetName:'Visible',range:'B2:B3'}};
const reference={kind:'text',source,annotations:[note]};

test('only supported OOXML filenames are detected as Office ZIP candidates',()=>{
  const zip=Buffer.from([0x50,0x4b,0x03,0x04]);
  assert.equal(previewFileMime(zip,'Book.XLSX'),'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  assert.equal(previewFileMime(zip,'book.xlsm'),'application/zip');
  assert.equal(previewFileMime(Buffer.from('plain'),'book.xlsx'),'text/plain');
});

test('Office positions require a versioned original and a finite continuous range',()=>{
  assert.deepEqual(parseResourceReference(reference),reference);
  assert.throws(()=>parseResourceReference({...reference,source:{...source,sha256:undefined}}),/invalid_resource_reference/);
  const anchor=(note as PreviewTextAnnotation).anchor;
  for(const range of ['B3:B2','A1,C2','XFE1','A1048577','A1:XFD1048576']){
    assert.throws(()=>parseResourceReference({...reference,annotations:[{...note as object,anchor:{...anchor,range}}]}),/invalid_resource_reference/);
  }
});

test('background OOXML verification binds a range to its visible sheet and original cell values',async()=>{
  const {validateOfficeNotes}=await import('../src/preview-office-validation.js');
  const workbook=officeWorkbook();
  const original={id:'note-2',comment:'Review',text:'B2 = 900',
    anchor:{format:'preview-office-v1',representation:'office',office:'xlsx',sheet:1,sheetId:7,sheetName:'Second',range:'B2:B3'}} satisfies PreviewTextAnnotation;
  await validateOfficeNotes(workbook,'xlsx',[original]);
  for(const bad of [
    {...original,text:'B2 = 42'},
    {...original,anchor:{...original.anchor,sheetId:5}},
    {...original,text:'B2 = 444',anchor:{...original.anchor,sheet:2,sheetId:9,sheetName:'Hidden'}},
  ])await assert.rejects(validateOfficeNotes(workbook,'xlsx',[bad]),/preview_source_mismatch/);
  await assert.rejects(validateOfficeNotes(officeWorkbook(901),'xlsx',[original]),/preview_source_mismatch/);
  await assert.rejects(validateOfficeNotes(Buffer.from('not an archive'),'xlsx',[original]),/preview_source_mismatch/);
});

const packageTypes='http://schemas.openxmlformats.org/package/2006/content-types';
const packageRelationships='http://schemas.openxmlformats.org/package/2006/relationships';
const documentRelationships='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const officeAnchor={format:'preview-office-v1',representation:'office'} as const;

test('Word verification counts authored line breaks in paragraph offsets and excerpts',async()=>{
  const {validateOfficeNotes}=await import('../src/preview-office-validation.js');
  const document=officeArchive({
    '[Content_Types].xml':`<Types xmlns="${packageTypes}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>`,
    '_rels/.rels':`<Relationships xmlns="${packageRelationships}"><Relationship Id="rId1" Type="${documentRelationships}/officeDocument" Target="word/document.xml"/></Relationships>`,
    'word/document.xml':'<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>First line</w:t><w:br/><w:t>Second line</w:t></w:r></w:p><w:p><w:r><w:t>Next paragraph</w:t></w:r></w:p></w:body></w:document>',
  });
  const note=(text:string,parts:{path:number[];start:number;end:number}[])=>({
    id:'word-note',comment:'Review',text,anchor:{...officeAnchor,office:'docx',page:0,parts},
  } satisfies PreviewTextAnnotation);
  const first={path:[0],start:0,end:22},second={path:[0],start:11,end:22};
  await validateOfficeNotes(document,'docx',[
    note('First line\nSecond line',[first]),
    note('Second line',[second]),
    note('Second line\nNext',[second,{path:[1],start:0,end:4}]),
  ]);
  await assert.rejects(validateOfficeNotes(document,'docx',[note('Second line',[{...second,start:10,end:21}])]),/preview_source_mismatch/);
});

test('PowerPoint verification uses a renderer-bound index for tables with internal IDs',async()=>{
  const {validateOfficeNotes}=await import('../src/preview-office-validation.js');
  const presentation='http://schemas.openxmlformats.org/presentationml/2006/main';
  const drawing='http://schemas.openxmlformats.org/drawingml/2006/main';
  const mime='application/vnd.openxmlformats-officedocument.presentationml';
  const document=officeArchive({
    '[Content_Types].xml':`<Types xmlns="${packageTypes}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
      <Override PartName="/ppt/presentation.xml" ContentType="${mime}.presentation.main+xml"/>
      <Override PartName="/ppt/slides/slide1.xml" ContentType="${mime}.slide+xml"/></Types>`,
    '_rels/.rels':`<Relationships xmlns="${packageRelationships}"><Relationship Id="rId1" Type="${documentRelationships}/officeDocument" Target="ppt/presentation.xml"/></Relationships>`,
    'ppt/presentation.xml':`<p:presentation xmlns:p="${presentation}" xmlns:r="${documentRelationships}"><p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst><p:sldSz cx="9144000" cy="6858000"/></p:presentation>`,
    'ppt/_rels/presentation.xml.rels':`<Relationships xmlns="${packageRelationships}"><Relationship Id="rId1" Type="${documentRelationships}/slide" Target="slides/slide1.xml"/></Relationships>`,
    'ppt/slides/slide1.xml':`<p:sld xmlns:p="${presentation}" xmlns:a="${drawing}"><p:cSld><p:spTree><p:graphicFrame>
      <p:nvGraphicFramePr><p:cNvPr id="3" name="Synthetic table"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>
      <p:xfrm><a:off x="0" y="0"/><a:ext cx="1000" cy="1000"/></p:xfrm>
      <a:graphic><a:graphicData uri="${drawing}/table"><a:tbl><a:tblPr/><a:tblGrid><a:gridCol w="1000"/></a:tblGrid>
        <a:tr h="1000"><a:tc><a:txBody><a:bodyPr/><a:lstStyle/><a:p><a:r><a:t>Table cell</a:t></a:r></a:p></a:txBody><a:tcPr/></a:tc></a:tr>
      </a:tbl></a:graphicData></a:graphic></p:graphicFrame></p:spTree></p:cSld></p:sld>`,
  });
  const table={index:0,type:'table',origin:'slide',renderer:officeRendererVersion};
  const note=(object:typeof table&{id?:string})=>({
    id:'table-note',comment:'Review',text:officeSlideExcerpt(0,object),
    anchor:{...officeAnchor,office:'pptx',slide:0,object},
  } satisfies PreviewTextAnnotation);
  await validateOfficeNotes(document,'pptx',[note(table)]);
  for(const invalid of [{index:1},{renderer:'other'},{origin:'layout'},{type:'shape'},{id:'3'}]){
    await assert.rejects(validateOfficeNotes(document,'pptx',[note({...table,...invalid})]),/preview_source_mismatch/);
  }
});
