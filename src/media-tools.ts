import type { Tool } from './engine.js';
export const MEDIA_TOOLS:Tool[]=[{type:'function',name:'runtime_capabilities',description:'读取当前运行版本与模型的实际媒体能力和限制。回答能否看图、听语音或发成果前应查询；不得把协议类型当成真实收发验收。',inputSchema:{type:'object',properties:{},additionalProperties:false}}];
export const WORKER_FILE_TOOLS:Tool[]=[
 {type:'function',name:'stage_file_result',description:'将原件显式导出到当前执行目录，返回保存回执。传入获准原件的绝对路径，以及当前平台合法的单个目标文件名。',inputSchema:{type:'object',properties:{filename:{type:'string',minLength:1},path:{type:'string',minLength:1,maxLength:4096}},required:['filename','path'],additionalProperties:false}},
];
