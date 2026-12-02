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
