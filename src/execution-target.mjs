import path from 'node:path';
import { homedir } from 'node:os';
import { stat } from 'node:fs/promises';

/** Resolve the same execution directory for code, SQL discovery and shells.
 * A missing hook is not an implicit hook: it is only a local execution target.
 */
export function executionTarget(hook, configPath, home = homedir()) {
  if (hook == null) {
    if (typeof home !== 'string' || !path.isAbsolute(home))
      throw new Error('Watcher home directory is unavailable');
    const cwd = path.resolve(home);
    return {cwd,projectDir:cwd,nix:false,source:'home'};
  }
  if (typeof hook.folder !== 'string' || !hook.folder.trim())
    throw new Error('Invalid configured hook folder');
  const projectDir = path.resolve(path.dirname(configPath), hook.folder);
  const cwd = path.resolve(projectDir, hook.child_folder || '.');
  const relative = path.relative(projectDir,cwd);
  if (relative === '..' || relative.startsWith('..'+path.sep) || path.isAbsolute(relative))
    throw new Error('Hook child_folder escapes project folder');
  const nix = Boolean(hook.stages?.find(stage=>stage.type==='build')?.nix_flake ?? hook.nix_flake ?? false);
  return {cwd,projectDir,nix,source:'hook'};
}

export async function checkedExecutionTarget(hook, configPath, home = homedir()) {
  const target = executionTarget(hook,configPath,home);
  if (!(await stat(target.cwd).catch(()=>null))?.isDirectory())
    throw new Error((target.source==='home'?'Watcher home directory':'Hook working directory')+' not found: '+target.cwd);
  return target;
}

// Persistent shells remember their initial cwd, not the result of a deliberate
// cd within the shell. Preserve that state until the execution target changes.
export function shellMatchesExecutionTarget(shell,target) {
  return shell.cwd===target.cwd && Boolean(shell.nix)===target.nix;
}
