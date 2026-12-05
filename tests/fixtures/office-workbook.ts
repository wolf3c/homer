import {crc32,deflateRawSync} from 'node:zlib';

// The fixture has two visible worksheets and a very hidden one. Both
// visible sheets use the same coordinates and the second merges B2:B3.
export function officeWorkbook(second=900){
 const type='http://schemas.openxmlformats.org/package/2006/content-types';
 const relationships='http://schemas.openxmlformats.org/package/2006/relationships';
 const docRelationships='http://schemas.openxmlformats.org/officeDocument/2006/relationships';
 const sheet='http://schemas.openxmlformats.org/spreadsheetml/2006/main';
 const mime='application/vnd.openxmlformats-officedocument.spreadsheetml';
 const entries={
  '[Content_Types].xml':`<Types xmlns="${type}"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/xl/styles.xml" ContentType="${mime}.styles+xml"/>
  <Override PartName="/xl/workbook.xml" ContentType="${mime}.sheet.main+xml"/>
  ${[1,2,3].map(index=>`<Override PartName="/xl/worksheets/sheet${index}.xml" ContentType="${mime}.worksheet+xml"/>`).join('')}</Types>`,
  '_rels/.rels':`<Relationships xmlns="${relationships}"><Relationship Id="rId1" Type="${docRelationships}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
  'xl/styles.xml':`<styleSheet xmlns="${sheet}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts>
    <fills count="1"><fill><patternFill patternType="none"/></fill></fills><borders count="1"><border/></borders>
    <cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellXfs></styleSheet>`,
  'xl/workbook.xml':`<workbook xmlns="${sheet}" xmlns:r="${docRelationships}"><sheets>
  <sheet name="First" sheetId="5" r:id="rId1"/><sheet name="Second" sheetId="7" r:id="rId2"/>
  <sheet name="Hidden" sheetId="9" state="veryHidden" r:id="rId3"/></sheets></workbook>`,
  'xl/_rels/workbook.xml.rels':`<Relationships xmlns="${relationships}">${[1,2,3].map(index=>
    `<Relationship Id="rId${index}" Type="${docRelationships}/worksheet" Target="worksheets/sheet${index}.xml"/>`).join('')}<Relationship Id="rId4" Type="${docRelationships}/styles" Target="styles.xml"/></Relationships>`,
  ...Object.fromEntries([42,second,444].map((value,index)=>[`xl/worksheets/sheet${index+1}.xml`,
   `<worksheet xmlns="${sheet}"><sheetData><row r="2"><c r="B2"><v>${value}</v></c></row></sheetData>
   ${index===1?'<mergeCells count="1"><mergeCell ref="B2:B3"/></mergeCells>':''}</worksheet>`])),
 };
 return officeArchive(entries);
}

export function officeArchive(entries:Record<string,string>){
 const local:Buffer[]=[],central:Buffer[]=[];
 let offset=0,centralSize=0;
 for(const [path,value] of Object.entries(entries)){
  const name=Buffer.from(path),data=Buffer.from(value),packed=deflateRawSync(data),crc=crc32(data);
  const header=Buffer.alloc(30),entry=Buffer.alloc(46);
  header.writeUInt32LE(0x04034b50);header.writeUInt16LE(20,4);header.writeUInt16LE(8,8);
  header.writeUInt32LE(crc,14);header.writeUInt32LE(packed.length,18);header.writeUInt32LE(data.length,22);header.writeUInt16LE(name.length,26);
  entry.writeUInt32LE(0x02014b50);entry.writeUInt16LE(20,4);header.copy(entry,6,4);
  entry.writeUInt32LE(offset,42);
  local.push(header,name,packed);central.push(entry,name);
  offset+=header.length+name.length+packed.length;centralSize+=entry.length+name.length;
 }
 const end=Buffer.alloc(22),count=Object.keys(entries).length;
 end.writeUInt32LE(0x06054b50);end.writeUInt16LE(count,8);end.writeUInt16LE(count,10);
 end.writeUInt32LE(centralSize,12);end.writeUInt32LE(offset,16);
 return Buffer.concat([...local,...central,end]);
}
