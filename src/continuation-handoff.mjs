/** Inputs are ordered oldest to newest; a tail snapshot is authoritative for
 * the last visible user turn. Never pair an answer preceding that question. */
export function lastExchange(messages) {
  const i = messages.findLastIndex(m => m.role === 'user');
  if (i < 0) return null;
  return { question: messages[i], answers: messages.slice(i + 1).filter(m => m.role === 'assistant') };
}

export function continuationHandoff({chatId, url, title, messages, indexed, nearEnd}) {
  const live = nearEnd ? lastExchange(messages) : null;
  const saved = lastExchange(indexed);
  let exchange = live || saved;
  let source = live ? 'Latest visible conversation' : 'Indexed conversation history';
  // The live tail may contain the question but not yet have any response.
  // Recover an indexed response only for exactly the same question, and only
  // if it is also the latest indexed question.
  if (live && saved && live.question.id === saved.question.id && !live.answers.length && saved.answers.length) {
    exchange = {question:live.question, answers:saved.answers};
    source = 'Latest visible question; indexed answer';
  }
  const lines = ['Previous conversation handoff', `Title: ${title}`, `Chat ID: ${chatId}`, `URL: ${url}`, `Source: ${source}`, '', '=== LAST USER QUESTION ===', exchange?.question.content ?? '[No indexed user question available.]', '', '=== MODEL ANSWER ==='];
  if (!exchange?.answers.length) lines.push('[No answer recorded after this question.]');
  else for (const answer of exchange.answers) {
    lines.push(answer.completed ? '[Recorded as complete]' : '[Incomplete answer; generation may have been interrupted]', answer.content, '');
  }
  return lines.join('\n') + '\n';
}
