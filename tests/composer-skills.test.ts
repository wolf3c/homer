import assert from 'node:assert/strict';
import {chmod, mkdir, mkdtemp, realpath, rm, symlink, writeFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {tmpdir} from 'node:os';
import {test} from 'node:test';
import {ComposerSkills} from '../src/composer-skills.js';
import {createWebChat} from '../src/web-chat.js';
import {homerWebBridge} from '../src/web-homer.js';
import {fixture,until} from './fixtures/worker-chat-host.js';
import {openTaskWorker} from './fixtures/open-task-worker.js';
import {callEngineMcp} from './fixtures/host-mcp-call.js';

test('configured layouts, unopened projects and native metadata stay within the discovery roots',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'homer-composer-skills-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  // Use canonical paths for the native fixture on macOS.
  const root=await realpath(temp),workspace=join(root,'workspace'),profile=join(root,'codex');
  const put=async (...components:string[])=>{
    const folder=join(root,...components);
    await mkdir(folder,{recursive:true});
    const path=join(folder,'SKILL.md');
    await writeFile(path,'Synthetic body never read by discovery.');
    return path;
  };
  const first=await put('workspace','project-a','.agents','skills','review');
  const plus=await put('workspace','project-a','.agents','skills','check+extra');
  const second=await put('workspace','project-b','arbitrary','review');
  const outside=await put('outside','escaped');
  const privateSkill=await put('workspace','project-b','.codex','private','private-skill');
  const plugin=await put('codex','plugins','cache','market','slides','1','skills','planning');
  await mkdir(join(profile,'plugins','cache','market','slides','1','.codex-plugin'));
  await writeFile(join(profile,'plugins','cache','market','slides','1','.codex-plugin','plugin.json'),
    JSON.stringify({name:'slides',interface:{displayName:'项目 · project-a'}}));
  const secondPlugin=await put('codex','plugins','cache','market','slides','2','skills','planning');
  await writeFile(join(profile,'plugins','cache','market','slides','2','plugin.json'),
    JSON.stringify({name:'slides',extensions:{'com.openai':{interface:{displayName:'Synthetic Slides Advanced'}}}}));
  const system=await put('codex','skills','.system','skill-creator');
  const disabled=await put('workspace','project-b','.codex','skills','disabled');
  await mkdir(join(root,'home','.agents'),{recursive:true});
  await symlink(join(root,'outside'),join(root,'home','.agents','skills'),'dir');
  await symlink(join(root,'outside','escaped'),join(workspace,'project-a','.agents','skills','linked'),'dir');
  const picker=new ComposerSkills(workspace,[
    {base:join(root,'home'),layout:['.agents','skills'],source:'个人'},
    {base:profile,layout:['plugins','cache'],source:'插件',nativeOnly:true},
    {base:profile,layout:['skills','.system'],source:'系统'},
  ],{index:async()=>[]});
  const known=[join(workspace,'project-a')];
  const cold=await picker.list(workspace,undefined,known);
  assert.equal(cold.items.find(row=>row.name==='check+extra')?.projectName,'project-a');
  assert.ok(cold.items.filter(row=>row.name==='review').some(row=>row.projectName===undefined));
  assert.equal(cold.limited,true);
  assert.deepEqual(cold.items.filter(row=>row.name==='review').map(row=>picker.select(workspace,row.id,known).path).sort(),[first,second]);
  const plusSkill=cold.items.find(row=>row.name==='check+extra');
  assert.ok(plusSkill);
  assert.equal(picker.select(workspace,plusSkill.id,known).path,plus);
  assert.ok(cold.items.some(row=>row.name==='skill-creator'));
  assert.ok(!cold.items.some(row=>['escaped','linked','planning'].includes(row.name)));
  const hot=await picker.list(workspace,{cwd:workspace,data:[{cwd:workspace,skills:[
    {name:'review-native',path:first,enabled:true,scope:'repo',description:'Native description'},
    {name:'slides:planning',path:plugin,enabled:true,scope:'user',pluginId:'slides@market'},
    {name:'slides:planning',path:secondPlugin,enabled:true,scope:'user',pluginId:'slides@market'},
    {name:'skill-creator',path:system,enabled:true,scope:'system'},
    {name:'disabled',path:disabled,enabled:false,scope:'repo'},
    {name:'escaped',path:outside,enabled:true,scope:'repo'},
    {name:'private-skill',path:privateSkill,enabled:true,scope:'repo'},
  ]}]},known);
  assert.ok(hot.items.every(item=>!Object.hasOwn(item,'path')));
  assert.equal(hot.items.find(row=>row.name==='review-native')?.description,'Native description');
  assert.equal(hot.items.find(row=>row.name==='review-native')?.projectName,'project-a');
  const pluginRow=hot.items.find(row=>row.source.endsWith('项目 · project-a')&&row.name==='slides:planning');
  assert.match(pluginRow?.source??'',/^[①②] · 项目 · project-a$/u);
  assert.equal(pluginRow?.projectName,undefined);
  assert.equal(pluginRow?.displayName,'planning');
  assert.equal(picker.select(workspace,pluginRow!.id,known).path,plugin);
  const secondRow=hot.items.find(row=>row.source.endsWith('Synthetic Slides Advanced'));
  assert.ok(secondRow&&secondRow.source[0]!==pluginRow!.source[0]);
  assert.equal(picker.select(workspace,secondRow.id,known).path,secondPlugin);
  assert.equal(hot.items.filter(row=>row.name==='review').length,1);
  assert.ok(!hot.items.some(row=>['escaped','disabled','private-skill'].includes(row.name)));
  assert.throws(()=>picker.select(join(workspace,'project-a'),hot.items[0]!.id),/skill_candidate_unavailable/);
});

test('the home directory itself is not disclosed as a project name',async t=>{
  const home=await realpath(await mkdtemp(join(tmpdir(),'homer-private-home-')));
  t.after(()=>rm(home,{recursive:true,force:true}));
  const folder=join(home,'.codex','skills','review');
  await mkdir(folder,{recursive:true});
  await writeFile(join(folder,'SKILL.md'),'Synthetic fixture');
  const picker=new ComposerSkills(home,[],{facts:async()=>({home,folders:[]}),index:async()=>[]});
  const cold=await picker.list(home);
  assert.equal(cold.items.find(item=>item.name==='review')?.source,'文件发现');
  assert.equal(cold.items.find(item=>item.name==='review')?.projectName,undefined);
});

test('queued Skill choice survives text edit, same-name replacement, service restart and Worker dispatch',async t=>{
  const f=fixture();
  t.after(()=>f.close());
  await f.app.start();
  const main=f.engines[0]!,cwd=main.options.cwd;
  const a={name:'review',path:join(cwd,'A','.agents','skills','review','SKILL.md')};
  const b={name:'review',path:join(cwd,'B','.agents','skills','review','SKILL.md')};
  const input={requestId:'synthetic-pick',text:'$review',skills:[a]};
  const accepted=f.app.inputs.accept(input);
  assert.equal(f.app.inputs.accept(input).fresh,false);
  assert.throws(()=>f.app.inputs.accept({...input,skills:[b]}),/request_id_conflict/);
  const scope={threadId:f.app.store.meta('mainThread')!,readEpoch:f.app.webReadEpoch};
  const chat=createWebChat(homerWebBridge(f.app));
  const first=f.app.inputs.edit({...scope,requestId:input.requestId,operationId:'edit-text',expectedRevision:accepted.revision!,input:{requestId:input.requestId,text:'整理 $review'}});
  assert.deepEqual(f.app.inputs.list()[0]?.input.skills,[a]);
  const cleared=f.app.inputs.edit({...scope,requestId:input.requestId,operationId:'clear-skill',expectedRevision:first.revision,input:{...input,text:'整理文字',skills:[]}});
  assert.equal(f.app.inputs.list()[0]?.input.skills,undefined);
  f.app.inputs.edit({...scope,requestId:input.requestId,operationId:'replace-skill',expectedRevision:cleared.revision,input:{...input,text:'整理 $review',skills:[b]}});
  const pending=await chat('history.queue',{view:'dispatch-v1',readEpoch:scope.readEpoch});
  assert.ok(!JSON.stringify(pending).includes(b.path));
  await mkdir(join(cwd,'B'));
  let mainSkills;
  f.setScript(async (engine,text)=>{
    if(text.includes(b.path)){
      mainSkills=engine.skills;
      await openTaskWorker(engine,'Synthetic review','Review synthetic project',{workingDirectory:join(cwd,'B')});
    }
    return {status:'completed',text:'Synthetic receipt'};
  });
  await f.restart(reopened=>{
    assert.deepEqual(reopened.inputs.list()[0]?.input.skills,[b]);
    assert.ok(reopened.history.list(scope.threadId).every(message=>!message.skills));
  });
  await until(()=>f.engines.some(engine=>engine.options.role==='worker'&&!!engine.input));
  const worker=f.engines.find(engine=>engine.options.role==='worker')!;
  assert.deepEqual(mainSkills,[b]);
  assert.deepEqual(worker.skills,[b]);
  assert.equal(worker.options.cwd,join(cwd,'B'));
  assert.ok(f.inputs.some(text=>text.includes(b.path)));
});

test('only a confirmed changed directory carries the originating Skill into the same Worker follow-up',async t=>{
  for(const changeDirectory of [false,true])await t.test(changeDirectory?'changed directory':'unchanged directory',async t=>{
    const f=fixture();
    t.after(()=>f.close());
    const workspace=f.app.config.workspace;
    const cwd=await realpath(workspace);
    const next=join(cwd,'next');
    await mkdir(next);
    const ref={name:'review',path:join(next,'.codex','skills','review','SKILL.md')};
    let workerId='',followed=false;
    f.setScript(async(main,text)=>{
      if(!workerId){
        assert.deepEqual(main.skills,[ref]);
        workerId=(await openTaskWorker(main,'Synthetic project')).workerId;
      }else if(!followed&&text.includes('"kind":"worker_reply"')){
        followed=true;
        await main.call('worker_message',{workerId,message:'Continue in the selected directory.'});
      }
      return {status:'completed',text:'Synthetic receipt'};
    });
    await f.app.start();
    f.app.submitMessage({requestId:'synthetic-directory-change',text:'Use the chosen Skill.',skills:[ref]});
    const workers=()=>f.engines.filter(engine=>engine.options.role==='worker');
    await until(()=>!!workers()[0]?.finish);
    const first=workers()[0]!;
    assert.deepEqual(first.skills,[ref]);
    if(changeDirectory)await callEngineMcp(first,'work_directory',{path:next});
    first.finish!({status:'completed',text:'Ready to continue.',messages:[{itemId:'first',phase:'final_answer',text:'Ready to continue.'}]});
    await until(()=>!!workers()[1]?.finish);
    const second=workers()[1]!;
    assert.equal(second.options.cwd,changeDirectory?next:cwd);
    assert.deepEqual(second.skills,changeDirectory?[ref]:undefined);
    second.finish!({status:'completed',text:'Finished.'});
    await f.app.idle();
  });
});

test('multi-root file discovery keeps verified index hits and independent fallback',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'homer-skill-roots-'));
  t.after(async()=>{
    await chmod(join(temp,'volume','unopened','restricted'),0o700).catch(()=>{});
    await rm(temp,{recursive:true,force:true});
  });
  const root=await realpath(temp);
  const make=async (...parts:string[])=>{
    const folder=join(root,...parts);
    await mkdir(folder,{recursive:true});
    const file=join(folder,'SKILL.md');
    await writeFile(file,'Synthetic fixture.');
    return file;
  };
  const main=await make('other-project','.agents','skills','main');
  const unopened=await make('volume','unopened','other','unopened');
  const personal=await make('home','.claude','skills','personal');
  const cached=await make('profile','plugins','cache','market','plugin','1','skills','cached');
  const outside=await make('volume-other','private','outside');
  const indexHidden=await make('volume','unopened','.codex','private','hidden');
  const restricted=process.platform!=='win32'&&process.getuid?.()!==0
    ?await make('volume','unopened','restricted'):undefined;
  if(restricted){
    await chmod(dirname(restricted),0o100);
  }
  const workspace=join(root,'workspace'),external=join(root,'other-project');
  await mkdir(workspace);
  const queries:string[][]=[];
  const picker=new ComposerSkills(workspace,[
    {base:join(root,'home'),layout:['.claude','skills'],source:'文件发现 · Claude Code'},
    {base:join(root,'profile'),layout:['plugins','cache'],source:'文件发现 · 插件',recursive:true},
  ],{facts:async()=>({home:join(root,'home'),folders:[],localVolumes:[join(root,'volume')],
    nonLocalVolumes:[join(root,'volume-other')]}),index:async roots=>{
      queries.push([...roots]);
      return [unopened,outside,indexHidden,...(restricted?[restricted]:[]),join(root,'volume','unopened','missing','SKILL.md')];
    }});

  const known=[join(root,'volume-other')];
  const entries=await picker.list(external,undefined,known);
  assert.ok(queries[0]?.includes(external));
  assert.ok(queries[0]?.includes(join(root,'volume','unopened')));
  assert.deepEqual(entries.items.map(row=>picker.select(external,row.id,known).path).sort(),[main,unopened,personal,cached].sort());
  assert.ok(!queries[0]?.includes(known[0]!));
  assert.throws(()=>picker.select(external,entries.items[0]!.id),/skill_candidate_unavailable/);
  const fallback=new ComposerSkills(workspace,[],{facts:async()=>({home:join(root,'home'),folders:[],localVolumes:[join(root,'volume')]}),
    index:async()=>{throw Error('index_offline');}});
  assert.deepEqual((await fallback.list(external)).items.map(row=>row.name).sort(),['main','personal','unopened']);
});

test('platform index commands use bounded scopes and only project paths',async()=>{
  const {indexedSkillFiles}=await import('../src/composer-skill-index.js');
  const mac:string[][]=[];
  const files=await indexedSkillFiles(['/synthetic/a','/synthetic/b'],500,undefined,'darwin',async(file,args,options)=>{
    assert.equal(file,'/usr/bin/mdfind');
    assert.ok(Number(options.timeout)<=500);
    mac.push(args);
    if(args[2]==='/synthetic/b')throw Error('timeout');
    return {stdout:'/synthetic/a/skill/SKILL.md\0'};
  });
  assert.deepEqual(files,['/synthetic/a/skill/SKILL.md']);
  assert.deepEqual(mac.map(args=>args.slice(0,3)),[['-0','-onlyin','/synthetic/a'],['-0','-onlyin','/synthetic/b']]);
  const windows=await indexedSkillFiles(["C:\\Skill Space","D:\\Team's"],500,undefined,'win32',async(file,args,options)=>{
    assert.equal(file,'powershell.exe');
    assert.match(String(options.env?.HOMER_SKILL_INDEX_QUERY),/SELECT TOP 401 System.ItemUrl FROM SystemIndex WHERE System.FileName = 'SKILL.md'/);
    assert.match(String(options.env?.HOMER_SKILL_INDEX_QUERY),/SCOPE='file:C:\/Skill Space'/);
    assert.match(String(options.env?.HOMER_SKILL_INDEX_QUERY),/SCOPE='file:D:\/Team''s'/);
    assert.match(args.at(-1)!,/0x441000/);
    return {stdout:'file:///C:/Skill%20Space/name/SKILL.md\r\n'};
  });
  assert.deepEqual(windows,['C:\\Skill Space\\name\\SKILL.md']);
});

test('a superseded discovery stops the index and cannot publish stale candidates',async t=>{
  const temp=await mkdtemp(join(tmpdir(),'homer-skill-scope-'));
  t.after(()=>rm(temp,{recursive:true,force:true}));
  const root=await realpath(temp),a=join(root,'a'),b=join(root,'b');
  await Promise.all([mkdir(a),mkdir(b)]);
  let indexEntered!:()=>void;
  const entered=new Promise<void>(resolve=>{indexEntered=resolve;});
  const picker=new ComposerSkills(a,[],{index:async(roots,_timeout,signal)=>{
    if(roots[0]!==a)return [];
    indexEntered();
    return new Promise(resolve=>signal!.addEventListener('abort',()=>resolve([]),{once:true}));
  }});
  const old=picker.list(a);
  const invalidated=assert.rejects(old,/skill_candidates_unavailable/);
  await entered;
  await picker.list(b);
  await invalidated;
});

test('the chat contract keeps literal Skill syntax separate from structured references',async t=>{
  const f=fixture();
  t.after(()=>f.close());
  const turns:{text:string;skills:unknown}[]=[];
  f.setScript(async(engine,text)=>{
    turns.push({text,skills:engine.skills});
    return {status:'completed',text:'Synthetic receipt'};
  });
  await f.app.start();
  const chat=createWebChat(homerWebBridge(f.app));
  const threadId=f.app.store.meta('mainThread')!;
  const text=':skill[review]{name=review-ui}';
  await assert.rejects(()=>chat('composer.skills',{threadId,readEpoch:'wrong-epoch'}),/history_epoch_changed/);
  await chat('messages.submit',{requestId:'literal-skill',text});
  await until(()=>turns.some(turn=>turn.text===text));
  assert.deepEqual(turns.find(turn=>turn.text===text),{text,skills:undefined});
  const references=[{name:'review',path:join(f.app.config.workspace,'unlisted','SKILL.md')}];
  await chat('messages.submit',{requestId:'structured-skill',text,skills:references});
  await until(()=>turns.some(turn=>turn.text.includes('本条消息附带的 Skill 引用')));
  const structured=turns.find(turn=>turn.text.includes('本条消息附带的 Skill 引用'))!;
  assert.deepEqual(structured.skills,references);
  assert.ok(structured.text.includes(JSON.stringify(references)));
});
