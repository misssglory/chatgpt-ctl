import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const source = readFileSync(new URL('../src/index.ts', import.meta.url), 'utf8');
const segment = source.slice(source.indexOf('/**\n * A historical failed turn'), source.indexOf('async function hasTimedOutDelivery('));

test('stream errors from historical virtualized turns do not block hooks', () => {
  assert.match(segment, /visibleTurns\[visibleTurns.length - 1\] !== turn/);
  assert.match(segment, /scrollHeight - scroll.scrollTop - scroll.clientHeight > 250/);
  assert.match(segment, /thread.closest\('\[data-mcp-app-scroll-host/);
  assert.match(segment, /\[role="alert"\]/);
  assert.match(segment, /getByRole\("button", \{ name: "Retry", exact: true \}\)/);
});
test('hook polling continues normally unless a terminal stream failure is present', () => {
  const poll = source.slice(source.indexOf('const chat = await scrapeCurrentChat(page);', source.indexOf('await Promise.all(entries.map')));
  assert.match(poll, /if \(await hasStreamErrorRetry\(page, chat.id\)\) \{/);
  assert.match(poll, /const newAssistantMessages = await persistChat/);
  assert.match(poll, /const unseen = autoZipCandidates/);
});
