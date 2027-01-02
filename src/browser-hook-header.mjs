/** Browser ChatGPT title toolbar augmentation. Runs in browser context. */
export function installBrowserHookHeader(theme = {}) {
  const g = window;
  if (g.__chatgptCtlHookHeaderInstalled) return;
  if (!document.documentElement) { document.addEventListener("DOMContentLoaded", () => installBrowserHookHeader(theme), {once:true}); return; }
  g.__chatgptCtlHookHeaderInstalled = true;
  let snapshot = null;
  let snapshotChat = "";
  let expanded = false;
  let pane = null;
  let selectedStage = "overview";
  let popupChat = "";
  let popupRun = "";
  let popupSignature = "";
  let shellPending=false,shellError='',shellPolling=false;
  const terminals=new Map();
  const expandedRuns=new Set();
  function updateRunTimers(now){for(const el of pane?.querySelectorAll('[data-ctl-run-clock]')||[]){const start=Number(el.dataset.ctlRunClock),end=Number(el.dataset.end)||now;const text=start?' · '+duration(Math.max(0,end-start)):'';if(el.textContent!==text)el.textContent=text;}}
  const runOutputStats=new Map();
  function runCopyButtons(run){
    const row=document.createElement('div');row.style.display='flex';row.style.flexWrap='wrap';row.style.gap='6px';
    const url=location.href;
    for(const [stream,label] of [['stdout','stdout'],['stderr','stderr'],['output','Both']]){
      const button=document.createElement('button');button.type='button';
      const key=url+'|'+run.runId+'|'+stream;
      const caption=stats=>label+' ['+stats.characters+'C '+stats.words+'W '+stats.lines+'L]';
      button.textContent=label+' […]';button.disabled=!run.finishedMs;
      button.title=run.finishedMs?'Copy complete '+label+' output':'Available after execution finishes';
      if(run.finishedMs){
        if(!runOutputStats.has(key)){
          const promise=Promise.resolve().then(()=>g.__chatgptCtlCodeOutputStats(run.runId,stream));
          runOutputStats.set(key,promise);
          promise.catch(()=>{if(runOutputStats.get(key)===promise)runOutputStats.delete(key);});
          if(runOutputStats.size>1800)runOutputStats.delete(runOutputStats.keys().next().value);
        }
        runOutputStats.get(key).then(stats=>{button.textContent=caption(stats);}).catch(()=>{button.textContent=label+' [unavailable]';});
      }
      button.onclick=async event=>{
        event.preventDefault();event.stopPropagation();
        if(location.href!==url||button.disabled)return;
        button.disabled=true;const original=button.textContent;
        try{
          const value=await g.__chatgptCtlReadCodeOutputExact(run.runId,stream);
          if(location.href!==url)throw new Error('Conversation changed');
          await navigator.clipboard.writeText(String(value));
          button.textContent='Copied ✓ '+original;
        }catch(error){button.textContent='Copy failed';button.title=String(error);}
        finally{setTimeout(()=>{button.textContent=original;button.disabled=false;},1200);}
      };
      row.append(button);
    }
    return row;
  }
  function runsPanel(runs){
    const panel=document.createElement('div');panel.dataset.chatgptCtlLocalUi='';
    if(!runs.length)panel.textContent='No code runs recorded';
    const controls=document.createElement('div');controls.style.display='flex';controls.style.gap='6px';
    for(const [label,open] of [['Expand all',true],['Collapse all',false]]){const b=document.createElement('button');b.textContent=label;b.onclick=()=>{for(const d of panel.querySelectorAll('details')){d.open=open;if(open)expandedRuns.add(d.dataset.runId);else expandedRuns.delete(d.dataset.runId);}};controls.append(b);}if(runs.length)panel.append(controls);
    const ordered=[...runs.filter(r=>!r.finishedMs),...runs.filter(r=>r.finishedMs).reverse()];
    for(const run of ordered){
      const detail=document.createElement('details');detail.dataset.runId=run.runId;detail.open=expandedRuns.has(run.runId);detail.ontoggle=()=>{if(!detail.isConnected)return;if(detail.open)expandedRuns.add(run.runId);else expandedRuns.delete(run.runId);};
      const summary=document.createElement('summary');summary.style.cursor='pointer';summary.style.padding='6px 0';
      summary.textContent=`${run.session===true?'Shell':run.session===false?'Parallel':'Run'} · ${run.language} · ${run.finishedMs?'exit ['+run.exitLabel+']':run.startedMs?'Running':'Waiting'}`;
      const timer=document.createElement('span');timer.dataset.ctlRunClock=String(run.startedMs||(!run.finishedMs?run.queuedMs:0));timer.dataset.end=String(run.finishedMs||0);summary.append(timer);detail.append(summary);
      if(run.reason){const reason=document.createElement('div');reason.textContent=run.reason;detail.append(reason);}
      const source=document.createElement('pre');source.className='ctl-hook-command';source.textContent=run.code;
      const jump=document.createElement('button');jump.textContent='Go to code block';jump.onclick=()=>g.__ctlJumpQueueRun?.(run.runId);detail.append(runCopyButtons(run),source,jump);panel.append(detail);
    }return panel;
  }

  const terminalFor=chat=>{if(!terminals.has(chat))terminals.set(chat,{draft:'',lines:[],pending:0,revision:0,history:[],cursor:0});return terminals.get(chat);};
  function terminalPanel(chat,shell){
    const state=terminalFor(chat), panel=document.createElement('div');panel.className='ctl-terminal';
    const output=document.createElement('div');output.className='ctl-terminal-output';output.setAttribute('role','log');
    for(const entry of state.lines){const line=document.createElement('pre');line.className=entry.kind;line.textContent=entry.text;output.append(line);}
    if(!state.lines.length)output.textContent='Persistent '+(shell.nix?'Nix':'Bash')+' session ready'+(shell.cwd?' · '+shell.cwd:'')+'.';
    const form=document.createElement('form');const input=document.createElement('textarea');input.className='ctl-terminal-input';input.rows=2;input.placeholder='Shell command (Enter to run; Shift+Enter for newline)';input.setAttribute('aria-label','Terminal command');input.value=state.draft;
    input.oninput=()=>{state.draft=input.value;};
    const submit=document.createElement('button');submit.type='submit';submit.className='ctl-hook-icon';submit.textContent='▶';submit.setAttribute('aria-label','Run terminal command');submit.disabled=typeof g.__chatgptCtlShellCommand!=='function';
    const pending=document.createElement('span');pending.textContent=state.pending?state.pending+' queued / running':'';
    const append=(kind,text)=>{if(text)state.lines.push({kind,text});while(state.lines.length>100)state.lines.shift();state.revision++;};
    form.onsubmit=async e=>{e.preventDefault();const code=input.value;if(!code.trim()||submit.disabled||activeChat()!==chat)return;const url=location.href;state.draft='';input.value='';state.history.push(code);if(state.history.length>100)state.history.shift();state.cursor=state.history.length;state.pending++;append('ctl-hook-command','$ '+code);popupSignature='';render();try{const result=await g.__chatgptCtlShellCommand({pageUrl:url,code});append('ctl-terminal-stdout',result.stdout);append('ctl-hook-stderr',result.stderr);append(result.code===0?'ctl-terminal-success':'ctl-hook-stderr','exit ['+result.code+'] · '+result.cwd);}catch(error){append('ctl-hook-stderr',String(error));}finally{state.pending--;state.revision++;popupSignature='';render();}};
    input.onkeydown=e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.isComposing){e.preventDefault();e.stopPropagation();form.requestSubmit();}else if((e.key==='ArrowUp'||e.key==='ArrowDown')&&!e.shiftKey&&!input.value.includes('\n')&&state.history.length){e.preventDefault();state.cursor=Math.max(0,Math.min(state.history.length,state.cursor+(e.key==='ArrowUp'?-1:1)));input.value=state.history[state.cursor]||'';state.draft=input.value;}};
    form.append(input,submit,pending);panel.append(output,form);return panel;
  }
  async function pollShell(){if(shellPolling||typeof g.__chatgptCtlShell!=='function'||!activeChat())return;shellPolling=true;const url=location.href;try{const state=await g.__chatgptCtlShell('status');if(location.href===url){g.__ctlShellState={...state,url};g.__ctlApplyRunState?.(state.runs);render();}}catch{}finally{shellPolling=false;}}
  let manualPending = new Set();
  let manualErrors = new Map();
  let nativeTitle = document.title;
  let lastDecoratedTitle = '';
  let titleChat = activeChat();
  let tabIconState = '';
  let tabIconAnimated = false;
  let iconStarted = 0;
  let lastIconFrame = -1;
  let generationChat = '', localGenerationStart = 0, lastNativeGenerating = false, lastNativeSeenAt = 0;
  const iconInterval = Math.min(2000, Math.max(150, Number(theme.interval_ms) || 200));
  // Preserve the configured rotation period (12 legacy steps), but interpolate
  // four frames per step. Reuse PNGs and a single link, not a canvas per tick.
  const iconFrameInterval = Math.max(32, iconInterval / 4);
  const iconFrameCount = 48;
  const iconFrames = new Map();
  const colors = {running:theme.running||'#c49c47',generating:'#a855f7',code:'#e5c34b',loading:'#b78cff',failed:theme.failed||'#b7545e',aborted:theme.aborted||'#b78cff',completed:theme.completed||'#56d48b',idle:theme.idle||'#73b5e0'};
  let iconCanvas = null;
  let iconContext = null;
  function visibleHookProgress(chat) {
    if (snapshotChat !== chat) return null;
    const linked=snapshot?.latest_pr;
    const saved=snapshot?.progress;
    return saved?.status==='running' || (linked ? saved?.pr===linked.url : !saved?.pr || !snapshot?.latest_zip) ? saved : null;
  }
  function nativeGenerating() {
    return Array.from(document.querySelectorAll('main button, button[data-testid="stop-button"], button[data-composer-navigation-target="stop"]')).some(b=>
      b.getClientRects().length && !b.closest('[inert], [data-app-shell-active-page="false"], [data-chatgpt-ctl-local-ui], [data-ctl-code-language]') &&
      getComputedStyle(b).visibility!=='hidden' &&
      (b.matches('[data-testid="stop-button"], [data-composer-navigation-target="stop"]') ||
        /^stop(?:$|\s+(?:generating|generation|streaming|response|responding|answer)\b)/i.test(b.getAttribute('aria-label')||'') ||
        /stop generating/i.test(b.textContent||'')));
  }
  g.__ctlAnswerGenerationVisible = nativeGenerating;
  function answerGeneration(chat, now) {
    if (generationChat !== chat) {
      generationChat=chat;localGenerationStart=0;lastNativeGenerating=false;lastNativeSeenAt=0;
    }
    const native=!!chat && nativeGenerating();
    if(native)lastNativeSeenAt=now;
    // Ignore a brief Stop-button remount; don't restart the timer or flicker
    // the favicon while React rebuilds the native composer.
    const generating=!!chat && (native || (lastNativeGenerating && now-lastNativeSeenAt<400));
    const saved=snapshotChat===chat?snapshot?.generation:null;
    if(generating && !lastNativeGenerating) {
      localGenerationStart=now;
    }
    if(!generating) localGenerationStart=0;
    lastNativeGenerating=generating;
    let started=localGenerationStart;
    if(generating && saved?.status==='running') {
      const persisted=Date.parse(saved.started_at||'');
      if(Number.isFinite(persisted) && persisted<=now) started=Math.min(started||persisted,persisted);
    }
    const view=generating?{chat,startedMs:started,localStartedMs:localGenerationStart}:null;
    const previous=g.__ctlAnswerGeneration;
    if(previous?.chat!==view?.chat || previous?.startedMs!==view?.startedMs || previous?.localStartedMs!==view?.localStartedMs) {
      g.__ctlAnswerGeneration=view;
      g.__ctlRefreshAnswerActivity?.();
    }
    return view;
  }
  function frameImage(state, animated, frame) {
    const key=state+':'+(animated?frame:'static');
    if(iconFrames.has(key))return iconFrames.get(key);
    if(!iconCanvas){iconCanvas=document.createElement('canvas');iconCanvas.width=32;iconCanvas.height=32;iconContext=iconCanvas.getContext('2d');}
    const ctx=iconContext;if(!ctx)return null;
    ctx.clearRect(0,0,32,32);ctx.strokeStyle=colors[state];ctx.lineWidth=3;ctx.lineCap='round';
    ctx.globalAlpha=animated ? .23 : 1;ctx.beginPath();ctx.arc(16,16,11,0,Math.PI*2);ctx.stroke();ctx.globalAlpha=1;
    if(animated){const angle=frame*Math.PI*2/iconFrameCount;ctx.beginPath();ctx.arc(16,16,11,angle,angle+Math.PI*1.35);ctx.stroke();}
    ctx.fillStyle=colors[state];ctx.beginPath();ctx.arc(16,16,5,0,Math.PI*2);ctx.fill();
    const image=iconCanvas.toDataURL('image/png');iconFrames.set(key,image);return image;
  }
  function drawTabIcon() {
    if(!tabIconState)return;
    const id='ctl-chat-status-icon';
    let link=document.getElementById(id);
    const frame=tabIconAnimated?Math.floor((performance.now()-iconStarted)/iconFrameInterval)%iconFrameCount:0;
    if(lastIconFrame===frame && link?.dataset.status===tabIconState && link?.isConnected)return;
    const image=frameImage(tabIconState,tabIconAnimated,frame);if(!image)return;
    if(!link){link=document.createElement('link');link.id=id;link.rel='icon';link.type='image/png';link.setAttribute('sizes','32x32');}
    if(link.getAttribute('href')!==image)link.href=image;
    link.dataset.status=tabIconState;link.dataset.color=colors[tabIconState];
    if(!link.isConnected)document.head?.append(link);
    lastIconFrame=frame;
  }
  function updateTabIcon(chat, generation=answerGeneration(chat,Date.now())) {
    const hook=visibleHookProgress(chat)?.status;
    const link=document.getElementById('ctl-chat-status-icon');
    if(!chat){link?.remove();for(const old of document.querySelectorAll('link[data-ctl-original-icon]')){old.rel=old.dataset.ctlOriginalIcon;delete old.dataset.ctlOriginalIcon;}tabIconState='';return;}
    for(const old of document.querySelectorAll('link[rel~="icon"]'))if(old!==link){old.dataset.ctlOriginalIcon=old.rel;old.rel='ctl-inactive-icon';}
    // Answer generation always has purple priority, even if a hook is active.
    const state=generation?'generating':hook==='running'?'running':g.__ctlCodeRunning?'code':g.__ctlOutputLoading?'loading':hook==='failed'||hook==='aborted'?hook:hook==='completed'?'completed':'idle';
    const animate=theme.animate!==false&&!window.matchMedia('(prefers-reduced-motion: reduce)').matches&&['running','generating','code','loading'].includes(state);
    if(tabIconState!==state||tabIconAnimated!==animate){tabIconState=state;tabIconAnimated=animate;iconStarted=performance.now();lastIconFrame=-1;}
    drawTabIcon();
  }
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
    const base = Array.from(document.querySelectorAll('[data-app-shell-header-toolbar] .px-conversation-title-inline')).find(el=>el.getClientRects().length)?.textContent?.trim() || nativeTitle || 'ChatGPT';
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
    #chatgpt-ctl-hook-header .ctl-hook-summary { background:color-mix(in srgb, ${theme.background ?? "#000000"} ${(theme.opacity??.3)*100}%, transparent); border:1px solid #38404a; border-radius:6px; padding:4px 7px; cursor:pointer; display:flex; align-items:center; gap:6px; min-width:0; max-width:100%; }
    #chatgpt-ctl-hook-header .ctl-hook-summary:focus-visible { outline:2px solid ${theme.idle ?? "#73b5e0"}; }
    #chatgpt-ctl-hook-header .ctl-hook-text { overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
    #chatgpt-ctl-hook-header[data-status="running"] .ctl-hook-summary { border-color:${theme.running ?? "#c49c47"}; color:#f1d08c; }
    #chatgpt-ctl-hook-header[data-status="failed"] .ctl-hook-summary { border-color:${theme.failed ?? "#b7545e"}; color:#ff9ea9; }
    #chatgpt-ctl-hook-header[data-status="completed"] .ctl-hook-summary { border-color:${theme.completed ?? "#56d48b"}; color:#8dd8b1; }
    #chatgpt-ctl-hook-log { position:fixed; z-index:2147483640; width:min(80vw,780px); max-height:50vh; overflow:auto; background:linear-gradient(155deg,#ffffff0d,transparent 55%),color-mix(in srgb, ${theme.log_background ?? "#000000"} ${(theme.opacity ?? .3)*100}%, transparent); backdrop-filter:blur(${theme.blur ?? 18}px) saturate(135%); color:#cfd7df; border:${theme.border_width ?? 1}px solid var(--ctl-log-border,${theme.idle ?? "#73b5e0"}); border-radius:8px; padding:10px; white-space:pre-wrap; overflow-wrap:anywhere; box-shadow:inset 0 1px 0 #ffffff17,0 12px 35px #000b; font:12px/1.45 ui-monospace,SFMono-Regular,Consolas,monospace; }
    #chatgpt-ctl-hook-log .ctl-hook-log-head { position:sticky; top:-10px; background:color-mix(in srgb, ${theme.log_background ?? "#000000"} ${(theme.opacity??.3)*100}%, transparent); backdrop-filter:blur(${theme.blur ?? 18}px); padding:0 0 7px; border-bottom:1px solid var(--ctl-log-border,${theme.idle ?? "#73b5e0"}); margin-bottom:8px; color:#93acc3; }
    #chatgpt-ctl-hook-log[data-status="running"] { --ctl-log-border:${theme.running ?? "#c49c47"}; }
    #chatgpt-ctl-hook-log[data-status="failed"] { --ctl-log-border:${theme.failed ?? "#b7545e"}; }
    #chatgpt-ctl-hook-log[data-status="completed"] { --ctl-log-border:${theme.completed ?? "#56d48b"}; }
    #chatgpt-ctl-hook-log[data-status="aborted"] { --ctl-log-border:${theme.aborted ?? "#b78cff"}; }
    #chatgpt-ctl-hook-header[data-status="aborted"] .ctl-hook-summary { border-color:${theme.aborted ?? "#b78cff"}; color:#cbaaff; }
    #chatgpt-ctl-hook-log .ctl-hook-actions { display:flex; align-items:center; gap:8px; justify-content:space-between; flex-wrap:wrap; }
    #chatgpt-ctl-hook-log button { border:1px solid #555; border-radius:5px; background:transparent; color:inherit; padding:4px 8px; cursor:pointer; font:inherit; }
    #chatgpt-ctl-hook-log button.ctl-hook-icon {border:0;background:transparent;color:#aaa;font-size:17px;padding:3px 7px;transition:color .18s ease;}
    #chatgpt-ctl-hook-log button.ctl-hook-icon:hover:not(:disabled) {color:#56d48b;}
    #chatgpt-ctl-hook-log button.ctl-hook-icon[data-active="true"] {color:#56d48b;}
    #chatgpt-ctl-hook-log button:not(.ctl-hook-icon):hover:not(:disabled) {color:#fff;border-color:#84bfff;}
    #chatgpt-ctl-hook-log button:disabled { opacity:.5; cursor:default; }
    #chatgpt-ctl-hook-log button[aria-selected="true"] { border-color:var(--ctl-log-border); color:#fff; background:#ffffff12; }
    #chatgpt-ctl-hook-log .ctl-hook-tabs { display:flex; gap:5px; flex-wrap:wrap; padding:8px 0 2px; }
    #chatgpt-ctl-hook-log pre { white-space:pre-wrap; overflow-wrap:anywhere; margin:4px 0 9px; font:inherit; }
    #chatgpt-ctl-hook-log .ctl-hook-command { color:#b9d8fc; border:1px solid #414a55; padding:7px; border-radius:5px; background:transparent; }
    #chatgpt-ctl-hook-log .ctl-hook-stderr { color:#ff9b9b; }
    #chatgpt-ctl-hook-log .ctl-hook-log-line { margin:2px 0; }
    #chatgpt-ctl-hook-log .ctl-terminal {font:12px/1.45 "JetBrainsMono Nerd Font","JetBrains Mono",monospace;background:transparent;}
    #chatgpt-ctl-hook-log .ctl-terminal-output {min-height:80px;max-height:28vh;overflow:auto;padding:6px;white-space:pre-wrap;overflow-wrap:anywhere;}
    #chatgpt-ctl-hook-log .ctl-terminal form {display:flex;align-items:center;gap:6px;padding:6px;border-top:1px solid #444;}
    #chatgpt-ctl-hook-log .ctl-terminal-input {flex:1;min-width:0;background:transparent;color:#ddd;border:1px solid #555;border-radius:4px;padding:6px;font:inherit;resize:vertical;}
    #chatgpt-ctl-hook-log .ctl-terminal-success {color:#56d48b;}
    #chatgpt-ctl-hook-log .ctl-hook-log-time { color:#81909b; }
  `;
  (document.head || document.documentElement).append(style);

  function duration(ms) {
    if (!Number.isFinite(ms) || ms < 0) return '0s';
    const s = Math.floor(ms / 1000);
    return s >= 3600 ? `${Math.floor(s/3600)}h${Math.floor(s%3600/60)}m` : s >= 60 ? `${Math.floor(s/60)}m${s%60}s` : `${s}s`;
  }
  function age(iso, now) { const t=Date.parse(iso || ''); return Number.isFinite(t) ? `${duration(Math.max(0,now-t))} ago` : ''; }
  function activeChat() { return location.pathname.match(/\/(?:c|local)\/([0-9a-f]{8}-[0-9a-f-]{27,})/i)?.[1]?.toLowerCase() || ''; }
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
      root = document.createElement('div'); root.id = 'chatgpt-ctl-hook-header';root.dataset.chatgptCtlLocalUi='';
      const button = document.createElement('button'); button.type = 'button'; button.className = 'ctl-hook-summary';
      button.title = 'Expand hook lifecycle logs'; button.setAttribute('aria-expanded', String(expanded));
      const summary = document.createElement('span'); summary.className = 'ctl-hook-text'; summary.textContent='Hook: checking…';
      const icon=document.createElement('span');icon.className='ctl-hook-live-shell';icon.hidden=true;icon.style.color=theme.completed??'#56d48b';button.append(icon,summary); root.append(button);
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
  function publishStreamRetry(chat) {
    const retry=chat&&snapshotChat===chat?snapshot?.stream_retry:null;
    const previous=g.__ctlStreamRetryState;
    g.__ctlStreamRetryState=retry?{...retry,chat}:null;
    // Refresh countdown each second, including when there is no answer
    // currently generating. Null updates remove stale counts on navigation.
    if(retry||previous)g.__ctlRefreshAnswerActivity?.();
  }
  function render() {
    if (!activeChat()) {
      publishStreamRetry('');
      document.getElementById('chatgpt-ctl-hook-header')?.remove();
      pane?.remove(); pane = null; updateTabTitle([]); updateTabIcon(''); return;
    }
    const root = mount();
    const now=Date.now();
    if (snapshotChat !== activeChat()) { snapshot=null; snapshotChat=""; }
    publishStreamRetry(activeChat());
    const linked=snapshot?.latest_pr;
    const progress=visibleHookProgress(activeChat());
    const pr=progress?.status==='running' && !progress.pr ? null : linked;
    const latest=progress?.zip ? {label:progress.zip,saved_at:progress.zip_saved_at || progress.stage_started_at} : snapshot?.latest_zip;
    if (root) root.dataset.status = progress?.status || 'idle';
    const parts=[];
    const generation=answerGeneration(activeChat(),now);
    if(generation) { parts.push(`ANSWER ${duration(Math.max(0,now-generation.startedMs))}`); g.__ctlRefreshAnswerActivity?.(); }
    else if(snapshot?.generation?.status==='running') parts.push('Answer: verifying status…');
    const clock = iso => { const t = Date.parse(iso || ''); return Number.isFinite(t) ? new Date(t).toLocaleTimeString([], {hour12:false}) : ''; };
    if (pr && (!progress?.pr || progress.pr===pr.url)) parts.push('PR '+pr.url.replace('https://github.com/','').replace('/pull/',' #')+' · '+pr.state);
    else if (progress?.pr) parts.push('PR #'+progress.pr.split('/').pop());
    else if (latest?.label) parts.push(`ZIP ${latest.label} (${clock(latest.saved_at)}; ${age(latest.saved_at,now)})`);
    else parts.push(progress?.status==='running' ? 'ZIP: downloading…' : snapshot ? 'ZIP: none' : 'ZIP: checking…');
    if (progress?.status==='running') {
      parts.push(`RUNNING ${duration(now-Date.parse(progress.started_at))} since ${clock(progress.started_at)}`);
      parts.push(`${progress.stage || 'hook'} ${duration(now-Date.parse(progress.stage_started_at))}`);
    } else if (progress?.status) {
      const end=Date.parse(progress.completed_at || '') || now;
      const elapsed=duration(end-Date.parse(progress.started_at));
      if(progress.status==='completed') parts.push(`${elapsed} · exit [0] at ${clock(progress.completed_at)}`);
      else {
        const lastExit=(snapshot?.events||[]).filter(e=>e.run_started_at===progress.started_at && e.stage===progress.stage && e.label==='command exit').at(-1);
        const observed=lastExit?.detail.match(/^exit \[(-?\d+)\]$/)?.[1];
        parts.push(`${progress.status.toUpperCase()} ${elapsed}${progress.status==='failed' && observed && Number(observed)!==0 ? ` · last exit [${observed}]` : ''} at ${clock(progress.completed_at)}`);
      }
    } else if (pr) { /* GitHub status is independent of historical ZIP output. */ } else if (snapshot?.events?.length) parts.push(snapshot.events[snapshot.events.length-1].label);
    else parts.push(snapshot ? (snapshot.configured ? 'Hook: idle' : 'Hook: not configured') : 'Hook: checking…');
    if(progress?.status!=='running'&&g.__ctlCodeStartedMs)parts.push(`CODE ${duration(now-g.__ctlCodeStartedMs)}`);
    updateTabTitle(parts); updateTabIcon(activeChat(),generation);
    if (!root) return;
    const summary=root.querySelector('.ctl-hook-text'); if(summary && summary.textContent !== parts.join(' · ')) summary.textContent=parts.join(' · ');
    const button=root.querySelector('.ctl-hook-summary');
    if(button) { button.setAttribute('aria-expanded',String(expanded)); button.title = parts.join(' · ') + '\nClick to expand hook lifecycle logs'; }
    const liveShell=g.__ctlShellState?.url===location.href?g.__ctlShellState:null;
    const liveIcon=root.querySelector('.ctl-hook-live-shell');if(liveIcon){liveIcon.hidden=!liveShell?.active;const glyph=liveShell?.active?(liveShell.nix?'❄':'$_'):'';if(liveIcon.textContent!==glyph)liveIcon.textContent=glyph;liveIcon.title=liveShell?.active?`Persistent ${liveShell.nix?'Nix':'Bash'} session active`:'';liveIcon.setAttribute('aria-label',liveIcon.title);}
    if (!expanded) { pane?.remove(); pane=null; popupSignature=""; return; }
    if (!pane || !pane.isConnected) { pane=document.createElement('div'); pane.id='chatgpt-ctl-hook-log';pane.dataset.chatgptCtlLocalUi=''; pane.className='ctl-hook-log'; document.body.append(pane); }
    pane.dataset.status = progress?.status || "idle";
    positionLog(root);
    const chat = activeChat();
    const run = progress?.started_at || "";
    if (popupChat !== chat || popupRun !== run) {
      if(popupChat!==chat||!['terminal','runs'].includes(selectedStage))selectedStage = "overview"; popupChat = chat; popupRun = run; popupSignature = "";
    }
    const events = snapshot?.events || [];
    // Legacy persisted events remain visible in Overview; only new events
    // carry unambiguous run/stage identity. Never mix output from older runs.
    const current = events.filter(e => run && e.run_started_at === run);
    const stages = [...new Set([...(run && !progress?.pr ? ["download"] : []), ...current.map(e=>e.stage).filter(Boolean), ...(progress?.stage ? [progress.stage] : [])])];
    const lastPr = events.findLast(e=>e.stage==='PR' && e.label==='hook started')?.run_started_at;
    if(lastPr) stages.push('Last PR');
    const pending = manualPending.has(chat);
    const shell=g.__ctlShellState?.url===location.href?g.__ctlShellState:null;
    if(shell?.active)stages.push('terminal');
    stages.push('runs');const runs=selectedStage==='runs'?g.__ctlRunQueueHistory?.()||[]:[];
    if (selectedStage !== "overview" && !stages.includes(selectedStage)) selectedStage = "overview";
    const signature = JSON.stringify([snapshot, selectedStage, pending, manualErrors.get(chat),shell,shellPending,shellError,selectedStage==='terminal'?terminalFor(chat).revision:0,runs.map(r=>[r.runId,r.startedMs,r.finishedMs,r.exitLabel,r.reason])]);
    if (popupSignature === signature && pane.childElementCount){if(selectedStage==='runs')updateRunTimers(now);return;}
    popupSignature = signature;
    const oldScroll=pane.scrollTop;
    const wasNearBottom=pane.scrollHeight-pane.scrollTop-pane.clientHeight<45;
    const focused=pane.querySelector('.ctl-terminal-input')===document.activeElement;
    const oldInput=pane.querySelector('.ctl-terminal-input');const selection=focused?[oldInput.selectionStart,oldInput.selectionEnd]:null;
    pane.replaceChildren();
    const h=document.createElement('div'); h.className='ctl-hook-log-head';
    const actions=document.createElement('div'); actions.className='ctl-hook-actions';
    if(pr){
      const link=document.createElement('a');link.href=pr.url;link.target='_blank';link.rel='noopener noreferrer';
      link.textContent=pr.url.replace('https://github.com/','').replace('/pull/',' #')+' · '+pr.state;
      link.style.color='#9aceff';h.append(link);
    }
    const heading=document.createElement('span'); heading.textContent=`Hook logs · ${snapshot?.stats?.lines ?? 0} L · ${snapshot?.stats?.words ?? 0} W`;
    const runButton=document.createElement('button'); runButton.type='button';
    runButton.className='ctl-hook-icon';runButton.textContent=pending?'◌':'▶';runButton.setAttribute('aria-label','Run hook');
    // The target of Play is the latest linked PR, even while a ZIP hook is
    // running. UNKNOWN is a verification problem, not a terminal PR state.
    const playPr=linked;
    const playReason=!snapshot?.configured?'No hook configured for this chat':
      playPr&&!snapshot.pr_enabled?'Enable the PR hook first':
      playPr&&['MERGED','CLOSED'].includes(playPr.state)?'PR is '+playPr.state:
      typeof g.__chatgptCtlRunHook!=='function'?'Hook control unavailable':
      pending?'Hook request pending':'';
    runButton.disabled=Boolean(playReason);
    runButton.title=playReason || (playPr?'Verify and run the configured PR hook for '+playPr.url:'Run the configured hook on the latest assistant ZIP');
    runButton.addEventListener('click',async()=>{
      if(activeChat()!==chat || manualPending.has(chat) || runButton.disabled)return;
      manualPending.add(chat);manualErrors.delete(chat);render();
      try { await g.__chatgptCtlRunHook(chat,playPr?.url); }
      catch(error){manualErrors.set(chat,String(error));}
      finally {manualPending.delete(chat);render();}
    });
    const session=document.createElement('button');session.type='button';session.className='ctl-hook-icon';session.dataset.active=String(!!shell?.active);session.textContent=shellPending||shell?.starting?'◌':shell?.nix?'❄':'$_';session.disabled=shellPending||!((shell?.available??shell?.configured)||shell?.active||shell?.starting);session.title=shell?.starting?'Persistent shell initializing (click to stop)':shell?.active?`Stop ${shell.nix?'Nix':'Bash'} session (${shell.pending} queued/running)${shell.targetChanged?' · execution directory changed':''}`:`Start persistent ${shell?.nix?'Nix':'Bash'} session${shell?.targetCwd?' in '+shell.targetCwd:''}`;session.setAttribute('aria-label',session.title);
    session.onclick=async()=>{if(shellPending)return;const url=location.href;shellPending=true;shellError='';render();try{const state=await g.__chatgptCtlShell('toggle');if(location.href===url){g.__ctlShellState={...state,url};if(state.active){terminals.delete(chat);selectedStage='terminal';}}}catch(e){shellError=String(e);}finally{shellPending=false;render();}};
    const stop=document.createElement('button');stop.type='button';stop.className='ctl-hook-icon';stop.textContent='■';stop.title='Stop active hook and advance queue';stop.setAttribute('aria-label',stop.title);stop.disabled=snapshot?.progress?.status!=='running';
    stop.onclick=async()=>{if(activeChat()!==chat||stop.disabled)return;stop.disabled=true;try{await g.__chatgptCtlStopHook(chat);}catch(error){manualErrors.set(chat,String(error));}finally{render();}};
    const buttons=document.createElement('span');buttons.append(runButton,stop,session);actions.append(heading,buttons);h.append(actions);
    if(snapshot?.queue?.length){const queue=document.createElement('div');queue.textContent='Hook queue ('+snapshot.queue.length+')';for(const [i,item] of snapshot.queue.entries()){const row=document.createElement('div');row.textContent=(i+1)+'. '+item.label+' · waiting';queue.append(row);}h.append(queue);}
    if(playReason&&!pending){const reason=document.createElement('div');reason.textContent='Play unavailable: '+playReason;h.append(reason);}
    if(snapshot?.pr_auto||linked?.status_error){const info=document.createElement('div');info.className='ctl-hook-stderr';info.textContent=[snapshot?.pr_auto,linked?.status_error?'GitHub status: '+linked.status_error:''].filter(Boolean).join('\n');h.append(info);}
    if(shell?.fallback&&shell.targetCwd){const home=document.createElement('div');home.textContent='Code / shell directory: '+shell.targetCwd+' (~, no chat hook)';h.append(home);}
    if(shell?.targetChanged){const hint=document.createElement('div');hint.textContent='Shell started in '+shell.cwd+'; next execution target is '+shell.targetCwd+'. An idle shell will restart on the next run.';h.append(hint);}
    if(shellError||shell?.error){const err=document.createElement('div');err.className='ctl-hook-stderr';err.textContent=shellError||shell.error;h.append(err);}
    if(manualErrors.has(chat)){const err=document.createElement('div');err.className='ctl-hook-stderr';err.textContent=manualErrors.get(chat);h.append(err);}
    const tabs=document.createElement('div');tabs.className='ctl-hook-tabs';tabs.setAttribute('role','tablist');
    for(const stage of ['overview',...stages]){
      const tab=document.createElement('button');tab.type='button';tab.setAttribute('role','tab');tab.setAttribute('aria-selected',String(stage===selectedStage));
      const rows=current.filter(e=>e.stage===stage);
      const last=rows.at(-1);
      const terminal=rows.findLast(e=>/^hook (stage completed|stage skipped|failed|aborted|completed)$/.test(e.label));
      const state=stage==='overview'?'':terminal?.label.includes('skipped')?' · skipped':terminal?.label.includes('failed')?' · failed':terminal?.label.includes('aborted')?' · aborted':terminal?' · ✓':progress?.stage===stage&&progress.status==='running'?' · running':stage==='download'&&rows.some(e=>e.label==='ZIP downloaded')?' · ✓':'';
      tab.textContent=(stage==='overview'?'Overview':stage==='terminal'?'Terminal':stage==='runs'?'Runs':stage)+state;
      if(last)tab.title=new Date(last.at).toLocaleString();
      tab.addEventListener('click',()=>{selectedStage=stage;popupSignature='';render();if(pane)pane.scrollTop=0;});tabs.append(tab);
    }
    h.append(tabs);pane.append(h);
    const content=document.createElement('div');content.setAttribute('role','tabpanel');
    if(selectedStage==='runs'){content.append(runsPanel(runs));pane.append(content);updateRunTimers(now);pane.scrollTop=oldScroll;return;}
    if(selectedStage==='terminal'&&shell?.active){content.append(terminalPanel(chat,shell));pane.append(content);const out=content.querySelector('.ctl-terminal-output');out.scrollTop=out.scrollHeight;if(focused){const input=content.querySelector('textarea');input.focus({preventScroll:true});if(selection)input.setSelectionRange(...selection);}return;}
    const shown=selectedStage==='Last PR' ? events.filter(e=>e.run_started_at===lastPr)
      : selectedStage==='overview'?events.filter(e=>!['stdout','stderr','command','hook command output'].includes(e.label)):current.filter(e=>e.stage===selectedStage);
    if(!shown.length)content.textContent=selectedStage==='overview'?'No hook events yet':'No recorded output for this stage';
    for(const e of shown){
      const row=document.createElement('div');row.className='ctl-hook-log-line';
      const label=document.createElement('div');label.className='ctl-hook-log-time';
      label.textContent=`${clock(e.at)}  ${e.label}${e.elapsed_ms!=null?` (${duration(e.elapsed_ms)})`:''}`;row.append(label);
      if(e.detail){const detail=document.createElement('pre');detail.textContent=e.detail;if(e.label==='command')detail.className='ctl-hook-command';if(e.label==='stderr'||e.label==='command error')detail.className='ctl-hook-stderr';row.append(detail);}
      content.append(row);
    }
    if(selectedStage==='overview'&&events.some(e=>!e.run_started_at&&e.label==='hook command output')){
      for(const e of events.filter(e=>!e.run_started_at&&e.label==='hook command output')){const old=document.createElement('pre');old.textContent=`Legacy output ${clock(e.at)}\n${e.detail}`;content.append(old);}
    }
    pane.append(content);pane.scrollTop=wasNearBottom?pane.scrollHeight:oldScroll;
  }
  g.__chatgptCtlHookHeaderUpdate = function(chatId, data) {
    if (activeChat()!==chatId) return;
    snapshotChat=chatId; snapshot=data; render();
  };
  const observer=new MutationObserver(records => { if(!records.some(r=>!r.target.closest?.('head,[data-chatgpt-ctl-local-ui]')&&[...r.addedNodes,...r.removedNodes].some(n=>!(n instanceof Element&&n.matches('[data-chatgpt-ctl-local-ui]')))))return;const root=document.getElementById('chatgpt-ctl-hook-header'); if (activeChat() && (!root?.isConnected || root.parentElement!==findToolbar())) render(); });
  observer.observe(document.documentElement,{childList:true,subtree:true});
  // Fast ticks only draw a cached animation frame; slower status polls inspect DOM.
  setInterval(()=>{if(tabIconAnimated)drawTabIcon();},iconFrameInterval);
  setInterval(()=>updateTabIcon(activeChat()),Math.min(200,iconInterval));
  setInterval(render, 1000);setInterval(()=>void pollShell(),1500);void pollShell();
  document.addEventListener('pointerdown',e=>{if(expanded&&!pane?.contains(e.target)&&!document.getElementById('chatgpt-ctl-hook-header')?.contains(e.target)){expanded=false;render();}},true);
  window.addEventListener('resize', () => { if (expanded) render(); });
  render();
}
