import {parentPort,workerData} from 'node:worker_threads';
import {
  materializeDocxDocument, materializePptxPresentation, openXlsxWorkbook,
} from '@silurus/ooxml/node';
import {officeWordParagraph} from './preview-office-word.mjs';

const {bytes,format,notes,resourceLimits,renderer}=workerData;
const options={resourceLimits};
const normalize=text=>text.replace(/\s+/gu,' ').trim();

async function word(){
  const model=await materializeDocxDocument(bytes,options);
  return !model.parseError&&notes.every(({anchor,text})=>{
    let previous;
    const segments=[];
    for(const {path,start,end} of anchor.parts){
      if(previous){
        const difference=path.findIndex((index,i)=>index!==previous[i]);
        if(difference<0||path[difference]<=previous[difference])return false;
      }
      const paragraph=officeWordParagraph(model,path);
      if(paragraph===undefined||end>paragraph.length)return false;
      segments.push(paragraph.slice(start,end));
      previous=path;
    }
    return normalize(segments.join('\n'))===normalize(text);
  });
}

async function slides(){
  const model=await materializePptxPresentation(bytes,options);
  return notes.every(({anchor,text})=>{
    const slide=model.slides[anchor.slide];
    if(!slide||slide.parseError)return false;
    const object=anchor.object;
    const label='第 '+(anchor.slide+1)+' 张幻灯片';
    if(!object)return text===label;
    if(object.origin!=='slide'||text!==label+' · '+object.type+' '+(object.id??'#'+(object.index+1)))return false;
    return slide.elements.filter((element,index)=>{
      if(element.type!==object.type||slide.elementSources?.[index]?.origin!==object.origin)return false;
      // Silurus exposes shapeId only for shapes in its selection context.
      const shapeId=element.type==='shape'?element.id:undefined;
      return object.id!==undefined?shapeId===object.id:
        object.renderer===renderer&&shapeId===undefined&&index===object.index;
    }).length===1;
  });
}

async function workbook(){
  const model=await openXlsxWorkbook(bytes,options);
  try{
    const {workbook,sharedStrings}=model.workbookIndex;
    if(workbook.parseError)return false;
    const groups=new Map();
    for(const note of notes){
      const sheet=workbook.sheets[note.anchor.sheet];
      if(!sheet||sheet.visibility||sheet.sheetId!==note.anchor.sheetId||sheet.name!==note.anchor.sheetName)return false;
      const list=groups.get(note.anchor.sheet)??[];
      list.push({note,lines:[]});
      groups.set(note.anchor.sheet,list);
    }
    for(const [index,selections] of groups){
      let hiddenColumns;
      for await(const chunk of model.worksheetRows(index)){
        if(chunk.kind==='finished'){
          if(chunk.worksheet.parseError||chunk.worksheet.isChartSheet||chunk.worksheet.isDialogSheet)return false;
          hiddenColumns=chunk.worksheet.colHidden;
          continue;
        }
        for(const row of chunk.rows){
          if(row.hidden)continue;
          for(const cell of row.cells){
            for(const {note,lines} of selections){
              const {left,right,top,bottom}=note.bounds;
              if(cell.col<left||cell.col>right||cell.row<top||cell.row>bottom)continue;
              const raw=cell.value;
              const value=raw.type==='number'?raw.number:raw.type==='bool'?raw.bool:raw.type==='error'?raw.error:
                raw.type==='text'?raw.text:raw.type==='shared'?sharedStrings[raw.si]?.text??null:null;
              if(value!==null||cell.formula!==undefined)lines.push([cell.row,cell.col,value]);
            }
          }
        }
      }
      for(const {note,lines} of selections){
        lines.sort(([row,col],[otherRow,otherCol])=>row-otherRow||col-otherCol);
        const excerpt=lines.filter(([,col])=>!hiddenColumns?.[col]).map(([row,col,value])=>{
          let letters='';
          for(let n=col;n>0;n=Math.floor((n-1)/26))letters=String.fromCharCode(65+(n-1)%26)+letters;
          return letters+row+' = '+(value===null?'（无缓存值）':String(value));
        }).join('\n')||note.anchor.range;
        if(excerpt!==note.text)return false;
      }
    }
    return true;
  }finally{await model.close();}
}

try{
  const verify={docx:word,pptx:slides,xlsx:workbook}[format];
  parentPort.postMessage(!!verify&&await verify());
}catch{
  parentPort.postMessage(false);
}
