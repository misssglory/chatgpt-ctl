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
    global_cursor_glow: raw.global_cursor_glow ?? true,
    global_cursor_glow_color: raw.global_cursor_glow_color ?? "#e65b68",
    global_cursor_glow_radius: raw.global_cursor_glow_radius ?? 85,
    reading_anchor_double_click: raw.reading_anchor_double_click ?? true,
    reading_anchor_ripple: raw.reading_anchor_ripple ?? true,
    reading_anchor_hotkey: raw.reading_anchor_hotkey ?? "Alt+Shift+A",
    reading_anchor_jump_hotkey: raw.reading_anchor_jump_hotkey ?? "Alt+Shift+R",
    background: chat.background ?? raw.background ?? '#000000',
    question_background: user.background ?? raw.question_background ?? '#000000',
    question_border: user.border ?? raw.question_border ?? '#ffffff',
    question_text_accent: user.text_accent ?? false,
    question_border_width: user.border_width ?? raw.question_border_width ?? 1,
    font_family: chat.font_family ?? raw.font_family ?? 'JetBrainsMono Nerd Font',
    full_width: layout.full_width ?? raw.full_width ?? true,
    edge_margin: layout.edge_margin ?? raw.edge_margin ?? 8,
    opacity: raw.opacity ?? 0.3,
    composer_opacity: composer.opacity ?? raw.composer_opacity ?? raw.opacity ?? 0.3,
    composer_blur: composer.blur ?? raw.composer_blur ?? 18,
  };
  theme.composer_background = composer.background ?? '#000000';
  theme.composer_border = composer.border ?? theme.question_border;
  theme.composer_border_width = composer.border_width ?? theme.question_border_width;
  theme.code = { opacity: theme.opacity, background: code.background ?? '#000000', bash_border: code.bash?.border ?? '#56d48b', sql_border: code.sql?.border ?? '#b78cff', python_border: code.python?.border ?? '#e5c34b', border_width: code.border_width ?? 1, output_background: code.output?.background ?? '#000000', selected: code.output?.selected ?? '#56d48b', active: code.output?.active ?? '#84bfff', stderr: code.output?.stderr ?? '#ff9b9b' };
  theme.code.monaco = code.monaco ?? true;
  theme.code.monaco_other = code.other?.monaco ?? true;
  theme.code.other_border = code.other?.border ?? '#666666';
  if(typeof theme.code.monaco_other !== 'boolean')throw new Error('appearance.code.other.monaco must be boolean');
  if (typeof theme.code.monaco !== 'boolean') throw new Error('appearance.code.monaco must be boolean');
  theme.hook = { background: hook.header?.background ?? '#000000', log_background: log.background ?? '#000000', opacity: log.opacity ?? theme.opacity, blur: log.blur ?? 18, border_width: log.border_width ?? 1, idle: hook.status?.idle ?? '#73b5e0', running: hook.status?.running ?? '#c49c47', completed: hook.status?.completed ?? '#56d48b', failed: hook.status?.failed ?? '#b7545e', aborted: hook.status?.aborted ?? '#b78cff' };
  const checkColor = (name, value) => { if (typeof value !== 'string' || !HEX.test(value)) throw new Error(`appearance.${name} must be a #RRGGBB color`); };
  for (const [k,v] of Object.entries(theme.code)) if (!['opacity','border_width','monaco','monaco_other'].includes(k)) checkColor(`code.${k}`,v);
  for (const [k,v] of Object.entries(theme.hook)) if (!['opacity','blur','border_width'].includes(k)) checkColor(`hook.${k}`,v);
  for (const k of ['composer_background','composer_border']) checkColor(k,theme[k]);
  for (const [name,value,max] of [['composer.border_width',theme.composer_border_width,8],['code.border_width',theme.code.border_width,8],['hook.log.border_width',theme.hook.border_width,8],['hook.log.opacity',theme.hook.opacity,1],['hook.log.blur',theme.hook.blur,64]]) {
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > max) throw new Error(`appearance.${name} must be 0..${max}`);
  }
  if (typeof theme.question_text_accent !== 'boolean') throw new Error('appearance.user_message.text_accent must be boolean');
  for (const key of ['reading_anchor_double_click','reading_anchor_ripple']) if(typeof theme[key] !== 'boolean') throw new Error(`appearance.${key} must be boolean`);
  for (const key of ['reading_anchor_hotkey','reading_anchor_jump_hotkey']) {
    const value=theme[key];
    if(typeof value !== 'string') throw new Error(`appearance.${key} must be a string`);
    if(value==='')continue;
    const parts=value.toLowerCase().split('+'); const last=parts.pop();
    if(!/^[a-z0-9]$|^f(?:[1-9]|1[0-2])$/.test(last)||!parts.length||parts.some(p=>!['ctrl','alt','shift','meta'].includes(p))||new Set(parts).size!==parts.length)throw new Error(`Invalid appearance.${key}: ${value}`);
  }
  if(theme.reading_anchor_hotkey && theme.reading_anchor_hotkey.toLowerCase().split('+').sort().join('+')===theme.reading_anchor_jump_hotkey.toLowerCase().split('+').sort().join('+'))throw new Error('Conflicting reading anchor hotkeys');
  checkColor('global_cursor_glow_color',theme.global_cursor_glow_color);
  if(typeof theme.global_cursor_glow !== 'boolean') throw new Error('appearance.global_cursor_glow must be boolean');
  if(!Number.isFinite(theme.global_cursor_glow_radius)||theme.global_cursor_glow_radius<10||theme.global_cursor_glow_radius>400) throw new Error('appearance.global_cursor_glow_radius must be 10..400');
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
  for (const [key, max] of [['edge_margin', 64], ['composer_blur', 64], ['composer_opacity', 1], ['opacity', 1]]) {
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
  background: color-mix(in srgb, ${options.question_background} ${options.opacity*100}%, transparent) !important;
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
:root { --ctl-cursor-glow-enabled: 1; --ctl-global-glow: ${options.global_cursor_glow ? 1 : 0}; --ctl-global-glow-color: ${options.global_cursor_glow_color}; --ctl-global-glow-radius: ${options.global_cursor_glow_radius}px; --ctl-anchor-double-click: ${options.reading_anchor_double_click ? 1 : 0}; --ctl-anchor-ripple: ${options.reading_anchor_ripple ? 1 : 0}; --ctl-anchor-hotkey: ${JSON.stringify(options.reading_anchor_hotkey)}; --ctl-anchor-jump-hotkey: ${JSON.stringify(options.reading_anchor_jump_hotkey)}; }
@property --ctl-glow-color {syntax:"<color>";inherits:false;initial-value:#e65b68;}
@property --ctl-glow-radius {syntax:"<length>";inherits:false;initial-value:85px;}
[data-ctl-cursor-glow] {position:fixed;inset:0;pointer-events:none;z-index:2147483645;opacity:0;visibility:hidden;transition:opacity .24s ease,visibility 0s linear .24s,--ctl-glow-color .18s ease,--ctl-glow-radius .18s ease;background:radial-gradient(circle var(--ctl-glow-radius,180px) at var(--ctl-glow-x) var(--ctl-glow-y),color-mix(in srgb,var(--ctl-glow-color) 20%,transparent),transparent 100%);}
[data-ctl-cursor-glow][data-visible="true"] {opacity:1;visibility:visible;transition:opacity .24s ease,--ctl-glow-color .18s ease,--ctl-glow-radius .18s ease;}
[data-ctl-reading-anchor] {position:fixed;inset:0;pointer-events:none;z-index:2147483644;background:radial-gradient(circle 155px at var(--ctl-anchor-x) var(--ctl-anchor-y),#ed59664d,transparent 100%);}
[data-ctl-reading-anchor]::after {content:"";position:absolute;left:var(--ctl-anchor-x);top:var(--ctl-anchor-y);width:310px;height:310px;border-radius:50%;pointer-events:none;background:radial-gradient(circle,transparent 58%,#ed596655 65%,#ed596699 69%,transparent 73%);transform:translate(-50%,-50%) scale(.08);opacity:0;}
[data-ctl-reading-anchor][data-ripple]::after {animation:ctl-anchor-wave .95s cubic-bezier(.15,.55,.3,1) both;}
@keyframes ctl-anchor-wave {0%{transform:translate(-50%,-50%) scale(.08);opacity:1}70%{opacity:.55}100%{transform:translate(-50%,-50%) scale(1.25);opacity:0}}
@media(prefers-reduced-motion:reduce){[data-ctl-reading-anchor]::after{animation:none!important;}}
[data-ctl-reading-anchor][hidden] {display:none!important;}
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
    const answerSelector='[data-chatgpt-assistant-response], [data-message-author-role="assistant"], [data-conversation-role="assistant"]:not(h4)';
    let anchor, anchorGlow, anchorFrame=0;
    const enabled=()=>!!getComputedStyle(document.documentElement).getPropertyValue('--ctl-cursor-glow-enabled').trim();
    const textNodes=root=>{const walk=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:n=>n.parentElement?.closest('[data-chatgpt-ctl-local-ui],button,svg,script,style,[aria-hidden="true"]')?NodeFilter.FILTER_REJECT:NodeFilter.FILTER_ACCEPT});const nodes=[];while(walk.nextNode())nodes.push(walk.currentNode);return nodes;};
    const identify=root=>root.getAttribute('data-content-search-unit-key')||root.getAttribute('data-chatgpt-search-unit-key')||root.closest('[data-message-id]')?.getAttribute('data-message-id')||root.closest('[data-turn-id]')?.getAttribute('data-turn-id')||null;
    const resolveRoot=()=>{if(!anchor||anchor.url!==location.href)return null;if(anchor.root.isConnected&&(!anchor.id||identify(anchor.root)===anchor.id))return anchor.root;if(!anchor.id)return null;return [...document.querySelectorAll(answerSelector)].find(e=>identify(e)===anchor.id)||null;};
    const locate=()=>{const root=resolveRoot();if(!root)return null;let r=root.getBoundingClientRect();if(anchor.offset!==null){let offset=anchor.offset;for(const n of textNodes(root)){if(offset<n.length){const range=document.createRange();range.setStart(n,offset);range.setEnd(n,offset+1);const rect=range.getBoundingClientRect();if(rect.height){return {root,x:rect.left+rect.width/2,y:rect.top+rect.height/2};}break;}offset-=n.length;}}return {root,x:r.left+Math.min(anchor.dx,r.width),y:r.top+Math.min(anchor.dy,r.height)};};
    const clearAnchor=()=>{anchor=null;anchorGlow?.remove();anchorGlow=null;};
    const drawAnchor=()=>{anchorFrame=0;if(!anchor)return;if(anchor.url!==location.href||!enabled()){clearAnchor();return;}const point=locate();if(!point){if(anchorGlow)anchorGlow.hidden=true;return;}const {root,x,y}=point;const r=root.getBoundingClientRect();if(!anchorGlow?.isConnected){anchorGlow=document.createElement('div');anchorGlow.dataset.ctlReadingAnchor='';anchorGlow.dataset.chatgptCtlLocalUi='';anchorGlow.setAttribute('aria-hidden','true');document.body.append(anchorGlow);if(getComputedStyle(document.documentElement).getPropertyValue('--ctl-anchor-ripple').trim()==='1')anchorGlow.dataset.ripple='';}let top=Math.max(0,r.top),bottom=Math.min(innerHeight,r.bottom),left=Math.max(0,r.left),right=Math.min(innerWidth,r.right);for(let p=root.parentElement;p&&p!==document.body;p=p.parentElement){const cs=getComputedStyle(p);if(/auto|scroll|hidden|clip/.test(cs.overflowY)){const pr=p.getBoundingClientRect();top=Math.max(top,pr.top);bottom=Math.min(bottom,pr.bottom);}if(/auto|scroll|hidden|clip/.test(cs.overflowX)){const pr=p.getBoundingClientRect();left=Math.max(left,pr.left);right=Math.min(right,pr.right);}}anchorGlow.hidden=bottom<=top||right<=left||y<top||y>bottom;anchorGlow.style.clipPath=`inset(${top}px ${Math.max(0,innerWidth-right)}px ${Math.max(0,innerHeight-bottom)}px ${left}px)`;anchorGlow.style.setProperty('--ctl-anchor-x',`${x}px`);anchorGlow.style.setProperty('--ctl-anchor-y',`${y}px`);};
    const scheduleAnchor=()=>{if(anchor&&!anchorFrame)anchorFrame=requestAnimationFrame(drawAnchor);};
    const matchesKey=(event,property)=>{let key;try{key=JSON.parse(getComputedStyle(document.documentElement).getPropertyValue(property).trim());}catch{return false;}if(!key)return false;const parts=key.toLowerCase().split('+');return parts.pop()===event.key.toLowerCase()&&['ctrl','alt','shift','meta'].every(m=>parts.includes(m)===event[m+'Key']);};
    const placeAnchor=(root,x,y)=>{clearAnchor();const r=root.getBoundingClientRect();const caret=document.caretRangeFromPoint?.(x,y);let offset=null;if(caret&&caret.startContainer.nodeType===Node.TEXT_NODE&&root.contains(caret.startContainer)){let count=0;for(const n of textNodes(root)){if(n===caret.startContainer){offset=count+Math.min(caret.startOffset,Math.max(0,n.length-1));break;}count+=n.length;}}anchor={root,id:identify(root),url:location.href,offset,dx:x-r.left,dy:y-r.top};scheduleAnchor();};
    const excludedAnchorTarget='input,textarea,select,button,a,[role="button"],[contenteditable="true"],.monaco-editor,[data-ctl-code-language],pre,code';
    document.addEventListener('dblclick',event=>{if(event.button!==0||!enabled()||getComputedStyle(document.documentElement).getPropertyValue('--ctl-anchor-double-click').trim()!=='1'||event.target?.closest?.(excludedAnchorTarget))return;const root=event.target?.closest?.(answerSelector);if(root)placeAnchor(root,event.clientX,event.clientY);},true);
    document.addEventListener('keydown',event=>{if(event.repeat||event.isComposing||!enabled()||event.target?.closest?.('input,textarea,select,[contenteditable="true"],.monaco-editor'))return;const jump=matchesKey(event,'--ctl-anchor-jump-hotkey');if(jump&&anchor){const point=locate();if(point){event.preventDefault();event.stopPropagation();const root=point.root;let scroller=root.parentElement;while(scroller&&scroller!==document.body&&!(/auto|scroll/.test(getComputedStyle(scroller).overflowY)&&scroller.scrollHeight>scroller.clientHeight))scroller=scroller.parentElement;const bounds=scroller&&scroller!==document.body?scroller.getBoundingClientRect():{top:0,height:innerHeight};const delta=point.y-bounds.top-bounds.height/2;if(scroller&&scroller!==document.body)scroller.scrollBy({top:delta,behavior:'instant'});else window.scrollBy({top:delta,behavior:'instant'});scheduleAnchor();}return;}if(!matchesKey(event,'--ctl-anchor-hotkey'))return;const root=inside?document.elementFromPoint(x,y)?.closest(answerSelector):null;if(!root&&!anchor)return;event.preventDefault();event.stopPropagation();if(anchor){clearAnchor();return;}placeAnchor(root,x,y);},true);
    document.addEventListener('scroll',scheduleAnchor,true);window.addEventListener('resize',scheduleAnchor);
    // Streaming can replace text nodes or shift the reading point without a scroll event.
    setInterval(scheduleAnchor,200);
    const selector = '[data-ctl-code-language], [data-user-message-bubble="true"], .bubble-vBnidZ, [data-composer-surface-variant], [class*="ComposerLayoutRoot-"], #chatgpt-ctl-hook-log, #ctl-question-preview, #ctl-message-queue, '+answerSelector;
    const hide = () => {target = null; window.__ctlHighlightedCode=null; if (glow) glow.dataset.visible='false';};
    const schedule=()=>{if(!frame)frame=requestAnimationFrame(render);};
    const render = () => {
      frame = 0;
      const settings=getComputedStyle(document.documentElement);
      const hit=inside?document.elementFromPoint(x,y):null;
      const next=hit?(hit.closest(selector)||(settings.getPropertyValue('--ctl-global-glow').trim()==='1'?document.documentElement:null)):null;
      if(next!==target){target=next;px=x;py=y;}
      if (!target?.isConnected || !document.body || !getComputedStyle(document.documentElement).getPropertyValue('--ctl-cursor-glow-enabled').trim()) {hide();return;}
      const global=target===document.documentElement;
      const r = global?{top:0,left:0,right:innerWidth,bottom:innerHeight}:target.getBoundingClientRect();
      if (x < r.left || x > r.right || y < r.top || y > r.bottom) {hide();return;}
      if (!glow?.isConnected) {glow=document.createElement('div');glow.dataset.ctlCursorGlow='';glow.dataset.chatgptCtlLocalUi='';glow.setAttribute('aria-hidden','true');document.body.append(glow);}
      const style=getComputedStyle(target);
      const answer=target.matches(answerSelector);
      const color=global?settings.getPropertyValue('--ctl-global-glow-color').trim():answer?'#e65b68':style.getPropertyValue('--ctl-code-border').trim() || style.getPropertyValue('--ctl-log-border').trim() || style.borderTopColor || '#ffffff';
      px+=(x-px)*.35;py+=(y-py)*.35;if(Math.abs(x-px)<.5)px=x;if(Math.abs(y-py)<.5)py=y;
      glow.style.setProperty('--ctl-glow-radius',global?settings.getPropertyValue('--ctl-global-glow-radius').trim():answer?'85px':'180px');
      glow.style.setProperty('--ctl-glow-x',`${px}px`);glow.style.setProperty('--ctl-glow-y',`${py}px`);glow.style.setProperty('--ctl-glow-color',color);
      glow.style.clipPath=`inset(${Math.max(0,r.top)}px ${Math.max(0,innerWidth-r.right)}px ${Math.max(0,innerHeight-r.bottom)}px ${Math.max(0,r.left)}px round ${global?"0px":style.borderTopLeftRadius})`;
      glow.dataset.visible='true';window.__ctlHighlightedCode=target.matches('[data-ctl-executable="true"]')?{root:target,url:location.href,x,y}:null;if(px!==x||py!==y)schedule();
    };
    document.addEventListener('pointermove',event=>{x=event.clientX;y=event.clientY;inside=true;schedule();},{passive:true});
    document.addEventListener('pointerleave',()=>{inside=false;hide();});window.addEventListener('blur',()=>{inside=false;hide();});document.addEventListener('scroll',schedule,true);window.addEventListener('resize',schedule);document.addEventListener('pointerover',event=>{x=event.clientX;y=event.clientY;inside=true;schedule();},{passive:true});
  }
  if (!document.head) document.addEventListener('DOMContentLoaded', apply, { once: true });
}
