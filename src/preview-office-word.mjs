export function officeWordParagraph(model,path){
  let body=model.body;
  for(let index=0;index<path.length;index+=3){
    const element=body[path[index]];
    if(index+1===path.length){
      if(element?.type!=='paragraph')return;
      return element.runs.map(run=>{
        if(['deletion','moveFrom'].includes(run.revision?.kind))return '';
        if(run.type==='text')return run.text;
        return run.type==='break'&&run.breakType==='line'?'\n':'';
      }).join('');
    }
    body=element?.type==='table'?element.rows[path[index+1]]?.cells[path[index+2]]?.content??[]:[];
  }
}
