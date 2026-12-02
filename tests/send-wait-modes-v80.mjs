import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../src/index.ts',import.meta.url),'utf8');
const ctl=readFileSync(new URL('../ctl/src/main.rs',import.meta.url),'utf8');

test('send defaults to immediate mode, with optional answer and hook gates',()=>{
  assert.match(ctl,/long = "wait"[^\n]*value_parser = \["none", "wait-for-answer", "wait-for-hook"\], default_value = "none"/);
  assert.match(src,/type SendWaitMode = "none" \| "wait-for-answer" \| "wait-for-hook"/);
  assert.match(src,/if \(!draft && !body\.new_chat && sendWait !== "none"\)/);
  assert.match(src,/await waitForSendGate\(page, requestedChatId \|\| normalizeUuid\(page\.url\(\)\) \|\| "", sendWait\)/);
  assert.match(src,/const sendGateReason = async \(page: Page, mode: SendWaitMode = "wait-for-hook"\)/);
  assert.match(src,/if \(mode === "none"\) return null/);
  assert.match(src,/if \(mode === "wait-for-hook"\) \{\s*if \(sendGate\.activeHooks/);
  assert.match(src,/if \(!latest \|\| !latest\.completed\) return "awaiting previous assistant answer \(including any build-log reply\)"/);
  assert.match(src,/sendGate\.checkedAssistants\.get\(chatId\) !== latest\.id/);
  assert.match(ctl,/from_secs\(70 \* 60\)/);
});
test('continuation accepts current focus without an argument, and open-pane indices',()=>{
  assert.match(ctl,/long = "continue-from"[^\n]*num_args = 0\.\.=1, default_missing_value = "current", allow_hyphen_values = true/);
  assert.match(ctl,/Some\(spec\) => Some\(resolve_live_chat_selector\(&url, &spec\)\.await\?\)/);
  assert.match(ctl,/if spec\.eq_ignore_ascii_case\("current"\)/);
  assert.match(ctl,/if let Some\(index\) = parse_chat_index\(spec\)\?/);
  assert.match(src,/files\.push\(await createContinuationArchive\(configPath, previousHook\)\)/);
  assert.match(src,/await transferContinuationHook\(sql, continueFrom, acquiredChatId\)/);
});
