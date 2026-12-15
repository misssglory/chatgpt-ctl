/** Merge a chronologically ordered mounted window into persisted chronology.
 * A virtualized window's indices are local, never global. The active tail is
 * stronger evidence than stale DB indices (including indices from old builds).
 * Without overlap or tail evidence, keep an unlocated window before the known
 * suffix rather than falsely promoting an older question to latest.
 */
export function mergeConversationOrder(previous, observed, {tail = false} = {}) {
  const old = [...new Set(previous)];
  const local = [...new Set(observed)];
  if (!local.length) return old;
  const localSet = new Set(local);
  const rest = old.filter(id => !localSet.has(id));
  if (tail || local.at(-1) === old.at(-1)) return [...rest, ...local];
  const anchor = old.findIndex(id => localSet.has(id));
  const at = anchor < 0 ? 0 : old.slice(0, anchor).filter(id => !localSet.has(id)).length;
  return [...rest.slice(0, at), ...local, ...rest.slice(at)];
}

/** An assistant-only mounted window may still identify its parent question in
 * ChatGPT's UUID:part:assistant search key. Recover that exact known question,
 * never infer the parent from an unrelated DB sequence or discovery time. */
export function observedConversationIds(messages, persisted) {
  const knownUsers = new Set(persisted.filter(m => m.role === 'user').map(m => m.id));
  const visible = new Set(messages.map(m => m.id));
  const ids = [];
  for (const msg of messages) {
    if (msg.role === 'assistant' && msg.questionId && knownUsers.has(msg.questionId) &&
        !visible.has(msg.questionId) && !ids.includes(msg.questionId)) ids.push(msg.questionId);
    ids.push(msg.id);
  }
  return [...new Set(ids)];
}
