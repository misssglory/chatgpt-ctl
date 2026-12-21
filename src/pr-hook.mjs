import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export function githubRepo(remote) {
  return /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+?)(?:\.git)?\/?$/i.exec(remote.trim())?.[1];
}

export function pullLinks(message) {
  if (message.role !== 'assistant') return [];
  const links = new Set();
  for (const href of message.pullLinks ?? []) {
    const match = /^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/([1-9]\d*)(?:[/?#]|$)/i.exec(href);
    if (match) links.add('https://github.com/'+match[1]+'/pull/'+match[2]);
  }
  return [...links];
}

export async function buildAndMerge(pr, folder, run, stage, build) {
  const remote = (await run(['git','remote','get-url','origin'],folder)).trim();
  const repo = githubRepo(remote);
  if (!repo || !pr.toLowerCase().startsWith('https://github.com/'+repo.toLowerCase()+'/pull/'))
    throw new Error('PR repository does not match the project origin');
  const number = pr.split('/').pop();
  if (!/^[1-9]\d*$/.test(number)) throw new Error('Invalid PR number');
  const view = async () => JSON.parse(await run(['gh','pr','view',pr,'--json','state,headRefOid,isDraft,isCrossRepository'],folder));
  const info = await view();
  if (info.state !== 'OPEN' || info.isDraft !== false || info.isCrossRepository !== false)
    throw new Error('Automatic builds require an open, non-draft PR from this repository');
  const sha = info.headRefOid;
  if (!/^[0-9a-f]{40}$/.test(sha)) throw new Error('Invalid PR head');
  const dir = await mkdtemp(path.join(os.tmpdir(),'ctl-pr-'));
  try {
    stage('PR checkout');
    await run(['git','init','--quiet'],dir);
    await run(['git','fetch','--no-tags',remote,'refs/pull/'+number+'/head'],dir);
    if ((await run(['git','rev-parse','FETCH_HEAD'],dir)).trim() !== sha)
      throw new Error('PR changed before checkout');
    await run(['git','checkout','--detach',sha],dir);
    await build(dir);
    stage('PR merge');
    const current = await view();
    if (current.state !== 'OPEN' || current.isDraft !== false || current.headRefOid !== sha)
      throw new Error('PR changed during build');
    await run(['gh','pr','merge',number,'--repo',repo,'--match-head-commit',sha,'--squash','--delete-branch'],folder);
    if ((await view()).state !== 'MERGED') throw new Error('GitHub has not confirmed the merge');
  } finally {
    await rm(dir,{recursive:true,force:true});
  }
}
