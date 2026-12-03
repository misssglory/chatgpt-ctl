import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
const src=readFileSync(new URL('../src/browser-hook-header.mjs',import.meta.url),'utf8');
const watcher=readFileSync(new URL('../src/index.ts',import.meta.url),'utf8');
test('mount in visible modern browser DIV titlebar, preserving legacy fallback',()=>{
  assert.match(src,/data-app-shell-main-titlebar/);
  assert.match(src,/data-app-shell-header-toolbar/);
  assert.match(src,/px-conversation-title-inline/);
  assert.match(src,/getClientRects\(\)/);
  assert.match(src,/title\.closest\('\.text-md'\)/);
});
test('log panel escapes titlebar clipping and repositions on resize',()=>{
  assert.match(src,/position:fixed/);
  assert.match(src,/document\.body\.append\(pane\)/);
  assert.match(src,/positionLog\(root\)/);
  assert.match(src,/addEventListener\('resize'/);
});
test('watcher refresh repairs injected status bridge',()=>{
  assert.match(watcher,/await page\.evaluate\(installBrowserHookHeader\);\s*await page\.evaluate\(\(\{ chatId, data \}\)/);
});
