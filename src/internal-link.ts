export const isHomerLink=(href:string)=>href.startsWith('#homer/');
const messagePrefix='#homer/v1/message/';
const messageId=/^[a-zA-Z0-9._~:-]{1,200}$/;

export function historyMessageHref(id:string){
 return messageId.test(id)?messagePrefix+encodeURIComponent(id):undefined;
}

export function historyMessageLinkId(href:string){
 if(!href.startsWith(messagePrefix))return;
 try{
  const id=decodeURIComponent(href.slice(messagePrefix.length));
  if(historyMessageHref(id)===href)return id;
 }catch{/* Invalid URI segment. */}
}
