import {createHash,randomUUID} from 'node:crypto';
import {unlinkSync} from 'node:fs';
import {isAbsolute,join} from 'node:path';
import type {DatabaseSync} from 'node:sqlite';
import {readMembershipAudio,runMembershipAudio} from './membership-audio.js';
import {runMembershipVideo,type VideoInput} from './membership-video.js';
import type {createMembershipTools} from './membership-web-tools.js';
import {MEDIA_POLICY} from './media-policy.js';
import {decodeMembershipImage,imageFormats} from './membership-image-files.js';
import {writeGeneratedImage} from './native-generated-files.js';
import {validateToolArguments} from './recursive-tools.js';
import {object} from './tools.js';
import type {Tool,ToolCall} from './engine.js';

export const imageModels=['gpt-image-2.5-sunburst','gpt-image-2.5-flare'] as const;
export const maxPromptLength=32_000;
const authorization={type:'string',minLength:1,maxLength:24000,description:'Quote the original user’s explicit permission for this paid generation, verbatim. A Worker assignment alone is insufficient; ask if the user’s intent is unclear.'};
const legacyImageTool:Tool={
  type:'function',name:'generate_image',
  description:'Generate one PNG from text, or use one authorized image as a reference or to edit it. Use only when the original user requests image generation or editing. Uses Homer membership credits. Prefer native image generation when available. If its result is unknown, do not switch to this tool. Use the authorized original file path for edits. Link the saved path in the final Markdown answer. Workers report the saved path to Main. Do not repeat an unconfirmed request; it may already have used credits.',
  inputSchema:{type:'object',required:['prompt','authorization'],additionalProperties:false,properties:{
    authorization,prompt:{type:'string',minLength:1,maxLength:maxPromptLength},
    model:{type:'string',enum:imageModels},
    image:{type:'string',minLength:1,maxLength:4096,description:'Absolute path of the original JPEG or PNG.'},
  }},
};
export const audioVoices=['gentle','narrator','bright','character'] as const;
const legacyAudioTool={
  type:'function',name:'generate_audio',
  description:`Read the supplied text aloud and save one MP3 using Homer membership credits. Only call for an explicit request for spoken audio. Keep the original wording. Optional preset voices are gentle (default, soft female), narrator (male narrator), bright (bright female), and character (expressive female). Use narrator for a male voice. Optional instructions control how this one recording is read. Link the saved path in the final Markdown answer. Workers report the saved path to Main. To resend a completed MP3, provide only its receipt. This uses no credits. If the result is unknown, report its receipt without submitting again.`,
  inputSchema:{type:'object',additionalProperties:false,properties:{
    authorization,receipt:{type:'string',pattern:'^audio-[a-f0-9-]{36}$',description:'Receipt of the saved MP3 to resend. Do not send input, voice, or instructions with it.'},
    input:{type:'string',description:'Exact text to read, at most 1,000 Unicode characters.'},
    voice:{type:'string',enum:audioVoices},
    instructions:{type:'string',description:'Optional direction for the delivery, at most 300 Unicode characters.'},
  }},
} satisfies Tool;
const legacyVideoTool={
  type:'function',name:'generate_video',
  description:`In Homer chat, generate one 5-second 720p 16:9 MP4 with sound from text using membership credits. Only submit when the user requests a video. Supply either prompt for a new video or receipt (the original task ID, local receipt, or "latest") to check and retrieve the original video without a new charge. For pending, interrupted, or unknown submissions, use the receipt and never automatically submit again. Main handles simple videos directly and links the saved file in the final Markdown answer. Workers report the saved path to Main.`,
  inputSchema:{type:'object',additionalProperties:false,properties:{authorization,prompt:{type:'string',minLength:1,maxLength:20_000},receipt:{type:'string',minLength:1,maxLength:42}}},
} satisfies Tool;

const basicTools=[legacyImageTool,legacyVideoTool],speechTools=[...basicTools,legacyAudioTool];
export const membershipMediaTools=(enabled:boolean,speech:boolean)=>enabled?(speech?speechTools:basicTools):[];
export const membershipMediaTool=(name:string)=>speechTools.some(tool=>tool.name===name);
export const mediaToolsHash=(tools:Tool[])=>createHash('sha256').update(JSON.stringify(tools)).digest('hex');
export const savedMediaTools=(hash:string|undefined)=>[basicTools,speechTools].find(tools=>mediaToolsHash(tools)===hash);

const imagePath={type:'string',minLength:1,maxLength:4096};
export const imageTool:Tool={
  type:'function',name:'generate_image',
  description:'Generate images from text or edit one authorized reference image. Use for an original user request to generate or edit images. Uses Homer membership credits. Prefer native image generation when available. Use this tool when the user requests membership generation, a membership model, or a parameter specific to this tool. If the result is unconfirmed, do not automatically submit it again or switch tools. Link every saved original; Workers report all saved paths to Main.',
  inputSchema:{type:'object',required:['prompt'],additionalProperties:false,properties:{
    prompt:{type:'string',minLength:1,maxLength:maxPromptLength},
    model:{type:'string',enum:imageModels,description:'Use Flare for speed or Sunburst for quality and fine detail (default). Honor the user’s explicit choice.'},
    image:{...imagePath,description:'Absolute path of the authorized original JPEG or PNG.'},
    markup:{...imagePath,description:'Optional transparent PNG overlay for image editing. Match the reference dimensions after orientation.'},
    n:{type:'integer',minimum:1,maximum:10,description:'Number of output images. Defaults to 1.'},
    size:{type:'string',pattern:'^(?:auto|[1-9][0-9]{0,3}x[1-9][0-9]{0,3})$',description:'Output size: auto or WIDTHxHEIGHT in pixels.'},
    quality:{type:'string',enum:['auto','low','medium','high','xhigh','max']},
    background:{type:'string',enum:['auto','opaque','transparent']},
    output_format:{type:'string',enum:imageFormats,description:'PNG by default. Use PNG or WebP for a transparent background.'},
  }},
};

const {authorization: _authorization, ...speechProperties}=legacyAudioTool.inputSchema.properties;
export const audioTool={...legacyAudioTool,inputSchema:{...legacyAudioTool.inputSchema,properties:speechProperties}} satisfies Tool;

export const videoTool:Tool={
  ...legacyVideoTool,
  description:'Generate an MP4 with sound using Homer membership credits. Use only for an original user request for video generation. Provide a prompt and optional authorized image paths. A last frame requires a first frame. Reference images cannot be combined with first or last frames. To retrieve a previous result without submitting again, provide only its original receipt, task ID, or "latest". Link the saved original; Workers report its path to Main.',
  inputSchema:{...legacyVideoTool.inputSchema,properties:{
    prompt:legacyVideoTool.inputSchema.properties.prompt,
    receipt:legacyVideoTool.inputSchema.properties.receipt,
    first_frame:{...imagePath,description:'Absolute path of the authorized first frame.'},
    last_frame:{...imagePath,description:'Absolute path of the authorized last frame.'},
    reference_images:{type:'array',minItems:1,maxItems:10,items:imagePath,description:'Absolute paths of authorized reference images in order.'},
    seconds:{type:'integer',minimum:2,maximum:30,description:'Defaults to 5 seconds.'},
    resolution:{type:'string',enum:['480P','720P','1080P'],description:'Defaults to 720P.'},
    ratio:{type:'string',enum:['16:9','9:16','1:1','4:3','3:4','21:9','adaptive'],description:'Defaults to 16:9.'},
  }},
};
export const mcpMediaTools=(speech:boolean)=>[imageTool,videoTool,...(speech?[audioTool]:[])];

type MediaContext={
  db:DatabaseSync;
  gateway:NonNullable<ReturnType<typeof createMembershipTools>>;
  tools:Tool[];
  conversation:string;
  worker?:string;
  sourceRequestId?:string;
  cwd:string;
  guard:()=>void;
  readReference:(path:string)=>{bytes:Buffer;mime:string};
  readSaved:(path:string)=>{bytes:Buffer;mime:string};
  validateSaved:(path:string)=>void;
};

export async function callMembershipMedia({tool,arguments:args}:ToolCall,context:MediaContext){
  const definition=context.tools.find(entry=>entry.name===tool);
  if(!definition)throw Error('tool_scope_denied');
  validateToolArguments(args,definition.inputSchema);
  const a=object(args);
  if(a.receipt===undefined&&!context.sourceRequestId)throw Error('membership_media_authorization_required');

  const {db,gateway,conversation,worker,sourceRequestId,cwd,guard,readReference,readSaved,validateSaved}=context;
  guard();
  if(tool===audioTool.name){
    const speech=gateway.audio.prepare(args);
    if(speech.receipt!==undefined)return readMembershipAudio(db,conversation,speech.receipt,readSaved,worker,sourceRequestId);
    return runMembershipAudio(db,gateway.audio,conversation,worker,cwd,speech,guard);
  }
  if(tool===videoTool.name)return runMembershipVideo(db,gateway.video,{conversation,worker},cwd,a as VideoInput,guard,validateSaved,readReference);

  const {model,format,encoded}=await gateway.image(args,path=>{
    if(!isAbsolute(path))throw Error('artifact_path_denied');
    const file=readReference(path);
    if(file.mime!=='image/png'&&file.mime!=='image/jpeg')throw Error('membership_image_reference_format');
    if(!file.bytes.length||file.bytes.length>MEDIA_POLICY.imageBytes)throw Error('media_size_limit');
    return file;
  },guard);
  const decoded=[] as Awaited<ReturnType<typeof decodeMembershipImage>>[];
  for(const item of encoded)decoded.push(await decodeMembershipImage(item,format));
  const images=[] as (ReturnType<typeof writeGeneratedImage>&{path:string})[];
  try{
    guard();
    for(const {bytes,mime} of decoded){
      const file=writeGeneratedImage(cwd,'image-'+randomUUID()+'.'+format,bytes,mime);
      images.push({...file,path:join(cwd,file.filename)});
    }
    return {...images[0]!,model,images};
  }catch{
    for(const {path} of images){try{unlinkSync(path);}catch{/* Preserve the output error. */}}
    throw Error('membership_image_output_unavailable');
  }
}
