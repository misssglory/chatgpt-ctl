/** Browser ChatGPT title toolbar augmentation. Runs in browser context. */
export function installBrowserHookHeader() {
  const g = window;
  if (g.__chatgptCtlHookHeaderInstalled) return;
  g.__chatgptCtlHookHeaderInstalled = true;
  let snapshot = null;
  let snapshotChat = "";
  let expanded = false;
  let pane = null;
  const style = document.createElement('style');
  style.id = 'chatgpt-ctl-hook-header-style';
  style.textContent = `
    #chatgpt-ctl-hook-header { display:flex; align-items:center; gap:7px; flex:0 1 auto; min-width:0; max-width:min(54vw,800px); pointer-events:auto; position:relative; font:11px/1.35 ui-monospace,SFMono-Regular,Consolas,monospace; color:#b8c4ce; }
    #chatgpt-ctl-hook-header .ctl-hook-summary { background:#15191fe8; border:1px solid #38404a; border-radius:6px; padding:4px 7px; cursor:pointer; display:flex; align-items:center; gap:6px; min-width:0; max-width:100%; }
    #chatgpt-ctl-hook-header .ctl-hook-summary:focus-visible { outline:2px solid #73b5e0; }
    #chatgpt-ctl-hook-header .ctl-hook-text { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    #chatgpt-ctl-hook-header[data-status="running"] .ctl-hook-summary { border-color:#c49c47; color:#f1d08c; }
    #chatgpt-ctl-hook-header[data-status="failed"] .ctl-hook-summary { border-color:#b7545e; color:#ff9ea9; }
    #chatgpt-ctl-hook-header[data-status="completed"] .ctl-hook-summary { border-color:#457965; color:#8dd8b1; }
    #chatgpt-ctl-hook-log { position:fixed; z-index:2147483640; width:min(80vw,780px); max-height:50vh; overflow:auto; background:#101318; color:#cfd7df; border:1px solid #414a55; border-radius:8px; padding:10px; white-space:pre-wrap; overflow-wrap:anywhere; box-shadow:0 12px 35px #000b; font:12px/1.45 ui-monospace,SFMono-Regular,Consolas,monospace; }
    #chatgpt-ctl-hook-log .ctl-hook-log-head { position:sticky; top:-10px; background:#101318; padding:0 0 7px; border-bottom:1px solid #313943; margin-bottom:8px; color:#93acc3; }
    #chatgpt-ctl-hook-log .ctl-hook-log-line { margin:2px 0; }
    #chatgpt-ctl-hook-log .ctl-hook-log-time { color:#81909b; }
  `;
  (document.head || document.documentElement).append(style);
  function duration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '0s';
    const s = Math.floor(ms / 1000);
    return s >= 3600 ? `${Math.floor(s/3600)}h${Math.floor(s%3600/60)}m` : s >= 60 ? `${Math.floor(s/60)}m${s%60}s` : `${s}s`;
  }
  function age(iso, now) { const t=Date.parse(iso || ''); return Number.isFinite(t) ? `${duration(Math.max(0,now-t))} ago` : ''; }
  function activeChat() { return location.pathname.match(/\/c\/([0-9a-f]{8}-[0-9a-f-]{27,})/i)?.[1]?.toLowerCase() || ''; }
  function findToolbar() {
    // Modern Codex/ChatGPT browser shell: the title toolbar is a DIV, not a
    // HEADER or a legacy Toolbar-* class. Multiple mounted pages can exist;
    // select the visibly active titlebar rather than a hidden background pane.
    const titlebars = Array.from(document.querySelectorAll(
      '[data-app-shell-main-titlebar="true"] [data-app-shell-header-toolbar="true"], [data-app-shell-header-toolbar="true"]'
    ));
    for (const toolbar of titlebars) {
      if (!toolbar.getClientRects().length || toolbar.closest('[style*="display: none"]')) continue;
      const title = toolbar.querySelector('.px-conversation-title-inline, [class*="conversation-title"]');
      if (!title || !title.getClientRects().length) continue;
      const host = title.closest('.text-md') || title.parentElement;
      if (host) return host;
    }
    // Older ChatGPT layout fallback.
    const title = Array.from(document.querySelectorAll('div[class*="conversation-title"], h2.group\/floating-title'))
      .find(el => el.getClientRects().length && el.textContent?.trim() && !el.closest('nav,aside'));
    return title?.closest('header') || title?.parentElement || null;
  }
  function mount() {
    const toolbar = findToolbar();
    if (!toolbar) return null;
    let root = document.getElementById('chatgpt-ctl-hook-header');
    if (root && root.parentElement !== toolbar) root.remove();
    if (!root || !root.isConnected) {
      root = document.createElement('div'); root.id = 'chatgpt-ctl-hook-header';
      const button = document.createElement('button'); button.type = 'button'; button.className = 'ctl-hook-summary';
      button.title = 'Expand hook lifecycle logs'; button.setAttribute('aria-expanded', String(expanded));
      const summary = document.createElement('span'); summary.className = 'ctl-hook-text'; summary.textContent='Hook: checking…';
      button.append(summary); root.append(button);
      button.addEventListener('click', () => { expanded = !expanded; button.setAttribute('aria-expanded', String(expanded)); render(); });
      toolbar.append(root);
    }
    return root;
  }
  function positionLog(root) {
    if (!pane) return;
    const rect = root.getBoundingClientRect();
    const width = Math.min(780, Math.max(280, window.innerWidth - 24));
    pane.style.width = width + 'px';
    pane.style.left = Math.max(12, Math.min(rect.right - width, window.innerWidth - width - 12)) + 'px';
    pane.style.top = Math.min(window.innerHeight - 80, rect.bottom + 6) + 'px';
  }
  function render() {
    const root = mount(); if (!root) return;
    const now=Date.now();
    if (snapshotChat !== activeChat()) snapshot=null;
    const progress=snapshot?.progress; const latest=snapshot?.latest_zip;
    root.dataset.status = progress?.status || 'idle';
    const parts=[];
    if (latest?.label) parts.push(`ZIP ${latest.label} (${age(latest.saved_at,now)})`);
    else parts.push('ZIP: none');
    if (progress?.status==='running') {
      parts.push(`RUNNING ${duration(now-Date.parse(progress.started_at))}`);
      parts.push(`${progress.stage || 'hook'} ${duration(now-Date.parse(progress.stage_started_at))}`);
    } else if (progress?.status) {
      const end=Date.parse(progress.completed_at || '') || now;
      parts.push(`${progress.status.toUpperCase()} ${duration(end-Date.parse(progress.started_at))}`);
    } else if (snapshot?.events?.length) parts.push(snapshot.events[snapshot.events.length-1].label);
    const summary=root.querySelector('.ctl-hook-text'); if(summary) summary.textContent=parts.join(' · ');
    const button=root.querySelector('.ctl-hook-summary');
    if(button) button.setAttribute('aria-expanded',String(expanded));
    if (!expanded) { pane?.remove(); pane=null; return; }
    if (!pane || !pane.isConnected) { pane=document.createElement('div'); pane.id='chatgpt-ctl-hook-log'; pane.className='ctl-hook-log'; document.body.append(pane); }
    positionLog(root);
    const events=snapshot?.events || [];
    const lines=events.map(e=>{ const time=e.at ? new Date(e.at).toLocaleTimeString() : ''; const d=e.detail || ''; return `${time}  ${e.label}${e.elapsed_ms != null ? ` (${duration(e.elapsed_ms)})` : ''}${d ? `\n  ${d}` : ''}`; });
    const head=`Hook logs · ${snapshot?.stats?.lines ?? 0} L · ${snapshot?.stats?.words ?? 0} W · ${progress ? duration((progress.completed_at ? Date.parse(progress.completed_at) : now)-Date.parse(progress.started_at)) : '0s'}`;
    const oldScroll=pane.scrollTop; const wasNearBottom=pane.scrollHeight-pane.scrollTop-pane.clientHeight<45;
    pane.replaceChildren();
    const h=document.createElement('div'); h.className='ctl-hook-log-head'; h.textContent=head; pane.append(h);
    const content=document.createElement('div'); content.textContent=lines.join('\n') || 'No hook events yet'; pane.append(content);
    pane.scrollTop=wasNearBottom ? pane.scrollHeight : oldScroll;
  }
  g.__chatgptCtlHookHeaderUpdate = function(chatId, data) {
    if (activeChat()!==chatId) return;
    snapshotChat=chatId; snapshot=data; render();
  };
  const observer=new MutationObserver(() => { const root=document.getElementById('chatgpt-ctl-hook-header'); if (!root?.isConnected || root.parentElement!==findToolbar()) render(); });
  observer.observe(document.documentElement,{childList:true,subtree:true});
  setInterval(() => { if (activeChat()) render(); }, 1000);
  window.addEventListener('resize', () => { if (expanded) render(); });
  render();
}
