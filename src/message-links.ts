import { fromMarkdown } from 'mdast-util-from-markdown';
import {gfmFromMarkdown} from 'mdast-util-gfm';
import {mathFromMarkdown} from 'mdast-util-math';
import {gfm} from 'micromark-extension-gfm';
import {math} from 'micromark-extension-math';
import {webSourceUrl} from './preview-reference.js';
import {webMediaRoute} from './web-contract.js';
import {isHomerLink} from './internal-link.js';
export type MessageSource = { id: string; url: string; title: string; kind: 'reply-link' };
type LabelNode={type:string;value?:string;alt?:string|null;children?:readonly LabelNode[]};
interface Node extends LabelNode {url?:string;identifier?:string;children?:Node[];position?:{start:{offset:number};end:{offset:number}}}
const walk = (node:Node,visit:(node:Node)=>void) => {visit(node);node.children?.forEach(child=>walk(child,visit));};
export const parseMessageMarkdown=(markdown:string)=>fromMarkdown(markdown,{
  extensions:[gfm(),math()],mdastExtensions:[gfmFromMarkdown(),mathFromMarkdown()],
});
const parse=(markdown:string)=>parseMessageMarkdown(markdown) as Node;
export const markdownLinkLabel=(node:LabelNode):string=>node.value??node.alt??node.children?.map(markdownLinkLabel).join('')??'';

const previewSegmenter=new Intl.Segmenter(undefined,{granularity:'grapheme'});
function notificationParagraphText(node:Node):string{
  if(node.type==='text')return node.value??'';
  if(node.type==='break')return ' ';
  if(!['paragraph','strong','emphasis','delete'].includes(node.type))return '';
  return node.children?.map(notificationParagraphText).join('')??'';
}
export function notificationPreviewText(markdown:string):string|undefined{
  if(Buffer.byteLength(markdown)>16*1024)return;
  let paragraphs:Node[];
  try{paragraphs=parse(markdown).children??[];}catch{return;}
  for(const paragraph of paragraphs){
    const text=notificationParagraphText(paragraph).replace(/\s+/gu,' ').replace(/\p{Cc}/gu,'').trim();
    if(!text)continue;
    const segments:string[]=[];
    let bytes=0;
    for(const {segment} of previewSegmenter.segment(text)){
      bytes+=Buffer.byteLength(segment);
      if(segments.length===120||bytes>1021){
        const prefix=segments.slice(0,119).join('').trimEnd();
        return prefix?prefix+'…':undefined;
      }
      segments.push(segment);
    }
    return text;
  }
}

// Reserve the loopback server's routes. An explicit file URL disambiguates
// a disk file with the same spelling.
export function isMessageFileLink(destination:string){
  if(/^(?:file:|[a-z]:(?:[\\/]|%5c))/i.test(destination))return true;
  if(!/^\/(?![\\/])/.test(destination))return false;
  const path=new URL('http://localhost'+destination).pathname;
  return !/^(?:\/$|\/(?:api|assets|ui)\/|\/(?:connect|settings\/update|update-review\.(?:js|css)|preview\/interactive|branding\/homer\.png)$)/.test(path);
}
export function messageAttachmentDestination(destination:string){
  if(!/^\/api\/media\/[\w:-]+\/[\w-]+\/[1-9]\d*$/.test(destination))return;
  return webMediaRoute('GET',new URL('http://localhost'+destination))?.attachment;
}

export const messageFileLineSuffix=/:([0-9]+)(?::([0-9]+)|-([0-9]+))?$/;

// Markdown's rendered href URI-encodes whitespace, Unicode and bare percent
// signs. Accept those spellings and decode percent escapes exactly once.
export function decodeMessageLink(destination:string){
  try{return decodeURIComponent(destination.replace(/%(?![\da-f]{2})/gi,'%25'));}
  catch{return undefined;}
}

// A literal %23 belongs to the path. Split before decoding Markdown's href.
export function markdownFragment(raw:string){
  const index=raw.indexOf('#');
  if(index<0)return;
  const base=raw.slice(0,index);
  if(!/\.(?:md|markdown)$/i.test(decodeMessageLink(base)??''))return;
  const heading=decodeMessageLink(raw.slice(index+1));
  if(heading===undefined)return;
  if(!/^file:/i.test(raw)&&isMessageFileLink(raw)&&/[\\/]/.test(heading))return;
  return {base,heading};
}

export function sameFileLink(left:string,right:string){
  const a=markdownFragment(left),b=markdownFragment(right);
  const path=decodeMessageLink(a?.base??left);
  return path!==undefined&&path===decodeMessageLink(b?.base??right)&&a?.heading===b?.heading;
}

function fileLinks(root:Node,image=false,includeRelative=false){
  const definitions=new Map<string,Node>();
  walk(root,node=>{if(node.type==='definition'&&node.identifier&&!definitions.has(node.identifier))definitions.set(node.identifier,node);});
  const links:{node:Node;destination:string;definition?:Node}[]=[];
  walk(root,node=>{
    const definition=node.type===(image?'imageReference':'linkReference')?definitions.get(node.identifier??''):undefined;
    const destination=node.type===(image?'image':'link')?node.url:definition?.url;
    if(destination&&(includeRelative||isMessageFileLink(destination)||messageAttachmentDestination(destination)))links.push({node,destination,definition});
  });
  return links;
}

export function messageFileDestinations(markdown:string){
  return [...new Set(fileLinks(parse(markdown)).map(link=>link.destination))];
}

export function messageImageDestinations(markdown:string){
  return fileLinks(parse(markdown),true).map(link=>link.destination);
}

export function messageFileDestination(markdown:string,destination:string,image=false,includeRelative=false){
  return fileLinks(parse(markdown),image,includeRelative).find(link=>sameFileLink(link.destination,destination))?.destination;
}

type MarkdownEdits=Map<number,{end:number;text:string}>;
function setEdit(edits:MarkdownEdits,node:Node,text:string){
  if(node.position)edits.set(node.position.start.offset,{end:node.position.end.offset,text});
}
function applyEdits(markdown:string,edits:MarkdownEdits){
  for(const [start,edit] of [...edits].sort((a,b)=>b[0]-a[0]))markdown=markdown.slice(0,start)+edit.text+markdown.slice(edit.end);
  return markdown;
}
function homerLinkEdits(root:Node){
  const edits:MarkdownEdits=new Map();
  for(const {node,destination} of fileLinks(root,false,true)){
    if(isHomerLink(destination))setEdit(edits,node,markdownLinkLabel(node));
  }
  walk(root,node=>{if(node.type==='definition'&&node.url&&isHomerLink(node.url))setEdit(edits,node,'');});
  return edits;
}

export function externalFileMessage(markdown:string,stripLocalLinks:boolean,keepLabels=true){
  let root:Node;
  try{root=parse(markdown);}catch{return;}
  if(!stripLocalLinks)return containsNonWebMessageLink(root,markdown)?undefined:markdown;
  const edits:MarkdownEdits=new Map();
  const links=fileLinks(root);
  for(const {node,definition} of links){
    const name=markdownLinkLabel(node).trim();
    setEdit(edits,node,keepLabels?(!name||/[\\/]/.test(name)?'附件':name):'');
    if(definition)setEdit(edits,definition,'');
  }
  let text=applyEdits(markdown,edits);
  for(const {destination} of links){
    const path=decodeMessageLink(destination);
    if(path)text=text.replaceAll(path.replace(/^file:\/\//i,''),'附件');
    if(path!==destination)text=text.replaceAll(destination,'附件');
  }
  return hasNonWebMessageLink(text)?undefined:text.trim();
}

export function stripHomerMessageLinks(markdown:string){
  const edits=homerLinkEdits(parse(markdown));
  return edits.size?applyEdits(markdown,edits).trimEnd():markdown;
}

function containsNonWebMessageLink(root:Node,markdown:string){
  if(/\bfile:/i.test(markdown))return true;
  let found=false;
  walk(root,node=>{
    if(node.url&&['link','image','definition'].includes(node.type)&&!/^https?:\/\//i.test(node.url)&&
      (node.type==='image'||!isHomerLink(node.url)))found=true;
  });
  return found;
}
export function hasNonWebMessageLink(markdown:string){
  try{return containsNonWebMessageLink(parse(markdown),markdown);}
  catch{return true;} // Unverifiable Markdown stays in the main chat.
}

export function messageLinks(markdown: string): MessageSource[] {
  const root = fromMarkdown(markdown) as Node;
  const definitions = new Map<string, string>(), links: MessageSource[] = [], seen = new Set<string>();
  walk(root, n => { if (n.type === 'definition' && n.identifier && n.url) definitions.set(n.identifier, n.url); });
  const text = (node: Node): string => node.value ?? node.children?.map(text).join('') ?? '';
  walk(root, n => {
    if (!['link', 'linkReference'].includes(n.type)) return;
    const raw = n.url ?? definitions.get(n.identifier ?? '');
    if (!raw) return;
    const target = webSourceUrl(raw);
    if (!target) return;
    const url = target.href;
    if (seen.has(url)) return;
    seen.add(url);
    links.push({ id: `link-${links.length + 1}`, url, title: text(n).trim() || target.hostname, kind: 'reply-link' });
  });
  return links;
}

export function matchesMessageWebLink(markdown:string,source:{sourceId:string;url:string;title:string}){
 return messageLinks(markdown).some(link=>link.id===source.sourceId&&link.url===source.url&&link.title===source.title);
}
