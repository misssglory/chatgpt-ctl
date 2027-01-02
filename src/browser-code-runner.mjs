/**
 * Browser-side, opt-in code block controls. Called using Playwright addInitScript
 * and evaluate: must remain self-contained (no closure dependencies).
 */
export function installCodeRunnerButtons(theme = {}) {
  const w = window;
  const uiMono = `${JSON.stringify(theme.font_family || 'JetBrainsMono Nerd Font')}, "JetBrains Mono", monospace`;
  if (w.__chatgptCtlCodeRunnerInstalled) return;
  w.__chatgptCtlCodeRunnerInstalled = true;

  const shellState=()=>w.__ctlShellState?.url===location.href?w.__ctlShellState:null;
  const refreshShellButton=root=>{const b=root.querySelector('[data-ctl-session-run]');if(!b)return;const state=shellState();b.hidden=!((state?.available??state?.configured)||state?.active||state?.starting)&&!b.dataset.ctlRunning;if(!b.dataset.ctlRunning){const nix=state?.targetNix??state?.nix;const glyph=nix?'❄':'$_';if(b.textContent!==glyph)b.textContent=glyph;b.title=`Run in persistent ${state?.targetChanged?'new ':''}${nix?'Nix':'Bash'} session${state?.targetCwd?' · '+state.targetCwd:''} (wait for answer/hook and FIFO)`;}};
  const originalCodeOf = root => root.querySelector('pre code, [data-code-block-source] code, [data-code-block-content] code, .chatgpt-code-scrollport code, :scope > code, code[class*="language-"]');
  const canonicalLanguage = raw => /^(bash|sh|shell|zsh)$/i.test(raw) ? 'bash' : /^sql$/i.test(raw) ? 'sql' : /^(python|py|python3)$/i.test(raw) ? 'python' : null;
  const languageLabel = root => {
    const toolbar = root.querySelector('[data-code-block-controls="true"]');
    const heading = toolbar?.parentElement?.parentElement;
    return root.querySelector('[data-code-language]') || heading?.querySelector(':scope > div.min-w-0') || heading?.querySelector('[class*="truncate"]') || null;
  };
  const rawLanguage = root => {
    const code = originalCodeOf(root);
    const label = languageLabel(root);
    const candidates = [root.getAttribute('data-language'), root.getAttribute('data-code-language'), code?.getAttribute('data-language'), code?.getAttribute('data-code-language'), /language-([a-z0-9_+#.-]+)/i.exec(code?.className || '')?.[1], label?.getAttribute('data-code-language'), label?.textContent, root.dataset.ctlCodeLanguage];
    const labels=candidates.map(x=>String(x||'').trim().toLowerCase());
    return labels.find(x=>canonicalLanguage(x)) || labels.find(x=>/^[a-z0-9_+#.-]{1,32}$/.test(x)) || 'plaintext';
  };
  const language = root => canonicalLanguage(rawLanguage(root));
  // Wcc owns connection persistence; share the folder snapshot across mounted blocks.
  const sqlStates=new Map();
  const sqlKey=()=>location.pathname.match(/\/(?:c|local)\/([0-9a-f-]{36})/i)?.[1]?.toLowerCase();
  const connectionValue=c=>JSON.stringify([c.user,c.database]);
  const refreshSqlPeers=()=>{for(const root of activeRoots())if(root.dataset.ctlCodeLanguage==='sql')refreshSqlTarget(root);};
  const loadSqlConnections=async(key,selection)=>{
    const state=sqlStates.get(key)||{connections:[],folder:'',at:0};sqlStates.set(key,state);
    if(state.busy)return;
    state.busy=true;state.error='';refreshSqlPeers();
    try{
      const bridge=w.__chatgptCtlSqlConnections;
      if(typeof bridge!=='function')throw new Error('Wcc connection interface unavailable');
      const result=await bridge({pageUrl:location.href,...(selection?{selection}:{})});
      state.connections=result.connections;state.folder=result.folder;state.at=Date.now();
    }catch(error){state.error=String(error?.message||error);state.at=Date.now();}
    finally{state.busy=false;refreshSqlPeers();}
  };
  const refreshSqlTarget=root=>{
    const key=sqlKey();let row=root.querySelector('[data-ctl-sql-target]');
    if(!key||language(root)!=='sql'){row?.remove();return;}
    const controls=root.querySelector('[data-code-block-controls="true"]');if(!controls)return;
    const headerCandidates=[controls.parentElement,controls.parentElement?.parentElement].filter(Boolean);
    const label=headerCandidates.flatMap(header=>Array.from(header.children)).find(el=>!el.contains(controls)&&!el.closest('[data-ctl-sql-target]')&&/^sql$/i.test(el.textContent.trim()));
    if(!row||row.dataset.ctlSqlKey!==key){
      row?.remove();row=document.createElement('span');row.dataset.ctlSqlTarget='true';row.dataset.ctlSqlKey=key;row.dataset.chatgptCtlLocalUi='true';
      const field=document.createElement('select');field.setAttribute('aria-label','SQL database');
      field.addEventListener('change',()=>{if(sqlKey()!==key)return;const state=sqlStates.get(key);const choice=state?.connections.find(c=>connectionValue(c)===field.value);if(choice)void loadSqlConnections(key,{user:choice.user,database:choice.database});});
      const reload=document.createElement('button');reload.type='button';reload.textContent='↻';reload.title='Refresh wcc connections';reload.setAttribute('aria-label','Refresh SQL databases');reload.addEventListener('click',()=>{if(sqlKey()===key)void loadSqlConnections(key);});
      row.append(field,reload);
    }
    if(label&&label!==controls&&label!==root&&label.parentElement?.contains(controls)&&!label.contains(controls)){
      label.dataset.ctlSqlLabel='true';if(row.previousElementSibling!==label)label.after(row);
    }else if(row.parentElement!==controls)controls.prepend(row);
    const state=sqlStates.get(key);const field=row.querySelector('select');
    const entries=state?.connections||[];const signature=JSON.stringify([entries,state?.error||'',!!state?.busy&&!entries.length]);
    if(row.dataset.signature!==signature){row.dataset.signature=signature;field.replaceChildren();if(!entries.length||state?.error){const option=new Option(state?.error?'Unavailable':state?.busy?'Loading…':'No saved databases','');field.add(option);}else for(const c of entries)field.add(new Option(`${c.user} / ${c.database}`,connectionValue(c)));}
    if(entries.length&&!state?.error)field.value=connectionValue(entries[0]);
    field.disabled=!!state?.busy||!!state?.error||!entries.length;row.querySelector('button').disabled=!!state?.busy;
    row.title=state?.error|| (state?.busy?'Loading / saving wcc connection…':state?.folder)||'Wcc connections for the execution directory (chat hook or home)';
    if(!state||(!state.busy&&document.visibilityState==='visible'&&document.hasFocus()&&Date.now()-state.at>30000))void loadSqlConnections(key);
  };

  const monacoLanguage = lang => ({bash:'shell',sh:'shell',js:'javascript',ts:'typescript',yml:'yaml',md:'markdown',txt:'plaintext',text:'plaintext','c++':'cpp','c#':'csharp',rs:'rust',dockerfile:'dockerfile'})[lang] || lang;
  const editors = new Map();
  function disposeMonaco(host) {
    const entry=editors.get(host); if(!entry)return;
    editors.delete(host);entry.subscription?.dispose();entry.editor.dispose();entry.model.dispose();host.replaceChildren();
  }
  function mountMonaco(host, lang, value, readOnly) {
    if(!w.__ctlMonaco?.editor || !host.isConnected)return null;
    let model,editor;
    try {
      const api=w.__ctlMonaco.editor;
      const id=monacoLanguage(lang);
      model=api.createModel(value,w.__ctlMonaco.languages?.getLanguages && !w.__ctlMonaco.languages.getLanguages().some(x=>x.id===id)?'plaintext':id);
      host.style.height=`${Math.max(72,Math.min(innerHeight*.6,model.getLineCount()*19+24))}px`;
      editor=api.create(host,{model,theme:'ctl-black',readOnly,domReadOnly:readOnly,automaticLayout:true,minimap:{enabled:false},scrollBeyondLastLine:false,wordWrap:'off',fontFamily:theme.font_family||'JetBrainsMono Nerd Font, monospace',fontSize:12,lineHeight:19,lineNumbers:'on',glyphMargin:false,folding:false,overviewRulerLanes:0,renderLineHighlight:'none',padding:{top:8,bottom:8},quickSuggestions:false,contextmenu:false,ariaLabel:`${lang} code ${readOnly?'view':'editor'}`});
      editors.set(host,{editor,model});
      return editor;
    } catch(error) {editor?.dispose();model?.dispose();host.replaceChildren();host.style.height='';host.dataset.monacoError=String(error?.stack||error);console.warn('[chatgpt-ctl] Monaco unavailable: '+host.dataset.monacoError);return null;}
  }
  const composer = () => Array.from(document.querySelectorAll('[contenteditable="true"][data-composer-markdown], .ProseMirror[contenteditable="true"][role="textbox"], #prompt-textarea[contenteditable="true"]')).find(el=>el.getClientRects().length&&!el.closest('[inert], [data-app-shell-active-page="false"]')&&getComputedStyle(el).visibility!=='hidden');
  const appendToComposer = (output) => {
    const el = composer();
    if (!el) throw new Error('ChatGPT message composer is not available');
    el.focus();
    const selection = document.getSelection();
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    selection.removeAllRanges();
    selection.addRange(range);
    // ProseMirror handles insertText through its native input pipeline. Do not
    // use innerHTML, textContent, or .fill(), which destroy the existing draft.
    if (!document.execCommand('insertText', false, '\n\n' + output)) {
      throw new Error('ChatGPT editor rejected insertion; existing draft preserved');
    }
  };

  const formatClock = (date) => date.toLocaleTimeString(undefined, {
    hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false,
  });
  const formatElapsed = (milliseconds) => {
    const seconds = Math.max(0, milliseconds) / 1000;
    return seconds < 60 ? `${seconds.toFixed(1)}s` :
      `${Math.floor(seconds / 60)}m ${Math.floor(seconds % 60)}s`;
  };
  const cssId = 'chatgpt-ctl-code-runner-ui';
  const ensureCss = () => {
    if (document.getElementById(cssId)) return;
    const style = document.createElement('style');
    style.id = cssId;
    const surfaceOpacity=Math.max(0,Math.min(1,theme.opacity??.3))*100;
    const surface=color=>`color-mix(in srgb, ${color} ${surfaceOpacity}%, transparent)`;
    style.textContent = `
      [data-ctl-sql-label] {flex:0 0 auto!important;}
      [data-ctl-sql-target] {display:inline-flex;align-items:center;gap:4px;flex:0 1 auto;min-width:0;margin-inline:6px;color:var(--ctl-code-border);font:11px ${uiMono};vertical-align:middle;}
      [data-ctl-sql-target] select {min-width:0;max-width:min(42vw,360px);background:#000;color:inherit;border:1px solid #665479;border-radius:4px;padding:3px 5px;font:inherit;}
      [data-ctl-sql-target] button {color:inherit;background:#000;border:0;padding:2px 4px;cursor:pointer;font:inherit;min-width:0!important;min-height:0!important;}

      [data-ctl-code-language] {background:${theme.background ?? "#000000"}!important;border:${theme.border_width ?? 1}px solid var(--ctl-code-border)!important;border-radius:8px;box-sizing:border-box;}
      [data-ctl-code-language] pre, [data-ctl-code-language] [data-code-block-source], [data-ctl-code-language] [data-code-block-content], [data-ctl-code-language] [data-code-block-controls],
      [data-ctl-code-language] [data-markdown-copy="exclude"]:has([data-code-block-controls]),
      [data-ctl-code-language] [data-markdown-copy="exclude"]:has([data-code-block-controls])::before,
      [data-ctl-code-language] [data-markdown-copy="exclude"]:has([data-code-block-controls])::after {background:${theme.background ?? "#000000"}!important;}
      [data-ctl-code-language] [data-markdown-copy="exclude"]:has([data-code-block-controls]) {box-shadow:none!important;}
      /* Suppress Monaco/native command focus rings; keep the outer language border
         and the keyboard focus indicator on action buttons. */
      [data-ctl-code-language]:focus,[data-ctl-code-language]:focus-within,
      [data-ctl-code-language] :is(pre,code,[data-code-block-source],[data-code-block-content],.ctl-monaco-host,.monaco-editor,.overflow-guard,.view-lines,.inputarea,.chatgpt-ctl-editor textarea):is(:focus,:focus-within,:focus-visible) {outline:none!important;box-shadow:none!important;}
      [data-ctl-code-language] :is(.monaco-editor,.overflow-guard,.view-lines,.inputarea) {outline:none!important;box-shadow:none!important;border-color:transparent!important;}
      [data-ctl-code-language] :is([data-code-block-source],[data-code-block-content],pre,pre code,.ctl-monaco-host) {outline:none!important;box-shadow:none!important;border-color:transparent!important;}
      [data-ctl-code-language] [data-code-block-controls] button:focus-visible {outline:1px solid var(--ctl-code-border)!important;outline-offset:2px;}
      [data-ctl-code-language] {--ctl-code-border:${theme.other_border ?? "#666666"};}
      [data-ctl-code-language="bash"] {--ctl-code-border:${theme.bash_border ?? "#56d48b"};}
      [data-ctl-code-language="sql"] {--ctl-code-border:${theme.sql_border ?? "#b78cff"};}
      [data-ctl-code-language="python"] {--ctl-code-border:${theme.python_border ?? "#e5c34b"};}
      [data-ctl-stop-style] {background:transparent!important;box-shadow:none!important;border:0!important;color:var(--color-background-composer-primary,var(--color-text-accent,#84bfff))!important;transition:color .2s ease;}
      [data-ctl-stop-style] svg {color:inherit!important;}
      [data-ctl-stop-style]:hover {color:#ffd54a!important;}
      [data-ctl-send-style], [data-ctl-wait-send] {background:transparent!important;box-shadow:none!important;border:0!important;color:var(--color-text-accent,var(--color-accent,#84bfff))!important;transition:color .2s ease,transform .2s ease;}
      [data-ctl-send-style] svg,[data-ctl-wait-send] svg {color:inherit!important;}
      [data-ctl-wait-send] {display:inline-flex;align-items:center;justify-content:center;flex:none;width:36px;height:36px;cursor:pointer;}
      [data-ctl-send-style]:hover:not(:disabled),[data-ctl-wait-send]:hover:not(:disabled) {color:#ffd54a!important;animation:ctl-send-hover .65s ease-in-out infinite alternate;}
      [data-ctl-wait-send][aria-pressed="true"] {color:#ffd54a!important;}
      @keyframes ctl-send-hover {from{transform:translateY(0)}to{transform:translateY(-3px)}}
      @media(prefers-reduced-motion:reduce){[data-ctl-send-style]:hover,[data-ctl-wait-send]:hover{animation:none!important;}}
      [data-ctl-zip-retries] {display:inline-flex;align-items:center;gap:3px;white-space:nowrap;font:inherit;font-size:var(--text-sm,14px);color:var(--app-color-text-foreground-secondary,#aaa);}
      [data-ctl-zip-retries] {position:relative;flex:none;align-self:center;vertical-align:middle;line-height:normal;}
      [data-ctl-zip-row] {display:flex!important;flex-direction:row!important;flex-wrap:nowrap!important;align-items:center!important;gap:4px;}
      [data-ctl-zip-retries] button {border:0;background:transparent;color:inherit;font:inherit;cursor:pointer;}
      .ctl-zip-slider {position:fixed;z-index:2147483641;background:#151515;border:1px solid #555;border-radius:8px;padding:12px;width:260px;box-sizing:border-box;max-width:calc(100vw - 8px);max-height:calc(100vh - 8px);overflow:auto;}
      .ctl-zip-slider[hidden] {display:none!important;}
      .ctl-zip-slider input[type="range"] {width:100%;accent-color:currentColor;}
      .ctl-zip-slider input[type="checkbox"] {appearance:auto!important;display:inline-block!important;opacity:1!important;visibility:visible!important;clip-path:none!important;position:static!important;width:16px!important;height:16px!important;flex:none;accent-color:#56d48b;}
      .ctl-zip-slider label {color:#ddd!important;display:flex!important;align-items:center;gap:6px;margin-top:8px;font-size:12px;cursor:pointer;}
      [data-ctl-zip-retries][data-busy="true"] {color:#ffd54a;}
      #ctl-output-progress {display:inline-flex;align-items:center;gap:5px;flex:none;white-space:nowrap;font:inherit;font-size:var(--text-sm,14px);align-self:center;color:${theme.active ?? "#84bfff"};padding-inline:4px;}
      #ctl-output-progress:not([data-error="true"])::before {content:'';width:9px;height:9px;border:1.5px solid currentColor;border-right-color:transparent;border-radius:50%;animation:chatgpt-ctl-run-spin .8s linear infinite;}
      #ctl-output-progress[data-generating="true"] {color:#b78cff;}
      #ctl-output-progress[data-running="true"] {cursor:pointer;}
      #ctl-output-progress[data-running="true"]:hover {filter:brightness(1.4);}
      #ctl-output-progress[data-error="true"] {color:${theme.stderr ?? "#ff9b9b"};}
      #ctl-stream-retry-status {display:inline-flex;align-items:center;flex:none;white-space:nowrap;font:inherit;font-size:var(--text-sm,14px);align-self:center;color:#e5ad5d;padding-inline:4px;}
      #ctl-stream-retry-status[data-phase="recovered"] {color:#56d48b;}
      .ctl-run-history {margin:0;border:0;border-top:1px solid var(--ctl-code-border);border-radius:0 0 7px 7px;background:#000;}
      .ctl-run-history-nav {display:flex;gap:4px;overflow-x:auto;padding:6px;}
      .ctl-run-history-nav button {white-space:nowrap;color:#aaa;border:1px solid #555;border-radius:5px;padding:4px 8px;font:11px monospace;}
      .ctl-run-history-nav button[aria-selected="true"] {background:#ffffff0b!important;}
      .ctl-run-history-nav button[data-included="true"] {color:${theme.selected ?? "#56d48b"};border-color:${theme.selected ?? "#56d48b"};}
      .ctl-run-history > .chatgpt-ctl-stream {margin:0;border:0;border-top:1px solid #444;border-radius:0 0 7px 7px;}
      [data-ctl-code-language] .ctl-run-history, [data-ctl-code-language] .ctl-run-history :is(details,summary,pre,.stream-tabs,.ctl-run-history-nav,button) {background:${theme.output_background ?? "#000000"}!important;}
      [data-ctl-code-language] .ctl-run-history :is(details,pre) {box-shadow:none!important;border-bottom:0!important;}
      [data-ctl-code-language] [data-code-block-controls] button, [data-ctl-code-language] [data-code-block-controls] button svg, [data-ctl-code-language] [data-markdown-copy="exclude"]:has([data-code-block-controls]) svg, [data-ctl-code-language] .ctl-fallback-toolbar {color:var(--ctl-code-border)!important;}
      [data-ctl-code-language] [data-code-block-controls] button svg use {color:inherit;}
      .ctl-run-history-nav button[data-included="true"]::after {content:" ✓";color:${theme.selected ?? "#56d48b"};}
      .ctl-run-history [hidden] {display:none!important;}
      
      [data-ctl-output-attachment] {position:relative!important;isolation:isolate;background:#000!important;box-sizing:border-box;border:1px solid transparent!important;}
      [data-ctl-output-stream="stdout"] {border-color:#56d48b!important;}
      [data-ctl-output-stream="stderr"] {border-color:#ff9b9b!important;}
      [data-ctl-output-stream="output"] {background:linear-gradient(#000,#000) padding-box,linear-gradient(135deg,#56d48b 0%,#ff9b9b 100%) border-box!important;}
      [data-ctl-output-attachment] {transition:border-color .25s ease,background-color .25s ease;}
      [data-code-block-controls] button:is([data-chatgpt-ctl-run],[data-chatgpt-ctl-edit],[data-ctl-session-run]) {transition:color .18s ease,background-color .18s ease;}
      [data-ctl-code-language] [data-code-block-controls] button:is([data-chatgpt-ctl-run],[data-chatgpt-ctl-edit],[data-ctl-session-run]):hover:not(:disabled) {color:#fff!important;background:color-mix(in srgb,var(--ctl-code-border) 18%,transparent)!important;}
      [data-code-block-controls] [data-ctl-session-run] {height:var(--ctl-native-button-size,36px);min-width:var(--ctl-native-button-size,36px);padding:0 6px;border:0;border-radius:999px;background:transparent;align-self:center;box-sizing:border-box;font-size:16px;flex-shrink:0;}
      [data-code-block-controls] [data-ctl-session-run][hidden] {display:none!important;}
      .chatgpt-ctl-stream button:hover:not(:disabled), .ctl-run-history-nav button:hover:not(:disabled) {color:#fff;border-color:${theme.active ?? '#84bfff'};}
      :is([data-ctl-output-attachment],[data-ctl-json-attachment],[data-ctl-regular-attachment]) > .ctl-attachment-native-hidden {visibility:hidden!important;}
      :is([data-ctl-output-attachment],[data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"] > .ctl-attachment-native-hidden {display:none!important;}
      :is([data-ctl-output-attachment],[data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"] {min-height:110px;}
      :is([data-ctl-output-attachment],[data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"] > .ctl-attachment-meta {visibility:visible!important;}
      :is([data-ctl-output-attachment],[data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"] > button[aria-label]:not([aria-label^="Remove "]) {color:transparent!important;}
      :is([data-ctl-output-attachment],[data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"] > button[aria-label]:not([aria-label^="Remove "]) > * {visibility:hidden!important;}
      :is([data-ctl-output-attachment],[data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"] svg.text-file-document {display:none!important;}
      [data-ctl-code-language] .ctl-run-history-nav button {font-family:${uiMono}!important;}
      [data-ctl-code-language] [data-chatgpt-ctl-run-status] {font-family:${uiMono}!important;color:var(--ctl-code-border)!important;}
      .ctl-attachment-meta {position:absolute;inset:1px;display:flex;flex-direction:column;gap:4px;padding:8px 7px 5px;overflow:hidden;border-radius:inherit;background:#000;pointer-events:none;z-index:1;font:11px/1.3 ${uiMono};color:#ddd;box-sizing:border-box;}

      .ctl-attachment-size{font:10px/1.2 ${uiMono};color:#b8c5cc;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;}
      #ctl-output-context-menu{position:fixed;z-index:2147483646;display:flex;flex-direction:column;gap:2px;box-sizing:border-box;width:330px;max-width:calc(100vw - 12px);max-height:calc(100vh - 12px);overflow:auto;background:#111;border:1px solid #666;border-radius:8px;box-shadow:0 12px 35px #000b;padding:7px;color:#ddd;font:12px/1.5 ${uiMono};}
      #ctl-output-context-menu[hidden]{display:none!important;}
      #ctl-output-context-menu button{display:block;width:100%;text-align:left;background:transparent;color:inherit;border:0;border-radius:5px;padding:6px 9px;cursor:pointer;font:inherit;}
      #ctl-output-context-menu button:hover,#ctl-output-context-menu button:focus-visible{background:#ffffff18;color:#fff;outline:none;}
      #ctl-output-context-menu .ctl-output-context-count{color:#b8c5cc;border-bottom:1px solid #444;padding:3px 7px 7px;display:grid;gap:3px;overflow-wrap:anywhere;}
      #ctl-output-context-menu .ctl-output-context-stream[data-stream="stdout"]{color:#56d48b;}
      #ctl-output-context-menu .ctl-output-context-stream[data-stream="stderr"]{color:#ff9b9b;}
      .ctl-attachment-time {flex:none;white-space:nowrap;font-size:10px;padding-right:10px;color:var(--ctl-attachment-language-color,#666666);font-family:${uiMono}!important;}
      .ctl-attachment-command {flex:1;min-height:0;overflow:auto;scrollbar-width:none;white-space:pre-wrap;overflow-wrap:anywhere;}
      .ctl-attachment-command::-webkit-scrollbar {display:none;}
      :is([data-ctl-output-attachment],[data-ctl-json-attachment],[data-ctl-regular-attachment]) > button[aria-label]:not([aria-label^="Remove "]) {z-index:2;background:transparent!important;}
      .ctl-attachment-remove {z-index:5!important;pointer-events:auto!important;opacity:1!important;}
      @keyframes chatgpt-ctl-run-spin { to { transform: rotate(360deg); } }
      @keyframes chatgpt-ctl-share-selected { 0% { transform:scale(.88); } 70% { transform:scale(1.09); } 100% { transform:scale(1); } }
      [data-chatgpt-ctl-run] { display:inline-flex;align-items:center;justify-content:center;min-width:24px;height:24px;padding:2px 5px;border:1px solid currentColor;border-radius:6px;cursor:pointer;font:inherit;line-height:1; }
      [data-chatgpt-ctl-run]:disabled { opacity:.7;cursor:progress; }
      [data-ctl-session-run][data-ctl-running] {position:relative;display:inline-flex;align-items:center;justify-content:center;}
      .ctl-session-stop {position:absolute;font-size:8px;line-height:1;}
      .chatgpt-ctl-run-spinner { width:13px;height:13px;display:inline-block;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:chatgpt-ctl-run-spin .7s linear infinite; }
      [data-chatgpt-ctl-run-status] { font:inherit;font-size:12px;white-space:nowrap;opacity:.92;font-variant-numeric:tabular-nums; }
      .chatgpt-ctl-stream { margin:8px 0 12px;border:1px solid #444;border-radius:8px;background:${theme.output_background ?? "#000000"};color:#ddd;overflow:hidden; }
      .chatgpt-ctl-stream summary { cursor:pointer;padding:7px 10px;font:12px monospace;color:#aaa;user-select:none; }
      .chatgpt-ctl-stream pre { margin:0;padding:10px;overflow:auto;max-height:350px;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.45 monospace; }
      .chatgpt-ctl-stream .stream-stderr { color:${theme.stderr ?? "#ff9b9b"}; }
      .chatgpt-ctl-stream .stream-tabs { display:flex;gap:4px;padding:5px 8px;background:${theme.output_background ?? "#000000"}; }
      .chatgpt-ctl-stream .stream-tab { background:transparent;border:1px solid #444;border-radius:5px;padding:4px 8px;color:#aaa;cursor:pointer;font:11px monospace; }
      .chatgpt-ctl-stream .stream-tab[aria-selected="true"] {background:#ffffff0b!important;}
      /* Inclusion determines tab text and border, independently of language and active view. */
      [data-ctl-code-language] :is(.ctl-run-history-nav button,.chatgpt-ctl-stream .stream-tab) {color:#aaa!important;border-color:#666!important;transition:color .18s,border-color .18s,background-color .18s;}
      [data-ctl-code-language] :is(.ctl-run-history-nav button[data-included="true"],.chatgpt-ctl-stream .stream-tab[data-included="true"],.chatgpt-ctl-stream .stream-tab[aria-pressed="true"]) {color:${theme.selected ?? "#56d48b"}!important;border-color:${theme.selected ?? "#56d48b"}!important;}
      [data-ctl-code-language] :is(.ctl-run-history-nav button,.chatgpt-ctl-stream .stream-tab)[aria-selected="true"] {background:color-mix(in srgb,currentColor 12%,${theme.output_background ?? "#000000"})!important;}
      [data-ctl-code-language] :is(.ctl-run-history-nav button,.chatgpt-ctl-stream .stream-tab):hover:not(:disabled) {filter:brightness(1.15);}
      
      .chatgpt-ctl-stream .stream-share { display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:26px;padding:4px 6px;border:1px solid #444;border-radius:6px;background:${theme.output_background ?? "#000000"};color:#858585;cursor:pointer;transition:background-color .15s,color .15s,border-color .15s,box-shadow .15s; }
      .chatgpt-ctl-stream .stream-share svg { width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round; }
      .chatgpt-ctl-stream .stream-share[aria-pressed="true"] { color:${theme.selected ?? "#56d48b"};background:${theme.output_background ?? "#000000"};border-color:${theme.selected ?? "#56d48b"};box-shadow:0 0 0 1px ${theme.selected ?? "#56d48b"}33; }
      .chatgpt-ctl-stream .stream-share.share-flash { animation:chatgpt-ctl-share-selected .22s ease-out; }
      @media (prefers-reduced-motion:reduce) { .chatgpt-ctl-stream .stream-share.share-flash { animation:none; } }
      .chatgpt-ctl-stream .stream-share:hover { border-color:${theme.active ?? "#84bfff"}; }
      .chatgpt-ctl-stream .stream-share[aria-pressed="true"]:hover { border-color:#8ef0b0; }
      .chatgpt-ctl-stream .stream-share:focus-visible { outline:2px solid ${theme.active ?? "#84bfff"};outline-offset:2px; }
      .chatgpt-ctl-stream .stream-share:disabled { opacity:.5;cursor:progress; }
      .chatgpt-ctl-stream pre[hidden] { display:none; }
      .chatgpt-ctl-stream .stream-tab-count { opacity:.8; }
      [data-chatgpt-ctl-edit] { display:inline-flex;align-items:center;justify-content:center;min-width:24px;height:24px;padding:2px 6px;border:1px solid #555;border-radius:6px;cursor:pointer;background:transparent;color:#aaa;font:inherit;line-height:1; }
      [data-chatgpt-ctl-edit][aria-pressed="true"], [data-chatgpt-ctl-edit][data-modified="true"] { color:${theme.active ?? "#84bfff"};border-color:${theme.active ?? "#84bfff"}; }
      .chatgpt-ctl-edited-preview { margin:0;padding:12px;white-space:pre;overflow:auto;max-height:60vh;font:12px/1.5 monospace;user-select:text;cursor:text; }
      .chatgpt-ctl-original-hidden { display:none!important; }
      .chatgpt-ctl-editor { margin:8px 0 12px;padding:10px;border:1px solid #555;border-radius:8px;background:#111; }
      .chatgpt-ctl-editor textarea { display:block;box-sizing:border-box;width:100%;min-height:110px;max-height:60vh;resize:vertical;background:#0b0b0b;color:#eee;border:1px solid #555;border-radius:5px;padding:9px;font:12px/1.5 monospace;white-space:pre;tab-size:2; }
      .chatgpt-ctl-editor-actions { display:flex;align-items:center;gap:8px;margin-top:8px; }
      .chatgpt-ctl-editor-actions button { padding:4px 10px;background:#222;color:#ddd;border:1px solid #555;border-radius:5px;cursor:pointer;font:12px monospace; }
      .chatgpt-ctl-editor-actions button:first-child { border-color:${theme.active ?? "#84bfff"};color:${theme.active ?? "#84bfff"}; }
      [data-code-block-controls] > :is([data-chatgpt-ctl-edit],[data-chatgpt-ctl-run]) {height:var(--ctl-native-button-size,36px);min-width:var(--ctl-native-button-size,36px);padding:0 6px;border:0;border-radius:999px;background:transparent;align-self:center;box-sizing:border-box;font-size:16px;flex-shrink:0;}
      [data-chatgpt-ctl-run-status]:empty {display:none!important;}
      [data-code-block-controls] > [data-chatgpt-ctl-run-status] {padding-inline:4px;align-self:center;}
      [data-ctl-renderer-warning=true] {outline:1px dashed #e5c34b!important;}
      .ctl-monaco-host {width:100%;min-width:0;background:#000;overflow:hidden;padding:0!important;}
      [data-ctl-renderer="monaco"] .chatgpt-ctl-original-hidden {display:none!important;}
      [data-ctl-renderer="monaco"] [data-ctl-empty-toolbar] {display:none!important;}
      .ctl-monaco-host[hidden], .chatgpt-ctl-editor textarea[hidden] {display:none!important;}
      .ctl-fallback-toolbar {display:flex;align-items:center;justify-content:space-between;padding:4px 8px;background:#000;border-bottom:1px solid var(--ctl-code-border);}
      .ctl-fallback-toolbar [data-code-block-controls] {display:flex;align-items:center;gap:4px;}
      .ctl-fallback-toolbar button {display:inline-flex;align-items:center;justify-content:center;min-height:36px;min-width:36px;padding:0 6px;border:0;border-radius:999px;background:transparent;color:inherit;cursor:pointer;}
      pre[data-ctl-fallback-code-root] {padding:0!important;white-space:normal!important;}
      pre[data-ctl-fallback-code-root]>code {display:block;white-space:pre;padding:8px 12px;}
      .chatgpt-ctl-editor {width:100%;min-width:0;box-sizing:border-box;}
      .chatgpt-ctl-editor .ctl-monaco-host {border:1px solid #444;border-radius:5px;}
      .chatgpt-ctl-editor-hint { color:#999;font:11px monospace;margin:0 0 8px; }

    
      /* One background alpha per surface; children must not stack opaque fills. */
      [data-ctl-code-language]{background:${surface(theme.background??'#000000')}!important;}
      [data-ctl-code-language] :is(pre,[data-code-block-source],[data-code-block-content],[data-code-block-controls],.ctl-run-history,.ctl-run-history details,.ctl-run-history summary,.ctl-run-history .stream-tabs,.ctl-run-history .ctl-run-history-nav,.ctl-run-history button,.chatgpt-ctl-stream,.stream-share,.chatgpt-ctl-editor,.ctl-monaco-host,.ctl-fallback-toolbar){background:transparent!important;}
      [data-ctl-code-language] [data-markdown-copy="exclude"]:has([data-code-block-controls])::after{background:transparent!important;}
      .ctl-zip-slider,#ctl-output-context-menu,.chatgpt-ctl-editor,.chatgpt-ctl-stream{background:${surface('#000000')}!important;}
      .ctl-zip-slider,#ctl-output-context-menu{backdrop-filter:blur(16px);}
      .chatgpt-ctl-editor textarea,.ctl-monaco-host,.chatgpt-ctl-stream .stream-tabs,.chatgpt-ctl-stream .stream-share,.ctl-attachment-meta,.chatgpt-ctl-editor-actions button,[data-ctl-sql-target] select,[data-ctl-sql-target] button{background:transparent!important;}
      [data-ctl-output-attachment],[data-ctl-json-attachment],[data-ctl-regular-attachment]{background:${surface('#000000')}!important;}
      [data-ctl-output-stream="output"]{border-color:#b1ad78!important;}
      [data-ctl-file-card]{position:relative!important;box-sizing:border-box!important;width:180px!important;max-width:100%;height:110px!important;flex:0 0 auto!important;border-radius:12px!important;}
      :is([data-ctl-output-attachment],[data-ctl-json-attachment],[data-ctl-regular-attachment]){position:relative!important;isolation:isolate;box-sizing:border-box!important;border-radius:12px!important;min-height:110px;}
      [data-ctl-file-card] > :is([data-ctl-output-attachment],[data-ctl-json-attachment],[data-ctl-regular-attachment]){width:100%!important;height:100%!important;}
      [data-ctl-regular-attachment]{border:1px solid #777777!important;}
      [data-ctl-json-attachment]{border:1px solid #b78cff!important;cursor:pointer;}
      :is([data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"]::before,:is([data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"]::after{display:none!important;}
      [data-ctl-file-primary]{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;z-index:4!important;background:transparent!important;}
      :is([data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"]{color:transparent!important;}
      :is([data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"] :not(.ctl-attachment-meta,.ctl-attachment-meta *,.ctl-attachment-remove,.ctl-attachment-remove *,[data-ctl-file-primary]){visibility:hidden!important;}
      :is([data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"] .ctl-attachment-meta *{visibility:visible!important;}
      :is([data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"] .ctl-attachment-remove *{visibility:visible!important;}
      :is([data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"] [data-ctl-file-primary]{visibility:visible!important;opacity:0!important;}
      :is([data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"] .ctl-attachment-remove{visibility:visible!important;opacity:1!important;z-index:6!important;color:#ddd!important;}
      :is([data-ctl-json-attachment],[data-ctl-regular-attachment]) > .ctl-attachment-meta{z-index:3!important;visibility:visible!important;color:#ddd!important;}
      :is([data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="false"] > .ctl-attachment-meta{visibility:hidden!important;}
      :is([data-ctl-json-attachment],[data-ctl-regular-attachment]) .ctl-attachment-time{overflow:hidden;text-overflow:ellipsis;}
      .ctl-json-overlay{position:fixed;inset:0;margin:auto;width:min(94vw,1500px);height:min(88vh,1000px);max-width:94vw;max-height:88vh;box-sizing:border-box;padding:12px;display:flex;flex-direction:column;gap:8px;color:#eee;background:${surface('#000000')};backdrop-filter:blur(18px);border:1px solid #665479;border-radius:10px;font:12px/1.4 ${uiMono};}
      .ctl-json-overlay:not([open]){display:none;}
      .ctl-json-overlay::backdrop{background:${surface('#000000')};}
      .ctl-json-header,.ctl-json-controls{display:flex;align-items:center;gap:9px;flex-wrap:wrap;}
      .ctl-json-header strong{flex:1;min-width:0;overflow-wrap:anywhere;}
      .ctl-json-overlay button{border:1px solid #777;border-radius:5px;padding:5px 9px;background:transparent;color:inherit;cursor:pointer;font:inherit;}
      .ctl-json-overlay button:hover{border-color:#b9a2ff;}
      .ctl-json-overlay button:disabled{opacity:.5;cursor:not-allowed;}
      .ctl-json-status{color:#c5b7df;}
      .ctl-json-monaco{flex:1;min-height:0;min-width:0;background:transparent;border:1px solid #665479;border-radius:5px;overflow:hidden;}
      .ctl-json-bar{position:relative;cursor:pointer;}
      .ctl-json-bar::after{content:'';position:absolute;left:2px;top:6px;max-width:100%;width:var(--ctl-json-bar-width);height:7px;border-radius:2px;background:#56d48b;}
      .ctl-json-expanded,.ctl-json-folded{cursor:pointer;color:#c5b7df;text-align:center;}
      .ctl-json-expanded::after{content:'▾';}.ctl-json-folded::after{content:'▸';}
      ${Array.from({length:10},(_,i)=>'.ctl-json-bin-'+(i+1)+'{--ctl-json-bar-width:'+((i+1)*6.5)+'px;}').join('')}
    `;
    (document.head || document.documentElement).appendChild(style);
  };
  // Only the executable copy is changed; the rendered assistant message remains immutable.
  // Store edits per chat + original block so they survive a browser/watcher restart.
  const editorKey = (root, lang) => {
    const code = originalCodeOf(root);
    const source = code?.textContent || '';
    const chat = /\/(?:c|local)\/([0-9a-f-]{36})/i.exec(location.pathname)?.[1] || location.pathname;
    let hash = 2166136261;
    for (const char of `${lang}\0${source}`) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
    return `chatgpt-ctl-code-edit:${chat}:${lang}:${(hash >>> 0).toString(16)}`;
  };
  const blockKey = (root, lang) => {
    const turn = root.closest('[data-turn-key], [data-message-id], [data-chatgpt-search-unit-key]');
    const identity = turn?.getAttribute('data-turn-key') || turn?.getAttribute('data-message-id') || turn?.getAttribute('data-chatgpt-search-unit-key');
    const fallback=root.hasAttribute('data-ctl-fallback-code-root');
    const ordinal = turn ? [...turn.querySelectorAll(fallback?'[data-ctl-fallback-code-root]':'[data-code-block="true"]')].indexOf(root) : -1;
    return identity && ordinal >= 0 ? `${identity}:${fallback?'fallback:':''}${ordinal}:${lang}` : editorKey(root,lang);
  };
  const histories = new WeakMap();
  const runViews = new Map();
  const getEditedCode = (root, lang) => {
    const live=root.__ctlLiveSource?.();if(typeof live==='string')return live;
    const code = originalCodeOf(root);
    const original = code?.textContent || '';
    try { return localStorage.getItem(editorKey(root, lang)) ?? original; }
    catch { return original; }
  };
  const activeRuns = new Map();
  const recentRuns = [];
  w.__ctlRunQueueHistory=()=>{
    const rows=new Map();
    if(metadataUrl===location.href)for(const r of metadataCache||[]){
      const finishedMs=Date.parse(r.finishedAt),startedMs=Date.parse(r.startedAt)||0;
      if(!Number.isFinite(finishedMs))continue;
      rows.set(r.runId,{runId:r.runId,blockKey:r.blockKey,language:r.language,code:(r.commandPreview||r.code||'').slice(0,8192),session:r.session,queuedMs:Date.parse(r.queuedAt)||startedMs||finishedMs,startedMs,finishedMs,exitLabel:r.exitCode??'?',reason:''});
    }
    for(const r of recentRuns)if(r.pageUrl===location.href)rows.set(r.runId,r);
    const list=[...rows.values()].sort((a,b)=>a.queuedMs-b.queuedMs);
    return [...list.filter(r=>r.finishedMs).slice(-200),...list.filter(r=>!r.finishedMs)].sort((a,b)=>a.queuedMs-b.queuedMs);
  };
  w.__ctlJumpQueueRun=id=>{
    const live=activeRuns.get(id)||runViews.get(id);
    const record=recentRuns.find(r=>r.runId===id&&r.pageUrl===location.href)||(metadataUrl===location.href?metadataCache?.find(r=>r.runId===id):null);
    if(!record)return;
    if(live?.root?.isConnected){w.__ctlQuestionNavigationHistory=true;w.__ctlOutputNavigationActive=true;live.root.scrollIntoView({block:'center',behavior:'instant'});live.historyTab.click();}
    else void jumpOutput(record,'stdout');
  };
  w.__ctlCodeWaiting=(id,reason)=>{const r=activeRuns.get(id);if(r&&!r.startedMs){r.reason=reason;if(r.queueRecord)r.queueRecord.reason=reason;}};
  w.__ctlApplyRunState=rows=>{for(const r of rows||[]){if(r.startedMs)w.__ctlCodeExecutionStarted(r.id,r.startedMs);else w.__ctlCodeWaiting(r.id,r.reason);}};
  // Selected completed streams are queued until the next real submission,
  // including sends initiated by chatgpt-ctl. Nothing changes the draft at run end.
  const selectionSaves = new Map();
  let restoring = false;
  const yieldUI = () => new Promise(resolve => setTimeout(resolve, 0));
  let restoreStatus = {label:'', done:0, total:0, error:false};
  let previewBusy = false;
  let metadataCache = null, metadataUrl = location.href, metadataAt = 0, metadataRevision = 0;
  const pendingPreviews = new Map();
  function showRestoreProgress(label, done=0, total=0, error=false) {
    restoreStatus={label,done,total,error};
    w.__ctlOutputLoading=Boolean(label&&!error);
    renderRestoreProgress();
  }
  w.__ctlCodeExecutionStarted=(id,at)=>{const run=activeRuns.get(id);if(run&&run.pageUrl===location.href){if(run.startedMs===at)return;run.startedMs=at;run.reason="";if(run.queueRecord){run.queueRecord.startedMs=at;run.queueRecord.reason="";}renderRestoreProgress();}};
  let lastRunningJump=null;
  function jumpRunningCode(shellOnly=false){
    const runs=[...activeRuns.entries()].filter(([,r])=>r.pageUrl===location.href&&r.startedMs&&(!shellOnly||r.session));
    if(!runs.length)return;
    const [id,run]=runs[(runs.findIndex(([id])=>id===lastRunningJump)+1)%runs.length];lastRunningJump=id;
    if(run.root?.isConnected){w.__ctlQuestionNavigationHistory=true;w.__ctlOutputNavigationActive=true;run.root.scrollIntoView({block:"center",behavior:"instant"});run.historyTab.click();}
    else void jumpOutput(run,"stdout");
  }
  function renderStreamRetryStatus(form,picker) {
    const chat=location.pathname.match(/\/(?:c|local)\/([0-9a-f-]{36})(?:\/|$)/i)?.[1]?.toLowerCase();
    const retry=w.__ctlStreamRetryState;
    let badge=document.getElementById('ctl-stream-retry-status');
    if(!form || !chat || retry?.chat!==chat || (retry.phase==='recovered'&&!retry.attempts)){
      badge?.remove();return;
    }
    const seconds=Math.max(0,Math.ceil((Number(retry.next_attempt_at)-Date.now())/1000));
    const remaining=seconds>=3600?Math.floor(seconds/3600)+'h '+Math.floor(seconds%3600/60)+'m':
      seconds>=60?Math.floor(seconds/60)+'m '+seconds%60+'s':seconds+'s';
    const phase=retry.phase;
    let suffix=phase==='clicking'?'retrying #'+(retry.attempts+1)+'…':
      phase==='regenerating'?'regenerating':
      phase==='verifying'?'checking response':
      phase==='recovered'?'recovered':
      seconds>0?'next in '+remaining:retry.available?'retry due':'waiting for Retry button';
    if(!badge){
      badge=document.createElement('span');badge.id='ctl-stream-retry-status';badge.dataset.chatgptCtlLocalUi='';
      badge.setAttribute('role','status');badge.setAttribute('aria-live','off');
      badge.title='Automatic message-stream retries (separate from ZIP retries)';
    }
    badge.dataset.phase=phase;
    const caption='Retries: '+retry.attempts+' · '+suffix;
    if(badge.textContent!==caption)badge.textContent=caption;
    // Keep the existing running-code/answer badge adjacent to its anchor,
    // with the independent retry count immediately before it.
    const pickerSlot=picker?.closest('[data-composer-trailing-picker]')||picker;
    const zip=pickerSlot?.querySelector(':scope > [data-ctl-zip-retries]')||pickerSlot?.parentElement?.querySelector(':scope > [data-ctl-zip-retries]');
    const waiting=zip?.previousElementSibling?.matches('[data-ctl-wait-send]')?zip.previousElementSibling:null;
    const slot=form.querySelector('#ctl-output-progress')||waiting||zip||pickerSlot;
    if(slot){if(badge.nextElementSibling!==slot)slot.before(badge);}
    else if(badge.parentElement!==form)form.append(badge);
  }
  w.__ctlRefreshAnswerActivity=()=>renderRestoreProgress();
  function renderRestoreProgress() {
    const el=composer();
    if(draftExpected.length && !draftError){const ready=new Set(readyDraftFiles());const done=draftExpected.filter(n=>ready.has(n)).length;if(draftBusy||done<draftExpected.length){restoreStatus={label:'Loading files',done,total:draftExpected.length,error:false};}else{if(restoreStatus.label==='Loading files')restoreStatus={label:'',done:0,total:0,error:false};draftExpected=[];}}
    const form=el?.closest('[data-chatgpt-composer],[data-codex-composer-root], form');
    const picker=[...(form?.querySelectorAll('button[aria-label="Select ChatGPT model"],button[data-composer-navigation-target="reasoning"],button[aria-label*="thinking effort" i],button[aria-label*="reasoning effort" i],button[data-testid="model-switcher-dropdown-button"]')||[])].find(visibleControl);
    renderStreamRetryStatus(form,picker);
    let badge=document.getElementById('ctl-output-progress');
    const runs=[...activeRuns.values()].filter(r=>r.pageUrl===location.href), executing=runs.filter(r=>r.startedMs), waiting=runs.length-executing.length;
    const running=executing.length;
    w.__ctlCodeRunning=runs.length;
    w.__ctlCodeStartedMs=running?Math.min(...executing.map(r=>r.startedMs)):0;
    const generation=w.__ctlAnswerGeneration;
    const generating=!!generation&&generation.chat===location.pathname.match(/\/(?:c|local)\/([0-9a-f-]{36})(?:\/|$)/i)?.[1]?.toLowerCase();
    const activity=[generating?`Generating · ${formatElapsed(Math.max(0,Date.now()-generation.startedMs))}`:'',running?`Running code ${running} · ${formatElapsed(Date.now()-w.__ctlCodeStartedMs)}`:'',waiting?`Waiting ${waiting}`:''].filter(Boolean).join(' · ');
    w.__ctlOutputLoading=Boolean(restoreStatus.label&&!restoreStatus.error);
    if((!restoreStatus.label&&!activity)||!picker){badge?.remove();return;}
    if(!badge){badge=document.createElement('span');badge.id='ctl-output-progress';badge.dataset.chatgptCtlLocalUi='';badge.setAttribute('role','status');badge.setAttribute('aria-live','polite');badge.addEventListener('click',()=>jumpRunningCode());badge.addEventListener('keydown',e=>{if(badge.dataset.running==='true'&&(e.key==='Enter'||e.key===' ')){e.preventDefault();e.stopPropagation();jumpRunningCode();}});}
    const pickerSlot=picker.closest('[data-composer-trailing-picker]')||picker;
    const zip=pickerSlot.querySelector(':scope > [data-ctl-zip-retries]')||pickerSlot.parentElement?.querySelector(':scope > [data-ctl-zip-retries]');
    const waitingButton=zip?.previousElementSibling?.matches('[data-ctl-wait-send]')?zip.previousElementSibling:null;
    const slot=waitingButton||zip||pickerSlot;
    if(badge.nextElementSibling!==slot)slot.before(badge);
    const text=[activity,restoreStatus.label+(restoreStatus.total?` ${restoreStatus.done}/${restoreStatus.total}`:'')].filter(Boolean).join(' · ');
    if(badge.textContent!==text)badge.textContent=text;
    badge.dataset.error=String(restoreStatus.error);badge.dataset.running=String(!!running);badge.dataset.generating=String(generating);badge.tabIndex=running?0:-1;badge.title=running?'Jump to running code block (click again to cycle)':generating?'Observed answer generation elapsed time':'CTL saved execution output: '+text;
  }
  const invalidateHistory=()=>{metadataAt=0;metadataRevision++;};
  const shareSelected = (button) => button.getAttribute('aria-pressed') === 'true';
  const setShareSelected = (button, selected, stream) => {
    const changed = button.getAttribute('aria-pressed')!==String(selected);
    button.setAttribute('aria-pressed', String(selected));
    const tab = button.parentElement?.querySelector(`.stream-tab[data-stream="${stream}"]`);
    if (tab) { tab.dataset.included = String(selected); tab.title = selected ? 'Selected for next message' : 'Not selected for next message'; if(changed) tab.querySelector('.ctl-inclusion-mark')?.remove(); if(selected && !tab.querySelector('.ctl-inclusion-mark')){const mark=document.createElement('span');mark.className='ctl-inclusion-mark';mark.textContent=' ✓';tab.append(mark);} }
    const panel = button.closest('.chatgpt-ctl-stream');
    if (panel?.ctlHistoryTab) {
      const selectedCount = panel.querySelectorAll('.stream-share[aria-pressed="true"]').length;
      panel.ctlHistoryTab.dataset.included = String(selectedCount > 0);
      if (panel.ctlIncludeButton) {
        const label=selectedCount?'Unput run':'Put run'; if(panel.ctlIncludeButton.textContent!==label) panel.ctlIncludeButton.textContent=label;
        panel.ctlIncludeButton.setAttribute('aria-pressed',String(selectedCount>0));
      }
    }
    button.title = `${selected ? 'Sharing' : 'Not sharing'} ${stream} with the next message`;
    button.setAttribute('aria-label', `${selected ? 'Share' : 'Do not share'} ${stream} with next message`);
  };
  // Serialize writes per run to prevent quick toggles from persisting out of order.
  const saveSelection = (runId, stream, selected, button) => {
    // A live run has no database row yet. Keep its choices on its own panel.
    if (activeRuns.has(runId) && !activeRuns.get(runId).persisted) return;
    const selectionUrl=location.href;
    const previous = selectionSaves.get(runId) || Promise.resolve();
    const next = previous.catch(() => {}).then(async () => {
      const save = w.__chatgptCtlSetCodeOutputSelection;
      if (typeof save !== 'function') throw new Error('Watcher selection persistence unavailable');
      if(selectionUrl!==location.href)throw new Error('Conversation changed');
      await save(runId, stream, selected);
      invalidateHistory();
      scheduleDraft();
    }).catch(error => {
      console.error('[chatgpt-ctl code-runner] cannot persist selection:', error);
      // Do not falsely show the desired selection as persisted.
      if (button && shareSelected(button) === selected) setShareSelected(button, !selected, stream);
      if (!button) void refreshSelections();
      throw error;
    });
    selectionSaves.set(runId, next);
    void next.catch(() => {}).finally(() => { if (selectionSaves.get(runId) === next) selectionSaves.delete(runId); });
  };
  const bindShare = (runId, stream, button) => {
    button.addEventListener('click', event => {
      event.preventDefault();
      event.stopPropagation();
      const selected = !shareSelected(button);

      setShareSelected(button, selected, stream);

      button.classList.remove('share-flash');
      void button.offsetWidth; // restart brief selection feedback on repeated toggles
      button.classList.add('share-flash');
      saveSelection(runId, stream, selected, button);
    });
  };
  const words = (value) => (value.match(/\S+/g) || []).length;
  const lines = (value) => value ? value.split(/\r\n|\n|\r/).length : 0;
  const counters = (value) => `${value.length}C ${lines(value)}L ${words(value)}W`;
  let flushing = null, draftTimer, draftSignature='', draftBusy=false, draftError='', sending=false;
  let draftRevision=0, preparedSelection=null, draftExpected=[];
  const filePattern=/^(run_[a-zA-Z0-9_-]+)-(stdout|stderr|output)(?:\(\d+(?:-\d+)?\))?\.txt$/;
  const canonicalFile=n=>n.replace(/\(\d+(?:-\d+)?\)(?=\.txt$)/, "");
  const draftScope=()=>{const editor=composer();return editor?.closest('[data-chatgpt-composer],[data-codex-composer-root]')||editor?.closest('form');};
  const draftFiles=()=>[...(draftScope()?.querySelectorAll('button[aria-label^="Remove "]')||[])].map(e=>e.getAttribute('aria-label').slice(7));
  // Capture the same File objects selected for native uploads, in small chunks.
  // Never delay the drop/change/paste event, and never accept a local path.
  const driveCaptures=new Set();
  const driveSeen=new WeakSet();
  const driveName=name=>filePattern.test(name)?canonicalFile(name):name;
  const captureDriveFiles=(files,force=false)=>{
    if(!theme.drive_share_enabled||!force&&w.__ctlDriveNativeTransfer||typeof w.__chatgptCtlDriveCapture!=='function')return;
    const url=location.href;
    for(const file of files){
      if(!force&&driveSeen.has(file))continue;driveSeen.add(file);
      if(file.size>theme.drive_share_max_bytes){console.warn('[ctl drive] browser file exceeds configured limit:',file.name);continue;}
      const token=crypto.randomUUID();
      const send=(action,extra={})=>w.__chatgptCtlDriveCapture({action,pageUrl:url,token,...extra});
      const job={url,name:file.name,pending:null};
      job.pending=(async()=>{
        try{
          await send('begin',{name:file.name,size:file.size});
          for(let offset=0;offset<file.size;offset+=192*1024){
            if(location.href!==url)throw new Error('Conversation changed');
            const data=new Uint8Array(await file.slice(offset,offset+192*1024).arrayBuffer());
            let raw='';for(let i=0;i<data.length;i+=8192)raw+=String.fromCharCode(...data.subarray(i,i+8192));
            await send('chunk',{offset,data:btoa(raw)});
          }
          await send('finish');
        }catch(error){console.warn('[ctl drive] capture failed:',file.name,String(error));await send('abort').catch(()=>{});}
      })().finally(()=>driveCaptures.delete(job));
      driveCaptures.add(job);
    }
  };
  if(theme.drive_share_enabled){
    let attachIntent=0;
    document.addEventListener('click',event=>{if(event.isTrusted&&event.target?.closest?.('button[aria-label*="Attach" i],button[data-testid*="attach" i],button[data-testid*="upload" i]')&&composer())attachIntent=Date.now();},true);
    document.addEventListener('change',event=>{
      const input=event.target;
      if(event.isTrusted&&input?.matches?.('input[type="file"]')&&(draftScope()?.contains(input)||(input.matches('input[aria-label="Attach files" i]')||Date.now()-attachIntent<120000)&&composer()))
        captureDriveFiles(Array.from(input.files||[]));
    },true);
    for(const type of ['drop','paste'])document.addEventListener(type,event=>{
      if(!event.isTrusted||!draftScope()?.contains(event.target))return;
      captureDriveFiles(Array.from((event.dataTransfer||event.clipboardData)?.files||[]));
    },true);
    document.addEventListener('click',event=>{
      const button=event.target?.closest?.('button[aria-label^="Remove "]');
      if(!button||!draftScope()?.contains(button)||typeof w.__chatgptCtlDriveForgetFiles!=='function')return;
      void w.__chatgptCtlDriveForgetFiles({pageUrl:location.href,names:[driveName(button.getAttribute('aria-label').slice(7))]}).catch(()=>{});
    },true);
  }
  let driveFlush=null,driveFlushUrl='';
  w.__ctlDriveFlushDraftLinks=async()=>{
    if(!theme.drive_share_enabled||typeof w.__chatgptCtlDriveDraftLinks!=='function')return;
    const url=location.href;
    if(driveFlush&&driveFlushUrl===url)return driveFlush;
    driveFlushUrl=url;
    const task=(async()=>{
      let timer;
      try{
        await Promise.race([Promise.all([...driveCaptures].filter(job=>job.url===url).map(job=>job.pending)),new Promise(r=>{timer=setTimeout(r,theme.drive_share_wait_ms??45000);})]);
        if(location.href!==url)return;
        const names=draftFiles().map(driveName);
        if(!names.length)return;
        const result=await w.__chatgptCtlDriveDraftLinks({pageUrl:url,names});
        if(location.href!==url)return;
        // Recheck the still-attached names; an upload may have been removed
        // while gshare was waiting. Never include a duplicate/ambiguous name.
        const current=draftFiles().map(driveName),existing=composer()?.textContent||'';
        for(const name of current)draftDriveLinks.delete(url+'|'+name);
        for(const link of result.links||[])if(current.filter(name=>name===link.name).length===1)draftDriveLinks.set(url+'|'+link.name,link);
        const links=(result.links||[]).filter(link=>current.filter(name=>name===link.name).length===1&&!existing.includes(link.url));
        if(links.length)appendToComposer('Google Drive (temporary public read-only links):\n'+links.map(link=>'- '+link.name+': '+link.url+(link.expiresAt?' (expires '+new Date(link.expiresAt).toISOString()+')':'')).join('\n'));
        if(result.errors?.length){console.warn('[ctl drive] links unavailable; native files kept:',result.errors);showRestoreProgress('Drive links unavailable; files kept',0,0,true);}
      }catch(error){console.warn('[ctl drive] sharing failed; native files kept:',String(error));showRestoreProgress('Drive sharing failed; files kept',0,0,true);}
      finally{clearTimeout(timer);}
    })().finally(()=>{if(driveFlush===task)driveFlush=null;});
    driveFlush=task;return task;
  };
  const forgetDriveAfterSend=(url,names,initial)=>{
    if(!names.length)return;
    void (async()=>{
      for(let i=0;i<120&&location.href===url;i++){
        await new Promise(r=>setTimeout(r,250));
        if([...userIds()].some(id=>!initial.has(id))){
          const present=draftFiles().map(driveName);
          const removed=names.filter(name=>!present.includes(name));
          for(const name of removed){stagedNativeFiles.delete(name);nativeAdopted.delete(name);draftFileBytes.delete(name);jsonDrafts.delete(name);jsonStats.delete('draft|'+name);regularStats.delete('draft|'+name);}
          if(theme.drive_share_enabled&&typeof w.__chatgptCtlDriveForgetFiles==='function')await w.__chatgptCtlDriveForgetFiles({pageUrl:url,names:removed});return;
        }
      }
    })().catch(()=>{});
  };
  const selectedRows=rows=>rows.map(r=>({runId:r.runId,stdout:!!r.includeStdout,stderr:!!r.includeStderr})).filter(r=>r.stdout||r.stderr);
  const expectedFiles=rows=>rows.flatMap(r=>{const streams=['stdout','stderr'].filter(k=>r[k==='stdout'?'includeStdout':'includeStderr']&&r[k]?.bytes>0);return streams.length&&(theme.always_attach_files!==false||streams.reduce((n,k)=>n+r[k].bytes,0)>12000)?[`${r.runId}-${streams.length===2?'output':streams[0]}.txt`]:[];});
  const readyDraftFiles=()=>[...(draftScope()?.querySelectorAll('button[aria-label^="Remove "]')||[])].filter(b=>!b.parentElement?.querySelector('[role="progressbar"]')).map(b=>canonicalFile(b.getAttribute('aria-label').slice(7)));
  const scheduleDraft=()=>{draftRevision++;clearTimeout(draftTimer);if(theme.prepare_on_selection===false||sending)return;draftTimer=setTimeout(()=>void reconcileDraft(),180);};
  const reconcileDraft=async(force=false)=>{
    if(!/\/(?:c|local)\/[0-9a-f-]{36}/i.test(location.pathname)||typeof w.__chatgptCtlPrepareCodeOutputs!=='function')return;
    if(draftBusy)return flushing;
    if(!force&&(sending||theme.prepare_on_selection===false))return;
    const url=location.href, revision=draftRevision;
    draftBusy=true;
    flushing=(async()=>{
      await Promise.all([...selectionSaves.values()]);
      const rows=await w.__chatgptCtlListCodeOutputs();
      if(url!==location.href)throw new Error('Conversation changed');
      const selection=selectedRows(rows), expected=expectedFiles(rows), existing=draftFiles();
      const owned=new Set(rows.flatMap(r=>['stdout','stderr','output'].map(k=>`${r.runId}-${k}.txt`)));
      const existingKeys=existing.map(canonicalFile);
      metadataCache=rows;metadataUrl=url;
      const signature=JSON.stringify([url,selection,existingKeys.filter(n=>owned.has(n)).sort()]);
      if(!force&&signature===draftSignature){draftError='';return;}
      if(!force&&expected.every(n=>existingKeys.includes(n))&&existingKeys.filter(n=>owned.has(n)).length===expected.length&&existingKeys.filter(n=>owned.has(n)).every(n=>expected.includes(n))){draftSignature=signature;draftError='';return;}
      if(!selection.length&&!existingKeys.some(n=>owned.has(n))){draftError='';if(force)preparedSelection=null;return;}
      draftExpected=expected;showRestoreProgress('Loading files',0,expected.length);
      const result=await w.__chatgptCtlPrepareCodeOutputs({pageUrl:url,selection,draftOnly:!force});
      if(url!==location.href)throw new Error('Conversation changed');
      if(force&&result?.text&&preparedSelection?.pageUrl!==url)appendToComposer(result.text);
      if(force)preparedSelection={pageUrl:url,selection,revision};
      draftSignature=JSON.stringify([url,selection,draftFiles().map(canonicalFile).filter(n=>owned.has(n)).sort()]);draftError='';
    })();
    try{await flushing;}catch(error){draftError=String(error);showRestoreProgress('Output attachment failed',0,0,true);console.error('[ctl outputs]',error);if(force)throw error;}finally{draftBusy=false;flushing=null;if(!draftError)showRestoreProgress('');if(revision!==draftRevision&&!sending)scheduleDraft();}
  };
  const flushPending=async()=>{clearTimeout(draftTimer);if(flushing)await flushing;await reconcileDraft(true);};
  w.__chatgptCtlFlushPendingCodeOutputs=flushPending;
  const sendSelector='button[data-testid="send-button"], button[aria-label="Send message" i], button[aria-label="Send" i], button[data-composer-navigation-target="send"]';
  const stopSelector='button[data-testid="stop-button"],button[data-composer-navigation-target="stop"],button[aria-label="Stop generating" i],button[aria-label="Stop streaming" i],button[aria-label="Stop response" i],button[aria-label="Stop" i]';
  const visibleControl=b=>b.getClientRects().length&&!b.closest('[inert],[data-app-shell-active-page="false"]')&&getComputedStyle(b).visibility!=='hidden';
  let delayed=null, idleSince=0, zipBusy=false, zipPollAt=0, gatePending=false;
  let readySince=0;
  let zipRemaining=null,zipActiveForce=false,zipStatusRevision=0,zipStatusPending=false,zipRetries=0,zipForceRetries=false,zipRoute=location.href,zipPanel=null,zipOwner=null;
  let zipLayout=null;
  const layoutRect=el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height].map(n=>Math.round(n)).join(',');};
  function zipAnchorReady(scope){
    const editor=composer();
    const picker=[...scope.querySelectorAll('button[aria-label="Select ChatGPT model"],button[data-composer-navigation-target="reasoning"],button[aria-label*="thinking effort" i],button[aria-label*="reasoning effort" i],button[data-testid="model-switcher-dropdown-button"]')].find(visibleControl);
    const anchor=picker?.closest('[data-composer-trailing-picker]')||picker;
    const main=scope.closest('main');
    const owner=main&&[...main.querySelectorAll('[data-chatgpt-conversation-selection-target]')].find(visibleControl);
    const ownerId=owner?.getAttribute('data-chatgpt-conversation-selection-target');
    const id=location.pathname.match(/\/(?:c|local)\/([0-9a-f-]{36})(?:\/|$)/i)?.[1];
    const row=anchor?.parentElement;
    if(document.readyState!=='complete'||!editor||!scope.contains(editor)||!anchor||!row||!visibleControl(anchor)||!id|| (ownerId&&ownerId!==id&&!ownerId.startsWith('local-chatgpt:'))||scope.closest('[aria-busy="true"]')){zipLayout=null;return null;}
    const mounted=zipLayout?.ready&&zipLayout.url===location.href&&zipLayout.scope===scope&&zipLayout.anchor===anchor&&zipLayout.row===row;
    if(mounted)return anchor;
    const signature=layoutRect(scope)+'|'+layoutRect(row)+'|'+layoutRect(anchor);
    if(!zipLayout||zipLayout.url!==location.href||zipLayout.scope!==scope||zipLayout.anchor!==anchor||zipLayout.row!==row||zipLayout.signature!==signature){zipLayout={url:location.href,scope,anchor,row,signature,since:performance.now(),ready:false};return null;}
    if(performance.now()-zipLayout.since<600)return null;
    zipLayout.ready=true;return anchor;
  }
  const closeZip=()=>{zipPanel?.remove();zipPanel=null;zipOwner?.setAttribute('aria-expanded','false');zipOwner=null;};
  const updateZipValue=()=>{for(const b of document.querySelectorAll('[data-ctl-zip-toggle]')){const text=`ZIP ${zipBusy&&zipRemaining!==null?zipRemaining:zipRetries}${(zipBusy?zipActiveForce:zipForceRetries)?"!":""}`;if(b.textContent!==text)b.textContent=text;}const input=zipPanel?.querySelector('input[type="range"]');if(input)input.value=String(zipRetries);const caption=zipPanel?.firstElementChild;if(caption){const text=zipBusy?'Remaining: '+(zipRemaining??0)+' · next send: '+zipRetries:'ZIP retries · 0 disables';if(caption.textContent!==text)caption.textContent=text;}};
  const setZipValue=value=>{zipRetries=Math.max(0,Math.min(20,Math.round(Number(value)||0)));updateZipValue();};
  const positionZip=()=>{if(!zipPanel)return;if(!zipOwner?.isConnected){closeZip();return;}const r=zipOwner.getBoundingClientRect();const h=zipPanel.offsetHeight,w=zipPanel.offsetWidth;zipPanel.style.left=Math.max(4,Math.min(innerWidth-w-4,r.right-w))+'px';zipPanel.style.top=Math.max(4,r.top-h-8)+'px';};
  const wheelZip=e=>{if(!e.deltaY)return;e.preventDefault();e.stopPropagation();setZipValue(zipRetries+(e.deltaY<0?1:-1));};
  document.addEventListener('pointerdown',e=>{if(zipPanel&&!zipPanel.contains(e.target)&&!zipOwner?.contains(e.target))closeZip();},true);
  document.addEventListener('keydown',e=>{if(e.key==='Escape'&&zipPanel)closeZip();if(!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.shiftKey&&!e.isComposing&&/^[0-9]$/.test(e.key)&&document.querySelector('[data-ctl-zip-retries]:hover,.ctl-zip-slider:hover')){e.preventDefault();e.stopImmediatePropagation();setZipValue(Number(e.key));}},true);
  window.addEventListener('resize',positionZip);window.addEventListener('scroll',positionZip,true);
  function updateZipControl(scope){
    if(zipRoute!==location.href){zipRoute=location.href;zipStatusRevision++;zipStatusPending=false;zipRemaining=null;zipActiveForce=false;zipRetries=0;zipForceRetries=false;zipBusy=false;zipPollAt=0;closeZip();}
    const anchor=zipAnchorReady(scope);
    let label=scope.querySelector('[data-ctl-zip-retries]');
    if(!anchor||typeof w.__chatgptCtlBrowserZip!=='function'){
      if(label){if(label.contains(zipOwner))closeZip();label.remove();}return;
    }
    if(!label){label=document.createElement('div');label.dataset.ctlZipRetries='';label.dataset.chatgptCtlLocalUi='';const button=document.createElement('button');button.type='button';button.dataset.ctlZipToggle='';button.setAttribute('aria-expanded','false');button.title='ZIP retries (scroll or press 0–9 while hovering)';label.append(button);button.addEventListener('wheel',wheelZip,{passive:false});button.onclick=()=>{if(zipOwner===button){closeZip();return;}closeZip();zipOwner=button;zipPanel=document.createElement('div');zipPanel.className='ctl-zip-slider';zipPanel.dataset.chatgptCtlLocalUi='';const input=document.createElement('input');input.type='range';input.min='0';input.max='20';input.step='1';input.value=String(zipRetries);input.setAttribute('aria-label','ZIP retries');const caption=document.createElement('div');caption.textContent=zipBusy?'Remaining: '+(zipRemaining??0)+' · next send: '+zipRetries:'ZIP retries · 0 disables';const forceLabel=document.createElement('label');const force=document.createElement('input');force.type='checkbox';force.checked=zipForceRetries;force.setAttribute('aria-label','Force all ZIP retries');force.onchange=()=>{zipForceRetries=force.checked;updateZipValue();};forceLabel.append(force,document.createTextNode('Force all retries even if ZIP provided'));zipPanel.append(caption,input,forceLabel);document.body.append(zipPanel);button.setAttribute('aria-expanded','true');input.oninput=()=>setZipValue(input.value);zipPanel.addEventListener('wheel',wheelZip,{passive:false});positionZip();};}
    const zipButton=label.querySelector('[data-ctl-zip-toggle]');const zipText=`ZIP ${zipBusy&&zipRemaining!==null?zipRemaining:zipRetries}${(zipBusy?zipActiveForce:zipForceRetries)?"!":""}`;if(zipButton.textContent!==zipText)zipButton.textContent=zipText;
    // The trailing picker may itself be a child of a vertical composer grid.
    // Put ZIP inside its own native picker wrapper, not in that grid.
    if(anchor.matches('[data-composer-trailing-picker]')){
      anchor.dataset.ctlZipRow='';
      const native=[...anchor.children].find(e=>!e.matches('[data-chatgpt-ctl-local-ui]'));if(native&&(label.parentElement!==anchor||label.nextElementSibling!==native))native.before(label);
    }else{
      anchor.parentElement.dataset.ctlZipRow='';
      if(label.parentElement!==anchor.parentElement||label.nextElementSibling!==anchor)anchor.before(label);
    }
    if(!zipStatusPending&&Date.now()-zipPollAt>1000){zipPollAt=Date.now();zipStatusPending=true;const url=location.href,revision=zipStatusRevision;void w.__chatgptCtlBrowserZip({action:'status'}).then(r=>{if(location.href===url&&revision===zipStatusRevision){zipBusy=!!r.busy;zipRemaining=Number.isInteger(r.remaining)?r.remaining:null;zipActiveForce=!!r.forceRetries;updateZipValue();}}).catch(()=>{}).finally(()=>{if(location.href===url&&revision===zipStatusRevision)zipStatusPending=false;});}
    label.dataset.busy=String(zipBusy);positionZip();
  }
  // Text-only drafts can survive automatic diagnostic messages. Do not silently
  // transfer native attachments to a different message.
  w.__ctlSuspendDelayedDraft=()=>{
    if(!delayed||delayed.url!==location.href||delayed.suspended)return;
    if(draftFiles().length){delayed.blocked=true;delayed.reason='Queued attachments prevented automatic follow-up; cancel queue, preserve files and rerun hook';throw new Error(delayed.reason);}
    delayed.suspended=true;delayed.text=composer()?.innerText??'';delayed.retries=zipRetries;delayed.forceRetries=zipForceRetries;
  };
  w.__ctlDeferredFailure=reason=>{if(delayed&&delayed.url===location.href){delayed.blocked=true;delayed.reason=String(reason);}};
  function restoreDelayedDraft(item){
    const el=composer();if(!el)return false;
    if(el.textContent?.trim()||draftFiles().length)return false;
    el.focus();const range=document.createRange();range.selectNodeContents(el);const sel=document.getSelection();sel.removeAllRanges();sel.addRange(range);
    if(!document.execCommand('insertText',false,item.text))return false;
    zipForceRetries=!!item.forceRetries;setZipValue(item.retries);const force=zipPanel?.querySelector('input[type="checkbox"]');if(force)force.checked=zipForceRetries;item.suspended=false;return true;
  }
  function updateDelayedSend(){
    const scope=draftScope(),editor=composer();
    if(delayed&&delayed.url!==location.href){delayed=null;idleSince=0;}
    for(const old of document.querySelectorAll('[data-ctl-wait-send]'))if(!scope?.contains(old))old.remove();
    for(const old of document.querySelectorAll('[data-ctl-zip-retries]'))if(!scope?.contains(old)){if(old.contains(zipOwner))closeZip();old.remove();}
    if(!scope||!editor){zipLayout=null;closeZip();return;}
    const send=[...scope.querySelectorAll(sendSelector)].find(visibleControl);
    const stop=[...scope.querySelectorAll(stopSelector)].find(visibleControl);
    if(send){send.dataset.ctlSendStyle='';delete send.dataset.ctlStopStyle;}
    if(stop){stop.dataset.ctlStopStyle='';delete stop.dataset.ctlSendStyle;}
    const anchor=send||stop;
    updateZipControl(scope);
    let wait=scope.querySelector('[data-ctl-wait-send]');
    const placement=anchor||scope.querySelector('[data-ctl-zip-retries]');
    if(!placement){wait?.remove();return;}
    if(!anchor&&!delayed){wait?.remove();return;}
    if(!wait){wait=document.createElement('button');wait.type='button';wait.dataset.ctlWaitSend='';wait.dataset.chatgptCtlLocalUi='';wait.innerHTML='<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="12" r="8"/><path d="M11 7v5l3 2M17 5l4-3m0 0v5m0-5h-5"/></svg>';wait.onclick=()=>{if(delayed){if(delayed.suspended&&!restoreDelayedDraft(delayed)){wait.title='Queued text preserved: clear composer before cancelling';return;}delayed=null;idleSince=0;}else if(composer()?.textContent?.trim()||draftFiles().length){delayed={url:location.href};idleSince=0;readySince=0;}updateDelayedSend();};}
    if(wait.nextElementSibling!==placement)placement.before(wait);
    wait.setAttribute('aria-pressed',String(!!delayed));wait.setAttribute('aria-label',delayed?'Cancel queued message':'Send after current response and hook');wait.title=delayed?(delayed.reason||'Waiting for response and hook'):'Send after current response and hook finish';
    if(!delayed||delayed.blocked){readySince=0;return;}
    if(!delayed.suspended&&!editor.textContent?.trim()&&!draftFiles().length){delayed=null;idleSince=0;return;}
    if(zipBusy||stop||sending||draftBusy||w.__ctlBackendSend||(!delayed.suspended&&(!send||send.disabled||send.getAttribute('aria-disabled')==='true'))){idleSince=0;readySince=0;return;}
    if(!idleSince){idleSince=Date.now();return;}
    if(Date.now()-idleSince<800||gatePending)return;
    const item=delayed;gatePending=true;idleSince=Date.now();
    const check=typeof w.__chatgptCtlBrowserZip==='function'&&/\/(?:c|local)\/[0-9a-f-]{36}/i.test(location.pathname)?w.__chatgptCtlBrowserZip({action:'send-ready'}):Promise.resolve({ready:false,reason:'Backend send readiness unavailable'});
    void check.then(result=>{if(delayed!==item||item.url!==location.href||item.blocked)return;item.reason=result?.reason||'';if(result?.ready!==true||zipBusy||sending||draftBusy||w.__ctlBackendSend||[...(draftScope()?.querySelectorAll(stopSelector)||[])].some(visibleControl)){readySince=0;return;}
      if(!readySince){readySince=Date.now();return;}if(Date.now()-readySince<800)return;
      if(item.suspended){if(!restoreDelayedDraft(item)){item.reason='Queued text preserved: waiting for empty composer';return;}return;}
      const button=[...(draftScope()?.querySelectorAll(sendSelector)||[])].find(b=>visibleControl(b)&&!b.disabled&&b.getAttribute('aria-disabled')!=='true');if(!button)return;
      if(typeof w.__chatgptCtlPrepareCodeOutputs==='function') {void submitWithOutputs(item);return;}
      delayed=null;idleSince=0;readySince=0;wait.setAttribute('aria-pressed','false');button.click();
    }).catch(error=>{readySince=0;if(delayed===item)item.reason='Send readiness check failed: '+String(error);}).finally(()=>{gatePending=false;});
  }
  // Backend build-log/ZIP submissions must not cancel the user's deferred draft.
  document.addEventListener('click',e=>{if(!w.__ctlBackendSend&&!replaying&&e.target?.closest?.(sendSelector)&&draftScope()?.contains(e.target)&&!delayed?.suspended){delayed=null;idleSince=0;}},true);
  document.addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.ctrlKey&&!e.altKey&&!e.metaKey&&!e.isComposing&&composer()?.contains(e.target)&&!delayed?.suspended){delayed=null;idleSince=0;}},true);
  let replaying=false;
  const userTurnId=e=>e.closest('[data-turn-key],[data-message-id],[data-chatgpt-search-unit-key]')?.getAttribute('data-turn-key')||e.closest('[data-message-id]')?.getAttribute('data-message-id')||e.getAttribute('data-chatgpt-search-unit-key')||e.closest('[data-chatgpt-search-message-ids]')?.getAttribute('data-chatgpt-search-message-ids');
  const userIds=()=>new Set([...document.querySelectorAll('[data-conversation-role="user"], [data-message-author-role="user"]')].map(userTurnId).filter(Boolean));
  async function submitWithOutputs(deferredItem=null){
    if(sending)return;sending=true;const backendSend=!!w.__ctlBackendSend;
    try{
      await flushPending();await w.__ctlDriveFlushDraftLinks?.();const prepared=preparedSelection;preparedSelection=null;
      const url=location.href;
      const deadline=Date.now()+45000;
      let button;
      while(Date.now()<deadline&&location.href===url){button=[...(draftScope()?.querySelectorAll(sendSelector)||[])].find(e=>e.getClientRects().length&&!e.disabled&&e.getAttribute('aria-disabled')!=='true');if(button)break;await new Promise(r=>setTimeout(r,150));}
      if(!button||location.href!==url)throw new Error('Send button unavailable');
      if(prepared&&prepared.revision!==draftRevision)throw new Error('Output selection changed; press Send again');
      const retries=backendSend?0:zipRetries;const forceRetries=zipForceRetries;
      const zip= retries>0 && /\/(?:c|local)\/[0-9a-f-]{36}/i.test(location.pathname) && typeof w.__chatgptCtlBrowserZip==='function' ? await w.__chatgptCtlBrowserZip({action:'prepare'}) : null;
      if(location.href!==url)throw new Error('Conversation changed before send');
      if(deferredItem){
        if(delayed!==deferredItem||deferredItem.suspended||deferredItem.blocked||w.__ctlBackendSend)return;
        const check=await w.__chatgptCtlBrowserZip({action:'send-ready'});
        if(delayed!==deferredItem||deferredItem.suspended||deferredItem.blocked||location.href!==url||w.__ctlBackendSend||check?.ready!==true||[...(draftScope()?.querySelectorAll(stopSelector)||[])].some(visibleControl)) {readySince=0;deferredItem.reason=check?.reason||'Waiting for hook readiness';return;}
        button=[...(draftScope()?.querySelectorAll(sendSelector)||[])].find(b=>visibleControl(b)&&!b.disabled&&b.getAttribute('aria-disabled')!=='true');
        if(!button)return;
        delayed=null;idleSince=0;readySince=0;
      }
      resolveNativeDraftFiles();resolvePendingJsonPaste();const initial=userIds(),driveNames=draftFiles().map(driveName),jsonBeforeSend=snapshotJsonSend();replaying=true;button.click();replaying=false;forgetDriveAfterSend(url,driveNames,initial);void cacheSentJson(url,initial,jsonBeforeSend);
      if(zip){zipStatusRevision++;zipStatusPending=false;zipBusy=true;zipRemaining=retries;zipActiveForce=forceRetries;setZipValue(0);await w.__chatgptCtlBrowserZip({action:'start',previous:zip.previous,retries,forceRetries});zipPollAt=0;}
      // Acknowledge only after a new user turn is observed and native draft files disappear.
      if(prepared?.selection.length){for(let i=0;i<120&&location.href===url;i++){await new Promise(r=>setTimeout(r,250));if([...userIds()].some(id=>!initial.has(id))&&!draftFiles().some(n=>filePattern.test(n))){await Promise.all([...selectionSaves.values()]);if(prepared.revision!==draftRevision)break;await w.__chatgptCtlConsumeCodeOutputs(prepared);invalidateHistory();for(const item of prepared.selection){const view=runViews.get(item.runId);if(view)for(const stream of ['stdout','stderr'])setShareSelected(view[stream].share,false,stream);}break;}}}
    }catch(error){console.error('[ctl outputs] send failed',error);showRestoreProgress('Output attachment/send failed',0,0,true);}finally{replaying=false;sending=false;draftSignature='';scheduleDraft();}
  }
  document.addEventListener('click',event=>{const button=event.target?.closest?.(sendSelector);if(!button||replaying||!draftScope()?.contains(button)||typeof w.__chatgptCtlPrepareCodeOutputs!=='function'||(!theme.drive_share_enabled&&!/\/(?:c|local)\/[0-9a-f-]{36}/i.test(location.pathname)))return;event.preventDefault();event.stopImmediatePropagation();void submitWithOutputs();},true);
  document.addEventListener('keydown',event=>{if(event.key!=='Enter'||event.shiftKey||event.ctrlKey||event.altKey||event.metaKey||event.isComposing||replaying||typeof w.__chatgptCtlPrepareCodeOutputs!=='function'||!composer()?.contains(event.target)||(!theme.drive_share_enabled&&!/\/(?:c|local)\/[0-9a-f-]{36}/i.test(location.pathname)))return;event.preventDefault();event.stopImmediatePropagation();void submitWithOutputs();},true);
  let jumpRevision=0;
  async function jumpOutput(run,stream){
    const token=++jumpRevision,url=location.href;
    w.__ctlQuestionNavigationHistory=true;w.__ctlOutputNavigationActive=true;w.__ctlOutputNavigationSearching=true;
    try{let direction=-1,stagnant=0,reversed=false;
      for(let i=0;i<240&&token===jumpRevision&&url===location.href;i++){
        const root=activeRoots().find(r=>{const lang=language(r);return lang&&(run.blockKey?blockKey(r,lang)===run.blockKey:lang===run.language&&(originalCodeOf(r)?.textContent||'').trim()===run.code?.trim());});
        if(root){root.scrollIntoView({block:'center',behavior:'instant'});await restorePending();const view=runViews.get(run.runId);view?.historyTab.click();view?.[stream==='output'?'stdout':stream]?.tab.click();return;}
        const candidates=[...document.querySelectorAll('main .thread-scroll-container,main [data-mcp-app-scroll-host],main [data-rail-chat-transcript],main [data-thread-user-message-navigation-content]')].filter(e=>e.getClientRects().length&&!e.closest('[inert],[data-app-shell-active-page="false"]'));
        let scroller=candidates.find(e=>e.scrollHeight>e.clientHeight+5&&/auto|scroll/.test(getComputedStyle(e).overflowY));
        if(!scroller){let e=candidates[0];while(e){if(e.scrollHeight>e.clientHeight+5&&/auto|scroll/.test(getComputedStyle(e).overflowY)){scroller=e;break;}e=e.parentElement;}}
        if(!scroller&&document.scrollingElement?.scrollHeight>innerHeight+5)scroller=document.scrollingElement;if(!scroller)break;const before=scroller.scrollTop;scroller.scrollTop+=direction*Math.max(100,scroller.clientHeight*.65);await new Promise(r=>setTimeout(r,150));stagnant=Math.abs(before-scroller.scrollTop)<1?stagnant+1:0;if(stagnant>=4){if(reversed)break;reversed=true;direction=1;stagnant=0;}
      }
      showRestoreProgress('Source code block not found',0,0,true);
    }finally{if(token===jumpRevision)w.__ctlOutputNavigationSearching=false;}
  }
  const attachmentLabel=el=>{const normalize=raw=>String(raw||'').replace(/^(?:Remove |Uploading |Open Download |Open preview of |Open file |Open attachment |Preview |Download |Open )/i,'').trim();const values=[el.getAttribute('download'),el.getAttribute('title'),el.getAttribute('aria-label'),el.textContent].map(normalize);return values.find(v=>/\.[\w-]{1,16}$/i.test(v))||values.find(Boolean)||'';};
  const attachmentInfo=button=>{const label=button.getAttribute('aria-label')||'';const m=filePattern.exec(attachmentLabel(button));if(!m||metadataUrl!==location.href)return null;const run=metadataCache?.find(r=>r.runId===m[1]);return run?{run,stream:m[2],remove:label.startsWith('Remove ')}:null;};

  // Retrieve exact text on demand; 160 KB preview APIs are intentionally NOT used for copy/insert.
  const outputStatsCache=new Map(),outputStatsPending=new Map();
  const outputStatsKey=(runId,stream)=>runId+'|'+stream;
  const loadOutputStats=(runId,stream)=>{
    const key=outputStatsKey(runId,stream);
    if(outputStatsCache.has(key))return Promise.resolve(outputStatsCache.get(key));
    if(outputStatsPending.has(key))return outputStatsPending.get(key);
    if(typeof w.__chatgptCtlCodeOutputStats!=='function')return Promise.resolve(null);
    const pending=Promise.resolve().then(()=>w.__chatgptCtlCodeOutputStats(runId,stream)).then(stats=>{
      if(stats&&Number.isFinite(stats.characters)&&Number.isFinite(stats.lines)&&Number.isFinite(stats.words)){
        outputStatsCache.set(key,stats);return stats;
      }
      return null;
    }).catch(error=>{console.warn('[ctl output stats]',String(error));return null;}).finally(()=>outputStatsPending.delete(key));
    outputStatsPending.set(key,pending);
    return pending;
  };
  const exactOutput=async(runId,stream)=>{
    if(!['stdout','stderr','output','wcc'].includes(stream)||typeof w.__chatgptCtlReadCodeOutputExact!=='function')
      throw new Error('Exact output reader unavailable; no truncated preview will be used');
    return String(await w.__chatgptCtlReadCodeOutputExact(runId,stream));
  };
  const outputFence=(content,lang)=>{
    const runs=content.match(/`+/g)||[];
    const longest=runs.reduce((n,x)=>Math.max(n,x.length),0);
    const fence='`'.repeat(Math.max(3,longest+1));
    return fence+lang+'\n'+content+(content.endsWith('\n')?'':'\n')+fence;
  };
  const insertExactOutput=(output,lang)=>{
    if(output.length>1000000)throw new Error('Output exceeds 1,000,000 characters; copy it or attach the original file instead');
    const el=composer();if(!el)throw new Error('ChatGPT message composer is unavailable');
    const text=lang?outputFence(output,lang):output;
    const selection=document.getSelection();
    const inEditor=selection?.rangeCount&&el.contains(selection.anchorNode);
    const saved=inEditor?selection.getRangeAt(0).cloneRange():null;
    el.focus();
    if(saved){selection.removeAllRanges();selection.addRange(saved);}
    else{const range=document.createRange();range.selectNodeContents(el);range.collapse(false);selection.removeAllRanges();selection.addRange(range);}
    if(!document.execCommand('insertText',false,'\n\n'+text))
      throw new Error('ChatGPT editor rejected insertion; existing draft preserved');
  };
  // JSON attachments use the same local-only file controls as run outputs.
  const isJsonFile=name=>/\.(?:json|jsonl|ndjson)$/i.test(name);
  const isJsonLinesFile=name=>/\.(?:jsonl|ndjson)$/i.test(name);
  const isPastedTextFile=name=>/^pasted[ _-]+text(?:\s*\([^()]*\))*\s*(?:\.txt)?$/i.test(name);
  const isJsonCandidate=name=>isJsonFile(name)||isPastedTextFile(name);
  const jsonLimit=8*1024*1024,jsonPreviewLimit=4096;
  const jsonContentFormat=(text,structuredOnly=true)=>{
    if(typeof text!=='string'||text.length>jsonLimit||new TextEncoder().encode(text).length>jsonLimit)return null;
    text=text.replace(/^\uFEFF/,'');const structured=value=>value!==null&&typeof value==='object';
    try{const value=JSON.parse(text);return !structuredOnly||structured(value)?'json':null;}catch{}
    const records=text.split(/\r\n|\n|\r/).filter(line=>line.trim());if(records.length<2)return null;
    let hasStructure=false;try{for(const line of records)hasStructure=structured(JSON.parse(line))||hasStructure;}catch{return null;}
    return !structuredOnly||hasStructure?'jsonl':null;
  };
  const validPastedJson=text=>!!jsonContentFormat(text);
  const jsonCardSelector='.group\\/composer-attachment,.group\\/resource-card,[data-testid*="attachment-card"],[data-testid*="file-card"],[data-testid="file-attachment"]';
  const jsonControlSelector='button[aria-label],button[title],button[data-testid*="file"],button[data-testid*="attachment"],button:has([title$=".json" i]),button:has([title*="pasted text" i]),button:has([title]),a[href],a[download],[role="link"],[role="button"][aria-label],[role="button"][title],[role="button"]:has([title$=".json" i]),[role="button"]:has([title*="pasted text" i]),[role="button"]:has([title])';
  const jsonCandidateSelector='[aria-label$=".json" i],[title$=".json" i],[download$=".json" i],[aria-label$=".jsonl" i],[title$=".jsonl" i],[download$=".jsonl" i],[aria-label$=".ndjson" i],[title$=".ndjson" i],[download$=".ndjson" i],[aria-label*="pasted text" i],[title*="pasted text" i],[download*="pasted text" i],'+jsonCardSelector;
  let jsonDraftUrl=location.href,pendingJsonPaste=null;
  const NativeAttachmentFile=File,stagedNativeFiles=new Map(),nativeAdopted=new Map();let lastPasteAt=0,lastPasteText='';
  const jsonDrafts=new Map(),jsonStats=new Map(),regularStats=new Map(),nonJsonPasted=new Set(),draftFileBytes=new Map(),jsonSeen=new WeakSet(),jsonCards=new WeakMap(),syntheticPastes=new WeakSet();
  const sentFileBytes=new Map(),sentFileLinks=new Map();let sentBytesTotal=0;
  const sentCacheKey=file=>previewChatId(location.href)+'|'+jsonKey(file);
  const rememberSentBytes=(file,local)=>{
    if(!local||local.size>jsonLimit)return;
    const key=sentCacheKey(file);sentBytesTotal-=sentFileBytes.get(key)?.size||0;sentFileBytes.delete(key);
    sentFileBytes.set(key,local);sentBytesTotal+=local.size;
    while(sentBytesTotal>32*1024*1024||sentFileBytes.size>64){const oldest=sentFileBytes.keys().next().value;sentBytesTotal-=sentFileBytes.get(oldest).size;sentFileBytes.delete(oldest);}
  };
  const draftDriveLinks=new Map();
  const attachmentCacheKey='chatgpt-ctl:sent-attachment-previews-v1';let restoredPreviewUrl='';
  const syncJsonDraft=()=>{if(jsonDraftUrl!==location.href){jsonDraftUrl=location.href;jsonDrafts.clear();jsonStats.clear();regularStats.clear();nonJsonPasted.clear();draftFileBytes.clear();stagedNativeFiles.clear();nativeAdopted.clear();lastPasteAt=0;lastPasteText='';pendingJsonPaste=null;}restoreSentPreviews();};
  const jsonKey=file=>(file.messageId||'draft')+'|'+file.label;
  // Persist only bounded, message-owned preview metadata in this tab. The
  // full attachment is always retrieved from its exact native file control.
  const previewChatId=url=>String(url).match(/\/(?:c|local)\/([0-9a-f-]{36})(?:[/?#]|$)/i)?.[1]?.toLowerCase()||'';
  const restoreSentPreviews=()=>{
    if(restoredPreviewUrl===location.href)return;restoredPreviewUrl=location.href;
    const chat=previewChatId(location.href);if(!chat)return;
    try{const entries=JSON.parse(sessionStorage.getItem(attachmentCacheKey)||'[]');
      for(const entry of entries){if(entry.chat!==chat||!entry.key||!entry.stats)continue;(entry.json?jsonStats:regularStats).set(entry.key,entry.stats);}
    }catch{}
  };
  const rememberFilePreview=(file,stats,json)=>{
    const key=jsonKey(file);(json?jsonStats:regularStats).set(key,stats);
    if(json)regularStats.delete(key);else jsonStats.delete(key);
    if(!file.messageId)return;
    const chat=previewChatId(location.href);if(!chat)return;
    try{
      const entries=JSON.parse(sessionStorage.getItem(attachmentCacheKey)||'[]').filter(entry=>entry.chat!==chat||entry.key!==key);
      entries.push({chat,key,json,stats:{...stats,preview:String(stats.preview||'').slice(0,jsonPreviewLimit)}});
      sessionStorage.setItem(attachmentCacheKey,JSON.stringify(entries.slice(-96)));
    }catch{}
  };
  const jsonCounts=text=>({bytes:new TextEncoder().encode(text).length,characters:text.length,words:words(text),lines:lines(text),preview:text.slice(0,jsonPreviewLimit)});
  const jsonSize=stats=>(Number.isFinite(stats.bytes)?stats.bytes.toLocaleString()+' B':'Size unavailable')+(Number.isFinite(stats.characters)?' ['+stats.characters+'C '+stats.words+'W '+stats.lines+'L]':'');
  const jsonLabel=(el,includeAll=false)=>{
    if(!el||el.closest?.('[data-chatgpt-ctl-local-ui]'))return '';
    // Never derive a native file identity from our injected preview/title.
    const selector=includeAll?'[title]':'[title$=".json" i],[title$=".jsonl" i],[title$=".ndjson" i],[title*="pasted text" i]';
    const nativeTitle=[...(el.querySelectorAll?.(selector)||[])].find(node=>!node.closest?.('[data-chatgpt-ctl-local-ui]'))?.getAttribute('title');
    const nativeText=el.matches(jsonControlSelector)?(el.querySelector?.('[data-chatgpt-ctl-local-ui]')?[...el.childNodes].filter(node=>!node.matches?.('[data-chatgpt-ctl-local-ui]')).map(node=>node.textContent).join(''):el.textContent):null;
    for(const raw of [el.getAttribute('download'),el.getAttribute('title'),el.getAttribute('aria-label'),nativeTitle,nativeText]){
      const label=String(raw||'').trim().replace(/^(?:Remove |Uploading |Open Download |Open preview of |Open file |Open attachment |Preview |Download |Open )/i,'').trim();
      if(label&&!/^(?:file|attachment|document|download|preview)$/i.test(label)&&(isJsonCandidate(label)||includeAll&&(/\.[\w-]{1,16}$/i.test(label)||el.hasAttribute?.('download')||/^(?:Remove |Open preview of |Open Download |Open file |Open attachment )/i.test(String(raw||''))))&&!label.includes('\n')&&label.length<=300)return label;
    }
    return '';
  };
  const jsonRemove=el=>!!el?.matches('button[aria-label^="Remove " i],button[aria-label^="Uploading " i]');
  const jsonOwner=control=>{
    for(let node=control;node;node=node.parentElement){
      const raw=node.getAttribute('data-chatgpt-search-message-ids')||node.getAttribute('data-dil-message-id')||node.getAttribute('data-dil-source-message-id')||node.getAttribute('data-chatgpt-selection-message-id')||node.getAttribute('data-message-id')||'';
      const id=raw.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0];
      if(id)return id.toLowerCase();
    }
    return null;
  };
  const jsonCardOf=(target,includePasted=false,includeAll=false)=>{
    if(!target?.closest||target.closest('[data-chatgpt-ctl-local-ui],pre,code,[inert],[hidden]'))return null;
    const direct=target.closest(jsonControlSelector);
    const knownCard=target.closest(jsonCardSelector)||direct?.closest(jsonCardSelector)||target.closest('.composer-attachment-surface');
    if(!knownCard&&direct&&!direct.matches('button,[role="button"],a[download],[data-testid*="file"],[data-testid*="attachment"]')&&!/^(?:Open Download |Open preview of |Open file |Open attachment |Preview |Download )/i.test(direct.getAttribute('aria-label')||''))return null;
    const card=knownCard||direct?.parentElement;
    if(!card||card.matches('main,form,article,body')||!card.getClientRects().length)return null;
    const controls=[...card.querySelectorAll(jsonControlSelector)].filter(el=>!el.closest?.('[data-chatgpt-ctl-local-ui]'));if(card.matches(jsonControlSelector))controls.unshift(card);
    // The Remove button is a second control for the same attachment, not a second file.
    // Prefer a labelled native preview control; a draft can be identified by its Remove button alone.
    const named=controls.filter(el=>!jsonRemove(el)&&jsonLabel(el,includeAll));
    const removals=controls.filter(el=>jsonRemove(el)&&jsonLabel(el,includeAll));
    const labels=new Set([...named,...removals].map(el=>jsonLabel(el,includeAll)));
    if(labels.size!==1||!knownCard&&named.length>1)return null;
    const label=[...labels][0];
    const draft=!!draftScope()?.contains(card);
    const control=named.find(el=>/^(?:Open preview of |Open file |Open attachment )/i.test(el.getAttribute('aria-label')||''))||named.find(el=>jsonLabel(el,includeAll)===label)||(!draft?null:card);
    if(!control||(!draft&&!jsonOwner(control)))return null;
    const surface=card.querySelector('.composer-attachment-surface')||card;
    const file={control,card,surface,label,messageId:draft?null:jsonOwner(control)};
    if(!isJsonFile(label)&&!jsonStats.has(jsonKey(file))&&!(includePasted&&isPastedTextFile(label))&&!includeAll)return null;
    return file;
  };
  const collectJsonCards=(includePasted=false,includeAll=false)=>{
    const seen=new Set(),files=[];
    for(const candidate of document.querySelectorAll(jsonCandidateSelector+(includeAll?',button[aria-label^="Remove " i],button[aria-label^="Open preview of " i],a[download],[data-testid*="attachment"],[data-testid*="file-card"]':''))){
      const file=jsonCardOf(candidate,includePasted,includeAll);if(!file||seen.has(file.surface))continue;seen.add(file.surface);files.push(file);
    }
    return files;
  };
  const uniqueJsonDraft=label=>collectJsonCards(true,true).filter(file=>!file.messageId&&file.label===label).length===1;
  // ChatGPT converts long clipboard text into a native "Pasted text(...).txt"
  // without dispatching a File input change. Capture only valid structured
  // JSON in the actual composer paste event, then correlate with one new card.
  // Never rename the native file or alter the original paste/send operation.
  // A native long-paste conversion may create/upload a File without emitting
  // a file-input event. Stage only named Pasted text Files in the live composer;
  // adopt one only after an exact, unique draft card appears.
  const stageNativePastedFile=(file,priority=1,source=file)=>{
    if(!file||!isPastedTextFile(file.name)||file.size>jsonLimit)return;
    syncJsonDraft();
    const now=Date.now(),entry=stagedNativeFiles.get(file.name)||{url:location.href,expires:now+120000,items:[]};
    entry.expires=now+120000;
    const previous=entry.items.find(item=>item.source===source);
    if(previous){if(priority>previous.priority){previous.priority=priority;previous.file=file;}}
    else entry.items.push({file,priority,source});
    if(entry.items.length>8)entry.items.splice(0,entry.items.length-8);
    stagedNativeFiles.set(file.name,entry);
    while(stagedNativeFiles.size>32)stagedNativeFiles.delete(stagedNativeFiles.keys().next().value);
  };
  const stagedFileFor=label=>{
    const entry=stagedNativeFiles.get(label);if(!entry||entry.url!==location.href||entry.expires<Date.now())return null;
    const priority=Math.max(...entry.items.map(item=>item.priority)),best=entry.items.filter(item=>item.priority===priority);
    return best.length===1?best[0].file:null;
  };
  const resolvePendingJsonPaste=()=>{
    if(!pendingJsonPaste)return;
    const pending=pendingJsonPaste;
    if(pending.url!==location.href||Date.now()>pending.expires){pendingJsonPaste=null;return;}
    const fresh=collectJsonCards(true).filter(file=>!file.messageId&&isPastedTextFile(file.label)&&!pending.before.has(file.label));
    if(fresh.length>1){pendingJsonPaste=null;return;}
    if(fresh.length!==1||!uniqueJsonDraft(fresh[0].label))return;
    const {label}=fresh[0];pendingJsonPaste=null;
    // A real captured File is authoritative, never overwrite it with clipboard bytes.
    if(draftFileBytes.get(label))return;
    const file=new NativeAttachmentFile([pending.text],label,{type:'text/plain'});
    draftFileBytes.set(label,file);syntheticPastes.add(file);
    const classified=validPastedJson(pending.text);if(classified)jsonDrafts.set(label,file);
    rememberFilePreview({label,messageId:null},jsonCounts(pending.text),classified);
    if(theme.drive_share_enabled)captureDriveFiles([file]);
  };
  const captureJsonPaste=text=>{
    syncJsonDraft();resolvePendingJsonPaste();
    if(typeof text!=='string'||text.length<1||text.length>jsonLimit||new TextEncoder().encode(text).length>jsonLimit)return;
    if(lastPasteText===text&&Date.now()-lastPasteAt<300)return;
    lastPasteAt=Date.now();lastPasteText=text;
    // Two unresolved paste operations make the association ambiguous.
    if(pendingJsonPaste){if(pendingJsonPaste.text===text)return;pendingJsonPaste=null;return;}
    pendingJsonPaste={url:location.href,text,expires:Date.now()+120000,before:new Set(collectJsonCards(true).filter(file=>!file.messageId&&isPastedTextFile(file.label)).map(file=>file.label))};
  };
  const rememberJsonFiles=(files,force=false)=>{
    syncJsonDraft();
    for(const file of files){
      if(jsonSeen.has(file)&&!force)continue;jsonSeen.add(file);
      if(!force&&draftFileBytes.has(file.name)){
        const old=draftFileBytes.get(file.name);
        if(old&&old.size===file.size&&old.lastModified===file.lastModified&&(w.__ctlJsonNativeTransfer||uniqueJsonDraft(file.name)))continue;
        if(old&&nativeAdopted.get(file.name)===old&&uniqueJsonDraft(file.name))continue;
        if(!old||!syntheticPastes.has(old)){draftFileBytes.set(file.name,null);jsonDrafts.delete(file.name);jsonStats.delete('draft|'+file.name);regularStats.delete('draft|'+file.name);continue;}
      }
      draftFileBytes.set(file.name,file);
      if(isJsonFile(file.name))jsonDrafts.set(file.name,file);
      const url=location.href,complete=file.size<=jsonLimit;
      const local={label:file.name,messageId:null};
      void (async()=>{
        let stats={bytes:file.size,preview:'Binary file · open native preview'},json=isJsonFile(file.name);
        try{
          const data=await file.slice(0,complete?file.size:jsonPreviewLimit).arrayBuffer();
          const text=new TextDecoder('utf-8',{fatal:true}).decode(data,{stream:!complete});
          if(!text.includes('\0')){
            stats=complete?jsonCounts(text):{bytes:file.size,preview:text.slice(0,jsonPreviewLimit)};
            if(complete&&jsonContentFormat(text,!isJsonFile(file.name)))json=true;
          }
        }catch{}
        if(url!==location.href||draftFileBytes.get(file.name)!==file)return;
        if(json)jsonDrafts.set(file.name,file);
        rememberFilePreview(local,stats,json);schedule();
      })();
    }
  };
  const adoptNativeDraftFile=file=>{
    if(file.messageId||!uniqueJsonDraft(file.label))return false;
    const staged=stagedFileFor(file.label);if(!staged)return false;
    const old=draftFileBytes.get(file.label);
    // Native File bytes take precedence over a clipboard reconstruction.
    if(old===staged)return true;
    if(old&&!syntheticPastes.has(old)&&nativeAdopted.get(file.label)!==old)return false;
    if(old){draftFileBytes.delete(file.label);jsonDrafts.delete(file.label);jsonStats.delete(jsonKey(file));regularStats.delete(jsonKey(file));}
    rememberJsonFiles([staged],true);nativeAdopted.set(file.label,staged);
    if(theme.drive_share_enabled)captureDriveFiles([staged]);
    return draftFileBytes.get(file.label)===staged;
  };
  const resolveNativeDraftFiles=()=>{
    for(const [name,entry] of stagedNativeFiles)if(entry.url!==location.href||entry.expires<Date.now())stagedNativeFiles.delete(name);
    const files=collectJsonCards(true,true).filter(file=>!file.messageId);
    const inputs=[...(draftScope()?.querySelectorAll('input[type="file"]')||[])];
    const selected=inputs.flatMap(input=>Array.from(input.files||[]));
    for(const file of files){
      if(adoptNativeDraftFile(file)||draftFileBytes.get(file.label)||!uniqueJsonDraft(file.label))continue;
      const matches=selected.filter(value=>value.name===file.label);
      if(matches.length===1)rememberJsonFiles(matches,true);
    }
  };
  // Preserve all browser File semantics via Reflect.construct. The only extra
  // action is staging a locally generated Pasted text File while a composer
  // exists. FormData covers applications that construct a Blob + filename.
  const stageGenerated=(file,priority,source=file)=>{
    const scope=draftScope();if(!scope||!isPastedTextFile(file?.name||''))return;
    if(!scope.contains(document.activeElement)&&!pendingJsonPaste&&!uniqueJsonDraft(file.name))return;
    stageNativePastedFile(file,priority,source);schedule();
  };
  try{
    w.File=new Proxy(NativeAttachmentFile,{construct(target,args,newTarget){
      const file=Reflect.construct(target,args,newTarget);
      try{stageGenerated(file,1);}catch{}
      return file;
    }});
    for(const method of ['append','set']){
      const original=w.FormData?.prototype?.[method];if(typeof original!=='function')continue;
      w.FormData.prototype[method]=function(...args){
        const result=Reflect.apply(original,this,args);
        try{
          const [,value,filename]=args;
          const name=typeof filename==='string'?filename:value instanceof NativeAttachmentFile?value.name:'';
          if(composer()&&isPastedTextFile(name)&&value instanceof Blob&&value.size<=jsonLimit){
            const file=value instanceof NativeAttachmentFile&&value.name===name?value:new NativeAttachmentFile([value],name,{type:value.type});
            stageGenerated(file,2,value);
          }
        }catch{}
        return result;
      };
    }
  }catch{}
  w.__ctlRememberJsonFiles=rememberJsonFiles;
  w.__ctlAttachmentDiagnostics=()=>collectJsonCards(true,true).map(file=>{const key=jsonKey(file),local=file.messageId?sentFileBytes.get(sentCacheKey(file)):draftFileBytes.get(file.label),stats=jsonStats.get(key)||regularStats.get(key);return {label:file.label,draft:!file.messageId,bytes:local?.size??stats?.bytes??null,classified:jsonStats.has(key)?'json':regularStats.has(key)?'regular':'unknown',source:local?(syntheticPastes.has(local)?'clipboard':nativeAdopted.get(file.label)===local?'native generated file':'captured file'):null,staged:!file.messageId&&!!stagedFileFor(file.label)};});
  document.addEventListener('click',event=>{
    const remove=event.target?.closest?.('button[aria-label^="Remove " i]');
    if(remove&&draftScope()?.contains(remove)){syncJsonDraft();const name=jsonLabel(remove,true);stagedNativeFiles.delete(name);nativeAdopted.delete(name);draftFileBytes.delete(name);jsonDrafts.delete(name);jsonStats.delete('draft|'+name);regularStats.delete('draft|'+name);}
  },true);
  // Capture native file input changes even when the file picker is mounted in a portal.
  // Never read arbitrary local paths; only File objects supplied by the page's picker/drop/paste.
  document.addEventListener('change',event=>{
    const input=event.target;
    if(input?.matches?.('input[type="file"]')&&(w.__ctlJsonNativeTransfer||event.isTrusted&&composer()))rememberJsonFiles(Array.from(input.files||[]));
  },true);
  const composerTransfer=event=>{
    const scope=draftScope(),editor=composer();if(!scope||!editor)return false;
    return scope.contains(event.target)||event.composedPath?.().includes(editor)||event.type!=='drop'&&scope.contains(document.activeElement);
  };
  for(const type of ['drop','paste','beforeinput'])window.addEventListener(type,event=>{
    if((event.isTrusted||w.__ctlJsonNativeTransfer)&&composerTransfer(event)&&(type!=='beforeinput'||event.inputType==='insertFromPaste')){
      const transfer=event.clipboardData||event.dataTransfer;
      if(type!=='drop')captureJsonPaste(transfer?.getData('text/plain')||event.data||'');
      rememberJsonFiles(Array.from(transfer?.files||[]));schedule();
    }
  },true);
  const jsonAttachment=target=>{
    if(!target?.closest||jsonRemove(target.closest('button'))||target.closest('[data-chatgpt-ctl-local-ui],pre,code,[inert],[hidden]'))return null;
    const surface=target.closest('[data-ctl-json-attachment]');
    return (surface&&jsonCards.get(surface))||jsonCardOf(target);
  };
  // Bind a locally captured preview to the newly observed user turn, never to
  // a historical file with the same name. The exact full file is still read
  // from its native attachment when the inspector opens.
  const snapshotJsonSend=()=>{
    const result=new Map();
    const cards=collectJsonCards(true,true);result.beforeOwners=new Set(cards.filter(file=>file.messageId).map(file=>file.messageId));
    for(const role of document.querySelectorAll('[data-conversation-role="user"],[data-message-author-role="user"]')){const owner=jsonOwner(role);if(owner)result.beforeOwners.add(owner);}
    for(const file of cards){
      if(file.messageId||!uniqueJsonDraft(file.label))continue;
      const key=jsonKey(file),local=draftFileBytes.get(file.label),json=jsonStats.has(key)||isJsonFile(file.label),stats=jsonStats.get(key)||regularStats.get(key);
      const link=draftDriveLinks.get(location.href+'|'+driveName(file.label));if(stats||local||link)result.set(file.label,{local,stats,json,link,draftCard:file.card,draftControl:file.control});
    }
    return result;
  };
  // Attachment controls may be siblings of the message-role element in the
  // native turn wrapper. Resolve the common turn, not just closest(role).
  const fileBelongsToNewUser=(file,fresh)=>{
    const roleSelector='[data-conversation-role="user"],[data-message-author-role="user"]';
    for(let node=file.card||file.control;node&&node!==document.body;node=node.parentElement){
      if(node.matches?.(roleSelector)&&fresh.has(userTurnId(node)))return true;
      if(fresh.has(file.messageId)&&node.matches?.(roleSelector))return true;
      if(node.matches?.('[data-turn-key],[data-chatgpt-search-unit-key],[data-content-search-unit-key],[data-message-id],[data-chatgpt-search-message-ids]')){
        const roles=[...node.querySelectorAll(roleSelector)];
        if(roles.length===1&&fresh.has(userTurnId(roles[0])))return true;
        if(roles.length>1)return false;
      }
    }
    return false;
  };
  const samePasteName=(a,b)=>a===b||isPastedTextFile(a)&&isPastedTextFile(b);
  const cacheSentJson=async(url,initial,snapshot)=>{
    if(!snapshot.size)return;
    const pending=new Map(snapshot);
    const stillSameChat=()=>location.href===url||(!previewChatId(url)&&!!previewChatId(location.href)&&new URL(url).origin===location.origin);
    for(let i=0;i<120&&stillSameChat()&&pending.size;i++){
      await new Promise(resolve=>setTimeout(resolve,150));
      if(!stillSameChat())break;
      syncJsonDraft();
      const newIds=new Set([...userIds()].filter(id=>!initial.has(id)));
      const lastRole=[...document.querySelectorAll('[data-conversation-role="user"],[data-message-author-role="user"]')].at(-1);
      const lastOwner=lastRole&&jsonOwner(lastRole),lastTurn=lastRole&&userTurnId(lastRole);
      const lastFresh=lastRole&&(newIds.has(lastTurn)||lastOwner&&!snapshot.beforeOwners?.has(lastOwner));
      const candidates=collectJsonCards(true,true).filter(file=>file.messageId&&!snapshot.beforeOwners?.has(file.messageId)&&(fileBelongsToNewUser(file,newIds)||lastFresh&&(file.messageId===lastOwner||fileBelongsToNewUser(file,new Set([lastTurn])))));
      for(const [label,entry] of pending){
        let matches=candidates.filter(file=>file.label===label);
        if(matches.length>1){const retained=matches.filter(file=>file.card===entry.draftCard||file.control===entry.draftControl);if(retained.length===1)matches=retained;}
        if(!matches.length&&isPastedTextFile(label)&&[...pending.keys()].filter(isPastedTextFile).length===1)matches=candidates.filter(file=>samePasteName(file.label,label));
        if(matches.length!==1)continue;
        pending.delete(label);
        try{
          let stats=entry.stats,json=entry.json;
          if(!stats&&entry.local){
            const complete=entry.local.size<=jsonLimit;
            const data=await entry.local.slice(0,complete?entry.local.size:jsonPreviewLimit).arrayBuffer();
            try{const text=new TextDecoder('utf-8',{fatal:true}).decode(data,{stream:!complete});
              stats=complete?jsonCounts(text):{bytes:entry.local.size,preview:text.slice(0,jsonPreviewLimit)};
              if(text.includes('\0'))stats={bytes:entry.local.size,preview:'Binary file · open native preview'};
              else if(complete&&jsonContentFormat(text,!isJsonFile(label)))json=true;
            }catch{stats={bytes:entry.local.size,preview:'Binary file · open native preview'};}
          }
          if(stillSameChat()){rememberSentBytes(matches[0],entry.local);if(entry.link)sentFileLinks.set(sentCacheKey(matches[0]),entry.link);if(stats){rememberFilePreview(matches[0],stats,json);schedule();}}
        }catch{}
      }
    }
  };
  // The native send path is also used on a new chat or without output preparation.
  const snapshotNativeSend=()=>{if(replaying||sending||w.__ctlBackendSend)return;resolveNativeDraftFiles();resolvePendingJsonPaste();const snapshot=snapshotJsonSend();if(snapshot.size)void cacheSentJson(location.href,userIds(),snapshot);};
  window.addEventListener('click',event=>{const button=event.target?.closest?.(sendSelector);if(button&&!button.disabled&&button.getAttribute('aria-disabled')!=='true'&&draftScope()?.contains(button)&&!(typeof w.__chatgptCtlPrepareCodeOutputs==='function'&&(theme.drive_share_enabled||previewChatId(location.href))))snapshotNativeSend();},true);
  window.addEventListener('keydown',event=>{if(event.key==='Enter'&&!event.shiftKey&&!event.ctrlKey&&!event.altKey&&!event.metaKey&&!event.isComposing&&composer()?.contains(event.target)&&!(typeof w.__chatgptCtlPrepareCodeOutputs==='function'&&(theme.drive_share_enabled||previewChatId(location.href))))snapshotNativeSend();},true);
  const readJsonAttachment=async(file,url)=>{
    syncJsonDraft();
    if(url!==location.href)throw new Error('Conversation changed');
    if(file.messageId){
      const local=sentFileBytes.get(sentCacheKey(file));if(local)return new TextDecoder('utf-8',{fatal:true}).decode(await local.arrayBuffer());
      await waitForAttachmentMetadata();
      const cached=sentFileBytes.get(sentCacheKey(file));if(cached)return new TextDecoder('utf-8',{fatal:true}).decode(await cached.arrayBuffer());
      if(typeof w.__chatgptCtlReadJsonFile!=='function')throw new Error('JSON attachment reader unavailable');
      return w.__chatgptCtlReadJsonFile({pageUrl:url,messageId:file.messageId,label:file.label});
    }
    const local=await draftFileFor(file);
    if(local.size>jsonLimit)throw new Error('JSON exceeds 8 MiB inspector limit');
    return new TextDecoder('utf-8',{fatal:true}).decode(await local.arrayBuffer());
  };
  let jsonOverlay=null,jsonOpenRevision=0,jsonReadBusy=false;
  const closeJsonOverlay=()=>{jsonOpenRevision++;if(jsonOverlay?.open)jsonOverlay.close();else {jsonOverlay?.remove();jsonOverlay=null;}};
  const openJsonInspector=async (file,fallbackNative=false)=>{
    if(jsonReadBusy)return;
    closeJsonOverlay();
    const revision=jsonOpenRevision,url=location.href,dialog=document.createElement('dialog');dialog.className='ctl-json-overlay';dialog.dataset.chatgptCtlLocalUi='';dialog.setAttribute('aria-label','JSON attachment inspector');
    const header=document.createElement('div');header.className='ctl-json-header';
    const title=document.createElement('strong');title.textContent=file.label;
    const size=document.createElement('span');size.textContent='Reading exact JSON…';
    const close=document.createElement('button');close.type='button';close.textContent='Close';close.onclick=()=>dialog.close();
    const controls=document.createElement('div');controls.className='ctl-json-controls';
    const status=document.createElement('div');status.className='ctl-json-status';
    const host=document.createElement('div');host.className='ctl-json-monaco';
    header.append(title,size,close);dialog.append(header,controls,status,host);document.body.append(dialog);jsonOverlay=dialog;
    let editor,model,raw,decorations=[],disposed=false;
    const cleanup=()=>{if(disposed)return;disposed=true;editor?.dispose();model?.dispose();dialog.remove();if(jsonOverlay===dialog)jsonOverlay=null;};
    dialog.addEventListener('close',cleanup,{once:true});
    try{
      jsonReadBusy=true;
      try{raw=await readJsonAttachment(file,url);}finally{jsonReadBusy=false;}
      if(disposed||location.href!==url||revision!==jsonOpenRevision){cleanup();return;}
      if(new TextEncoder().encode(raw).length>jsonLimit)throw new Error('JSON exceeds 8 MiB inspector limit');
      const format=jsonContentFormat(raw,!isJsonFile(file.label));if(!format)throw new Error('File is not valid JSON or JSONL');
      dialog.showModal();
      const stats=jsonCounts(raw);rememberFilePreview(file,stats,true);size.textContent=jsonSize(stats);schedule();
      w.__ctlLoadMonaco?.();
      const api=w.__ctlMonaco,treeApi=w.__ctlJsonTree;
      if(!api?.editor||!treeApi)throw new Error('Local Monaco bundle unavailable. Use the native preview.');
      const tree=treeApi.parseJsonTree(raw,{lineDelimited:isJsonLinesFile(file.label)});
      if(tree.format==='jsonl')title.textContent=file.label+' · JSONL ('+tree.recordCount+' records)';
      let folded=tree.count>5000?treeApi.jsonFoldSet(tree,2):new Set(),projection;
      try{projection=treeApi.projectJsonTree(tree,folded);}catch{folded=treeApi.jsonFoldSet(tree,1);projection=treeApi.projectJsonTree(tree,folded);}
      model=api.editor.createModel(projection.text,'json');
      editor=api.editor.create(host,{model,theme:'ctl-black',readOnly:true,domReadOnly:true,automaticLayout:true,minimap:{enabled:false},scrollBeyondLastLine:false,wordWrap:'off',fontFamily:theme.font_family||'JetBrainsMono Nerd Font, monospace',fontSize:12,lineHeight:19,lineNumbers:'on',glyphMargin:true,lineDecorationsWidth:72,folding:false,overviewRulerLanes:0,renderLineHighlight:'none',ariaLabel:'JSON tree; click the left size bar to collapse or expand a branch'});
      const button=(label,action)=>{const el=document.createElement('button');el.type='button';el.textContent=label;el.onclick=action;controls.append(el);return el;};
      const apply=next=>{
        try{
          const view=treeApi.projectJsonTree(tree,next);
          folded=next;projection=view;const top=editor.getScrollTop();model.setValue(view.text);editor.setScrollTop(top);paint();
        }catch(error){status.textContent=String(error?.message||error);}
      };
      button('Expand all',()=>apply(new Set()));
      button('Collapse branches',()=>apply(treeApi.jsonFoldSet(tree,1)));
      const insert=button('Insert raw JSON',()=>{
        if(location.href!==url||disposed)return;
        // A modal blocks focus outside itself. Close before inserting the exact
        // projected text through the normal ProseMirror insertion pipeline.
        const text=projection.insertText??projection.text;dialog.close();try{insertExactOutput(text,'');}
        catch(error){console.warn('[ctl JSON insert]',error);showRestoreProgress(String(error?.message||error),0,0,true);}
      });
      const paint=()=>{
        decorations=editor.deltaDecorations(decorations,projection.rows.map(row=>{
          const fraction=row.bytes/Math.max(1,tree.bytes),bin=Math.max(1,Math.min(10,Math.ceil(fraction*10)));
          return {range:new api.Range(row.line,1,row.line,1),options:{
            linesDecorationsClassName:'ctl-json-bar ctl-json-bin-'+bin,
            glyphMarginClassName:row.expandable?(row.collapsed?'ctl-json-folded':'ctl-json-expanded'):undefined,
            glyphMarginHoverMessage:{value:row.bytes.toLocaleString()+' B · '+(fraction*100).toFixed(2)+'%'+(row.expandable?' · click to toggle':'')},
            hoverMessage:{value:row.bytes.toLocaleString()+' original bytes'}
          }};
        }));
        insert.textContent=(tree.format==='jsonl'?'Insert raw JSONL · ':'Insert raw · ')+jsonSize(projection);
        insert.disabled=projection.characters>1000000;
        insert.title=insert.disabled?'Collapse more branches to fit the 1,000,000-character composer limit':'Insert the displayed JSON without a code fence';
        status.textContent=(tree.format==='jsonl'?'Tree shows records as an array; insertion preserves one JSON record per line · ':'')+'Click a left gutter arrow or size bar to fold · Original subtree sizes · Folded values become explicit [collapsed …] strings';
      };
      const toggle=line=>{const row=projection.rows.find(row=>row.line===line&&row.expandable);if(!row)return;const next=new Set(folded);if(next.has(row.id))next.delete(row.id);else next.add(row.id);apply(next);};
      editor.onMouseDown(event=>{const type=event.target.type,types=api.editor.MouseTargetType;if([types.GUTTER_GLYPH_MARGIN,types.GUTTER_LINE_DECORATIONS,types.GUTTER_LINE_NUMBERS].includes(type))toggle(event.target.position?.lineNumber);});
      editor.onKeyDown(event=>{if(event.altKey&&event.keyCode===api.KeyCode.Enter){event.preventDefault();toggle(editor.getPosition()?.lineNumber);}});
      paint();
    }catch(error){if(!disposed&&location.href===url&&revision===jsonOpenRevision){
      if(fallbackNative&&typeof raw==='string'&&String(error?.message||error).includes('File is not valid JSON or JSONL')){
        nonJsonPasted.add(jsonKey(file));rememberFilePreview(file,jsonCounts(raw),false);schedule();if(dialog.open)dialog.close();cleanup();
        jsonReadBusy=true;try{file.control.click();}finally{jsonReadBusy=false;}
        return;
      }
      if(!dialog.open)dialog.showModal();size.textContent=typeof raw==='string'?'File read; inspector unavailable':'File could not be read';status.textContent=String(error?.message||error);host.hidden=true;
    }else cleanup();}
  };
  // Native text is a visible prefix only, never treated as exact file bytes.
  const nativePreviewText=file=>{
    const nodes=[...file.surface.querySelectorAll('pre,[data-testid*="preview"],[data-testid*="file-content"],[class*="line-clamp"],[class*="whitespace-pre"]')];
    for(const node of nodes){if(node.closest('[data-chatgpt-ctl-local-ui]'))continue;const text=node.textContent?.trim();if(text&&text!==file.label)return text.slice(0,jsonPreviewLimit);}
    return '';
  };
  let metadataTask=null,metadataTimer=0;
  const metadataFailures=new Set();
  const waitForAttachmentMetadata=async()=>{if(metadataTask)await metadataTask.catch(()=>{});};
  const scheduleAttachmentMetadata=file=>{
    if(metadataTask||metadataTimer||outputMenuBusy||(outputMenu&&!outputMenu.hidden)||jsonReadBusy||jsonOverlay||sending||typeof w.__chatgptCtlReadSentFileExcerpt!=='function')return;
    const key=sentCacheKey(file),url=location.href;if(metadataFailures.has(key))return;
    const rect=file.surface.getBoundingClientRect();if(rect.bottom<0||rect.top>innerHeight)return;
    metadataTimer=setTimeout(()=>{
      metadataTimer=0;if(url!==location.href||!file.surface.isConnected||outputMenuBusy||(outputMenu&&!outputMenu.hidden)||jsonReadBusy||jsonOverlay||sending||document.visibilityState==='hidden'||jsonStats.has(jsonKey(file))||regularStats.has(jsonKey(file)))return;
      metadataTask=(async()=>{
        try{
          const result=await w.__chatgptCtlReadSentFileExcerpt({pageUrl:url,messageId:file.messageId,label:file.label,mode:'metadata',includeMetadata:true});
          if(location.href!==url)return;
          if(!result||typeof result!=='object')throw new Error('Attachment metadata unavailable');
          if(typeof result.base64==='string'){
            const bytes=Uint8Array.from(atob(result.base64),c=>c.charCodeAt(0));
            if(bytes.length===result.size)rememberSentBytes(file,new NativeAttachmentFile([bytes],file.label));
          }
          if(jsonStats.has(jsonKey(file))||regularStats.has(jsonKey(file)))return;
          rememberFilePreview(file,{bytes:result.size,preview:result.text||nativePreviewText(file)||'Binary file · open native preview',characters:result.characters,words:result.words,lines:result.lines},Boolean(result.format)||isJsonFile(file.label));
        }catch(error){metadataFailures.add(key);console.warn('[ctl attachments] metadata:',String(error));}
        finally{metadataTask=null;schedule();}
      })();
    },900);
  };
  const decorateJsonAttachments=()=>{
    syncJsonDraft();resolveNativeDraftFiles();resolvePendingJsonPaste();
    // Discover native controls independently from our visual card, then apply
    // a single idempotent layout on every render. Recycled native DOM never
    // inherits a different attachment's preview.
    const all=collectJsonCards(true,true),active=new Set(all.map(file=>file.surface));
    for(const surface of document.querySelectorAll('[data-ctl-json-attachment],[data-ctl-regular-attachment]')){
      if(active.has(surface))continue;
      const old=jsonCards.get(surface);
      if(old&&old.control?.isConnected&&old.card?.isConnected&&old.card.contains(old.control)&&jsonLabel(old.control,true)===old.label&&(!old.messageId||jsonOwner(old.control)===old.messageId)){
        // A brief native rerender may temporarily remove the other controls.
        // Keep the known identity only while its independently labelled native
        // control still belongs to this exact surface and message.
        all.push(old);active.add(surface);continue;
      }
      delete surface.dataset.ctlJsonAttachment;delete surface.dataset.ctlRegularAttachment;delete surface.dataset.ctlAttachmentReady;
      if(old?.card)delete old.card.dataset.ctlFileCard;
      if(old?.control)delete old.control.dataset.ctlFilePrimary;
      jsonCards.delete(surface);surface.querySelector(':scope > .ctl-attachment-meta')?.remove();
      for(const child of surface.children)child.classList.remove('ctl-attachment-native-hidden');
      surface.style.removeProperty('--ctl-attachment-language-color');
    }
    for(const file of all){
      const {card,surface,control}=file;
      if(surface.dataset.ctlOutputAttachment)continue;
      const key=jsonKey(file);
      if(file.messageId&&isPastedTextFile(file.label)&&!jsonStats.has(key)&&!regularStats.has(key)&&all.filter(other=>other.messageId===file.messageId&&isPastedTextFile(other.label)).length===1){
        const prefix=file.messageId+'|',aliases=[...jsonStats.keys(),...regularStats.keys()].filter(k=>k.startsWith(prefix)&&isPastedTextFile(k.slice(prefix.length)));
        if(aliases.length===1){const alias=aliases[0],classified=jsonStats.has(alias);rememberFilePreview(file,jsonStats.get(alias)||regularStats.get(alias),classified);}
      }
      const json=isJsonFile(file.label)||jsonStats.has(key);
      const old=jsonCards.get(surface);
      if(old?.control&&old.control!==control)delete old.control.dataset.ctlFilePrimary;
      jsonCards.set(surface,file);card.dataset.ctlFileCard='true';
      if(json){surface.dataset.ctlJsonAttachment='true';delete surface.dataset.ctlRegularAttachment;}
      else {surface.dataset.ctlRegularAttachment='true';delete surface.dataset.ctlJsonAttachment;}
      surface.style.setProperty('--ctl-attachment-language-color',json?'#b78cff':'#a0a0a0');
      if(control!==surface&&surface.contains(control))control.dataset.ctlFilePrimary='true';
      const busy=!!surface.querySelector('[role="progressbar"],[aria-busy="true"],[role="alert"]');
      surface.dataset.ctlAttachmentReady=String(!busy);
      for(const child of surface.children){
        const preserve=child.matches('button,a,[role="button"],[role="link"],.ctl-attachment-meta,[role="progressbar"],[role="alert"]')||child.querySelector('button,a,[role="button"],[role="link"],[role="progressbar"],[role="alert"]');
        child.classList.toggle('ctl-attachment-native-hidden',!busy&&!preserve);
      }
      let meta=surface.querySelector(':scope > .ctl-attachment-meta');
      if(!meta){meta=document.createElement('span');meta.className='ctl-attachment-meta';meta.dataset.chatgptCtlLocalUi='';surface.append(meta);}
      const stats=jsonStats.get(key)||regularStats.get(key),local=file.messageId?sentFileBytes.get(sentCacheKey(file)):draftFileBytes.get(file.label);
      const sizes=stats?jsonSize(stats):local?local.size.toLocaleString()+' B':metadataFailures.has(sentCacheKey(file))?'Size unavailable · retry via menu':file.messageId?'Reading file size…':pendingJsonPaste||stagedFileFor(file.label)?'Capturing pasted file…':'File bytes not captured · click to inspect';
      const preview=stats?.preview??(local?'Reading file…':nativePreviewText(file)|| (json?'Click to inspect and load preview':'Open native preview · right-click for head/tail'));
      const signature=JSON.stringify([file.label,sizes,preview,json]);
      if(meta.dataset.key!==signature){
        meta.dataset.key=signature;meta.replaceChildren();
        const title=document.createElement('span');title.className='ctl-attachment-time';title.textContent=file.label;title.title=file.label;
        const size=document.createElement('span');size.className='ctl-attachment-size';size.textContent=sizes;
        const body=document.createElement('span');body.className='ctl-attachment-command';body.textContent=preview;
        meta.append(title,size,body);
      }
      meta.style.visibility=busy?'hidden':'visible';
      for(const remove of card.querySelectorAll('button[aria-label^="Remove " i]'))remove.classList.add('ctl-attachment-remove');
      if(!busy&&!stats&&!local&&file.messageId)scheduleAttachmentMetadata(file);
    }
  };
  window.addEventListener('click',event=>{
    if(jsonReadBusy||w.__ctlNativeFileRetrieval||event.altKey||event.ctrlKey||event.metaKey||jsonRemove(event.target?.closest?.('button')))return;
    const known=jsonAttachment(event.target),possible=known?null:(jsonCardOf(event.target,true,true)||jsonCards.get(event.target?.closest?.('[data-ctl-regular-attachment]')));
    const probe=possible&&isPastedTextFile(possible.label)&&!nonJsonPasted.has(jsonKey(possible))&&!regularStats.has(jsonKey(possible))?possible:null;
    const file=known||probe;if(!file||file.surface?.dataset.ctlAttachmentReady==='false')return;
    event.preventDefault();event.stopImmediatePropagation();void openJsonInspector(file,!!probe);
  },true);
  let outputMenu=null,outputMenuRevision=0,outputMenuBusy=false;
  const hideOutputMenu=()=>{outputMenuRevision++;if(outputMenu)outputMenu.hidden=true;};
  const showOutputMenu=(event,info)=>{
    hideOutputMenu();
    if(!outputMenu){outputMenu=document.createElement('div');outputMenu.id='ctl-output-context-menu';outputMenu.dataset.chatgptCtlLocalUi='';outputMenu.setAttribute('role','menu');document.body.append(outputMenu);}
    const runId=info.run.runId,stream=info.stream,url=location.href,revision=outputMenuRevision;
    const current=()=>revision===outputMenuRevision&&url===location.href;
    let actionPending=false;
    outputMenu.replaceChildren();
    const counts=document.createElement('div');counts.className='ctl-output-context-count';
    for(const channel of ['stdout','stderr']){
      const label=document.createElement('div');label.className='ctl-output-context-stream';label.dataset.stream=channel;
      const render=stats=>{label.textContent=channel+' '+(stats?'['+stats.characters+'C '+stats.words+'W '+stats.lines+'L]':'[size unavailable]')+(info.run[channel]?.truncated?' (capture truncated)':'');};
      const cached=outputStatsCache.get(outputStatsKey(runId,channel));
      if(cached)render(cached);else{
        label.textContent=channel+' [counting…]';
        void loadOutputStats(runId,channel).then(stats=>{if(current())render(stats);});
      }
      counts.append(label);
    }
    outputMenu.append(counts);
    const actions=[
      ['Copy exact output','copy',stream],
      ['Insert raw stdout','plain','stdout'],
      ['Insert raw stderr','plain','stderr'],
      ['Insert WCC output (full run)','plain','wcc'],
      ['Insert head (8 KiB) as raw text','head',stream],
      ['Insert tail (8 KiB) as raw text','tail',stream],
      ['Insert attachment as Bash','bash',stream],
      ['Insert attachment as SQL','sql',stream],
      ['Insert attachment as Python','python',stream],
    ];
    if(typeof w.__chatgptCtlShareCodeOutput==='function')actions.push(['Copy Google Drive link','drive-copy',stream],['Insert Google Drive link','drive-insert',stream]);
    for(const [name,mode,channel] of actions){
      const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');button.textContent=name;outputMenu.append(button);
      button.addEventListener('click',async e=>{
        e.preventDefault();e.stopPropagation();
        if(actionPending||!current())return;actionPending=true;button.disabled=true;button.textContent='Reading exact output…';
        try{
          if(mode.startsWith('drive-')){
            button.textContent='Creating Drive link…';
            const result=await w.__chatgptCtlShareCodeOutput(runId,channel);
            if(!current())return;
            if(mode==='drive-copy')await navigator.clipboard.writeText(result.url);
            else insertExactOutput(result.name+': '+result.url,'');
            hideOutputMenu();return;
          }
          const text=await exactOutput(runId,channel);
          if(!current())return;
          if(mode==='copy')await navigator.clipboard.writeText(text);
          else if(mode==='head'||mode==='tail'){const bytes=new TextEncoder().encode(text),part=mode==='head'?bytes.slice(0,8192):bytes.slice(-8192);insertExactOutput(decodeFileExcerpt(part,mode,bytes.length>8192),'');}
          else if(text||mode!=='plain')insertExactOutput(text,mode==='plain'?'':mode);
          if(current())hideOutputMenu();
        }catch(error){if(current()){button.textContent=String(error?.message||error).slice(0,190);console.error('[ctl output menu]',error);}}
        finally{actionPending=false;button.disabled=false;}
      });
    }
    outputMenu.hidden=false;
    const rect=outputMenu.getBoundingClientRect();
    outputMenu.style.left=Math.max(6,Math.min(event.clientX,innerWidth-rect.width-6))+'px';
    outputMenu.style.top=Math.max(6,Math.min(event.clientY,innerHeight-rect.height-6))+'px';
  };
  // Sent attachments are not composer cards. Use the actual message-owned
  // controls, leaving ordinary text, URLs and native menus untouched.
  const sentAttachment=target=>{
    const card=jsonCardOf(target,true,true);if(card?.messageId)return card;
    if(!target?.closest||target.closest('[data-chatgpt-ctl-local-ui],pre,code,[inert],[hidden]'))return null;
    const control=target.closest('button[aria-label],a[href],[role="link"],[data-testid*="file"][role="button"]')||
      target.closest('[data-testid*="attachment"],[data-testid*="file"]')?.querySelector('button[aria-label],a[href],[role="link"]');
    if(!control||draftScope()?.contains(control))return null;
    let messageId='';
    for(let node=control;node&&!messageId;node=node.parentElement){
      const raw=node.getAttribute('data-chatgpt-search-message-ids')||node.getAttribute('data-dil-message-id')||node.getAttribute('data-dil-source-message-id')||node.getAttribute('data-chatgpt-selection-message-id')||node.getAttribute('data-message-id')||'';
      messageId=raw.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0]||'';
    }
    const label=attachmentLabel(control);
    const aria=control.getAttribute('aria-label')||'';
    const explicit=/^(?:Open\s+(?:preview of|Download|file|attachment)|Preview|Download)\s+/i.test(aria)||control.hasAttribute('download')||/file|attachment|resource/i.test(control.getAttribute('data-testid')||'');
    if(!messageId||!label||(!explicit&&!filePattern.test(label)&&!isJsonFile(label))||/^(?:file|download|preview)$/i.test(label))return null;
    return {control,messageId,label};
  };
  const excerptLimit=8192;
  const decodeFileExcerpt=(data,mode,truncated)=>{
    let bytes=new Uint8Array(data);
    if(mode==='tail'&&truncated){let start=0;while(start<bytes.length&&(bytes[start]&0xc0)===0x80)start++;bytes=bytes.subarray(start);}
    const text=new TextDecoder('utf-8',{fatal:true}).decode(bytes,{stream:mode==='head'&&truncated});
    if(text.includes('\0'))throw new Error('Binary file: raw text excerpt is unavailable');
    return text;
  };
    const draftFileFor=async file=>{
    syncJsonDraft();resolveNativeDraftFiles();resolvePendingJsonPaste();
    if(!uniqueJsonDraft(file.label))throw new Error('Draft attachment is ambiguous or has been removed.');
    let local=draftFileBytes.get(file.label)||jsonDrafts.get(file.label);
    if(local)return local;
    // A native file input can still contain the original File after the
    // watcher was installed. Only inspect inputs inside the current composer.
    const inputs=[...(draftScope()?.querySelectorAll('input[type="file"]')||[])];
    const matches=inputs.flatMap(input=>Array.from(input.files||[])).filter(value=>value.name===file.label);
    if(matches.length===1){rememberJsonFiles(matches,true);local=draftFileBytes.get(file.label);if(local)return local;}
    // An explicit native blob download on this very card is another exact
    // byte source, not a reconstruction from the truncated card preview.
    const url=location.href,card=collectJsonCards(true,true).find(value=>!value.messageId&&value.label===file.label);
    const links=[...(card?.card?.querySelectorAll('a[download][href^="blob:"]')||[])].filter(link=>link.getAttribute('download')===file.label);
    if(links.length===1){
      const response=await fetch(links[0].href);if(!response.ok)throw new Error('Native draft download failed');
      const blob=await response.blob();if(location.href!==url||!uniqueJsonDraft(file.label))throw new Error('Draft attachment changed');
      local=new NativeAttachmentFile([blob],file.label,{type:blob.type});rememberJsonFiles([local],true);return local;
    }
    throw new Error('Original draft bytes were not captured. Remove this attachment and paste or attach the original again. No message needs to be sent.');
  };
  const readFileExcerpt=async(file,url,mode)=>{
    const captured=file.messageId?sentFileBytes.get(sentCacheKey(file)):null;
    if(captured){const start=mode==='tail'?Math.max(0,captured.size-excerptLimit):0;return decodeFileExcerpt(await captured.slice(start,mode==='head'?excerptLimit:captured.size).arrayBuffer(),mode,captured.size>excerptLimit);}
    if(file.messageId){
      await waitForAttachmentMetadata();
      const cached=sentFileBytes.get(sentCacheKey(file));if(cached){const start=mode==='tail'?Math.max(0,cached.size-excerptLimit):0;return decodeFileExcerpt(await cached.slice(start,mode==='head'?excerptLimit:cached.size).arrayBuffer(),mode,cached.size>excerptLimit);}
      if(typeof w.__chatgptCtlReadSentFileExcerpt!=='function')throw new Error('Sent file reader unavailable');
      const result=await w.__chatgptCtlReadSentFileExcerpt({pageUrl:url,messageId:file.messageId,label:file.label,mode,includeMetadata:true});
      if(typeof result==='string')return result;
      if(location.href===url&&mode==='head'&&!jsonStats.has(jsonKey(file))){
        metadataFailures.delete(sentCacheKey(file));
        const full=new TextEncoder().encode(result.text).length===result.size;
        rememberFilePreview(file,full?jsonCounts(result.text):{bytes:result.size,preview:result.text.slice(0,jsonPreviewLimit)},full&&validPastedJson(result.text));schedule();
      }
      return result.text;
    }
    const local=await draftFileFor(file),start=mode==='tail'?Math.max(0,local.size-excerptLimit):0;
    return decodeFileExcerpt(await local.slice(start,mode==='head'?excerptLimit:local.size).arrayBuffer(),mode,local.size>excerptLimit);
  };
  const shareFileAttachment=async(file,url)=>{
    if(file.messageId){
      await waitForAttachmentMetadata();
      const cached=sentFileLinks.get(sentCacheKey(file));
      if(cached?.url&&cached.expiresAt&&new Date(cached.expiresAt).getTime()>Date.now()+1000)return cached;
      const local=sentFileBytes.get(sentCacheKey(file));
      if(local&&typeof w.__chatgptCtlShareCapturedSentFile==='function'){
        const data=new Uint8Array(await local.arrayBuffer());let binary='';for(let i=0;i<data.length;i+=8192)binary+=String.fromCharCode(...data.subarray(i,i+8192));
        if(location.href!==url)throw new Error('Conversation changed');
        const result=await w.__chatgptCtlShareCapturedSentFile({pageUrl:url,messageId:file.messageId,label:file.label,data:btoa(binary)});
        sentFileLinks.set(sentCacheKey(file),result);return result;
      }
      if(typeof w.__chatgptCtlShareSentFile!=='function')throw new Error('Google Drive sharing is disabled');
      return w.__chatgptCtlShareSentFile({pageUrl:url,messageId:file.messageId,label:file.label});
    }
    if(typeof w.__chatgptCtlDriveDraftLinks!=='function')throw new Error('Google Drive sharing is disabled');
    if(!uniqueJsonDraft(file.label))throw new Error('Draft attachment is ambiguous');
    const resolve=async()=>{await Promise.all([...driveCaptures].filter(job=>job.url===url&&job.name===file.label).map(job=>job.pending));if(location.href!==url)throw new Error('Conversation changed');const result=await w.__chatgptCtlDriveDraftLinks({pageUrl:url,names:[file.label]});return result.links?.find(link=>link.name===file.label);};
    let result=await resolve();
    if(!result){captureDriveFiles([await draftFileFor(file)],true);result=await resolve();}
    if(!result)throw new Error('Drive link unavailable; check gshare configuration');
    return result;
  };
  const showSentFileMenu=(event,file)=>{
    hideOutputMenu();
    if(!outputMenu){outputMenu=document.createElement('div');outputMenu.id='ctl-output-context-menu';outputMenu.dataset.chatgptCtlLocalUi='';outputMenu.setAttribute('role','menu');document.body.append(outputMenu);}
    const url=location.href,revision=outputMenuRevision;
    const current=()=>url===location.href&&revision===outputMenuRevision;
    outputMenu.replaceChildren();
    const label=document.createElement('div');label.className='ctl-output-context-count';const stats=jsonStats.get(jsonKey(file))||regularStats.get(jsonKey(file));label.textContent=file.label+(stats?' · '+jsonSize(stats):'');outputMenu.append(label);
    let pending=false;
    if(isJsonCandidate(file.label)||file.messageId||draftFileBytes.has(file.label)){
      const inspect=document.createElement('button');inspect.type='button';inspect.setAttribute('role','menuitem');inspect.textContent=!isJsonFile(file.label)&&!jsonStats.has(jsonKey(file))?'Inspect as JSON':'Inspect JSON tree';inspect.onclick=()=>{hideOutputMenu();void openJsonInspector(file);};outputMenu.append(inspect);
    }
    const actions=[['Insert head (8 KiB) as raw text','head'],['Insert tail (8 KiB) as raw text','tail']];
    if(typeof w.__chatgptCtlShareSentFile==='function'||typeof w.__chatgptCtlDriveDraftLinks==='function')actions.push(['Copy Google Drive link','drive-copy'],['Insert Google Drive link','drive-insert']);
    for(const [title,mode] of actions){
      const button=document.createElement('button');button.type='button';button.setAttribute('role','menuitem');button.textContent=title;outputMenu.append(button);
      button.addEventListener('click',async e=>{
        e.preventDefault();e.stopPropagation();if(pending||!current())return;pending=true;outputMenuBusy=true;button.disabled=true;button.textContent=mode.startsWith('drive-')?'Retrieving file and creating Drive link…':'Reading raw '+mode+'…';
        try{
          if(mode.startsWith('drive-')){
            const result=await shareFileAttachment(file,url);if(!current())return;
            if(mode==='drive-copy')await navigator.clipboard.writeText(result.url);else insertExactOutput(file.label+': '+result.url,'');
          }else{
            const text=await readFileExcerpt(file,url,mode);if(!current())return;insertExactOutput(text,'');
          }
          hideOutputMenu();
        }catch(error){if(current())button.textContent=String(error?.message||error).slice(0,190);}
        finally{pending=false;outputMenuBusy=false;button.disabled=false;}
      });
    }
    outputMenu.hidden=false;const rect=outputMenu.getBoundingClientRect();
    outputMenu.style.left=Math.max(6,Math.min(event.clientX,innerWidth-rect.width-6))+'px';outputMenu.style.top=Math.max(6,Math.min(event.clientY,innerHeight-rect.height-6))+'px';
  };
  window.addEventListener('contextmenu',event=>{
    const surface=event.target?.closest?.('[data-ctl-output-attachment="true"]');
    const possible=jsonRemove(event.target?.closest?.('button'))?null:jsonCardOf(event.target,true);
    const json=jsonAttachment(event.target)||(possible?.messageId&&isPastedTextFile(possible.label)?possible:null);
    const general=jsonRemove(event.target?.closest?.('button'))?null:(jsonCardOf(event.target,true,true)||jsonCards.get(event.target?.closest?.('[data-ctl-json-attachment],[data-ctl-regular-attachment]')));
    const sent=sentAttachment(event.target);
    if(json){event.preventDefault();event.stopImmediatePropagation();showSentFileMenu(event,json);return;}
    if(surface&&surface.dataset.ctlAttachmentReady!=='true')return;
    const button=surface?[...surface.querySelectorAll('button[aria-label]')].find(el=>attachmentInfo(el)&&!attachmentInfo(el).remove):sent?.control;
    const info=button&&attachmentInfo(button);
    if(!info&&!sent&&!general)return;
    event.preventDefault();event.stopImmediatePropagation();
    if(info)showOutputMenu(event,info);else showSentFileMenu(event,general||sent);
  },true);
  window.addEventListener('pointerdown',event=>{if(!outputMenuBusy&&outputMenu&&!outputMenu.contains(event.target))hideOutputMenu();},true);
  window.addEventListener('keydown',event=>{if(event.key==='Escape'&&!outputMenuBusy)hideOutputMenu();},true);
  window.addEventListener('scroll',event=>{if(!outputMenuBusy&&!(event.target instanceof Node&&outputMenu?.contains(event.target)))hideOutputMenu();},true);
  function decorateAttachments(){
    const seen=new Set();
    for(const button of document.querySelectorAll('button[aria-label*="run_"][aria-label$=".txt"]')){
      const info=attachmentInfo(button);if(!info)continue;
      const card=button.closest('.group\\/composer-attachment')||button.parentElement;
      const surface=card?.querySelector('span.composer-attachment-surface')||card;
      if(!surface||seen.has(surface))continue;seen.add(surface);
      card.dataset.ctlFileCard='true';surface.dataset.ctlOutputAttachment='true';delete surface.dataset.ctlRegularAttachment;delete surface.dataset.ctlJsonAttachment;
      const {run,stream}=info;
      surface.dataset.ctlOutputStream=stream;
      const languageColor = ({bash:theme.bash_border ?? '#56d48b',sql:theme.sql_border ?? '#b78cff',python:theme.python_border ?? '#e5c34b'})[run.language] ?? theme.other_border ?? '#666666';
      surface.style.setProperty('--ctl-attachment-language-color',languageColor);
      const busy=!!surface.querySelector('[role="progressbar"],[aria-busy="true"],[role="alert"]');
      surface.dataset.ctlAttachmentReady=String(!busy);
      for(const child of surface.children){
        const preserve=child.matches('button,.ctl-attachment-meta,[role="progressbar"],[role="alert"]')||child.querySelector('button,[role="progressbar"],[role="alert"]');
        child.classList.toggle('ctl-attachment-native-hidden',!busy&&!preserve);
      }
      let meta=surface.querySelector(':scope > .ctl-attachment-meta');
      if(!meta){meta=document.createElement('span');meta.className='ctl-attachment-meta';meta.dataset.chatgptCtlLocalUi='';surface.append(meta);}
      const command=String(run.commandPreview||run.code||'Command unavailable');
      const stamp=formatClock(new Date(run.finishedAt));const exit=run.exitCode;
      loadOutputStats(run.runId,stream);
      const stats=outputStatsCache.get(outputStatsKey(run.runId,stream));
      const sizes=stats?(stats.characters+'C '+stats.lines+'L '+stats.words+'W'):'…C …L …W';
      const key=JSON.stringify([stream,stamp,exit,command,sizes]);
      if(meta.dataset.key!==key){meta.dataset.key=key;meta.replaceChildren();const line=document.createElement('span');line.className='ctl-attachment-time';line.append(document.createTextNode(stamp+' · '));const status=document.createElement('span');status.textContent=`[${exit??'?'}]`;status.style.color=exit==null?'#aaa':exit===0?'#56d48b':'#ff9b9b';line.append(status);const preview=document.createElement('span');preview.className='ctl-attachment-command';preview.textContent=command;const size=document.createElement('span');size.className='ctl-attachment-size';size.textContent=sizes;meta.append(line,size,preview);}
      meta.style.visibility=busy?'hidden':'visible';
      for(const remove of card.querySelectorAll('button[aria-label^="Remove "]'))remove.classList.add('ctl-attachment-remove');
    }
  }
  window.addEventListener("wheel",event=>{const surface=event.target?.closest?.(':is([data-ctl-output-attachment],[data-ctl-json-attachment],[data-ctl-regular-attachment])[data-ctl-attachment-ready="true"]');const preview=surface?.querySelector(".ctl-attachment-command");if(!preview||preview.scrollHeight<=preview.clientHeight||event.ctrlKey)return;const delta=event.deltaY*(event.deltaMode===1?16:event.deltaMode===2?preview.clientHeight:1);if(!delta)return;event.preventDefault();event.stopPropagation();preview.scrollTop+=delta;},{capture:true,passive:false});
  window.addEventListener('click',event=>{const button=event.target?.closest?.('button[aria-label]');if(!button)return;const info=attachmentInfo(button);if(!info)return;if(info.remove){if(!draftBusy&&!sending&&draftScope()?.contains(button)){saveSelection(info.run.runId,info.stream==='output'?'both':info.stream,false,null);scheduleDraft();}return;}
    if(theme.open_previews!==false&&(event.altKey||event.ctrlKey))return;event.preventDefault();event.stopImmediatePropagation();void jumpOutput(info.run,info.stream);
  },true);
  window.addEventListener('keydown',event=>{if(theme.open_previews!==false||event.key!=='Enter'||!event.altKey)return;const button=event.target?.closest?.('button[aria-label]');if(button&&attachmentInfo(button)){event.preventDefault();event.stopImmediatePropagation();}},true);
  // ANSI SGR interpreter; styles are represented by DOM spans, never innerHTML.
  // The pending escape buffer permits sequences split across process chunks.
  const ansiColors = ['#1b1b1b','#cc5555','#56d48b','#d5ba62','#6c9fff','#b78cff','#69ccd3','#dadada'];
  const appendAnsi = (state, chunk) => {
    const pre = state.pre;
    const fragment = document.createDocumentFragment();
    const wasBottom = pre.scrollTop + pre.clientHeight >= pre.scrollHeight - 24;
    const input = state.pending + chunk;
    state.pending = '';
    let i = 0;
    const add = (value) => {
      if (!value) return;
      const span = document.createElement('span');
      span.textContent = value;
      if (state.fg) span.style.color = state.fg;
      if (state.bg) span.style.backgroundColor = state.bg;
      if (state.bold) span.style.fontWeight = 'bold';
      fragment.appendChild(span);
    };
    while (i < input.length) {
      const escapeAt = input.indexOf('\x1b', i);
      if (escapeAt < 0) { add(input.slice(i)); break; }
      add(input.slice(i, escapeAt));
      const tail = input.slice(escapeAt);
      if (tail.length < 2) { state.pending = tail; break; }
      if (tail[1] !== '[') { i = escapeAt + 2; continue; }
      const sgr = /^\x1b\[([0-9;]*)m/.exec(tail);
      if (!sgr) {
        if (/^\x1b\[[0-9;]*$/.test(tail)) { state.pending = tail.slice(0, 64); break; }
        i = escapeAt + 1; continue;
      }
      const nums = (sgr[1] || '0').split(';').map(Number);
      for (let j = 0; j < nums.length; j++) {
        const n = nums[j];
        if (n === 0) { state.fg = null; state.bg = null; state.bold = false; }
        else if (n === 1) state.bold = true;
        else if (n === 22) state.bold = false;
        else if (n === 39) state.fg = null;
        else if (n === 49) state.bg = null;
        else if (n >= 30 && n <= 37) state.fg = ansiColors[n - 30];
        else if (n >= 90 && n <= 97) state.fg = ansiColors[n - 90];
        else if (n >= 40 && n <= 47) state.bg = ansiColors[n - 40];
        else if (n >= 100 && n <= 107) state.bg = ansiColors[n - 100];
        else if ((n === 38 || n === 48) && nums[j + 1] === 2 && j + 4 < nums.length) {
          const rgb = nums.slice(j + 2, j + 5).map(x => Math.max(0, Math.min(255, x)));
          const color = `rgb(${rgb.join(',')})`;
          if (n === 38) state.fg = color; else state.bg = color;
          j += 4;
        } else if ((n === 38 || n === 48) && nums[j + 1] === 5 && j + 2 < nums.length) {
          const x = Math.max(0, Math.min(255, nums[j + 2]));
          const levels = [0, 95, 135, 175, 215, 255];
          const color = x < 16 ? ansiColors[x % 8] : x < 232
            ? `rgb(${[Math.floor((x-16)/36),Math.floor(((x-16)%36)/6),(x-16)%6].map(v=>levels[v]).join(',')})`
            : `rgb(${Array(3).fill(8+(x-232)*10).join(',')})`;
          if (n === 38) state.fg = color; else state.bg = color;
          j += 2;
        }
      }
      i = escapeAt + sgr[0].length;
    }
    pre.append(fragment);
    if (wasBottom) pre.scrollTop = pre.scrollHeight;
  };
  w.__chatgptCtlCodeRunnerChunk = (id, stream, chunk) => {
    const run = activeRuns.get(id);
    if (!run || (stream !== 'stdout' && stream !== 'stderr')) return;
    const state = run[stream];
    const text = String(chunk);
    state.raw += text;
    state.pendingRender=(state.pendingRender||'')+text;
    if(!state.renderTimer)state.renderTimer=setTimeout(()=>{state.renderTimer=null;const chunk=state.pendingRender;state.pendingRender='';state.count.textContent=counters(state.raw.replace(/\x1b\[[0-9;]*m/g,''));appendAnsi(state,chunk);},100);
  };
  w.__ctlCodeDriveLink=(runId,link)=>{const entry=runViews.get(runId);if(!entry?.driveLink||!link?.url)return;entry.driveLink.href=link.url;entry.driveLink.hidden=false;entry.driveLink.title=link.expiresAt?'Expires '+new Date(link.expiresAt).toLocaleString():link.url;};
  const makeStreamPanel = (root, restored = false) => {
    let history = histories.get(root);
    if (!history || !history.host.isConnected) {
      const host = document.createElement('div'); host.className = 'ctl-run-history'; host.dataset.chatgptCtlLocalUi="";
      const nav = document.createElement('div'); nav.className = 'ctl-run-history-nav'; nav.setAttribute('role','tablist');
      host.append(nav); root.append(host);
      history = {host,nav,items:[]}; histories.set(root,history);
    }
    const historyTab = document.createElement('button'); historyTab.type='button'; historyTab.setAttribute('role','tab');
    historyTab.textContent = new Date().toLocaleString();
    history.nav.append(historyTab);
    const panel = document.createElement('details');
    panel.open = true;
    panel.className = 'chatgpt-ctl-stream';
    const summary = document.createElement('summary');
    summary.textContent = 'Live output · running';
    panel.appendChild(summary);
    const tabs = document.createElement('div');
    tabs.className = 'stream-tabs';
    panel.appendChild(tabs);
    const include = document.createElement('button'); include.type='button'; include.className='stream-tab'; include.textContent='Put run'; include.disabled=true;
    tabs.append(include); panel.ctlIncludeButton=include;
    const copyOutput=document.createElement('button');copyOutput.type='button';copyOutput.className='stream-tab';copyOutput.textContent='⧉';copyOutput.title='Copy exact selected stdout/stderr';copyOutput.setAttribute('aria-label','Copy selected output');tabs.append(copyOutput);
    const driveButton=document.createElement('button');driveButton.type='button';driveButton.className='stream-tab';driveButton.textContent='Drive link';driveButton.disabled=true;driveButton.title='Copy a temporary Google Drive link for this run';
    const driveLink=document.createElement('a');driveLink.hidden=true;driveLink.textContent='Open Drive file';driveLink.target='_blank';driveLink.rel='noopener noreferrer';
    if(typeof w.__chatgptCtlShareCodeOutput==='function')tabs.append(driveButton,driveLink);
    const states = {};
    const selectTab = (name) => {
      for (const stream of ['stdout', 'stderr']) {
        states[stream].pre.hidden = stream !== name;
        states[stream].tab.setAttribute('aria-selected', String(stream === name));
      }
    };
    for (const stream of ['stdout', 'stderr']) {
      const tab = document.createElement('button');
      tab.type = 'button';
      tab.className = 'stream-tab';
      tab.dataset.stream = stream;
      tab.setAttribute('role', 'tab');
      const title = document.createElement('span');
      title.textContent = stream + ' ';
      const count = document.createElement('span');
      count.className = 'stream-tab-count';
      count.textContent = '0 L 0 W';
      tab.append(title, count);
      tabs.appendChild(tab);
      const share = document.createElement('button');
      share.type = 'button';
      share.className = 'stream-share';
      share.dataset.stream = stream;
      // The share icon also provides an accessible toggle state for keyboard users.
      const shareSvg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      shareSvg.setAttribute('viewBox', '0 0 24 24');
      shareSvg.setAttribute('aria-hidden', 'true');
      const sharePath = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      sharePath.setAttribute('d', 'M18 8a3 3 0 1 0-2.85-4 3 3 0 0 0 .11 1L8.7 8.8a3 3 0 1 0 0 6.4l6.55 3.8A3 3 0 1 0 16.3 17l-6.55-3.8a3 3 0 0 0 0-2.4L16.3 7A3 3 0 0 0 18 8Z');
      shareSvg.appendChild(sharePath);
      share.appendChild(shareSvg);
      tabs.appendChild(share);
      setShareSelected(share, false, stream);
      share.disabled=true;
      const pre = document.createElement('pre');
      pre.setAttribute('role', 'tabpanel');
      if (stream === 'stderr') pre.className = 'stream-stderr';
      panel.appendChild(pre);
      states[stream] = { pre, tab, count, share, raw: '', pending: '', fg: null, bg: null, bold: false };
      tab.addEventListener('click', () => selectTab(stream));
    }
    selectTab('stdout');
    history.host.append(panel); panel.ctlHistoryTab = historyTab;
    const entry = {root,panel,summary,historyTab,include,driveButton,driveLink,...states}; history.items.push(entry);
    driveButton.addEventListener('click',async e=>{e.preventDefault();e.stopPropagation();if(!entry.runId||driveButton.disabled)return;const url=location.href;driveButton.disabled=true;driveButton.textContent='Sharing…';try{const result=await w.__chatgptCtlShareCodeOutput(entry.runId,'output');if(url!==location.href)return;await navigator.clipboard.writeText(result.url);driveButton.textContent='Copied ✓';driveButton.title=result.url;driveLink.href=result.url;driveLink.hidden=false;}catch(error){driveButton.textContent='Drive link';driveButton.title=String(error);}finally{driveButton.disabled=false;}});
    copyOutput.addEventListener('click',async e=>{e.preventDefault();e.stopPropagation();const stream=states.stderr.pre.hidden?'stdout':'stderr';try{const text=entry.runId&&!activeRuns.has(entry.runId)?await exactOutput(entry.runId,stream):states[stream].raw;await navigator.clipboard.writeText(text);copyOutput.textContent='✓';setTimeout(()=>{if(copyOutput.isConnected)copyOutput.textContent='⧉';},900);}catch(error){copyOutput.title=String(error);console.error('[ctl copy output]',error);}});
    const activate = () => {const old=history.active;if(old&&old!==entry){old.panel.hidden=true;old.historyTab.setAttribute('aria-selected','false');}history.active=entry;entry.panel.hidden=false;entry.historyTab.setAttribute('aria-selected','true');};
    entry.reveal=()=>{history.manual=true;activate();panel.open=true;entry.requestPreview?.();};
    historyTab.addEventListener('click',entry.reveal);
    panel.addEventListener('toggle',()=>{if(panel.open)entry.requestPreview?.();});
    for(const stream of ['stdout','stderr']) states[stream].tab.addEventListener('click',()=>entry.requestPreview?.());
    if(!restored){history.manual=true;activate();} else if(!history.manual) activate(); else {panel.hidden=true;historyTab.setAttribute('aria-selected','false');}
    return entry;
  };
  const bindRunSelection = (runId, live, stdout, stderr) => {
    live.include.disabled=false;if(live.driveButton)live.driveButton.disabled=false;
    for (const stream of ['stdout','stderr']) {
      const button=live[stream].share;
      button.disabled=false;
      setShareSelected(button,stream==='stdout'?stdout:stderr,stream);
      bindShare(runId,stream,button);
    }
    live.include.addEventListener('click',event=>{
      event.preventDefault(); event.stopPropagation();
      const selected=!(shareSelected(live.stdout.share)||shareSelected(live.stderr.share));
      for(const stream of ['stdout','stderr']) setShareSelected(live[stream].share,selected,stream);

      saveSelection(runId,'both',selected,null);
    });
  };
  const activeRoots = () => Array.from(document.querySelectorAll('[data-code-block="true"], [data-ctl-fallback-code-root]')).filter(root=>{ const owner=root.closest('[data-chatgpt-conversation-selection-target]'); const id=location.pathname.match(/\/(?:c|local)\/([0-9a-f-]{36})/i)?.[1]; return root.getClientRects().length && (!owner || owner.getAttribute('data-chatgpt-conversation-selection-target')===id || (owner.getAttribute('data-chatgpt-conversation-selection-target')||'').startsWith('local-chatgpt:')) && !root.closest('[inert], [data-app-shell-active-page="false"]'); });
  // React can replace a code block or its toolbar while the watcher is running.
  // Keep the original live view and stream buffers, but bind them to the new DOM.
  const reconcileActiveViews = () => {
    const roots=activeRoots();
    for(const live of activeRuns.values()){
      if(live.pageUrl!==location.href)continue;
      const matches=roots.filter(root=>language(root)===live.language&&blockKey(root,live.language)===live.blockKey);
      if(matches.length!==1)continue;
      const root=matches[0];
      const button=root.querySelector(live.session?'[data-ctl-session-run]':'[data-chatgpt-ctl-run]');
      const status=root.querySelector('[data-chatgpt-ctl-run-status]');
      if(!button||!status)continue;
      if(live.root!==root||!live.panel.isConnected){
        const history=histories.get(live.root);
        if(history){root.append(history.host);histories.set(root,history);histories.delete(live.root);histories.set(root,history);for(const item of history.items)item.root=root;}
        live.root=root;
      }
      if(live.button!==button||button.dataset.ctlRunning!==live.runId){
        const previous=live.button;
        button.dataset.ctlRunning=live.runId;
        button.disabled=!!previous?.disabled;
        button.replaceChildren();
        if(live.session){const spinner=document.createElement('span');spinner.className='chatgpt-ctl-run-spinner';const square=document.createElement('span');square.className='ctl-session-stop';square.textContent='■';button.append(spinner,square);}else button.textContent='■';
        button.title=previous?.title||'Stop execution';button.setAttribute('aria-label','Stop code execution');
      }
      live.button=button;live.status=status;
      live.updateRunning?.();
    }
  };
  const decorate = () => {
    if (!/^https:\/\/chatgpt\.com(?:\/|$)/.test(location.href)) return;
    ensureCss();
    for (const [host] of editors) if(!host.isConnected)disposeMonaco(host);
    // Python and other language blocks can arrive in a plain fenced-code layout.
    for (const code of document.querySelectorAll('main pre > code')) {
      if(code.closest('[data-chatgpt-ctl-local-ui], [data-code-block="true"], [data-ctl-fallback-code-root]'))continue;
      if(!canonicalLanguage(rawLanguage(code.parentElement)) && !theme.monaco_other)continue;
      const pre=code.parentElement, parent=pre?.parentElement;
      const fallbackRoot=parent && parent.tagName!=='MAIN' && parent.children.length===1 ? parent : pre;
      if(fallbackRoot)fallbackRoot.dataset.ctlFallbackCodeRoot='true';
    }
    for (const root of activeRoots()) {
      if(!originalCodeOf(root))continue;
      const executable = !!language(root);
      const lang = language(root) || rawLanguage(root);
      const useMonaco = executable ? theme.monaco : theme.monaco_other;
      if (!executable && !useMonaco) continue;
      if(useMonaco && !w.__ctlMonaco && !w.__ctlMonacoFailed)w.__ctlLoadMonaco?.();
      root.dataset.ctlCodeLanguage = lang;
      root.dataset.ctlExecutable = String(executable);
      const label = languageLabel(root);
      if (label) label.style.setProperty('color', !executable ? (theme.other_border ?? '#666666') : lang === 'python' ? (theme.python_border ?? '#e5c34b') : lang === 'sql' ? (theme.sql_border ?? '#b78cff') : (theme.bash_border ?? '#56d48b'), 'important');
      let controls = root.querySelector('[data-code-block-controls="true"]');
      if(!controls && originalCodeOf(root)) {
        const header=document.createElement('div');header.className='ctl-fallback-toolbar';header.dataset.chatgptCtlLocalUi='true';
        const name=document.createElement('span');name.dataset.codeLanguage=lang;name.textContent=lang;name.style.color='var(--ctl-code-border)';
        controls=document.createElement('div');controls.dataset.codeBlockControls='true';
        const wrap=document.createElement('button');wrap.type='button';wrap.textContent='↵';wrap.setAttribute('aria-label','Enable word wrap');wrap.setAttribute('aria-pressed','false');wrap.addEventListener('click',()=>{const on=wrap.getAttribute('aria-pressed')!=='true';wrap.setAttribute('aria-pressed',String(on));wrap.setAttribute('aria-label',`${on?'Disable':'Enable'} word wrap`);const code=originalCodeOf(root);if(code)code.style.whiteSpace=on?'pre-wrap':'pre';});controls.append(wrap);
        const copy=document.createElement('button');copy.type='button';copy.textContent='Copy';copy.setAttribute('aria-label','Copy code');copy.addEventListener('click',()=>navigator.clipboard.writeText(getEditedCode(root,lang)).catch(error=>window.alert(String(error))));controls.append(copy);
        header.append(name,controls);root.prepend(header);
      }
      if (!controls) continue;
      refreshSqlTarget(root);
      if (controls.querySelector('[data-chatgpt-ctl-edit]') && (!executable || controls.querySelector('[data-chatgpt-ctl-run]'))) {root.__ctlRefreshMonaco?.();root.__ctlRendererStatus?.();refreshShellButton(root);continue;}
      // A native toolbar replacement or an initially unrecognized language can leave a stale editor.
      for(const host of root.querySelectorAll('.ctl-monaco-host')){if(!host.closest('.chatgpt-ctl-editor')){disposeMonaco(host);host.remove();}}
      for(const old of root.querySelectorAll('.chatgpt-ctl-edited-preview,[data-chatgpt-ctl-edit],[data-chatgpt-ctl-run],[data-ctl-session-run],[data-chatgpt-ctl-run-status]'))old.remove();
      for(const old of root.querySelectorAll('.chatgpt-ctl-original-hidden'))old.classList.remove('chatgpt-ctl-original-hidden');
      delete root.__ctlLiveSource;
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.dataset.chatgptCtlEdit = lang;
      edit.dataset.chatgptCtlLocalUi='true';
      edit.textContent = '✎';
      edit.setAttribute('aria-label', `Edit ${lang.toUpperCase()} to execute`);
      edit.title = `Edit the executable ${lang.toUpperCase()} copy (original chat code is preserved)`;
      const originalCode = originalCodeOf(root);
      if (!originalCode) continue;
      const originalSource = () => originalCodeOf(root)?.textContent || '';
      const pre=originalCode.closest('pre');
      let originalView = pre && pre!==root ? pre : originalCode;
      // Hide the entire dedicated code-content wrapper, not just its child pre.
      // Never hide a wrapper that also owns the native toolbar.
      for(let parent=originalView.parentElement;parent && parent!==root && !parent.contains(controls) && Array.from(parent.children).every(child=>child===originalView || child.matches('button[aria-label="Scroll to bottom"]') && !child.textContent.trim());parent=parent.parentElement)originalView=parent;

      const modified = () => getEditedCode(root, lang) !== originalSource();
      const preview = document.createElement('div');
      preview.className = 'chatgpt-ctl-edited-preview';
      preview.dataset.chatgptCtlLocalUi = 'true';
      preview.title = 'Local edited code · double-click to edit';
      preview.hidden = true;
      originalView?.insertAdjacentElement('afterend', preview);
      preview.addEventListener('dblclick', () => edit.click());
      const monacoView=document.createElement('div');monacoView.className='ctl-monaco-host';monacoView.dataset.chatgptCtlLocalUi='true';monacoView.hidden=true;preview.insertAdjacentElement('afterend',monacoView);
      let editorPanel = null;
      // Capture the native copy action before React or the fallback handler reads original source.
      controls.addEventListener('click', async event => {
        const button=event.target.closest?.('button');
        if(!button || !controls.contains(button))return;
        const label=button.getAttribute('aria-label')||button.textContent||button.title||'';
        if(!/^copy(?: code| to clipboard| current code)?$/i.test(label.trim()))return;
        event.preventDefault();event.stopImmediatePropagation();
        const source=editors.get(monacoView)?.model.getValue() ?? editors.get(editHost)?.model.getValue() ?? editorPanel?.querySelector('textarea')?.value ?? getEditedCode(root,lang);
        try {await navigator.clipboard.writeText(source);button.dataset.ctlCopied='true';button.title='Copied current code';setTimeout(()=>{delete button.dataset.ctlCopied;button.title='Copy current code';},1000);}
        catch(error){window.alert(`Cannot copy code: ${String(error)}`);}
      },true);
      let editHost = null;
      let failedMonaco=false;
      const rendererStatus=()=>{const state=!useMonaco?'native':editors.has(monacoView)?'monaco':failedMonaco||w.__ctlMonacoFailed?'fallback':'loading';root.dataset.ctlRenderer=state;const reason=monacoView.dataset.monacoError||w.__ctlMonacoError||'Monaco loader not initialized';if(state==='fallback'||state==='loading'){edit.title=`${state==='fallback'?'Monaco failed':'Monaco loading'}: ${reason} · native editor available`;edit.dataset.ctlRendererWarning='true';}else {delete edit.dataset.ctlRendererWarning;}};
      root.__ctlRendererStatus=rendererStatus;
      let viewValue=null;
      let resetting=false;
      let savedKey=editorKey(root,lang);
      let observedOriginal=originalSource();
      let dirty= getEditedCode(root,lang)!==observedOriginal;
      root.__ctlLiveSource=()=>editors.get(monacoView)?.model.getValue();
      const syncLive=()=>{
        const entry=editors.get(monacoView);if(!entry)return;
        const value=entry.model.getValue();viewValue=value;
        const changed=value!==originalSource();dirty=changed;
        if(!resetting){try{if(changed)localStorage.setItem(savedKey,value);else localStorage.removeItem(savedKey);}catch(error){console.warn('[chatgpt-ctl] code edit persistence failed',error);}}
        edit.dataset.modified=String(changed);
        edit.title='Restore original assistant code';
        monacoView.style.height=`${Math.max(72,Math.min(innerHeight*.6,entry.model.getLineCount()*19+24))}px`;
      };
      const wrapButton=controls.querySelector('button[aria-label*="word wrap" i]');
      const syncWrap=()=>{const enabled=wrapButton?.getAttribute('aria-pressed')==='true';for(const host of [monacoView,editHost])if(host)editors.get(host)?.editor.updateOptions({wordWrap:enabled?'on':'off'});};
      wrapButton?.addEventListener('click',()=>requestAnimationFrame(syncWrap));
      const refreshEdit = () => {
        const changed = modified();
        edit.dataset.modified = String(changed);
        const value=getEditedCode(root,lang);
        if(useMonaco && w.__ctlMonaco && !failedMonaco && !editorPanel) {
          monacoView.hidden=false;
          if(!editors.has(monacoView)) {if(!mountMonaco(monacoView,lang,value,false))failedMonaco=true;else {const entry=editors.get(monacoView);entry.subscription=entry.model.onDidChangeContent(syncLive);viewValue=value;}}

          if(editors.has(monacoView)&&viewValue!==value){const entry=editors.get(monacoView);if(entry.model.getValue()!==value)entry.model.setValue(value);monacoView.style.height=`${Math.max(72,Math.min(innerHeight*.6,entry.model.getLineCount()*19+24))}px`;viewValue=value;}
        }
        const usingMonaco=editors.has(monacoView)&&!editorPanel;
        if(usingMonaco)syncWrap();
        monacoView.hidden=!usingMonaco;
        preview.hidden = !changed || usingMonaco || !!editorPanel;
        const previewText=changed&&!usingMonaco?value:'';if(preview.textContent!==previewText)preview.textContent=previewText;
        originalView?.classList.toggle('chatgpt-ctl-original-hidden', changed || usingMonaco || !!editorPanel);
        edit.textContent=usingMonaco?'↶':'✎';
        edit.setAttribute('aria-label',usingMonaco?'Restore original code':`Edit ${lang.toUpperCase()} code`);
        edit.title=usingMonaco?'Restore original assistant code':modified()?'Custom code saved · click to edit':'Edit code';
        // Suppress only genuinely empty header spacers, never native controls.
        for(const child of root.children){if(child!==originalView&&child!==preview&&child!==monacoView&&child!==editorPanel&&!child.contains(controls)&&!child.textContent.trim()&&!child.querySelector('button,svg,input,textarea,canvas,[role], [data-code-block-content]')&&!child.matches('pre,code,[data-chatgpt-ctl-local-ui]'))child.dataset.ctlEmptyToolbar='true';}

        rendererStatus();
      };
      root.__ctlRefreshMonaco=()=>{
        if(editors.has(monacoView)&&!editorPanel){const current=originalCodeOf(root);if(current&&!originalView.contains(current)){originalView=current.closest('pre')||current;if(originalView===root)originalView=current;while(originalView.parentElement&&originalView.parentElement!==root&&!originalView.parentElement.contains(controls)&&originalView.parentElement.children.length===1)originalView=originalView.parentElement;}originalView.classList.add('chatgpt-ctl-original-hidden');}
        if(editorPanel || !useMonaco || !w.__ctlMonaco || failedMonaco)return;
        const entry=editors.get(monacoView);
        if(!entry){refreshEdit();return;}
        const currentOriginal=originalSource();
        if(currentOriginal!==observedOriginal){
          // Streaming assistant code can grow after Monaco is mounted. Follow it
          // only until the user actually edits the local model.
          const oldKey=savedKey;observedOriginal=currentOriginal;savedKey=editorKey(root,lang);
          if(!dirty){resetting=true;try{entry.model.setValue(currentOriginal);syncLive();}finally{resetting=false;}}
          else {try{localStorage.setItem(savedKey,entry.model.getValue());if(oldKey!==savedKey)localStorage.removeItem(oldKey);}catch(error){console.warn(error);}}
        }
      };
      const closeEditor = () => {
        if(editHost)disposeMonaco(editHost);editHost=null;
        editorPanel?.remove();
        editorPanel = null;
        edit.setAttribute('aria-pressed', 'false');
        refreshEdit();
      };
      edit.setAttribute('aria-pressed', 'false');
      edit.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation();
        const live=editors.get(monacoView);
        if(live){try{localStorage.removeItem(savedKey);}catch(error){console.warn(error);}resetting=true;try{live.model.setValue(originalSource());syncLive();}finally{resetting=false;}return;}
        if (edit.getAttribute('aria-pressed') === 'true') { closeEditor(); return; }
        const panel = document.createElement('div');
        panel.className = 'chatgpt-ctl-editor';
        panel.dataset.chatgptCtlLocalUi = 'true';
        const hint = document.createElement('div');
        hint.className = 'chatgpt-ctl-editor-hint';
        hint.textContent = `Executable ${lang.toUpperCase()} copy · original message unchanged`;
        const field = document.createElement('textarea');
        field.setAttribute('aria-label', `Editable ${lang.toUpperCase()} command`);
        field.spellcheck = false;
        field.value = getEditedCode(root, lang);
        let editableMonaco=null;
        const actions = document.createElement('div');
        actions.className = 'chatgpt-ctl-editor-actions';
        const action = (label, callback) => {
          const button = document.createElement('button');
          button.type = 'button'; button.textContent = label;
          button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); callback(); });
          actions.appendChild(button);
        };
        action('Save', () => {
          try { localStorage.setItem(editorKey(root, lang), editableMonaco?.getValue() ?? field.value); }
          catch (error) { window.alert(`Cannot save executable code: ${String(error)}`); return; }
          closeEditor(); refreshEdit();
        });
        action('Reset', () => {
          try { localStorage.removeItem(editorKey(root, lang)); }
          catch (error) { window.alert(`Cannot reset executable code: ${String(error)}`); return; }
          closeEditor(); refreshEdit();
        });
        action('Cancel', closeEditor);
        panel.append(hint, field, actions);
        editorPanel = panel;
        // Swap only the visible local view, leaving the original code DOM intact.
        originalView?.classList.add('chatgpt-ctl-original-hidden');
        preview.hidden = true;monacoView.hidden=true;
        monacoView.insertAdjacentElement('afterend', panel);
        if(useMonaco && w.__ctlMonaco){editHost=document.createElement('div');editHost.className='ctl-monaco-host';field.insertAdjacentElement('afterend',editHost);editableMonaco=mountMonaco(editHost,lang,field.value,false);if(editableMonaco){field.hidden=true;syncWrap();}else editHost.remove();}
        edit.setAttribute('aria-pressed', 'true');
        if(editableMonaco)editableMonaco.focus();else field.focus();
      });
      refreshEdit();
      if(!executable){const native=controls.querySelector('button');if(native)for(const b of [edit])b.className=native.className;controls.append(edit);continue;}
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.chatgptCtlRun = lang;
      btn.setAttribute('aria-label', `Run ${lang.toUpperCase()} with wcc`);
      btn.title = `Execute ${lang.toUpperCase()} via wcc -t ${lang === 'python' ? 'bash (Python wrapper)' : lang} -o in the chat hook directory or watcher home (~); append output to draft (Ctrl+Enter when no persistent shell is active)`;
      btn.textContent = '▶';
      edit.dataset.chatgptCtlLocalUi='true';btn.dataset.chatgptCtlLocalUi='true';
      const status = document.createElement('span');
      status.dataset.chatgptCtlLocalUi='';status.dataset.chatgptCtlRunStatus = lang;
      status.setAttribute('aria-live', 'polite');
      
      const sessionBtn=document.createElement('button');sessionBtn.type='button';sessionBtn.dataset.ctlSessionRun=lang;sessionBtn.dataset.chatgptCtlLocalUi='true';sessionBtn.setAttribute('aria-label','Run in persistent shell');sessionBtn.hidden=true;
      const run=async (event, btn, session=false) => {
        event.preventDefault();
        event.stopPropagation();
        if (btn.dataset.ctlRunning) {
          if(btn.disabled)return;
          btn.disabled=true;btn.title='Stopping execution';
          try {if(!await w.__chatgptCtlStopCodeBlock({runId:btn.dataset.ctlRunning,pageUrl:location.href}))throw new Error('Run not found');}
          catch(error){btn.title=String(error);btn.disabled=false;}
          return;
        }
        if (btn.disabled) return;
        const code = originalCodeOf(root);
        if (!code) { btn.title = 'Code content not found'; return; }
        if (editorPanel) { window.alert('Save or cancel the open editor before running.'); return; }
        const source = editors.get(monacoView)?.model.getValue() ?? getEditedCode(root, lang);
        if (!source.trim()) return;
        let sqlConnection,sqlFolder;
        if(lang==='sql'){
          const state=sqlStates.get(sqlKey());const choice=state?.connections[0];
          if(!state||state.busy||state.error||!choice||!state.folder){
            status.textContent=state?.error?'SQL connections unavailable':state?.busy?'Wait for SQL connection selection':'Select a saved wcc database';
            status.title=state?.error||'Refresh the selector or configure a connection using wcc in the execution directory (chat hook or home)';return;
          }
          sqlConnection={user:choice.user,database:choice.database};sqlFolder=state.folder;
        }
        const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2)}`;
        const live = makeStreamPanel(root);
        runViews.set(runId,live);
        bindRunSelection(runId,live,true,true);
        live.historyTab.textContent = `${new Date().toLocaleString()} · ${session?'queued / running':'running'}`;
        live.pageUrl=location.href;live.runId=runId;live.blockKey=blockKey(root,lang);live.language=lang;live.code=source;live.session=session;live.queuedMs=Date.now();live.startedMs=session||lang==='sql'?0:Date.now();activeRuns.set(runId, live);live.queueRecord={pageUrl:live.pageUrl,runId,blockKey:live.blockKey,language:lang,code:source.slice(0,8192),session,queuedMs:live.queuedMs,startedMs:live.startedMs,finishedMs:0,reason:session?"Waiting for shell":lang==='sql'?"Waiting for wcc SQL connection":""};recentRuns.push(live.queueRecord);if(recentRuns.length>200){const i=recentRuns.findIndex(r=>r.finishedMs);if(i>=0)recentRuns.splice(i,1);}btn.dataset.ctlRunning=runId;renderRestoreProgress();
        btn.replaceChildren();
        const spinner = document.createElement('span');
        spinner.className = 'chatgpt-ctl-run-spinner';
        spinner.setAttribute('aria-hidden', 'true');
        if(session){btn.appendChild(spinner);const square=document.createElement('span');square.className='ctl-session-stop';square.textContent='■';btn.appendChild(square);}else btn.textContent="■";
        btn.title=session?"Stop session execution (closes active shell)":"Stop execution";
        btn.setAttribute('aria-label', `Stop code execution (${lang.toUpperCase()})`);
        const startedAt = new Date();
        const started = performance.now();
        live.button=btn;live.status=status;
        const updateRunning = () => {
          const status=live.status;
          const waiting=!live.startedMs;
          const elapsed=formatElapsed(Date.now()-(live.startedMs||live.queuedMs));
          const blocker=session?[...activeRuns.values()].find(r=>r.pageUrl===location.href&&r.session&&r.startedMs):null;
          const text=waiting?`Waiting · ${elapsed}${blocker?' · active '+formatElapsed(Date.now()-blocker.startedMs):live.reason?' · '+live.reason:''}`:`Started ${formatClock(new Date(live.startedMs||live.queuedMs))} · ${elapsed}`;
          if(status.textContent!==text)status.textContent=text;
          const needsTail=live.reason==='waiting for latest conversation turns'||live.reason==='latest user turn not mounted';
          status.style.cursor='pointer';status.title=waiting?(blocker?'Go to running shell code block':needsTail?'Click to return to latest conversation turns':live.reason||'Show queued output'):'Show live stdout / stderr';
          status.onclick=waiting&&blocker?()=>jumpRunningCode(true):waiting&&needsTail?()=>{const thread=[...document.querySelectorAll('main .thread-scroll-container,main [data-mcp-app-scroll-host]')].find(e=>e.getClientRects().length&&!e.closest('[inert]'))||document.scrollingElement;thread?.scrollTo({top:thread.scrollHeight,behavior:'instant'});w.__ctlQuestionNavigationHistory=false;w.__ctlOutputNavigationActive=false;}:()=>live.reveal();
          renderRestoreProgress();
          status.style.color = '';
          const tabText=`${formatClock(new Date(live.startedMs||live.queuedMs))} · ${elapsed} · ${waiting?'waiting':'running'}`;if(live.historyTab.textContent!==tabText)live.historyTab.textContent=tabText;
        };
        live.updateRunning=updateRunning;
        updateRunning();
        const ticker = setInterval(updateRunning, 1000);
        let exit = null;
        let failed = false;
        let cancelled = false;
        try {
          const exec = w.__chatgptCtlRunCodeBlock;
          if (typeof exec !== 'function') throw new Error('Watcher code runner unavailable');
          const result = await exec({ language: lang, code: source, pageUrl: location.href, runId, blockKey:blockKey(root,lang), session, ...(sqlConnection?{sqlConnection,sqlFolder}:{}) });
          if (!result || !result.streams) throw new Error('Invalid runner result');
          exit = Number(result.exit_code);cancelled=Boolean(result.cancelled);
          live.persisted=true;
          for(const stream of ['stdout','stderr']){
            const button=live[stream].share;
            if(!shareSelected(button))saveSelection(runId,stream,false,button);
          }
          // Store live checkbox elements, not their current values: a user can
          // opt in/out at any time before the next submission.
          btn.title = 'Select stdout/stderr; selected output is included with the next message';
        } catch (error) {
          cancelled=btn.disabled&&btn.title==='Stopping execution';failed = !cancelled;
          btn.title = String(error);
          live.summary.title = String(error);
          live.include.disabled=live.stdout.share.disabled=live.stderr.share.disabled=true;
          w.__chatgptCtlCodeRunnerChunk(runId,'stderr',`\n[ctl runner] ${String(error)}\n`);
          live.stderr.tab.click();
        } finally {
          const btn=live.button,status=live.status;
          for(const stream of ['stdout','stderr']){const state=live[stream];if(state.renderTimer){clearTimeout(state.renderTimer);state.renderTimer=null;state.count.textContent=counters(state.raw.replace(/\x1b\[[0-9;]*m/g,''));appendAnsi(state,state.pendingRender||'');state.pendingRender='';}}
          activeRuns.delete(runId);delete btn.dataset.ctlRunning;renderRestoreProgress();
          live.summary.textContent = `Live output · ${cancelled?'cancelled':failed ? 'error' : 'finished'}`;
          live.historyTab.textContent = `${new Date().toLocaleString()} · ${formatElapsed(performance.now()-started)} · exit [${cancelled&&!Number.isInteger(exit)?'STOP':failed || !Number.isInteger(exit) ? 'ERR' : exit}]`; live.historyTab.title=`Started ${startedAt.toLocaleString()} · ${formatElapsed(performance.now()-started)}`;
          invalidateHistory();
          scheduleDraft();
          void refreshSelections();
          clearInterval(ticker);status.onclick=null;status.style.cursor='';
          const elapsed = formatElapsed(performance.now() - started);
          const completedAt = formatClock(new Date());
          // Distinguish command failure from transport/editor failure. Nonzero
          // exit codes are reported faithfully instead of being called errors.
          const exitLabel = cancelled&&!Number.isInteger(exit)?'STOP':failed || !Number.isInteger(exit) ? 'ERR' : String(exit);
          live.finishedMs=Date.now();live.exitLabel=exitLabel;Object.assign(live.queueRecord,{finishedMs:live.finishedMs,exitLabel,reason:failed?live.summary.title:""});
          const success = !failed && exit === 0;
          status.textContent = `${completedAt} · ${elapsed} `;
          const code = document.createElement('strong');
          code.textContent = `[${exitLabel}]`;
          code.style.color = success ? '#56d48b' : '#ff6874';
          status.appendChild(code);
          btn.replaceChildren(document.createTextNode('▶'));
          btn.title=`Execute ${lang.toUpperCase()} via wcc (Ctrl+Enter)`;
          btn.setAttribute('aria-label', `Run ${lang.toUpperCase()} with wcc`);
          btn.disabled = false;
          if(session){btn.setAttribute('aria-label','Run in persistent shell');refreshShellButton(live.root);}
        }
      };
      btn.addEventListener('click',event=>void run(event,btn));
      sessionBtn.addEventListener('click',event=>void run(event,sessionBtn,true));
      const native = controls.querySelector('button:not([data-chatgpt-ctl-run]):not([data-chatgpt-ctl-edit]):not([data-ctl-sql-target] button)');
      if(native) { controls.style.setProperty("--ctl-native-button-size", `${native.offsetHeight || 36}px`); for (const b of [edit, btn, sessionBtn]) b.className = native.className; }
      controls.appendChild(edit);
      controls.appendChild(btn);
      controls.appendChild(sessionBtn);refreshShellButton(root);
      controls.appendChild(status);
    }
    reconcileActiveViews();
  };
  // Restore metadata first; never transfer historical stream bodies merely to
  // populate tabs. Only the visible stream of an open history panel is loaded.
  const visibleInViewport = el => {
    if(!el?.isConnected || !el.getClientRects().length || el.closest('[inert], [data-app-shell-active-page="false"]'))return false;
    const r=el.getBoundingClientRect();return r.bottom>0&&r.top<innerHeight&&r.right>0&&r.left<innerWidth;
  };
  function queuePreview(live, run, explicit=false) {
    if(!live.panel.isConnected||live.panel.hidden||!live.panel.open||(!explicit&&!visibleInViewport(live.summary)))return;
    const stream=live.stderr.tab.getAttribute('aria-selected')==='true'?'stderr':'stdout';
    const state=live[stream];
    if(state.loaded||state.loading||(!explicit&&state.retryAt>Date.now()))return;
    const key=`${run.runId}:${stream}`;
    pendingPreviews.set(key,{live,run,stream,url:location.href});
    if(!restoring)void drainPreviews();
  }
  async function drainPreviews(){
    if(previewBusy||restoring||!pendingPreviews.size)return;
    previewBusy=true;
    let done=0,total=pendingPreviews.size,failed=false;
    try{
      while(pendingPreviews.size){
        const [key,job]=pendingPreviews.entries().next().value;pendingPreviews.delete(key);
        const {live,run,stream,url}=job,state=live[stream];
        if(url!==location.href||!live.panel.isConnected||state.loaded||state.loading||live.panel.hidden||!live.panel.open||state.pre.hidden){done++;continue;}
        state.loading=true;
        total=Math.max(total,done+1+pendingPreviews.size);
        showRestoreProgress('Loading output',done,total);
        try{
          state.pre.textContent='Loading saved output…';
          await yieldUI();
          const read=w.__chatgptCtlReadCodeOutputPreview;
          if(typeof read!=='function')throw new Error('Output preview bridge unavailable');
          const raw=run[stream]?.bytes===0?'':String(await read(run.runId,stream));
          if(url!==location.href||!live.panel.isConnected)continue;
          state.raw=raw;state.pre.replaceChildren();state.pending='';state.fg=null;state.bg=null;state.bold=false;
          state.count.textContent=counters(raw.replace(/\x1b\[[0-9;]*m/g,''));
          // Limit synchronous DOM construction to small slices, preserving ANSI state.
          for(let offset=0;offset<raw.length;offset+=4096){
            if(url!==location.href||!live.panel.isConnected)break;
            appendAnsi(state,raw.slice(offset,offset+4096));
            await yieldUI();
          }
          if(url!==location.href||!live.panel.isConnected)continue;
          if(run[stream]?.bytes>160000||run[stream]?.truncated)appendAnsi(state,`\n[preview limited; ${run[stream].bytes} bytes saved]\n`);
          state.loaded=true;state.count.title='Saved output preview';
        }catch(error){failed=true;state.pre.textContent=`Cannot load output: ${String(error)}. Select this stream to retry.`;state.retryAt=Date.now()+10000;console.error('[chatgpt-ctl] output preview:',error);}
        finally{state.loading=false;done++;}
      }
    }finally{previewBusy=false; if(!restoring&&!draftBusy&&!draftError)showRestoreProgress(failed?'Output load failed':'',0,0,failed);}
  }
  const restorePending = async () => {
    if (restoring || typeof w.__chatgptCtlListCodeOutputs !== 'function') return;
    if(!/\/(?:c|local)\/[0-9a-f-]{36}/i.test(location.pathname))return;
    restoring = true;
    let failed=false;
    try {
      const requestedUrl=location.href;
      if(metadataUrl!==requestedUrl){metadataUrl=requestedUrl;metadataAt=0;metadataCache=null;pendingPreviews.clear();}
      if(!metadataCache||Date.now()-metadataAt>10000){
        if(!previewBusy&&!metadataCache&&!draftBusy&&!draftError)showRestoreProgress('Loading history');
        const revision=metadataRevision;
        const runs=await w.__chatgptCtlListCodeOutputs();
        if(requestedUrl!==location.href||!Array.isArray(runs)||revision!==metadataRevision)return;
        metadataCache=runs;metadataAt=Date.now();
        if(!sending&&typeof w.__chatgptCtlPrepareCodeOutputs==='function')scheduleDraft();
      }
      for(const [id,view] of runViews)if(!view.panel.isConnected&&!activeRuns.has(id))runViews.delete(id);
      const roots=activeRoots(); const rootSet=new Set(roots);const byKey=new Map();const bySource=new Map();
      for(const root of roots){const lang=language(root);if(!lang)continue;byKey.set(blockKey(root,lang),root);const original=originalCodeOf(root)?.textContent||'';for(const value of [original,getEditedCode(root,lang)]){const key=lang+'\0'+value.trim();if(!bySource.has(key))bySource.set(key,root);}}
      const missing=[];
      for(const run of metadataCache){
        if(activeRuns.has(run.runId))continue;
        const existing=runViews.get(run.runId);
        if(existing?.panel.isConnected&&rootSet.has(existing.root)){
          if(!selectionSaves.has(run.runId))for(const stream of ['stdout','stderr']){const wanted=stream==='stdout'?run.includeStdout:run.includeStderr;if(shareSelected(existing[stream].share)!==Boolean(wanted))setShareSelected(existing[stream].share,wanted,stream);}
          continue;
        }
        const match=run.blockKey?byKey.get(run.blockKey):bySource.get(run.language+'\0'+run.code.trim());
        if(match){if(existing){existing.panel.remove();existing.historyTab.remove();runViews.delete(run.runId);}missing.push({run,match});}
      }
      for(let i=0;i<missing.length;i++){
        if(requestedUrl!==location.href)return;
        const {run,match}=missing[i];if(!match.isConnected||runViews.has(run.runId)||activeRuns.has(run.runId))continue;
        if(i%4===0){if(!previewBusy)showRestoreProgress('Restoring history',i,missing.length);await yieldUI();}
        const live=makeStreamPanel(match,true);
        live.summary.textContent=`Saved output · ${new Date(run.finishedAt).toLocaleString()}`;
        live.historyTab.textContent=`${new Date(run.finishedAt).toLocaleString()} · ${run.startedAt && Number.isFinite(Date.parse(run.startedAt)) ? formatElapsed(Date.parse(run.finishedAt)-Date.parse(run.startedAt)) : "—"} · exit [${run.exitCode ?? "?"}]`;
        runViews.set(run.runId,live);bindRunSelection(run.runId,live,run.includeStdout,run.includeStderr);
        for(const stream of ['stdout','stderr']){const state=live[stream];state.count.textContent=`${run[stream]?.bytes??0} B`;state.pre.textContent='Select stream to load saved output';}
        live.requestPreview=()=>queuePreview(live,run,true);
      }
      for(const run of metadataCache){const live=runViews.get(run.runId);if(live?.requestPreview)queuePreview(live,run);}
    }catch(error){failed=true;console.error('[chatgpt-ctl code-runner] restore output history failed:',error);}
    finally{restoring=false;if(!previewBusy&&!draftBusy&&!draftError)showRestoreProgress(failed?'History load failed':'',0,0,failed);void drainPreviews();}
  };
  const refreshSelections = () => restorePending();
  let lastRestore = 0;
  let lastUrl = location.href;
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    setTimeout(() => { scheduled = false; if(lastUrl!==location.href){closeJsonOverlay();lastUrl=location.href;sqlStates.delete(sqlKey());lastRestore=0;metadataAt=0;pendingPreviews.clear();draftSignature='';preparedSelection=null;draftExpected=[];draftError='';jumpRevision++;w.__ctlOutputNavigationActive=false;w.__ctlOutputNavigationSearching=false;showRestoreProgress('');} decorate();decorateAttachments();decorateJsonAttachments();renderRestoreProgress();if(w.__ctlOutputNavigationActive&&!w.__ctlOutputNavigationSearching){const thread=[...document.querySelectorAll('main .thread-scroll-container,main [data-mcp-app-scroll-host]')].find(e=>e.getClientRects().length&&!e.closest('[inert],[data-app-shell-active-page="false"]'))||document.scrollingElement;if(thread&&thread.scrollHeight-thread.clientHeight-thread.scrollTop<250)w.__ctlOutputNavigationActive=false;} if(Date.now()-lastRestore>(activeRuns.size?5000:1000)){lastRestore=Date.now();void restorePending();} },80);
  };
  const observer = new MutationObserver(records=>{if(records.some(r=>!r.target.closest?.('head,[data-chatgpt-ctl-local-ui]')&&(r.type==='attributes'||[...r.addedNodes].some(n=>!(n instanceof Element&&n.matches('[data-chatgpt-ctl-local-ui]')))||[...r.removedNodes].some(n=>!(n instanceof Element&&n.matches('[data-chatgpt-ctl-local-ui]'))||n.matches('.ctl-attachment-meta')))))schedule();});
  // Capture before Monaco/native editor keybindings. A live visible glow can
  // select a block when keyboard focus is neutral; never use stale hover.
  window.addEventListener('keydown', event => {
    if (event.key !== 'Enter' || !event.ctrlKey || event.shiftKey || event.altKey || event.metaKey || event.isComposing || event.keyCode === 229) return;
    if (!/\/(?:c|local)\/[0-9a-f-]{36}/i.test(location.pathname)) return;
    const target = event.target;
    if (!(target instanceof Element) || composer()?.contains(target)) return;
    let root = target.closest('[data-ctl-executable="true"]');
    if (!root) {
      // A visible cursor highlight is an explicit target when focus is neutral.
      // Never steal Ctrl+Enter from another editor, input or interactive control.
      if(target.closest('input,textarea,select,button,a,[role="textbox"],[contenteditable]:not([contenteditable="false"]),[data-ctl-code-language]'))return;
      const highlighted=w.__ctlHighlightedCode;
      const glow=document.querySelector('[data-ctl-cursor-glow][data-visible="true"]');
      if(!highlighted||highlighted.url!==location.href||!glow||getComputedStyle(glow).display==='none'||getComputedStyle(glow).visibility==='hidden'||Number(getComputedStyle(glow).opacity)<=0)return;
      const hit=document.elementFromPoint(highlighted.x,highlighted.y);
      if(hit?.closest('[data-ctl-executable="true"]')!==highlighted.root||hit?.closest('.ctl-run-history,.chatgpt-ctl-editor'))return;
      root=highlighted.root;
    }
    if (!root || !activeRoots().includes(root)) return;
    // Do not execute from an output history control or the legacy unsaved editor.
    if (target.closest('.ctl-run-history, .chatgpt-ctl-editor, [data-ctl-sql-target]')) return;
    const button = root.querySelector((shellState()?.configured||shellState()?.active||shellState()?.starting) ? '[data-ctl-session-run]' : '[data-chatgpt-ctl-run]');
    if (!button) return;
    event.preventDefault();
    event.stopImmediatePropagation();
    if (!event.repeat && !button.disabled && !button.dataset.ctlRunning) button.click();
  }, true);
  const init = () => {
    observer.observe(document.documentElement, { childList: true, subtree: true, attributes:true, attributeFilter:['aria-label','title','data-message-id','data-dil-message-id','data-chatgpt-search-message-ids','data-message-author-role','data-turn-key'] });
    decorate();void restorePending();setInterval(schedule,2000);updateDelayedSend();setInterval(updateDelayedSend,300);
    let scrollTimer;
    document.addEventListener('scroll',event=>{if(event.target?.closest?.('[data-chatgpt-ctl-local-ui]'))return;clearTimeout(scrollTimer);scrollTimer=setTimeout(()=>{if(!restoring)void restorePending();},180);},{capture:true,passive:true});
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
}
