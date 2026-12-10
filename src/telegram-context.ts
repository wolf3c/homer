import type {ChannelSender} from './channel-plugin.js';

export type TelegramContextMessage={id:number;replyTo?:number;text?:string;author?:string;sender?:ChannelSender};

export async function telegramReplyContext(
  recent:readonly TelegramContextMessage[],trigger:TelegramContextMessage,quote:TelegramContextMessage|undefined,
  read:(id:number)=>Promise<TelegramContextMessage|undefined>,
){
  const context=new Map(recent.filter(message=>message.id<trigger.id).slice(-10).map(message=>[message.id,message]));
  let child=trigger;
  // Bound the work for exceptionally long chains.
  for(let depth=0;depth<16;depth++){
    const id=child.replyTo;
    if(!id||!Number.isSafeInteger(id)||id<1||id>=child.id)break;
    const direct=quote?.id===id?quote:undefined;
    const found=context.get(id)??await read(id).catch(()=>undefined);
    const parent=found?.id===id?found:direct;
    if(!parent)break;
    if(direct&&parent!==direct){
      const sender=parent.sender,quoted=direct.sender;
      const {sender:_sender,author:_author,...message}=parent;
      const text=direct.text??parent.text;
      if(sender?.id&&quoted?.id&&sender.id!==quoted.id){
        context.set(id,{...message,text});
      }else{
        const senderId=quoted?.id??sender?.id,name=quoted?.name??sender?.name;
        const author=name??direct.author??parent.author;
        context.set(id,{...message,text,
          ...(author?{author}:{}),...(senderId||name?{sender:{...(senderId?{id:senderId}:{}),...(name?{name}:{})}}:{})});
      }
    }else context.set(id,parent);
    child=parent;
  }
  return [...context.values()].filter(message=>message.text?.trim()).sort((a,b)=>a.id-b.id);
}
