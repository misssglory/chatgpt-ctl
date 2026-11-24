/** A ZIP control can mount before the assistant turn is complete.
 * Do not consume its identity as historical until that turn completes.
 * Otherwise the completion poll sees a permanently handled artifact.
 */
export function shouldMarkZipHandled(target, associated, incompleteAssistantIds) {
  return !associated.some(candidate => candidate.identity === target.identity) &&
    !(target.messageId && incompleteAssistantIds.has(target.messageId));
}
