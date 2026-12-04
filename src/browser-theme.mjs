/** Optional ChatGPT transcript appearance overrides (no external CSS assets). */
const HEX = /^#[0-9a-fA-F]{6}$/;

export function normalizedChatTheme(raw = {}) {
  const theme = {
    enabled: raw.enabled ?? false,
    background: raw.background ?? '#000000',
    question_background: raw.question_background ?? '#000000',
    question_border: raw.question_border ?? '#923943',
    question_border_width: raw.question_border_width ?? 1,
    font_family: raw.font_family ?? 'JetBrainsMono Nerd Font',
    full_width: raw.full_width ?? true,
    edge_margin: raw.edge_margin ?? 8,
    composer_opacity: raw.composer_opacity ?? 0.78,
    composer_blur: raw.composer_blur ?? 18,
  };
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
main[data-app-shell-main-surface] [data-user-message-bubble="true"] { max-width: 100% !important; }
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
  background: linear-gradient(155deg, rgba(255,255,255,.065), transparent 55%), rgba(0,0,0,${options.composer_opacity}) !important;
  border: ${options.question_border_width}px solid ${options.question_border} !important;
  border-radius: 18px !important;
  backdrop-filter: blur(${options.composer_blur}px) saturate(135%) !important;
  box-shadow: inset 0 1px 0 rgba(255,255,255,.09), 0 5px 22px rgba(0,0,0,.3) !important;
  box-sizing: border-box !important;
}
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
  if (!document.head) document.addEventListener('DOMContentLoaded', apply, { once: true });
}
