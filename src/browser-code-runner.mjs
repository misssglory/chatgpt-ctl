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
      [data-chatgpt-ctl-run] { display:inline-flex;align-items:center;justify-content:center;min-width:24px;height:24px;padding:2px 5px;border:1px solid currentColor;border-radius:6px;cursor:pointer;font:inherit;line-height:1; }
      [data-chatgpt-ctl-run]:disabled { opacity:.7;cursor:progress; }
      .chatgpt-ctl-run-spinner { width:13px;height:13px;display:inline-block;border:2px solid currentColor;border-right-color:transparent;border-radius:50%;animation:chatgpt-ctl-run-spin .7s linear infinite; }
      [data-chatgpt-ctl-run-status] { font:inherit;font-size:12px;white-space:nowrap;opacity:.92;font-variant-numeric:tabular-nums; }
      .chatgpt-ctl-stream { margin:8px 0 12px;border:1px solid #444;border-radius:8px;background:#0c0c0c;color:#ddd;overflow:hidden; }
      .chatgpt-ctl-stream summary { cursor:pointer;padding:7px 10px;font:12px monospace;color:#aaa;user-select:none; }
      .chatgpt-ctl-stream pre { margin:0;padding:10px;overflow:auto;max-height:350px;white-space:pre-wrap;overflow-wrap:anywhere;font:12px/1.45 monospace; }
      .chatgpt-ctl-stream .stream-stderr { border-top:1px solid #383838;color:#ff9b9b; }
      .chatgpt-ctl-stream .stream-tag { display:block;padding:4px 10px;background:#191919;font:11px monospace;color:#999; }
      .chatgpt-ctl-stream .stream-stderr-tag { color:#ff9b9b; }

    `;
    (document.head || document.documentElement).appendChild(style);
  };
  const activeRuns = new Map();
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
    appendAnsi(run[stream], String(chunk));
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
    const states = {};
    for (const stream of ['stdout', 'stderr']) {
      const tag = document.createElement('span');
      tag.className = 'stream-tag' + (stream === 'stderr' ? ' stream-stderr-tag' : '');
      tag.textContent = stream;
      panel.appendChild(tag);
      const pre = document.createElement('pre');
      if (stream === 'stderr') pre.className = 'stream-stderr';
      panel.appendChild(pre);
      states[stream] = { pre, pending: '', fg: null, bg: null, bold: false };
    }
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
        const source = code.innerText || code.textContent || '';
        if (!source.trim()) return;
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
          if (!result || typeof result.output !== 'string') throw new Error('Invalid runner result');
          exit = Number(result.exit_code);
          const output = `${lang.toUpperCase()} result (exit ${result.exit_code}, cwd ${result.cwd}, nix ${result.nix_flake}):\n${(result.output || '(no output)').replace(/\x1b\[[0-9;]*m/g, '')}`;
          appendToComposer(output);
          btn.title = 'Execution output appended to the current draft';
        } catch (error) {
          failed = true;
          btn.title = String(error);
          try { appendToComposer(`${lang.toUpperCase()} execution failed: ${String(error)}`); } catch { /* preserve draft */ }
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
      controls.appendChild(btn);
      controls.appendChild(status);
    }
  };
  let scheduled = false;
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; decorate(); });
  };
  const observer = new MutationObserver(schedule);
  const init = () => {
    observer.observe(document.documentElement, { childList: true, subtree: true });
    decorate();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init, { once: true });
  else init();
}
