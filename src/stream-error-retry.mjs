/** Recovery policy for a terminal "Error in message stream" panel.
 * Delays are measured from actual successful Retry clicks, not DOM remounts.
 */
export const MAX_STREAM_RETRY_DELAY = 60 * 60_000;
export const STREAM_RETRY_CLICK_RECHECK = 5_000;

export function streamRetryDelay(attempts) {
  if (attempts <= 0) return 0;
  return Math.min(MAX_STREAM_RETRY_DELAY, 60_000 * 2 ** Math.min(20, attempts - 1));
}

/**
 * Self-contained Playwright predicate. A historical virtualized turn may look
 * like the last mounted turn while the real transcript extends beyond it.
 */
export function terminalStreamErrorEvidence(node, chatId) {
  const route=location.pathname.match(/\/(?:c|local)\/([0-9a-f-]{36})(?:\/|$)/i)?.[1]?.toLowerCase();
  if (route!==chatId || !/Error in message stream/i.test(node.textContent || '')) return null;
  const visible=el=>el.getClientRects().length>0 &&
    !el.closest('[inert], [hidden], [data-app-shell-active-page="false"], [data-chatgpt-ctl-local-ui]') &&
    getComputedStyle(el).visibility!=='hidden';
  if (!visible(node) || !node.closest('main')) return null;
  const thread=node.closest('[data-rail-chat-transcript="true"]');
  const turn=node.closest('[data-virtualized-turn]');
  if (!thread || !turn || !visible(thread) || !visible(turn)) return null;
  const owner=thread.getAttribute('data-chatgpt-conversation-selection-target');
  if (owner && owner.toLowerCase()!==chatId && !owner.startsWith('local-chatgpt:')) return null;
  const turns=Array.from(thread.querySelectorAll('[data-virtualized-turn]')).filter(visible);
  if (turns.at(-1)!==turn) return null;
  // A zero native trailing spacer is stronger evidence than scroll geometry
  // (the composer/footer can itself add more than 250px). A nonzero spacer
  // explicitly disproves the actual tail, even near the geometric bottom.
  const spacer=thread.lastElementChild;
  const nativeSpacer=spacer?.getAttribute('aria-hidden')==='true' && !spacer.matches('[data-virtualized-turn]') && spacer.style?.height ? parseFloat(spacer.style.height) : NaN;
  if (Number.isFinite(nativeSpacer) && nativeSpacer!==0) return null;
  if (!Number.isFinite(nativeSpacer)) {
    const scroll=thread.closest('[data-mcp-app-scroll-host="true"], .thread-scroll-container')||document.scrollingElement;
    if (!scroll || scroll.scrollHeight-scroll.scrollTop-scroll.clientHeight>250) return null;
  }
  let questionId=null;
  for (const el of [turn,...turn.querySelectorAll('[data-content-search-unit-key], [data-chatgpt-search-unit-key]')]) {
    const key=el.getAttribute('data-content-search-unit-key')||el.getAttribute('data-chatgpt-search-unit-key')||'';
    const match=key.match(/^([0-9a-f-]{36}):\d+:assistant$/i);
    if(match){questionId=match[1].toLowerCase();break;}
  }
  return {questionId};
}

/** One episode per chat/verified question. State survives DOM/tab replacement
 * within a watcher process. Observing an error does not itself count a retry.
 */
export function createStreamRetryTracker() {
  const states=new Map();
  const fresh=(questionId,now)=>({
    questionId:questionId||null, attempts:0, nextAttemptAt:now, phase:'waiting',
    available:false, errorVisible:true, streaming:false, inFlight:false,
    completeKey:null, completeSince:0
  });
  const resetComplete=state=>{state.completeKey=null;state.completeSince=0;};
  return {
    observe(chatId, {questionId=null,error=false,available=false,streaming=false,completeKey=null}, now=Date.now()) {
      let state=states.get(chatId);
      // A partial/historical window may omit the latest user. Missing identity
      // never resets an episode or bypasses its backoff.
      if (state && questionId && state.questionId && questionId!==state.questionId) {
        if (state.inFlight) return state;
        states.delete(chatId);state=undefined;
      }
      if (!state) {
        if (!error) return null;
        state=fresh(questionId,now);states.set(chatId,state);
      }
      if (questionId && !state.questionId) state.questionId=questionId;
      state.errorVisible=error;state.available=available;state.streaming=streaming;
      if (state.inFlight) {resetComplete(state);return state;}
      if (error) {
        resetComplete(state);state.phase='waiting';
      } else if (streaming) {
        resetComplete(state);state.phase='regenerating';
      } else if (state.phase==='recovered') {
        return state;
      } else if (completeKey) {
        if(state.completeKey!==completeKey){state.completeKey=completeKey;state.completeSince=now;}
        // Brief absence of the alert during hydration is not recovery.
        state.phase=now-state.completeSince>=1000?'recovered':'verifying';
      } else {
        resetComplete(state);state.phase='verifying';
      }
      return state;
    },
    claim(chatId,now=Date.now()) {
      const state=states.get(chatId);
      if(!state||state.inFlight||!state.errorVisible||!state.available||state.streaming||now<state.nextAttemptAt)return null;
      state.inFlight=true;state.phase='clicking';
      return {chatId,state,number:state.attempts+1};
    },
    finish(claim, clicked, now=Date.now()) {
      const state=states.get(claim.chatId);
      if(state!==claim.state||!state.inFlight)return;
      state.inFlight=false;
      if(clicked)state.attempts++;
      state.nextAttemptAt=now+(clicked?streamRetryDelay(state.attempts):STREAM_RETRY_CLICK_RECHECK);
      resetComplete(state);
      state.phase=state.errorVisible?'waiting':state.streaming?'regenerating':'verifying';
    },
    status(chatId) {
      const state=states.get(chatId);
      if(!state)return null;
      return {attempts:state.attempts,phase:state.phase,next_attempt_at:state.nextAttemptAt,available:state.available};
    },
    pending(chatId) {
      const state=states.get(chatId);
      return !!state&&state.phase!=='recovered';
    }
  };
}
