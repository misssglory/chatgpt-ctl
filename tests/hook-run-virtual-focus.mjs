import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const rust = readFileSync(resolve(root, "ctl/src/main.rs"), "utf8");
const server = readFileSync(resolve(root, "src/index.ts"), "utf8");
const readme = readFileSync(resolve(root, "README.md"), "utf8");

assert.match(rust, /Run\s*\{[\s\S]*?pr: Option<String>[\s\S]*?chat: Option<String>/,
  "hook run chat remains optional with PR selection");
assert.match(rust, /run_hook_request\(chat, pr, &url\)/,
  "dispatcher delegates to watcher");
assert.match(rust, /"chat_id": requested_id, "pr":pr/,
  "watcher receives optional chat and PR selectors");
assert.match(server, /body\.pr === "latest" \? await sql/,
  "latest PR resolves in watcher");
assert.match(server, /new Set\(latest\.map\(row=>row\.url\)\)\.size !== 1/,
  "ambiguous or missing latest PR is rejected");
assert.match(server, /const chatId = requestedChatId \|\| normalizeUuid\(page\.url\(\)\)/,
  "watcher should resolve omitted chat_id from the virtual-focus page URL");
assert.match(server, /const hook = await loadChatHook\(sql, chatId\)/,
  "resolved virtual-focus chat should load its own hook");
assert.match(server, /virtual focus is not on a conversation; use `chatgpt-ctl open <chat>`/,
  "blank pages must fail clearly instead of running another chat's hook");
assert.match(readme, /chatgpt-ctl hook run\s+# run against the virtual-focus chat/,
  "README should document argument-free hook run");

console.log("hook run virtual-focus regression checks passed");
