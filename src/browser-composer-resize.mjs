/** Resize the live question composer without moving/replacing the editor.
 * Self-contained for Playwright addInitScript and page.evaluate.
 */
export function installComposerResize(origin) {
  if (location.origin !== origin || window.__ctlComposerResizeInstalled) return;
  window.__ctlComposerResizeInstalled = true;
  const key = 'chatgpt-ctl:composer-height-v2'; // reset the old fixed-height preference
  const minHeight = 48;
  const editorSelector = '[contenteditable="true"][data-composer-markdown], .ProseMirror[contenteditable="true"][role="textbox"], #prompt-textarea[contenteditable="true"], textarea#prompt-textarea';
  const hiddenSelector = '[inert], [data-app-shell-active-page="false"], [hidden], [aria-hidden="true"]';
  const controls = 'button,input,select,[role="button"],[data-composer-footer-responsive],.composer-attachment-surface';
  let preferred = null;
  try {
    const saved = Number(localStorage.getItem(key));
    if (Number.isFinite(saved) && saved >= minHeight) preferred = saved;
  } catch {}
  let editor = null, surface = null, wrappers = [], grip = null, drag = null, lastTap = 0, frame = 0, observer, manualLock = false;
  const visible = node => node.isConnected && node.getClientRects().length &&
    !node.closest(hiddenSelector) && getComputedStyle(node).visibility !== 'hidden';
  const findComposer = () => {
    for (const candidate of document.querySelectorAll(editorSelector)) {
      if (!visible(candidate)) continue;
      const scope = candidate.closest('[data-chatgpt-composer],[data-codex-composer-root]') ||
        (candidate.matches('#prompt-textarea,[data-composer-markdown]') ? candidate.closest('form') : null);
      if (!scope || scope.closest(hiddenSelector)) continue;
      const box = candidate.closest('[data-composer-surface-variant],[class*="ComposerLayoutRoot-"]') ||
        candidate.closest('form [class*="bg-token-bg-primary"]');
      const host = box && scope.contains(box) ? box : scope;
      if (host !== candidate && visible(host)) return {editor:candidate,surface:host};
    }
    return null;
  };
  const visibleDraftHeight = () => {
    if (!editor || !surface) return minHeight;
    let height = editor.getBoundingClientRect().height;
    // In the native auto-size layout the editable can be much taller than
    // its capped scrollport. Start a drag from the visible area, not content.
    for (let p = editor.parentElement; p && p !== surface; p = p.parentElement) {
      const style = getComputedStyle(p);
      if (/auto|scroll|hidden|clip/.test(style.overflowY) || (style.maxHeight && style.maxHeight !== 'none')) {
        const area = p.clientHeight || p.getBoundingClientRect().height;
        if (area > 0) height = Math.min(height, area);
      }
    }
    return height;
  };
  const measureLimit = () => {
    if (!editor || !surface) return minHeight;
    // Leave room for the conversation and for native attachment/action rows.
    const chrome = Math.max(0, surface.getBoundingClientRect().height - visibleDraftHeight());
    const viewport = window.visualViewport?.height || innerHeight;
    return Math.max(minHeight, Math.floor(viewport * .70 - chrome));
  };
  const clamp = value => Math.round(Math.max(minHeight, Math.min(measureLimit(), value)));
  const clearEditor = () => {
    if (editor) {
      editor.removeAttribute('data-ctl-composer-resized');
      editor.style.removeProperty('--ctl-composer-draft-height');
      editor.style.removeProperty('--ctl-composer-draft-max');
      editor.removeAttribute('data-ctl-composer-drag-height');
    }
    for (const wrapper of wrappers) wrapper.removeAttribute('data-ctl-composer-resize-wrapper');
    wrappers = [];
  };
  const applyHeight = () => {
    if (!editor || !surface) return;
    const requested = drag?.moved ? drag.height : preferred;
    // Unset preference leaves native auto sizing intact. For a manually resized
    // editor, the preference is a minimum, not a fixed height.
    if (requested === null) {clearEditor();return;}
    // Some native layouts cap an overflow wrapper instead of the editor.
    // Release only text-only ancestors, never the outer surface or action rows.
    const value = clamp(requested) + 'px';
    const next = [];
    for (let p = editor.parentElement; p && p !== surface; p = p.parentElement) {
      if (p.querySelector(controls)) break;
      const style = getComputedStyle(p);
      if (wrappers.includes(p) || /auto|scroll/.test(style.overflowY) || (style.maxHeight && style.maxHeight !== 'none') ||
          (/hidden|clip/.test(style.overflowY) && p.clientHeight > 0 && p.clientHeight < editor.getBoundingClientRect().height)) next.push(p);
    }
    for (const previous of wrappers) if (!next.includes(previous)) previous.removeAttribute('data-ctl-composer-resize-wrapper');
    for (const wrapper of next) if (!wrapper.hasAttribute('data-ctl-composer-resize-wrapper')) wrapper.setAttribute('data-ctl-composer-resize-wrapper','');
    wrappers = next;
    if (editor.style.getPropertyValue('--ctl-composer-draft-height') !== value) editor.style.setProperty('--ctl-composer-draft-height',value);
    const max=measureLimit()+'px';if(editor.style.getPropertyValue('--ctl-composer-draft-max')!==max)editor.style.setProperty('--ctl-composer-draft-max',max);
    if(drag?.moved||manualLock)editor.setAttribute('data-ctl-composer-drag-height','');else editor.removeAttribute('data-ctl-composer-drag-height');
    if (!editor.hasAttribute('data-ctl-composer-resized')) editor.setAttribute('data-ctl-composer-resized','');
  };
  const save = value => {
    preferred = value;
    try {
      if (value === null) localStorage.removeItem(key);
      else localStorage.setItem(key,String(value));
    } catch {}
  };
  const schedule = () => {
    if (!frame) frame = requestAnimationFrame(sync);
  };
  const finish = (commit) => {
    if (!drag) return;
    const {id,moved,height} = drag;
    drag = null;
    grip?.removeAttribute('data-dragging');
    if (grip?.hasPointerCapture(id)) grip.releasePointerCapture(id);
    if (commit && moved) {manualLock=true;save(clamp(height));}
    schedule();
  };
  const reset = () => {
    finish(false);
    lastTap = 0;manualLock=false;
    save(null);
    clearEditor();
    schedule();
  };
  const makeGrip = () => {
    const style = document.createElement('style');
    style.id = 'ctl-composer-resize-style';
    style.dataset.chatgptCtlLocalUi = '';
    style.textContent = [
      '[data-ctl-composer-resized]{box-sizing:border-box!important;height:auto!important;min-height:var(--ctl-composer-draft-height)!important;max-height:var(--ctl-composer-draft-max)!important;overflow-y:auto!important;overscroll-behavior-y:contain;resize:none!important;flex:0 0 auto!important;}',
      '[data-ctl-composer-drag-height]{height:var(--ctl-composer-draft-height)!important;max-height:var(--ctl-composer-draft-height)!important;}',
      '[data-ctl-composer-resize-wrapper]{height:auto!important;min-height:min-content!important;max-height:none!important;overflow-y:visible!important;flex-shrink:0!important;}',
      '#ctl-composer-resize-grip{position:fixed;z-index:2147483640;width:28px;height:20px;box-sizing:border-box;display:grid;place-items:center;padding:0;border:1px solid #ffffff40;border-radius:5px 5px 2px 2px;background:#1b1b1b;color:#b9b9b9;cursor:ns-resize;touch-action:none;user-select:none;transition:background .12s,color .12s,border-color .12s;}',
      '#ctl-composer-resize-grip::after{content:"";width:13px;height:5px;border-top:1px solid currentColor;border-bottom:1px solid currentColor;box-sizing:border-box;}',
      '#ctl-composer-resize-grip:hover,#ctl-composer-resize-grip:focus-visible,#ctl-composer-resize-grip[data-dragging]{color:#fff;border-color:#aaa;background:#353535;outline:none;}',
      '#ctl-composer-resize-grip[hidden]{display:none!important;}',
      '@media(prefers-reduced-motion:reduce){#ctl-composer-resize-grip{transition:none;}}',
    ].join('\n');
    document.head.append(style);
    grip = document.createElement('button');
    grip.id = 'ctl-composer-resize-grip';
    grip.type = 'button';
    grip.hidden = true;
    grip.dataset.chatgptCtlLocalUi = '';
    grip.setAttribute('aria-label','Resize question composer');
    grip.title = 'Drag up/down to resize question · Double-click or Home to reset';
    const consume = event => {event.preventDefault();event.stopPropagation();};
    grip.addEventListener('pointerdown', event => {
      if (event.button !== 0 || !editor || !surface || !visible(editor) || drag) return;
      consume(event); // keep the draft's selection/caret
      drag = {id:event.pointerId,y:event.clientY,start:visibleDraftHeight(),moved:false,height:0};
      grip.setPointerCapture(event.pointerId);
      grip.setAttribute('data-dragging','');
    });
    grip.addEventListener('pointermove', event => {
      if (!drag || event.pointerId !== drag.id) return;
      consume(event);
      const delta = drag.y - event.clientY;
      if (!drag.moved && Math.abs(delta) < 3) return;
      drag.moved = true;
      drag.height = clamp(drag.start + delta);
      schedule();
    });
    grip.addEventListener('pointerup', event => {
      if (drag?.id !== event.pointerId) return;
      consume(event);
      const moved = drag.moved;
      finish(true);
      // A prevented pointerdown may suppress compatibility mouse events.
      // Recognize a double tap here as well as native dblclick.
      if (moved) lastTap = 0;
      else {
        const now = Date.now();
        if (lastTap && now - lastTap < 400) {lastTap = 0;reset();}
        else lastTap = now;
      }
    });
    grip.addEventListener('pointercancel', event => {if (drag?.id === event.pointerId) finish(false);});
    grip.addEventListener('lostpointercapture', event => {if (drag?.id === event.pointerId) finish(false);});
    grip.addEventListener('click',consume);
    grip.addEventListener('dblclick',event=>{consume(event);reset();});
    grip.addEventListener('keydown',event=>{
      if (!editor || !['ArrowUp','ArrowDown','Home','Escape'].includes(event.key)) return;
      consume(event);
      if (event.key === 'Home') reset();
      else if (event.key === 'Escape') finish(false);
      else {
        const height = visibleDraftHeight();
        manualLock=true;save(clamp(height + (event.key === 'ArrowUp' ? 1 : -1) * (event.shiftKey ? 80 : 24)));
        schedule();
      }
    });
    document.body.append(grip);
  };
  function sync() {
    frame = 0;
    if (!document.body || !document.head) return;
    if (!grip) makeGrip();
    const found = findComposer();
    if ((found?.editor ?? null) !== editor || (found?.surface ?? null) !== surface) {
      finish(false);
      clearEditor();
      observer?.disconnect();
      manualLock=false;
      editor = found?.editor ?? null;
      surface = found?.surface ?? null;
      if (editor) {
        observer?.observe(editor);
        observer?.observe(surface);
      }
    }
    if (!editor || !surface) {grip.hidden = true;return;}
    applyHeight();
    const rect = surface.getBoundingClientRect();
    grip.hidden = rect.bottom <= 0 || rect.top >= innerHeight || rect.right <= 0 || rect.left >= innerWidth;
    if (grip.hidden) {finish(false);return;}
    const x = Math.max(2,Math.min(innerWidth - 30, rect.right - 34));
    const y = Math.max(2,Math.min(innerHeight - 22, rect.top - 16));
    // The overlay does not occupy a native grid/flex cell or change its size.
    grip.style.left = x + 'px';
    grip.style.top = y + 'px';
  }
  const init = () => {
    if (window.ResizeObserver) observer = new ResizeObserver(schedule);
    new MutationObserver(records=>{
      if (records.some(record=>!record.target.closest?.('[data-chatgpt-ctl-local-ui]'))) schedule();
    }).observe(document.documentElement,{childList:true,subtree:true,attributes:true,attributeFilter:['inert','hidden','aria-hidden','data-app-shell-active-page']});
    window.addEventListener('resize',schedule);
    document.addEventListener?.('input',event=>{if(editor?.contains(event.target)||event.target===editor){manualLock=false;schedule();}},true);
    window.visualViewport?.addEventListener('resize',schedule);
    window.addEventListener('scroll',schedule,true);
    window.addEventListener('blur',()=>finish(false));
    sync();
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded',init,{once:true});
  else init();
}
