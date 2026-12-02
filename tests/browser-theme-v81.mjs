import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { normalizedChatTheme, chatThemeCss } from '../src/browser-theme.mjs';

const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const config = readFileSync(new URL('../config.toml', import.meta.url), 'utf8');
test('disabled by default; enabled black/red Nerd Font appearance', () => {
  assert.equal(chatThemeCss(), '');
  const css = chatThemeCss({enabled:true, background:'#000000',question_background:'#000000',question_border:'#923943',font_family:'JetBrainsMono Nerd Font'});
  assert.match(css, /background-color: #000000 !important/);
  assert.match(css, /background: #000000 !important/);
  assert.match(css, /border: 1px solid #923943 !important/);
  assert.match(css, /"JetBrainsMono Nerd Font", monospace/);
  assert.match(css, /data-user-message-bubble/);
});
test('sanitize theme config and bound border width', () => {
  assert.throws(() => normalizedChatTheme({question_border:'red'}), /#RRGGBB/);
  assert.throws(() => normalizedChatTheme({font_family:'font; } body { display:none'}), /font family/);
  assert.throws(() => normalizedChatTheme({question_border_width:20}), /0\.\.8/);
});
test('browser init and already-open page both receive configured theme', () => {
  assert.match(source, /context\.addInitScript\(installChatTheme, appearanceCss\)/);
  assert.match(source, /page\.evaluate\(installChatTheme, appearanceCss\)/);
  assert.match(source, /normalizedChatTheme\(cfg\.appearance\)/);
  assert.match(config, /\[appearance\]/);
});
