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

export async function buildAndMerge(pr, folder, run, stage, build, observe = () => {}, afterMerge) {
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
    observe(info);
    stage('PR checkout');
    const branch = (await git('branch','--show-current')).trim();
    if (afterMerge && branch !== 'main') throw new Error('Post-merge commands require main checked out before building');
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
      observe(ready);
      if (ready.isDraft) throw new Error('GitHub still reports a draft');
    }
    stage('PR merge');
    await gh('merge',number,'--repo',repo,'--match-head-commit',sha,'--squash','--delete-branch');
    if ((await view()).state !== 'MERGED') throw new Error('GitHub has not confirmed the merge');
    stage('Sync main');
    try {
      const onMain = branch === 'main' && (await git('branch','--show-current')).trim() === 'main';
      if (afterMerge && !onMain) throw new Error('Checkout changed before sync');
      if (onMain)
        await git('pull','--ff-only','--no-rebase','origin','main');
      else await git('fetch','origin','main');
    } catch (error) {
      throw new Error('PR #'+number+' merged, but local main sync failed: '+error);
    }
    if (afterMerge) {
      stage('PR after-merge');
      try { await afterMerge(folder); }
      catch (error) { throw new Error('PR #'+number+' merged, but post-merge command failed: '+error); }
    }
  } finally { busy.delete(root); }
}

// Older watchers stored gh's view response only in the stage trace. Restrict
// recovery to the matching run and command, never JSON printed by build scripts.
export function failedPrRevision(progress, events) {
  if (progress?.status !== 'failed' || !progress.pr) return;
  if (progress.revision) return progress.revision;
  let viewing = false;
  for (const event of events) {
    if (event.run_started_at !== progress.started_at || event.stage !== 'PR') continue;
    if (event.label === 'command') viewing = event.detail.startsWith('gh pr view '+progress.pr+' --json ');
    if (viewing && event.label === 'stdout') {
      try {
        const info = JSON.parse(event.detail);
        if (info.state === 'OPEN' && /^[a-f0-9]{40}$/.test(info.headRefOid) && typeof info.isDraft === 'boolean')
          return {headRefOid:info.headRefOid,isDraft:info.isDraft};
      } catch { return; }
      return;
    }
  }
}

export function changedPrRevision(previous, current) {
  if (!previous || current?.state !== 'OPEN' || !/^[a-f0-9]{40}$/.test(current.headRefOid) ||
      typeof current.isDraft !== 'boolean') return false;
  return previous.headRefOid !== current.headRefOid || (previous.isDraft && !current.isDraft);
}

/** PR eligibility follows the verified live question/answer, independently of
 * ZIP download expiry. A historical baseline on its own cannot arm a PR. */
export function prTurnEligibility(previous, evidence, completed, newlyCompleted = false) {
  if (!evidence.tail || !evidence.questionId) return previous;
  const questionId = evidence.questionId.toLowerCase();
  const state = previous?.questionId === questionId ? previous : {questionId, live:false, assistantId:null};
  if (evidence.streaming) return {questionId, live:true, assistantId:null};
  if (!completed || !evidence.assistantId) return state;
  const assistantId = evidence.assistantId.toLowerCase();
  if (state.live || newlyCompleted) return {questionId, live:false, assistantId};
  return state.assistantId === assistantId ? state : {questionId, live:false, assistantId:null};
}

/** Unknown status is not a terminal status. Wait for verification; do not
 * guess between multiple unclaimed open PR links in the same response. */
export function selectOpenPr(candidates) {
  if (candidates.some(candidate=>!['OPEN','CLOSED','MERGED'].includes(candidate.state)))
    return {reason:'Waiting for GitHub PR status verification'};
  const open = candidates.filter(candidate=>candidate.state==='OPEN');
  if (open.length > 1) return {reason:'Multiple unclaimed open PRs; select a PR manually'};
  if (open.length === 1) return {url:open[0].url};
  return {reason:'No unclaimed open PR'};
}
