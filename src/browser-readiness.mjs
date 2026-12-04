/** Self-contained predicates for Playwright page.evaluate / waitForFunction. */
export function isConversationMounted(chatId) {
  if (location.pathname.match(/\/c\/([0-9a-f-]{36})(?:\/|$)/i)?.[1]?.toLowerCase() !== chatId) return false;
  const visible = el => el.getClientRects().length > 0 && !el.closest('[inert]') && getComputedStyle(el).visibility !== 'hidden';
  const roots = Array.from(document.querySelectorAll('main')).filter(visible);
  return roots.some(root => {
    // During generation the native editor may be disabled or temporarily not
    // contenteditable. Presence of the composer, not its send capability, is
    // the readiness requirement. Do not mistake a CTL code editor for it.
    const composer = Array.from(root.querySelectorAll('#prompt-textarea, [data-composer-markdown], [data-chatgpt-composer], [contenteditable][role="textbox"]')).some(visible);
    const transcripts = Array.from(root.querySelectorAll('[data-chatgpt-conversation-selection-target]')).filter(visible);
    const transcript = transcripts.length
      ? transcripts.some(el => {
          const owner = el.getAttribute('data-chatgpt-conversation-selection-target') || '';
          return owner.toLowerCase() === chatId || (owner.startsWith('local-chatgpt:') && el.matches('[data-rail-chat-transcript="true"]'));
        })
      : Array.from(root.querySelectorAll('[data-message-author-role], [data-chatgpt-search-message-ids], [data-chatgpt-selection-conversation-id]')).some(visible);
    return composer && transcript;
  });
}

/** Read scroll position without moving the viewport. */
export function isThreadNearEnd() {
  const threads = Array.from(document.querySelectorAll('main .thread-scroll-container, main [data-mcp-app-scroll-host="true"]'));
  const thread = threads.find(el => el.getClientRects().length && !el.closest('[inert]') && getComputedStyle(el).visibility !== 'hidden');
  // Legacy ChatGPT can use the document as its scroller.
  const scroller = thread || document.scrollingElement;
  return !scroller || scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 250;
}

/** Three stable, completed terminal snapshots across ordinary watcher polls. */
export function nextInitialReadySample(previous, chat, nearEnd, routeId) {
  if (chat.isStreaming || !chat.messages.length || !nearEnd || routeId !== chat.id) return null;
  const signature = JSON.stringify(chat.messages.map(m => [m.id, m.role, m.content.length, m.completed, m.turnOrder ?? null]));
  const count = previous?.chatId === chat.id && previous.signature === signature ? previous.count + 1 : 1;
  return { chatId: chat.id, signature, count };
}
