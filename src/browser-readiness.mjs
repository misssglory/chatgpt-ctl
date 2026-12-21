/** Self-contained predicates for Playwright page.evaluate / waitForFunction. */
export function isConversationMounted(chatId) {
  if (location.pathname.match(/\/(?:c|local)\/([0-9a-f-]{36})(?:\/|$)/i)?.[1]?.toLowerCase() !== chatId) return false;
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
          return owner.toLowerCase() === chatId || owner.toLowerCase() === 'local-chatgpt:'+chatId || (owner.startsWith('local-chatgpt:') && el.matches('[data-rail-chat-transcript="true"]'));
        })
      : Array.from(root.querySelectorAll('[data-message-author-role], [data-chatgpt-search-message-ids], [data-chatgpt-selection-conversation-id]')).some(visible);
    return composer && transcript;
  });
}

/** Shell execution does not submit a message: a mounted, route-owned
 * transcript is sufficient here. Tail and hook checks remain separate. */
export function isShellConversationMounted(chatId) {
  const route = location.pathname.match(/\/(?:c|local)\/([0-9a-f-]{36})(?:\/|$)/i)?.[1]?.toLowerCase();
  if (route !== chatId.toLowerCase()) return false;
  const visible = el => !el.closest('[inert],[hidden],[data-app-shell-active-page="false"]') && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none';
  return Array.from(document.querySelectorAll('main')).filter(visible).some(root => {
    const owners = Array.from(root.querySelectorAll('[data-chatgpt-conversation-selection-target]')).filter(visible);
    if (owners.length) return owners.some(el => el.getAttribute('data-chatgpt-conversation-selection-target')?.toLowerCase().replace(/^local-chatgpt:/,'') === route && !!el.querySelector('[data-virtualized-turn], [data-message-author-role], [data-chatgpt-search-message-ids]'));
    return Array.from(root.querySelectorAll('[data-chatgpt-selection-conversation-id]')).some(el => visible(el) && el.getAttribute('data-chatgpt-selection-conversation-id')?.toLowerCase().replace(/^local-chatgpt:/,'') === route);
  });
}

/** Read the active transcript scroll position; only explicit recovery may scroll. */
export function isThreadNearEnd(recover = false) {
  const visible = el => el.getClientRects().length > 0 && !el.closest('[inert],[data-app-shell-active-page="false"]') && getComputedStyle(el).visibility !== 'hidden';
  const transcripts = Array.from(document.querySelectorAll('main [data-rail-chat-transcript="true"]')).filter(visible);
  const messages = Array.from(document.querySelectorAll('main [data-chatgpt-search-message-ids], main [data-message-author-role]')).filter(visible);
  const selection = Array.from(document.querySelectorAll('main [data-chatgpt-conversation-selection-target]')).filter(visible).find(el => el.getAttribute('data-chatgpt-conversation-selection-target')?.toLowerCase().replace(/^local-chatgpt:/,'') === location.pathname.match(/\/(?:c|local)\/([0-9a-f-]{36})(?:\/|$)/i)?.[1]?.toLowerCase());
  const anchor = selection || transcripts.at(-1) || messages.at(-1);
  const candidates = [];
  for (let el = anchor?.parentElement; el; el = el.parentElement) {
    if (visible(el) && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 4 && /auto|scroll|overlay/.test(getComputedStyle(el).overflowY || '')) candidates.push(el);
  }
  const threads = Array.from(document.querySelectorAll('main .thread-scroll-container, main [data-mcp-app-scroll-host="true"]')).filter(visible);
  const owns = el => !anchor || el.contains?.(anchor);
  const scroller = threads.find(el => owns(el) && el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 4) || candidates[0] || document.scrollingElement;
  if (!scroller) return !anchor && threads.length === 0;
  // Native footer controls reflect the virtualized timeline's own end state.
  // Code blocks contain identically named buttons: never use those.
  const nativeEnd = () => {
    if (!selection || !scroller.contains?.(selection)) return false;
    const footer = Array.from(scroller.querySelectorAll?.('[data-thread-scroll-footer="true"]') || []).find(visible);
    const button = footer?.querySelector('button[aria-label="Scroll to bottom"]');
    const lastTurn = Array.from(selection.querySelectorAll('[data-virtualized-turn]')).at(-1);
    const trailingSpacer = selection.lastElementChild;
    return Boolean((recover === "mounted" || (button && visible(button) && button.getAttribute('aria-hidden') === 'true')) &&
      lastTurn?.querySelector('[data-talvt-turn-state="complete"] [data-final-response]') &&
      trailingSpacer?.getAttribute('aria-hidden') === 'true' && trailingSpacer.style.height === '0px');
  };
  // In mounted mode, a zero trailing virtual spacer and completed final
  // response prove that the tail is loaded, independently of scroll position.
  // Historical windows with nonzero spacers still require the real tail.
  if (recover === "mounted" && selection?.querySelectorAll('[data-virtualized-turn]').length) return nativeEnd();
  const near = () => scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop <= 250 || nativeEnd();
  if (recover === true && !near()) scroller.scrollTop = scroller.scrollHeight;
  return near();
}

/** Three stable, completed terminal snapshots across ordinary watcher polls. */
export function nextInitialReadySample(previous, chat, nearEnd, routeId) {
  if (chat.isStreaming || !chat.messages.length || !nearEnd || routeId !== chat.id) return null;
  const signature = JSON.stringify(chat.messages.map(m => [m.id, m.role, m.content.length, m.completed, m.turnOrder ?? null]));
  const count = previous?.chatId === chat.id && previous.signature === signature ? previous.count + 1 : 1;
  return { chatId: chat.id, signature, count };
}
