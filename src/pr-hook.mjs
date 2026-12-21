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

const busy = new Set();

export async function buildAndMerge(pr, folder, run, stage, build) {
  const git = (...args) => run(['git', ...args], folder);
  const root = (await git('rev-parse','--show-toplevel')).trim();
  if (busy.has(root)) throw new Error('Another PR build is using '+root);
  busy.add(root);
  try {
    const repo = githubRepo(await git('remote','get-url','origin'));
    const number = pr.split('/').pop();
    if (!repo || !/^[1-9]\d*$/.test(number) ||
        pr.toLowerCase() !== 'https://github.com/'+repo.toLowerCase()+'/pull/'+number)
      throw new Error('PR repository does not match the project origin');
    const gh = (...args) => run(['gh','pr',...args],folder);
    const view = async () => JSON.parse(await gh('view',pr,'--json','state,headRefOid,isDraft,isCrossRepository,baseRefName'));
    const info = await view();
    const sha = info.headRefOid;
    function verify(data) {
      if (data.state !== 'OPEN') throw new Error('PR #'+number+' is '+data.state);
      if (data.isCrossRepository !== false) throw new Error('PR #'+number+' must come from the configured repository');
      if (data.baseRefName !== 'main') throw new Error('PR #'+number+' targets '+data.baseRefName+' instead of main');
      if (!/^[0-9a-f]{40}$/.test(sha) || data.headRefOid !== sha) throw new Error('PR head changed during build');
    }
    verify(info);
    stage('PR checkout');
    const branch = (await git('branch','--show-current')).trim();
    const original = (await git('rev-parse','HEAD')).trim();
    if ((await git('status','--porcelain','--untracked-files=no')).trim())
      throw new Error('Commit or stash tracked changes in '+root+' before building a PR');
    await git('fetch','--no-tags','origin','refs/pull/'+number+'/head');
    if ((await git('rev-parse','FETCH_HEAD')).trim() !== sha) throw new Error('PR changed before checkout');
    // Restoration must still run when the build is cancelled. Never force a
    // checkout or discard files created by the operator or the build.
    const cleanup = (...args) => run(['git',...args],folder,true);
    try {
      await git('checkout','--no-overwrite-ignore','--detach',sha);
      await build(folder);
      if ((await git('rev-parse','HEAD')).trim() !== sha) throw new Error('Build changed the checked out commit');
    } finally {
      const current = (await cleanup('branch','--show-current')).trim();
      const head = (await cleanup('rev-parse','HEAD')).trim();
      if (!current && head === sha) {
        try {
          await cleanup('checkout','--no-overwrite-ignore',...(branch ? [branch] : ['--detach',original]));
        } catch (error) {
          throw new Error('Could not restore '+(branch || original)+' in '+root+'. Check git status. '+error);
        }
      } else if (current !== branch || head !== original) {
        throw new Error('Checkout changed externally during build. Inspect '+root+' before retrying');
      }
    }
    stage('PR verification');
    const current = await view();
    verify(current);
    if (current.isDraft) {
      stage('PR ready');
      await gh('ready',pr);
      const ready = await view();
      verify(ready);
      if (ready.isDraft) throw new Error('GitHub still reports a draft');
    }
    stage('PR merge');
    await gh('merge',number,'--repo',repo,'--match-head-commit',sha,'--squash','--delete-branch');
    if ((await view()).state !== 'MERGED') throw new Error('GitHub has not confirmed the merge');
    stage('Sync main');
    try {
      if (branch === 'main' && (await git('branch','--show-current')).trim() === 'main')
        await git('pull','--ff-only','--no-rebase','origin','main');
      else await git('fetch','origin','main');
    } catch (error) {
      throw new Error('PR #'+number+' merged, but local main sync failed: '+error);
    }
  } finally { busy.delete(root); }
}
