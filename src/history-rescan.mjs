/** Read or move only the active conversation viewport. This function is passed
 * directly to Playwright, so it must not close over Node-side variables. */
export function historyViewport({chatId, move = null}) {
  const invalid = {valid:false, top:0, height:0, viewport:0, head:false, loading:false, gap:0, covered:false, keys:[], kind:'no-active-thread'};
  if (location.pathname.match(/\/(?:c|local)\/([0-9a-f-]{36})(?:\/|$)/i)?.[1]?.toLowerCase() !== chatId) return invalid;
  const visible = el => el.getClientRects().length > 0 && !el.closest('[inert],[hidden],[data-app-shell-active-page="false"]') && getComputedStyle(el).visibility !== 'hidden';
  const roots = [...document.querySelectorAll('main [data-chatgpt-conversation-selection-target]')].filter(visible);
  const selection = roots.find(el => el.getAttribute('data-chatgpt-conversation-selection-target')?.toLowerCase() === chatId) ||
    roots.find(el => el.matches('[data-rail-chat-transcript="true"]') && el.getAttribute('data-chatgpt-conversation-selection-target')?.startsWith('local-chatgpt:'));
  if (roots.length && !selection) return invalid;
  const selector = location.pathname.startsWith('/local/')
    ? '[data-chatgpt-search-message-ids], [data-message-author-role][data-message-id]'
    : '[data-chatgpt-search-message-ids]';
  const root = selection || [...document.querySelectorAll('main')].find(el => visible(el) && el.querySelector(selector));
  if (!root) return invalid;
  const nodes = [...root.querySelectorAll(selector)].filter(visible);
  if (!nodes.length) return invalid;
  const ancestors = [];
  for (let el = nodes[0].parentElement; el; el = el.parentElement) if (visible(el) && el.clientHeight > 0) ancestors.push(el);
  const scrollable = el => /auto|scroll|overlay/.test(getComputedStyle(el).overflowY);
  const scroller = ancestors.find(el => el.matches('.thread-scroll-container,[data-mcp-app-scroll-host="true"]') && scrollable(el)) ||
    ancestors.find(el => el.contains(root) && scrollable(el)) || document.scrollingElement;
  if (!scroller || scroller.clientHeight <= 0) return invalid;
  // Use instant scrolling, and overlapping physical viewports even at high zoom.
  if (move === 'bottom') scroller.scrollTop = scroller.scrollHeight;
  else if (move === 'up') scroller.scrollTop = Math.max(0, scroller.scrollTop - Math.max(1, Math.floor(scroller.clientHeight * .65)));
  else if (typeof move === 'number') scroller.scrollTop = Math.max(0, move);
  const turns = [...root.querySelectorAll('[data-virtualized-turn]')].filter(visible);
  const firstTurn = turns[0];
  let gap = 0;
  // Native virtual history uses an inner flex column's inline margin-top, not
  // necessarily an aria-hidden leading spacer. Check both representations.
  if (firstTurn) {
    for (let el = firstTurn; el && el !== root; el = el.parentElement) {
      gap += Math.max(0, parseFloat(el.style.marginTop) || 0);
      for (let sibling = el.previousElementSibling; sibling; sibling = sibling.previousElementSibling) {
        if (sibling.getAttribute('aria-hidden') === 'true' && !sibling.querySelector('[data-chatgpt-search-message-ids]')) {
          gap += Math.max(0, parseFloat(sibling.style.height) || 0, sibling.getBoundingClientRect().height);
        }
      }
    }
  }
  const loading = root.getAttribute('aria-busy') === 'true' || [...root.querySelectorAll('[role="status"], [data-loading-indicator], [aria-busy="true"]')].some(el =>
    visible(el) && !el.closest('[data-virtualized-turn], [data-chatgpt-search-message-ids]') &&
    /loading\s+(?:older|previous|earlier|more)\s+(?:messages|history)|loading\s+history/i.test(el.textContent || el.getAttribute('aria-label') || ''));
  const top = Math.max(0, scroller.scrollTop);
  const keys = [...new Set(nodes.map(el => el.getAttribute('data-chatgpt-search-message-ids') || el.getAttribute('data-message-id')).filter(Boolean))];
  const viewportRect = scroller === document.scrollingElement ? {top:0,bottom:innerHeight} : scroller.getBoundingClientRect();
  const firstRect = (firstTurn || nodes[0]).getBoundingClientRect();
  const lastRect = (turns.at(-1) || nodes.at(-1)).getBoundingClientRect();
  const covered = firstRect.top < viewportRect.bottom && lastRect.bottom > viewportRect.top;
  return {valid:true, top, height:scroller.scrollHeight, viewport:scroller.clientHeight,
    head:top <= 2 && gap <= 2 && !loading, loading, gap, keys, covered,
    kind:scroller.tagName.toLowerCase() + (scroller.matches('.thread-scroll-container') ? '.thread-scroll-container' : '')};
}

/** No maximum step count: an advancing scan can be arbitrarily long. Only
 * a genuinely stalled scan fails, and only a stable, loaded head succeeds. */
export async function scanHistoryWindows({sample, capture, accept = async () => {}, initialIds = [], move, wait, now = Date.now, progress = () => {}, headMs = 8000, stallMs = 90000}) {
  let steps = 0, lastProgress = now(), headSince = null, headSignature = '', lastCapture = '', previous = null;
  let previousIds = initialIds.length ? new Set(initialIds) : null, minTop = Infinity, stepLimit = Infinity;
  const seen = new Set(initialIds);
  while (true) {
    const state = await sample();
    const time = now();
    if (!state.valid || !state.keys.length) {
      headSince = null;
      if (time - lastProgress >= stallMs) throw new Error(`rescan incomplete: active transcript unavailable after ${steps} steps`);
      await wait(500); continue;
    }
    const signature = JSON.stringify(state.keys);
    if (signature !== lastCapture) {
      const ids = await capture();
      if (!ids.length) {
        if (now() - lastProgress >= stallMs) throw new Error(`rescan incomplete: unable to capture mounted messages after ${steps} steps`);
        await wait(500); continue;
      }
      // Physical overlap alone is not enough if the native UI remounts or
      // skips a window. Do not silently certify a discontinuous traversal.
      if (previousIds && !ids.some(id => previousIds.has(id))) {
        // Retry at the midpoint of the last known scroll interval. If the
        // scroll host changed height, coordinates are no longer comparable.
        if (previous && state.height === previous.height && state.top < previous.top - 2) {
          stepLimit = Math.min(stepLimit, Math.max(1, (previous.top - state.top) / 2));
          await move(previous.top - stepLimit);
          steps++;
          if (now() - lastProgress >= stallMs) throw new Error(`rescan incomplete: could not bridge a virtual history gap after ${steps} steps`);
          await wait(350); continue;
        }
        throw new Error(`rescan incomplete: disconnected virtual history window after ${steps} steps`);
      }
      await accept();
      previousIds = new Set(ids);
      for (const id of ids) if (!seen.has(id)) { seen.add(id); lastProgress = now(); minTop = Infinity; stepLimit = Infinity; }
      lastCapture = signature;
    }
    if (state.top < minTop - 1) { minTop = state.top; lastProgress = now(); }
    previous = state;
    if (state.head) {
      const proof = JSON.stringify([signature, state.height, state.gap]);
      if (headSince === null || proof !== headSignature) { headSince = time; headSignature = proof; }
      if (time - headSince >= headMs) return {steps, count:seen.size};
    } else headSince = null;
    if (time - lastProgress >= stallMs) throw new Error(`rescan incomplete: history stalled after ${steps} steps; top=${state.top}, leadingGap=${state.gap}, loadingOlder=${state.loading}, messages=${seen.size}`);
    // Do not walk across a blank virtualized region while React is still
    // remounting turns for the preceding scroll.
    if (state.top > 2 && state.covered !== false) { await move(Math.max(0, state.top - Math.max(1, Math.min(stepLimit, Math.floor(state.viewport * .65))))); steps++; }
    progress({steps, count:seen.size, state});
    await wait(state.top > 2 && state.covered !== false ? 300 : 500);
  }
}

/** Include the native parent question as an ordering anchor, even when only
 * its assistant is mounted. This is an ordering hint, not a synthetic row. */
export function historyWindowIds(messages) {
  return [...new Set(messages.flatMap(m => m.role === 'assistant' && m.questionId ? [m.questionId,m.id] : [m.id]))];
}
