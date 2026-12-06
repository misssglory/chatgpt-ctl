/** Recover a terminal state only from matching run evidence. */
export function recoverHookProgress(progress, events = []) {
  if (!progress || !['running','aborted'].includes(progress.status)) return progress;
  if (progress.status === 'aborted' && !/Watcher (restarted|stopped) before hook completion/.test(progress.error || '')) return progress;
  const terminal = events.filter(e => e.run_started_at === progress.started_at && /^hook (completed|failed|aborted)$/.test(e.label) && !(e.label === 'hook aborted' && /Watcher (restarted|stopped) before hook completion/.test(e.detail || ''))).at(-1);
  if (!terminal) return progress;
  const status=terminal.label.slice(5);
  const recovered={...progress,status,completed_at:terminal.at};
  if(status==='completed')delete recovered.error;else recovered.error=terminal.detail;
  return recovered;
}
