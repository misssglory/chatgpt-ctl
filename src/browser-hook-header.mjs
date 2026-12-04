/** Browser ChatGPT title toolbar augmentation. Runs in browser context. */
export function installBrowserHookHeader() {
  const g = window;
  if (g.__chatgptCtlHookHeaderInstalled) return;
  if (!document.documentElement) { document.addEventListener("DOMContentLoaded", installBrowserHookHeader, {once:true}); return; }
  g.__chatgptCtlHookHeaderInstalled = true;
  let snapshot = null;
  let dbTitle = "";
  let dbTitleChat = "";
  let snapshotChat = "";
  let expanded = false;
  let pane = null;
  let nativeTitle = document.title;
  let lastDecoratedTitle = '';
  let titleChat = activeChat();
  function updateTabTitle(parts) {
    const chat = activeChat();
    if (document.title !== lastDecoratedTitle) nativeTitle = document.title;
    if (titleChat !== chat) {
      if (document.title === lastDecoratedTitle) nativeTitle = 'ChatGPT';
      titleChat = chat;
    }
    if (!chat) {
      if (document.title === lastDecoratedTitle) document.title = nativeTitle;
      lastDecoratedTitle = '';
      return;
    }
    const base = aliases.get(chat) || document.querySelector('[data-app-shell-header-toolbar] .px-conversation-title-inline')?.textContent?.trim() || (dbTitleChat === chat ? dbTitle : '') || nativeTitle || 'ChatGPT';
    // Scrapers must never persist the transient status suffix as a chat name.
    g.__chatgptCtlUndecoratedTitle = base;
    lastDecoratedTitle = `${base} | CTL: ${parts.join(' · ')}`;
    if (document.title !== lastDecoratedTitle) document.title = lastDecoratedTitle;
  }
  const style = document.createElement('style');
  style.id = 'chatgpt-ctl-hook-header-style';
  style.textContent = `
    #chatgpt-ctl-hook-header { display:flex; align-items:center; gap:7px; flex:0 1 auto; min-width:0; max-width:min(65vw,950px); pointer-events:auto; position:relative; font:11px/1.35 ui-monospace,SFMono-Regular,Consolas,monospace; color:#b8c4ce; }
    #chatgpt-ctl-hook-header[data-fallback="true"] { position:fixed; top:48px; right:12px; z-index:2147483639; max-width:calc(100vw - 24px); }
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

  // Render local database aliases without mutating React-owned title text.
  let aliases = new Map();
  const renameCss = document.createElement('style');
  renameCss.textContent = `[data-ctl-title-alias] {font-size:0!important;} [data-ctl-title-alias]::after {content:attr(data-ctl-title-alias);font-size:var(--ctl-title-size,14px); } #ctl-rename-chat {cursor:pointer;background:transparent;color:inherit;border:1px solid currentColor;border-radius:5px;padding:2px 6px;font-size:12px;flex-shrink:0;}`;
  (document.head || document.documentElement).append(renameCss);
  function renderAliases() {
    const chat = activeChat();
    const title = document.querySelector('[data-app-shell-header-toolbar] .px-conversation-title-inline');
    const decorateTitle = (node, id) => {
      if (!node) return;
      const alias = aliases.get(id);
      if (alias) { if (!node.hasAttribute('data-ctl-title-alias')) node.style.setProperty('--ctl-title-size', getComputedStyle(node).fontSize); if (node.getAttribute('data-ctl-title-alias') !== alias) node.setAttribute('data-ctl-title-alias', alias); }
      else if (node.hasAttribute('data-ctl-title-alias')) node.removeAttribute('data-ctl-title-alias');
    };
    decorateTitle(title, chat);
    for (const link of document.querySelectorAll('a[href*="/c/"]')) {
      const id = link.getAttribute('href')?.match(/\/c\/([0-9a-f-]{36})/i)?.[1]?.toLowerCase();
      decorateTitle(link.querySelector('[data-thread-title]'), id);
    }
    let button = document.getElementById('ctl-rename-chat');
    const host = title?.parentElement || document.querySelector('[data-app-shell-header-toolbar]');
    if (!chat || !host) { button?.remove(); return; }
    if (!button || button.parentElement !== host) {
      button?.remove(); button = document.createElement('button'); button.id = 'ctl-rename-chat'; button.type = 'button'; button.textContent = '✎ Title'; button.title = 'Rename chat in watcher database (local alias)';
      button.addEventListener('click', async event => {
        event.preventDefault(); event.stopPropagation();
        const id = activeChat();
        const current = aliases.get(id) || document.querySelector('[data-app-shell-header-toolbar] .px-conversation-title-inline')?.textContent?.trim() || (dbTitleChat === id ? dbTitle : '') || nativeTitle || 'ChatGPT';
        if (document.getElementById('ctl-title-editor')) return;
        const form = document.createElement('form'); form.id = 'ctl-title-editor';
        form.style.cssText = 'position:fixed;top:52px;left:50%;transform:translateX(-50%);z-index:2147483645;background:#171717;color:#eee;border:1px solid #777;border-radius:8px;padding:12px;display:flex;gap:8px;align-items:center;max-width:95vw;flex-wrap:wrap';
        const field = document.createElement('input'); field.value = current; field.maxLength = 200; field.required = true; field.setAttribute('aria-label','New local chat title'); field.style.cssText='background:#222;color:#fff;border:1px solid #777;padding:6px;min-width:220px';
        const save = document.createElement('button'); save.type = 'submit'; save.textContent = 'Save';
        const cancel = document.createElement('button'); cancel.type = 'button'; cancel.textContent = 'Cancel';
        const status = document.createElement('span'); status.setAttribute('role','status');
        cancel.addEventListener('click', () => form.remove());
        form.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); form.remove(); } });
        form.addEventListener('submit', async e => {
          e.preventDefault(); e.stopPropagation();
          if (id !== activeChat()) { form.remove(); return; }
          save.disabled = true;
          try { const result = await g.__chatgptCtlRenameChat(field.value); aliases.set(result.chatId,result.title); form.remove(); renderAliases(); }
          catch (error) { status.textContent = String(error); save.disabled = false; }
        });
        form.append(field, save, cancel, status); document.body.append(form); field.focus(); field.select();
      });
      host.append(button);
    }
    const text = !title && aliases.has(chat) ? `✎ ${aliases.get(chat)}` : '✎ Title'; if (button.textContent !== text) button.textContent = text;
  }
  g.__chatgptCtlTitleUpdate = (rows, current) => { aliases = new Map(rows.map(row => [row.id,row.title])); dbTitleChat = current?.id || ""; dbTitle = current?.title || ""; renderAliases(); render(); };
  setInterval(renderAliases, 1000);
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
      return toolbar;
    }
    // Older ChatGPT layout fallback.
    const title = Array.from(document.querySelectorAll('div[class*="conversation-title"], h2[class~="group/floating-title"]'))
      .find(el => el.getClientRects().length && el.textContent?.trim() && !el.closest('nav,aside'));
    return title?.closest('header') || title?.parentElement || document.body || null;
  }
  function mount() {
    const toolbar = findToolbar();
    if (!toolbar) return null;
    let root = document.getElementById('chatgpt-ctl-hook-header');
    if (root && root.parentElement !== toolbar) { root.remove(); root = null; }
    if (!root || !root.isConnected) {
      root = document.createElement('div'); root.id = 'chatgpt-ctl-hook-header';
      const button = document.createElement('button'); button.type = 'button'; button.className = 'ctl-hook-summary';
      button.title = 'Expand hook lifecycle logs'; button.setAttribute('aria-expanded', String(expanded));
      const summary = document.createElement('span'); summary.className = 'ctl-hook-text'; summary.textContent='Hook: checking…';
      button.append(summary); root.append(button);
      button.addEventListener('click', () => { expanded = !expanded; button.setAttribute('aria-expanded', String(expanded)); render(); });
      toolbar.append(root);
      root.dataset.fallback = String(toolbar === document.body);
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
    if (!activeChat()) {
      document.getElementById('chatgpt-ctl-hook-header')?.remove();
      pane?.remove(); pane = null; updateTabTitle([]); return;
    }
    const root = mount();
    const now=Date.now();
    if (snapshotChat !== activeChat()) { snapshot=null; snapshotChat=""; }
    const progress=snapshot?.progress; const latest=snapshot?.latest_zip;
    if (root) root.dataset.status = progress?.status || 'idle';
    const parts=[];
    const clock = iso => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? new Date(t).toLocaleTimeString([], {hour12:false}) : ''; };
    if (latest?.label) parts.push(`ZIP ${latest.label} (${clock(latest.saved_at)}; ${age(latest.saved_at,now)})`);
    else parts.push(snapshot ? 'ZIP: none' : 'ZIP: checking…');
    if (progress?.status==='running') {
      parts.push(`RUNNING ${duration(now-Date.parse(progress.started_at))} since ${clock(progress.started_at)}`);
      parts.push(`${progress.stage || 'hook'} ${duration(now-Date.parse(progress.stage_started_at))}`);
    } else if (progress?.status) {
      const end=Date.parse(progress.completed_at || '') || now;
      parts.push(`${progress.status.toUpperCase()} ${duration(end-Date.parse(progress.started_at))} at ${clock(progress.completed_at)}`);
    } else if (snapshot?.events?.length) parts.push(snapshot.events[snapshot.events.length-1].label);
    else parts.push(snapshot ? (snapshot.configured ? 'Hook: idle' : 'Hook: not configured') : 'Hook: checking…');
    updateTabTitle(parts);
    if (!root) return;
    const summary=root.querySelector('.ctl-hook-text'); if(summary && summary.textContent !== parts.join(' · ')) summary.textContent=parts.join(' · ');
    const button=root.querySelector('.ctl-hook-summary');
    if(button) { button.setAttribute('aria-expanded',String(expanded)); button.title = parts.join(' · ') + '\nClick to expand hook lifecycle logs'; }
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
  const observer=new MutationObserver(() => { const root=document.getElementById('chatgpt-ctl-hook-header'); if (activeChat() && (!root?.isConnected || root.parentElement!==findToolbar())) render(); });
  observer.observe(document.documentElement,{childList:true,subtree:true});
  setInterval(render, 1000);
  window.addEventListener('resize', () => { if (expanded) render(); });
  render();
}
