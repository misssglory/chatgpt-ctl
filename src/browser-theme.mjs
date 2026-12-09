/** Optional ChatGPT transcript appearance overrides (no external CSS assets). */
const HEX = /^#[0-9a-fA-F]{6}$/;

export function normalizedChatTheme(raw = {}) {
  const chat = raw.chat ?? {};
  const user = raw.user_message ?? {};
  const composer = raw.composer ?? {};
  const layout = raw.layout ?? {};
  const code = raw.code ?? {};
  const hook = raw.hook ?? {};
  const log = hook.log ?? {};
  const theme = {
    enabled: raw.enabled ?? false,
    cursor_glow: raw.cursor_glow ?? true,
    background: chat.background ?? raw.background ?? '#000000',
    question_background: user.background ?? raw.question_background ?? '#000000',
    question_border: user.border ?? raw.question_border ?? '#ffffff',
    question_text_accent: user.text_accent ?? false,
    question_border_width: user.border_width ?? raw.question_border_width ?? 1,
    font_family: chat.font_family ?? raw.font_family ?? 'JetBrainsMono Nerd Font',
    full_width: layout.full_width ?? raw.full_width ?? true,
    edge_margin: layout.edge_margin ?? raw.edge_margin ?? 8,
    composer_opacity: composer.opacity ?? raw.composer_opacity ?? 0.78,
    composer_blur: composer.blur ?? raw.composer_blur ?? 18,
  };
  theme.composer_background = composer.background ?? '#000000';
  theme.composer_border = composer.border ?? theme.question_border;
  theme.composer_border_width = composer.border_width ?? theme.question_border_width;
  theme.code = { background: code.background ?? '#000000', bash_border: code.bash?.border ?? '#56d48b', sql_border: code.sql?.border ?? '#b78cff', python_border: code.python?.border ?? '#e5c34b', border_width: code.border_width ?? 1, output_background: code.output?.background ?? '#000000', selected: code.output?.selected ?? '#56d48b', active: code.output?.active ?? '#84bfff', stderr: code.output?.stderr ?? '#ff9b9b' };
  theme.code.monaco = code.monaco ?? true;
  theme.code.monaco_other = code.other?.monaco ?? true;
  theme.code.other_border = code.other?.border ?? '#666666';
  if(typeof theme.code.monaco_other !== 'boolean')throw new Error('appearance.code.other.monaco must be boolean');
  if (typeof theme.code.monaco !== 'boolean') throw new Error('appearance.code.monaco must be boolean');
  theme.hook = { background: hook.header?.background ?? '#000000', log_background: log.background ?? '#000000', opacity: log.opacity ?? 0.78, blur: log.blur ?? 18, border_width: log.border_width ?? 1, idle: hook.status?.idle ?? '#73b5e0', running: hook.status?.running ?? '#c49c47', completed: hook.status?.completed ?? '#56d48b', failed: hook.status?.failed ?? '#b7545e', aborted: hook.status?.aborted ?? '#b78cff' };
  const checkColor = (name, value) => { if (typeof value !== 'string' || !HEX.test(value)) throw new Error(`appearance.${name} must be a #RRGGBB color`); };
  for (const [k,v] of Object.entries(theme.code)) if (!['border_width','monaco','monaco_other'].includes(k)) checkColor(`code.${k}`,v);
  for (const [k,v] of Object.entries(theme.hook)) if (!['opacity','blur','border_width'].includes(k)) checkColor(`hook.${k}`,v);
  for (const k of ['composer_background','composer_border']) checkColor(k,theme[k]);
  for (const [name,value,max] of [['composer.border_width',theme.composer_border_width,8],['code.border_width',theme.code.border_width,8],['hook.log.border_width',theme.hook.border_width,8],['hook.log.opacity',theme.hook.opacity,1],['hook.log.blur',theme.hook.blur,64]]) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) throw new Error(`appearance.${name} must be 0..${max}`);
  }
  if (typeof theme.question_text_accent !== 'boolean') throw new Error('appearance.user_message.text_accent must be boolean');
  if (typeof theme.cursor_glow !== 'boolean') throw new Error('appearance.cursor_glow must be boolean');
  if (typeof theme.enabled !== 'boolean') throw new Error('appearance.enabled must be boolean');
  for (const key of ['background', 'question_background', 'question_border']) {
    if (typeof theme[key] !== 'string' || !HEX.test(theme[key]))
      throw new Error(`appearance.${key} must be a #RRGGBB color`);
  }
  if (!Number.isInteger(theme.question_border_width) || theme.question_border_width < 0 || theme.question_border_width > 8)
    throw new Error('appearance.question_border_width must be 0..8');
  if (typeof theme.font_family !== 'string' || theme.font_family.length > 120 || !/^[\p{L}\p{N}\s._+\-]+$/u.test(theme.font_family))
    throw new Error('appearance.font_family must be a font family name');
  if (typeof theme.full_width !== 'boolean') throw new Error('appearance.full_width must be boolean');
  for (const [key, max] of [['edge_margin', 64], ['composer_blur', 64], ['composer_opacity', 1]]) {
    if (typeof theme[key] !== 'number' || !Number.isFinite(theme[key]) || theme[key] < 0 || theme[key] > max) throw new Error(`appearance.${key} must be 0..${max}`);
  }
  return theme;
}

export function chatThemeCss(theme) {
  const options = normalizedChatTheme(theme);
  if (!options.enabled) return '';
  const font = JSON.stringify(options.font_family.trim());
  return `
/* chatgpt-history-watcher custom appearance; scoped to the controlled chat */
main[data-app-shell-main-surface],
main[data-app-shell-main-surface] .thread-scroll-container,
main[data-app-shell-main-surface] [data-rail-chat-transcript],
main[data-app-shell-main-surface] [data-thread-user-message-navigation-content],
main[data-app-shell-main-surface] .transcriptContent-l_FOQD {
  background-color: ${options.background} !important;
}
main[data-app-shell-main-surface] [data-user-message-bubble="true"],
main[data-app-shell-main-surface] .bubble-vBnidZ {
  background: ${options.question_background} !important;
  border: ${options.question_border_width}px solid ${options.question_border} !important;
  box-sizing: border-box !important;
  ${options.question_text_accent ? `color: ${options.question_border} !important;` : ""}
}
${options.full_width ? `
/* Both the transcript and its separately sized footer; stay inside the chat pane. */
main[data-app-shell-main-surface] .thread-scroll-container {
  --thread-content-responsive-max-width: 100% !important;
  --user-chat-width: 100% !important;
}
main[data-app-shell-main-surface] [data-thread-user-message-navigation-content],
main[data-app-shell-main-surface] [data-pip-obstacle="thread-footer"] {
  --thread-content-max-width: 100% !important;
  --thread-body-max-width: 100% !important;
  --thread-body-inline-padding: ${options.edge_margin}px !important;
  width: 100% !important;
  max-width: 100% !important;
  padding-inline: ${options.edge_margin}px !important;
  box-sizing: border-box !important;
}
main[data-app-shell-main-surface] :is([data-user-message-bubble="true"], .bubble-vBnidZ) { width:100% !important; max-width:100% !important; align-self:stretch!important; }
main[data-app-shell-main-surface] [data-message-author-role="user"], main[data-app-shell-main-surface] [data-conversation-role="user"] {width:100%!important;max-width:100%!important;}
main[data-app-shell-main-surface] :is(div,section):has(> [data-user-message-bubble="true"]) {width:100%!important;max-width:100%!important;}
/* Legacy web layout uses thread width utility classes instead. */
main [class*="--thread-content-max-width"]:has([data-message-author-role]),
main [class*="--thread-content-max-width"]:has(#prompt-textarea) {
  --thread-content-max-width: 100% !important;
  max-width: 100% !important;
}
` : ''}
main[data-app-shell-main-surface] [data-chatgpt-composer] [class*="ComposerLayoutRoot-"],
main [data-composer-surface-variant]:has([data-composer-markdown]),
main form [data-composer-surface-variant],
main form [class*="bg-token-bg-primary"]:has(#prompt-textarea) {
  background: linear-gradient(155deg, rgba(255,255,255,.065), transparent 55%), color-mix(in srgb, ${options.composer_background} ${options.composer_opacity * 100}%, transparent) !important;
  border: ${options.composer_border_width}px solid ${options.composer_border} !important;
  border-radius: 0 !important;
  width: 100% !important;
  max-width: 100% !important;
  backdrop-filter: blur(${options.composer_blur}px) saturate(135%) !important;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.09), 0 5px 22px rgba(0,0,0,.3) !important;
  box-sizing: border-box !important;
}
${options.full_width ? `
main[data-app-shell-main-surface] [data-pip-obstacle="thread-footer"] {padding-inline:0!important;}
main[data-app-shell-main-surface] [data-chatgpt-composer],
main[data-app-shell-main-surface] [data-chatgpt-composer] [data-composer-surface-variant] {width:100%!important;max-width:100%!important;margin-inline:0!important;}
` : ''}
/* The native footer reserves space below the composer via its pseudo-element. */
main[data-app-shell-main-surface] [data-thread-scroll-footer="true"] {
  --thread-composer-bottom-inset: 0px !important;
  padding-bottom: 0 !important;
  margin-bottom: 0 !important;
}
main[data-app-shell-main-surface] [data-thread-scroll-footer="true"]::after {
  content: none !important;
  height: 0 !important;
  display: none !important;
}
main[data-app-shell-main-surface] :is(.thread-composer-column,[data-pip-obstacle="thread-footer"],[data-chatgpt-composer]) {
  padding-bottom: 0 !important;
  margin-bottom: 0 !important;
}
${options.cursor_glow ? `
:root { --ctl-cursor-glow-enabled: 1; }
[data-ctl-cursor-glow] {position:fixed;inset:0;pointer-events:none;z-index:2147483645;opacity:0;visibility:hidden;transition:opacity .24s ease,visibility 0s linear .24s;background:radial-gradient(circle 180px at var(--ctl-glow-x) var(--ctl-glow-y),color-mix(in srgb,var(--ctl-glow-color) 20%,transparent),transparent 100%);}
[data-ctl-cursor-glow][data-visible="true"] {opacity:1;visibility:visible;transition:opacity .24s ease;}
@media (prefers-reduced-motion: reduce) {[data-ctl-cursor-glow] {display:none!important;}}
` : ''}
/* Override the native surface tokens and its overlay layers in both mounted chat layouts. */
main [data-composer-surface-variant] {
  --color-background-composer-surface: transparent !important;
  --app-color-background-control: transparent !important;
  --app-color-background-control-opaque: transparent !important;
  --app-color-background-elevated-primary: transparent !important;
  --app-color-background-elevated-primary-opaque: transparent !important;
  --color-background-composer-action-bar: transparent !important;
}
main [data-composer-surface-variant]::before,
main [data-composer-surface-variant]::after {
  background: transparent !important;
  border-color: transparent !important;
  box-shadow: none !important;
}
main [data-composer-surface-variant] [data-composer-body],
main [data-composer-surface-variant] [data-composer-input],
main [data-composer-surface-variant] [data-composer-footer-responsive],
main [data-composer-markdown], main #prompt-textarea { background: transparent !important; }
/* Apply to chat and composer, not the sidebar or SVG icons. */
main[data-app-shell-main-surface],
main[data-app-shell-main-surface] button,
main[data-app-shell-main-surface] textarea,
main[data-app-shell-main-surface] input,
main[data-app-shell-main-surface] [contenteditable="true"] {
  font-family: ${font}, monospace !important;
}
`;
}

/** Runs inside Chromium through context.addInitScript and page.evaluate. */
export function installChatTheme(css) {
  if (!css || !/^https:\/\/chatgpt\.com(?:\/|$)/.test(location.href)) return;
  const id = 'chatgpt-watcher-custom-appearance';
  const apply = () => {
    const host = document.head || document.documentElement;
    if (!host) return;
    let style = document.getElementById(id);
    if (!style) {
      style = document.createElement('style');
      style.id = id;
      host.appendChild(style);
    }
    if (style.textContent !== css) style.textContent = css;
  };
  apply();
  // Single viewport overlay, clipped to the hovered surface. Native opaque
  // Monaco layers cannot obscure it; pointer events never hit the overlay.
  if (!window.__ctlCursorGlowInstalled) {
    window.__ctlCursorGlowInstalled = true;
    let glow, frame = 0, target, x = 0, y = 0, px=0, py=0, inside=false;
    const selector = '[data-ctl-code-language], [data-user-message-bubble="true"], .bubble-vBnidZ, [data-composer-surface-variant], [class*="ComposerLayoutRoot-"], #chatgpt-ctl-hook-log, #ctl-question-preview, #ctl-message-queue';
    const hide = () => {target = null; window.__ctlHighlightedCode=null; if (glow) glow.dataset.visible='false';};
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(render);};
    const render = () => {
      frame = 0;
      const next=inside?document.elementFromPoint(x,y)?.closest(selector):null;
      if(next!==target){target=next;px=x;py=y;}
      if (!target?.isConnected || !document.body || !getComputedStyle(document.documentElement).getPropertyValue('--ctl-cursor-glow-enabled').trim()) {hide();return;}
      const r = target.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) {hide();return;}
      if (!glow?.isConnected) {glow=document.createElement('div');glow.dataset.ctlCursorGlow='';glow.dataset.chatgptCtlLocalUi='';glow.setAttribute('aria-hidden','true');document.body.append(glow);}
      const style=getComputedStyle(target);
      const color=style.getPropertyValue('--ctl-code-border').trim() || style.getPropertyValue('--ctl-log-border').trim() || style.borderTopColor || '#ffffff';
      px+=(x-px)*.35;py+=(y-py)*.35;if(Math.abs(x-px)<.5)px=x;if(Math.abs(y-py)<.5)py=y;
      glow.style.setProperty('--ctl-glow-x',`${px}px`);glow.style.setProperty('--ctl-glow-y',`${py}px`);glow.style.setProperty('--ctl-glow-color',color);
      glow.style.clipPath=`inset(${Math.max(0,r.top)}px ${Math.max(0,innerWidth-r.right)}px ${Math.max(0,innerHeight-r.bottom)}px ${Math.max(0,r.left)}px round ${style.borderTopLeftRadius})`;
      glow.dataset.visible='true';window.__ctlHighlightedCode=target.matches('[data-ctl-executable="true"]')?{root:target,url:location.href,x,y}:null;if(px!==x||py!==y)schedule();
    };
    document.addEventListener('pointermove',event=>{x=event.clientX;y=event.clientY;inside=true;schedule();},{passive:true});
    document.addEventListener('pointerleave',()=>{inside=false;hide();});window.addEventListener('blur',()=>{inside=false;hide();});document.addEventListener('scroll',schedule,true);window.addEventListener('resize',schedule);document.addEventListener('pointerover',event=>{x=event.clientX;y=event.clientY;inside=true;schedule();},{passive:true});
  }
  if (!document.head) document.addEventListener('DOMContentLoaded', apply, { once: true });
}
