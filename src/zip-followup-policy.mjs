/** Evidence must belong to an assistant response in this send workflow. */
export function zipProvidedForMessages(messages, targets=[], files=[], indexed=[], downloaded=null) {
  const ids = new Set(messages.filter(m=>m.role==='assistant').map(m=>m.id.toLowerCase()));
  const orders = new Set(messages.filter(m=>m.role==='assistant'&&m.turnOrder!=null).map(m=>m.turnOrder));
  const owned = f => {const id=f.messageId??f.message_id;return id ? ids.has(id.toLowerCase()) : f.messageOrder!=null&&orders.has(f.messageOrder);};
  const zipLabel = f => /\.zip(?:$|[?#\s])|\bZIP\b/i.test(f.label??'');
  return targets.some(f=>owned(f)&&(f.explicitZip===true||zipLabel(f))) || files.some(f=>f.role==='assistant'&&owned(f)&&zipLabel(f)) || indexed.some(f=>f.message_id&&owned(f)&&zipLabel(f)) || Boolean(downloaded&&(ids.has(downloaded.assistantId?.toLowerCase())||ids.has(downloaded.targetIdentity?.split('|')[0]?.toLowerCase())));
}
/** Decide only after the newest assistant response is completed and settled. */
export function zipFollowupDecision({ attempt, retries=0, verifiedZip, forceRetries=false, gateReason }) {
  if (gateReason) return 'wait';
  if (verifiedZip && (!forceRetries || attempt >= retries)) return 'done';
  if (attempt >= retries) return 'exhausted';
  return 'send';
}
