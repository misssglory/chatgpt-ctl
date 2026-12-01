/** Decide only after the newest assistant response is completed and settled. */
export function zipFollowupDecision({ attempt, retries, verifiedZip, gateReason }) {
  if (gateReason) return 'wait';
  if (verifiedZip) return 'done';
  if (attempt >= retries) return 'exhausted';
  return 'send';
}
