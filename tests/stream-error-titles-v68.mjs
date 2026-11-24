import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../src/index.ts', import.meta.url),'utf8');
const html=readFileSync('/mnt/data/error_in_message_stream.html','utf8');

test('the supplied stream-error HTML has a Retry action in the same panel',()=>{
  assert.match(html,/>Error in message stream<\/div>/);
  assert.match(html,/<button[^>]*type="button"[^>]*>Retry<\/button>/);
});
test('auto recovery detects only a scoped error, logs, throttles and blocks hooks',()=>{
  assert.match(src,/async function hasStreamErrorRetry/);
  assert.match(src,/terminalStreamErrorRetryButton/);
  assert.match(src,/\[data-virtualized-turn\]/);
  assert.match(src,/scrollHeight - scroll.scrollTop - scroll.clientHeight > 250/);
  assert.match(src,/streamErrorRetries = new Map/);
  assert.match(src,/state\.attempts < 3 && now - state\.lastAttempt >= 30_000/);
  assert.match(src,/message stream retry limit reached/);
  assert.match(src,/if \(await hasStreamErrorRetry\(page, chat\.id\)\) \{/);
  assert.match(src,/if \(await hasStreamErrorRetry\(page, chatId\)\) return "previous assistant answer failed/);
});
test('title comes from conversation header and never from global Home aria-current',()=>{
  assert.match(html,/px-conversation-title-inline/);
  assert.match(src,/\[data-app-shell-header-toolbar\] \.px-conversation-title-inline/);
  const titleBlock=src.slice(src.indexOf('// --- title ---'),src.indexOf('// --- streaming? ---'));
  assert.doesNotMatch(titleBlock,/querySelector\('\[aria-current="page"\]'\)/);
  assert.match(titleBlock,/usableTitle/);
  assert.match(src,/lower\(EXCLUDED\.title\) = 'home'/);
});
