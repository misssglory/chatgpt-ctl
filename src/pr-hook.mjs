// gh pr list returns newest first. Never move backwards when a PR closes.
export function observePullRequest(previous, rows) {
  if (!Array.isArray(rows)) throw new Error('Invalid gh pr list response');
  const latest = rows[0];
  if (!rows.length) return { cursor: previous ?? 0 };
  if (!Number.isSafeInteger(latest.number) || latest.number < 1 || typeof latest.url !== 'string')
    throw new Error('Invalid PR metadata');
  const cursor = Math.max(previous ?? 0, latest.number);
  return previous !== undefined && latest.number > previous && latest.state === 'OPEN'
    ? { cursor, pr: latest.url } : { cursor };
}
