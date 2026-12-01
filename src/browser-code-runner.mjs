/**
 * Browser-side, opt-in code block controls. Called using Playwright addInitScript
 * and evaluate: must remain self-contained (no closure dependencies).
 */
export function installCodeRunnerButtons() {
  const w = window;
  if (w.__chatgptCtlCodeRunnerInstalled) return;
  w.__chatgptCtlCodeRunnerInstalled = true;

  const language = (root) => {
    const toolbar = root.querySelector('[data-code-block-controls="true"]');
    const heading = toolbar?.parentElement?.parentElement;
    const first = heading?.querySelector(':scope > div.min-w-0')?.textContent?.trim() ||
      heading?.querySelector('[class*="truncate"]')?.textContent?.trim() || '';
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

  const decorate = () => {
    if (!/^https:\/\/chatgpt\.com(?:\/|$)/.test(location.href)) return;
    for (const root of document.querySelectorAll('[data-code-block="true"]')) {
      const lang = language(root);
      if (!lang) continue;
      const controls = root.querySelector('[data-code-block-controls="true"]');
      if (!controls || controls.querySelector('[data-chatgpt-ctl-run]')) continue;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.dataset.chatgptCtlRun = lang;
      btn.setAttribute('aria-label', lang === 'sql' ? 'Run SQL with wcc' : 'Run Bash with wcc');
      btn.title = `Execute ${lang.toUpperCase()} via wcc -t ${lang} -o using this chat hook; append output to draft`;
      btn.textContent = lang === 'sql' ? 'Run SQL' : 'Run Bash';
      btn.style.cssText = 'cursor:pointer;border:1px solid currentColor;border-radius:8px;padding:3px 8px;font:inherit;white-space:nowrap;';
      btn.addEventListener('click', async (event) => {
        event.preventDefault();
        event.stopPropagation();
        if (btn.disabled) return;
        const code = root.querySelector('pre code, [data-code-block-content] code');
        if (!code) { btn.title = 'Code content not found'; return; }
        const source = code.innerText || code.textContent || '';
        if (!source.trim()) return;
        btn.disabled = true;
        const label = btn.textContent;
        btn.textContent = 'Running…';
        try {
          const exec = w.__chatgptCtlRunCodeBlock;
          if (typeof exec !== 'function') throw new Error('Watcher code runner unavailable');
          const result = await exec({ language: lang, code: source, pageUrl: location.href });
          if (!result || typeof result.output !== 'string') throw new Error('Invalid runner result');
          const text = `${lang.toUpperCase()} result (exit ${result.exit_code}, cwd ${result.cwd}, nix ${result.nix_flake}):\n${result.output || '(no output)'}`;
          appendToComposer(text);
          btn.title = 'Execution output appended to the current draft';
          btn.textContent = 'Appended ✓';
        } catch (error) {
          btn.title = String(error);
          btn.textContent = 'Failed ✕';
          // Report the error without replacing existing draft text.
          try { appendToComposer(`${lang.toUpperCase()} execution failed: ${String(error)}`); } catch { /* preserve draft */ }
        } finally {
          btn.disabled = false;
          setTimeout(() => { if (btn.isConnected) btn.textContent = label; }, 2500);
        }
      });
      controls.appendChild(btn);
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
