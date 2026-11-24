import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const src=readFileSync(new URL('../src/index.ts',import.meta.url),'utf8');
const ctl=readFileSync(new URL('../ctl/src/main.rs',import.meta.url),'utf8');

test('hook abort CLI and watcher control endpoint',()=>{
  assert.match(ctl,/Abort\s*\{\s*\/\/\/ Optional UUID/);
  assert.match(ctl,/watcher_request\("POST", "\/hook\/abort"/);
  assert.match(src,/url\.pathname === "\/hook\/abort"/);
  assert.match(src,/running\.controller\.abort\(\)/);
  assert.match(src,/await running\.finished/);
});
test('manual run cancels and awaits old run before replacing it',()=>{
  const abort=src.indexOf('previous.controller.abort()');
  const wait=src.indexOf('await previous.finished',abort);
  const start=src.indexOf('const execution = createHookExecution(chatId)',wait);
  assert.ok(abort>0&&wait>abort&&start>wait);
  assert.match(src,/runHookWithLastZip\(page, chatId, hook, cfg, configPath, execution\.controller\.signal\)/);
});
test('auto hook is tracked and cancellation halts subsequent stages',()=>{
  assert.match(src,/runningHooks\.set\(chat\.id, execution\)/);
  assert.match(src,/runHookForZip\(page, chat\.id, hook, archive, configPath, execution\.controller\.signal\)/);
  assert.match(src,/if \(execution\.controller\.signal\.aborted\)/);
  assert.match(src,/assertHookActive\(hookSignal\)/);
});
test('process group and abort exit safeguard for build',()=>{
  assert.match(src,/\["setsid", \.\.\.cmd\]/);
  assert.match(src,/process\.kill\(-proc\.pid, "SIGTERM"\)/);
  assert.match(src,/hookSignal\?\.addEventListener\("abort", onAbort/);
  assert.match(src,/commandOutput\(command, buildDir, undefined, undefined, hookSignal\)/);
  assert.match(src,/assertHookActive\(hookSignal\);\n      if \(result\.code !== 0\)/);
});
