const officeMimes={
  docx:'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xlsx:'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pptx:'application/vnd.openxmlformats-officedocument.presentationml.presentation',
} as const;
export type OfficeFormat=keyof typeof officeMimes;
export const officeRendererVersion='0.91.1';
export const officeResourceLimits={
  maxArchiveEntries:10000,
  maxArchiveEntryBytes:32*1024*1024,
  maxTotalInflatedBytes:128*1024*1024,
} as const;

export function officeFormat(filename:string):OfficeFormat|undefined{
  const suffix=/\.([^.]+)$/.exec(filename)?.[1]?.toLowerCase();
  return suffix==='docx'||suffix==='xlsx'||suffix==='pptx'?suffix:undefined;
}
export function officeMime(filename:string){
  const format=officeFormat(filename);
  return format&&officeMimes[format];
}
export type OfficeWordPart={path:number[];start:number;end:number};
type OfficePosition=
  | {office:'docx';page:number;parts:OfficeWordPart[]}
  | {office:'xlsx';sheet:number;sheetId:number;sheetName:string;range:string}
  | {office:'pptx';slide:number;object?:{id?:string;index:number;origin:string;type:string;renderer:string}};
export type PreviewOfficeAnchor=OfficePosition&{format:'preview-office-v1';representation:'office'};

export function officeCellRef(row:number,column:number){
  let letters='';
  while(column>0){
    column--;
    letters=String.fromCharCode(65+column%26)+letters;
    column=Math.floor(column/26);
  }
  return letters+row;
}

export function officeRange(value:string){
  const parse=(ref:string)=>{
    const match=/^([A-Z]{1,3})([1-9][0-9]{0,6})$/.exec(ref);
    if(!match)return;
    const col=Array.from(match[1]!).reduce((n,c)=>n*26+c.charCodeAt(0)-64,0),row=Number(match[2]);
    if(row<=1048576&&col<=16384)return {row,col};
  };
  const [first,last=first,extra]=value.split(':');
  if(!first||!last||extra!==undefined)return;
  const a=parse(first),b=parse(last);
  if(!a||!b||a.row>b.row||a.col>b.col||(b.row-a.row+1)*(b.col-a.col+1)>256)return;
  return {top:a.row,left:a.col,bottom:b.row,right:b.col,first};
}

export function officeCellExcerpt(row:number,col:number,value:string|number|boolean|null,formula?:string){
  if(value===null&&formula===undefined)return;
  return officeCellRef(row,col)+' = '+(value===null?'（无缓存值）':String(value));
}

export function officeSlideExcerpt(slide:number,object?:{id?:string;index:number;type:string}){
  return '第 '+(slide+1)+' 张幻灯片'+(object?' · '+object.type+' '+(object.id??'#'+(object.index+1)):'');
}
