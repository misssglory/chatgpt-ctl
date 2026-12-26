/** Answer timing is observation-based: closing a tab is not a completion signal. */
export const GENERATION_SCHEMA = `
CREATE TABLE IF NOT EXISTS chat_answer_generations (
  run_id uuid PRIMARY KEY,
  chat_id uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  question_id uuid,
  assistant_id uuid,
  started_at timestamptz NOT NULL,
  last_streaming_at timestamptz NOT NULL,
  finished_at timestamptz,
  resolved_at timestamptz,
  status text NOT NULL CHECK (status IN ('running','finished','unobserved'))
);
CREATE UNIQUE INDEX IF NOT EXISTS chat_answer_generations_active_idx
  ON chat_answer_generations(chat_id) WHERE status='running';
CREATE INDEX IF NOT EXISTS chat_answer_generations_recent_idx
  ON chat_answer_generations(chat_id, started_at DESC);
`;

/** Only trust message identities when the actual tail is mounted. A native
 * Stop control is still positive evidence even before an answer has text. */
export function generationEvidence(chat) {
  const streaming = chat.isStreaming === true;
  if (chat.tailMounted !== true) return { streaming, tail: false, questionId: null, assistantId: null };
  const messages = chat.messages || [];
  const userIndex = messages.findLastIndex(m => m.role === 'user');
  const assistant = messages.slice(userIndex + 1).findLast(m => m.role === 'assistant');
  const questionId = messages[userIndex]?.id || assistant?.questionId || null;
  const assistantId = assistant && (!assistant.questionId || !questionId || assistant.questionId === questionId)
    ? assistant.id : null;
  return { streaming, tail: true, questionId, assistantId };
}

/** A different verified question supersedes an unobserved prior generation.
 * Missing ids never erase known ids; assistant ids may change while streaming. */
export function generationTransition(active, evidence, confirmedIdle = false) {
  if (evidence.streaming) {
    if (!active) return 'start';
    if (active.question_id && evidence.questionId && active.question_id !== evidence.questionId) return 'replace';
    return 'continue';
  }
  if (!active || !confirmedIdle || !evidence.tail || (!evidence.questionId && !evidence.assistantId)) return 'none';
  if (active.question_id && evidence.questionId && active.question_id !== evidence.questionId) return 'unobserved';
  if ((active.question_id && active.question_id === evidence.questionId) ||
      (active.assistant_id && active.assistant_id === evidence.assistantId)) return 'finish';
  // We have a verified idle tail, but cannot attribute it to the old run.
  return 'unobserved';
}

/** Require two matching, non-streaming tail observations, not the disappearance
 * of a button during hydration or a temporarily unmounted transcript. */
export function idleGenerationSample(previous, chatId, evidence, observedAt) {
  if (evidence.streaming || !evidence.tail || (!evidence.questionId && !evidence.assistantId)) return null;
  const signature = JSON.stringify([chatId, evidence.questionId, evidence.assistantId]);
  return previous?.signature === signature
    ? { signature, count: previous.count + 1, firstAt: previous.firstAt }
    : { signature, count: 1, firstAt: observedAt };
}
