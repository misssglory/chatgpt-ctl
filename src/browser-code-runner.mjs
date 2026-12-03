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
    `;
    (document.head || document.documentElement).appendChild(style);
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
          const result = await exec({ language: lang, code: source, pageUrl: location.href });
          if (!result || typeof result.output !== 'string') throw new Error('Invalid runner result');
          exit = Number(result.exit_code);
          const output = `${lang.toUpperCase()} result (exit ${result.exit_code}, cwd ${result.cwd}, nix ${result.nix_flake}):\n${result.output || '(no output)'}`;
          appendToComposer(output);
          btn.title = 'Execution output appended to the current draft';
        } catch (error) {
          failed = true;
          btn.title = String(error);
          try { appendToComposer(`${lang.toUpperCase()} execution failed: ${String(error)}`); } catch { /* preserve draft */ }
        } finally {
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
