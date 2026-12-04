/**
 * Browser-side, opt-in code block controls. Called using Playwright addInitScript
 * and evaluate: must remain self-contained (no closure dependencies).
 */
export function installCodeRunnerButtons() {
  const w = window;
  if (w.__chatgptCtlCodeRunnerInstalled) return;
  w.__chatgptCtlCodeRunnerInstalled = true;

  const languageLabel = (root) => {
    const toolbar = root.querySelector('[data-code-block-controls="true"]');
    const heading = toolbar?.parentElement?.parentElement;
    return heading?.querySelector(':scope > div.min-w-0') || heading?.querySelector('[class*="truncate"]') || null;
  };
  const language = (root) => {
    const first = languageLabel(root)?.textContent?.trim() || '';
    const code = root.querySelector('pre code, [data-code-block-content] code');
    const hint = code?.getAttribute('class') || '';
    const raw = first || (/language-(bash|sh|shell|sql)\b/i.exec(hint)?.[1] ?? '');
    return /^(bash|sh|shell|zsh)$/i.test(raw) ? 'bash' : /^sql$/i.test(raw) ? 'sql' : null;
  };
  const composer = () => document.querySelector('[contenteditable="true"][data-composer-markdown], .ProseMirror[contenteditable="true"][role="textbox"]');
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
    style.textContent = `
      @keyframes chatgpt-ctl-run-spin { to { transform: rotate(360deg); } }
      @keyframes chatgpt-ctl-share-selected { 0% { transform:scale(.88); } 70% { transform:scale(1.09); } 100% { transform:scale(1); } }
      [data-chatgpt-ctl-run] { display:inline-flex;align-items:center;justify-content:center;min-width:24px;height:24px;padding:2px 5px;border:1px solid currentColor;border-radius:6px;cursor:pointer;font:inherit;line-height:1; }
      [data-chatgpt-ctl-run]:disabled { opacity:.7;cursor:progress; }
      .chatgpt-ctl-run-spinner { width:13px;height:13px;display:inline-block;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:chatgpt-ctl-run-spin .7s linear infinite; }
      [data-chatgpt-ctl-run-status] { font:inherit;font-size:12px;white-space:nowrap;opacity:.92;font-variant-numeric:tabular-nums; }
      .chatgpt-ctl-stream { margin:8px 0 12px;border:1px solid #444;border-radius:8px;background:#0c0c0c;color:#ddd;overflow:hidden; }
      .chatgpt-ctl-stream summary { cursor:pointer;padding:7px 10px;font:12px monospace;color:#aaa;user-select:none; }
      .chatgpt-ctl-stream pre { margin:0;padding:10px;overflow:auto;max-height:350px;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.45 monospace; }
      .chatgpt-ctl-stream .stream-stderr { color:#ff9b9b; }
      .chatgpt-ctl-stream .stream-tabs { display:flex;gap:4px;padding:5px 8px;background:#191919; }
      .chatgpt-ctl-stream .stream-tab { background:transparent;border:1px solid #444;border-radius:5px;padding:4px 8px;color:#aaa;cursor:pointer;font:11px monospace; }
      .chatgpt-ctl-stream .stream-tab[aria-selected="true"] { border-color:#84bfff;color:#fff;background:#303044; }
      .chatgpt-ctl-stream .stream-tab[data-stream="stderr"] { color:#ff9b9b; }
      .chatgpt-ctl-stream .stream-share { display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:26px;padding:4px 6px;border:1px solid #444;border-radius:6px;background:#1a1a1a;color:#858585;cursor:pointer;transition:background-color .15s,color .15s,border-color .15s,box-shadow .15s; }
      .chatgpt-ctl-stream .stream-share svg { width:15px;height:15px;fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round; }
      .chatgpt-ctl-stream .stream-share[aria-pressed="true"] { color:#56d48b;background:#173527;border-color:#56d48b;box-shadow:0 0 0 1px #56d48b33; }
      .chatgpt-ctl-stream .stream-share.share-flash { animation:chatgpt-ctl-share-selected .22s ease-out; }
      @media (prefers-reduced-motion:reduce) { .chatgpt-ctl-stream .stream-share.share-flash { animation:none; } }
      .chatgpt-ctl-stream .stream-share:hover { border-color:#84bfff; }
      .chatgpt-ctl-stream .stream-share[aria-pressed="true"]:hover { border-color:#8ef0b0; }
      .chatgpt-ctl-stream .stream-share:focus-visible { outline:2px solid #84bfff;outline-offset:2px; }
      .chatgpt-ctl-stream .stream-share:disabled { opacity:.5;cursor:progress; }
      .chatgpt-ctl-stream pre[hidden] { display:none; }
      .chatgpt-ctl-stream .stream-tab-count { opacity:.8; }
      [data-chatgpt-ctl-edit] { display:inline-flex;align-items:center;justify-content:center;min-width:24px;height:24px;padding:2px 6px;border:1px solid #555;border-radius:6px;cursor:pointer;background:transparent;color:#aaa;font:inherit;line-height:1; }
      [data-chatgpt-ctl-edit][aria-pressed="true"], [data-chatgpt-ctl-edit][data-modified="true"] { color:#84bfff;border-color:#84bfff; }
      .chatgpt-ctl-edited-preview { margin:0;padding:12px;white-space:pre;overflow:auto;max-height:60vh;font:12px/1.5 monospace;user-select:text;cursor:text; }
      .chatgpt-ctl-original-hidden { display:none!important; }
      .chatgpt-ctl-editor { margin:8px 0 12px;padding:10px;border:1px solid #555;border-radius:8px;background:#111; }
      .chatgpt-ctl-editor textarea { display:block;box-sizing:border-box;width:100%;min-height:110px;max-height:60vh;resize:vertical;background:#0b0b0b;color:#eee;border:1px solid #555;border-radius:5px;padding:9px;font:12px/1.5 monospace;white-space:pre;tab-size:2; }
      .chatgpt-ctl-editor-actions { display:flex;align-items:center;gap:8px;margin-top:8px; }
      .chatgpt-ctl-editor-actions button { padding:4px 10px;background:#222;color:#ddd;border:1px solid #555;border-radius:5px;cursor:pointer;font:12px monospace; }
      .chatgpt-ctl-editor-actions button:first-child { border-color:#84bfff;color:#84bfff; }
      .chatgpt-ctl-editor-hint { color:#999;font:11px monospace;margin:0 0 8px; }

    `;
    (document.head || document.documentElement).appendChild(style);
  };
  // Only the executable copy is changed; the rendered assistant message remains immutable.
  // Store edits per chat + original block so they survive a browser/watcher restart.
  const editorKey = (root, lang) => {
    const code = root.querySelector('pre code, [data-code-block-content] code');
    const source = code?.textContent || '';
    const chat = /\/c\/([0-9a-f-]{36})/i.exec(location.pathname)?.[1] || location.pathname;
    let hash = 2166136261;
    for (const char of `${lang}\0${source}`) { hash ^= char.charCodeAt(0); hash = Math.imul(hash, 16777619); }
    return `chatgpt-ctl-code-edit:${chat}:${lang}:${(hash >>> 0).toString(16)}`;
  };
  const getEditedCode = (root, lang) => {
    const code = root.querySelector('pre code, [data-code-block-content] code');
    const original = code?.textContent || '';
    try { return localStorage.getItem(editorKey(root, lang)) ?? original; }
    catch { return original; }
  };
  const activeRuns = new Map();
  // Selected completed streams are queued until the next real submission,
  // including sends initiated by chatgpt-ctl. Nothing changes the draft at run end.
  const pendingRuns = new Map();
  const persistedRuns = new Set();
  const selectionSaves = new Map();
  let restoring = false;
  const shareSelected = (button) => button.getAttribute('aria-pressed') === 'true';
  const setShareSelected = (button, selected, stream) => {
    button.setAttribute('aria-pressed', String(selected));
    button.title = `${selected ? 'Sharing' : 'Not sharing'} ${stream} with the next message`;
    button.setAttribute('aria-label', `${selected ? 'Share' : 'Do not share'} ${stream} with next message`);
  };
  // Serialize writes per run to prevent quick toggles from persisting out of order.
  const saveSelection = (runId, stream, selected, button) => {
    const previous = selectionSaves.get(runId) || Promise.resolve();
    const next = previous.catch(() => {}).then(async () => {
      const save = w.__chatgptCtlSetCodeOutputSelection;
      if (typeof save !== 'function') throw new Error('Watcher selection persistence unavailable');
      await save(runId, stream, selected);
    }).catch(error => {
      console.error('[chatgpt-ctl code-runner] cannot persist selection:', error);
      // Do not falsely show the desired selection as persisted.
      if (shareSelected(button) === selected) setShareSelected(button, !selected, stream);
      throw error;
    });
    selectionSaves.set(runId, next);
    void next.catch(() => {});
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
  const counters = (value) => `${lines(value)} L ${words(value)} W`;
  const pendingSelection = () => [...pendingRuns.entries()].map(([runId, item]) => ({
    runId, stdout: shareSelected(item.stdout), stderr: shareSelected(item.stderr),
  })).filter(item => item.stdout || item.stderr);
  let flushing = null;
  const flushPending = async () => {
    if (flushing) return flushing;
    if (!pendingSelection().length) return;
    flushing = (async () => {
      const prepare = w.__chatgptCtlPrepareCodeOutputs;
      if (typeof prepare !== 'function') throw new Error('Watcher code-output attachment bridge unavailable');
      // Finish any queued database writes before consuming the selected values.
      await Promise.all([...selectionSaves.values()].map(save => save.catch(error => { throw error; })));
      const selection = pendingSelection();
      if (!selection.length) return;
      const result = await prepare({ pageUrl: location.href, selection });
      if (result?.text) appendToComposer(result.text);
      for (const item of selection) { pendingRuns.delete(item.runId); selectionSaves.delete(item.runId); }
    })();
    try { await flushing; } finally { flushing = null; }
  };
  w.__chatgptCtlFlushPendingCodeOutputs = flushPending;
  const sendSelector = 'button[data-testid="send-button"], button[aria-label="Send message" i], button[aria-label="Send" i], button[data-composer-navigation-target="send"]';
  let replaying = false;
  // Capture the browser's own submit, but not the replayed click. Stop on
  // attachment/insert failure rather than silently dropping selected results.
  document.addEventListener('click', async (event) => {
    const button = event.target?.closest?.(sendSelector);
    if (!button || replaying || !pendingSelection().length) return;
    event.preventDefault(); event.stopImmediatePropagation();
    try {
      await flushPending();
      replaying = true;
      button.click();
    } catch (error) {
      console.error('[chatgpt-ctl code-runner] cannot attach selected output:', error);
      window.alert(`Code output could not be attached: ${String(error)}`);
    } finally { replaying = false; }
  }, true);
  document.addEventListener('keydown', async (event) => {
    if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.altKey || event.metaKey || event.isComposing || replaying || !pendingSelection().length) return;
    if (!event.target?.closest?.('[contenteditable="true"],textarea')) return;
    event.preventDefault(); event.stopImmediatePropagation();
    try {
      await flushPending();
      replaying = true;
      const button = document.querySelector(sendSelector);
      if (!button) throw new Error('Send button unavailable');
      button.click();
    } catch (error) {
      console.error('[chatgpt-ctl code-runner] cannot attach selected output:', error);
      window.alert(`Code output could not be attached: ${String(error)}`);
    } finally { replaying = false; }
  }, true);
  // ANSI SGR interpreter; styles are represented by DOM spans, never innerHTML.
  // The pending escape buffer permits sequences split across process chunks.
  const ansiColors = ['#1b1b1b','#cc5555','#56d48b','#d5ba62','#6c9fff','#b78cff','#69ccd3','#dadada'];
  const appendAnsi = (state, chunk) => {
    const pre = state.pre;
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
      pre.appendChild(span);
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
    if (wasBottom) pre.scrollTop = pre.scrollHeight;
  };
  w.__chatgptCtlCodeRunnerChunk = (id, stream, chunk) => {
    const run = activeRuns.get(id);
    if (!run || (stream !== 'stdout' && stream !== 'stderr')) return;
    const state = run[stream];
    const text = String(chunk);
    state.raw += text;
    state.count.textContent = counters(state.raw.replace(/\x1b\[[0-9;]*m/g, ''));
    appendAnsi(state, text);
  };
  const makeStreamPanel = (root) => {
    const old = root.nextElementSibling;
    if (old?.classList?.contains('chatgpt-ctl-stream')) old.remove();
    const panel = document.createElement('details');
    panel.open = true;
    panel.className = 'chatgpt-ctl-stream';
    const summary = document.createElement('summary');
    summary.textContent = 'Live output · running';
    panel.appendChild(summary);
    const tabs = document.createElement('div');
    tabs.className = 'stream-tabs';
    panel.appendChild(tabs);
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
      setShareSelected(share, true, stream);
      tabs.appendChild(share);
      const pre = document.createElement('pre');
      pre.setAttribute('role', 'tabpanel');
      if (stream === 'stderr') pre.className = 'stream-stderr';
      panel.appendChild(pre);
      states[stream] = { pre, tab, count, share, raw: '', pending: '', fg: null, bg: null, bold: false };
      tab.addEventListener('click', () => selectTab(stream));
    }
    selectTab('stdout');
    root.insertAdjacentElement('afterend', panel);
    return { panel, summary, ...states };
  };
  const decorate = () => {
    if (!/^https:\/\/chatgpt\.com(?:\/|$)/.test(location.href)) return;
    ensureCss();
    for (const root of document.querySelectorAll('[data-code-block="true"]')) {
      const lang = language(root);
      if (!lang) continue;
      const label = languageLabel(root);
      if (label) label.style.setProperty('color', lang === 'sql' ? '#b78cff' : '#56d48b', 'important');
      const controls = root.querySelector('[data-code-block-controls="true"]');
      if (!controls || controls.querySelector('[data-chatgpt-ctl-run]')) continue;
      const edit = document.createElement('button');
      edit.type = 'button';
      edit.dataset.chatgptCtlEdit = lang;
      edit.textContent = '✎';
      edit.setAttribute('aria-label', `Edit ${lang.toUpperCase()} to execute`);
      edit.title = `Edit the executable ${lang.toUpperCase()} copy (original chat code is preserved)`;
      const originalCode = root.querySelector('pre code, [data-code-block-content] code');
      if (!originalCode) continue;
      const originalSource = originalCode.textContent || '';
      const originalView = originalCode?.closest('pre') || originalCode;
      const modified = () => getEditedCode(root, lang) !== originalSource;
      const preview = document.createElement('div');
      preview.className = 'chatgpt-ctl-edited-preview';
      preview.dataset.chatgptCtlLocalUi = 'true';
      preview.title = 'Local edited code · double-click to edit';
      preview.hidden = true;
      originalView?.insertAdjacentElement('afterend', preview);
      const copyEdited = document.createElement('button');
      copyEdited.type = 'button'; copyEdited.textContent = 'Copy edited';
      copyEdited.dataset.chatgptCtlLocalUi = 'true';
      copyEdited.title = 'Copy the executable local version';
      copyEdited.addEventListener('click', async event => {
        event.preventDefault(); event.stopPropagation();
        try { await navigator.clipboard.writeText(getEditedCode(root, lang)); }
        catch (error) { window.alert(`Cannot copy edited code: ${String(error)}`); }
      });
      preview.addEventListener('dblclick', () => edit.click());
      const refreshEdit = () => {
        const changed = modified();
        edit.dataset.modified = String(changed);
        copyEdited.hidden = !changed;
        preview.hidden = !changed;
        preview.textContent = changed ? getEditedCode(root, lang) : '';
        originalView?.classList.toggle('chatgpt-ctl-original-hidden', changed);
        edit.title = modified() ? 'Custom executable code saved · click to edit' : 'Edit code before executing';
      };
      let editorPanel = null;
      const closeEditor = () => {
        editorPanel?.remove();
        editorPanel = null;
        edit.setAttribute('aria-pressed', 'false');
        refreshEdit();
      };
      edit.setAttribute('aria-pressed', 'false');
      edit.addEventListener('click', event => {
        event.preventDefault(); event.stopPropagation();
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
        const actions = document.createElement('div');
        actions.className = 'chatgpt-ctl-editor-actions';
        const action = (label, callback) => {
          const button = document.createElement('button');
          button.type = 'button'; button.textContent = label;
          button.addEventListener('click', event => { event.preventDefault(); event.stopPropagation(); callback(); });
          actions.appendChild(button);
        };
        action('Save', () => {
          try { localStorage.setItem(editorKey(root, lang), field.value); }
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
        preview.hidden = true;
        preview.insertAdjacentElement('afterend', panel);
        edit.setAttribute('aria-pressed', 'true');
        field.focus();
      });
      refreshEdit();
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.chatgptCtlRun = lang;
      btn.setAttribute('aria-label', lang === 'sql' ? 'Run SQL with wcc' : 'Run Bash with wcc');
      btn.title = `Execute ${lang.toUpperCase()} via wcc -t ${lang} -o using this chat hook; append output to draft`;
      btn.textContent = '▶';
      const status = document.createElement('span');
      status.dataset.chatgptCtlRunStatus = lang;
      status.setAttribute('aria-live', 'polite');
      status.style.marginLeft = '5px';
      btn.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (btn.disabled) return;
        const code = root.querySelector('pre code, [data-code-block-content] code');
        if (!code) { btn.title = 'Code content not found'; return; }
        if (editorPanel) { window.alert('Save or cancel the open editor before running.'); return; }
        const source = getEditedCode(root, lang);
        if (!source.trim()) return;
        closeEditor();
        btn.disabled = true;
        const runId = `run_${Date.now()}_${Math.random().toString(36).slice(2)}`;
        const live = makeStreamPanel(root);
        activeRuns.set(runId, live);
        btn.replaceChildren();
        const spinner = document.createElement('span');
        spinner.className = 'chatgpt-ctl-run-spinner';
        spinner.setAttribute('aria-hidden', 'true');
        btn.appendChild(spinner);
        btn.setAttribute('aria-label', `Running ${lang.toUpperCase()}`);
        const startedAt = new Date();
        const started = performance.now();
        const updateRunning = () => {
          status.textContent = `Started ${formatClock(startedAt)} · ${formatElapsed(performance.now() - started)}`;
          status.style.color = '';
        };
        updateRunning();
        const ticker = setInterval(updateRunning, 200);
        let exit = null;
        let failed = false;
        try {
          const exec = w.__chatgptCtlRunCodeBlock;
          if (typeof exec !== 'function') throw new Error('Watcher code runner unavailable');
          const result = await exec({ language: lang, code: source, pageUrl: location.href, runId });
          if (!result || !result.streams) throw new Error('Invalid runner result');
          exit = Number(result.exit_code);
          pendingRuns.set(runId, { stdout: live.stdout.share, stderr: live.stderr.share });
          for (const stream of ['stdout', 'stderr']) bindShare(runId, stream, live[stream].share);
          persistedRuns.add(runId);
          // Store live checkbox elements, not their current values: a user can
          // opt in/out at any time before the next submission.
          btn.title = 'Select stdout/stderr; selected output is included with the next message';
        } catch (error) {
          failed = true;
          btn.title = String(error);
          live.summary.title = String(error);
        } finally {
          activeRuns.delete(runId);
          live.summary.textContent = `Live output · ${failed ? 'error' : 'finished'}`;
          clearInterval(ticker);
          const elapsed = formatElapsed(performance.now() - started);
          const completedAt = formatClock(new Date());
          // Distinguish command failure from transport/editor failure. Nonzero
          // exit codes are reported faithfully instead of being called errors.
          const exitLabel = failed || !Number.isInteger(exit) ? 'ERR' : String(exit);
          const success = !failed && exit === 0;
          status.textContent = `Completed ${completedAt} · ${elapsed} `;
          const code = document.createElement('strong');
          code.textContent = `[${exitLabel}]`;
          code.style.color = success ? '#56d48b' : '#ff6874';
          status.appendChild(code);
          btn.replaceChildren(document.createTextNode('▶'));
          btn.setAttribute('aria-label', lang === 'sql' ? 'Run SQL with wcc' : 'Run Bash with wcc');
          btn.disabled = false;
        }
      });
      controls.appendChild(edit);
      controls.appendChild(copyEdited);
      controls.appendChild(btn);
      controls.appendChild(status);
    }
  };
  // A fresh browser document has no pendingRuns. Recover the queue from the
  // watcher's persistent spool and re-bind each record to its source block.
  const restorePending = async () => {
    if (restoring || typeof w.__chatgptCtlListCodeOutputs !== 'function') return;
    restoring = true;
    try {
      const runs = await w.__chatgptCtlListCodeOutputs();
      if (!Array.isArray(runs)) return;
      const occupied = new Set();
      for (const run of runs) {
        if (persistedRuns.has(run.runId)) continue;
        let match = null;
        for (const root of document.querySelectorAll('[data-code-block="true"]')) {
          if (occupied.has(root) || language(root) !== run.language) continue;
          const code = root.querySelector('pre code, [data-code-block-content] code');
          if (getEditedCode(root, run.language).trim() === run.code.trim() || (code?.textContent || '').trim() === run.code.trim()) { match = root; break; }
        }
        if (!match) continue;
        occupied.add(match);
        const live = makeStreamPanel(match);
        live.summary.textContent = `Saved output · ${new Date(run.finishedAt).toLocaleString()}`;
        const read = w.__chatgptCtlReadCodeOutputPreview;
        for (const stream of ['stdout', 'stderr']) {
          const state = live[stream];
          setShareSelected(state.share, stream === 'stdout' ? run.includeStdout : run.includeStderr, stream);
          bindShare(run.runId, stream, state.share);
          if (typeof read === 'function') {
            const preview = await read(run.runId, stream);
            state.raw = String(preview);
            state.count.textContent = counters(state.raw.replace(/\x1b\[[0-9;]*m/g, ''));
            appendAnsi(state, state.raw);
          }
          if (run[stream]?.bytes > 160000 || run[stream]?.truncated)
            appendAnsi(state, `\n[preview limited; ${run[stream].bytes} bytes saved]\n`);
        }
        pendingRuns.set(run.runId, { stdout: live.stdout.share, stderr: live.stderr.share });
        persistedRuns.add(run.runId);
      }
    } catch (error) {
      console.error('[chatgpt-ctl code-runner] restore pending output failed:', error);
    } finally { restoring = false; }
  };
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; decorate(); void restorePending(); });
  };
  const observer = new MutationObserver(schedule);
  const init = () => {
    observer.observe(document.documentElement, { childList: true, subtree: true });
    decorate();
    void restorePending();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
}
