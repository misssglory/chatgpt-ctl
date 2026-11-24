/**
 * Keep assistant-message eligibility across polling cycles. New ChatGPT DIL
 * ZIP controls can mount after the completed assistant response was persisted,
 * particularly when the transcript uses UUID-based (not numeric) turn keys.
 *
 * Only message IDs actually observed as newly completed are retained. Opening
 * an existing conversation and scrolling historical messages never adds IDs.
 */
export function rememberCompletedAssistantZipMessages(previous, newlyCompletedIds, latestAssistantId, now = Date.now()) {
  const pending = new Map(previous ?? []);
  if (latestAssistantId && newlyCompletedIds.has(latestAssistantId)) {
    // A newer assistant answer supersedes all unresolved older answers. In
    // particular, never process the previous release after the new one arrives.
    pending.clear();
    pending.set(latestAssistantId.toLowerCase(), now);
  }
  return pending;
}

export function eligibleLateZipMessageIds(pending) {
  return new Set(pending.keys());
}
