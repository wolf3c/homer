import {closeSync, cpSync, lstatSync, mkdirSync, mkdtempSync, openSync, readFileSync, readdirSync, renameSync, rmSync, rmdirSync, writeFileSync} from 'node:fs';
import {basename, dirname, join, resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {capabilityHome, usesHomerNativeHome, type Config} from './config.js';

import {renameArchiveSkillDisable} from './archive-skill-config.js';

export const archiveSkillName='homer-archive-task';
const oldArchiveSkillName='homer-archive-review';
const bundledSkills = ['homer-tool-management', 'homer-feedback', archiveSkillName] as const;
const source = fileURLToPath(new URL('../.codex/skills/', import.meta.url));

export function shouldSeedFirstLaunchSkills(config: Config) {
  return !config.desktopResources && !!config.appData && usesHomerNativeHome(config)
    && resolve(config.runtime) === join(resolve(config.appData), 'runtime')
    && resolve(capabilityHome(config)) === join(resolve(config.appData), 'codex');
}

function directoryExists(path: string) {
  const stat = lstatSync(path, {throwIfNoEntry: false});
  if (stat && !stat.isDirectory()) throw Error('first_launch_directory_symlink_or_not_directory');
  return !!stat;
}

function ensureDirectory(path: string) {
  if (!directoryExists(path)) mkdirSync(path, {mode: 0o700});
}

// A differently cased directory can resolve to the same path on macOS or Windows.
function exactDirectoryExists(path: string) {
  if (!directoryExists(path)) return false;
  if (!readdirSync(dirname(path)).includes(basename(path))) throw Error('skill_sync_path_case_mismatch');
  return true;
}

function copyBundledSkill(name: typeof bundledSkills[number], destination: string) {
  const directory = join(source, name);
  if (!lstatSync(join(directory, 'SKILL.md'), {throwIfNoEntry: false})?.isFile()) {
    throw Error('first_launch_skill_bundle_missing');
  }
  cpSync(directory, destination, {
    recursive: true, errorOnExist: true, force: false,
    filter: path => {
      if (basename(path) === '.DS_Store') return false;
      if (lstatSync(path).isSymbolicLink()) throw Error('first_launch_source_symlink');
      return true;
    },
  });
}

// The CLI seeds new conversations and leaves existing directories alone.
export function seedFirstLaunchSkills(home: string) {
  if (!directoryExists(home)) mkdirSync(home, {recursive: true});
  const parent = join(home, 'skills');
  ensureDirectory(parent);
  for (const name of bundledSkills) {
    const target = join(parent, name);
    if (directoryExists(target)) continue;
    const staging = mkdtempSync(join(parent, '.homer-seed-'));
    try {
      copyBundledSkill(name, join(staging, name));
      renameSync(join(staging, name), target);
    } finally {
      rmSync(staging, {recursive: true, force: true});
    }
  }
}

type SyncFailure = (skill: typeof bundledSkills[number] | 'skills', stage: string) => void;

function retireArchiveSkill(home:string,parent:string,staging:string) {
  const old=join(parent,oldArchiveSkillName);
  const retired=join(staging,'retired');
  const moved=exactDirectoryExists(old);
  if(moved) {
    if(exactDirectoryExists(retired))throw Error('skill_retirement_path_conflict');
    renameSync(old,retired);
  }
  try {
    const config=join(home,'config.toml');
    const nextConfig=join(staging,'next-config.toml');
    rmSync(nextConfig,{force:true});
    const stat=lstatSync(config,{throwIfNoEntry:false});
    if(stat) {
      if(!stat.isFile()||stat.nlink!==1)throw Error('skill_config_not_regular_file');
      const text=readFileSync(config,'utf8');
      const updated=renameArchiveSkillDisable(text,join(old,'SKILL.md'),join(parent,archiveSkillName,'SKILL.md'));
      if(updated!==text) {
        writeFileSync(nextConfig,updated,{mode:stat.mode&0o777,flag:'wx'});
        renameSync(nextConfig,config);
      }
    }
  } catch(error) {
    if(moved)renameSync(retired,old);
    throw error;
  }
  return retired;
}

// Only the verified desktop startup calls this, while holding the profile owner.
export function syncDesktopBundledSkills(home: string, onFailure: SyncFailure) {
  const parent = join(home, 'skills');
  const scratch = join(home, '.homer-bundled-skills');
  const marker = join(scratch, 'owner');
  try {
    ensureDirectory(home);
    if (!exactDirectoryExists(parent)) mkdirSync(parent, {mode: 0o700});
    if (!exactDirectoryExists(scratch)) mkdirSync(scratch, {mode: 0o700});
    const stat = lstatSync(marker, {throwIfNoEntry: false});
    if (!stat && readdirSync(scratch).length === 0) closeSync(openSync(marker, 'wx', 0o600));
    else if (!stat?.isFile() || stat.nlink !== 1 || stat.size !== 0 || !readdirSync(scratch).includes('owner')) {
      throw Error('skill_sync_scratch_unowned');
    }
  } catch {
    onFailure('skills', 'prepare');
    return;
  }

  for (const name of bundledSkills) {
    const target = join(parent, name);
    const staging = join(scratch, name);
    const next = join(staging, 'next');
    const previous = join(staging, 'previous');
    let stage = 'prepare';
    try {
      let installed = exactDirectoryExists(target);
      if (!exactDirectoryExists(staging)) mkdirSync(staging, {mode: 0o700});
      stage = 'recover';
      if (exactDirectoryExists(previous)) {
        if (installed) rmSync(previous, {recursive: true});
        else {
          renameSync(previous, target);
          installed = true;
        }
      }
      if (exactDirectoryExists(next)) rmSync(next, {recursive: true});
      stage = 'copy';
      copyBundledSkill(name, next);

      stage = 'migrate';
      const retired=name===archiveSkillName?retireArchiveSkill(home,parent,staging):undefined;
      stage = 'replace';
      if (installed) renameSync(target, previous);
      try {
        renameSync(next, target);
      } catch (error) {
        if (installed) {
          stage = 'restore';
          renameSync(previous, target);
          stage = 'replace';
        }
        throw error;
      }

      stage = 'cleanup';
      if (installed) rmSync(previous, {recursive: true});
      if(retired&&exactDirectoryExists(retired))rmSync(retired,{recursive:true});
      rmdirSync(staging);
    } catch {
      onFailure(name, stage);
    }
  }
}
