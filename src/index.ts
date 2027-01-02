import { createSoundPlayer, createAnswerSounds, normalizeSounds, type SoundConfig, type SoundEvent } from "./notification-sounds.mjs";
import { historyViewport, scanHistoryWindows, historyWindowIds } from "./history-rescan.mjs";
import { mergeConversationOrder, observedConversationIds } from "./conversation-order.mjs";
import { continuationHandoff, lastExchange } from "./continuation-handoff.mjs";
import { postgresSafeJson, postgresSafeText } from "./postgres-safe-json.mjs";
import { recoverHookProgress } from "./hook-state-recovery.mjs";
import { GENERATION_SCHEMA, generationEvidence, generationTransition, idleGenerationSample } from "./answer-generation.mjs";
import { createStreamRetryTracker, terminalStreamErrorEvidence } from "./stream-error-retry.mjs";
import { createDriveShare, driveShareConfig, driveLeaf, driveDraftResults, type DriveShareSettings, type DriveResult, type DriveShareConfig } from "./drive-share.mjs";
import { PersistentShell } from "./persistent-shell.mjs";
import { waitForShellHook } from "./shell-hook-gate.mjs";
import { codeExecution, sqlSessionCommand, wccOutputTranscript } from "./code-execution.mjs";
import { checkedExecutionTarget, shellMatchesExecutionTarget, type ExecutionTarget } from "./execution-target.mjs";
import { parseWccConnections, wccConnectionChoice, wccSqlCommand, createWccConnectionQueue, type WccConnection } from "./wcc-connections.mjs";
/**
 * chatgpt-history-watcher
 *
 * Playwright scraper for ChatGPT conversation history, modeled after
 * fomo-trending-watcher:
 *   - login: launch a NORMAL Chromium process with --user-data-dir so Google /
 *            OpenAI auth cookies land in a reusable profile
 *   - watch / once / dump: launchPersistentContext on that same profile
 *   - every completed message is upserted into PostgreSQL
 */

import { TOML } from "bun";
import packageJson from "../package.json";
import { chromium, type BrowserContext, type Download, type Locator, type Page } from "playwright-core";
import { Logger } from "tslog";
import { access, constants, lstat, mkdir, mkdtemp, readdir, rename, rm, readFile, writeFile, open, stat, realpath } from "node:fs/promises";
import { existsSync } from "node:fs";
import path from "node:path";
import os from "node:os";
import { createHash, randomUUID } from "node:crypto";
import postgres from "postgres";
import { zipTargetsAfterCursor, zipTargetIsAfterCursor } from "./zip-cursor.mjs";
import { shouldMarkZipHandled } from "./historical-zip-eligibility.mjs";
import { autoZipCandidates } from "./auto-zip-candidates.mjs";
import { nextZipAutoRetry, pendingZipCandidates } from "./auto-zip-retry.mjs";
import { buildAndMerge, pullLinks, failedPrRevision, changedPrRevision, prTurnEligibility, selectOpenPr, type PrRevision, type PrTurnEligibility } from "./pr-hook.mjs";
import { freshZipCandidates } from "./fresh-zip-candidates.mjs";
import { rememberCompletedAssistantZipMessages, eligibleLateZipMessageIds } from "./late-zip-eligibility.mjs";
import { conversationLengthLimitPattern } from "./conversation-length-limit.mjs";
import { snapshotBrowserDownloads, recoverBrowserDownload } from "./download-fallback.mjs";
import { zipFollowupDecision, zipProvidedForMessages } from "./zip-followup-policy.mjs";
import { monacoBrowserScript } from "./monaco-loader";
import { jsonTextFormat } from "./json-tree.mjs";
import { installCodeRunnerButtons } from "./browser-code-runner.mjs";
import { installComposerResize } from "./browser-composer-resize.mjs";
import { installBrowserHookHeader } from "./browser-hook-header.mjs";
import { normalizedNavigation, installChatNavigation } from "./browser-navigation.mjs";
import { normalizedChatTheme, chatThemeCss, installChatTheme } from "./browser-theme.mjs";
import { isConversationMounted, isShellConversationMounted, isThreadNearEnd, nextInitialReadySample, type InitialReadySample } from "./browser-readiness.mjs";

const log = new Logger({
  type: "pretty",
  name: "chatgpt",
  minLevel: "DEBUG",
  pretty: {
    template: "{{dateIsoStr}}\t{{logLevelName}}\t",
    timeZone: "local",
    style: true,
  },
});

// ---------------------------------------------------------------------------
// Config
// ---------------------------------------------------------------------------

interface Config {
  chatgpt: {
    url: string;
    profile_dir: string;
    poll_ms?: number;
    complete_settle_ms?: number;
    conversation_id?: string;
  };
  browser?: {
    executable_path?: string;
    prefer_system_chromium?: boolean;
    headless?: boolean;
    /** Enable Chromium's own process sandbox (prevents Playwright adding --no-sandbox). */
    chromium_sandbox?: boolean;
    native_window_viewport?: boolean;
    viewport_width?: number;
    viewport_height?: number;
    navigation_timeout_ms?: number;
    selector_timeout_ms?: number;
  };
  database: {
    url?: string;
    host?: string;
    port?: number;
    user?: string;
    password?: string;
    name?: string;
  };
  debug?: { network?: boolean };
  sounds?: SoundConfig;
  favicon?: { animate?: boolean; interval_ms?: number };
  appearance?: Parameters<typeof normalizedChatTheme>[0] & { navigation?: Parameters<typeof normalizedNavigation>[0] };
  downloads?: { directory?: string };
  outputs?: { always_attach_files?: boolean; prepare_on_selection?: boolean; open_previews?: boolean };
  snapshots?: { hotkey?: string; directory?: string };
  drive_share?: DriveShareSettings;
  hooks?: { default_build_command?: string; failure_report_max_chars?: number };
}

interface ScrapedMessage {
  id: string;
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  sequence: number;
  /** Stable ChatGPT turn number when exposed by the DOM; absent means order is unknown. */
  turnOrder?: number;
  /** Native parent question UUID, when the search unit exposes it. */
  questionId?: string;
  pullLinks?: string[];
  /** true when the UI no longer shows a streaming / "stop generating" state */
  completed: boolean;
}

interface ScrapedChat {
  id: string;
  title: string;
  url: string;
  messages: ScrapedMessage[];
  isStreaming: boolean;
  /** The mounted window includes the end of the actual transcript. */
  tailMounted?: boolean;
}

interface SidebarChat {
  id: string;
  title: string;
  url: string;
}

interface BrowserProfile {
  name: string;
  profileDir: string;
}

interface BrowserRuntime extends BrowserProfile {
  context: BrowserContext;
  activePage?: Page;
  lastFocusAt: number;
}

interface VirtualFocus {
  runtime?: BrowserRuntime;
  page?: Page;
  at: number;
  source: "manual" | "ctl";
  /** Per-page timestamps are needed when the previously focused page closes. */
  pageFocusAt: WeakMap<Page, number>;
  /** Persist changes to the open-pane snapshot (debounced by the session store). */
  onChange?: (reason: string) => void;
  /** Startup navigation/focus events must not override the saved virtual focus. */
  restoring?: boolean;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** Merge a staged directory into an existing destination. Directories merge
 * recursively; archive files replace conflicting destination files/directories.
 */
async function mergeDirectoryContents(sourceDir: string, destinationDir: string): Promise<void> {
  await mkdir(destinationDir, { recursive: true });
  const children = await readdir(sourceDir, { withFileTypes: true });
  for (const child of children) {
    const source = path.join(sourceDir, child.name);
    const destination = path.join(destinationDir, child.name);
    let destinationIsDirectory = false;
    try {
      destinationIsDirectory = (await lstat(destination)).isDirectory();
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }

    if (child.isDirectory() && destinationIsDirectory) {
      await mergeDirectoryContents(source, destination);
      await rm(source, { recursive: true, force: true });
      continue;
    }

    // Remove any conflicting file, symlink, or directory before moving the
    // staged entry. This avoids rename(2)'s ENOTEMPTY behavior for dir/dir.
    await rm(destination, { recursive: true, force: true });
    await rename(source, destination);
  }
}

function resolveFromConfig(configPath: string, rel: string): string {
  if (path.isAbsolute(rel)) return rel;
  return path.resolve(path.dirname(configPath), rel);
}

function normalizeBrowserName(raw: string): string {
  const name = raw.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,47}$/.test(name)) {
    throw new Error(`invalid browser name "${raw}"; use 1-48 letters, numbers, '_' or '-'`);
  }
  return name;
}

function browserProfilesRoot(defaultProfileDir: string): string {
  return `${defaultProfileDir}.profiles`;
}

function resolveBrowserProfileDir(cfg: Config, configPath: string, browserName: string): string {
  const name = normalizeBrowserName(browserName);
  const defaultDir = resolveFromConfig(configPath, cfg.chatgpt.profile_dir);
  if (name === "default") return defaultDir;
  return path.join(browserProfilesRoot(defaultDir), name);
}

async function discoverBrowserProfiles(cfg: Config, configPath: string): Promise<BrowserProfile[]> {
  const defaultProfile = resolveBrowserProfileDir(cfg, configPath, "default");
  const profiles: BrowserProfile[] = [{ name: "default", profileDir: defaultProfile }];
  const namedProfiles: BrowserProfile[] = [];
  const root = browserProfilesRoot(defaultProfile);
  try {
    const entries = await readdir(root, { withFileTypes: true });
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name === "default") continue;
      try {
        const name = normalizeBrowserName(entry.name);
        namedProfiles.push({ name, profileDir: path.join(root, name) });
      } catch { /* Ignore folders that are not valid named profiles. */ }
    }
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  namedProfiles.sort((a, b) => a.name.localeCompare(b.name));
  return profiles.concat(namedProfiles);
}

async function loadConfig(configPath: string): Promise<Config> {
  const raw = await readFile(configPath, "utf8");
  const cfg = TOML.parse(raw) as Config;
  if (!cfg.chatgpt?.url || !cfg.chatgpt?.profile_dir) {
    throw new Error("config.toml: [chatgpt] url and profile_dir are required");
  }
  if (
    !process.env.CHATGPT_DATABASE_URL?.trim() &&
    !cfg.database?.url &&
    !(cfg.database?.host && cfg.database?.name)
  ) {
    throw new Error(
      "Set CHATGPT_DATABASE_URL or config.toml [database] url / host+name"
    );
  }
  normalizedNavigation(cfg.appearance?.navigation, cfg.snapshots?.hotkey);
  for (const key of ["always_attach_files", "prepare_on_selection", "open_previews"] as const) if (cfg.outputs?.[key] !== undefined && typeof cfg.outputs[key] !== "boolean") throw new Error(`outputs.${key} must be boolean`);
  driveShareConfig(cfg.drive_share, configPath);
  normalizeSounds(cfg.sounds, configPath);
  if (cfg.favicon?.animate !== undefined && typeof cfg.favicon.animate !== "boolean") throw new Error("favicon.animate must be boolean");
  if (cfg.favicon?.interval_ms !== undefined && (!Number.isInteger(cfg.favicon.interval_ms) || cfg.favicon.interval_ms < 150 || cfg.favicon.interval_ms > 2000)) throw new Error("favicon.interval_ms must be 150..2000");
  normalizedChatTheme(cfg.appearance); // Fail fast on invalid colors/font before launching Chromium.
  return cfg;
}

function databaseUrl(cfg: Config): string {
  // Prefer CHATGPT_DATABASE_URL so the same env works for ctl + watcher.
  const fromEnv = process.env.CHATGPT_DATABASE_URL?.trim();
  if (fromEnv) return fromEnv;
  if (cfg.database.url && cfg.database.url.trim()) return cfg.database.url.trim();
  const { host, port, user, password, name } = cfg.database;
  return `postgres://${user}:${password}@${host}:${port ?? 5432}/${name}`;
}

async function isNixOS(): Promise<boolean> {
  try {
    await access("/etc/NIXOS", constants.R_OK);
    return true;
  } catch {
    return false;
  }
}

type HookProgress = {
  status: "running" | "completed" | "failed" | "aborted";
  started_at: string;
  completed_at?: string;
  stage: string;
  stage_started_at: string;
  pr?: string;
  revision?: PrRevision;
  zip?: string;
  zip_saved_at?: string;
  assistant_id?: string;
  error?: string;
};
// Live maps are backed by PostgreSQL; the automatic ZIP eligibility cursor remains separate.
// A bounded per-chat event timeline is shared by the /hook/status API and ctl watch.
type HookTraceEvent = { at: string; label: string; detail: string; elapsed_ms?: number; stage?: string; run_started_at?: string };
const hookProgressByChat = new Map<string, HookProgress>();
const hookTraceByChat = new Map<string, HookTraceEvent[]>();
const hookArchiveByChat = new Map<string, HookArchiveStatus>();
let hookStateSql: Sql | undefined;
const hookStateWrites = new Map<string, Promise<void>>();
const hookStateDirty = new Set<string>();
const HOOK_STATE_SCHEMA = `CREATE TABLE IF NOT EXISTS chat_hook_status (
  chat_id uuid PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
  progress jsonb,
  latest_zip jsonb,
  events jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
)`;

// Snapshot at enqueue time and serialize writes per chat. A slower earlier
// write must never overwrite a later terminal state.
function persistHookState(chatId: string): Promise<void> {
  const sql = hookStateSql;
  if (!sql) return Promise.resolve();
  const progress = structuredClone(hookProgressByChat.get(chatId) ?? null);
  const archive = structuredClone(hookArchiveByChat.get(chatId) ?? null);
  const events = structuredClone(hookTraceByChat.get(chatId) ?? []);
  const prior = hookStateWrites.get(chatId) ?? Promise.resolve();
  const pending = prior.then(async () => {
    await sql`INSERT INTO chat_hook_status(chat_id, progress, latest_zip, events)
      VALUES (${chatId}::uuid, ${sql.json(postgresSafeJson(progress))}, ${sql.json(postgresSafeJson(archive))}, ${sql.json(postgresSafeJson(events))})
      ON CONFLICT(chat_id) DO UPDATE SET progress=EXCLUDED.progress,
        latest_zip=EXCLUDED.latest_zip, events=EXCLUDED.events, updated_at=now()`;
    hookStateDirty.delete(chatId);
  }).catch(error => {
    hookStateDirty.add(chatId);
    log.error(`[hook-state] persist failed chat=${chatId}: ${formatError(error)}`);
  });
  hookStateWrites.set(chatId, pending);
  void pending.then(() => { if (hookStateWrites.get(chatId) === pending) hookStateWrites.delete(chatId); });
  return pending;
}

async function restoreHookStates(sql: Sql): Promise<void> {
  await sql.unsafe(HOOK_STATE_SCHEMA);
  const rows = await sql`SELECT chat_id, progress, latest_zip, events FROM chat_hook_status`;
  hookStateSql = sql;
  for (const row of rows) {
    const id = String(row.chat_id);
    if (row.progress) {
      const original = row.progress as HookProgress;
      const recovered = recoverHookProgress(original, Array.isArray(row.events) ? row.events : []) as HookProgress;
      hookProgressByChat.set(id, recovered);
    }
    if (row.latest_zip) hookArchiveByChat.set(id, row.latest_zip as HookArchiveStatus);
    if (Array.isArray(row.events)) hookTraceByChat.set(id, row.events as HookTraceEvent[]);
    if (row.progress && hookProgressByChat.get(id)?.status !== row.progress.status) await persistHookState(id);
    // Never claim a process from an earlier watcher is still being monitored.
    if (hookProgressByChat.get(id)?.status === "running") {
      finishHookProgress(id, "aborted", "Watcher restarted before hook completion was recorded");
    }
  }
  await Promise.all(hookStateWrites.values());
  log.info(`[hook-state] restored ${rows.length} chat status record(s)`);
}

async function flushHookStates(): Promise<void> {
  await Promise.all(hookStateWrites.values());
  await Promise.all(Array.from(hookStateDirty, persistHookState));
}
const MAX_HOOK_TRACE_EVENTS = 120;
const MAX_HOOK_TRACE_CHARS = 30_000;
const MAX_HOOK_TRACE_TOTAL_CHARS = 180_000;
function recordHookTrace(chatId: string, label: string, detail = "", elapsedMs?: number): void {
  const events = hookTraceByChat.get(chatId) ?? [];
  const progress = hookProgressByChat.get(chatId);
  events.push({ at: new Date().toISOString(), label: postgresSafeText(label),
    ...(progress && (progress.status === "running" || /^hook (completed|failed|aborted)$/.test(label)) ? { stage: progress.stage, run_started_at: progress.started_at } : {}),
    detail: postgresSafeText(detail.slice(0, MAX_HOOK_TRACE_CHARS)),
    ...(elapsedMs === undefined ? {} : { elapsed_ms: Math.max(0, Math.round(elapsedMs)) }) });
  if (events.length > MAX_HOOK_TRACE_EVENTS) events.splice(0, events.length - MAX_HOOK_TRACE_EVENTS);
  let total = events.reduce((n, event) => n + event.label.length + event.detail.length, 0);
  while (events.length > 1 && total > MAX_HOOK_TRACE_TOTAL_CHARS) {
    const removed = events.shift()!;
    total -= removed.label.length + removed.detail.length;
  }
  hookTraceByChat.set(chatId, events);
  void persistHookState(chatId);
}
function hookTraceStats(events: HookTraceEvent[]): { lines: number; words: number } {
  const text = events.map(event => `${event.label} ${event.detail}`).join("\n");
  return { lines: text ? text.split("\n").length : 0,
    words: text.trim() ? text.trim().split(/\s+/u).length : 0 };
}

let playNotification: (event: SoundEvent) => void = () => {};

function startHookProgress(chatId: string, assistantId?: string, pr?: string): void {
  const now = new Date().toISOString();
  hookProgressByChat.set(chatId, { status: "running", started_at: now,
    pr, stage: pr ? "PR" : "download", stage_started_at: now, assistant_id: assistantId });
  recordHookTrace(chatId, "hook started", pr ?? "Downloading assistant attachment");
}
function setHookStage(chatId: string, stage: string, zip?: string): void {
  const progress = hookProgressByChat.get(chatId);
  if (!progress || progress.status !== "running") return;
  progress.stage = stage;
  progress.stage_started_at = new Date().toISOString();
  if (zip) progress.zip = zip;
  recordHookTrace(chatId, "hook stage started", `${stage}${zip ? ` ZIP ${zip}` : ""}`);
}
function finishHookProgress(chatId: string, status: "completed" | "failed" | "aborted", error?: unknown, notify = true): void {
  const progress = hookProgressByChat.get(chatId);
  if (!progress || progress.status !== "running") return;
  progress.status = status;
  progress.completed_at = new Date().toISOString();
  if (error !== undefined) progress.error = String(error).slice(0, 500);
  recordHookTrace(chatId, `hook ${status}`, error === undefined ? progress.stage : String(error),
    Date.parse(progress.completed_at) - Date.parse(progress.started_at));
  if (notify && status !== "aborted") playNotification(status === "completed" ? "hook_complete" : "hook_failed");
}

type QueuedHook = {key:string; label:string; queued_at:string};
const hookQueues = new Map<string, QueuedHook[]>();
async function acquireHook(id:string, key:string, label:string, running:Map<string,RunningHook>, active:Set<string>):Promise<RunningHook|null>{
  const queue=hookQueues.get(id)??[];
  if(queue.some(item=>item.key===key))return null;
  const item={key,label,queued_at:new Date().toISOString()};
  queue.push(item);hookQueues.set(id,queue);
  while(queue[0]!==item || running.has(id)){
    const current=running.get(id);
    if(current)await current.finished;else await new Promise(resolve=>setTimeout(resolve,25));
  }
  queue.shift();if(!queue.length)hookQueues.delete(id);
  const execution=createHookExecution(id);running.set(id,execution);active.add(id);return execution;
}
type RunningHook = {
  controller: AbortController;
  finished: Promise<void>;
  finish: () => void;
};

/** One hook per chat. A replacement never overlaps its predecessor. */
function createHookExecution(chatId: string): RunningHook {
  const controller = new AbortController();
  let finish!: () => void;
  const finished = new Promise<void>((resolve) => { finish = resolve; });
  return { controller, finished, finish };
}

function assertHookActive(signal?: AbortSignal): void {
  if (signal?.aborted) throw new Error("hook aborted by operator");
}

/** Stop the entire shell/nix build process group, not just its parent shell. */
function stopHookProcess(proc: { pid: number; kill: (signal?: number | NodeJS.Signals) => void }): void {
  if (process.platform === "linux") {
    try { process.kill(-proc.pid, "SIGTERM"); return; } catch { /* process group already exited */ }
  }
  try { proc.kill("SIGTERM"); } catch { /* already exited */ }
}

async function commandOutput(
  cmd: string[],
  cwd?: string,
  stdinText?: string,
  timeoutMs?: number,
  hookSignal?: AbortSignal,
): Promise<{ code: number; stdout: string; stderr: string }> {
  assertHookActive(hookSignal);
  const isolated = !!hookSignal && process.platform === "linux";
  const proc = Bun.spawn(isolated ? ["setsid", ...cmd] : cmd, {
    cwd,
    stdin: stdinText === undefined ? "ignore" : "pipe",
    stdout: "pipe",
    stderr: "pipe",
  });
  const onAbort = () => stopHookProcess(proc);
  hookSignal?.addEventListener("abort", onAbort, { once: true });
  if (hookSignal?.aborted) onAbort();
  // Drain output concurrently with writes to avoid pipe-buffer deadlocks when
  // check-ignore returns a large list while also consuming many input paths.
  const stdoutPromise = new Response(proc.stdout).text();
  const stderrPromise = new Response(proc.stderr).text();
  if (stdinText !== undefined) {
    if (!proc.stdin) throw new Error(`stdin pipe unavailable for command: ${cmd[0]}`);
    await proc.stdin.write(stdinText);
    proc.stdin.end();
  }
  // External clipboard commands may wait indefinitely for a Wayland owner.
  // Fail within a small budget so build-error reporting cannot block the UI.
  let timeout: ReturnType<typeof setTimeout> | undefined;
  if (timeoutMs && timeoutMs > 0) {
    timeout = setTimeout(() => {
      try { proc.kill(); } catch { /* already exited */ }
    }, timeoutMs);
  }
  let stdout: string;
  let stderr: string;
  let code: number;
  try {
    [stdout, stderr] = await Promise.all([stdoutPromise, stderrPromise]);
    code = await proc.exited;
  } finally {
    if (timeout) clearTimeout(timeout);
    hookSignal?.removeEventListener("abort", onAbort);
  }
  assertHookActive(hookSignal);
  // Preserve NUL-delimited output exactly for --stdin protocols such as
  // `git check-ignore -z`; trimming can corrupt filenames that begin with space.
  return { code, stdout: stdinText === undefined ? stdout.trim() : stdout, stderr: stderr.trim() };
}

async function resolveBrowserExecutable(cfg: Config, _configPath: string): Promise<string> {
  if (cfg.browser?.executable_path) {
    if (!existsSync(cfg.browser.executable_path)) {
      throw new Error(`Configured browser executable not found: ${cfg.browser.executable_path}`);
    }
    return cfg.browser.executable_path;
  }

  const candidates = [
    "chromium",
    "chromium-browser",
    "google-chrome",
    "google-chrome-stable",
    "chrome",
  ];

  for (const name of candidates) {
    const which = await commandOutput(["which", name]);
    if (which.code === 0 && which.stdout) return which.stdout;
  }

  // Playwright channel fallback (last resort — may be blocked by Google login)
  return "chromium";
}

function formatError(error: unknown): string {
  if (error instanceof Error) return error.stack ?? error.message;
  return String(error);
}

// ---------------------------------------------------------------------------
// Database
// ---------------------------------------------------------------------------

type Sql = ReturnType<typeof postgres>;

function openDb(cfg: Config): Sql {
  const url = databaseUrl(cfg);
  log.info(`[db] connecting ${url.replace(/:[^:@]+@/, ":***@")}`);
  return postgres(url, { max: 4, idle_timeout: 20 });
}

type HookStage = { explicitCustom?: boolean; type: "build" | "git-add" | "git-commit" | "custom" | "after-merge"; command?: string; nix_flake?: boolean };

type ChatHook = {
  folder: string;
  child_folder: string;
  nix_flake: boolean;
  clipboard_command: string[];
  build_command: string | null;
  stages: HookStage[];
  prStages?: HookStage[];
  enabled: boolean;
};

async function ensureBrowserSchema(sql: Sql): Promise<void> {
  await sql`ALTER TABLE chats ADD COLUMN IF NOT EXISTS title_override text`;
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS chat_code_runs (
    run_id text PRIMARY KEY,
    chat_id uuid NOT NULL,
    block_key text,
    finished_at timestamptz NOT NULL,
    metadata jsonb NOT NULL,
    stdout bytea NOT NULL,
    stderr bytea NOT NULL
);
CREATE INDEX IF NOT EXISTS chat_code_runs_chat_idx ON chat_code_runs(chat_id, finished_at);
CREATE INDEX IF NOT EXISTS chat_code_runs_block_idx ON chat_code_runs(chat_id, block_key, finished_at);
  `);
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS chatgpt_watcher_chat_browsers (
      chat_id uuid PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
      browser_name text NOT NULL DEFAULT 'default',
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS chatgpt_watcher_browsers (
      name text PRIMARY KEY,
      profile_dir text NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  await sql.unsafe(`ALTER TABLE chatgpt_watcher_browsers ADD COLUMN IF NOT EXISTS auto_open boolean NOT NULL DEFAULT true`);
  await sql.unsafe(`ALTER TABLE chatgpt_watcher_browsers ADD COLUMN IF NOT EXISTS default_project text`);
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS chatgpt_watcher_project_scans (
    browser_name text NOT NULL,
    project_id text NOT NULL,
    chat_id uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    project_order integer NOT NULL,
    scanned_at timestamptz,
    last_error text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (browser_name, project_id, chat_id)
  )`);
  await sql.unsafe(`CREATE INDEX IF NOT EXISTS watcher_project_scans_pending
    ON chatgpt_watcher_project_scans (browser_name, project_id, project_order) WHERE scanned_at IS NULL`);

  // Continuously persisted watcher pane snapshot, restored on the next launch.
  // One row represents one open conversation pane; focused_at preserves the
  // virtual-focus choice across browser contexts.
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS chatgpt_watcher_open_chats (
      browser_name text NOT NULL,
      chat_id uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
      pane_order integer NOT NULL DEFAULT 0,
      focused_at bigint NOT NULL DEFAULT 0,
      updated_at timestamptz NOT NULL DEFAULT now(),
      PRIMARY KEY (browser_name, chat_id)
    )
  `);
  await sql.unsafe(`
    CREATE INDEX IF NOT EXISTS chatgpt_watcher_open_chats_focus_idx
    ON chatgpt_watcher_open_chats (focused_at DESC)
  `);
  // Store the virtual-focus identity explicitly. Timestamp ordering is useful
  // for fallback, but isn't authoritative when pages are opened during startup.
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS chatgpt_watcher_virtual_focus (
      singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
      browser_name text NOT NULL,
      chat_id uuid NOT NULL,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

async function registerBrowser(sql: Sql, profile: BrowserProfile): Promise<void> {
  await sql`
    INSERT INTO chatgpt_watcher_browsers (name, profile_dir, updated_at)
    VALUES (${profile.name}, ${profile.profileDir}, NOW())
    ON CONFLICT (name) DO UPDATE SET profile_dir=EXCLUDED.profile_dir, updated_at=NOW()
  `;
}

async function browserStartupEnabled(sql: Sql, name: string): Promise<boolean> {
  const rows = await sql`SELECT auto_open FROM chatgpt_watcher_browsers WHERE name = ${name}`;
  return rows.length === 0 || rows[0]!.auto_open !== false;
}

async function setBrowserStartupEnabled(sql: Sql, name: string, enabled: boolean): Promise<void> {
  await sql`UPDATE chatgpt_watcher_browsers SET auto_open = ${enabled}, updated_at = NOW() WHERE name = ${name}`;
}

async function recordChatBrowser(sql: Sql, chatId: string, browserName: string): Promise<void> {
  const id = normalizeUuid(chatId);
  if (!id) return;
  await sql`
    INSERT INTO chatgpt_watcher_chat_browsers (chat_id, browser_name, updated_at)
    VALUES (${id}::uuid, ${browserName}, NOW())
    ON CONFLICT (chat_id) DO UPDATE SET browser_name=EXCLUDED.browser_name, updated_at=NOW()
  `;
}

async function browserNameForChat(sql: Sql, chatId: string): Promise<string | null> {
  const rows = await sql`
    SELECT browser_name FROM chatgpt_watcher_chat_browsers WHERE chat_id = ${chatId}::uuid
  `;
  return rows.length ? String(rows[0]!.browser_name) : null;
}

interface SavedOpenChat {
  browser_name: string;
  chat_id: string;
  pane_order: number;
  focused_at: number;
}

async function loadOpenChatSession(sql: Sql): Promise<SavedOpenChat[]> {
  const rows = await sql`
    SELECT browser_name, chat_id::text AS chat_id, pane_order, focused_at::bigint AS focused_at
    FROM chatgpt_watcher_open_chats
    ORDER BY browser_name, pane_order
  `;
  return rows.map((row: any) => ({
    browser_name: String(row.browser_name),
    chat_id: String(row.chat_id),
    pane_order: Number(row.pane_order),
    focused_at: Number(row.focused_at),
  }));
}

async function persistOpenChatSession(
  sql: Sql,
  runtimes: BrowserRuntime[],
  focus: VirtualFocus,
): Promise<number> {
  const snapshot: (SavedOpenChat & {route:string})[] = [];
  const savedKeys = new Set<string>();
  for (const runtime of runtimes) {
    let paneOrder = 0;
    for (const page of runtime.context.pages()) {
      if (page.isClosed()) continue;
      const chatId = normalizeUuid(page.url());
      if (!chatId) continue; // Ignore blank tabs, ChatGPT home, and transient new chats.
      const key = `${runtime.name}:${chatId}`;
      if (savedKeys.has(key)) {
        // A hook/download race or external browser navigation can produce two
        // tabs displaying the same chat. The DB key is (browser_name,chat_id).
        // Never let duplicate pages invalidate the complete session snapshot.
        continue;
      }
      savedKeys.add(key);
      let focusedAt = focus.pageFocusAt.get(page) ?? 0;
      if (focus.page === page) focusedAt = Math.max(focusedAt, focus.at);
      snapshot.push({
        browser_name: runtime.name,
        chat_id: chatId,
        route: new URL(page.url()).pathname,
        pane_order: paneOrder++,
        focused_at: focusedAt,
      });
    }
  }

  const focusedChatId = focus.page && !focus.page.isClosed()
    ? normalizeUuid(focus.page.url()) : null;
  const focusedBrowser = focusedChatId && focus.runtime ? focus.runtime.name : null;
  await sql.begin(async (tx) => {
    await tx`DELETE FROM chatgpt_watcher_open_chats`;
    for (const item of snapshot) {
      // A pane can be opened immediately before Ctrl+C, before the polling
      // loop has persisted its chat row. Create a placeholder so the session
      // foreign key cannot make shutdown lose the entire snapshot.
      await tx`
        INSERT INTO chats (id, title, url, created_at, updated_at)
        VALUES (${item.chat_id}::uuid, '', ${item.route}, NOW(), NOW())
        ON CONFLICT (id) DO UPDATE SET url=EXCLUDED.url
        WHERE EXCLUDED.url LIKE '/local/%' AND COALESCE(chats.url,'') NOT LIKE '%/local/%'
      `;
      await tx`
        INSERT INTO chatgpt_watcher_chat_browsers (chat_id, browser_name, updated_at)
        VALUES (${item.chat_id}::uuid, ${item.browser_name}, NOW())
        ON CONFLICT (chat_id) DO UPDATE
          SET browser_name = EXCLUDED.browser_name, updated_at = NOW()
      `;
      await tx`
        INSERT INTO chatgpt_watcher_open_chats
          (browser_name, chat_id, pane_order, focused_at, updated_at)
        VALUES
          (${item.browser_name}, ${item.chat_id}::uuid, ${item.pane_order}, ${item.focused_at}, NOW())
        ON CONFLICT (browser_name, chat_id) DO UPDATE
          SET pane_order = EXCLUDED.pane_order,
              focused_at = EXCLUDED.focused_at,
              updated_at = NOW()
      `;
    }
    if (focusedBrowser && focusedChatId && snapshot.some((item) =>
      item.browser_name === focusedBrowser && item.chat_id === focusedChatId)) {
      await tx`
        INSERT INTO chatgpt_watcher_virtual_focus (singleton, browser_name, chat_id, updated_at)
        VALUES (true, ${focusedBrowser}, ${focusedChatId}::uuid, NOW())
        ON CONFLICT (singleton) DO UPDATE
          SET browser_name=EXCLUDED.browser_name, chat_id=EXCLUDED.chat_id, updated_at=NOW()
      `;
    } else if (snapshot.length === 0) {
      await tx`DELETE FROM chatgpt_watcher_virtual_focus WHERE singleton = true`;
    } else {
      // The focused pane was closed. The next startup should choose the best
      // remaining focus candidate rather than follow a stale explicit target.
      await tx`DELETE FROM chatgpt_watcher_virtual_focus WHERE singleton = true`;
    }
  });
  return snapshot.length;
}

/**
 * Persist pane/focus changes continuously instead of relying on SIGINT. The
 * snapshot writer is serialized, debounced, and paused while startup restores
 * the saved rows so intermediate restoration states cannot erase panes that
 * have not been reopened yet.
 */
function createOpenChatSessionPersistence(
  sql: Sql,
  runtimes: BrowserRuntime[],
  focus: VirtualFocus,
) {
  let paused = true;
  let dirty = false;
  let revision = 0;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let inFlight: Promise<number> | undefined;
  let lastSavedCount = 0;
  let lastError: unknown;

  const clearTimer = () => {
    if (timer) clearTimeout(timer);
    timer = undefined;
  };

  const drain = async (): Promise<void> => {
    if (paused || !dirty) return;
    if (inFlight) {
      await inFlight.catch(() => undefined);
      if (dirty && !paused) await drain();
      return;
    }

    dirty = false;
    const startedAtRevision = revision;
    inFlight = persistOpenChatSession(sql, runtimes, focus);
    try {
      lastSavedCount = await inFlight;
      lastError = undefined;
      log.debug(`[watch] persisted ${lastSavedCount} open chat(s) (revision=${startedAtRevision})`);
    } catch (error) {
      lastError = error;
      // Retry only when a newer change arrived during the failed write. A
      // persistent DB failure must not create an endless log/retry loop.
      if (revision > startedAtRevision) dirty = true;
      log.error(`[watch] failed to persist open-chat changes: ${formatError(error)}`);
      throw error;
    } finally {
      inFlight = undefined;
    }

    if (dirty && !paused) await drain();
  };

  const arm = () => {
    if (paused || !dirty) return;
    clearTimer();
    timer = setTimeout(() => {
      timer = undefined;
      void drain().catch(() => undefined);
    }, 200);
  };

  return {
    schedule(_reason: string) {
      revision++;
      dirty = true;
      arm();
    },
    resume() {
      if (!paused) return;
      paused = false;
      arm();
    },
    async flush(): Promise<number> {
      clearTimer();
      paused = false;
      if (!dirty) {
        // A caller may request a final checkpoint even if no event was seen.
        revision++;
        dirty = true;
      }
      await drain();
      if (inFlight) await inFlight.catch(() => undefined);
      if (lastError) throw lastError;
      return lastSavedCount;
    },
  };
}

// Keep the configured origin. Only the route type comes from storage.
async function conversationUrl(sql:Sql, cfg:Config, chatId:string):Promise<string> {
  const [row] = await sql`SELECT url FROM chats WHERE id=${chatId}::uuid`;
  const local = new URL(row?.url || "/",cfg.chatgpt.url).pathname.replace(/\/$/,"").toLowerCase() === `/local/${chatId}`;
  return new URL(`/${local ? "local" : "c"}/${chatId}`,cfg.chatgpt.url).toString();
}

async function restoreOpenChatSession(
  sql: Sql,
  runtimes: BrowserRuntime[],
  focus: VirtualFocus,
  cfg: Config,
): Promise<number> {
  const saved = await loadOpenChatSession(sql);
  if (saved.length === 0) return 0;
  const explicitRows = await sql`
    SELECT browser_name, chat_id::text AS chat_id
    FROM chatgpt_watcher_virtual_focus WHERE singleton = true
  `;
  const explicitFocus = explicitRows.length ? {
    browserName: String(explicitRows[0]!.browser_name),
    chatId: String(explicitRows[0]!.chat_id),
  } : undefined;

  let restoredCount = 0;
  const focusCandidates: Array<{ runtime: BrowserRuntime; page: Page; focusedAt: number }> = [];
  for (const runtime of runtimes) {
    const rows = saved
      .filter((item) => item.browser_name === runtime.name)
      .sort((a, b) => a.pane_order - b.pane_order);
    if (rows.length === 0) continue;

    const existing = new Map<string, Page>();
    for (const page of runtime.context.pages()) {
      const id = page.isClosed() ? null : normalizeUuid(page.url());
      if (id) existing.set(id, page);
    }
    // Reuse the launcher's blank/home page for the first restored conversation;
    // create additional tabs only when all existing pages already hold chats.
    let reusablePage = runtime.context.pages().find((page) =>
      !page.isClosed() && !normalizeUuid(page.url())
    );

    for (const item of rows) {
      let page = existing.get(item.chat_id);
      if (!page) {
        const reusedLauncherPage = Boolean(reusablePage);
        page = reusablePage ?? await runtime.context.newPage();
        reusablePage = undefined;
        configurePage(page, cfg);
        attachNetworkDebug(page, cfg);
        const target = await conversationUrl(sql,cfg,item.chat_id);
        try {
          await page.goto(target, {
            waitUntil: "domcontentloaded",
            timeout: cfg.browser?.navigation_timeout_ms ?? 45_000,
          });
          if (normalizeUuid(page.url()) !== item.chat_id) {
            log.warn(`[watch] skipped stale saved chat=${item.chat_id} browser=${runtime.name}; redirected to ${page.url()}`);
            if (!reusedLauncherPage) await page.close().catch(() => undefined);
            continue;
          }
          existing.set(item.chat_id, page);
          restoredCount++;
          log.info(`[watch] restored chat=${item.chat_id} browser=${runtime.name} pane=${item.pane_order}`);
        } catch (error) {
          log.warn(`[watch] could not restore chat=${item.chat_id} browser=${runtime.name}: ${formatError(error)}`);
          if (!reusedLauncherPage) await page.close().catch(() => undefined);
          continue;
        }
      } else {
        restoredCount++;
        log.info(`[watch] retained existing chat=${item.chat_id} browser=${runtime.name} pane=${item.pane_order}`);
      }

      focus.pageFocusAt.set(page, item.focused_at);
      focusCandidates.push({ runtime, page, focusedAt: item.focused_at });
      runtime.activePage = page;
      await recordChatBrowser(sql, item.chat_id, runtime.name);
    }
  }

  // Restore focus after all contexts have been opened so page focus events from
  // intermediate navigations cannot override the persisted cross-browser target.
  const lastFocused = (explicitFocus && focusCandidates.find((candidate) =>
    candidate.runtime.name === explicitFocus.browserName &&
    normalizeUuid(candidate.page.url()) === explicitFocus.chatId
  )) ?? focusCandidates.sort((a, b) => b.focusedAt - a.focusedAt)[0];
  if (lastFocused) {
    setVirtualFocus(focus, lastFocused.runtime, lastFocused.page, "ctl");
    log.info(`[watch] restored virtual focus chat=${normalizeUuid(lastFocused.page.url())} browser=${lastFocused.runtime.name} source=${explicitFocus && normalizeUuid(lastFocused.page.url()) === explicitFocus.chatId && lastFocused.runtime.name === explicitFocus.browserName ? "saved-target" : "timestamp-fallback"}`);
  }
  return restoredCount;
}

async function ensureRetrySchema(sql: Sql): Promise<void> {
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS chat_retry_settings (
      chat_id uuid PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
      enabled boolean NOT NULL DEFAULT false,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
}

async function isAutoRetryEnabled(sql: Sql, chatId: string): Promise<boolean> {
  const rows = await sql`
    SELECT enabled FROM chat_retry_settings WHERE chat_id = ${chatId}::uuid
  `;
  return rows.length > 0 && Boolean(rows[0]!.enabled);
}

/** Click only the last visible exact-name Retry button, which is the end-of-thread action. */
async function clickRetryAtConversationEnd(page: Page, chatId: string): Promise<boolean> {
  if (normalizeUuid(page.url()) !== chatId) return false;
  const buttons = page.getByRole("button", { name: "Retry", exact: true });
  const count = await buttons.count();
  for (let index = count - 1; index >= 0; index--) {
    const button = buttons.nth(index);
    if (!(await button.isVisible().catch(() => false))) continue;
    if (!(await button.isEnabled().catch(() => false))) continue;
    await button.click({ timeout: 3000 });
    log.info(`[retry] clicked end-of-conversation Retry button for chat=${chatId}`);
    return true;
  }
  return false;
}

/** Recover the exact ChatGPT delivery-timeout alert, not unrelated Retry controls. */
async function retryTimedOutDelivery(page: Page, chatId: string): Promise<boolean> {
  if (normalizeUuid(page.url()) !== chatId) return false;
  const alert = page.locator('main:visible [role="alert"]:visible')
    .filter({ hasText: "Message delivery timed out. Please try again." });
  const count = await alert.count();
  for (let index = count - 1; index >= 0; index--) {
    const candidate = alert.nth(index);
    const body = (await candidate.innerText().catch(() => "")).trim();
    if (!body.includes("Message delivery timed out. Please try again.")) continue;
    const button = candidate.getByRole("button", { name: "Retry", exact: true });
    if (await button.count() !== 1 || !(await button.isVisible()) || !(await button.isEnabled())) continue;
    await button.click({ timeout: 3000 });
    log.info(`[retry] clicked delivery-timeout Retry for chat=${chatId}`);
    return true;
  }
  return false;
}

/**
 * A historical failed turn may stay rendered while the user scrolls through a
 * conversation. It must not block persistence and automatic ZIP hooks forever.
 * Only the failure panel in the current terminal turn is actionable.
 */
async function terminalStreamErrorPanel(page: Page, chatId: string): Promise<{questionId: string | null; retry: Locator | null} | null> {
  if (normalizeUuid(page.url()) !== chatId) return null;
  const alerts = page.locator('main:visible [role="alert"]:visible')
    .filter({ hasText: "Error in message stream" });
  for (let i = (await alerts.count()) - 1; i >= 0; i--) {
    const alert = alerts.nth(i);
    const evidence = await alert.evaluate(terminalStreamErrorEvidence, chatId).catch(() => null);
    if (!evidence || normalizeUuid(page.url()) !== chatId) continue;
    // Some layouts put Retry beside the alert rather than inside it. Only
    // fall back to a unique exact-name button within this proven final turn.
    let retry = alert.getByRole("button", { name: "Retry", exact: true });
    if (await retry.count() === 0) retry = alert.locator("xpath=ancestor::*[@data-virtualized-turn][1]").getByRole("button", { name: "Retry", exact: true });
    const available = await retry.count() === 1 && await retry.isVisible().catch(() => false) &&
      await retry.isEnabled().catch(() => false);
    // The error is actionable for readiness even while Retry is disabled or
    // temporarily remounting. Only the click requires an enabled button.
    return { questionId: evidence.questionId, retry: available ? retry : null };
  }
  return null;
}

async function hasStreamErrorRetry(page: Page, chatId: string): Promise<boolean> {
  return (await terminalStreamErrorPanel(page, chatId)) !== null;
}

async function retryStreamError(page: Page, chatId: string, questionId: string | null): Promise<boolean> {
  const panel = await terminalStreamErrorPanel(page, chatId);
  if (!panel?.retry || normalizeUuid(page.url()) !== chatId ||
      (questionId && panel.questionId && questionId !== panel.questionId)) return false;
  await panel.retry.click({ timeout: 3000 });
  log.info("[retry] clicked terminal message-stream Retry chat=" + chatId);
  return true;
}

async function hasTimedOutDelivery(page: Page, chatId: string): Promise<boolean> {
  if (normalizeUuid(page.url()) !== chatId) return false;
  return page.locator('main:visible [role="alert"]:visible')
    .filter({ hasText: "Message delivery timed out. Please try again." })
    .count().then((count) => count > 0).catch(() => false);
}

async function ensureHookSchema(sql: Sql): Promise<void> {
  await sql.unsafe(`
    CREATE TABLE IF NOT EXISTS chat_hooks (
      chat_id uuid PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
      folder text NOT NULL,
      child_folder text NOT NULL DEFAULT '.',
      nix_flake boolean NOT NULL DEFAULT false,
      clipboard_command jsonb NOT NULL DEFAULT '["wl-paste", "-n"]'::jsonb,
      build_command text DEFAULT 'wcc build',
      stages jsonb,
      enabled boolean NOT NULL DEFAULT true,
      updated_at timestamptz NOT NULL DEFAULT now()
    )
  `);
  // Keep existing installations compatible; this is a non-destructive additive migration.
  await sql.unsafe("ALTER TABLE chat_hooks ADD COLUMN IF NOT EXISTS build_command text DEFAULT 'wcc build'");
  await sql`CREATE TABLE IF NOT EXISTS chat_pull_requests (
    chat_id uuid REFERENCES chats(id) ON DELETE CASCADE, message_id uuid, question_id uuid,
    url text, state text NOT NULL DEFAULT 'UNKNOWN', checked_at timestamptz, claimed boolean DEFAULT false,
    PRIMARY KEY (chat_id,message_id,url))`;
  await sql`ALTER TABLE chat_pull_requests ADD COLUMN IF NOT EXISTS retry_key text`;
  await sql.unsafe("ALTER TABLE chat_hooks ADD COLUMN IF NOT EXISTS pr_stages jsonb");
  await sql.unsafe("ALTER TABLE chat_hooks ADD COLUMN IF NOT EXISTS stages jsonb");
}

function parseHookStages(raw: unknown, buildCommand: string | null, pr = false): HookStage[] {
  const decoded = typeof raw === "string" ? JSON.parse(raw) : raw;
  // NULL means a pre-pipeline hook: migrate its behavior to build + git-add.
  if (decoded == null) return [
    ...(buildCommand && buildCommand.trim() ? [{ type: "build" as const }] : []),
    { type: "git-add" },
  ];
  if (!Array.isArray(decoded)) throw new Error("hook stages must be a JSON array");
  return decoded.map((step, index) => {
    if (pr && (step?.type === "pr-custom" || step?.type === "post-custom")) {
      if (typeof step.command !== "string" || !step.command.trim() ||
          (step.nix_flake !== undefined && typeof step.nix_flake !== "boolean"))
        throw new Error("Invalid custom PR command");
      return {type:step.type === "post-custom" ? "after-merge" : "custom",
        explicitCustom:true,command:step.command,nix_flake:step.nix_flake} as HookStage;
    }
    if (pr && step?.type === "pr-build") {
      if (typeof step.command !== "string" || !step.command.trim() || step.command.trim().toLowerCase() === "none")
        throw new Error("Invalid standalone PR build command");
      return {type:"build",command:step.command,nix_flake:false} as HookStage;
    }
    if (!step || typeof step !== "object" ||
      (!["build", "git-add", "git-commit", "custom"].includes(step.type) && !(pr && step.type === "after-merge")) ||
      ((step.type === "custom" || step.type === "after-merge") && (typeof step.command !== "string" || !step.command.trim())) ||
      (step.nix_flake !== undefined && (typeof step.nix_flake !== "boolean" || !["build", "custom"].includes(step.type)))) {
      throw new Error(`invalid hook stage at index ${index}`);
    }
    return {
      type: step.type,
      ...((step.type === "custom" || step.type === "after-merge") ? { command: step.command } : {}),
      ...(step.nix_flake !== undefined ? { nix_flake: step.nix_flake } : {}),
    } as HookStage;
  });
}

async function loadChatHook(sql: Sql, chatId: string): Promise<ChatHook | null> {
  const rows = await sql`
    SELECT folder, child_folder, nix_flake, clipboard_command, enabled, build_command, stages, pr_stages
    FROM chat_hooks WHERE chat_id = ${chatId}::uuid
  `;
  if (!rows.length) return null;
  const row = rows[0] as any;
  const command = typeof row.clipboard_command === "string"
    ? JSON.parse(row.clipboard_command)
    : row.clipboard_command;
  return {
    folder: row.folder,
    child_folder: row.child_folder || ".",
    nix_flake: Boolean(row.nix_flake),
    clipboard_command: Array.isArray(command) && command.length ? command : ["wl-paste", "-n"],
    build_command: row.build_command == null ? null : String(row.build_command),
    prStages: row.pr_stages == null ? undefined : parseHookStages(row.pr_stages, null, true),
    stages: parseHookStages(row.stages, row.build_command),
    enabled: Boolean(row.enabled),
  };
}

async function migrate(cfg: Config) {
  const sql = openDb(cfg);
  try {
    const schemaPath = path.resolve(import.meta.dir, "../sql/schema.sql");
    const schema = await readFile(schemaPath, "utf8");
    // pg_trgm is optional; apply main statements, ignore extension errors for trgm index
    try {
      await sql.unsafe("CREATE EXTENSION IF NOT EXISTS pg_trgm");
    } catch (e) {
      log.warn(`[db] pg_trgm not available (title fuzzy search disabled): ${e}`);
    }
    await sql.unsafe(schema);
    log.info("[db] schema applied");
  } finally {
    await sql.end();
  }
}

/** TRUNCATE chats + messages. Host-only; no Nix. Uses CHATGPT_DATABASE_URL / config. */
async function flush(cfg: Config) {
  const sql = openDb(cfg);
  try {
    const flushPath = path.resolve(import.meta.dir, "../sql/flush.sql");
    const body = await readFile(flushPath, "utf8");
    await sql.unsafe(body);
    log.info("[db] flushed (TRUNCATE messages, chats)");
  } finally {
    await sql.end();
  }
}

async function upsertChat(sql: Sql, chat: ScrapedChat, browserName = "default"): Promise<void> {
  const chatId = normalizeUuid(chat.id);
  if (!chatId) throw new Error(`upsertChat: invalid chat id "${chat.id}"`);
  await sql`
    INSERT INTO chats (id, title, url, updated_at, last_message_at)
    VALUES (${chatId}::uuid, ${chat.title}, ${chat.url}, NOW(), NOW())
    ON CONFLICT (id) DO UPDATE SET
      title = CASE WHEN EXCLUDED.title = '' OR lower(EXCLUDED.title) = 'home' THEN chats.title ELSE EXCLUDED.title END,
      url = COALESCE(EXCLUDED.url, chats.url),
      updated_at = NOW(),
      last_message_at = NOW()
  `;
  await recordChatBrowser(sql, chatId, browserName);
}

/** Synchronize sidebar metadata without making every chat look newly active. */
async function upsertSidebarChats(sql: Sql, chats: SidebarChat[], browserName = "default"): Promise<void> {
  for (const chat of chats) {
    await sql`
      INSERT INTO chats (id, title, url, updated_at)
      VALUES (${chat.id}::uuid, ${chat.title}, ${chat.url}, NOW())
      ON CONFLICT (id) DO UPDATE SET
        title = CASE WHEN EXCLUDED.title = '' OR lower(EXCLUDED.title) = 'home' THEN chats.title ELSE EXCLUDED.title END,
        url = EXCLUDED.url,
        updated_at = CASE
          WHEN chats.title IS DISTINCT FROM EXCLUDED.title THEN NOW()
          ELSE chats.updated_at
        END
    `;
    await recordChatBrowser(sql, chat.id, browserName);
  }
}

/**
 * Persist a message only when something meaningful changed.
 * `completed` is monotonic in the database: once true, a transient scrape that
 * sees it as false must not reopen the row. `completed_at` is stamped only on
 * the false -> true transition. Comparing it to statement_timestamp() in the
 * RETURNING clause identifies that transition for this statement only; unlike
 * comparing it with first_seen_at, the condition cannot stay true forever.
 */
async function upsertMessage(sql: Sql, chatId: string, msg: ScrapedMessage, reindexSequence = false): Promise<"inserted" | "updated" | "completed"> {
  const mid = normalizeUuid(msg.id);
  const cid = normalizeUuid(chatId);
  if (!mid || !cid) {
    log.warn(`[db] skip message with invalid uuid msg="${msg.id}" chat="${chatId}"`);
    return "updated";
  }
  const rows = await sql`
    INSERT INTO messages (id, chat_id, role, content, sequence, completed, completed_at, created_at)
    VALUES (
      ${mid}::uuid,
      ${cid}::uuid,
      ${msg.role},
      ${msg.content},
      ${msg.sequence},
      ${msg.completed},
      ${msg.completed ? sql`NOW()` : null},
      NOW()
    )
    ON CONFLICT (id) DO UPDATE SET
      content = EXCLUDED.content,
      sequence = CASE WHEN ${reindexSequence} THEN EXCLUDED.sequence ELSE messages.sequence END,
      completed = messages.completed OR EXCLUDED.completed,
      completed_at = CASE
        WHEN messages.completed = false AND EXCLUDED.completed = true THEN statement_timestamp()
        ELSE messages.completed_at
      END
    -- Avoid touching the same completed history rows on every poll. This also
    -- prevents needless WAL/index churn for long conversations.
    WHERE messages.content IS DISTINCT FROM EXCLUDED.content
       OR (${reindexSequence} AND messages.sequence IS DISTINCT FROM EXCLUDED.sequence)
       OR (messages.completed = false AND EXCLUDED.completed = true)
    RETURNING
      (xmax = 0) AS inserted,
      (completed AND completed_at = statement_timestamp()) AS just_completed
  `;
  const row = rows[0] as { inserted: boolean; just_completed: boolean } | undefined;
  if (!row) return "updated";
  if (row.inserted) return msg.completed ? "completed" : "inserted";
  if (row.just_completed) return "completed";
  return "updated";
}

// ---------------------------------------------------------------------------
// Browser
// ---------------------------------------------------------------------------

async function launchContext(
  cfg: Config,
  configPath: string,
  headless: boolean,
  browserName = "default"
): Promise<BrowserContext> {
  const executablePath = await resolveBrowserExecutable(cfg, configPath);
  const profileDir = resolveBrowserProfileDir(cfg, configPath, browserName);
  await mkdir(profileDir, { recursive: true, mode: 0o700 });

  const nativeWindowViewport = !headless && (cfg.browser?.native_window_viewport ?? true);
  const viewport = nativeWindowViewport
    ? null
    : {
        width: cfg.browser?.viewport_width ?? 1440,
        height: cfg.browser?.viewport_height ?? 900,
      };

  log.info(
    `[browser] profile=${profileDir} headless=${headless} ` +
      `viewport=${nativeWindowViewport ? "native-window" : `${viewport!.width}x${viewport!.height}`} ` +
      `sandbox=${cfg.browser?.chromium_sandbox ?? true} ` +
      `exe=${executablePath}`
  );

  // Match fomo: pass viewport: null for native-window mode (must be null, not
  // undefined — undefined makes Playwright use the default 1280x720 viewport).
  try {
    return await chromium.launchPersistentContext(profileDir, {
      executablePath,
      headless,
      // Playwright defaults this to false and injects --no-sandbox. Keep the
      // Chromium sandbox enabled unless explicitly disabled in config.
      chromiumSandbox: cfg.browser?.chromium_sandbox ?? true,
      viewport, // null | { width, height }
    });
  } catch (error) {
    throw new Error(
      `Failed to launch ${executablePath}\n${formatError(error)}`,
      { cause: error }
    );
  }
}

/**
 * Detect *active* browser-verification UI, not incidental mentions of CAPTCHA in
 * a conversation or Cloudflare's ubiquitous background JS detector.
 * Captcha iframes may live in shadow DOM; inspect live iframe URLs as well.
 */
async function activeBrowserChallenge(page: Page): Promise<string | null> {
  if (page.isClosed()) return null;
  try {
    return await page.evaluate(() => {
      const pathname = location.pathname.toLowerCase();
      if (/\/cdn-cgi\/challenge-platform\//.test(pathname) || /\/challenge\/?$/.test(pathname)) {
        return `verification route: ${pathname}`;
      }
      const title = document.title.trim();
      if (/^(?:just a moment|attention required|security check|verify you are human|human verification)(?:[.!… ]*)$/i.test(title)) {
        return `verification title: ${title}`;
      }
      const isVisible = (element: Element) => {
        const node = element as HTMLElement;
        const rect = node.getBoundingClientRect();
        const style = getComputedStyle(node);
        return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden" && style.display !== "none";
      };
      // Only inspect visible challenge *containers*: normal message content
      // must not trigger browser shutdown just because it discusses CAPTCHAs.
      for (const selector of [
        'iframe[src*="challenges.cloudflare.com"]',
        'iframe[src*="recaptcha/api2/"]',
        'iframe[src*="hcaptcha.com/captcha"]',
        '.cf-turnstile', '#cf-challenge-running', '#challenge-stage',
        '#challenge-form', '[data-testid="captcha-challenge"]',
      ]) {
        for (const element of document.querySelectorAll(selector)) {
          if (isVisible(element)) return `visible verification control: ${selector}`;
        }
      }
      const challengeContainer = document.querySelector('#challenge-stage, #challenge-form, .cf-browser-verification');
      if (challengeContainer && isVisible(challengeContainer) &&
          /(?:verify you are human|checking your browser|verify that you are human|security check|unusual traffic)/i.test(challengeContainer.textContent ?? "")) {
        return 'visible browser verification challenge';
      }
      return null;
    });
  } catch {
    // Navigation or manual tab closure can race a check. Never assume that
    // a page evaluation error means verification is needed.
    return null;
  }
}

async function getPage(context: BrowserContext): Promise<Page> {
  const pages = context.pages();
  if (pages.length > 0) return pages[0]!;
  return context.newPage();
}

function attachNetworkDebug(page: Page, cfg: Config) {
  if (!cfg.debug?.network) return;
  page.on("request", (req) => {
    if (req.url().includes("backend-api") || req.url().includes("conversation")) {
      log.debug(`[net] → ${req.method()} ${req.url().slice(0, 120)}`);
    }
  });
  page.on("response", (res) => {
    if (res.url().includes("backend-api") || res.url().includes("conversation")) {
      log.debug(`[net] ← ${res.status()} ${res.url().slice(0, 120)}`);
    }
  });
}


/** Extract a canonical UUID from strings like "local-chatgpt:f08711aa-…" or raw uuids. */
function normalizeUuid(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw.match(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
  );
  return m ? m[0]!.toLowerCase() : null;
}

// ---------------------------------------------------------------------------
// DOM scraping (ChatGPT / Codex UI, based on provided outerHTML sample)
// ---------------------------------------------------------------------------

/**
 * Read chat IDs and titles from the sidebar. When scrollAll is true, scroll the
 * virtualized history list to the end so chats outside the viewport are loaded.
 */
async function scrapeSidebarChats(page: Page, scrollAll = false): Promise<SidebarChat[]> {
  return await page.evaluate(async (shouldScroll) => {
    const uuidRe = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;
    const chats = new Map<string, { id: string; title: string; url: string }>();
    const links = () => Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/c/"], a[href*="/local/"]'));

    const collect = () => {
      for (const link of links()) {
        const match = link.getAttribute("href")?.match(uuidRe);
        if (!match) continue;
        const id = match[0].toLowerCase();
        const titleNode = link.querySelector("[data-thread-title]");
        const title = (
          titleNode?.textContent ||
          link.getAttribute("aria-label") ||
          link.textContent ||
          ""
        ).replace(/\s+/g, " ").trim();
        if (!title) continue;
        chats.set(id, { id, title, url: new URL(link.href, location.origin).toString() });
      }
    };

    collect();
    if (!shouldScroll || links().length === 0) return Array.from(chats.values());

    let scroller: HTMLElement | null = null;
    let node: HTMLElement | null = links()[0]!;
    while (node) {
      const style = getComputedStyle(node);
      if (
        node.scrollHeight > node.clientHeight + 20 &&
        /(auto|scroll)/.test(style.overflowY)
      ) {
        scroller = node;
        break;
      }
      node = node.parentElement;
    }
    if (!scroller) return Array.from(chats.values());

    const originalTop = scroller.scrollTop;
    let stableBottomPasses = 0;
    let previousSize = -1;
    scroller.scrollTop = 0;

    for (let pass = 0; pass < 200 && stableBottomPasses < 3; pass++) {
      collect();
      const atBottom = scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
      stableBottomPasses = atBottom && chats.size === previousSize
        ? stableBottomPasses + 1
        : 0;
      previousSize = chats.size;
      if (stableBottomPasses >= 2) break;
      scroller.scrollTop = Math.min(
        scroller.scrollTop + Math.max(200, scroller.clientHeight * 0.8),
        scroller.scrollHeight
      );
      await new Promise((resolve) => setTimeout(resolve, 120));
    }
    collect();
    scroller.scrollTop = originalTop;
    return Array.from(chats.values());
  }, scrollAll);
}

async function syncSidebarChats(page: Page, sql: Sql, scrollAll = false, browserName = "default"): Promise<SidebarChat[]> {
  const chats = await scrapeSidebarChats(page, scrollAll);
  await upsertSidebarChats(sql, chats, browserName);
  return chats;
}

/**
 * Extract the currently open conversation from the page.
 *
 * Selectors derived from the sample HTML:
 *   - conversation id: data-chatgpt-selection-conversation-id / URL /c/{uuid}
 *   - user bubbles:    [data-user-message-bubble="true"]  or  .group\/user-message
 *   - assistant:       [data-conversation-role="assistant"] ancestors
 *   - message ids:     data-chatgpt-search-message-ids
 *   - streaming:       presence of "Stop generating" / stop button, or
 *                      "Worked for …" unfinished state is NOT used; we look for
 *                      the stop-generating control or aria-busy style signals
 */
async function scrapeCurrentChat(page: Page): Promise<ScrapedChat | null> {
  return await page.evaluate(() => {
    const uuidRe =
      /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

    const extractUuid = (s: string | null | undefined): string => {
      if (!s) return "";
      const m = String(s).match(uuidRe);
      return m ? m[0]!.toLowerCase() : "";
    };

    // --- conversation id: URL first (stable), then page attributes ---
    let chatId = "";
    const pathMatch = location.pathname.match(/\/(?:c|local)\/([0-9a-f-]{36})/i);
    if (pathMatch) chatId = extractUuid(pathMatch[1]);

    if (!chatId) {
      // Prefer the message thread area over floating/sidebar clones
      const thread = Array.from(document.querySelectorAll("main")).find((main) =>
        main.getClientRects().length > 0 && getComputedStyle(main).visibility !== "hidden"
      ) || document.body;
      const sel = thread.querySelector("[data-chatgpt-selection-conversation-id]");
      if (sel) {
        chatId = extractUuid(sel.getAttribute("data-chatgpt-selection-conversation-id"));
      }
    }
    if (!chatId) chatId = extractUuid(location.href);
    if (!chatId) return null;

    // --- title ---
    // Do not use the first [aria-current="page"]: ChatGPT's *Home* navigation
    // button carries this attribute, even when a conversation is open.
    const headerTitle = Array.from(document.querySelectorAll('[data-app-shell-header-toolbar] .px-conversation-title-inline, [data-app-shell-header-toolbar] [class*="conversation-title"]')).find(el=>el.getClientRects().length && el.textContent?.trim())?.textContent?.trim();
    const matchingNav = Array.from(document.querySelectorAll<HTMLAnchorElement>('a[href*="/c/"], a[href*="/local/"]'))
      .find((link) => extractUuid(link.getAttribute("href")) === chatId);
    const sidebarTitle = matchingNav?.querySelector('[data-thread-title]')?.textContent?.trim()
      || matchingNav?.textContent?.trim();
    const documentTitle = ((window as any).__chatgptCtlUndecoratedTitle || document.title || "").replace(/\s*\| CTL:.*$/, "").replace(/\s*[|·]\s*ChatGPT.*$/i, "").trim();
    const usableTitle = (value: string | undefined): value is string =>
      Boolean(value && value.length <= 200 && !/^(home|chatgpt|codex)$/i.test(value));
    const title = [headerTitle, sidebarTitle, documentTitle].find(usableTitle) || "";

    // --- streaming? ---
    const stopBtn = Array.from(document.querySelectorAll('main button, button[data-testid="stop-button"], button[data-composer-navigation-target="stop"]')).find(b =>
      b.getClientRects().length > 0 && !b.closest('[inert], [data-app-shell-active-page="false"], [data-chatgpt-ctl-local-ui], [data-ctl-code-language]') && getComputedStyle(b).visibility !== 'hidden' &&
      (b.matches('[data-testid="stop-button"], [data-composer-navigation-target="stop"]') ||
       /^stop(?:$|\s+(?:generating|generation|streaming|response|responding|answer)\b)/i.test(b.getAttribute('aria-label') || '') ||
       /stop generating/i.test(b.textContent || '')));
    const isStreaming = Boolean(stopBtn);

    // --- messages: only nodes belonging to this conversation ---
    const messages: Array<{
      pullLinks?: string[];
      id: string;
      role: "user" | "assistant" | "system" | "tool";
      content: string;
      sequence: number;
      completed: boolean;
    }> = [];

    const seenIds = new Set<string>();
    let seq = 0;

    // Units that carry message ids. Filter by conversation when attribute present.
    // The browser UI mounts previous/alternate conversation surfaces behind
    // display:none. Only scrape the visible thread: hidden clones can contain
    // incomplete message markup and can win UUID de-duplication otherwise.
    const messageSelector = location.pathname.startsWith("/local/")
      ? '[data-chatgpt-search-message-ids], [data-message-author-role="user"][data-message-id], [data-message-author-role="assistant"][data-message-id]'
      : '[data-chatgpt-search-message-ids]';
    const visibleMains = Array.from(document.querySelectorAll("main")).filter((main) =>
      main.getClientRects().length > 0 && !main.closest('[inert], [data-app-shell-active-page="false"]') &&
      getComputedStyle(main).visibility !== "hidden" && main.querySelector(messageSelector)
    );
    const routeOwner = (el:Element) => {
      const owner = el.getAttribute('data-chatgpt-conversation-selection-target')?.toLowerCase();
      return owner===chatId || owner==="local-chatgpt:"+chatId;
    };
    const visibleMain = visibleMains.find(main => Array.from(main.querySelectorAll('[data-chatgpt-conversation-selection-target]')).some(el =>
      routeOwner(el) && el.getClientRects().length > 0 && !el.closest('[inert]'))) || visibleMains[0];
    const messageRoot = visibleMain || document;
    // ChatGPT's new conversation layout uses an internal local-chatgpt UUID
    // inside assistant turns, even when the URL identifies the canonical chat.
    // This alias is trustworthy ONLY if it matches the active transcript's
    // selection target. A global UUID comparison drops all assistant turns.
    const activeTranscript = Array.from(messageRoot.querySelectorAll(
      '[data-rail-chat-transcript="true"][data-chatgpt-conversation-selection-target]'
    )).find((el) => el.getClientRects().length > 0 && !el.closest('[inert], [data-app-shell-active-page="false"]') &&
      getComputedStyle(el).visibility !== "hidden" &&
      (routeOwner(el) ||
       el.getAttribute('data-chatgpt-conversation-selection-target')?.startsWith('local-chatgpt:')));
    const activeTranscriptAlias = activeTranscript?.getAttribute("data-chatgpt-conversation-selection-target") || "";
    const selectionRoot = Array.from(messageRoot.querySelectorAll('[data-chatgpt-conversation-selection-target]')).find(el =>
      el.getClientRects().length > 0 && !el.closest('[inert], [data-app-shell-active-page="false"]') &&
      getComputedStyle(el).visibility !== 'hidden' && routeOwner(el)) || activeTranscript;
    const messageNodes = Array.from(
      messageRoot.querySelectorAll(messageSelector)
    ).filter((node) => {
      if (!node.getClientRects().length || node.closest('[inert], [data-app-shell-active-page="false"]') || getComputedStyle(node).visibility === "hidden") return false;
      if (selectionRoot && !selectionRoot.contains(node)) return false;
      const owner =
        node.closest("[data-chatgpt-selection-conversation-id]") ||
        node.querySelector("[data-chatgpt-selection-conversation-id]");
      if (!owner) return true; // no owner attr → keep (legacy)
      const oid = extractUuid(
        owner.getAttribute("data-chatgpt-selection-conversation-id")
      );
      // Allow an internal local-chatgpt UUID only when it is *exactly*
      // the active visible transcript's alias. Other conversation surfaces
      // and arbitrary UUIDs remain excluded.
      const ownerToken = owner.getAttribute("data-chatgpt-selection-conversation-id") || "";
      return !oid || oid === chatId ||
        (ownerToken.startsWith("local-chatgpt:") &&
         ownerToken === activeTranscriptAlias &&
         Boolean(activeTranscript?.contains(node)));
    });

    // ChatGPT sometimes returns a rendered PR card instead of an <a href>.
    // Read only the card's explicit repo/number metadata; never click its
    // action or infer a PR from prose or a status badge. GitHub verifies state.
    const collectPullLinks = (node: Element) => {
      const excluded = 'pre,code,[data-chatgpt-ctl-local-ui]';
      const links = Array.from(node.querySelectorAll<HTMLAnchorElement>('a[href*="/pull/"]'))
        .filter(a => !a.closest(excluded)).map(a => a.href);
      const cardSelector = '[data-d-component="card"]';
      const cardExcluded = excluded + ',blockquote,[data-code-block="true"],[inert],[hidden],[aria-hidden="true"]';
      const label = (el: Element) => (el.textContent || '').replace(/\s+/g, ' ').trim();
      for (const card of Array.from(node.querySelectorAll(cardSelector))) {
        if (card.closest(cardExcluded) || !card.getClientRects().length ||
            getComputedStyle(card).visibility === 'hidden') continue;
        // Nested cards cannot contribute metadata to their parent.
        const own = (selector: string) => Array.from(card.querySelectorAll(selector))
          .filter(el => el.closest(cardSelector) === card && !el.closest(excluded));
        const visibleOwn = (selector: string) => own(selector).filter(el => !el.closest(cardExcluded));
        if (!own('svg.lucide-git-pull-request').length ||
            !visibleOwn('button[data-d-component="button"]').some(el => /^(?:open|view) pull request$/i.test(label(el)))) continue;
        const captions = visibleOwn('[data-d-component="caption"]').map(label);
        const numbers = captions.map(value => /^PR #([1-9]\d*)$/i.exec(value)).filter(Boolean);
        const repos = captions.map(value => /^([a-z0-9][a-z0-9-]*\/[a-z0-9_.-]+)(?=\s*(?:·|$))/i.exec(value)).filter(Boolean);
        if (numbers.length !== 1 || repos.length !== 1) continue;
        const repo = repos[0]?.[1], number = numbers[0]?.[1];
        if (!repo || !number) continue;
        if (repo.endsWith('/.') || repo.endsWith('/..')) continue;
        links.push('https://github.com/' + repo + '/pull/' + number);
      }
      return links;
    };

    let lastParsedNode: Element | undefined;
    for (const node of messageNodes) {
      if (!node.hasAttribute("data-chatgpt-search-message-ids") && node.closest("[data-chatgpt-search-message-ids]")) continue;
      const idsAttr = node.getAttribute("data-chatgpt-search-message-ids") || node.getAttribute("data-message-id") || "";
      const ids = idsAttr
        .split(/\s+/)
        .map((x) => extractUuid(x))
        .filter(Boolean);
      const id = ids[0];
      if (!id || seenIds.has(id)) continue;
      seenIds.add(id);

      const unitKey =
        node.getAttribute("data-content-search-unit-key") ||
        node.getAttribute("data-chatgpt-search-unit-key") ||
        node.closest("[data-content-search-unit-key], [data-chatgpt-search-unit-key]")?.getAttribute("data-content-search-unit-key") ||
        node.closest("[data-chatgpt-search-unit-key]")?.getAttribute("data-chatgpt-search-unit-key") ||
        "";
      let role: "user" | "assistant" | "system" | "tool" = "assistant";
      if (
        /:user$/i.test(unitKey) || node.getAttribute("data-message-author-role")==="user" ||
        node.querySelector("[data-user-message-bubble]") ||
        node.closest(".group\\/user-message")
      ) {
        role = "user";
      } else if (
        /:assistant$/i.test(unitKey) ||
        node.getAttribute("data-conversation-role") === "assistant" ||
        node.closest("[data-conversation-role='assistant']") ||
        node.querySelector('[data-markdown-text-style="assistant-message"]')
      ) {
        role = "assistant";
      }

      // Content: user pre-wrap, assistant markdown root, then fallbacks
      let content = "";
      const preWrap = node.querySelector(
        ".whitespace-pre-wrap, [class*='whitespace-pre-wrap']"
      );
      const markdown = node.querySelector(
        '[data-markdown-text-style="assistant-message"], [class*="MarkdownRoot"]'
      );
      const bubble = node.querySelector(
        "[data-user-message-bubble] .text-size-chat, [data-user-message-bubble]"
      );
      const candidate = (role === "user" ? preWrap || bubble : markdown || preWrap) || node;
      const cleanCandidate = candidate.cloneNode(true) as Element;
      cleanCandidate.querySelectorAll('[data-chatgpt-ctl-local-ui], [data-chatgpt-ctl-edit], [data-chatgpt-ctl-run], [data-chatgpt-ctl-run-status], .chatgpt-ctl-stream').forEach(el => el.remove());
      content = (cleanCandidate.textContent || "").trim();
      // ChatGPT renders fenced code as a visual CodeBlock (pre > code), not
      // literal Markdown fences. Persist the exact code and its language in
      // a machine-readable form so the PostgreSQL/Ratatui code tab can find it.
      // Exclude non-code "pre" decorations and do not serialize toolbar text.
      const blocks: string[] = [];
      // Two currently observed ChatGPT layouts:
      //   Rust/Bash: <pre><code>...</code></pre>
      //   TOML:      <div data-code-block="true">...<code>...</code></div>
      // Index the outer code-block once; do not include inline prose <code> or
      // duplicate the same block through both selectors.
      const codeRoots = Array.from(candidate.querySelectorAll('[data-code-block="true"], [class*="CodeBlock-"]'))
        .filter(root => !root.parentElement?.closest('[data-code-block="true"], [class*="CodeBlock-"]'));
      const processed = new Set<Element>();
      const appendCode = (code: Element, root: Element) => {
        if (processed.has(code)) return;
        const value = (code.textContent || '').replace(/\r\n/g, '\n').trimEnd();
        if (!value.trim()) return;
        const header = root.querySelector('[class*="ActionBar"] [class*="truncate"], [data-code-language]');
        const hint = header?.getAttribute('data-code-language') || header?.textContent ||
          Array.from(code.classList).find(x => x.startsWith('language-'))?.replace(/^language-/, '') || '';
        const language = hint.trim().toLowerCase().replace(/[^a-z0-9+#._-]/g, '').slice(0, 32);
        const longest = Math.max(3, ...Array.from(value.matchAll(/`+/g), m => m[0].length + 1));
        const fence = '`'.repeat(longest);
        blocks.push(`${fence}${language}\n${value}\n${fence}`);
        processed.add(code);
      };
      for (const root of codeRoots) {
        const code = root.querySelector('pre > code, [class*="CodeContent"], .chatgpt-code-scrollport code');
        if (code) appendCode(code, root);
      }
      // Legacy ChatGPT markup has no code-block wrapper, only pre > code.
      for (const code of Array.from(candidate.querySelectorAll('pre > code'))) {
        if (processed.has(code)) continue;
        const pre = code.parentElement;
        const root = pre?.closest('[class*="InlineCodePane"], [class*="CodeBlock"], [data-code-block]')?.parentElement?.parentElement || pre?.parentElement;
        if (root) appendCode(code, root);
      }
      if (blocks.length) content += '\n\n' + blocks.join('\n\n');

      // Drop UI chrome noise that often prefixes assistant blocks
      content = content.replace(/^ChatGPT said:\s*/i, "").trim();
      if (!content && role !== "user") continue;

      const turnMatch = unitKey.match(/(?:fallback-)?turn[-_](\d+)/i);
      const parentMatch = unitKey.match(/^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}):\d+:assistant$/i);
      lastParsedNode = node;
      messages.push({
        id,
        role,
        content,
        sequence: seq++,
        pullLinks: role === "assistant" ? collectPullLinks(node) : [],
        ...(turnMatch ? { turnOrder: Number(turnMatch[1]) } : {}),
        ...(parentMatch && role === "assistant" ? {questionId:parentMatch[1]!.toLowerCase()} : {}),
        completed: !isStreaming,
      });
    }

    if (isStreaming && messages.length > 0) {
      for (let i = messages.length - 1; i >= 0; i--) {
        if (messages[i]!.role === "assistant") {
          messages[i]!.completed = false;
          break;
        }
      }
    }

    // A native zero-height trailing spacer proves the tail is mounted even
    // when the user is reading higher up or the final answer is incomplete.
    const virtualTurns = selectionRoot?.querySelectorAll('[data-virtualized-turn]');
    const lastNode = lastParsedNode;
    let tailMounted = false;
    if (virtualTurns?.length) {
      const spacer = selectionRoot?.lastElementChild;
      tailMounted = Boolean(lastNode && virtualTurns[virtualTurns.length - 1]?.contains(lastNode) &&
        spacer?.getAttribute('aria-hidden') === 'true' && (spacer as HTMLElement).style.height === '0px');
    } else if (lastNode && !messageRoot.querySelector('[data-virtualized-turn]')) {
      let scrollHost: Element | null = lastNode.parentElement;
      while (scrollHost && !(scrollHost.clientHeight > 0 && scrollHost.scrollHeight > scrollHost.clientHeight + 2 &&
        /auto|scroll|overlay/.test(getComputedStyle(scrollHost).overflowY))) scrollHost = scrollHost.parentElement;
      scrollHost ||= document.scrollingElement;
      tailMounted = Boolean(scrollHost && scrollHost.scrollHeight - scrollHost.clientHeight - scrollHost.scrollTop <= 2);
    }
    return {
      id: chatId,
      title: title || chatId,
      url: location.href,
      messages,
      isStreaming,
      tailMounted,
    };
  });
}

// Generation observation is independent of normal hook/history readiness.
// Read the latest persisted row even after watcher or Chromium restarts.
async function latestAnswerGeneration(sql: Sql, chatId: string) {
  const rows = await sql`SELECT run_id::text, question_id::text, assistant_id::text,
    started_at, last_streaming_at, finished_at, resolved_at, status
    FROM chat_answer_generations WHERE chat_id=${chatId}::uuid
    ORDER BY started_at DESC, run_id DESC LIMIT 1`;
  return rows[0] ?? null;
}

type AnswerIdleSample = NonNullable<ReturnType<typeof idleGenerationSample>>;
const answerIdleByPage = new WeakMap<Page, AnswerIdleSample>();

async function observeAnswerGeneration(sql: Sql, page: Page, chatId: string) {
  // Avoid scraping large conversations again when no generation is active.
  const native = await page.evaluate(() => {
    const w=window as any;
    return {visible:w.__ctlAnswerGenerationVisible?.() === true, timer:w.__ctlAnswerGeneration ?? null};
  });
  if (!native.visible && (await latestAnswerGeneration(sql, chatId))?.status !== "running") {
    answerIdleByPage.delete(page);
    return;
  }
  const chat = await scrapeCurrentChat(page);
  if (!chat || chat.id !== chatId || normalizeUuid(chat.url) !== chatId || normalizeUuid(page.url()) !== chatId) {
    answerIdleByPage.delete(page);
    return;
  }
  const observedAt = new Date().toISOString();
  const evidence = generationEvidence(chat);
  if (!evidence.streaming) {
    // A missing Stop button during route hydration or history navigation
    // must not finish an unseen generation. Require the real mounted tail.
    if (!await page.evaluate(isConversationMounted, chatId).catch(() => false)) {
      answerIdleByPage.delete(page);
      return;
    }
  }
  const idle = idleGenerationSample(answerIdleByPage.get(page), chatId, evidence, observedAt);
  if (idle) answerIdleByPage.set(page, idle);
  else answerIdleByPage.delete(page);
  if (!evidence.streaming && (!idle || idle.count < 2)) return;
  if (normalizeUuid(page.url()) !== chatId) return;

  // Serialize observations from duplicate panes and avoid a stale idle sample
  // closing a generation another pane has seen streaming more recently.
  await sql.begin(async tx => {
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${chatId + ':answer-generation'}, 0))`;
    const rows = await tx`SELECT run_id::text, question_id::text, assistant_id::text, last_streaming_at
      FROM chat_answer_generations WHERE chat_id=${chatId}::uuid AND status='running'`;
    const active = rows[0] ?? null;
    const at = evidence.streaming ? observedAt : idle!.firstAt;
    if (active && +new Date(active.last_streaming_at) > +new Date(at)) {
      if (!evidence.streaming) answerIdleByPage.delete(page);
      return;
    }
    // Use the browser\'s first observed Stop-control timestamp when available.
    let startedAt = observedAt;
    if (!active && evidence.streaming) {
      const latest = await tx`SELECT resolved_at FROM chat_answer_generations
        WHERE chat_id=${chatId}::uuid ORDER BY started_at DESC LIMIT 1`;
      const previousEnd=latest[0]?.resolved_at ? +new Date(latest[0].resolved_at) : 0;
      if (previousEnd >= +new Date(at)) return;
      const local=Number(native.timer?.localStartedMs);
      if (native.visible && native.timer?.chat===chatId && Number.isFinite(local) &&
          local>previousEnd && local<=+new Date(observedAt) && local>0) startedAt=new Date(local).toISOString();
    }
    const action = generationTransition(active, evidence, !evidence.streaming && !!idle && idle.count >= 2);
    if (action === "replace" || action === "unobserved") {
      await tx`UPDATE chat_answer_generations SET status='unobserved', resolved_at=${observedAt}::timestamptz
        WHERE run_id=${active!.run_id}::uuid`;
    }
    if (action === "start" || action === "replace") {
      // Thinking can begin before the normal persistence gate establishes a
      // baseline, including the first turn of a newly created chat.
      await tx`INSERT INTO chats(id,title,url) VALUES(${chatId}::uuid,${chat.title},${chat.url}) ON CONFLICT(id) DO NOTHING`;
      await tx`INSERT INTO chat_answer_generations(run_id,chat_id,question_id,assistant_id,started_at,last_streaming_at,status)
        VALUES(${randomUUID()}::uuid,${chatId}::uuid,${evidence.questionId}::uuid,${evidence.assistantId}::uuid,
          ${startedAt}::timestamptz,${observedAt}::timestamptz,'running')`;
    } else if (action === "continue") {
      await tx`UPDATE chat_answer_generations SET
        question_id=COALESCE(question_id,${evidence.questionId}::uuid),
        assistant_id=COALESCE(${evidence.assistantId}::uuid,assistant_id),
        last_streaming_at=${observedAt}::timestamptz WHERE run_id=${active!.run_id}::uuid`;
    } else if (action === "finish") {
      await tx`UPDATE chat_answer_generations SET status='finished',
        question_id=COALESCE(question_id,${evidence.questionId}::uuid),
        assistant_id=COALESCE(${evidence.assistantId}::uuid,assistant_id),
        finished_at=${at}::timestamptz, resolved_at=${observedAt}::timestamptz WHERE run_id=${active!.run_id}::uuid`;
    }
  });
  // No close/navigation handler fabricates a finished_at.
}

/** Opening a pane requires hydration, not completion of an assistant turn. */
async function waitForConversationOpen(page: Page, chatId: string, timeoutMs = 45_000): Promise<void> {
  // Timer polling also works when a new page is not the selected tab (RAF
  // polling can be suspended in a background Chromium tab).
  await page.waitForFunction(isConversationMounted, chatId, { timeout: timeoutMs, polling: 200 });
}

/**
 * Explicit operations requiring completed history may wait for generation and
 * mount the terminal turn once. Ordinary open and background polls do not use
 * this gate.
 */
async function waitForConversationReady(
  page: Page,
  chatId: string,
  timeoutMs = 45_000
): Promise<ScrapedChat> {
  let scrollToEnd = true;
  const deadline = Date.now() + timeoutMs;
  await page.waitForLoadState("domcontentloaded", { timeout: Math.min(timeoutMs, 15_000) }).catch(() => undefined);
  // ChatGPT may keep hidden/inert previous surfaces mounted during navigation.
  // Never wait on `.first()` here: it can point to a permanently hidden main.
  await page.locator("main:visible").first()
    .waitFor({ state: "visible", timeout: Math.min(timeoutMs, 20_000) });
  await page.locator('#prompt-textarea:visible, [data-composer-markdown][contenteditable="true"]:visible, [contenteditable="true"][role="textbox"]:visible, textarea:visible').first()
    .waitFor({ state: "visible", timeout: Math.min(timeoutMs, 20_000) });

  let previousSignature = "";
  let stableSamples = 0;
  while (Date.now() < deadline) {
    // ChatGPT can reuse a mounted page while its route is being replaced.
    // Do not spend 45 seconds waiting for a conversation which is no longer
    // the active URL (or establish a ZIP baseline for that stale route).
    const routeId = normalizeUuid(page.url());
    if (routeId && routeId !== chatId) {
      throw new Error(`conversation route changed while loading: expected=${chatId} actual=${routeId}`);
    }
    // Explicit history operations may mount the terminal turn once, but never
    // repeatedly scroll the user's pane while a response is streaming.
    if (scrollToEnd) {
      const current = await scrapeCurrentChat(page).catch(() => null);
      if (current?.id === chatId && !current.isStreaming) {
        await page.evaluate(() => {
          const roots = Array.from(document.querySelectorAll<HTMLElement>('main .thread-scroll-container, main [data-mcp-app-scroll-host="true"]'));
          const thread = roots.find(el => el.getClientRects().length && !el.closest('[inert]'));
          if (thread) thread.scrollTop = thread.scrollHeight;
        }).catch(() => undefined);
        scrollToEnd = false;
      }
    }
    await page.waitForTimeout(500);

    const snapshot = await scrapeCurrentChat(page).catch(() => null);
    if (!snapshot || snapshot.id !== chatId || snapshot.messages.length === 0 || snapshot.isStreaming) {
      previousSignature = "";
      stableSamples = 0;
      continue;
    }
    const signature = JSON.stringify(snapshot.messages.map((message) => [
      message.id, message.role, message.content.length, message.completed, message.turnOrder ?? null,
    ]));
    if (signature === previousSignature) stableSamples++;
    else stableSamples = 0;
    previousSignature = signature;
    // Three equal snapshots over ~1.5s avoids treating an early partial render
    // as the baseline while older turns or attachment controls are still mounting.
    if (stableSamples >= 3) return snapshot;
  }
  throw new Error(`conversation ${chatId} did not finish loading within ${timeoutMs}ms`);
}

function configurePage(page: Page, cfg: Config) {
  page.setDefaultTimeout(cfg.browser?.selector_timeout_ms ?? 20_000);
  page.setDefaultNavigationTimeout(cfg.browser?.navigation_timeout_ms ?? 45_000);
}

async function openChatGPT(page: Page, cfg: Config) {
  const timeout = cfg.browser?.navigation_timeout_ms ?? 45_000;
  configurePage(page, cfg);

  let target = cfg.chatgpt.url;
  if (cfg.chatgpt.conversation_id) {
    const id = cfg.chatgpt.conversation_id.replace(/^\/(?:c|local)\//, "");
    target = new URL(cfg.chatgpt.conversation_id.startsWith("/local/") ? `/local/${id}` : `/c/${id}`, cfg.chatgpt.url).toString();
  }

  log.info(`[nav] goto ${target}`);
  await page.goto(target, { waitUntil: "domcontentloaded", timeout });
  // Allow React hydration
  await page.waitForTimeout(1500);
}

/** Keep an existing ChatGPT tab/current chat; only navigate fresh or foreign tabs. */
async function ensureCurrentChatGPTPage(page: Page, cfg: Config) {
  configurePage(page, cfg);
  const configured = new URL(cfg.chatgpt.url);
  const current = page.url();
  if (!current.startsWith(`${configured.origin}/`)) {
    await page.goto(cfg.chatgpt.url, { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(1500);
  }
}

async function syncChatsCommand(cfg: Config, configPath: string, quiet = false) {
  try {
    const response = await fetch(`http://${CONTROL_HOST}:${CONTROL_PORT}/sync-chats`, {
      method: "POST", headers: { "content-type": "application/json" }, body: "{}",
    });
    if (response.ok) {
      const result = await response.json() as { total?: number; browsers?: Array<{ browser_name: string; count: number }> };
      if (!quiet) for (const browser of result.browsers ?? []) console.log(`${browser.browser_name}\t${browser.count} chats synchronized`);
      log.info(`[chats] refreshed ${result.total ?? 0} sidebar chats through the running multi-browser watcher`);
      return;
    }
    if (response.status !== 404) throw new Error(await response.text());
  } catch (error) {
    if (error instanceof Error && !/fetch failed|ECONNREFUSED|Failed to fetch/i.test(error.message)) throw error;
  }
  const sql = openDb(cfg);
  const profiles = await discoverBrowserProfiles(cfg, configPath);
  let total = 0;
  try {
    await ensureBrowserSchema(sql);
  await ensureChatFilesSchema(sql);
    for (const profile of profiles) {
      const allowed = await browserStartupEnabled(sql, profile.name);
      await registerBrowser(sql, profile);
      if (!allowed) {
        log.info(`[watch] browser=${profile.name} stays closed (manual close persisted)`);
        continue;
      }
      const context = await launchContext(cfg, configPath, cfg.browser?.headless ?? false, profile.name);
      try {
        const page = await getPage(context);
        attachNetworkDebug(page, cfg);
        await ensureCurrentChatGPTPage(page, cfg);
        const chats = await syncSidebarChats(page, sql, true, profile.name);
        total += chats.length;
        if (!quiet) {
          for (const chat of chats) console.log(`${profile.name}\t${chat.id}\t${chat.title}`);
        }
        log.info(`[chats] browser=${profile.name} synchronized ${chats.length} sidebar chats`);
      } finally {
        await context.close();
      }
    }
    log.info(`[chats] synchronized ${total} sidebar chat rows across ${profiles.length} browser profile(s)`);
  } finally {
    await sql.end();
  }
}

/** Legacy one-shot open is intentionally routed through the watch control server. */
async function openChatCommand(_cfg: Config, _configPath: string, rawId: string) {
  const chatId = normalizeUuid(rawId);
  if (!chatId) throw new Error(`open: invalid chat id "${rawId}"`);
  const response = await fetch(
    `http://${CONTROL_HOST}:${CONTROL_PORT}/open`,
    {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ chat_id: chatId }),
    }
  );
  const result = await response.json().catch(() => ({})) as { error?: string; url?: string; browser_name?: string; already_open?: boolean };
  if (!response.ok) {
    throw new Error(result.error || `watch control server returned ${response.status}; start \`bun run watch\` first`);
  }
  console.log(`${result.already_open ? "focused" : "opened"} ${chatId} in browser ${result.browser_name || "default"} (${result.url || "ChatGPT"})`);
}

async function sendMessageCommand(
  _cfg: Config,
  _configPath: string,
  text: string,
  files: string[],
  draft = false
) {
  if (!text.trim() && files.length === 0) {
    throw new Error("send: provide message text or at least one file");
  }
  const resolvedFiles = files.map((file) => path.resolve(file));
  for (const file of resolvedFiles) await access(file, constants.R_OK);
  const response = await fetch(`http://${CONTROL_HOST}:${CONTROL_PORT}/send`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ text, files: resolvedFiles, draft }),
  });
  const result = await response.json().catch(() => ({})) as { error?: string; chat_id?: string; browser_name?: string };
  if (!response.ok) throw new Error(result.error || `watch control server returned ${response.status}; start \`bun run watch\` first`);
  log.info(`[send] ${draft ? "draft prepared (not submitted)" : "submitted"} in browser=${result.browser_name ?? "virtual-focus"} chat=${result.chat_id ?? "current"}`);
}

// ---------------------------------------------------------------------------
// Commands
// ---------------------------------------------------------------------------

async function doctor(cfg: Config, configPath: string) {
  log.info(`[doctor] bun=${Bun.version} platform=${process.platform} arch=${process.arch}`);
  log.info(`[doctor] config=${configPath}`);
  log.info(`[doctor] nixos=${await isNixOS()}`);
  log.info(`[doctor] configured executable=${cfg.browser?.executable_path || "(auto)"}`);

  const executablePath = await resolveBrowserExecutable(cfg, configPath);
  log.info(`[doctor] selected browser=${executablePath}`);
  log.info(`[doctor] chromium sandbox=${cfg.browser?.chromium_sandbox ?? true}`);
  const version = await commandOutput([executablePath, "--version"]);
  log.info(`[doctor] browser --version exit=${version.code} ${version.stdout || version.stderr}`);

  log.info("[doctor] attempting Playwright headless launch...");
  const browser = await chromium.launch({
    executablePath,
    headless: true,
    chromiumSandbox: cfg.browser?.chromium_sandbox ?? true,
  });
  try {
    const page = await browser.newPage();
    await page.goto("data:text/html,<title>ok</title>");
    log.info(`[doctor] launch OK; title=${await page.title()}`);
  } finally {
    await browser.close();
  }

  const sql = openDb(cfg);
  try {
    const rows = await sql`SELECT current_database() AS db, current_user AS usr, NOW() AS ts`;
    log.info(`[doctor] db ok database=${rows[0]?.db} user=${rows[0]?.usr}`);
  } catch (e) {
    log.error(`[doctor] db FAILED: ${formatError(e)}`);
    throw e;
  } finally {
    await sql.end();
  }

  log.info("[doctor] OK");
}

/**
 * Launch a NORMAL Chromium (no Playwright automation) so the user can log in.
 * Cookies / local storage land in profile_dir and are reused by watch/dump.
 */
async function login(cfg: Config, configPath: string, browserName = "default", initialUrl?: string) {
  browserName = normalizeBrowserName(browserName);
  const executablePath = await resolveBrowserExecutable(cfg, configPath);
  const profileDir = resolveBrowserProfileDir(cfg, configPath, browserName);
  await mkdir(profileDir, { recursive: true, mode: 0o700 });

  log.info(`[login] browser=${executablePath}`);
  log.info(`[login] browser-name=${browserName}`);
  log.info(`[login] profile=${profileDir}`);
  log.info("[login] launching a NORMAL Chromium process (no Playwright/CDP automation)");
  log.info("[login] sign into ChatGPT, open any chat, then CLOSE this Chromium window.");
  log.info("[login] this command will finish when the browser exits.\n");

  const proc = Bun.spawn(
    [
      executablePath,
      `--user-data-dir=${profileDir}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--new-window",
      initialUrl ?? cfg.chatgpt.url,
    ],
    {
      stdin: "inherit",
      stdout: "inherit",
      stderr: "inherit",
      env: process.env,
    }
  );

  const code = await proc.exited;
  if (code !== 0) throw new Error(`Manual Chromium login process exited with code ${code}`);
  log.info(`[login] browser closed; profile saved: ${profileDir}`);
  log.info("[login] next: bun run watch; all registered profiles are loaded automatically");
}

async function dump(cfg: Config, configPath: string) {
  const sql = openDb(cfg);
  await ensureBrowserSchema(sql);
  await ensureChatFilesSchema(sql);
  const context = await launchContext(cfg, configPath, cfg.browser?.headless ?? false);
  try {
    const page = await getPage(context);
    attachNetworkDebug(page, cfg);
    await openChatGPT(page, cfg);
    await syncSidebarChats(page, sql, true);
    const chat = await scrapeCurrentChat(page);
    if (!chat) {
      log.warn("[dump] no conversation detected on the page — are you logged in?");
      return;
    }
    log.info(`[dump] chat=${chat.id} title="${chat.title}" messages=${chat.messages.length}`);
    await persistChat(sql, chat, 0, new Map());
  } finally {
    await context.close();
    await sql.end();
  }
}

async function persistChat(sql: Sql, chat: ScrapedChat, settleMs: number, prevIncomplete: Map<string, number>, browserName = "default", reindexSequence = false): Promise<Set<string>> {
  const newlyCompletedAssistantMessages = new Set<string>();
  await sql.begin(async transaction => {
    const tx = transaction as Sql;
    // Serialize all order/content writers for the same chat. Readers see either
    // the old complete order or the new one, never intermediate local indices.
    await tx`SELECT pg_advisory_xact_lock(hashtextextended(${"conversation-order:" + chat.id},0))`;
    await upsertChat(tx, chat, browserName);
    const existing = await tx`SELECT id::text AS id, role, sequence FROM messages
      WHERE chat_id=${chat.id}::uuid ORDER BY sequence,first_seen_at,id` as unknown as {id:string;role:string;sequence:number}[];
    const userIds = new Set([...existing, ...chat.messages].filter(m=>m.role==='user').map(m=>m.id));
    const observedMessages = chat.messages.filter(m=>m.role!=='assistant' || !m.questionId || userIds.has(m.questionId));
    const missingParent = observedMessages.length !== chat.messages.length;
    if (missingParent) log.debug(`[persist] chat=${chat.id} deferring assistant rows whose native parent question is not yet indexed`);
    const observed = observedConversationIds(observedMessages, existing);
    const ordered = mergeConversationOrder(existing.map(m=>m.id), observed,
      {tail:!missingParent && (reindexSequence || chat.tailMounted === true)});
    const positions = new Map<string,number>(ordered.map((id:string, sequence:number)=>[id,sequence]));
    const existingById = new Map(existing.map(m=>[m.id,m]));
    for (const msg of observedMessages) {
      // Debounce completion: if just flipped to completed, wait settleMs
      if (msg.completed && prevIncomplete.has(msg.id)) {
        const firstIncompleteAt = prevIncomplete.get(msg.id)!;
        if (Date.now() - firstIncompleteAt < settleMs) {
          // still within settle window — treat as incomplete for this tick
          msg.completed = false;
        }
      }
      if (!msg.completed) {
        if (!prevIncomplete.has(msg.id)) prevIncomplete.set(msg.id, Date.now());
      } else {
        prevIncomplete.delete(msg.id);
      }

      const status = await upsertMessage(tx, chat.id, {...msg, sequence:positions.get(msg.id) ?? msg.sequence}, true);
      if (msg.role === "assistant" && msg.completed && (status === "inserted" || status === "completed")) {
        newlyCompletedAssistantMessages.add(msg.id);
      }
      if (status === "inserted" || status === "completed") {
        log.info(
          `[persist] ${status} chat=${chat.id.slice(0, 8)} ${msg.role} ` +
            `seq=${positions.get(msg.id) ?? msg.sequence} id=${msg.id.slice(0, 8)}… chars=${msg.content.length}`
        );
      }
    }
    // Existing unmounted messages may have shifted as a window was merged.
    // Update only changed rows, with a single set-based SQL statement.
    const observedIds = new Set(observedMessages.map(m=>m.id));
    const shifts = ordered.flatMap((id:string,sequence:number)=>
      !observedIds.has(id) && existingById.get(id)?.sequence !== sequence ? [{id,sequence}] : []);
    if (shifts.length) await tx`UPDATE messages AS m SET sequence=x.sequence
      FROM jsonb_to_recordset(${tx.json(shifts)}::jsonb) AS x(id uuid,sequence integer)
      WHERE m.chat_id=${chat.id}::uuid AND m.id=x.id AND m.sequence IS DISTINCT FROM x.sequence`;
  });
  return newlyCompletedAssistantMessages;
}

async function once(cfg: Config, configPath: string) {
  const sql = openDb(cfg);
  await ensureBrowserSchema(sql);
  await ensureChatFilesSchema(sql);
  const context = await launchContext(cfg, configPath, cfg.browser?.headless ?? false);
  const settleMs = cfg.chatgpt.complete_settle_ms ?? 800;
  try {
    const page = await getPage(context);
    attachNetworkDebug(page, cfg);
    await openChatGPT(page, cfg);
    await syncSidebarChats(page, sql, true);
    const chat = await scrapeCurrentChat(page);
    if (!chat) {
      log.warn("[once] no conversation on page");
      return;
    }
    await persistChat(sql, chat, settleMs, new Map());
  } finally {
    await context.close();
    await sql.end();
  }
}


const CONTROL_HOST = process.env.CHATGPT_CTL_HOST || "127.0.0.1";
const CONTROL_PORT = Number(process.env.CHATGPT_CTL_PORT || 17381);

function safeFilename(raw: string): string {
  const leaf = path.basename(raw.replace(/\\/g, "/")).replace(/[^\p{L}\p{N}._ -]/gu, "_").trim();
  return leaf && leaf.toLowerCase().endsWith(".zip") ? leaf : `${leaf || "chatgpt-download"}.zip`;
}

type ZipTarget = { index: number; label: string; selector: string; kind: "link" | "card"; messageOrder: number | null; messageId: string | null; identity: string; explicitZip?: boolean };

/**
 * ChatGPT renders assistant-generated files as DIL pressables (`role=link`),
 * not ordinary <a href> elements. User-uploaded files use resource-card
 * buttons. Keep ordinary anchors as a fallback for older ChatGPT builds.
 */
async function findZipTargets(page: Page): Promise<ZipTarget[]> {
  const selector = 'a[href], [role="link"], button[aria-label]';
  return page.locator(selector).evaluateAll((elements, selector) => {
    const result: ZipTarget[] = [];
    elements.forEach((element, index) => {
      const el = element as HTMLElement;
      const aria = el.getAttribute("aria-label") || "";
      const downloadName = el.getAttribute("download") || "";
      const title = el.getAttribute("title") || el.querySelector('[title$=".json" i]')?.getAttribute("title") || "";
      const href = el instanceof HTMLAnchorElement ? el.href : "";
      const text = (el.innerText || "").replace(/\s+/g, " ").trim();
      const isLink = el instanceof HTMLAnchorElement || el.getAttribute("role") === "link";
      // A PR title can mention ZIP (e.g. "Add ZIP hook editing").
      // Never probe GitHub PR navigation as an attachment, even if its label
      // matches the descriptive ZIP heuristic.
      const linkHref = href || el.getAttribute("href") || el.closest("a[href]")?.getAttribute("href") || "";
      if (/^(?:https?:\/\/)?(?:www\.)?github\.com\/[^/]+\/[^/]+\/pull\/\d+(?:[/?#]|$)/i.test(linkHref) ||
          /^\s*(?:Open\s+)?PR\s*#\d+\b/i.test(text) ||
          /^\s*(?:Open\s+)?PR\s*#\d+\b/i.test(aria)) return;
      const context = `${aria} ${downloadName} ${title} ${text} ${href}`;
      const hasZipExtension = /\.zip(?:$|[?#\s])/i.test(context);
      // DIL download pressables sometimes expose only a descriptive label such
      // as "Open Download the repaired full project ZIP", with no filename.
      // Include those links; the browser Download event supplies the real name.
      const isDescriptiveZipLink = isLink && /\bzip\b/i.test(`${aria} ${title} ${text}`);
      // Try all assistant-owned generated download controls. The newest link
      // may be release notes rather than a ZIP; verify the bytes, then fall
      // back to preceding links in the SAME assistant message.
      const isGeneratedDownload = isLink && /^(?:Open\s+)?Download\b/i.test(`${aria} ${text}`.trim());
      if (!isLink || (!hasZipExtension && !isDescriptiveZipLink && !isGeneratedDownload)) return;
      if (!el.getClientRects().length || getComputedStyle(el).visibility === "hidden") return;

      const label = [aria, downloadName, title, text].find((value) => /\.zip(?:$|[?#\s])/i.test(value))
        || aria || downloadName || title || text || href;
      // ChatGPT's conversation DOM is not guaranteed to be chronological.
      // DIL attachment nodes can be nested in portals, so inspect all ancestors
      // for either of the conversation search-unit attributes.
      let ancestor: HTMLElement | null = el;
      let messageOrder: number | null = null;
      // Prefer the same message UUID used by the history scraper. This makes
      // attachment identity independent of DOM order and repeated scans.
      const messageUnit = el.closest("[data-chatgpt-search-message-ids]");
      const rawMessageIds = messageUnit?.getAttribute("data-chatgpt-search-message-ids") || "";
      let messageId = rawMessageIds.split(/\s+/).map((value) =>
        value.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] || ""
      ).find(Boolean) || "";
      while (ancestor) {
        // Older ChatGPT DOM variants may not expose the search-message id.
        // Fall back to stable message metadata, never to a volatile element index.
        if (!messageId) {
          const fallbackId =
            ancestor.getAttribute("data-dil-message-id") ||
            ancestor.getAttribute("data-dil-source-message-id") ||
            ancestor.getAttribute("data-chatgpt-selection-message-id") ||
            ancestor.getAttribute("data-message-id") || "";
          messageId = fallbackId.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] || "";
        }
        if (messageOrder === null) {
          const keys = [
            ancestor.getAttribute("data-content-search-unit-key") || "",
            ancestor.getAttribute("data-chatgpt-search-unit-key") || "",
          ];
          for (const key of keys) {
            const match = key.match(/(?:fallback-)?turn[-_](\d+)/i);
            if (match) {
              messageOrder = Number(match[1]);
              break;
            }
          }
        }
        ancestor = ancestor.parentElement;
      }
      const cleanLabel = label.replace(/^Open\s+Download\s+/i, "").trim();
      const stableMessageId = messageId.toLowerCase();
      result.push({
        index,
        label: cleanLabel,
        selector,
        kind: isLink ? "link" : "card",
        messageOrder,
        messageId: stableMessageId || null,
        identity: `${stableMessageId || `turn-${messageOrder ?? "unknown"}`}|${cleanLabel}`,
        explicitZip: hasZipExtension || isDescriptiveZipLink,
      });
    });
    return result;
  }, selector);
}

async function waitForDownload(click: () => Promise<unknown>, page: Page): Promise<Download | null> {
  // Attach the listener before clicking. A timeout is a recoverable UI race,
  // not a fatal watcher error; importantly, it must never cause a second,
  // unscoped click on an arbitrary button elsewhere in the page.
  const downloadPromise = page.waitForEvent("download", { timeout: 12_000 }).then(
    (download) => download,
    () => null,
  );
  await click();
  return await downloadPromise;
}

async function downloadZipTarget(page: Page, targetInfo: ZipTarget, directory: string): Promise<string | null> {
  await mkdir(directory, { recursive: true });
  // Re-resolve the attachment immediately before interaction. A DOM index
  // captured during an earlier poll can point at an unrelated button after
  // streaming/layout changes, so only click a currently matching identity.
  const currentTargets = await findZipTargets(page);
  const currentMatches = currentTargets.filter((candidate) => candidate.identity === targetInfo.identity);
  if (currentMatches.length !== 1) {
    log.warn(`[download] target '${targetInfo.label}' is no longer uniquely present; refusing to click`);
    return null;
  }
  const currentTarget = currentMatches[0]!;
  const targetLocator = page.locator(currentTarget.selector).nth(currentTarget.index);
  const downloadsBefore = await snapshotBrowserDownloads();
  let download: Download | null;
  try {
    download = await waitForDownload(() => targetLocator.click({ timeout: 5_000 }), page);
  } catch (error) {
    log.warn(`[download] click failed for '${targetInfo.label}': ${formatError(error)}`);
    return null;
  }
  if (!download) {
    // Chromium can save the ZIP without surfacing a Playwright download event.
    // Recover only a new, stable, signature-verified file matching this link.
    const recovered = await recoverBrowserDownload({ before: downloadsBefore, label: targetInfo.label, directory });
    if (recovered) {
      log.info(`[download] recovered native ZIP without Playwright event label='${targetInfo.label}' path=${recovered}`);
      return recovered;
    }
    log.warn(`[download] no Playwright download event or recoverable ZIP for '${targetInfo.label}'; refusing to click an unrelated page button`);
    return null;
  }

  const suggested = download.suggestedFilename() || targetInfo.label || "chatgpt-download.zip";
  log.info(`[download] browser suggested filename='${suggested}' for selected attachment '${targetInfo.label}'`);
  const filename = safeFilename(suggested);
  // Unique staging file prevents concurrent candidates overwriting each other.
  const target = path.join(directory, `${crypto.randomUUID()}-${filename}`);
  await download.saveAs(target);
  // Do not allow a generic "Open Download" pressable to feed a non-ZIP
  // file into a destructive project-update hook.
  const handle = await open(target, "r");
  let magic = Buffer.alloc(4);
  try {
    const { bytesRead } = await handle.read(magic, 0, 4, 0);
    if (bytesRead !== 4) magic = Buffer.alloc(0);
  } finally {
    await handle.close();
  }
  if (!(magic.length === 4 && magic[0] === 0x50 && magic[1] === 0x4b &&
    ((magic[2] === 0x03 && magic[3] === 0x04) ||
     (magic[2] === 0x05 && magic[3] === 0x06) ||
     (magic[2] === 0x07 && magic[3] === 0x08)))) {
    await rm(target, { force: true });
    log.warn(`[download] candidate '${targetInfo.label}' is not a ZIP archive; trying other candidates`);
    return null;
  }
  log.info(`[download] saved verified ZIP ${target}`);
  return target;
}

/** Any message-owned file: assistant-generated download or user upload. */
type ChatFile = {
  identity: string;
  label: string;
  role: "assistant" | "user";
  messageId: string | null;
  messageOrder: number | null;
  position: number;
  selector: string;
  index: number;
  userExcerpt: string;
};

function fileNameForDownload(raw: string): string {
  const leaf = path.basename(raw.replace(/\\/g, "/"))
    .replace(/[^\p{L}\p{N}._ -]/gu, "_").trim();
  return leaf && leaf !== "." && leaf !== ".." ? leaf : "chatgpt-file";
}

/** Index assistant download links and user-owned upload cards, never chat navigation. */
async function findChatFiles(page: Page, messages: ScrapedMessage[]): Promise<ChatFile[]> {
  const selector = 'a[href], [role="link"], button[aria-label], button[data-testid*="file"], button[data-testid*="attachment"], [data-testid*="file"][role="button"], button[title$=".json" i], [role="button"][title$=".json" i], [role="button"][aria-label$=".json" i], a[download$=".json" i], button:has([title$=".json" i]), [role="button"]:has([title$=".json" i]), button[title], [role="button"][title], button:has([title]), [role="button"]:has([title]), button[title*="pasted text" i], [role="button"][title*="pasted text" i], [role="button"][aria-label*="pasted text" i], button:has([title*="pasted text" i]), [role="button"]:has([title*="pasted text" i])';
  const observed = await page.locator(selector).evaluateAll((elements, selector) => elements.map((element, index) => {
    const el = element as HTMLElement;
    const aria = el.getAttribute("aria-label") || "";
    const text = (el.innerText || "").replace(/\s+/g, " ").trim();
    const title = el.getAttribute("title") || "";
    const download = el.getAttribute("download") || "";
    const testId = el.getAttribute("data-testid") || "";
    const href = el instanceof HTMLAnchorElement ? el.getAttribute("href") || "" : "";
    // Exclude navigation and buttons which merely contain the word 'file'.
    const isDownload = /^Open\s+Download\b/i.test(aria) || Boolean(download) ||
      /(?:^|\s)Download\s+.+/i.test(text) ||
      /\.(?:zip|patch|diff|txt|md|pdf|png|jpe?g|webp|mp4|mov|csv|json|jsonl|ndjson|py|rs|ts|js|sh|bash|zsh|fish|nix|yaml|yml|toml|html|css|sql|log|xml|ini|conf|cfg|env|xlsx?|docx?|pptx?)(?:$|[?#\s])/i.test(`${aria} ${title} ${text} ${href}`);
    const isCard = /file|attachment|resource/i.test(testId) ||
      (!!el.closest('.group\\/composer-attachment,.group\\/resource-card,[data-testid*="attachment-card"],[data-testid*="file-card"]') && /\.[\w-]{1,16}(?:$|\s)/.test(`${aria} ${title} ${text}`)) ||
      (/^pasted[ _-]+text/i.test(`${aria || title || text}`.replace(/^(?:Open Download |Open preview of |Open file |Open attachment |Preview |Download |Open )/i,"").trim()) && !!el.closest('.group\\/composer-attachment,.group\\/resource-card,[data-testid*="attachment"],[data-testid*="file-card"]')) ||
      /^(?:Open\s+preview\s+of|Preview|Download|Open\s+(?:file|attachment))\b/i.test(aria);
    if ((!isDownload && !isCard) || !el.getClientRects().length || getComputedStyle(el).visibility === "hidden") return null;
    const ancestor = el.closest('[data-chatgpt-search-message-ids], [data-content-search-unit-key], [data-chatgpt-search-unit-key], [data-message-author-role]');
    let messageId = (ancestor?.getAttribute("data-chatgpt-search-message-ids") || "")
      .match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] || "";
    let messageOrder: number | null = null;
    let node: HTMLElement | null = el;
    while (node) {
      if (!messageId) {
        const raw = node.getAttribute("data-dil-message-id") || node.getAttribute("data-dil-source-message-id") ||
          node.getAttribute("data-chatgpt-selection-message-id") || node.getAttribute("data-message-id") || node.getAttribute("data-chatgpt-search-message-ids") || "";
        messageId = raw.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i)?.[0] || "";
      }
      if (messageOrder === null) {
        const key = node.getAttribute("data-content-search-unit-key") || node.getAttribute("data-chatgpt-search-unit-key") || "";
        const found = key.match(/(?:fallback-)?turn[-_](\d+)/i);
        if (found) messageOrder = Number(found[1]);
      }
      node = node.parentElement;
    }
    const jsonLabel = [download,title,aria,text].map(value=>value.replace(/^(?:Remove |Uploading |Open Download |Open preview of |Open file |Open attachment |Preview |Download |Open )/i,"").trim()).find(value=>/(?:\.(?:json|jsonl|ndjson)$|^pasted[ _-]+text(?:\s*\([^()]*\))*\s*(?:\.txt)?$)/i.test(value));
    if (/^(?:Remove|Uploading)\s/i.test(aria)) return null;
    const label = jsonLabel || [download, title, aria, text].find((value) => /\.[A-Za-z\d_-]{1,16}(?:$|\s)/.test(value)) ||
      [aria, title, text, download].find(Boolean) || href || "file";
    return { index, selector, aria, messageId: messageId.toLowerCase() || null,
      messageOrder, label: label.replace(/^(?:Remove |Uploading |Open Download |Open preview of |Open file |Open attachment |Preview |Download |Open )/i,"").trim().slice(0,300),
      isCard, isDownload, testId };
  }).filter(Boolean), selector);
  // One attachment can be represented by an inline "Open Download" link AND
  // a resource card with "Open preview" + "Download file" controls. Index the
  // attachment, not its UI controls. Prefer its explicit download link.
  const unique = new Map<string, ChatFile & { priority: number }>();
  for (const entry of observed) {
    if (!entry) continue;
    const owner = messages.find((m) => entry.messageId && m.id.toLowerCase() === entry.messageId) ||
      messages.find((m) => entry.messageOrder !== null && m.turnOrder === entry.messageOrder);
    if (!owner || !["assistant", "user"].includes(owner.role)) continue;
    if (owner.role === "assistant" && !entry.isDownload && !entry.isCard) continue;
    if (owner.role === "user" && !entry.isCard && !entry.isDownload) continue;
    const role = owner.role as "assistant" | "user";
    const rawLabel = entry.label.replace(/^Preview\s+/i, '').replace(/^Download\s+/i, '').trim();
    // Generic card buttons are not attachment identities; their neighbouring
    // named preview button already represents the actual file.
    if (!rawLabel || /^(?:file|download|preview)$/i.test(rawLabel)) continue;
    const key = `${owner.id.toLowerCase()}|${rawLabel}`;
    const user = messages.filter((m) => m.role === "user" && m.sequence <= owner.sequence).at(-1);
    const priority = /^Open\s+Download\s+/i.test((entry as any).aria || '') ? 4 :
      /^Open\s+preview\s+of\s+/i.test((entry as any).aria || '') ? 2 :
      entry.isDownload ? 3 : 1;
    const next = {
      identity: `${key}|0`, label: rawLabel, role, messageId: owner.id.toLowerCase(),
      messageOrder: entry.messageOrder ?? owner.turnOrder ?? null, position: entry.index,
      selector: entry.selector, index: entry.index,
      userExcerpt: (owner.role === "user" ? owner.content : user?.content || '')
        .replace(/\s+/g, ' ').slice(0, 180), priority,
    };
    const previous = unique.get(key);
    if (!previous || priority > previous.priority) unique.set(key, next);
  }
  const result: ChatFile[] = Array.from(unique.values()).map(({ priority: _priority, ...file }) => file);
  return result;
}

async function ensureChatFilesSchema(sql: Sql): Promise<void> {
  await sql`CREATE TABLE IF NOT EXISTS chatgpt_watcher_files (
    id bigserial PRIMARY KEY,
    chat_id uuid NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
    identity text NOT NULL,
    role text NOT NULL,
    label text NOT NULL,
    message_id text,
    message_order integer,
    position integer NOT NULL DEFAULT 0,
    user_excerpt text NOT NULL DEFAULT '',
    discovered_at timestamptz NOT NULL DEFAULT now(),
    UNIQUE(chat_id, identity)
  )`;
  await sql`CREATE INDEX IF NOT EXISTS chatgpt_watcher_files_fresh_idx
    ON chatgpt_watcher_files (discovered_at DESC, id DESC)`;
}

const prChecks = new Map<string, number>();
async function indexPullRequests(sql: Sql, chat: ScrapedChat) {
  for (const msg of chat.messages) {
    if (!msg.completed) continue;
    for (const url of pullLinks(msg)) {
      const key = chat.id + msg.id + url;
      if (prChecks.has(key)) continue;
      await sql`INSERT INTO chat_pull_requests(chat_id,message_id,question_id,url)
        VALUES (${chat.id},${msg.id},${msg.questionId ?? null},${url})
        ON CONFLICT(chat_id,message_id,url) DO NOTHING`;
      prChecks.set(key,Date.now());
      prChecks.delete(chat.id);
    }
  }
  if ((prChecks.get(chat.id) ?? 0) > Date.now()) return;
  prChecks.set(chat.id, Date.now()+30000);
  const stale = await sql`SELECT p.url FROM chat_pull_requests p
    LEFT JOIN messages m ON m.chat_id=p.chat_id AND m.id=p.message_id
    WHERE p.chat_id=${chat.id} AND p.state <> 'MERGED' AND (p.checked_at IS NULL OR p.checked_at < now()-interval '30 seconds')
    GROUP BY p.url ORDER BY min(p.checked_at) NULLS FIRST,max(m.sequence) DESC NULLS LAST LIMIT 10`;
  for (const {url} of stale) void refreshPrState(sql,chat.id,url);
}

type PrObservation = PrRevision & {state:string; checked:number};
const prObservations = new Map<string,PrObservation>();
const prStatusErrors = new Map<string,string>();
const prStatusAttempts = new Map<string,number>();
const prRefreshes = new Map<string,Promise<PrObservation|null>>();
const prAutoNotice = new Map<string,string>();
async function refreshPrState(sql:Sql, id:string, url:string):Promise<PrObservation|null> {
  const key=id+url;
  const inflight=prRefreshes.get(key);
  if(inflight)return inflight;
  const checked=Date.now();
  prStatusAttempts.set(key,checked);
  const task=(async()=>{
    try {
      const result = await commandOutput(["gh","pr","view",url,"--json","state,headRefOid,isDraft"],undefined,undefined,15000);
      if (result.code) throw new Error(result.stderr || "gh pr view failed");
      const {state,headRefOid,isDraft} = JSON.parse(result.stdout);
      if (!["OPEN","MERGED","CLOSED"].includes(state) ||
          (state==="OPEN" && (!/^[0-9a-f]{40}$/.test(headRefOid) || typeof isDraft!=="boolean")))
        throw new Error("invalid PR status response");
      await sql`UPDATE chat_pull_requests SET state=${state}, checked_at=now()
        WHERE chat_id=${id} AND url=${url} AND state <> 'MERGED'`;
      const observation:PrObservation={state,headRefOid:typeof headRefOid==="string"?headRefOid:"",isDraft:isDraft===true,checked};
      prObservations.set(key,observation);
      prStatusErrors.delete(key);
      return observation;
    } catch (error) {
      const reason=formatError(error).slice(0,1000);
      prStatusErrors.set(key,reason);
      log.warn(`[hook] status unavailable for ${url}: ${reason}`);
      // A transient gh failure is not evidence that an open/closed PR changed
      // state. Remember the error and keep the last successful DB status.
      await sql`UPDATE chat_pull_requests SET checked_at=now()
        WHERE chat_id=${id} AND url=${url} AND state <> 'MERGED'`.catch(()=>{});
      return null;
    }
  })();
  prRefreshes.set(key,task);
  try{return await task;}
  finally{if(prRefreshes.get(key)===task)prRefreshes.delete(key);}
}
async function autoPrObservation(sql:Sql,id:string,url:string,minChecked=0):Promise<PrObservation|null>{
  const key=id+url,observed=prObservations.get(key);
  if(!prStatusErrors.has(key)&&observed&&observed.checked>=minChecked&&Date.now()-observed.checked<30000)return observed;
  const inflight=prRefreshes.get(key);if(inflight)return inflight;
  // Retry unresolved status without expiring the live assistant's eligibility.
  if(Date.now()-(prStatusAttempts.get(key)??0)<5000)return null;
  return refreshPrState(sql,id,url);
}

async function latestPrForHeader(sql:Sql,id:string) {
  const rows = await sql`SELECT p.url,p.state,p.message_id,p.checked_at FROM chat_pull_requests p
    JOIN messages m ON m.id=p.message_id AND m.chat_id=p.chat_id
    WHERE p.chat_id=${id} AND NOT EXISTS (
      SELECT 1 FROM chatgpt_watcher_files f JOIN messages z ON z.id::text=f.message_id AND z.chat_id=f.chat_id
      WHERE f.chat_id=p.chat_id AND f.role='assistant' AND f.label ILIKE '%.zip' AND z.sequence>m.sequence)
    ORDER BY m.sequence DESC, CASE WHEN p.state IN ('MERGED','CLOSED') THEN 1 ELSE 0 END,
      substring(p.url from '/pull/([0-9]+)$')::numeric DESC NULLS LAST,p.url DESC LIMIT 1`;
  const row=rows[0] as {url:string;state:string;message_id:string;checked_at:Date|null}|undefined;
  return row ? {...row,status_error:prStatusErrors.get(id+row.url)??null} : null;
}

const indexedFileSignatures = new Map<string, string>();
async function indexChatFiles(sql: Sql, page: Page, chat: ScrapedChat): Promise<void> {
  await indexPullRequests(sql,chat);
  const files = await findChatFiles(page, chat.messages);
  const signature = files.map((file) => `${file.identity}:${file.userExcerpt}`).join("\n");
  if (indexedFileSignatures.get(chat.id) === signature) return;
  for (const file of files) {
    await sql`INSERT INTO chatgpt_watcher_files
       (chat_id, identity, role, label, message_id, message_order, position, user_excerpt)
       VALUES (${chat.id}, ${file.identity}, ${file.role}, ${file.label}, ${file.messageId},
         ${file.messageOrder}, ${file.position}, ${file.userExcerpt})
       ON CONFLICT (chat_id, identity) DO UPDATE SET
         label = EXCLUDED.label, user_excerpt = EXCLUDED.user_excerpt,
         message_order = EXCLUDED.message_order, position = EXCLUDED.position`;
    // Remove stale rows produced by earlier scans of the same attachment's
    // inline link and preview card. Don't delete unseen historical attachments.
    await sql`DELETE FROM chatgpt_watcher_files
      WHERE chat_id = ${chat.id} AND message_id = ${file.messageId}
        AND label = ${file.label} AND identity <> ${file.identity}`;
  }
  indexedFileSignatures.set(chat.id, signature);
}

/** Identify a file preview opened by this request. Never search the entire chat
 * for an unqualified "Download file" button: attachment cards have their own
 * controls and overlays which intercept clicks on unrelated buttons. */
/** Resolve the native attachment itself, without scraping a message whose
 * presentation is currently being replaced by ctl. Reject duplicate cards. */
async function findExactSentAttachment(page:Page,messageId:string,label:string):Promise<ChatFile>{
  const selector='button[aria-label],button[title],button:has([title]),button[data-testid*="file"],button[data-testid*="attachment"],a[download],a[href],[role="link"],[role="button"][aria-label],[role="button"][title],[role="button"]:has([title]),[data-ctl-file-primary]';
  const indexes=await page.locator(selector).evaluateAll((elements,{messageId,label})=>{
    const uuid=/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i;
    const normalize=(value:string)=>value.replace(/^(?:Remove |Uploading |Open Download |Open preview of |Open file |Open attachment |Preview |Download |Open )/i,'').trim();
    const cardSelector='.group\\/composer-attachment,.group\\/resource-card,[data-testid*="attachment-card"],[data-testid*="file-card"],[data-ctl-file-card]';
    const nativeText=(node:Element):string=>Array.from(node.childNodes).filter(child=>!(child instanceof Element&&child.matches('[data-chatgpt-ctl-local-ui]'))).map(child=>child instanceof Element?nativeText(child):child.textContent||'').join('');
    const groups=new Map<Element,{index:number;priority:number}>();
    for(const [index,el] of elements.entries()){
      if(el.closest('[data-chatgpt-ctl-local-ui],[inert],[hidden]')||!el.getClientRects().length)continue;
      const aria=el.getAttribute('aria-label')||'';if(/^(?:Remove|Uploading)\s/i.test(aria))continue;
      let owner='';for(let node:Element|null=el;node&&!owner;node=node.parentElement){
        const raw=node.getAttribute('data-chatgpt-search-message-ids')||node.getAttribute('data-dil-message-id')||node.getAttribute('data-dil-source-message-id')||node.getAttribute('data-chatgpt-selection-message-id')||node.getAttribute('data-message-id')||'';
        owner=raw.match(uuid)?.[0]?.toLowerCase()||'';
      }
      if(owner!==messageId)continue;
      const titles=Array.from(el.querySelectorAll('[title]')).filter(node=>!node.closest('[data-chatgpt-ctl-local-ui]')).map(node=>node.getAttribute('title')||'');
      const names=[el.getAttribute('download')||'',el.getAttribute('title')||'',aria,...titles,nativeText(el)].map(normalize);
      if(!names.includes(label))continue;
      const card=el.closest(cardSelector);
      if(!card&&!/^(?:Open Download |Open preview of |Open file |Open attachment |Download |Preview )/i.test(aria)&&!el.hasAttribute('download'))continue;
      const group=card||el;const priority=/^Open Download /i.test(aria)||el.hasAttribute('download')?5:/^Open preview of /i.test(aria)?4:el.hasAttribute('data-ctl-file-primary')?3:2;
      if((groups.get(group)?.priority||0)<priority)groups.set(group,{index,priority});
    }
    const cards=[...groups].filter(([el])=>el.matches(cardSelector));
    if(cards.length>1)return [];
    const direct=[...groups.values()].filter(item=>item.priority===5);
    if(direct.length===1)return [direct[0]!.index];
    if(cards.length===1)return [cards[0]![1].index];
    return groups.size===1?[...groups.values()].map(item=>item.index):[];
  },{messageId,label});
  if(indexes.length!==1)throw new Error('Could not uniquely identify native attachment: '+label);
  const index=indexes[0]!;
  return {identity:messageId+'|'+label+'|0',label,role:'user',messageId,messageOrder:null,position:index,selector,index,userExcerpt:''};
}

async function openedFilePreviewRoot(viewer: Page, previousDialogs: number, isPopup: boolean, filename?: string) {
  // ChatGPT's newer file viewer opens a *right-hand tab panel*, not a dialog.
  // Match the exact filename to avoid downloading an unrelated open file tab.
  if (filename) {
    const tabs = viewer.locator('[role="tabpanel"][data-tab-id^="chatgpt-file:"]');
    for (const tab of await tabs.all()) {
      if (!(await tab.isVisible().catch(() => false))) continue;
      const name = await tab.getAttribute('aria-label');
      const id = await tab.getAttribute('data-tab-id');
      if (name === filename || id?.endsWith(`:${filename}`)) return tab;
    }
  }
  const selectors = '[role="dialog"], [data-radix-dialog-content], [data-testid*="file-preview"], [data-testid*="preview-panel"]';
  const roots = viewer.locator(selectors).filter({ visible: true });
  const count = await roots.count();
  if (count > previousDialogs) return roots.last();
  // A separate popup is already scoped to the opened file, unlike the chat page.
  return isPopup ? viewer.locator('body') : null;
}

/** Extract displayed text only from a newly opened preview, not the chat itself. */
async function readFilePreview(viewer: Page, previousDialogs: number, isPopup: boolean, filename?: string): Promise<string | null> {
  return viewer.evaluate(({ previousCount, popup, name }) => {
    const visible = (el: HTMLElement) => el.getClientRects().length > 0 &&
      getComputedStyle(el).visibility !== 'hidden';
    const dialogs = Array.from(document.querySelectorAll<HTMLElement>(
      '[role="dialog"], [data-radix-dialog-content], [data-testid*="file-preview"], [data-testid*="preview-panel"]'
    )).filter(visible);
    const tabs = Array.from(document.querySelectorAll<HTMLElement>(
      '[role="tabpanel"][data-tab-id^="chatgpt-file:"]')).filter(visible);
    const matchedTab = name ? tabs.find(el => el.getAttribute('aria-label') === name ||
      (el.getAttribute('data-tab-id') || '').endsWith(`:${name}`)) : null;
    const root = matchedTab || (dialogs.length > previousCount ? dialogs.at(-1) :
      (popup ? document.querySelector<HTMLElement>('main') || document.body : null));
    if (!root) return null;
    // The ZIP viewer advertises an unsupported archive preview. That banner
    // must never be saved as the contents of the requested ZIP file.
    if (matchedTab && /archive previews aren.t supported yet/i.test(root.innerText || '')) return null;
    const content = root.querySelector<HTMLElement>(
      '[data-testid*="file-preview"] pre, [data-testid*="preview-content"], .monaco-editor .view-lines, '
      + '[role="code"], pre code, pre, [data-language], textarea, article'
    );
    const target = content || root;
    const value = target instanceof HTMLTextAreaElement ? target.value :
      (target.innerText || target.textContent || '');
    const cleaned = value.replace(/\r\n/g, '\n').trim();
    // An unavailable ChatGPT file may open a preview shell containing an
    // error. Never save that error banner as if it were file contents.
    if (/^(?:couldn[’']t|cannot|unable to) load (?:this |the )?file\.?$/i.test(cleaned) ||
        /^(?:file (?:not found|unavailable)|failed to load file)\.?$/i.test(cleaned)) return null;
    const controls = Array.from(root.querySelectorAll('button')).map(e =>
      (e.getAttribute('aria-label') || e.textContent || '').trim());
    if (!content && (cleaned.length < 40 || (controls.length && cleaned.length < 100))) return null;
    return cleaned.length ? cleaned + '\n' : null;
  }, { previousCount: previousDialogs, popup: isPopup, name: filename }).catch(() => null);
}

/** Collect downloads across the originating chat and any preview popup. A download
 * can be emitted *after* the click promise resolves or on a popup Page rather
 * than the original conversation Page. Listeners stay active until retrieval
 * finishes; short waitForEvent timeouts previously discarded successful files. */
function watchAttachmentDownloads(page: Page) {
  const context = page.context();
  const downloads: Download[] = [];
  const watched = new Set<Page>();
  let wake: (() => void) | undefined;
  const onDownload = (download: Download) => {
    downloads.push(download);
    wake?.();
    wake = undefined;
  };
  const watch = (p: Page) => {
    if (!watched.has(p)) {
      watched.add(p);
      p.on('download', onDownload);
    }
  };
  watch(page);
  context.on('page', watch);
  return {
    async next(timeoutMs: number): Promise<Download | null> {
      if (downloads.length) return downloads.shift()!;
      await new Promise<void>(resolve => {
        const timer = setTimeout(() => { if (wake === finish) wake = undefined; resolve(); }, timeoutMs);
        const finish = () => { clearTimeout(timer); resolve(); };
        wake = finish;
      });
      return downloads.shift() || null;
    },
    stop() {
      context.off('page', watch);
      for (const p of watched) p.off('download', onDownload);
      wake?.();
      wake = undefined;
    },
  };
}

/** Click an indexed attachment and retrieve the actual download or its text preview. */
/** The top chat/project Files menu renders a separate right-side "Files in chat"
 * tab. It contains named file buttons independent of the virtualized transcript.
 * Never search a generic Download button outside the selected file's preview.
 */
function chatFilesPanel(page: Page) {
  return page.locator('[role="tabpanel"][aria-label="Files in chat"]:visible');
}

async function ensureChatFilesPanel(page: Page): Promise<boolean> {
  if (await chatFilesPanel(page).count()) return true;
  // ChatGPT exposes the menu from its chat header in some builds, and from
  // the chat sidebar options in others. A missing menu is a normal fallback.
  for (const selector of ['button[aria-label="Chat sidebar options"]', 'button[aria-label="Chat actions"]']) {
    const trigger = page.locator(selector).filter({ visible: true }).first();
    if (!(await trigger.count())) continue;
    try {
      await trigger.click({ timeout: 1800 });
      const menu = page.getByRole('menuitem', { name: /^(?:files|files in chat|view files)$/i }).first();
      if (await menu.isVisible().catch(() => false)) {
        await menu.click({ timeout: 1800 });
        if (await chatFilesPanel(page).count()) return true;
      }
      await page.keyboard.press('Escape').catch(() => {});
    } catch { await page.keyboard.press('Escape').catch(() => {}); }
  }
  return (await chatFilesPanel(page).count()) > 0;
}

async function filePanelNames(page: Page): Promise<string[]> {
  if (!(await ensureChatFilesPanel(page))) return [];
  // DOM order in the screenshot is newest first; retain it, including repeated
  // names, rather than guessing recency from lexical filenames.
  return chatFilesPanel(page).locator('ul[aria-label="Files in chat"] > li > button[aria-label]')
    .evaluateAll(buttons => buttons.map(button => button.getAttribute('aria-label') || '')
      .filter(Boolean));
}

async function downloadFromChatFilesPanel(page: Page, filename: string, directory: string, zipOnly = false): Promise<string | null> {
  const names = await filePanelNames(page);
  if (!names.includes(filename)) return null;
  const panel = chatFilesPanel(page);
  // When names repeat, the topmost entry is the most recent in the Files menu.
  // Some Playwright versions do not resolve a button nested under a button
  // locator using getByRole. Use a CSS attribute with an escaped string.
  const button = panel.locator('ul[aria-label="Files in chat"] > li > button[aria-label]');
  const index = names.indexOf(filename);
  if (index < 0 || !(await button.nth(index).count())) return null;
  const collector = watchAttachmentDownloads(page);
  const downloadsBefore = await snapshotBrowserDownloads();
  let previewOpened = false;
  try {
    log.info(`[files] trying Files-in-chat menu name='${filename}'`);
    await button.nth(index).click({ timeout: 5000 });
    let event = await collector.next(900);
    let preview = await openedFilePreviewRoot(page, 0, false, filename);
    for (let attempt = 0; !event && !preview && attempt < 10; attempt++) {
      await page.waitForTimeout(250);
      preview = await openedFilePreviewRoot(page, 0, false, filename);
    }
    previewOpened = !!preview;
    if (!event && preview) {
      const download = preview.locator('[data-testid="viewer-header"]')
        .getByRole('button', { name: 'Download', exact: true }).first();
      const fallback = preview.getByRole('button', { name: /^download(?: file)?$/i }).first();
      const target = await download.isVisible().catch(() => false) ? download : fallback;
      if (await target.isVisible().catch(() => false)) {
        log.info(`[files] clicking Files-in-chat preview Download name='${filename}'`);
        await target.click({ timeout: 5000 });
        event = await collector.next(12_000);
      }
    }
    if (!event) {
      const recovered = await recoverBrowserDownload({ before: downloadsBefore, label: filename, directory });
      if (recovered) {
        log.info(`[files] recovered missed Files-in-chat browser download name='${filename}' path=${recovered}`);
        return recovered;
      }
      return null;
    }
    await mkdir(directory, { recursive: true });
    const suggested = fileNameForDownload(event.suggestedFilename() || filename);
    // Avoid surprising cross-file downloads from a stale selected viewer.
    if (suggested.toLowerCase() !== fileNameForDownload(filename).toLowerCase()) {
      log.warn(`[files] menu download filename mismatch selected='${filename}' actual='${suggested}'`);
      return null;
    }
    const dest = path.join(directory, `${crypto.randomUUID().slice(0, 8)}-${suggested}`);
    await event.saveAs(dest);
    const info = await stat(dest);
    if (!info.isFile() || info.size === 0) { await rm(dest, { force: true }); return null; }
    if (zipOnly) {
      const handle = await open(dest, 'r');
      const magic = Buffer.alloc(4);
      try { await handle.read(magic, 0, 4, 0); } finally { await handle.close(); }
      if (!(magic[0] === 0x50 && magic[1] === 0x4b &&
        ((magic[2] === 3 && magic[3] === 4) || (magic[2] === 5 && magic[3] === 6) || (magic[2] === 7 && magic[3] === 8)))) {
        await rm(dest, { force: true });
        log.warn(`[files] rejected non-ZIP from Files-in-chat name='${filename}'`);
        return null;
      }
    }
    log.info(`[files] downloaded from Files-in-chat name='${filename}' bytes=${info.size} path=${dest}`);
    return dest;
  } catch (error) {
    log.warn(`[files] Files-in-chat download failed name='${filename}': ${String(error)}`);
    return null;
  } finally {
    collector.stop();
    if (previewOpened) {
      const tab = page.getByRole('tab', { name: filename, exact: true });
      // The preview can be hosted beside the Files-in-chat pane; only close
      // a filename-specific tab, never the entire chat.
      const close = tab.getByRole('button', { name: /close/i }).first();
      if (await close.isVisible().catch(() => false)) await close.click().catch(() => {});
    }
  }
}

async function retrieveFileFromControl(page: Page, file: ChatFile, directory: string, exactOnly = false): Promise<string> {
  const locator = page.locator(file.selector).nth(file.index);
  const previewSelectors = '[role="dialog"], [data-radix-dialog-content], [data-testid*="file-preview"], [data-testid*="preview-panel"]';
  const dialogsBefore = await page.locator(previewSelectors).filter({ visible: true }).count();
  // A descriptive DIL link (e.g. "Download Rust Link Retriever v0.4.0")
  // opens a viewer whose tab ID uses the actual `*.zip` filename instead.
  // Track file tabs before clicking, so the new viewer can be identified
  // without guessing its filename or selecting another already-open tab.
  const previousFileTabIds = new Set(await page.locator('[role="tabpanel"][data-tab-id^="chatgpt-file:"]')
    .evaluateAll(elements => elements.map(element => element.getAttribute('data-tab-id') || '')));
  const existingPages = new Set(page.context().pages());
  const collector = watchAttachmentDownloads(page);
  const downloadsBefore = await snapshotBrowserDownloads();
  let viewer = page;
  let previewOpened = false;
  const nativeClick=async (target:typeof locator)=>{
    await page.evaluate(()=>{(window as any).__ctlNativeFileRetrieval=true;});
    try{await target.click({timeout:1500}).catch(()=>target.evaluate(el=>(el as HTMLElement).click()));}finally{await page.evaluate(()=>{(window as any).__ctlNativeFileRetrieval=false;}).catch(()=>{});}
  };
  try {
    // Prefer the file-specific inline download link; a separate resource card
    // may open a preview rather than download and must not be treated as a
    // distinct file. Restrict matching to this message to avoid same-name files.
    const messageSelector = file.messageId ? `[data-dil-message-id="${file.messageId}"]` : '';
    const messageRegion = messageSelector ? page.locator(messageSelector).first() : page.locator('body');
    const directLink = messageRegion.getByRole('link', {
      name: `Open Download ${file.label}`, exact: true,
    }).first();
    const hasDirect = !exactOnly && await directLink.count() > 0;
    if (hasDirect) {
      log.debug(`[files] trying explicit download link for '${file.label}'`);
      await nativeClick(directLink).catch(error =>
        log.debug(`[files] inline download control click failed: ${String(error)}`));
    } else {
      if(exactOnly){
        const same=await locator.evaluate((el,{id,label})=>{
          let owner="";for(let node:Element|null=el;node&&!owner;node=node.parentElement){const raw=node.getAttribute("data-chatgpt-search-message-ids")||node.getAttribute("data-dil-message-id")||node.getAttribute("data-dil-source-message-id")||node.getAttribute("data-chatgpt-selection-message-id")||node.getAttribute("data-message-id")||"";owner=raw.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/i)?.[0]||"";}
          const normalize=(value:string)=>value.replace(/^(?:Remove |Uploading |Open Download |Open preview of |Open file |Open attachment |Preview |Download |Open )/i,"").trim();
          const nativeText=(node:Element):string=>Array.from(node.childNodes).filter(child=>!(child instanceof Element&&child.matches('[data-chatgpt-ctl-local-ui]'))).map(child=>child instanceof Element?nativeText(child):child.textContent||'').join('');
          const titles=Array.from(el.querySelectorAll('[title]')).filter(node=>!node.closest('[data-chatgpt-ctl-local-ui]')).map(node=>node.getAttribute('title'));
          const names=[el.getAttribute('download'),el.getAttribute('title'),el.getAttribute('aria-label'),...titles,nativeText(el)].map(value=>normalize(value||''));
          return owner.toLowerCase()===id&&names.includes(label);
        },{id:file.messageId,label:file.label}).catch(()=>false);
        if(!same)throw new Error("Sent attachment changed before download");
      }
      // A file card can expose a sibling download icon even when its native
      // preview cannot be opened. Use only a unique download control in this card.
      const cardDownload=exactOnly&&await locator.evaluate(el=>{
        const card=el.closest('[data-ctl-file-card],[data-testid*="file-card"],[data-testid*="attachment-card"],.group\\/resource-card,.group\\/composer-attachment');
        if(!card)return false;
        const buttons=Array.from(card.querySelectorAll<HTMLElement>('button[aria-label="Download file" i],button[aria-label="Download" i],button[title="Download" i],a[download]')).filter(button=>button!==el&&!button.closest('[data-chatgpt-ctl-local-ui]')&&!button.matches(':disabled'));
        if(buttons.length!==1)return false;(window as any).__ctlNativeFileRetrieval=true;try{buttons[0]!.click();return true;}finally{(window as any).__ctlNativeFileRetrieval=false;}
      }).catch(()=>false);
      if(cardDownload){const direct=await collector.next(2500);if(direct){
        if(fileNameForDownload(direct.suggestedFilename()).toLowerCase()!==fileNameForDownload(file.label).toLowerCase())throw new Error('Sent attachment download filename differs from selected file');
        await mkdir(directory,{recursive:true});const target=path.join(directory,fileNameForDownload(direct.suggestedFilename()));await direct.saveAs(target);return target;
      }}
      await nativeClick(locator);
    }
    // First check downloads generated by the initial click. Do not assume a
    // download event must arrive within 1800 ms to be legitimate.
    let download = await collector.next(1100);
    const popup = page.context().pages().find(p => !existingPages.has(p) && !p.isClosed());
    if (popup) viewer = popup;
    const isPopup = viewer !== page;
    // The file tab is mounted asynchronously; give ChatGPT a short window
    // to mount it before falling back to attachment-card controls.
    let previewRoot = await openedFilePreviewRoot(viewer, isPopup ? 0 : dialogsBefore, isPopup, file.label);
    if (!download && !previewRoot) {
      // Avoid a CSS selector derived from an arbitrary file label: locate
      // the single newly-created tab by its actual data-tab-id instead.
      for (let attempt = 0; attempt < 8 && !previewRoot; attempt++) {
        const newTabs = viewer.locator('[role="tabpanel"][data-tab-id^="chatgpt-file:"]');
        const newIndexes = await newTabs.evaluateAll((elements, known) =>
          elements.map((el, index) => ({ el, index })).filter(({ el }) =>
            !known.includes(el.getAttribute('data-tab-id') || '') &&
            (el as HTMLElement).getClientRects().length > 0).map(({index}) => index), [...previousFileTabIds]);
        if (newIndexes.length === 1) previewRoot = newTabs.nth(newIndexes[0]!);
        if (!previewRoot) {
          await page.waitForTimeout(250);
          previewRoot = await openedFilePreviewRoot(viewer, isPopup ? 0 : dialogsBefore, isPopup, file.label);
        }
      }
    }
    previewOpened = !!previewRoot;
    if (!download && previewRoot) {
      // In the right-side viewer the icon-only Download button belongs to
      // [data-testid="viewer-header"], not the message attachment card.
      const headerAction = previewRoot.locator('[data-testid="viewer-header"]').locator('button[aria-label="Download" i],button[title="Download" i],button[data-testid*="download"],a[download]').first();
      const action = await headerAction.isVisible().catch(() => false) ? headerAction :
        previewRoot.getByRole('button', { name: /^download(?: file)?$/i }).first();
      const link = previewRoot.locator('a[download],button[title="Download" i],button[data-testid*="download"]').first().or(previewRoot.getByRole('link', { name: /^download(?: file)?$/i }).first()).first();
      const target = await action.isVisible().catch(() => false) ? action : link;
      if (await target.isVisible().catch(() => false)) {
        try {
          log.info(`[files] clicking file preview Download name='${file.label}'`);
          await target.click({ timeout: 5000 });
          download = await collector.next(12_000);
        } catch (error) {
          log.debug(`[files] preview Download click failed for '${file.label}': ${String(error)}`);
          // A click can throw after starting a download; don't discard it.
          download = await collector.next(1500);
        }
      }
    }
    if (!download && !isPopup) {
      // The attachment card can remain usable even if the preview says
      // "Couldn't load this file". Never click a same-name card in another
      // message: many chats have successive revisions of the same filename.
      // Resolve by the stable owning message UUID first, then exact filename.
      const cardWasClicked = await page.evaluate(({ name, messageId }) => {
        const owner = messageId ? Array.from(document.querySelectorAll<HTMLElement>('[data-dil-message-id], [data-chatgpt-search-message-ids]'))
          .find(el => el.getAttribute('data-dil-message-id') === messageId ||
            (el.getAttribute('data-chatgpt-search-message-ids') || '').split(/\s+/).includes(messageId)) : null;
        if (!owner) return false; // Fail closed; never click an unrelated attachment.
        const buttons = Array.from(owner.querySelectorAll<HTMLButtonElement>('button[aria-label^="Open preview of "]'));
        const preview = buttons.find(button => button.getAttribute('aria-label') === `Open preview of ${name}`);
        const row = preview?.parentElement;
        const target = row?.querySelector<HTMLButtonElement>('button[aria-label="Download file"]');
        if (!target || target.disabled || !target.getClientRects().length) return false;
        (window as any).__ctlNativeFileRetrieval=true;try{target.click();return true;}finally{(window as any).__ctlNativeFileRetrieval=false;}
      }, { name: file.label, messageId: file.messageId }).catch(() => false);
      if (cardWasClicked) {
        log.debug(`[files] invoked owner-scoped resource-card Download for '${file.label}'`);
        download = await collector.next(12_000);
      }
    }
    await mkdir(directory, { recursive: true });
    const chooseTarget = (raw: string) => {
      const filename = fileNameForDownload(raw);
      const dest = path.join(directory, filename);
      return existsSync(dest) ? path.join(directory, `${crypto.randomUUID().slice(0, 8)}-${filename}`) : dest;
    };
    const save = async (event: Download) => {
      if(exactOnly&&fileNameForDownload(event.suggestedFilename()).toLowerCase()!==fileNameForDownload(file.label).toLowerCase())throw new Error("Sent attachment download filename differs from selected file");
      const target = chooseTarget(event.suggestedFilename() || file.label);
      await event.saveAs(target); // Wait for completed bytes, not just click.
      const info = await stat(target);
      if (!info.isFile()) throw new Error(`download target is not a file: ${target}`);
      log.info(`[files] downloaded chat-file name='${file.label}' path=${target} bytes=${info.size}`);
      return target;
    };
    if (download) return await save(download);
    const text = exactOnly ? null : await readFilePreview(viewer, isPopup ? 0 : dialogsBefore, isPopup, file.label);
    if (text !== null) {
      // A late download still takes precedence over a text approximation.
      download = await collector.next(350);
      if (download) return await save(download);
      const label = /\.[a-z\d]{1,12}$/i.test(file.label) ? file.label : `${file.label}.txt`;
      const target = chooseTarget(label);
      await writeFile(target, text, 'utf8');
      log.info(`[files] saved preview text name='${file.label}' path=${target} chars=${text.length}`);
      return target;
    }
    // Some preview/download controls dispatch the event asynchronously while
    // the browser itself has already begun saving the attachment.
    download = await collector.next(5000);
    if (download) return await save(download);
    const previewUnavailable = await viewer.getByText(/(?:couldn[’']t|cannot|unable to) load (?:this |the )?file/i)
      .first().isVisible().catch(() => false);
    const recoveredAfterPreview = await recoverBrowserDownload({ before: downloadsBefore, label: file.label, directory });
    if (recoveredAfterPreview) {
      log.info(`[files] recovered browser download after preview failure name='${file.label}' path=${recoveredAfterPreview}`);
      return recoveredAfterPreview;
    }
    if (previewUnavailable) throw new Error(
      `'${file.label}' preview reports "Couldn't load this file" and the exact attachment's Download action produced no browser download. ChatGPT may no longer serve this attachment; try opening the original message or regenerating the file.`);
    // Some Chromium downloads are visible in the browser's Downloads UI but
    // are not surfaced to the originating Playwright Page. Recover only a
    // newly created, completed, unambiguous file from the browser download dir.
    const recovered = await recoverBrowserDownload({ before: downloadsBefore, label: file.label, directory });
    if (recovered) {
      log.info(`[files] recovered missed browser download name='${file.label}' path=${recovered}`);
      return recovered;
    }
    throw new Error(`'${file.label}' yielded neither a captured browser download nor readable file preview`);
  } finally {
    collector.stop();
    if (viewer !== page) await viewer.close().catch(() => {});
    else if (previewOpened) {
      const active = await openedFilePreviewRoot(page, dialogsBefore, false, file.label) ||
        await (async () => {
          const tabs = page.locator('[role="tabpanel"][data-tab-id^="chatgpt-file:"]');
          const fresh = await tabs.evaluateAll((elements, known) => elements.map((el, i) => ({el, i}))
            .filter(({el}) => !known.includes(el.getAttribute('data-tab-id') || '') &&
              (el as HTMLElement).getClientRects().length > 0).map(({i}) => i), [...previousFileTabIds]);
          return fresh.length === 1 ? tabs.nth(fresh[0]!) : null;
        })();
      // File tabs have their own close button outside the tab panel. Do not
      // issue Escape on an unrelated chat when a file tab was opened.
      const fileTab = active && (await active.getAttribute('data-tab-id').catch(() => null))?.startsWith('chatgpt-file:');
      if (fileTab) {
        // Closing the viewer is optional; use its OWN header, not a global
        // Escape that could affect the chat composer or another file tab.
        const closeViewer = active!.locator('[data-testid="viewer-header"]')
          .getByRole('button', { name: 'Close viewer', exact: true }).first();
        if (await closeViewer.isVisible().catch(() => false))
          await closeViewer.click({ timeout: 1500 }).catch(() => {});
      }
      const close = fileTab ? null : active?.getByRole('button', { name: /close|dismiss/i }).first();
      if (close && await close.isVisible().catch(() => false)) {
        await close.click({ timeout: 1000, force: true }).catch(() => page.keyboard.press('Escape').catch(() => {}));
      } else if (!fileTab) await page.keyboard.press('Escape').catch(() => {});
    }
  }
}

/** Scroll the actual conversation viewport rather than the largest scrollable
 * descendant (which may be a hidden sidebar or another unrelated pane). */
async function scrollChatHistoryUp(page: Page): Promise<{ moved: boolean; top: boolean; before: number; after: number; kind: string }> {
  return page.evaluate(() => {
    const visible = (el: Element) => el.getClientRects().length > 0 && getComputedStyle(el).visibility !== "hidden";
    const message = Array.from(document.querySelectorAll<HTMLElement>('[data-chatgpt-search-message-ids]'))
      .find(visible);
    const main = message?.closest('main') || Array.from(document.querySelectorAll('main')).find(visible);
    const candidates: HTMLElement[] = [];
    // Ancestors of a mounted message are much more reliable than searching all
    // scrollable elements under main: internal cards can be independently scrollable.
    for (let node = message?.parentElement || main; node; node = node.parentElement) {
      if (node instanceof HTMLElement && visible(node)) candidates.push(node);
    }
    if (main && !candidates.includes(main)) candidates.push(main);
    if (document.scrollingElement instanceof HTMLElement) candidates.push(document.scrollingElement);
    const scrollers = candidates.filter(el => el.scrollHeight > el.clientHeight + 40 &&
      (el === document.scrollingElement || /auto|scroll|overlay/.test(getComputedStyle(el).overflowY)));
    // The innermost scrollable ancestor encompassing message units is the thread
    // scroller; avoid body/document if a dedicated thread scroller exists.
    const target = scrollers[0];
    if (!target) return { moved: false, top: false, before: 0, after: 0, kind: 'no-thread-scroller' };
    const before = target.scrollTop;
    const amount = Math.max(500, Math.round(target.clientHeight * 0.8));
    target.scrollTop = Math.max(0, before - amount);
    const after = target.scrollTop;
    return { moved: after < before, top: after <= 1, before, after,
      kind: target.tagName.toLowerCase() + (target.className && typeof target.className === 'string' ? '.' + target.className.split(/\s+/).slice(0, 2).join('.') : '') };
  });
}

/** Return a virtualized chat to its newest message after a historical read.
 * ChatGPT frequently replaces its transcript scroller while prepending history,
 * so saved Element references and old scrollHeight values cannot be trusted.
 * Resolve the live thread each pass and anchor to its bottom until layout settles.
 */
async function scrollChatHistoryToBottom(page: Page): Promise<void> {
  let lastKind = 'no-thread-scroller';
  let remaining = Infinity;
  for (let attempt = 0; attempt < 10; attempt++) {
    const state = await page.evaluate(() => {
      const visible = (el: Element) => el.getClientRects().length > 0 && !el.closest('[inert],[data-app-shell-active-page="false"]') && getComputedStyle(el).visibility !== "hidden";
      const id = location.pathname.match(/\/(?:c|local)\/([0-9a-f-]{36})(?:\/|$)/i)?.[1]?.toLowerCase();
      const roots = Array.from(document.querySelectorAll<HTMLElement>('main [data-chatgpt-conversation-selection-target]')).filter(visible);
      const transcript = roots.find(el => el.getAttribute('data-chatgpt-conversation-selection-target')?.toLowerCase() === id) ||
        roots.find(el => el.matches('[data-rail-chat-transcript="true"]') && el.getAttribute('data-chatgpt-conversation-selection-target')?.startsWith('local-chatgpt:'));
      const message = transcript?.querySelector<HTMLElement>('[data-chatgpt-search-message-ids]') || Array.from(document.querySelectorAll<HTMLElement>('main [data-chatgpt-search-message-ids]')).find(visible);
      const anchor = transcript || message;
      const candidates: HTMLElement[] = [];
      for (let el = anchor?.parentElement; el; el = el.parentElement) {
        if (el instanceof HTMLElement && visible(el)) candidates.push(el);
      }
      if (document.scrollingElement instanceof HTMLElement) candidates.push(document.scrollingElement);
      const scroller = candidates.find(el => el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2 &&
        (el === document.scrollingElement || /auto|scroll|overlay/.test(getComputedStyle(el).overflowY)));
      if (!scroller) return { remaining: 0, kind: 'no-thread-scroller' };
      scroller.scrollTop = scroller.scrollHeight;
      return {
        remaining: Math.max(0, scroller.scrollHeight - scroller.clientHeight - scroller.scrollTop),
        kind: scroller.tagName.toLowerCase() + (typeof scroller.className === 'string' ? '.' + scroller.className.split(/\s+/).slice(0, 2).join('.') : '')
      };
    });
    lastKind = state.kind;
    remaining = state.remaining;
    // Give React/virtualization a chance to remount the latest transcript window.
    await page.waitForTimeout(attempt < 3 ? 180 : 300);
    if (attempt >= 3 && remaining <= 3) {
      // The next snapshot verifies the mounted tail. Never jump a different
      // scroll host merely because it appears first in DOM order.
      break;
    }
  }
  log.debug(`[rescan] restored chat viewport to bottom scroller=${lastKind} remaining=${remaining}`);
}

/** A read-only file traversal must never be interpreted as a new ZIP event. */
const pagesReadingAttachmentHistory = new WeakSet<Page>();

/**
 * A rescan discovers historical assistant ZIPs, sometimes across multiple
 * virtualized DOM windows. Never interpret any of those files as new output.
 *
 * Page-level suppression ends when scrolling finishes; chat-level quarantine
 * deliberately survives it until an actual NEW user message is observed.
 * The Set contains IDs of every user message seen during that rescan, so a
 * window changing to an older user message cannot release the quarantine.
 * An empty Set means the rescan is still running (fail closed).
 */
const rescanHookQuarantine = new Map<string, Set<string>>();
const activeRescanChats = new Set<string>();

/** Recover an indexed link from ChatGPT's virtualized history. */
async function findIndexedFileInHistory(page: Page, chatId: string, identity: string): Promise<ChatFile | null> {
  const scan = async (): Promise<ChatFile | null> => {
    const snapshot = await scrapeCurrentChat(page);
    if (!snapshot || snapshot.id !== chatId) throw new Error('file download chat mismatch');
    const files = await findChatFiles(page, snapshot.messages);
    const exact = files.find(f => f.identity === identity);
    if (exact) return exact;
    // Earlier versions indexed some labels with a different prefix. Only permit
    // fallback when message UUID and normalized filename uniquely identify a link.
    const parts = identity.split('|');
    const messageId = parts[0]?.toLowerCase();
    const label = parts.slice(1, -1).join('|');
    const equivalent = files.filter(f => f.messageId === messageId &&
      f.label.replace(/^Open\s+preview\s+of\s+/i, '').trim() === label);
    return equivalent.length === 1 ? equivalent[0]! : null;
  };
  const immediate = await scan();
  if (immediate) return immediate;
  let stagnant = 0;
  for (let step = 0; step < 120; step++) {
    const state = await scrollChatHistoryUp(page);
    log.debug(`[files] history scan chat=${chatId} step=${step + 1} scroller=${state.kind} top=${state.before}->${state.after} moved=${state.moved}`);
    if (!state.moved) {
      // Wheel events can trigger lazy history loaders whose DOM doesn't respond
      // to direct scrollTop assignment. Target the thread instead of the sidebar.
      const message = page.locator('[data-chatgpt-search-message-ids]:visible').first();
      if (await message.count()) {
        await message.evaluate(el => el.scrollIntoView({ block: 'center' })).catch(() => {});
        const box = await message.boundingBox();
        if (box) {
          await page.mouse.move(box.x + Math.min(box.width / 2, 80), box.y + Math.min(box.height / 2, 40));
          await page.mouse.wheel(0, -700);
        }
      }
    }
    await page.waitForTimeout(state.moved ? 380 : 750);
    const found = await scan();
    if (found) {
      log.info(`[files] recovered indexed attachment after upward history scan steps=${step + 1} chat=${chatId}`);
      return found;
    }
    if (state.top || !state.moved) stagnant++;
    else stagnant = 0;
    if (stagnant >= 8) {
      log.warn(`[files] history search exhausted at top chat=${chatId} identity=${identity} steps=${step + 1}`);
      break;
    }
  }
  return null;
}

async function downloadChatFile(page: Page, expectedChatId: string, identity: string, directory: string): Promise<string> {
  // The main watcher polls concurrently. A history retrieval may mount old ZIP
  // controls that must never trigger an auto-hook (even if new to the DOM).
  pagesReadingAttachmentHistory.add(page);
  try {
  // Remember scroll positions of the document and any inner thread scrollers.
  // Restore in finally even if a download, preview or history search fails.
  await page.evaluate(() => {
    const root = document.querySelector('main');
    const message = document.querySelector('[data-chatgpt-search-message-ids]');
    const ancestors: Element[] = [];
    for (let el = message?.parentElement; el; el = el.parentElement) ancestors.push(el);
    const elements = [document.scrollingElement, ...ancestors, root, ...Array.from(root?.querySelectorAll('*') || [])]
      .filter((el): el is Element => !!el);
    const state = elements.filter(el => (el as HTMLElement).scrollHeight > (el as HTMLElement).clientHeight + 100)
      .map(el => ({ element: el, top: (el as HTMLElement).scrollTop,
        nearBottom: (el as HTMLElement).scrollHeight - (el as HTMLElement).clientHeight - (el as HTMLElement).scrollTop < 80 }));
    // Keep element references inside the browser, not in serialized Playwright results.
    (window as unknown as { __ctlFileScrollState?: typeof state }).__ctlFileScrollState = state;
  });
  try {
    // The Files-in-chat menu is independent of transcript virtualization.
    // Try it first, then retain the older message-scoped retrieval path.
    const parts = identity.split('|');
    const requestedName = parts.slice(1, -1).join('|');
    if (requestedName) {
      const fromMenu = await downloadFromChatFilesPanel(page, requestedName, directory);
      if (fromMenu) return fromMenu;
    }
    const file = await findIndexedFileInHistory(page, expectedChatId, identity);
    if (!file) throw new Error(`indexed attachment '${identity}' not found after incremental history loading`);
    return await retrieveFileFromControl(page, file, directory);
  } finally {
    await page.evaluate(() => {
      const store = window as unknown as { __ctlFileScrollState?: Array<{ element: Element; top: number; nearBottom: boolean }> };
      for (const position of store.__ctlFileScrollState || []) {
        const el = position.element as HTMLElement;
        if (!el?.isConnected) continue;
        const restore = () => { if (el.isConnected) el.scrollTop = position.nearBottom ? el.scrollHeight : position.top; };
        restore();
        // Virtualized thread content can reflow after the first restoration.
        // Reapply only for elements originally near the bottom.
        if (position.nearBottom) { setTimeout(restore, 200); setTimeout(restore, 650); }
      }
      delete store.__ctlFileScrollState;
    }).catch(() => {});
  }
  } finally {
    pagesReadingAttachmentHistory.delete(page);
  }
}

/** Refresh a chat's complete history, including code and attachments.
 * Do not fire ZIP hooks: scrolling is for historical reads, not new output.
 * Accumulate mounted message windows before updating sequence numbers.
 */
async function rescanChatHistory(sql: Sql, page: Page, chatId: string, browserName: string): Promise<{messages: number; files: number; steps: number; genesis: true}> {
  pagesReadingAttachmentHistory.add(page);
  const seen = new Map<string, ScrapedMessage>();
  const allFiles = new Map<string, ChatFile>();
  let orderedIds: string[] = [];
  let initial: ScrapedChat | null = null;
  let staged: ScrapedChat | null = null;
  let steps = 0;
  let lastProgressLog = 0;
  const sample = async () => {
    if (page.isClosed() || normalizeUuid(page.url()) !== chatId) throw new Error('rescan interrupted: conversation changed or closed');
    return page.evaluate(historyViewport, {chatId});
  };
  const save = async () => {
    if (!initial || !orderedIds.length) return;
    const messages = orderedIds.map(id => seen.get(id)!).filter(Boolean);
    // The verified newest suffix is authoritative even if older history stalls.
    await persistChat(sql, {...initial, messages: messages.map((m, sequence) => ({...m, sequence}))}, 0, new Map(), browserName, true);
    await indexPullRequests(sql,{...initial,messages});
    for (const file of allFiles.values()) {
      await sql`INSERT INTO chatgpt_watcher_files
        (chat_id, identity, role, label, message_id, message_order, position, user_excerpt)
        VALUES (${chatId}, ${file.identity}, ${file.role}, ${file.label}, ${file.messageId},
          ${file.messageOrder}, ${file.position}, ${file.userExcerpt})
        ON CONFLICT (chat_id, identity) DO UPDATE SET
          label=EXCLUDED.label, user_excerpt=EXCLUDED.user_excerpt,
          message_order=EXCLUDED.message_order, position=EXCLUDED.position`;
    }
  };
  try {
    // Allow delayed virtualized tail mounting. Only a settled, verified tail
    // is a valid starting point; no historical window can become the latest.
    const deadline = Date.now() + 90_000;
    let lastTail = '', stable = 0;
    while (Date.now() < deadline) {
      const state = await sample();
      if (state.valid) {
        const chat = await scrapeCurrentChat(page);
        if (chat?.id === chatId && chat.tailMounted && !chat.isStreaming && chat.messages.length) {
          const signature = JSON.stringify(chat.messages.map(m => [m.id, m.content.length, m.completed]));
          stable = signature === lastTail ? stable + 1 : 1;
          lastTail = signature;
          if (stable >= 3) { initial = chat; break; }
        } else { stable = 0; lastTail = ''; }
        if (!initial) await page.evaluate(historyViewport, {chatId, move:'bottom'});
      }
      await page.waitForTimeout(500);
    }
    if (!initial) throw new Error('rescan could not verify a settled conversation tail');
    // Seed from the verified tail; then visit only overlapping mounted windows.
    const record = async (chat: ScrapedChat) => {
      orderedIds = mergeConversationOrder(orderedIds, historyWindowIds(chat.messages), {tail:false});
      for (const m of chat.messages) seen.set(m.id, m);
      for (const f of await findChatFiles(page, chat.messages)) allFiles.set(f.identity, f);
    };
    await record(initial);
    const stats = await scanHistoryWindows({
      sample,
      initialIds: historyWindowIds(initial.messages),
      capture: async () => {
        staged = await scrapeCurrentChat(page);
        if (!staged || staged.id !== chatId) throw new Error('rescan chat mismatch');
        if (staged.isStreaming) throw new Error('rescan interrupted: conversation started generating');
        // Include the known parent key so an assistant-only remount can still
        // overlap the same turn. Do not invent a missing question record.
        return historyWindowIds(staged.messages);
      },
      accept: async () => { if (staged) await record(staged); },
      move: async direction => page.evaluate(historyViewport, {chatId, move:direction}),
      wait: ms => page.waitForTimeout(ms),
      progress: ({steps:current, state}) => {
        steps = current;
        if (Date.now() - lastProgressLog >= 10_000) {
          lastProgressLog = Date.now();
          log.info(`[rescan] progress chat=${chatId} steps=${steps} top=${Math.round(state.top)} leading_gap=${Math.round(state.gap)} loading_older=${state.loading} messages=${seen.size} files=${allFiles.size} viewport_covered=${state.covered}`);
        }
      },
    });
    steps = stats.steps;
    // Verify the stable head again before committing the completion marker.
    const finalState = await sample();
    if (!finalState.valid || !finalState.head) throw new Error('rescan incomplete: conversation head changed before completion');
    const head = await scrapeCurrentChat(page);
    if (!head || head.id !== chatId || head.isStreaming || !head.messages.length || !head.messages.some(m=>seen.has(m.id)))
      throw new Error('rescan incomplete: final head snapshot unavailable');
    await record(head);
    const confirmedHead = await sample();
    if (!confirmedHead.head || JSON.stringify(confirmedHead.keys) !== JSON.stringify(finalState.keys))
      throw new Error('rescan incomplete: history changed while confirming genesis');
    if (orderedIds.some(id => { const m=seen.get(id); return m?.role==='assistant' && m.questionId && !seen.has(m.questionId); }))
      throw new Error('rescan incomplete: an assistant turn is missing its native parent question');
    await save();
    log.info(`[rescan] complete chat=${chatId} genesis=true messages=${seen.size} files=${allFiles.size} steps=${steps}`);
    return {messages:seen.size, files:allFiles.size, steps, genesis:true};
  } catch (error) {
    // Keep successfully captured history, but NEVER report an incomplete scan
    // as complete or advance its project inventory completion marker.
    if (initial && seen.size) {
      try { await save(); } catch (persistError) { log.error(`[rescan] partial persistence failed: ${formatError(persistError)}`); }
    }
    log.warn(`[rescan] incomplete chat=${chatId} messages=${seen.size} steps=${steps}: ${formatError(error)}`);
    throw error;
  } finally {
    if (initial) {
      const known = await sql`SELECT id::text AS id FROM messages WHERE chat_id=${chatId}::uuid AND role='user'`.catch(()=>[]);
      rescanHookQuarantine.set(chatId,new Set([...known.map(row=>String(row.id)),...Array.from(seen.values()).filter(m=>m.role==='user').map(m=>m.id)]));
    }
    try {
      if (!page.isClosed() && normalizeUuid(page.url()) === chatId) await scrollChatHistoryToBottom(page);
    } catch (error) { log.warn(`[rescan] failed to restore chat to bottom: ${formatError(error)}`); }
    finally { pagesReadingAttachmentHistory.delete(page); }
  }
}

type AssistantZipIdentity = Pick<ScrapedMessage, "id" | "turnOrder">;

function latestAssistantFromMessages(messages: ScrapedMessage[]): ScrapedMessage | undefined {
  const assistants = messages.filter((message) => message.role === "assistant");
  const numberedAssistants = assistants.filter((message) => message.turnOrder !== undefined);
  const candidates = numberedAssistants.length > 0 ? numberedAssistants : assistants;
  return candidates.reduce<ScrapedMessage | undefined>((best, current) => {
    if (!best) return current;
    if (numberedAssistants.length > 0 && best.turnOrder !== current.turnOrder) {
      return (current.turnOrder ?? -1) > (best.turnOrder ?? -1) ? current : best;
    }
    return current.sequence > best.sequence ? current : best;
  }, undefined);
}

async function latestAssistantMessage(page: Page, expectedChatId?: string): Promise<AssistantZipIdentity> {
  const chat = await scrapeCurrentChat(page);
  if (!chat || (expectedChatId && chat.id !== expectedChatId)) {
    throw new Error(`cannot identify the current conversation before ZIP selection (expected ${expectedChatId || "current chat"})`);
  }
  // Prefer the greatest stable turn key whenever ChatGPT exposes one. Mixing
  // known and unknown turn orders in one reduce can let a later sequence
  // number override a newer, explicitly numbered turn.
  const latestAssistant = latestAssistantFromMessages(chat.messages);
  if (!latestAssistant?.id) {
    const roles = chat.messages.map((message) => `${message.role}:${message.id.slice(0, 8)}`).join(", ");
    throw new Error(
      `cannot identify the latest assistant message in ${chat.id}; refusing an older ZIP ` +
      `(scraped ${chat.messages.length} messages: ${roles || "none"}). ` +
      `Check visible conversation message selectors and whether the assistant response is loaded.`
    );
  }
  return { id: latestAssistant.id.toLowerCase(), ...(latestAssistant.turnOrder !== undefined ? { turnOrder: latestAssistant.turnOrder } : {}) };
}

/** Per-chat successful ZIP provenance; written atomically and used only as a hint. */
type SuccessfulZip = { chatId: string; assistantId: string; turnOrder: number | null; targetIndex?: number; targetIdentity: string; label: string; savedAt: string };
const ZIP_HISTORY_FILE = "last-successful-zips.json";

async function loadSuccessfulZips(directory: string): Promise<Record<string, SuccessfulZip>> {
  try {
    const value: unknown = JSON.parse(await readFile(path.join(directory, ZIP_HISTORY_FILE), "utf8"));
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return value as Record<string, SuccessfulZip>;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
      log.warn(`[download] cannot read ZIP history: ${formatError(error)}`);
    }
    return {};
  }
}

async function persistSuccessfulZip(directory: string, chatId: string, assistant: AssistantZipIdentity | undefined, target: ZipTarget): Promise<void> {
  await mkdir(directory, { recursive: true });
  const history = await loadSuccessfulZips(directory);
  history[chatId] = {
    chatId,
    assistantId: assistant?.id ?? target.messageId ?? "",
    turnOrder: assistant?.turnOrder ?? target.messageOrder,
    targetIdentity: target.identity,
    targetIndex: target.index,
    label: target.label,
    savedAt: new Date().toISOString(),
  };
  const temporary = path.join(directory, `.${ZIP_HISTORY_FILE}.${crypto.randomUUID()}.tmp`);
  try {
    await writeFile(temporary, JSON.stringify(history, null, 2) + "\n", { mode: 0o600 });
    await rename(temporary, path.join(directory, ZIP_HISTORY_FILE));
  } finally {
    await rm(temporary, { force: true });
  }
}

// Display provenance is deliberately separate from the automatic eligibility cursor.
type HookArchiveStatus = { label: string; saved_at: string };
function hookArchiveStatusPath(directory: string, chatId: string): string {
  return path.join(directory, `hook-archive-${chatId}.json`);
}
async function rememberHookArchive(_directory: string, chatId: string, archive: string): Promise<void> {
  const info = await stat(archive);
  const status = { label: path.basename(archive), saved_at: info.mtime.toISOString() };
  hookArchiveByChat.set(chatId, status);
  const progress = hookProgressByChat.get(chatId);
  if (progress?.status === "running") {
    progress.zip = status.label;
    progress.zip_saved_at = status.saved_at;
  }
  await persistHookState(chatId);
}
async function latestHookArchive(directory: string, chatId: string): Promise<HookArchiveStatus | null> {
  const known = hookArchiveByChat.get(chatId);
  if (known) return known;
  const cursor = (await loadSuccessfulZips(directory))[chatId];
  let persisted: HookArchiveStatus | null = null;
  try {
    const value = JSON.parse(await readFile(hookArchiveStatusPath(directory, chatId), "utf8"));
    if (typeof value.label === "string" && Number.isFinite(Date.parse(value.saved_at))) persisted = value;
  } catch { /* Older installations have no display record yet. */ }
  // A concurrent hook may have recorded the actual archive while reading disk.
  const actual = hookArchiveByChat.get(chatId);
  if (actual) return actual;
  const legacy = persisted ?? (cursor ? { label: cursor.label, saved_at: cursor.savedAt } : null);
  if (legacy) {
    hookArchiveByChat.set(chatId, legacy);
    await persistHookState(chatId);
  }
  return legacy;
}

/** Return only controls provably owned by an assistant message in this chat. */
function assistantZipTargets(targets: ZipTarget[], messages: ScrapedMessage[]): ZipTarget[] {
  const assistants = messages.filter((message) => message.role === "assistant");
  const users = messages.filter((message) => message.role === "user");
  return targets.filter((target) => {
    // Never accept a target associated with a known user message, even if a
    // DIL portal exposes conflicting turn metadata.
    if (users.some((message) => target.messageId && target.messageId === message.id.toLowerCase())) return false;
    if (target.messageId) {
      return assistants.some((message) => target.messageId === message.id.toLowerCase());
    }
    // No message UUID: only accept an unambiguous assistant turn.
    return target.messageOrder !== null &&
      assistants.some((message) => message.turnOrder === target.messageOrder) &&
      !users.some((message) => message.turnOrder === target.messageOrder);
  });
}

function newestZipFirst(a: ZipTarget, b: ZipTarget): number {
  return (b.messageOrder ?? -1) - (a.messageOrder ?? -1) || b.index - a.index;
}

/** Normalize the UI action prefix independently of ZIP identity. New ChatGPT
 * builds label a generated download `Open filename.zip`, whereas `ctl files`
 * indexes exactly `filename.zip`. Matching only this action prefix keeps the
 * assistant UUID and release filename checks strict. */
function assistantZipFileLabel(label: string): string {
  return label.trim().replace(/^Open\s+(?:Download\s+)?/i, "")
    .replace(/^Download\s+/i, "").trim();
}

/** The hook shares the same indexed attachment retrieval pipeline as `ctl files`.
 * Unlike a direct ZIP-control click, this handles file-preview tabs, delayed
 * browser download events and filesystem recovery. Never accept a user file.
 */
async function downloadAssistantZipViaFiles(page: Page, chat: ScrapedChat, target: ZipTarget, directory: string): Promise<string | null> {
  const indexed = (await findChatFiles(page, chat.messages)).filter(file =>
    file.role === "assistant" && assistantZipFileLabel(file.label) === assistantZipFileLabel(target.label) &&
    (target.messageId ? file.messageId === target.messageId : file.messageOrder === target.messageOrder));
  if (indexed.length !== 1) {
    log.debug(`[download] cannot uniquely index newest ZIP for shared files path chat=${chat.id} label='${target.label}' matches=${indexed.length}`);
  }
  // `ctl files` normally reaches the correct asset through the Files-in-chat
  // menu or by navigating to its indexed, message-owned attachment control.
  // Use the IDENTICAL function instead of maintaining a hook-only downloader.
  let found: string | null = null;
  if (indexed.length === 1) {
    log.info(`[download] resolved assistant ZIP to ctl-files entry chat=${chat.id} ui_label='${target.label}' indexed_label='${indexed[0]!.label}' message=${indexed[0]!.messageId}`);
    try {
      found = await downloadChatFile(page, chat.id, indexed[0]!.identity, directory);
    } catch (error) {
      log.warn(`[download] shared ctl-files retrieval failed chat=${chat.id} label='${target.label}': ${formatError(error)}`);
    }
  }
  // The Files-in-chat pane can use an actual filename while the assistant's
  // download link uses a prose label. Permit only a uniquely matching project
  // AND version anchored by an assistant-owned transcript control.
  if (!found) {
    const names = await filePanelNames(page);
    const identity = assistantReleaseIdentity(target.label);
    const matching = identity ? names.filter(name => {
      const parsed = releaseZipIdentity(name);
      return parsed && parsed.family === identity.family &&
        parsed.version.join('.') === identity.version.join('.');
    }) : [];
    if (matching.length === 1) {
      log.info(`[download] using ctl-files panel for assistant-owned release chat=${chat.id} label='${target.label}' filename='${matching[0]}'`);
      found = await downloadFromChatFilesPanel(page, matching[0]!, directory, true);
    }
  }
  if (!found) return null;
  const handle = await open(found, "r");
  const magic = Buffer.alloc(4);
  try { await handle.read(magic, 0, 4, 0); } finally { await handle.close(); }
  if (!(magic[0] === 0x50 && magic[1] === 0x4b &&
    ((magic[2] === 3 && magic[3] === 4) || (magic[2] === 5 && magic[3] === 6) || (magic[2] === 7 && magic[3] === 8)))) {
    await rm(found, { force: true });
    throw new Error(`shared ctl-files retrieval returned a non-ZIP for '${target.label}'`);
  }
  log.info(`[download] verified newest ZIP through shared ctl-files retrieval chat=${chat.id} label='${target.label}' path=${found}`);
  return found;
}

/** Download the newest *verified* assistant ZIP and persist a per-chat cursor.
 * Older ZIPs are tried only if every more recent assistant-owned candidate
 * fails verification. A successful cursor is never moved backwards.
 */
async function downloadLastZip(page: Page, directory: string, _expectedAssistant?: AssistantZipIdentity, onlyNew = false, autoEligibleIdentities?: ReadonlySet<string>): Promise<string | null> {
  const chat = await scrapeCurrentChat(page);
  const chatId = chat?.id ?? normalizeUuid(page.url());
  if (!chat || !chatId) throw new Error("cannot identify conversation for assistant ZIP selection");
  const targets = assistantZipTargets(await findZipTargets(page), chat.messages).sort(newestZipFirst);
  if (!targets.length) throw new Error(`chat=${chatId} has no assistant-owned ZIP download controls`);
  const history = (await loadSuccessfulZips(directory))[chatId];
  // Cursor identity in the current assistant-only timeline takes precedence
  // over persisted turn/index, which may be stale after UI reflow. Manual
  // invocation always probes newest-first instead of replaying an old ZIP.
  const newestCandidates = zipTargetsAfterCursor(targets, history);
  // Automatic triggers are based on newly observed assistant-owned controls.
  // An archive can arrive later in the SAME assistant turn, and the saved
  // cursor's anchor may disappear after ChatGPT re-renders the timeline.
  // In both situations a strict turn/index cursor would incorrectly hide it.
  const candidates = autoEligibleIdentities
    ? targets.filter((target) => autoEligibleIdentities.has(target.identity))
    : onlyNew ? newestCandidates : targets;
  log.info(`[download] chat=${chatId} assistantCandidates=${targets.length} newCandidates=${newestCandidates.length} lastSuccess=${history?.label ?? "none"}`);
  if (candidates.length === 0) {
    log.debug(`[download] chat=${chatId} no ZIP newer than saved cursor; nothing to do`);
    return null;
  }

  // Never fall back to an older ASSISTANT MESSAGE: only earlier download
  // controls inside the newest eligible assistant message may be tried.
  const first = candidates[0]!;
  const sameMessage = (target: ZipTarget): boolean => first.messageId
    ? target.messageId === first.messageId
    : target.messageId === null && first.messageOrder !== null && target.messageOrder === first.messageOrder;
  const inMessage = candidates.filter(sameMessage);
  let target: ZipTarget = first;
  let archive: string | null = null;
  for (const [attemptIndex, option] of inMessage.entries()) {
    target = option;
    log.info(`[download] candidate ${attemptIndex + 1}/${inMessage.length} chat=${chatId} label='${target.label}' assistant=${target.messageId ?? `turn-${target.messageOrder}`}`);
    try {
      // Snapshot before ANY retrieval attempt. The shared `ctl files` path may
      // already have triggered a successful native Chromium download by the time
      // it returns without a Playwright event. Do not lose that file and then
      // issue an unnecessary second click.
      const nativeBefore = await snapshotBrowserDownloads();
      archive = await downloadAssistantZipViaFiles(page, chat, target, directory);
      if (!archive) {
        archive = await recoverBrowserDownload({ before: nativeBefore, label: target.label, directory });
        if (archive) log.info(`[download] recovered native browser ZIP after shared retrieval chat=${chatId} label='${target.label}' path=${archive}`);
      }
      if (!archive) archive = await downloadZipTarget(page, target, directory);
      if (!archive) {
        archive = await recoverBrowserDownload({ before: nativeBefore, label: target.label, directory });
        if (archive) log.info(`[download] recovered native browser ZIP after direct click chat=${chatId} label='${target.label}' path=${archive}`);
      }
      if (!archive) {
        // The message's DIL link can open the file viewer instead of starting a
        // browser download. Use the working `ctl files` retrieval path, scoped to
        // this exact assistant message and label (never a same-name older card).
        const matches = (await findChatFiles(page, chat.messages)).filter(file =>
          file.role === "assistant" && assistantZipFileLabel(file.label) === assistantZipFileLabel(target.label) &&
          (target.messageId ? file.messageId === target.messageId : file.messageOrder === target.messageOrder));
        if (matches.length === 1) {
          try {
            const found = await retrieveFileFromControl(page, matches[0]!, directory);
            const handle = await open(found, "r");
            const magic = Buffer.alloc(4);
            try { await handle.read(magic, 0, 4, 0); } finally { await handle.close(); }
            if (magic[0] === 0x50 && magic[1] === 0x4b &&
              ((magic[2] === 3 && magic[3] === 4) || (magic[2] === 5 && magic[3] === 6) || (magic[2] === 7 && magic[3] === 8))) {
              archive = found;
              log.info(`[download] recovered newest verified ZIP through file preview chat=${chatId} label='${target.label}'`);
            } else {
              await rm(found, { force: true });
            }
          } catch (error) {
            log.warn(`[download] newest file viewer failed chat=${chatId} label='${target.label}': ${formatError(error)}`);
          }
        }
      }
      if (archive) {
        log.info(`[download] selected verified ZIP chat=${chatId} label='${target.label}' candidate=${attemptIndex + 1}/${inMessage.length}`);
        break;
      }
      log.warn(`[download] candidate not a verified ZIP chat=${chatId} label='${target.label}'; trying previous same-message link`);
    } catch (error) {
      log.warn(`[download] candidate failed chat=${chatId} label='${target.label}': ${formatError(error)}; trying previous same-message link`);
      archive = null;
    }
  }
  if (!archive) throw new Error(`no verified ZIP found in latest assistant message chat=${chatId} candidate_labels=${inMessage.map(item => item.label).join(' | ')}`);
  {
    const assistant = chat.messages.find((message) => message.role === "assistant" &&
      (message.id.toLowerCase() === target.messageId ||
       (!target.messageId && message.turnOrder === target.messageOrder)));
    const progress = hookProgressByChat.get(chatId);
    if (progress?.status === "running" && assistant?.id) { progress.assistant_id = assistant.id; void persistHookState(chatId); }
    const newTurn = target.messageOrder ?? assistant?.turnOrder ?? null;
    // Cursor provenance advances only when this exact artifact is new.
    // Replaying the same newest release is permitted for explicit manual runs.
    const replay = history?.targetIdentity === target.identity;
    const advances = autoEligibleIdentities?.has(target.identity) || !history || zipTargetIsAfterCursor(target, targets, history);
    if (advances) {
      await persistSuccessfulZip(directory, chatId, assistant ? {id: assistant.id, turnOrder: assistant.turnOrder} : undefined, target);
      log.info(`[download] cursor advanced chat=${chatId} assistant=${assistant?.id ?? target.messageId} turn=${newTurn} file='${target.label}'`);
    } else {
      log.info(`[download] ${replay ? "replaying" : "using historical"} verified ZIP chat=${chatId} file='${target.label}' (cursor retained)`);
    }
    return archive;
  }
}

let driveSettings: DriveShareConfig | undefined;
let driveService: ReturnType<typeof createDriveShare> | undefined;
type DriveDraftEntry = { name:string; key:string; source?:string; start:()=>Promise<DriveResult> };
const driveDrafts = new WeakMap<Page,{url:string;scope:string;entries:Map<string,DriveDraftEntry>;captures:Map<string,string>}>();
function driveDraft(page:Page) {
  const url=page.url();let entry=driveDrafts.get(page);
  if(!entry||entry.url!==url){entry={url,scope:normalizeUuid(url)??randomUUID(),entries:new Map(),captures:new Map()};driveDrafts.set(page,entry);}
  return entry;
}
function registerDriveDraft(page:Page,entry:DriveDraftEntry) {
  if(!driveService)return;
  const draft=driveDraft(page);
  if(draft.entries.get(entry.name)?.key===entry.key)return;
  draft.entries.set(entry.name,entry);
  void entry.start().catch(()=>{});
}
function shareLocalDraftFile(page:Page,file:string) {
  const service=driveService;if(!service)return;
  const draft=driveDraft(page),name=path.basename(file);
  if(draft.entries.get(name)?.source===file)return;
  const key=name.startsWith("build-"+draft.scope+"-")&&name.endsWith(".log")?"build:"+file:"local:"+randomUUID();
  registerDriveDraft(page,{name,key,source:file,start:()=>service.shareFile(draft.scope,key,file)});
}
async function resolveDriveDraft(page:Page,names:string[]) {
  const draft=driveDraft(page),links:DriveResult[]=[],errors:string[]=[];
  const selected=driveDraftResults(names,[...draft.entries.values()]);
  let done=false,timer:ReturnType<typeof setTimeout>|undefined;
  await Promise.race([
    Promise.all(selected.map(async entry=>{
      try{const result=await entry.start();if(!done)links.push(result);}
      catch{if(!done)errors.push(entry.name);}
    })),
    new Promise<void>(resolve=>{timer=setTimeout(resolve,driveSettings?.waitMs??45000);}),
  ]);
  done=true;if(timer)clearTimeout(timer);
  for(const entry of selected)if(!links.some(link=>link.name===entry.name)&&!errors.includes(entry.name))errors.push(entry.name);
  return page.isClosed()||page.url()!==draft.url?{links:[],errors:[]}:{links,errors};
}

async function sendInPage(page: Page, text: string, chatId?: string, files: string[] = [], submit = true): Promise<"confirmed" | "unconfirmed" | "draft"> {
  // This function operates on the watcher's existing page. Do not launch a
  // second browser context: `chatgpt-ctl send` must target the visible chat.
  if (chatId && normalizeUuid(page.url()) !== chatId) {
    await page.goto(new URL(`/c/${chatId}`, "https://chatgpt.com").toString(), { waitUntil: "domcontentloaded" });
    await page.waitForTimeout(900);
  }
  // ChatGPT can keep a hidden composer mounted alongside the active one.
  // `.first()` then waits forever on the hidden instance.
  const composer = page.locator('#prompt-textarea:visible, [data-composer-markdown][contenteditable="true"]:visible, [contenteditable="true"][role="textbox"]:visible, textarea:visible').last();
  await composer.waitFor({ state: "visible", timeout: 20_000 });
  if (submit && text.trim()) {
    // Preserve a deferred text draft before an automatic build/ZIP report uses the composer.
    await page.evaluate(() => (window as any).__ctlSuspendDelayedDraft?.());
  }
  if (files.length > 0) {
    await attachComposerFiles(page,files);
    // Wait for the UI to recognize the attachment; don't scrape chat history.
    // A fixed delay alone can cause the Send button to fire before upload.
    await page.waitForTimeout(1000);
  }
  if (text.trim()) await composer.fill(text);
  if (submit) {
    // Flush selected browser-code-runner outputs before any ctl-driven send.
    // This also covers --send-existing, and works whether output becomes text
    // or a file attachment. The browser's own submit handler uses this bridge.
    await page.evaluate(async () => {
      const flush = (window as any).__chatgptCtlFlushPendingCodeOutputs;
      if (typeof flush === "function") await flush();
      await (window as any).__ctlDriveFlushDraftLinks?.();
    });
  }
  const sendButtonSelector = 'button[data-testid="send-button"], button[aria-label="Send message" i], button[aria-label="Send" i], button[data-composer-navigation-target="send"]';
  // Never click a Send control belonging to an unrelated mounted composer.
  // ChatGPT may render multiple visible editor surfaces (side panels included).
  const form = composer.locator('xpath=ancestor::*[self::form or @data-codex-composer-root][1]');
  const scopedSend = form.locator(sendButtonSelector).filter({ visible: true });
  const fallbackSend = page.locator(sendButtonSelector).filter({ visible: true });
  const chooseSendButton = async () => {
    const inForm = await scopedSend.count();
    return inForm ? scopedSend.last() : fallbackSend.last();
  };
  if (!submit) {
    // Drafts do not need a Send button: ChatGPT may hide it while the file is
    // being processed or while the composer contains only an attachment.
    log.info(`[send] draft prepared text_chars=${text.length} files=${files.length} url=${page.url()}`);
    return "draft";
  }
  const readySendButton = await chooseSendButton();
  await readySendButton.waitFor({ state: "visible", timeout: 8000 });
  await readySendButton.waitFor({ state: "attached", timeout: 8000 });

  // A click resolving does NOT mean a message was submitted. Capture the
  // current user-message identities first, and confirm a genuinely new message
  // containing this report before logging success. This prevents silent draft
  // retention and accidental duplicate submission after a slow UI response.
  // Lightweight acknowledgement: examine only the last few *user* bubbles,
  // not every message and code block in a potentially massive conversation.
  // Full scrapeCurrentChat() on every 400ms poll freezes long chat panes.
  const expected = text.replace(/\s+/g, " ").trim().slice(0, 110);
  // ChatGPT's new thread UI uses [data-conversation-role="user"] and
  // [data-chatgpt-search-message-ids], not the legacy author-role attribute.
  // Read only user turns; don't infer an acknowledgement from a cleared editor.
  const userMessageSnapshot = async () => page.evaluate(() => {
    const nodes = Array.from(document.querySelectorAll(
      '[data-conversation-role="user"], [data-message-author-role="user"]'
    ));
    const turns = nodes.map(node => {
      const container = node.closest('[data-turn-key], [data-message-id], [data-virtualized-turn]')
        || node.parentElement?.closest('[data-turn-key], [data-message-id], [data-virtualized-turn]')
        || node.parentElement;
      const message = container?.querySelector('[data-chatgpt-search-message-ids], [data-message-id]');
      const id = message?.getAttribute('data-chatgpt-search-message-ids')
        || message?.getAttribute('data-message-id')
        || container?.getAttribute('data-turn-key') || '';
      const text = (container?.querySelector('[data-user-message-bubble]')?.textContent
        || container?.textContent || node.textContent || '').replace(/\s+/g,' ').trim().slice(0,250);
      return {id,text};
    });
    const last = turns.at(-1);
    return {count:turns.length,id:last?.id||'',text:last?.text||'',
      ids:turns.slice(-12).map(t=>t.id).filter(Boolean)};
  });
  const initial = await userMessageSnapshot();
  const composerText = async () => composer.evaluate(element =>
    element instanceof HTMLTextAreaElement ? element.value : (element.textContent || "")
  ).catch(() => "");
  const observed = async () => {
    const last = await userMessageSnapshot().catch(() => null);
    if (!last) return false;
    const changed = last.count > initial.count || Boolean(last.id &&
      last.id !== initial.id && !initial.ids.includes(last.id));
    return changed && (!expected || last.text.includes(expected));
  };

  for (let attempt = 1; attempt <= 3; attempt++) {
    let clickError: unknown;
    try {
      const button = await chooseSendButton();
      await button.waitFor({ state: "visible", timeout: 8_000 });
      await page.evaluate(() => { (window as any).__ctlBackendSend = true; });
      try { await button.click({ timeout: 8_000 }); } finally { await page.evaluate(() => { (window as any).__ctlBackendSend = false; }).catch(()=>{}); }
    } catch (error) {
      clickError = error;
      log.warn(`[send] submit click attempt=${attempt} failed: ${formatError(error)}`);
    }
    const deadline = Date.now() + 60_000;
    let emptied = false;
    while (Date.now() < deadline) {
      if (await observed()) {
        log.info(`[send] confirmed submitted attempt=${attempt} text_chars=${text.length} files=${files.length} url=${page.url()}`);
        return "confirmed";
      }
      const draft = await composerText();
      if (!draft.trim()) emptied = true;
      await page.waitForTimeout(900);
    }
    // Empty composer without a new message is *ambiguous*: ChatGPT may still
    // be committing it. Do not risk sending an identical diagnostic twice.
    if (emptied || !(await composerText()).trim()) {
      // The browser may have committed the message while the virtualized turn
      // is still mounting. Return an explicit unconfirmed acknowledgement and
      // let the normal watcher polling persist the eventual user turn; NEVER
      // click Send again after the editor clears.
      log.warn(`[send] composer cleared after attempt=${attempt} but user turn not mounted within 60s; treating as possibly submitted (unconfirmed; no retry) url=${page.url()}`);
      return "unconfirmed";
    }
    if (await observed()) {
      log.info(`[send] confirmed submitted after delayed render attempt=${attempt}`);
      return "confirmed";
    }
    if (clickError && attempt === 3) throw clickError;
    log.warn(`[send] no user message after attempt=${attempt}; draft remains in composer; retrying`);
  }
  throw new Error("send: report remained in composer after 3 submit attempts; not confirmed sent");
}

// Codex exposes a drop target instead of a persistent file input. Use a
// browser-created FileList so binary files keep their MIME type and bytes.
async function attachComposerFiles(page: Page, files: string[], shareDrive = true) {
  const url = page.url();
  const root = page.locator('[data-codex-composer-root]:visible,form[data-chatgpt-composer]:visible')
    .filter({has:page.locator('[data-composer-markdown]:visible,#prompt-textarea:visible')}).last();
  const scoped = await root.count() > 0;
  const codex = scoped && await root.evaluate(el=>el.hasAttribute("data-codex-composer-root"));
  const names = files.map(file=>path.basename(file));
  const existing = scoped ? await root.locator('button[aria-label^="Remove "]')
    .evaluateAll(buttons=>buttons.map(b=>b.getAttribute("aria-label")!.slice(7))) : [];
  const missing = files.filter((_,i)=>!existing.includes(names[i]!));
  if (!missing.length) return;
  const selector='input[type="file"][aria-label="Attach files" i], input[type="file"]:not([capture]):not([accept*="image" i]):not([accept*="video" i])';
  const local = root.locator(selector);
  const input = scoped && (codex || await local.count()) ? local.first() :
    page.locator(selector).first();
  if (page.url() !== url) throw new Error("Attachment destination changed");
  if(shareDrive)for(const file of missing)shareLocalDraftFile(page,file);
  await page.evaluate(()=>{(window as any).__ctlJsonNativeTransfer=true;});
  if(driveService)await page.evaluate(()=>{(window as any).__ctlDriveNativeTransfer=true;});
  try {
  if (await input.count()) {
    await input.setInputFiles(missing);
    await input.evaluate(el=>(window as any).__ctlRememberJsonFiles?.(Array.from((el as HTMLInputElement).files||[]))).catch(()=>{});
  } else if (codex) {
    // A temporary input lets Playwright load the actual files without copying
    // them into a base64 string or mutating the site's own controls.
    const transfer = await root.evaluateHandle(el=>{
      const input=document.createElement("input");
      input.type="file"; input.multiple=true; input.hidden=true;
      el.appendChild(input);
      return input;
    });
    try {
      await transfer.setInputFiles(missing);
      await transfer.evaluate((input,expectedUrl)=>{
        const scope=input.closest('[data-codex-composer-root]');
        const target=scope?.querySelector('[data-codex-composer-reference-drop-target]') ||
          scope?.querySelector('[data-codex-composer]');
        if(location.href!==expectedUrl || !target?.isConnected || !target.getClientRects().length)
          throw new Error("Codex attachment target unavailable");
        const dataTransfer=new DataTransfer();
        (window as any).__ctlRememberJsonFiles?.(Array.from(input.files||[]));
        for(const file of Array.from(input.files || [])) dataTransfer.items.add(file);
        for(const type of ["dragenter","dragover","drop"])
          target.dispatchEvent(new DragEvent(type,{bubbles:true,cancelable:true,dataTransfer}));
      },url);
    } finally {
      await transfer.evaluate(input=>input.remove()).catch(()=>{});
      await transfer.dispose();
    }
  } else throw new Error("send: could not find ChatGPT's file upload input");
  if (codex) {
    for(const name of names) {
      await root.getByRole("button",{name:"Remove "+name,exact:true}).waitFor({state:"attached",timeout:15000});
    }
  }
  if(page.url()!==url) throw new Error("Attachment destination changed");
  } finally {if(!page.isClosed())await page.evaluate(()=>{(window as any).__ctlDriveNativeTransfer=false;(window as any).__ctlJsonNativeTransfer=false;}).catch(()=>{});}
}

async function runLinkedPr(sql: Sql, page: Page, id: string, hook: ChatHook, pr: string,
  configPath: string, signal: AbortSignal) {
  if (!hook.enabled || !hook.prStages?.length) throw new Error("Enable the PR hook first");
  const folder = resolveFromConfig(configPath, hook.folder);
  // Older ctl versions saved every PR token as a custom shell command.
  // Resolve build markers before inserting a default stage. Preserve the
  // original merge opt-in for command-only pipelines.
  const afterMerge = hook.prStages.filter(s=>s.type==="after-merge");
  const checks = hook.prStages.filter(s=>s.type!=="after-merge");
  const legacy = checks.some(s=>!s.explicitCustom && s.type==="custom" && s.command?.trim()==="gh-merge-latest -y");
  const verified = legacy || checks.some(s=>s.type==="build");
  const zipBuild = hook.stages.find(s=>s.type==="build");
  const stages: HookStage[] = [];
  if (afterMerge.length && !verified) throw new Error("Post-merge commands require a verified build");
  for (const stage of checks) {
    const token = !stage.explicitCustom && stage.type==="custom" ? stage.command?.trim() : undefined;
    if (token === "gh-merge-latest -y") continue;
    if (stage.type === "build" || token === "build" || token === "build@nix" || token === "build@no-nix") {
      const nix = stage.type === "build" ? stage.nix_flake :
        token === "build" ? undefined : token === "build@nix";
      stages.push({type:"build", command:stage.type==="build" ? stage.command : undefined, nix_flake:nix ?? zipBuild?.nix_flake});
    } else {
      stages.push(stage);
    }
  }
  if (verified) {
    if (!stages.some(s=>s.type==="build")) {
      const explicit = stages.find(s=>s.command?.trim()===hook.build_command?.trim() || s.command?.trim()==="wcc build -o");
      if (!explicit) stages.unshift({type:"build",nix_flake:zipBuild?.nix_flake});
    }
    const run = async (args:string[], cwd:string, restoring=false) => {
      if (!restoring) assertHookActive(signal);
      recordHookTrace(id,"command",args.join(" "));
      const result = await commandOutput(args,cwd,undefined,120000,restoring ? undefined : signal);
      if (result.stdout && args[1]!=="remote") recordHookTrace(id,"stdout",result.stdout);
      if (result.stderr) recordHookTrace(id,"stderr",result.stderr);
      recordHookTrace(id,"command exit",`exit [${result.code}]`);
      if (!restoring) assertHookActive(signal);
      if (result.code) throw new Error(result.stderr || `${args[0]} failed`);
      return result.stdout;
    };
    await buildAndMerge(pr,folder,run,label=>setHookStage(id,label),async dir=>{
      await runHookPipeline(page,id,{...hook,prStages:stages},null,configPath,signal,dir);
      const current = await loadChatHook(sql,id);
      if (!current?.enabled || JSON.stringify(current)!==JSON.stringify(hook))
        throw new Error("Hook configuration changed during build");
    },({headRefOid,isDraft})=>{
      const progress=hookProgressByChat.get(id);
      if (progress?.pr===pr) progress.revision={headRefOid,isDraft};
    },afterMerge.length ? async dir=>{
      assertHookActive(signal);
      const current = await loadChatHook(sql,id);
      if (!current?.enabled || JSON.stringify(current)!==JSON.stringify(hook))
        throw new Error("Hook configuration changed before post-merge commands");
      await runHookPipeline(page,id,{...hook,prStages:afterMerge},null,configPath,signal,dir);
    } : undefined);
    await sql`UPDATE chat_pull_requests SET state='MERGED',checked_at=now() WHERE chat_id=${id} AND url=${pr}`;
    finishHookProgress(id,"completed");
  } else {
    await runHookPipeline(page,id,{...hook,prStages:stages},null,configPath,signal);
  }
}

async function runHookForZip(page: Page, chatId: string, hook: ChatHook, archive: string,
  configPath: string, signal?: AbortSignal) {
  return runHookPipeline(page, chatId, hook, archive, configPath, signal);
}

async function runHookPipeline(
  page: Page,
  chatId: string,
  hook: ChatHook,
  archive: string | null,
  configPath: string,
  hookSignal?: AbortSignal,
  checkout?: string,
) {
  // Record the exact argv and cwd before execution, and both streams after exit.
  async function stageCommand(cmd: string[], cwd?: string, stdin?: string, timeout?: number, signal = hookSignal) {
    const started = performance.now();
    recordHookTrace(chatId, "command", `${JSON.stringify(cmd)}\ncwd: ${cwd ?? process.cwd()}`);
    try {
      const result = await commandOutput(cmd, cwd, stdin, timeout, signal);
      recordHookTrace(chatId, "command exit", `exit [${result.code}]`, performance.now() - started);
      for (const stream of ["stdout", "stderr"] as const) {
        const value = result[stream];
        if (value) recordHookTrace(chatId, stream, value.length > MAX_HOOK_TRACE_CHARS ? `[truncated; showing tail]\n${value.slice(-(MAX_HOOK_TRACE_CHARS-40))}` : value);
      }
      return result;
    } catch (error) {
      recordHookTrace(chatId, "command error", String(error), performance.now() - started);
      throw error;
    }
  }
  assertHookActive(hookSignal);
  const projectDir = checkout ?? resolveFromConfig(configPath, hook.folder);
  const archiveFiles: string[] = [];
  if (archive !== null) {
    await rememberHookArchive(path.join(projectDir, ".chatgpt-ctl-downloads"), chatId, archive);
    await mkdir(projectDir, { recursive: true });
    setHookStage(chatId, "extract", path.basename(archive));
    const listing = await stageCommand(["unzip", "-Z1", archive], undefined, undefined, undefined, hookSignal);
    if (listing.code !== 0) throw new Error(`cannot list ZIP entries: ${listing.stderr}`);
    const entries = listing.stdout.split("\n").map((x) => x.trim()).filter(Boolean);
    if (!entries.length) throw new Error("ZIP archive is empty");
    for (const entry of entries) {
      const normalized = path.posix.normalize(entry.replace(/\\/g, "/"));
      if (normalized.startsWith("/") || normalized === ".." || normalized.startsWith("../") || normalized.includes("/../")) {
        throw new Error(`unsafe ZIP entry rejected: ${entry}`);
      }
    }
    const normalizedEntries = entries.map((entry) => path.posix.normalize(entry.replace(/\\/g, "/")));
    const topLevel = new Set(normalizedEntries.map((entry) => entry.split("/")[0]).filter(Boolean));
    const singleRoot = topLevel.size === 1 ? [...topLevel][0]! : null;
    // Extract into a temporary sibling inside the project first, validate the
    // materialized files, and only then publish them into the build tree.
    // A successful `unzip` command alone does not prove that the configured
    // child_folder received the expected new sources.
    const flattenRoot = Boolean(singleRoot && normalizedEntries.some((entry) => entry.startsWith(`${singleRoot}/`)));
    const stagedPaths = normalizedEntries
      .map((entry) => flattenRoot && singleRoot
        ? (entry === singleRoot ? "" : entry.startsWith(`${singleRoot}/`) ? entry.slice(singleRoot.length + 1) : entry)
        : entry)
      .filter(Boolean);
    const stagedFiles = [...new Set(stagedPaths.filter((entry) => !entry.endsWith("/") && entry !== "."))];
    const extractStarted = performance.now();
    log.info(`[hook] extract START chat=${chatId} archive=${path.basename(archive)} destination=${projectDir} child_folder=${hook.child_folder || "."} zip_entries=${entries.length} flattened_root=${flattenRoot ? singleRoot : "none"}`);
    const staging = await mkdtemp(path.join(projectDir, ".chatgpt-ctl-hook-unzip-"));
    try {
      const extract = await stageCommand(["unzip", "-o", "-q", archive, "-d", staging], undefined, undefined, undefined, hookSignal);
      if (extract.code !== 0) throw new Error(`ZIP extraction failed: ${extract.stderr}`);
      const extractedRoot = flattenRoot && singleRoot ? path.join(staging, singleRoot) : staging;
      const toHash = [
        "package.json", "ctl/Cargo.toml", "ctl/src/main.rs", "src/index.ts", "flake.nix",
        ...stagedFiles,
      ].filter((item, index, all) => all.indexOf(item) === index && stagedFiles.includes(item)).slice(0, 8);
      const expectedHashes = new Map<string, string>();
      for (const entry of toHash) {
        const source = path.resolve(extractedRoot, entry);
        const relative = path.relative(extractedRoot, source);
        if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error(`unsafe extracted path: ${entry}`);
        const content = await readFile(source);
        expectedHashes.set(entry, createHash("sha256").update(content).digest("hex"));
      }
      assertHookActive(hookSignal);
      await mergeDirectoryContents(extractedRoot, projectDir);
      assertHookActive(hookSignal);
      // Verify the exact bytes of representative source files before build.
      // This detects an incorrect extraction root or merge silently writing
      // sources elsewhere, which can otherwise look like a stale build.
      for (const [entry, digest] of expectedHashes) {
        const written = await readFile(path.resolve(projectDir, entry));
        if (createHash("sha256").update(written).digest("hex") !== digest) {
          throw new Error(`extracted file verification failed: ${entry}`);
        }
      }
      recordHookTrace(chatId, "hook stage completed", `extract: ${stagedFiles.length} files, ${expectedHashes.size} verified`, performance.now() - extractStarted);
      log.info(`[hook] extract FINISHED chat=${chatId} archive=${path.basename(archive)} destination=${projectDir} files=${stagedFiles.length} verified=${expectedHashes.size} duration_ms=${Math.round(performance.now() - extractStarted)}`);
    } catch (error) {
      log.error(`[hook] extract FAILED chat=${chatId} archive=${path.basename(archive)} destination=${projectDir}: ${String(error)}`);
      throw error;
    } finally {
      await rm(staging, { recursive: true, force: true });
    }

    for (const entry of [...new Set(stagedPaths)]) {
      if (!entry || entry === "." || entry.endsWith("/")) continue;
      const absolute = path.resolve(projectDir, entry);
      const relative = path.relative(projectDir, absolute);
      if (relative.startsWith("..") || path.isAbsolute(relative)) throw new Error(`unsafe staged archive path rejected: ${entry}`);
      // Keep deleted paths: Git may need to stage their removal.
      archiveFiles.push(relative.split(path.sep).join("/"));
    }

  }
  const buildDir = archive === null && !checkout ? projectDir : path.resolve(projectDir, hook.child_folder || ".");
  const buildRelative = path.relative(projectDir, buildDir);
  if (buildRelative.startsWith("..") || path.isAbsolute(buildRelative)) {
    throw new Error(`hook child_folder escapes project folder: ${hook.child_folder}`);
  }
  if (!(await lstat(buildDir).catch(() => null))?.isDirectory()) {
    throw new Error(`hook build directory does not exist: ${buildDir}`);
  }
  // Query Git's *own* index + exclude engine. Unlike git check-ignore followed
  // by git add, this also handles ignored parent directories and nested rules.
  // Tracked files stay eligible even if a new ignore rule matches them.
  const pathspecs = archiveFiles.map((file) => `:(literal)${file}`);
  let eligiblePaths: string[] | undefined;
  async function stageArchiveFiles(): Promise<string[]> {
    assertHookActive(hookSignal);
    if (!pathspecs.length) return [];
    const ls = await stageCommand(
      ["git", "-C", projectDir, "ls-files", "--cached", "--others", "--exclude-standard", "--full-name", "-z", "--", ...pathspecs],
      undefined, "", // Preserve NUL-separated output.
    );
    if (ls.code !== 0) throw new Error(`git ls-files failed: ${ls.stderr}`);
    const allowed = [...new Set(ls.stdout.split("\0").filter(Boolean))];
    const allowedSet = new Set(allowed);
    const skipped = archiveFiles.filter((name) => !allowedSet.has(name));
    if (skipped.length) log.info(`[hook] skipped ${skipped.length} ignored or untracked-in-nested-repo file(s): ${skipped.join(", ")}`);
    if (allowed.length) {
      const result = await stageCommand(["git", "-C", projectDir, "add", "-A", "--", ...allowed.map((name) => `:(literal)${name}`)]);
      if (result.code !== 0) throw new Error(`git add failed: ${result.stderr || result.stdout}`);
    }
    log.info(`[hook] git-add staged eligible archive paths=${allowed.length} chat=${chatId}`);
    return allowed;
  }

  // A stored legacy "wcc build" value represents the old default. Resolve it
  // through config.toml, without overriding explicit custom per-chat commands.
  const hookDefaults = (await loadConfig(configPath)).hooks;
  const defaultBuildCommand = hookDefaults?.default_build_command?.trim() || "wcc build -o";
  const failureReportMaxChars = Math.max(1024, Math.min(24000, hookDefaults?.failure_report_max_chars ?? 6500));
  const stages = archive === null ? hook.prStages! : hook.stages;
  for (let index = 0; index < stages.length; index++) {
    assertHookActive(hookSignal);
    const configured = stages[index]!;
    const postMerge = configured.type === "after-merge";
    const stage: HookStage = postMerge ? {type:"custom",command:configured.command,nix_flake:configured.explicitCustom ? configured.nix_flake : false} : configured;
    const label = `${index + 1}/${stages.length} ${archive === null ? "PR " : ""}${configured.type}`;
    const started = performance.now();
    setHookStage(chatId, label);
    log.info(`[hook] stage START chat=${chatId} stage=${label} cwd=${stage.type === "custom" || stage.type === "build" ? buildDir : projectDir}`);
    if (stage.type === "build" || stage.type === "custom") {
      const shellCommand = stage.type === "build"
        ? stage.command ?? (hook.build_command === "wcc build" ? defaultBuildCommand : hook.build_command)
        : stage.command;
      if (!shellCommand?.trim() || shellCommand.trim().toLowerCase() === "none") {
        if (checkout) throw new Error("PR merge requires a build command");
        recordHookTrace(chatId, "hook stage skipped", `${label}: no command`);
        log.info(`[hook] stage SKIP chat=${chatId} stage=${label} (no command)`);
        continue;
      }
      // Stage-local override takes precedence over the legacy hook-wide flag.
      // Undefined preserves existing --nix-flake behavior for old pipelines.
      const useNixFlake = stage.nix_flake ?? hook.nix_flake;
      const command = useNixFlake
        ? ["nix", "develop", buildDir, "-c", "sh", "-lc", shellCommand]
        : ["sh", "-lc", shellCommand];
      log.info(`[hook] command START chat=${chatId} stage=${label} nix_flake=${useNixFlake} command=${JSON.stringify(command)} source=${archive ? path.basename(archive) : "PR"}`);
      const result = await stageCommand(command, buildDir, undefined, undefined, hookSignal);
      recordHookTrace(chatId, "hook command finished", `${label} exit [${result.code}]`, performance.now() - started);
      log.info(`[hook] command FINISHED chat=${chatId} stage=${label} exit=${result.code} duration_ms=${Math.round(performance.now() - started)}${result.stderr ? ` stderr=${result.stderr.slice(-1000)}` : ""}`);
      assertHookActive(hookSignal);
      const isBuild = stage.type === "build" || shellCommand.trim() === hook.build_command?.trim() ||
        shellCommand.trim() === defaultBuildCommand || shellCommand.trim() === "wcc build -o";
      if (result.code !== 0) {
        // Other stages still stop the pipeline and retain their popup trace.
        if (stage.type === "build" || (checkout && !configured.explicitCustom && !postMerge && isBuild)) {
          // `wcc build -o` prints the same clean output that wcc copies to the
          // clipboard. stdout is the primary source; stderr is only a fallback.
          // Never invoke wl-paste: its output is stale and can block on Wayland.
          const diagnostic = (archive === null ? [result.stdout,result.stderr].filter(Boolean).join("\n\n") : result.stdout || result.stderr) ||
            `build command failed with exit code ${result.code}`;
          // failure_report_max_chars is an INLINE threshold, never a truncation
          // limit. Preserve complete stdout (or stderr fallback) in a local file
          // before attempting to upload, so no compiler diagnostics are lost.
          const pr = archive === null ? hookProgressByChat.get(chatId)?.pr : undefined;
          const heading = `${pr ? pr+" " : ""}Build failed (exit code ${result.code}). Pipeline stopped at ${label}.`;
          let report = `${heading}\n\n${diagnostic}`;
          const attachments: string[] = [];
          const saveLog = async () => {
            const logsDir = resolveFromConfig(configPath, "./var/build-logs");
            await mkdir(logsDir, { recursive: true });
            const stamp = new Date().toISOString().replace(/[:.]/g, "-");
            const logFile = path.join(logsDir, `build-${chatId}-${stamp}.log`);
            await writeFile(logFile, `${heading}\nCommand: ${shellCommand}\n\n${diagnostic}\n`, "utf8");
            if(driveService){const owner=hookProgressByChat.get(chatId);void driveService.shareFile(chatId,"build:"+logFile,logFile).then(link=>{
              if(owner&&hookProgressByChat.get(chatId)===owner)recordHookTrace(chatId,"Drive build log",link.url);
            }).catch(()=>{});}
            return logFile;
          };
          if (report.length > failureReportMaxChars || driveService) {
            const logFile = await saveLog();
            attachments.push(logFile);
            if(report.length > failureReportMaxChars)report = `${heading}\nFull build output attached as ${path.basename(logFile)} (${Buffer.byteLength(diagnostic, "utf8")} bytes).`;
            log.info(`[hook] complete build log saved chat=${chatId} path=${logFile} bytes=${Buffer.byteLength(diagnostic, "utf8")}`);
          }
          log.info(`[hook] sending build diagnostic chat=${chatId} inline_chars=${report.length} attachments=${attachments.length}`);
          try {
            const submission = await sendInPage(page, report, chatId, attachments);
            if (submission !== "confirmed") throw new Error("Submission unconfirmed. Verify the chat before retrying.");
            recordHookTrace(chatId,"build report sent",attachments[0] ?? "inline");
          } catch (sendError) {
            const saved = attachments[0] ?? await saveLog().catch(error => {
              log.error(`[hook] could not save diagnostic: ${formatError(error)}`);
              return "save failed";
            });
            const detail = `Build report delivery failed or unconfirmed. Log: ${saved}\n${formatError(sendError)}`;
            recordHookTrace(chatId,"build report delivery error",detail);
            await page.evaluate(() => (window as any).__ctlDeferredFailure?.("Verify build report delivery before retrying")).catch(() => {});
            log.error(`[hook] chat=${chatId} ${detail}`);
          }
        }
        throw new Error(`hook ${label} failed (exit ${result.code}): ${(result.stderr || result.stdout).slice(-1800)}`);
      }
    } else if (stage.type === "git-add") {
      eligiblePaths = await stageArchiveFiles();
    } else if (stage.type === "git-commit") {
      // Commit the index, not --only pathspecs: custom stages may stage files.
      const diff = await stageCommand(["git", "-C", projectDir, "diff", "--cached", "--quiet"]);
      if (diff.code === 0) {
        recordHookTrace(chatId, "hook stage skipped", `${label}: no staged changes`);
        log.info(`[hook] stage SKIP chat=${chatId} stage=${label} (no staged changes)`);
        continue;
      }
      if (diff.code !== 1) throw new Error(`git diff --cached failed: ${diff.stderr}`);
      const mdPaths = (eligiblePaths || archiveFiles).filter((name) => name.toLowerCase().endsWith(".md"));
      const mdDiff = mdPaths.length
        ? await stageCommand(["git", "-C", projectDir, "diff", "--cached", "--", ...mdPaths.map((name) => `:(literal)${name}`)])
        : { code: 0, stdout: "", stderr: "" };
      if (mdDiff.code !== 0) throw new Error(`git diff markdown failed: ${mdDiff.stderr}`);
      const message = (mdDiff.stdout || "Auto update").slice(0, 18000);
      const commit = await stageCommand(["git", "-C", projectDir, "commit", "-m", message]);
      if (commit.code !== 0) throw new Error(`git commit failed: ${commit.stderr || commit.stdout}`);
      log.info(`[hook] git commit created chat=${chatId}`);
    }
    assertHookActive(hookSignal);
    recordHookTrace(chatId, "hook stage completed", label, performance.now() - started);
    log.info(`[hook] stage FINISHED chat=${chatId} stage=${label} duration_ms=${Math.round(performance.now() - started)}`);
  }
  if (checkout) return; // The PR lifecycle ends only after GitHub confirms the merge.
  // Persist success at the pipeline boundary, before caller bookkeeping or shutdown.
  assertHookActive(hookSignal);
  finishHookProgress(chatId, "completed");
  await hookStateWrites.get(chatId);
  if (hookStateDirty.has(chatId)) await persistHookState(chatId);
}

/**
 * Explicit hook runs must not be blocked by the history watcher's stringent
 * multi-snapshot readiness gate. A generated ZIP may already be available
 * even while earlier messages are mounting, or when a local-chatgpt selection
 * UUID differs from the canonical /c/ UUID. Only proceed after the URL is the
 * requested chat, streaming has finished, and an assistant-owned file control
 * has been observed consistently. Never use a user-uploaded archive.
 */
async function waitForHookDownloadReady(page: Page, chatId: string, timeoutMs = 20_000): Promise<ScrapedChat> {
  const deadline = Date.now() + timeoutMs;
  let previousIdentity = "";
  let stable = 0;
  let lastReason = "conversation not hydrated";
  let lastDiagnostics = "";
  while (Date.now() < deadline) {
    const routeId = normalizeUuid(page.url());
    if (routeId !== chatId) {
      lastReason = `wrong route (${routeId || "none"})`;
    } else {
      const chat = await scrapeCurrentChat(page).catch(() => null);
      lastDiagnostics = `scraped=${chat?.messages.length ?? 0} assistants=${chat?.messages.filter(m => m.role === "assistant").length ?? 0} streaming=${chat?.isStreaming ?? "unknown"}`;
      if (chat?.id === chatId && !chat.isStreaming && chat.messages.some(m => m.role === "assistant" && m.completed)) {
        const zipTargets = assistantZipTargets(await findZipTargets(page), chat.messages).sort(newestZipFirst);
        const indexed = zipTargets.length ? [] : (await findChatFiles(page, chat.messages))
          .filter(f => f.role === "assistant" && /\.zip(?:$|[?#\s])|\bZIP\b/i.test(f.label));
        const selected = zipTargets[0];
        const identity = selected ? selected.identity : indexed[0]
          ? `${indexed[0]!.messageId || indexed[0]!.messageOrder}|${indexed[0]!.label}` : "";
        if (identity) {
          stable = identity === previousIdentity ? stable + 1 : 0;
          previousIdentity = identity;
          if (stable >= 1) {
            log.info(`[hook] ready assistant ZIP chat=${chatId} label='${selected?.label || indexed[0]!.label}' (without full-history readiness gate)`);
            return chat;
          }
        } else {
          lastReason = "no assistant-owned ZIP control mounted";
          stable = 0;
        }
      } else {
        lastReason = chat?.isStreaming ? "assistant response still streaming" : "assistant message not ready";
        stable = 0;
      }
    }
    await page.waitForTimeout(450);
  }
  throw new Error(`chat=${chatId} assistant ZIP not ready within ${timeoutMs}ms: ${lastReason} (${lastDiagnostics || "no snapshot"})`);
}

/** Compare the concrete versioned ZIP filenames exposed by Files in chat.
 * The panel has no assistant ownership metadata, so a panel ZIP may override an
 * assistant-owned transcript ZIP ONLY for the same release family and a strictly
 * higher numeric version. This prevents an unrelated/user-uploaded ZIP from
 * displacing the selected project archive. */
function releaseZipIdentity(raw: string): { family: string; version: number[] } | null {
  const name = path.basename(assistantZipFileLabel(raw));
  const match = name.match(/^(.*?)[-_]v?(\d+(?:\.\d+){1,})(?:[-_][^/]*)?\.zip$/i);
  if (!match) return null;
  return { family: match[1]!.toLowerCase().replace(/[_-]+/g, "-"),
    version: match[2]!.split(".").map(Number) };
}

/** Extract release provenance from prose labels such as
 * "ChatGPT History Watcher v0.1.62 — complete project ZIP". */
function assistantReleaseIdentity(label: string): { family: string; version: number[] } | null {
  const parsed = releaseZipIdentity(label);
  if (parsed) return parsed;
  const match = assistantZipFileLabel(label)
    .match(/^(.+?)\s+v?(\d+(?:\.\d+){1,})(?=\s|$)/i);
  if (!match) return null;
  return { family: match[1]!.trim().toLowerCase().replace(/[\s_-]+/g, '-'),
    version: match[2]!.split('.').map(Number) };
}

function newerSameProjectZip(panelNames: string[], assistantLabel: string): string | null {
  const current = releaseZipIdentity(assistantLabel);
  if (!current) return null;
  const compare = (a: number[], b: number[]): number => {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const delta = (a[i] ?? 0) - (b[i] ?? 0);
      if (delta) return delta;
    }
    return 0;
  };
  let best: { name: string; version: number[] } | null = null;
  for (const name of panelNames) {
    const parsed = releaseZipIdentity(name);
    if (!parsed || parsed.family !== current.family || compare(parsed.version, current.version) <= 0) continue;
    if (!best || compare(parsed.version, best.version) > 0) best = { name, version: parsed.version };
  }
  return best?.name ?? null;
}

async function runHookWithLastZip(
  page: Page,
  chatId: string,
  hook: ChatHook,
  cfg: Config,
  configPath: string,
  hookSignal?: AbortSignal,
): Promise<string> {
  assertHookActive(hookSignal);
  const targetUrl = new URL(`/c/${chatId}`, cfg.chatgpt.url).toString();
  if (normalizeUuid(page.url()) !== chatId) {
    await page.goto(targetUrl, {
      waitUntil: "domcontentloaded",
      timeout: cfg.browser?.navigation_timeout_ms ?? 45_000,
    });
  }
  assertHookActive(hookSignal);
  const readyChat = await waitForHookDownloadReady(page, chatId,
    Math.min(20_000, cfg.browser?.navigation_timeout_ms ?? 45_000));
  const archiveDir = path.resolve(resolveFromConfig(configPath, hook.folder), ".chatgpt-ctl-downloads");
  // A manual hook must select the newest assistant-owned ZIP, regardless of
  // the previous success cursor or the Files-in-chat menu's independent order.
  // The menu can contain older releases; never let it silently override a
  // newer assistant attachment. No fallback to historical ZIPs is permitted.
  assertHookActive(hookSignal);
  const current = readyChat;
  const chatTargets = assistantZipTargets(await findZipTargets(page), current.messages).sort(newestZipFirst);
  let archive: string | null = null;
  if (chatTargets.length > 0) {
    const selected = chatTargets[0]!;
    // The Files-in-chat panel is newest-first and can already contain a newer
    // release that the virtualized transcript has not mounted. Do not mistake
    // "newest visible transcript control" for "newest available ZIP".
    const panelNames = await filePanelNames(page);
    const newerPanelZip = newerSameProjectZip(panelNames, selected.label);
    if (newerPanelZip) {
      log.info(`[hook] newer Files-in-chat ZIP preferred chat=${chatId} transcript='${selected.label}' panel='${newerPanelZip}'`);
      archive = await downloadFromChatFilesPanel(page, newerPanelZip, archiveDir, true);
      if (!archive) throw new Error(`newer Files-in-chat ZIP '${newerPanelZip}' could not be verified; refusing to build older '${selected.label}'`);
    } else {
      log.info(`[hook] newest assistant ZIP selected chat=${chatId} label='${selected.label}' turn=${selected.messageOrder} candidates=${chatTargets.length}`);
      archive = await downloadLastZip(page, archiveDir);
    }
  } else {
    // With no visible assistant ZIP, the only safe recovery is a file indexed
    // with assistant ownership. A project menu file alone has no such proof.
    const indexed = current ? (await findChatFiles(page, current.messages))
      .filter(file => file.role === "assistant" && /\.zip(?:$|[?#\s])|\bZIP\b/i.test(file.label))
      .sort((a, b) => (b.messageOrder ?? -1) - (a.messageOrder ?? -1) || b.position - a.position) : [];
    if (!indexed.length) throw new Error(`chat=${chatId} has no assistant-owned ZIP download controls`);
    const file = indexed[0]!;
    const found = await retrieveFileFromControl(page, file, archiveDir);
    const handle = await open(found, "r");
    const magic = Buffer.alloc(4);
    try { await handle.read(magic, 0, 4, 0); } finally { await handle.close(); }
    if (!(magic[0] === 0x50 && magic[1] === 0x4b &&
      ((magic[2] === 3 && magic[3] === 4) || (magic[2] === 5 && magic[3] === 6) || (magic[2] === 7 && magic[3] === 8)))) {
      await rm(found, { force: true });
      throw new Error(`newest indexed assistant file '${file.label}' is not a ZIP; refusing an older ZIP`);
    }
    archive = found;
    log.info(`[hook] recovered newest assistant ZIP through indexed file chat=${chatId} label='${file.label}'`);
  }
  if (!archive) throw new Error(`chat=${chatId}: no ZIP available to run`);
  recordHookTrace(chatId, "ZIP downloaded", path.basename(archive));
  assertHookActive(hookSignal);
  await runHookForZip(page, chatId, hook, archive, configPath, hookSignal);
  return archive;
}

function openConversationPages(runtimes: BrowserRuntime[]): Array<{ runtime: BrowserRuntime; page: Page; chatId: string }> {
  const result: Array<{ runtime: BrowserRuntime; page: Page; chatId: string }> = [];
  const seen = new Set<string>();
  for (const runtime of runtimes) {
    for (const page of runtime.context.pages()) {
      if (page.isClosed()) continue;
      const chatId = normalizeUuid(page.url());
      if (!chatId || seen.has(chatId)) continue;
      seen.add(chatId);
      result.push({ runtime, page, chatId });
    }
  }
  return result;
}

function setVirtualFocus(focus: VirtualFocus, runtime: BrowserRuntime, page: Page, source: "manual" | "ctl") {
  runtime.activePage = page;
  runtime.lastFocusAt = Date.now();
  focus.runtime = runtime;
  focus.page = page;
  focus.at = runtime.lastFocusAt;
  focus.pageFocusAt.set(page, focus.at);
  focus.source = source;
  focus.onChange?.("virtual-focus");
}

function getVirtualFocus(focus: VirtualFocus, runtimes: BrowserRuntime[]): { runtime: BrowserRuntime; page: Page } {
  // Keep a CLI-created blank / page-with-first-prompt as focus, but a manually
  // focused non-conversation page must not steal focus away from the last chat.
  if (focus.runtime && focus.page && !focus.page.isClosed() &&
      (Boolean(normalizeUuid(focus.page.url())) || focus.source === "ctl")) {
    return { runtime: focus.runtime, page: focus.page };
  }
  const openChats = openConversationPages(runtimes)
    .sort((a, b) =>
      (focus.pageFocusAt.get(b.page) ?? 0) - (focus.pageFocusAt.get(a.page) ?? 0) ||
      Number(b.page === b.runtime.activePage) - Number(a.page === a.runtime.activePage)
    );
  const latestChat = openChats[0];
  const fallback = latestChat
    ? { runtime: latestChat.runtime, page: latestChat.page }
    : (() => {
        const runtime = runtimes.find((item) => item.name === "default") ?? runtimes[0]!;
        const page = runtime.activePage && !runtime.activePage.isClosed()
          ? runtime.activePage
          : runtime.context.pages().find((candidate) => !candidate.isClosed());
        return page ? { runtime, page } : undefined;
      })();
  if (!fallback) throw new Error("no browser page is available; start the watcher again");
  setVirtualFocus(focus, fallback.runtime, fallback.page, latestChat ? "manual" : "ctl");
  return fallback;
}

async function runtimeForChat(
  sql: Sql,
  runtimes: BrowserRuntime[],
  chatId: string
): Promise<BrowserRuntime> {
  const opened = openConversationPages(runtimes).find((item) => item.chatId === chatId);
  if (opened) return opened.runtime;
  const browserName = await browserNameForChat(sql, chatId);
  return runtimes.find((runtime) => runtime.name === browserName)
    ?? runtimes.find((runtime) => runtime.name === "default")
    ?? runtimes[0]!;
}

/** Save a complete DOM snapshot of the foreground browser pane without changing it. */
async function saveFocusedHtmlSnapshot(page: Page, browserName: string, directory: string): Promise<string> {
  const html = await page.content();
  const chatId = normalizeUuid(page.url()) ?? "page";
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const safeBrowser = browserName.replace(/[^a-zA-Z0-9_-]/g, "_");
  const filename = `chatgpt-${safeBrowser}-${chatId}-${stamp}.html`;
  await mkdir(directory, { recursive: true });
  const destination = path.join(directory, filename);
  // Exclusive creation prevents snapshots taken within the same millisecond overwriting one another.
  await writeFile(destination, html, { flag: "wx" });
  log.info(`[snapshot] saved browser=${browserName} chat=${chatId} bytes=${Buffer.byteLength(html)} file=${destination}`);
  return destination;
}

// Browser submissions reuse the control server's ZIP monitor.
let browserZipMonitor: ((page: Page, chatId: string, previous: string, retries: number, forceRetries: boolean) => void) | undefined;
let browserZipStatus: ((chatId: string) => {remaining:number;forceRetries:boolean} | null) | undefined;
let browserZipBusy: ((chatId: string) => boolean) | undefined;
let browserDeferredGate: ((page: Page, requireLatest?: boolean, mountedLatest?: boolean) => Promise<string | null>) | undefined;
async function installFocusTracking(runtime: BrowserRuntime, focus: VirtualFocus, cfg: Config, sql: Sql, configPath: string) {
  const snapshotShortcut = (cfg.snapshots?.hotkey ?? "Alt+Shift+H").trim();
  const snapshotDirectory = path.resolve(process.cwd(), cfg.snapshots?.directory || ".");
  // The shortcut is evaluated in the browser, not the Zellij/terminal key stream.
  // Empty/"off" disables it. Multiple modifiers are supported, including Ctrl/Meta.
  const keys = snapshotShortcut.toLowerCase().split("+").map(s => s.trim()).filter(Boolean);
  const hotkeyEnabled = snapshotShortcut !== "" && snapshotShortcut.toLowerCase() !== "off";
  const hotkeyKey = keys.at(-1) ?? "";
  const allowedModifiers = new Set(["ctrl", "control", "alt", "shift", "meta", "cmd"]);
  if (hotkeyEnabled && (!/^[a-z0-9]$/.test(hotkeyKey) || keys.slice(0, -1).some(key => !allowedModifiers.has(key)))) {
    throw new Error(`Invalid snapshots.hotkey '${snapshotShortcut}' (example: Alt+Shift+H)`);
  }
  const resolveExecutionTarget = async (chatId:string) => checkedExecutionTarget(await loadChatHook(sql,chatId),configPath);
  const shells = new Map<string, PersistentShell>();
  const shellQueues = new WeakMap<PersistentShell, Promise<unknown>>();
  const shellCounts = new WeakMap<PersistentShell, number>();
  const codeStops = new Map<string,{chatId:string;page:Page;abort:AbortController;startedMs:number;reason:string;session:boolean}>();
  runtime.context.once("close",()=>{for(const entry of codeStops.values())entry.abort.abort();});
  runtime.context.once("close",()=>{for(const shell of shells.values())shell.close();shells.clear();});
  await runtime.context.exposeBinding("__chatgptCtlBrowserZip", async (source, request: {action:string; retries?:number; previous?:string; forceRetries?:boolean}) => {
    const page=source.page, chatId=normalizeUuid(page.url());
    if(!chatId || page.isClosed() || source.frame!==page.mainFrame() || new URL(page.url()).origin!==new URL(cfg.chatgpt.url).origin) throw new Error("Invalid ZIP request");
    if(request.action==='status') {const status=browserZipStatus?.(chatId);return {busy:browserZipBusy?.(chatId)??false,remaining:status?.remaining??null,forceRetries:status?.forceRetries??false};}
    if(request.action==='send-ready') {
      const reason = !browserZipBusy || !browserDeferredGate ? 'Send gate initializing' : browserZipBusy(chatId) ? 'ZIP follow-up active' : await browserDeferredGate(page,true);
      const finalReason = reason || (browserZipBusy?.(chatId) ? 'ZIP follow-up active' : normalizeUuid(page.url())!==chatId ? 'Conversation changed' : null);
      return {ready:finalReason===null,reason:finalReason};
    }
    if(!browserZipMonitor) throw new Error("ZIP monitor unavailable");
    if(request.action==='prepare') {
      if(browserZipBusy?.(chatId)) throw new Error("ZIP workflow already active");
      const snapshot=await scrapeCurrentChat(page);
      return {previous:snapshot?.messages.filter(m=>m.role==='user').at(-1)?.id??''};
    }
    if(request.action==='start' && Number.isInteger(request.retries) && request.retries!>0 && request.retries!<=20 && typeof request.previous==='string') {
      browserZipMonitor(page,chatId,request.previous,request.retries!,request.forceRetries===true);return {busy:true};
    }
    throw new Error("Invalid ZIP request");
  });
  // One startup per chat, including concurrent browser polls and Run clicks.
  const shellStarting = new Map<string, Promise<PersistentShell>>();
  const shellManualStops = new WeakMap<Page, string>();
  const shellPollChat = new WeakMap<Page, string>();
  const shellRetryAfter = new Map<string, number>();
  const shellErrors = new Map<string, string>();
  let shellContextClosed = false;
  runtime.context.once("close",()=>{shellContextClosed=true;});
  const ensureShell = async (chatId: string): Promise<PersistentShell> => {
    const pending = shellStarting.get(chatId);
    if(pending) return pending;
    const startup = (async()=>{
      const target=await resolveExecutionTarget(chatId);
      if(shellContextClosed)throw new Error("Browser context closed");
      const existing=shells.get(chatId);
      if(existing?.alive){
        if(shellMatchesExecutionTarget(existing,target)){shellErrors.delete(chatId);return existing;}
        // Preserve busy sessions; rotate only an idle changed target.
        if((shellCounts.get(existing)??0)>0)throw new Error("Execution directory changed; wait for the existing shell queue to finish or stop the shell");
        existing.close();shells.delete(chatId);
      }
      const shell=new PersistentShell(target.cwd,target.nix);shells.set(chatId,shell);
      shellErrors.delete(chatId);
      void shell.ready.catch(error=>{if(shells.get(chatId)===shell){shellErrors.set(chatId,String(error));shellRetryAfter.set(chatId,Date.now()+15000);}});
      return shell;
    })();
    shellStarting.set(chatId,startup);
    try{return await startup;}catch(error){shellErrors.set(chatId,String(error));shellRetryAfter.set(chatId,Date.now()+15000);throw error;}
    finally{if(shellStarting.get(chatId)===startup)shellStarting.delete(chatId);}
  };
  const waitShellReady = async (page:Page, chatId:string, url:string, shell:PersistentShell, signal?:AbortSignal, runId?:string) => {
    await waitForShellHook({signal,valid:()=>!page.isClosed()&&page.url()===url&&shell.alive,
      check:async()=> {
        const reason=!shell.initialized ? "Shell initializing" : browserZipBusy?.(chatId) ? "ZIP follow-up active" : browserDeferredGate ? await browserDeferredGate(page,true,true) : "Hook gate initializing";
        // Shell readiness must be read-only. Never move the user's viewport.
        const record=runId?codeStops.get(runId):undefined;
        if(record&&record.reason!==(reason??"")){record.reason=reason??"";void page.evaluate(({id,reason})=>(window as any).__ctlCodeWaiting?.(id,reason),{id:runId,reason:record.reason}).catch(()=>{});}
        return reason;
      },pause:()=>new Promise(resolve=>setTimeout(resolve,1500))});
  };
  await runtime.context.exposeBinding("__chatgptCtlShell", async (source, action: string) => {
    const page=source.page, chatId=normalizeUuid(page.url());
    if(!chatId || page.isClosed() || source.frame!==page.mainFrame() || new URL(page.url()).origin!==new URL(cfg.chatgpt.url).origin) throw new Error("Invalid shell target");
    if(shellPollChat.get(page)!==chatId){shellManualStops.delete(page);shellPollChat.set(page,chatId);}
    const hook=await loadChatHook(sql,chatId);
    let target:ExecutionTarget|undefined,targetError="";
    try{target=await checkedExecutionTarget(hook,configPath);}catch(error){targetError=String(error);}
    if(page.isClosed()||normalizeUuid(page.url())!==chatId)throw new Error("Shell target changed");
    if(action==="toggle") {
      const existing=shells.get(chatId);
      const startup=shellStarting.get(chatId);
      if(existing?.alive || startup){
        shellManualStops.set(page,chatId);
        const pendingShell=await startup?.catch(()=>undefined);
        pendingShell?.close();if(existing!==pendingShell)existing?.close();shells.delete(chatId);
      } else {
        if(!target)throw new Error(targetError||"Execution directory unavailable");
        shellManualStops.delete(page);shellRetryAfter.delete(chatId);
        await ensureShell(chatId);
      }
    } else if(action==="status" && hook && target && !shells.get(chatId)?.alive && shellManualStops.get(page)!==chatId && Date.now()>=(shellRetryAfter.get(chatId)??0)) {
      // Keep project auto-start unchanged. Home sessions start on explicit
      // shell/terminal/Session Run requests, not just opening a random chat.
      void ensureShell(chatId).catch(()=>undefined);
    }
    const shell=shells.get(chatId);
    return {active:!!shell?.alive && shell.initialized,starting:shellStarting.has(chatId)||!!shell?.alive&&!shell.initialized,
      nix:shell?.alive?shell.nix:target?.nix??false,pending:shell? shellCounts.get(shell)??0 : 0,
      configured:!!hook,available:!!target,fallback:target?.source==="home",cwd:shell?.alive?shell.cwd:target?.cwd??null,targetCwd:target?.cwd??null,targetNix:target?.nix??false,
      targetChanged:!!shell?.alive&&!!target&&!shellMatchesExecutionTarget(shell,target),
      error:targetError||shellErrors.get(chatId)||'',runs:[...codeStops.entries()].filter(([,r])=>r.chatId===chatId&&r.page===page).map(([id,r])=>({id,startedMs:r.startedMs,reason:r.reason}))};
  });
  // Explicit terminal submissions share the code-block FIFO and shell environment.
  await runtime.context.exposeBinding("__chatgptCtlShellCommand", async (source, request: {pageUrl:string;code:string}) => {
    const page=source.page, chatId=normalizeUuid(page.url());
    if(!chatId || page.isClosed() || source.frame!==page.mainFrame() || new URL(page.url()).origin!==new URL(cfg.chatgpt.url).origin || request.pageUrl!==page.url()) throw new Error("Invalid terminal target");
    if(typeof request.code!=="string" || !request.code.trim() || request.code.length>200000) throw new Error("Empty or excessively large terminal command");
    const shell=await ensureShell(chatId);
    shellManualStops.delete(page);
    shellCounts.set(shell,(shellCounts.get(shell)??0)+1);
    const task=(shellQueues.get(shell)??Promise.resolve()).then(async()=>{
      if(!shell.alive || page.isClosed() || page.url()!==request.pageUrl) throw new Error("Terminal target changed before execution");
      await waitShellReady(page,chatId,request.pageUrl,shell);
      const target=await resolveExecutionTarget(chatId);
      if(!shellMatchesExecutionTarget(shell,target))throw new Error("Execution directory changed while queued; start a new shell");
      if(!shell.alive||page.isClosed()||page.url()!==request.pageUrl)throw new Error("Terminal target changed before execution");
      const result=await shell.run(request.code);
      const preview=(data:Buffer)=>data.subarray(0,160000).toString("utf8")+(data.length>160000?"\n[terminal preview truncated]":"");
      return {code:result.code,cwd:result.cwd,stdout:preview(result.stdout),stderr:preview(result.stderr)};
    });
    shellQueues.set(shell,task.catch(()=>{}));
    try{return await task;}finally{shellCounts.set(shell,Math.max(0,(shellCounts.get(shell)??1)-1));}
  });
  await runtime.context.exposeBinding("__chatgptCtlRunHook", async (source, requested: string, pr?: string) => {
    const page = source.page;
    const chatId = normalizeUuid(page.url());
    if (!chatId || chatId !== requested || page.isClosed() || source.frame !== page.mainFrame() || new URL(page.url()).origin !== new URL(cfg.chatgpt.url).origin) throw new Error("Hook target unavailable");
    const response = await fetch(`http://${CONTROL_HOST}:${CONTROL_PORT}/hook/run`, {
      method: "POST", headers: { "content-type": "application/json" },
      body: JSON.stringify({chat_id: chatId, pr, reject_running: true})
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || `Hook request failed (${response.status})`);
    return result;
  });
  await runtime.context.exposeBinding("__chatgptCtlStopHook", async (source, requested:string) => {
    const page=source.page,chatId=normalizeUuid(page.url());
    if(!chatId||chatId!==requested||page.isClosed()||source.frame!==page.mainFrame()||new URL(page.url()).origin!==new URL(cfg.chatgpt.url).origin)throw new Error("Hook target unavailable");
    const response=await fetch(`http://${CONTROL_HOST}:${CONTROL_PORT}/hook/stop`,{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({chat_id:chatId})});
    if(!response.ok)throw new Error(await response.text());
  });
  await runtime.context.exposeBinding("__chatgptWatcherSaveHtmlSnapshot", async (source) => {
    const page = source.page;
    if (page.isClosed() || focus.restoring) return;
    const isForeground = await page.evaluate(() => document.visibilityState === "visible" && document.hasFocus()).catch(() => false);
    if (!isForeground) return;
    try {
      setVirtualFocus(focus, runtime, page, "manual");
      await saveFocusedHtmlSnapshot(page, runtime.name, snapshotDirectory);
    } catch (error) {
      log.error(`[snapshot] browser=${runtime.name} save failed: ${formatError(error)}`);
    }
  });
  // The browser itself is authoritative: no desktop/window-manager IPC or
  // background reconciliation loop is needed. Do not clear virtual focus when
  // the user switches to a terminal or another application.
  await runtime.context.exposeBinding("__chatgptCtlPageFocused", (source) => {
    const page = source.page;
    if (!focus.restoring && !page.isClosed() && normalizeUuid(page.url())) {
      if (focus.page !== page || focus.runtime !== runtime) {
        setVirtualFocus(focus, runtime, page, "manual");
        log.debug(`[focus] browser=${runtime.name} chat=${normalizeUuid(page.url())} selected`);
      }
    }
  });

  // JSON inspection is independent of Drive sharing. Retrieve only a
  // message-owned attachment with exact bytes; never use preview text.
  await runtime.context.exposeBinding("__chatgptCtlReadJsonFile",async(source,request:{pageUrl:string;messageId:string;label:string})=>{
    const page=source.page,chatId=normalizeUuid(page.url());
    const validate=()=>{if(!chatId||page.isClosed()||source.frame!==page.mainFrame()||page.url()!==request.pageUrl||new URL(page.url()).origin!==new URL(cfg.chatgpt.url).origin)throw new Error("JSON attachment target changed");};
    validate();
    if(!normalizeUuid(request.messageId)||typeof request.label!=="string"||request.label.length>300||!request.label)throw new Error("Invalid JSON attachment");
    if(pagesReadingAttachmentHistory.has(page))throw new Error("Another attachment is being retrieved");
    pagesReadingAttachmentHistory.add(page);
    try{
      const file=await findExactSentAttachment(page,request.messageId.toLowerCase(),request.label);validate();
      const dir=await mkdtemp(path.join(os.tmpdir(),"ctl-json-"));
      try{
        const saved=await retrieveFileFromControl(page,file,dir,true);validate();
        if((await stat(saved)).size>8*1024*1024)throw new Error("JSON exceeds 8 MiB inspector limit");
        const text=new TextDecoder("utf-8",{fatal:true}).decode(await readFile(saved));
        return text; // The browser validates the complete JSON/JSONL before rendering.
      }finally{await rm(dir,{recursive:true,force:true}).catch(()=>{});}
    }finally{pagesReadingAttachmentHistory.delete(page);}
  });

  // Bounded raw excerpts of exact message-owned native files, independent of Drive.
  await runtime.context.exposeBinding("__chatgptCtlReadSentFileExcerpt",async(source,request:{pageUrl:string;messageId:string;label:string;mode:"head"|"tail"|"metadata";includeMetadata?:boolean})=>{
    const page=source.page,chatId=normalizeUuid(page.url());
    const validate=()=>{if(!chatId||page.isClosed()||source.frame!==page.mainFrame()||page.url()!==request.pageUrl||new URL(page.url()).origin!==new URL(cfg.chatgpt.url).origin)throw new Error("Attachment target changed");};
    validate();
    if(!normalizeUuid(request.messageId)||typeof request.label!=="string"||!request.label||request.label.length>300||!["head","tail","metadata"].includes(request.mode))throw new Error("Invalid attachment excerpt request");
    if(pagesReadingAttachmentHistory.has(page))throw new Error("Another attachment is being retrieved");
    pagesReadingAttachmentHistory.add(page);
    try{
      const file=await findExactSentAttachment(page,request.messageId.toLowerCase(),request.label);validate();
      const dir=await mkdtemp(path.join(os.tmpdir(),"ctl-file-excerpt-"));
      try{
        const saved=await retrieveFileFromControl(page,file,dir,true);validate();
        const size=(await stat(saved)).size,limit=8192,offset=request.mode==="tail"?Math.max(0,size-limit):0;
        if(request.mode==="metadata"){
          const complete=size<=8*1024*1024,handle=await open(saved,"r");
          try{
            const data=complete?await readFile(saved):Buffer.alloc(Math.min(size,limit));const bytesRead=complete?data.length:(await handle.read(data,0,data.length,0)).bytesRead;
            const base64=complete&&bytesRead===size?data.toString("base64"):undefined;
            let text:string;try{text=new TextDecoder("utf-8",{fatal:true}).decode(data.subarray(0,bytesRead),{stream:!complete});if(text.includes("\0"))throw new Error("binary");}catch{validate();return {size,text:"",format:null,base64};}
            validate();return {size,base64,text:text.slice(0,4096),format:complete?jsonTextFormat(text,true):null,...(complete?{characters:text.length,words:(text.match(/\S+/g)||[]).length,lines:text.split("\n").length}:{})};
          }finally{await handle.close();}
        }
        const handle=await open(saved,"r");
        try{
          const buffer=Buffer.alloc(Math.min(limit,size)),{bytesRead}=await handle.read(buffer,0,buffer.length,offset);
          let data=buffer.subarray(0,bytesRead);
          if(request.mode==="tail"&&offset>0){let start=0;while(start<data.length&&(data[start]!&0xc0)===0x80)start++;data=data.subarray(start);}
          const text=new TextDecoder("utf-8",{fatal:true}).decode(data,{stream:request.mode==="head"&&size>limit});
          if(text.includes("\0"))throw new Error("Binary file: raw text excerpt is unavailable");
          validate();return request.includeMetadata===true?{text,size}:text;
        }finally{await handle.close();}
      }finally{await rm(dir,{recursive:true,force:true}).catch(()=>{});}
    }finally{pagesReadingAttachmentHistory.delete(page);}
  });

  // Local opt-in: capture browser-selected File bytes, not arbitrary paths.
  if(driveService&&driveSettings){
    const settings=driveSettings,service=driveService;
    type Capture={url:string;name:string;size:number;received:number;dir:string;file:string;busy:boolean;timer:ReturnType<typeof setTimeout>};
    const captures=new Map<Page,Map<string,Capture>>();
    const cleanup=async(page:Page,token:string)=>{
      const map=captures.get(page),entry=map?.get(token);if(!entry)return;
      map!.delete(token);clearTimeout(entry.timer);
      if(!map!.size)captures.delete(page);
      await rm(entry.dir,{recursive:true,force:true}).catch(()=>{});
    };
    runtime.context.once("close",()=>{for(const [page,map] of captures)for(const token of map.keys())void cleanup(page,token);});
    const validate=(source:{page:Page;frame:import("playwright-core").Frame},url:string)=>{
      if(source.page.isClosed()||source.frame!==source.page.mainFrame()||source.page.url()!==url||new URL(url).origin!==new URL(cfg.chatgpt.url).origin)throw new Error("Drive attachment target changed");
      return source.page;
    };
    await runtime.context.exposeBinding("__chatgptCtlDriveCapture",async(source,request:{action:string;pageUrl:string;token:string;name?:string;size?:number;offset?:number;data?:string})=>{
      const page=validate(source,request.pageUrl),token=request.token;
      if(!/^[a-zA-Z0-9_-]{1,100}$/.test(token))throw new Error("Invalid Drive capture token");
      if(request.action==="begin"){
        const name=request.name??"",leaf=driveLeaf(name),size=request.size;
        if(!Number.isSafeInteger(size)||size!<0||size!>settings.maxBytes)throw new Error("File exceeds Drive browser capture limit");
        let map=captures.get(page);
        if(!map){map=new Map();captures.set(page,map);page.once("close",()=>{for(const id of captures.get(page)?.keys()??[])void cleanup(page,id);});}
        if(map.has(token)||map.size>=16)throw new Error("Too many active Drive captures");
        const draft=driveDraft(page);draft.captures.set(name,token);draft.entries.delete(name);
        const dir=await mkdtemp(path.join(os.tmpdir(),"ctl-drive-")),file=path.join(dir,leaf);
        try{
          await writeFile(file,"",{mode:0o600,flag:"wx"});validate(source,request.pageUrl);
          if(captures.get(page)!==map||map.has(token)||map.size>=16)throw new Error("Drive capture changed");
          map.set(token,{url:request.pageUrl,name,size:size!,received:0,dir,file,busy:false,timer:setTimeout(()=>void cleanup(page,token),180000)});
        }catch(error){await rm(dir,{recursive:true,force:true});throw error;}
        return true;
      }
      const entry=captures.get(page)?.get(token);
      if(!entry||entry.url!==request.pageUrl||entry.busy)throw new Error("Drive capture unavailable");
      if(request.action==="abort"){await cleanup(page,token);return true;}
      if(request.action==="chunk"){
        const data=request.data;
        if(typeof data!=="string"||data.length>350000||!(/^[A-Za-z0-9+/]*={0,2}$/).test(data)||request.offset!==entry.received)throw new Error("Invalid Drive capture chunk");
        const bytes=Buffer.from(data,"base64");
        if(!bytes.length||entry.received+bytes.length>entry.size)throw new Error("Drive chunk exceeds declared file size");
        entry.busy=true;
        try{await writeFile(entry.file,bytes,{flag:"a"});entry.received+=bytes.length;}finally{entry.busy=false;}
        return true;
      }
      if(request.action==="finish"){
        if(entry.received!==entry.size)throw new Error("Incomplete Drive file");
        const map=captures.get(page)!;map.delete(token);clearTimeout(entry.timer);if(!map.size)captures.delete(page);
        const draft=driveDraft(page),key="browser:"+token;
        if(draft.captures.get(entry.name)!==token){await rm(entry.dir,{recursive:true,force:true});return false;}
        draft.captures.delete(entry.name);
        const start=()=>service.shareFile(draft.scope,key,entry.file).then(result=>({...result,name:entry.name}));
        registerDriveDraft(page,{name:entry.name,key,start});
        void start().catch(()=>{}).finally(()=>rm(entry.dir,{recursive:true,force:true}).catch(()=>{}));
        return true;
      }
      throw new Error("Unknown Drive capture action");
    });
    await runtime.context.exposeBinding("__chatgptCtlDriveDraftLinks",async(source,request:{pageUrl:string;names:string[]})=>{
      const page=validate(source,request.pageUrl);
      if(!Array.isArray(request.names)||request.names.length>100||request.names.some(name=>typeof name!=="string"||name.length>300))throw new Error("Invalid Drive draft files");
      return resolveDriveDraft(page,request.names);
    });
    await runtime.context.exposeBinding("__chatgptCtlDriveForgetFiles",(source,request:{pageUrl:string;names:string[]})=>{
      const page=validate(source,request.pageUrl);
      if(!Array.isArray(request.names)||request.names.length>100)return;
      const draft=driveDraft(page);for(const name of request.names){draft.entries.delete(name);draft.captures.delete(name);}
    });
    // Explicit sharing of the exact File captured at paste/upload time, even
    // when the native viewer can no longer download that sent attachment.
    await runtime.context.exposeBinding("__chatgptCtlShareCapturedSentFile",async(source,request:{pageUrl:string;messageId:string;label:string;data:string})=>{
      const page=validate(source,request.pageUrl),chatId=normalizeUuid(page.url()),id=normalizeUuid(request.messageId);
      if(!chatId||!id||typeof request.label!=="string"||!request.label||request.label.length>300||typeof request.data!=="string"||request.data.length>Math.ceil(8*1024*1024/3)*4||!/^[A-Za-z0-9+/]*={0,2}$/.test(request.data))throw new Error("Invalid captured attachment");
      const data=Buffer.from(request.data,"base64");if(data.length>8*1024*1024)throw new Error("Captured attachment exceeds limit");
      const file=await findExactSentAttachment(page,id,request.label);validate(source,request.pageUrl);
      const dir=await mkdtemp(path.join(os.tmpdir(),"ctl-drive-captured-"));
      try{const saved=path.join(dir,fileNameForDownload(file.label));await writeFile(saved,data);return await service.shareFile(chatId,"sent:"+file.identity,saved);}
      finally{await rm(dir,{recursive:true,force:true}).catch(()=>{});}
    });
    const sharingHistory=new WeakSet<Page>();
    await runtime.context.exposeBinding("__chatgptCtlShareSentFile",async(source,request:{pageUrl:string;messageId:string;label:string})=>{
      const page=validate(source,request.pageUrl),chatId=normalizeUuid(page.url());
      if(!chatId||!normalizeUuid(request.messageId)||typeof request.label!=="string"||request.label.length>300)throw new Error("Invalid sent attachment");
      if(sharingHistory.has(page)||pagesReadingAttachmentHistory.has(page))throw new Error("Another attachment is being retrieved");
      sharingHistory.add(page);pagesReadingAttachmentHistory.add(page);
      try{
        const file=await findExactSentAttachment(page,request.messageId.toLowerCase(),request.label);validate(source,request.pageUrl);
        const dir=await mkdtemp(path.join(os.tmpdir(),"ctl-drive-sent-"));
        try{
          const saved=await retrieveFileFromControl(page,file,dir,true);validate(source,request.pageUrl);
          return await service.shareFile(chatId,"sent:"+file.identity,saved);
        }finally{await rm(dir,{recursive:true,force:true}).catch(()=>{});}
      }finally{sharingHistory.delete(page);pagesReadingAttachmentHistory.delete(page);}
    });
  }

  type CodeStreamRecord = { bytes: number; captured: number; truncated: boolean; data?: Buffer };
  type SavedCodeRun = {
    runId: string; chatId: string; blockKey?: string; language: "bash" | "sql" | "python"; cwd: string;
    code: string; exitCode: number; stdout: CodeStreamRecord; stderr: CodeStreamRecord;
    includeStdout: boolean; includeStderr: boolean; finishedAt: string; startedAt?: string;
    state: "pending" | "prepared"; session?:boolean; queuedAt?:string; cancelled?:boolean;
  };
  const saveCodeRun = async (record: SavedCodeRun) => {
    const {data: out, ...stdout} = record.stdout;
    const {data: err, ...stderr} = record.stderr;
    const metadata = {...record, stdout, stderr};
    if (out && err) {
      await sql`INSERT INTO chat_code_runs(run_id,chat_id,block_key,finished_at,metadata,stdout,stderr)
        VALUES(${record.runId},${record.chatId}::uuid,${record.blockKey ?? null},${record.finishedAt}::timestamptz,${sql.json(postgresSafeJson(metadata))},${out},${err})
        ON CONFLICT(run_id) DO NOTHING`;
    } else {
      await sql`UPDATE chat_code_runs SET metadata=${sql.json(postgresSafeJson(metadata))} WHERE run_id=${record.runId} AND chat_id=${record.chatId}::uuid`;
    }
  };
  const loadCodeRun = async (chatId: string, runId: string): Promise<SavedCodeRun | undefined> => {
    const [row] = await sql`SELECT metadata FROM chat_code_runs WHERE chat_id=${chatId}::uuid AND run_id=${runId}`;
    return row?.metadata as SavedCodeRun | undefined;
  };
  const readCodeStream = async (chatId: string, runId: string, stream: "stdout" | "stderr", preview = false): Promise<Buffer> => {
    const column = sql(stream);
    const rows = preview ? await sql`SELECT substring(${column} from 1 for 160000) AS data FROM chat_code_runs WHERE chat_id=${chatId}::uuid AND run_id=${runId}` :
      await sql`SELECT ${column} AS data FROM chat_code_runs WHERE chat_id=${chatId}::uuid AND run_id=${runId}`;
    if (!rows.length) throw new Error("Output unavailable");
    return Buffer.from(rows[0]!.data);
  };
  // Idempotent import of old spool files; leave the originals untouched for rollback.
  const legacyStore = path.join(path.dirname(configPath), ".chatgpt-ctl-code-outputs");
  if (existsSync(legacyStore)) for (const dirent of await readdir(legacyStore, {withFileTypes:true})) {
    if (!dirent.isDirectory() || !/^[a-zA-Z0-9_-]{1,100}$/.test(dirent.name)) continue;
    try {
      const dir = path.join(legacyStore, dirent.name);
      const record = JSON.parse(await readFile(path.join(dir,"run.json"),"utf8")) as SavedCodeRun;
      if (record.runId !== dirent.name || !normalizeUuid(record.chatId) || !["bash","sql","python"].includes(record.language) || typeof record.code !== "string") continue;
      if (await loadCodeRun(record.chatId,record.runId)) continue;
      const clean = (stream: CodeStreamRecord) => ({bytes:stream.bytes,captured:stream.captured,truncated:stream.truncated});
      record.stdout = {...clean(record.stdout),data:await readFile(path.join(dir,"stdout.txt"))};
      record.stderr = {...clean(record.stderr),data:await readFile(path.join(dir,"stderr.txt"))};
      if (record.state === "prepared") record.includeStdout = record.includeStderr = false;
      await saveCodeRun(record);
    } catch (error) { log.warn(`[code-runner] legacy import ${dirent.name}: ${formatError(error)}`); }
  }
  await sql`WITH ranked AS (
    SELECT run_id,row_number() OVER (PARTITION BY chat_id,metadata->>'language',metadata->>'code' ORDER BY finished_at DESC,run_id DESC) AS position
    FROM chat_code_runs WHERE block_key IS NULL
  ) UPDATE chat_code_runs r SET metadata=r.metadata || jsonb_build_object(
    'includeStdout', CASE WHEN COALESCE((r.metadata->>'manualStdout')::boolean,false) THEN COALESCE((r.metadata->>'includeStdout')::boolean,false) ELSE false END,
    'includeStderr', CASE WHEN COALESCE((r.metadata->>'manualStderr')::boolean,false) THEN COALESCE((r.metadata->>'includeStderr')::boolean,false) ELSE false END)
  FROM ranked WHERE r.run_id=ranked.run_id AND ranked.position>1
    AND ((r.metadata->>'includeStdout')::boolean OR (r.metadata->>'includeStderr')::boolean)`;
  // Chromium File objects can read from disk after setInputFiles returns and
  // after the native attachment card appears. Keep backing files until the
  // browser context closes, including failed or cancelled uploads.
  const outputSpoolDirs = new Set<string>();
  runtime.context.once("close", () => {
    for (const dir of outputSpoolDirs) void rm(dir, {recursive:true,force:true}).catch(error => log.warn(`[code-output] spool cleanup: ${formatError(error)}`));
    outputSpoolDirs.clear();
  });
  const activeCodeRunIds = new Set<string>();
  
  await runtime.context.exposeBinding("__chatgptCtlStopCodeBlock",async (source, request:{runId:string;pageUrl:string})=>{
    const entry=codeStops.get(request.runId);
    if(!entry || entry.page!==source.page || entry.chatId!==normalizeUuid(source.page.url()) || source.frame!==source.page.mainFrame() || request.pageUrl!==source.page.url()) return false;
    entry.abort.abort();return true;
  });
  await runtime.context.exposeBinding("__chatgptCtlListCodeOutputs", async (source) => {
    const chatId = normalizeUuid(source.page.url());
    if (!chatId || source.page.isClosed() || source.frame!==source.page.mainFrame() || new URL(source.page.url()).origin!==new URL(cfg.chatgpt.url).origin) return [];
    const rows = await sql`SELECT CASE WHEN block_key IS NULL THEN metadata ELSE (metadata - 'code') || jsonb_build_object('commandPreview', left(metadata->>'code', 8192)) END AS metadata FROM chat_code_runs WHERE chat_id=${chatId}::uuid ORDER BY finished_at,run_id`;
    return rows.map(row => row.metadata as SavedCodeRun)
      .map(record => ({ runId: record.runId, blockKey: record.blockKey ?? null, code: record.blockKey ? "" : record.code, commandPreview: (record as SavedCodeRun & {commandPreview?: string}).commandPreview ?? record.code?.slice(0,8192), language: record.language,
        exitCode: record.exitCode, finishedAt: record.finishedAt, startedAt: record.startedAt, queuedAt:record.queuedAt, session:record.session, cancelled:record.cancelled,
        includeStdout: record.includeStdout, includeStderr: record.includeStderr,
        stdout: { bytes: record.stdout.bytes, truncated: record.stdout.truncated },
        stderr: { bytes: record.stderr.bytes, truncated: record.stderr.truncated } }));
  });

  const codeOutputAttachment=async(run:SavedCodeRun,streams:("stdout"|"stderr")[])=>{
    const chunks:Buffer[]=[Buffer.from(run.language.toUpperCase()+" "+streams.join(" + ")+" (run "+run.finishedAt+", exit "+run.exitCode+", cwd "+run.cwd+"):\nCommand:\n"+run.code+"\n")];
    for(const stream of streams){
      chunks.push(Buffer.from("\n--- "+stream+" ---\n"),await readCodeStream(run.chatId,run.runId,stream));
      if(run[stream].truncated)chunks.push(Buffer.from("\n[output truncated by capture limit]\n"));
    }
    chunks.push(Buffer.from("\nexit ["+run.exitCode+"]\n"));return Buffer.concat(chunks);
  };
  const shareRunOutput=(run:SavedCodeRun,variant:"stdout"|"stderr"|"output")=>{
    const service=driveService;if(!service)return Promise.reject(new Error("Drive sharing disabled"));
    const streams:("stdout"|"stderr")[]=variant==="output"?(["stdout","stderr"] as const).filter(stream=>run[stream].bytes>0):[variant];
    const name=run.runId+"-"+variant+".txt";
    return service.share(run.chatId,"run:"+name,name,async destination=>{
      await writeFile(destination,await codeOutputAttachment(run,streams),{mode:0o600,flag:"wx"});
    });
  };
  if(driveService)await runtime.context.exposeBinding("__chatgptCtlShareCodeOutput",async(source,runId:string,variant:"stdout"|"stderr"|"output")=>{
    const page=source.page,chatId=normalizeUuid(page.url());
    if(!chatId||page.isClosed()||source.frame!==page.mainFrame()||new URL(page.url()).origin!==new URL(cfg.chatgpt.url).origin||
        !/^[a-zA-Z0-9_-]{1,100}$/.test(runId)||!["stdout","stderr","output"].includes(variant))throw new Error("Invalid code output share");
    const run=await loadCodeRun(chatId,runId);if(!run||run.chatId!==chatId)throw new Error("Unknown code output");
    return shareRunOutput(run,variant);
  });

  // Full captured output (never the 160 KB preview). Validate ownership before reading.
  const codeOutputText=async(chatId:string,runId:string,stream:string):Promise<string>=>{
    if(!/^[a-zA-Z0-9_-]{1,100}$/.test(runId)||!['stdout','stderr','output','wcc'].includes(stream))
      throw new Error('Invalid code output');
    const run=await loadCodeRun(chatId,runId);
    if(!run||run.chatId!==chatId)throw new Error('Unknown code output');
    if(stream==='wcc'){
      const [stdout,stderr]=await Promise.all([
        readCodeStream(chatId,runId,'stdout'),readCodeStream(chatId,runId,'stderr'),
      ]);
      return wccOutputTranscript(run.code,stdout.toString('utf8'),stderr.toString('utf8'),run.exitCode,run.stdout.truncated,run.stderr.truncated);
    }
    if(stream!=='output')return (await readCodeStream(chatId,runId,stream as 'stdout'|'stderr')).toString('utf8');
    const streams=(['stdout','stderr'] as const).filter(s=>run[s].bytes>0);
    const chunks:Buffer[]=[Buffer.from(run.language.toUpperCase()+' '+streams.join(' + ')+' (run '+run.finishedAt+', exit '+run.exitCode+', cwd '+run.cwd+'):\nCommand:\n'+run.code+'\n')];
    for(const s of streams){
      chunks.push(Buffer.from('\n--- '+s+' ---\n'),await readCodeStream(chatId,runId,s));
      if(run[s].truncated)chunks.push(Buffer.from('\n[output truncated by capture limit]\n'));
    }
    chunks.push(Buffer.from('\nexit ['+run.exitCode+']\n'));
    return Buffer.concat(chunks).toString('utf8');
  };
  await runtime.context.exposeBinding('__chatgptCtlReadCodeOutputExact',async(source,runId:string,stream:string)=>{
    const chatId=normalizeUuid(source.page.url());
    if(!chatId||source.page.isClosed()||source.frame!==source.page.mainFrame()||new URL(source.page.url()).origin!==new URL(cfg.chatgpt.url).origin)
      throw new Error('Output unavailable');
    return codeOutputText(chatId,runId,stream);
  });
  await runtime.context.exposeBinding('__chatgptCtlCodeOutputStats',async(source,runId:string,stream:string)=>{
    const chatId=normalizeUuid(source.page.url());
    if(!chatId||source.page.isClosed()||source.frame!==source.page.mainFrame()||new URL(source.page.url()).origin!==new URL(cfg.chatgpt.url).origin)
      throw new Error('Output unavailable');
    const value=await codeOutputText(chatId,runId,stream);
    return {characters:value.length,lines:value?value.split(/\r\n|\n|\r/).length:0,words:(value.match(/\S+/g)||[]).length};
  });
  await runtime.context.exposeBinding("__chatgptCtlReadCodeOutputPreview", async (source, runId: string, stream: string) => {
    const chatId = normalizeUuid(source.page.url());
    if (!chatId || source.page.isClosed() || source.frame!==source.page.mainFrame() || new URL(source.page.url()).origin!==new URL(cfg.chatgpt.url).origin ||
        typeof runId !== "string" || (stream !== "stdout" && stream !== "stderr")) throw new Error("Output unavailable");
    // readCodeStream already scopes the query by chat UUID and run ID.
    return (await readCodeStream(chatId, runId, stream as "stdout" | "stderr", true)).toString("utf8");
  });
  await runtime.context.exposeBinding("__chatgptCtlSetCodeOutputSelection", async (source, runId: string, stream: string, checked: boolean) => {
    const chatId = normalizeUuid(source.page.url());
    const record = chatId && source.frame===source.page.mainFrame() && new URL(source.page.url()).origin===new URL(cfg.chatgpt.url).origin ? await loadCodeRun(chatId, runId) : undefined;
    if (!chatId || !record || record.chatId !== chatId ||
        (stream !== "stdout" && stream !== "stderr" && stream !== "both") || typeof checked !== "boolean")
      throw new Error("Invalid saved output selection");
    const patch = stream === "both" ? {includeStdout:checked,includeStderr:checked,manualStdout:true,manualStderr:true,state:"pending"} :
      stream === "stdout" ? {includeStdout:checked,manualStdout:true,state:"pending"} : {includeStderr:checked,manualStderr:true,state:"pending"};
    await sql`UPDATE chat_code_runs SET metadata=metadata || ${sql.json(postgresSafeJson(patch))} WHERE run_id=${runId} AND chat_id=${chatId}::uuid`;
  });
  // Browser and ctl sends share one pre-send bridge. The caller supplies only
  // run IDs and checkbox choices; local paths are never accepted from the UI.
  await runtime.context.exposeBinding("__chatgptCtlPrepareCodeOutputs", async (source, request: {
    pageUrl: string; draftOnly?: boolean; selection: { runId: string; stdout: boolean; stderr: boolean }[];
  }) => {
    const page = source.page;
    if (page.isClosed() || source.frame!==page.mainFrame() || new URL(page.url()).origin!==new URL(cfg.chatgpt.url).origin || request.pageUrl !== page.url()) throw new Error("Code output destination changed");
    const chatId = normalizeUuid(page.url());
    if (!chatId || !Array.isArray(request.selection) || request.selection.length > 30)
      throw new Error("Invalid code-output selection");
    const alwaysFiles = cfg.outputs?.always_attach_files ?? true;
    const desired = new Map<string,{run:SavedCodeRun;streams:("stdout"|"stderr")[]}>();
    const inline: string[] = [];
    const inlineDrive: Promise<DriveResult|null>[]=[];
    const runs = await Promise.all(request.selection.map(async selection => {
      if (!/^[a-zA-Z0-9_-]{1,100}$/.test(selection.runId)) throw new Error("Invalid run ID");
      const run = await loadCodeRun(chatId, selection.runId);
      if (!run || run.chatId !== chatId) throw new Error(`Unknown code output ${selection.runId}`);
      return {run,streams:(["stdout","stderr"] as const).filter(stream=>selection[stream]===true && run[stream].bytes>0)};
    }));
    for (const {run,streams} of runs) {
      if (!streams.length) continue;
      if (alwaysFiles || streams.reduce((n,k)=>n+run[k].bytes,0)>12000) {
        desired.set(`${run.runId}-${streams.length===2?"output":streams[0]}.txt`,{run,streams});
      } else if (!request.draftOnly) for(const stream of streams) {
        if(driveService)inlineDrive.push(shareRunOutput(run,stream).catch(()=>null));
        inline.push(`${run.language.toUpperCase()} ${stream} (run ${run.finishedAt}, exit ${run.exitCode}, cwd ${run.cwd}):\n${run.code}\n${(await readCodeStream(chatId,run.runId,stream)).toString("utf8").replace(/\x1b\[[0-9;]*m/g, "")}`);
      }
    }
    const assertRoute = () => {if(page.isClosed() || page.url() !== request.pageUrl) throw new Error("Code output destination changed");};
    const draftNames = async () => page.evaluate(() => {
      const editor = [...document.querySelectorAll<HTMLElement>('#prompt-textarea,[data-composer-markdown][contenteditable="true"]')].find(e=>e.getClientRects().length&&!e.closest('[inert],[data-app-shell-active-page="false"]'));
      const scope = editor?.closest('[data-chatgpt-composer],[data-codex-composer-root],form');
      return scope ? [...scope.querySelectorAll('button[aria-label^="Remove "]')].map(e=>(e.getAttribute('aria-label')||'').slice(7)) : [];
    });
    assertRoute();
    const canonical = (name:string) => name.replace(/\(\d+(?:-\d+)?\)(?=\.txt$)/, "");
    const existing = await draftNames();
    const retained = new Set<string>();
    const ownedRuns = new Map(runs.map(({run})=>[run.runId,run]));
    // Remove stale stream variants and duplicate native filenames, not user files.
    for (const name of existing) {
      const key=canonical(name);
      const match = /^(run_[a-zA-Z0-9_-]+)-(stdout|stderr|output)\.txt$/.exec(key);
      if (!match || (!ownedRuns.has(match[1]!) && !await loadCodeRun(chatId,match[1]!))) continue;
      if(desired.has(key)&&!retained.has(key)){retained.add(key);continue;}
      assertRoute();
      await page.evaluate((label)=>{
        const editor=[...document.querySelectorAll<HTMLElement>('#prompt-textarea,[data-composer-markdown][contenteditable="true"]')].find(e=>e.getClientRects().length&&!e.closest('[inert],[data-app-shell-active-page="false"]'));
        const scope=editor?.closest('[data-chatgpt-composer],[data-codex-composer-root],form');
        const button=[...(scope?.querySelectorAll<HTMLButtonElement>('button[aria-label^="Remove "]')||[])].find(e=>e.getAttribute('aria-label')===label);
        button?.click();
      },`Remove ${name}`);
    }
    if(driveService)for(const [name,{run,streams}] of desired){
      const variant=streams.length===2?"output":streams[0]!;
      registerDriveDraft(page,{name,key:"run:"+name,start:()=>shareRunOutput(run,variant)});
    }
    const missing = [...desired].filter(([name]) => !retained.has(name));
    if (missing.length) {
      const dir = await mkdtemp(path.join(os.tmpdir(),"ctl-output-"));
      if (page.isClosed()) { await rm(dir,{recursive:true,force:true}); throw new Error("Code output destination closed"); }
      outputSpoolDirs.add(dir);
      // Prepare in bounded parallel batches, then submit all paths in one input change.
      const files:string[]=[];
      for(let i=0;i<missing.length;i+=4) {
        files.push(...await Promise.all(missing.slice(i,i+4).map(async ([name,{run,streams}])=>{
          assertRoute();
          const file=path.join(dir,name);
          await writeFile(file,await codeOutputAttachment(run,streams),{mode:0o600});
          return file;
        })));
      }
      assertRoute();
      await attachComposerFiles(page,files,false);
      await page.waitForFunction((names)=>{
        const editor=[...document.querySelectorAll<HTMLElement>('#prompt-textarea,[data-composer-markdown][contenteditable="true"]')].find(e=>e.getClientRects().length&&!e.closest('[inert],[data-app-shell-active-page="false"]'));
        const scope=editor?.closest('[data-chatgpt-composer],[data-codex-composer-root],form');
        const labels=[...(scope?.querySelectorAll('button[aria-label^="Remove "]')||[])].map(e=>(e.getAttribute('aria-label')||'').slice(7).replace(/\(\d+(?:-\d+)?\)(?=\.txt$)/,""));
        return names.every(name=>labels.includes(name));
      },missing.map(([name])=>name),{timeout:45000});
    }
    if(inlineDrive.length){
      const links:DriveResult[]=[];let timer:ReturnType<typeof setTimeout>|undefined,done=false;
      await Promise.race([Promise.all(inlineDrive.map(job=>job.then(link=>{if(!done&&link)links.push(link);}).catch(()=>{}))),new Promise<void>(resolve=>{timer=setTimeout(resolve,driveSettings?.waitMs??45000);})]);
      done=true;if(timer)clearTimeout(timer);
      if(links.length)inline.push("Google Drive (temporary public read-only links):\n"+links.map(link=>"- "+link.name+": "+link.url).join("\n"));
    }
    assertRoute();
    return {text:inline.join("\n\n"),attachments:[...desired.keys()]};
  });

  await runtime.context.exposeBinding("__chatgptCtlConsumeCodeOutputs", async (source, request: {pageUrl:string;selection:{runId:string;stdout:boolean;stderr:boolean}[]}) => {
    const chatId=normalizeUuid(source.page.url());
    if (!chatId || source.frame!==source.page.mainFrame() || new URL(source.page.url()).origin!==new URL(cfg.chatgpt.url).origin || request.pageUrl!==source.page.url() || !Array.isArray(request.selection) || request.selection.length>30) throw new Error("Invalid output acknowledgement");
    await sql.begin(async tx => {
      for (const item of request.selection) {
        const patch={...(item.stdout===true?{includeStdout:false,manualStdout:false}:{}),...(item.stderr===true?{includeStderr:false,manualStderr:false}:{}),state:"prepared"};
        await tx`UPDATE chat_code_runs SET metadata=metadata || ${tx.json(patch)} WHERE chat_id=${chatId}::uuid AND run_id=${item.runId}`;
      }
    });
  });

  // The SQL selector and both runners use the same validated execution target (hook or home).
  const queueWccSql = createWccConnectionQueue();
  const invokeWccConnection = async (cwd:string,nix:boolean|undefined,args:string[],signal?:AbortSignal) => {
    if(signal?.aborted)throw new Error("SQL connection operation cancelled");
    const command=["wcc","connection",...args];
    const isolated=process.platform==="linux";
    const argv=nix?["nix","develop",cwd,"-c",...command]:command;
    const context=`cwd=${cwd} nix=${!!nix}`;
    const started=Date.now();
    log.debug(`[sql-connections] spawn ${context} argv=${JSON.stringify(argv)}`);
    const proc=Bun.spawn(isolated?["setsid",...argv]:argv,{cwd,stdin:"ignore",stdout:"pipe",stderr:"pipe"});
    let expired=false;
    const stop=()=>{try{if(isolated)process.kill(-proc.pid,"SIGKILL");else proc.kill("SIGKILL");}catch{try{proc.kill("SIGKILL");}catch{}}};
    const timer=setTimeout(()=>{expired=true;stop();},45000);
    signal?.addEventListener("abort",stop,{once:true});if(signal?.aborted)stop();
    try{
      const [out,err,code]=await Promise.all([new Response(proc.stdout).text(),new Response(proc.stderr).text(),proc.exited]);
      log.debug(`[sql-connections] result ${context} exit=${code} elapsed_ms=${Date.now()-started} timeout=${expired} stdout=${JSON.stringify(out.slice(0,4000))} stderr=${JSON.stringify(err.slice(0,4000))}`);
      if(expired)throw new Error(`wcc connection ${args[0]} timed out`);
      if(signal?.aborted)throw new Error("SQL connection operation cancelled");
      if(code!==0)throw new Error(`wcc connection ${args[0]} failed (exit ${code}); check wcc version and hook environment`);
      return out;
    }finally{clearTimeout(timer);signal?.removeEventListener("abort",stop);}
  };
  // Discovery always uses the watcher host PATH, not the hook build shell.
  const listWccConnections = async (cwd:string,signal?:AbortSignal) => {
    const result=parseWccConnections(await invokeWccConnection(cwd,false,["list","--json"],signal));
    log.debug(`[sql-connections] parsed folder=${result.folder} expected=${cwd} count=${result.connections.length}`);
    if(!path.isAbsolute(result.folder)||await realpath(result.folder)!==await realpath(cwd))throw new Error("wcc returned a connection list for a different folder");
    return result;
  };
  await runtime.context.exposeBinding("__chatgptCtlSqlConnections", async (source, request: {pageUrl:string;selection?:WccConnection}) => {
    const page=source.page, chatId=normalizeUuid(page.url());
    log.debug(`[sql-connections] request chat=${chatId??"unknown"} operation=${request?.selection===undefined?"list":"set"} main_frame=${source.frame===page.mainFrame()} route_matches=${request?.pageUrl===page.url()}`);
    try {
    if(!chatId||page.isClosed()||source.frame!==page.mainFrame()||!page.url().startsWith("https://chatgpt.com/")||request?.pageUrl!==page.url())throw new Error("SQL connections require an active conversation");
    const target=await resolveExecutionTarget(chatId);
    const {cwd,nix,projectDir}=target;
    log.debug(`[sql-connections] target=${target.source} chat=${chatId} project=${projectDir} cwd=${cwd} hook_nix=${!!nix} discovery_nix=false`);
    if(page.isClosed()||page.url()!==request.pageUrl)throw new Error("Conversation changed");
    if(request.selection===undefined)return await listWccConnections(cwd);
    return await queueWccSql(async()=>{
      if(page.isClosed()||page.url()!==request.pageUrl)throw new Error("Conversation changed");
      const latest=await resolveExecutionTarget(chatId);
      if(latest.cwd!==cwd||latest.nix!==nix)throw new Error("Execution directory changed; refresh the SQL connection selector");
      const choice=wccConnectionChoice(await listWccConnections(cwd),request.selection);
      if(page.isClosed()||page.url()!==request.pageUrl)throw new Error("Conversation changed");
      await invokeWccConnection(cwd,nix,["set",choice.user,choice.database]);
      const result=await listWccConnections(cwd);
      if(result.connections[0]?.user!==choice.user||result.connections[0]?.database!==choice.database)throw new Error("wcc did not confirm the selected connection as most recently used; refresh and try again");
      return result;
    });
    } catch(error) {
      log.warn(`[sql-connections] request failed chat=${chatId??"unknown"}: ${formatError(error)}`);
      throw error;
    }
  });

  // UI execution is explicitly triggered by clicking a Run button. Never
  // execute assistant-supplied code merely because it was rendered or scraped.
  await runtime.context.exposeBinding("__chatgptCtlRunCodeBlock", async (source, request: {
    language: "bash" | "sql" | "python"; code: string; pageUrl: string; runId: string; blockKey?: string; session?: boolean; sqlConnection?: WccConnection; sqlFolder?: string;
  }) => {
    const page = source.page;
    const chatId = normalizeUuid(page.url());
    if (!chatId || page.isClosed() || source.frame!==page.mainFrame() || !page.url().startsWith("https://chatgpt.com/") ||
        request.pageUrl !== page.url()) throw new Error("Code execution requires an active ChatGPT conversation");
    if (!["bash", "sql", "python"].includes(request.language)) throw new Error("Unsupported code language");
    if (!/^[a-zA-Z0-9_-]{1,100}$/.test(request.runId)) throw new Error("Invalid code-run identifier");
    if (typeof request.code !== "string" || !request.code.trim() || request.code.length > 200_000)
      throw new Error("Empty or excessively large code block");
    if(request.language==="sql"&&(!request.sqlConnection||typeof request.sqlFolder!=="string"))throw new Error("Select a saved wcc connection before running SQL");
    if(codeStops.has(request.runId))throw new Error("Duplicate code-run identifier");
    const abort=new AbortController();
    const runState={chatId,page,abort,queuedMs:Date.now(),startedMs:0,reason:request.session?"Shell initializing":"Preparing execution",session:!!request.session};
    codeStops.set(request.runId,runState);
    try {
    const selectedShell = request.session ? await ensureShell(chatId) : undefined;
    if(abort.signal.aborted)throw new Error("Execution cancelled before start");
    if(request.session) shellManualStops.delete(page);
    runState.reason=request.session?"Waiting for preceding shell command":"Preparing execution";
    const executeUnlocked = async () => {
    if(abort.signal.aborted)throw new Error("Queued execution cancelled");
    if(page.isClosed()||page.url()!==request.pageUrl)throw new Error("Conversation changed before queued execution");
    const target=await resolveExecutionTarget(chatId);
    let cwd=target.cwd;
    const useNixFlake=target.nix;
    if(selectedShell&&!shellMatchesExecutionTarget(selectedShell,target))
      throw new Error("Execution directory changed while queued; start a new shell");
    const execution = codeExecution(request.language, request.code);
    let choice:WccConnection|undefined;
    if(request.language==="sql"){
      const listed=await listWccConnections(cwd,abort.signal);
      if(request.sqlFolder!==listed.folder)throw new Error("Execution SQL folder changed; refresh the connection selector");
      choice=wccConnectionChoice(listed,request.sqlConnection);
    }
    const command = choice?wccSqlCommand(choice):["wcc", "-t", execution.language, "-o", "--stream"];
    const args = useNixFlake ? ["nix", "develop", cwd, "-c", ...command] : command;
    log.info(`[code-runner] START chat=${chatId} lang=${request.language} target=${target.source} cwd=${cwd} nix_flake=${useNixFlake} bytes=${Buffer.byteLength(request.code)}`);
    if (typeof request.blockKey !== "string" || request.blockKey.length > 512 || !request.blockKey) throw new Error("Invalid block key");
    if (activeCodeRunIds.has(request.runId) || await loadCodeRun(chatId, request.runId)) throw new Error("Duplicate code-run identifier");
    if(abort.signal.aborted)throw new Error("Execution cancelled before start");
    if(page.isClosed()||page.url()!==request.pageUrl)throw new Error("Conversation changed before execution");
    activeCodeRunIds.add(request.runId);
    let startedAt = new Date().toISOString();
    runState.startedMs=Date.parse(startedAt);runState.reason="";
    void page.evaluate(({id,at})=>(window as any).__ctlCodeExecutionStarted?.(id,at),{id:request.runId,at:Date.parse(startedAt)}).catch(()=>undefined);

    const isolated = process.platform === "linux";
    const proc = request.session ? null : Bun.spawn(isolated ? ["setsid", ...args] : args, {
      cwd, stdin: "pipe", stdout: "pipe", stderr: "pipe",
      env: { ...process.env, FORCE_COLOR: "1", CLICOLOR_FORCE: "1" },
    });
    let killTimer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => {if(proc){stopHookProcess(proc);killTimer=setTimeout(()=>{try{if(isolated)process.kill(-proc.pid,"SIGKILL");else proc.kill("SIGKILL");}catch{}},2000);}else selectedShell?.close();};
    abort.signal.addEventListener("abort", stop, { once: true });
    // Deliver chunks to the exact browser block that initiated execution.
    // An ordinary terminal may suppress colors when pipes are used; FORCE_COLOR
    // requests color, while the browser renderer interprets emitted SGR codes.
    const emit = async (stream: "stdout" | "stderr", chunk: string) => {
      if (page.isClosed() || page.url() !== request.pageUrl) return;
      await page.evaluate(({ id, stream, chunk }) => {
        const callback = (window as any).__chatgptCtlCodeRunnerChunk;
        if (typeof callback === "function") callback(id, stream, chunk);
      }, { id: request.runId, stream, chunk }).catch(() => undefined);
    };
    const displayLimit = 160_000;
    const streamLimit = 64 * 1024 * 1024;
    const drain = async (reader: ReadableStream<Uint8Array> | null, stream: "stdout" | "stderr", live = true): Promise<CodeStreamRecord> => {
      const chunks: Buffer[] = [];
      let bytes = 0;
      let captured = 0;
      let truncated = false;
      const decoder = new TextDecoder();
      const record = async (data: Uint8Array) => {
        if (!data.length) return;
        const allowed = Math.max(0, streamLimit - bytes);
        if (allowed > 0) {
          const portion = data.subarray(0, allowed);
          chunks.push(Buffer.from(portion));
          bytes += portion.byteLength;
          const remaining = Math.max(0, displayLimit - captured);
          if (remaining > 0) {
            const displayed = decoder.decode(portion.subarray(0, remaining), { stream: true });
            captured += portion.subarray(0, remaining).byteLength;
            if (displayed && live) await emit(stream, displayed);
          }
        }
        if (data.length > allowed && !truncated) {
          truncated = true;
          chunks.push(Buffer.from(`\n[${stream} truncated at ${streamLimit} bytes]\n`));
          await emit(stream, `\n[${stream} truncated at ${streamLimit} bytes]\n`);
        }
      };
      try {
        if (reader) for await (const chunk of reader) await record(chunk);
        const tail = decoder.decode();
        if (tail && live) await emit(stream, tail);
      } catch (error) { log.warn(`[code-runner] drain ${stream}: ${formatError(error)}`); }
      return { data: Buffer.concat(chunks), bytes, captured, truncated };
    };
    try {
      let out: CodeStreamRecord, err: CodeStreamRecord, code: number;
      if(request.session){
        const shell=selectedShell;
        if(!shell?.alive)throw new Error("Persistent shell is not active");
        const decoders={stdout:new TextDecoder(),stderr:new TextDecoder()};
        const result=await shell.run(execution.language==="sql" ? "(cd -- " + "'" + cwd.replaceAll("'", "'\\''") + "'" + " && \n" + sqlSessionCommand(command, execution.source, `CTL_SQL_${request.runId.replaceAll("-", "_")}`) + ")\n" : execution.source, abort.signal, async (name: "stdout" | "stderr", chunk: Uint8Array)=>{const value=decoders[name].decode(chunk,{stream:true});if(value)await emit(name,value);});
        for(const name of ["stdout","stderr"] as const){const tail=decoders[name].decode();if(tail)await emit(name,tail);}
        if(execution.language!=="sql")cwd=result.cwd;startedAt=result.startedAt;
        const stream=(data:Uint8Array)=>new ReadableStream<Uint8Array>({start(controller){controller.enqueue(data);controller.close();}});
        [out,err]=await Promise.all([drain(stream(result.stdout),"stdout",false),drain(stream(result.stderr),"stderr",false)]);code=result.code;
      }else{
        if(!proc)throw new Error("Runner unavailable");
        const stdout=drain(proc.stdout,"stdout"), stderr=drain(proc.stderr,"stderr");
        const write=(async()=>{try{await proc.stdin.write(execution.source);}catch(error){log.warn(`[code-runner] stdin: ${formatError(error)}`);}finally{proc.stdin.end();}})();
        [out,err]=await Promise.all([stdout,stderr,write]).then(values=>[values[0],values[1]]);code=await proc.exited;
      }
      // Commit the new run and clear the previous automatic selections together.
      const finishedAt = new Date().toISOString();
      const {data: outData, ...outMeta} = out;
      const {data: errData, ...errMeta} = err;
      const metadata = {runId:request.runId,chatId,blockKey:request.blockKey,language:request.language,cwd,
        code:request.code,exitCode:code,stdout:outMeta,stderr:errMeta,includeStdout:true,includeStderr:true,
        startedAt,finishedAt,queuedAt:new Date(runState.queuedMs).toISOString(),state:"pending",session:!!request.session,timedOut:false,cancelled:abort.signal.aborted};
      await sql.begin(async tx => {
        await tx`SELECT pg_advisory_xact_lock(hashtextextended(${chatId + ':' + request.blockKey},0))`;
        await tx`UPDATE chat_code_runs SET metadata=metadata || jsonb_build_object(
          'includeStdout', CASE WHEN COALESCE((metadata->>'manualStdout')::boolean,false) THEN COALESCE((metadata->>'includeStdout')::boolean,false) ELSE false END,
          'includeStderr', CASE WHEN COALESCE((metadata->>'manualStderr')::boolean,false) THEN COALESCE((metadata->>'includeStderr')::boolean,false) ELSE false END)
          WHERE chat_id=${chatId}::uuid AND (block_key=${request.blockKey} OR (block_key IS NULL AND metadata->>'language'=${request.language} AND metadata->>'code'=${request.code}))`;
        await tx`INSERT INTO chat_code_runs(run_id,chat_id,block_key,finished_at,metadata,stdout,stderr)
          VALUES(${request.runId},${chatId}::uuid,${request.blockKey},${finishedAt}::timestamptz,${tx.json(postgresSafeJson(metadata))},${outData!},${errData!})`;
      });
      if(driveService){
        const nonempty=(["stdout","stderr"] as const).filter(stream=>metadata[stream].bytes>0);
        const variant=nonempty.length===1?nonempty[0]!:"output";
        void loadCodeRun(chatId,request.runId).then(run=>run?shareRunOutput(run,variant):undefined).then(link=>{
          if(link&&!page.isClosed()&&page.url()===request.pageUrl)void page.evaluate(({runId,link})=>(window as any).__ctlCodeDriveLink?.(runId,link),{runId:request.runId,link}).catch(()=>{});
        }).catch(()=>{});
      }
      if (!abort.signal.aborted) playNotification(code === 0 ? "code_complete" : "code_failed");
      log.info(`[code-runner] FINISHED chat=${chatId} lang=${request.language} exit=${code} stdout_bytes=${out.bytes} stderr_bytes=${err.bytes}`);
      return { exit_code: code, cancelled:abort.signal.aborted, cwd, nix_flake: selectedShell?.nix ?? useNixFlake, streams: {stdout: {bytes:out.bytes,truncated:out.truncated},stderr:{bytes:err.bytes,truncated:err.truncated}} };
    } finally {
      activeCodeRunIds.delete(request.runId);
      if(killTimer)clearTimeout(killTimer);
      abort.signal.removeEventListener("abort", stop);

    }
    };
    const execute=()=>{
      if(request.language!=="sql")return executeUnlocked();
      runState.reason="Waiting for wcc SQL connection";
      void page.evaluate(({id,reason})=>(window as any).__ctlCodeWaiting?.(id,reason),{id:request.runId,reason:runState.reason}).catch(()=>{});
      return queueWccSql(executeUnlocked,abort.signal);
    };
    if(!selectedShell)return await execute();
    const shell=selectedShell;
    shellCounts.set(shell,(shellCounts.get(shell)??0)+1);
    let entered=false;
    const task=(shellQueues.get(shell)??Promise.resolve()).then(async()=>{
      if(abort.signal.aborted)throw new Error("Queued execution cancelled");
      runState.reason="Checking hook readiness";
      await waitShellReady(page,chatId,request.pageUrl,shell,abort.signal,request.runId);
      if(abort.signal.aborted)throw new Error("Queued execution cancelled");
      entered=true;
      if(!shell.alive)throw new Error("Persistent shell closed before queued execution");
      if(page.isClosed()||page.url()!==request.pageUrl)throw new Error("Conversation changed before queued execution");
      return execute();
    });
    shellQueues.set(shell,task.catch(()=>{}));
    // Cancel a waiting request immediately without disturbing its predecessors.
    let rejectWaiting!: (error:Error)=>void;
    const waiting=new Promise<never>((_,reject)=>{rejectWaiting=reject;});
    const cancelWaiting=()=>{if(!entered)rejectWaiting(new Error("Queued execution cancelled"));};
    abort.signal.addEventListener("abort",cancelWaiting,{once:true});
    if(abort.signal.aborted)cancelWaiting();
    try{return await Promise.race([task,waiting]);}finally{abort.signal.removeEventListener("abort",cancelWaiting);shellCounts.set(shell,Math.max(0,(shellCounts.get(shell)??1)-1));}
    } finally {codeStops.delete(request.runId);activeCodeRunIds.delete(request.runId);}
  });
  const navigation = {...normalizedNavigation(cfg.appearance?.navigation, cfg.snapshots?.hotkey), origin:new URL(cfg.chatgpt.url).origin};
  await runtime.context.exposeBinding("__ctlNavigationMessages", async (source, requested: string) => {
    const page = source.page;
    if (source.frame !== page.mainFrame() || page.isClosed() || new URL(page.url()).origin !== new URL(cfg.chatgpt.url).origin) return [];
    const chatId = new URL(page.url()).pathname.match(/\/(?:c|local)\/([0-9a-f-]{36})(?:\/|$)/i)?.[1]?.toLowerCase();
    if (!chatId || chatId !== requested) return [];
    const rows = await sql`SELECT id::text AS id, role, left(content,1200) AS text, created_at, first_seen_at, completed_at FROM messages WHERE chat_id=${chatId}::uuid AND role IN ('user','assistant') ORDER BY sequence,first_seen_at,id`;
    const prs = await sql`SELECT message_id,question_id,url,state FROM chat_pull_requests WHERE chat_id=${chatId}`;
    const files = await sql`SELECT message_id, label, role, user_excerpt FROM chatgpt_watcher_files WHERE chat_id=${chatId}::uuid ORDER BY position,id`;
    const filesByMessage = new Map<string, {label:string; role:string}[]>();
    for (const f of files) { if (!f.message_id) continue; const list=filesByMessage.get(f.message_id) ?? []; if (!list.some(x=>x.label===f.label && x.role===f.role)) list.push({label:f.label,role:f.role}); filesByMessage.set(f.message_id,list); }
    const progress=hookProgressByChat.get(chatId);
    const userByExcerpt=new Map<string,string|null>();
    for(const row of rows){if(row.role!=='user')continue;const excerpt=String(row.text).replace(/\s+/g,' ').slice(0,180);userByExcerpt.set(excerpt,userByExcerpt.has(excerpt)?null:row.id);}
    const ownerByAssistant=new Map<string,string>();
    for(const f of files){if(f.role!=='assistant'||!f.message_id||!f.user_excerpt)continue;const owner=userByExcerpt.get(f.user_excerpt);if(owner)ownerByAssistant.set(f.message_id,owner);}
    const questions: {id:string;text:string;time:unknown;answerMs:number|null;files:{label:string;role:string}[];hookStatus?:string;prs?:{url:string;state:string}[]}[]=[];
    let question: typeof questions[number] | undefined;
    for (const row of rows) {
      if (row.role==='user') { question={id:row.id,text:row.text,time:row.created_at,answerMs:null,files:[...(filesByMessage.get(row.id)??[])]}; questions.push(question); }
    }
    const questionById=new Map(questions.map(q=>[q.id,q]));
    let previousQuestion: typeof questions[number] | undefined;
    for(const row of rows){
      if(row.role==='user'){previousQuestion=questionById.get(row.id);continue;}
      const links=prs.filter(pr=>pr.message_id===row.id);
      const ownerId=links[0]?.question_id ?? ownerByAssistant.get(row.id);
      const owner=ownerId?questionById.get(ownerId):previousQuestion;
      if(!owner)continue;
      for(const pr of links) (owner.prs??=[]).push({url:pr.url,state:pr.state});
      owner.files.push(...(filesByMessage.get(row.id)??[]));
      if(row.completed_at && row.first_seen_at && +new Date(row.completed_at)>+new Date(row.first_seen_at)) owner.answerMs=+new Date(row.completed_at)-+new Date(row.first_seen_at);
      if(progress && progress.assistant_id===row.id && (!progress.pr || links.some(p=>p.url===progress.pr))) owner.hookStatus=progress.status;
      else if(links.length) owner.hookStatus=links.some(p=>p.state==="MERGED") ? "completed" : undefined;
    }
    return questions;
  });
  await runtime.context.addInitScript(installChatNavigation, navigation);
  const uiTheme = normalizedChatTheme(cfg.appearance);
  const headerTheme = {...uiTheme.hook, animate:cfg.favicon?.animate ?? true, interval_ms:cfg.favicon?.interval_ms ?? 200};
  const codeTheme = {...uiTheme.code, font_family:uiTheme.font_family, always_attach_files:cfg.outputs?.always_attach_files ?? true, prepare_on_selection:cfg.outputs?.prepare_on_selection ?? true, open_previews:cfg.outputs?.open_previews ?? false,drive_share_enabled:!!driveService,drive_share_max_bytes:driveSettings?.maxBytes??0,drive_share_wait_ms:driveSettings?.waitMs??45000};
  let monacoScript: string | undefined;
  // JSON attachments use Monaco even if code-block rendering is disabled.
  {
    try { monacoScript = await monacoBrowserScript(); await runtime.context.addInitScript({content:monacoScript}); log.info(`[monaco] local browser bundle ready (${monacoScript.length} characters)`); }
    catch (error) {
      const message = String(error);
      log.warn(`[monaco] unavailable; using native code view: ${message}. Run bun install in the watcher project directory.`);
      monacoScript = `window.__ctlMonacoFailed=true;window.__ctlMonacoError=${JSON.stringify(message)};`;
      await runtime.context.addInitScript({content:monacoScript});
    }
  }
  await runtime.context.addInitScript(installCodeRunnerButtons, codeTheme);
  await runtime.context.addInitScript(installComposerResize, new URL(cfg.chatgpt.url).origin);
  await runtime.context.addInitScript(installBrowserHookHeader, headerTheme);
  const appearanceCss = chatThemeCss(cfg.appearance);
  if (appearanceCss) await runtime.context.addInitScript(installChatTheme, appearanceCss);

  const installListeners = (shortcut: { enabled: boolean; key: string; ctrl: boolean; alt: boolean; shift: boolean; meta: boolean }) => {
    const notify = () => {
      // A background tab's focus handler must not steal virtual focus.
      if (document.visibilityState !== "visible" || !document.hasFocus()) return;
      const callback = (window as any).__chatgptCtlPageFocused;
      if (typeof callback === "function") void callback();
    };
    // Run once per document, including pages restored after navigation.
    const key = "__chatgptCtlFocusListenersInstalled";
    if ((window as any)[key]) return;
    (window as any)[key] = true;
    if (shortcut.enabled) {
      window.addEventListener("keydown", (event: KeyboardEvent) => {
        if (event.repeat || event.isComposing || document.visibilityState !== "visible" || !document.hasFocus()) return;
        if (event.key.toLowerCase() !== shortcut.key || event.ctrlKey !== shortcut.ctrl ||
            event.altKey !== shortcut.alt || event.shiftKey !== shortcut.shift || event.metaKey !== shortcut.meta) return;
        event.preventDefault();
        event.stopImmediatePropagation();
        const callback = (window as any).__chatgptWatcherSaveHtmlSnapshot;
        if (typeof callback === "function") void callback();
      }, true);
    }
    window.addEventListener("focus", notify);
    document.addEventListener("visibilitychange", notify);
    window.addEventListener("pageshow", notify);
    document.addEventListener("focusin", notify);
  };
  const shortcutOptions = {
    enabled: hotkeyEnabled,
    key: hotkeyKey,
    ctrl: keys.includes("ctrl") || keys.includes("control"),
    alt: keys.includes("alt"),
    shift: keys.includes("shift"),
    meta: keys.includes("meta") || keys.includes("cmd"),
  };
  await runtime.context.addInitScript(installListeners, shortcutOptions);

  const attachPage = (page: Page) => {
    page.on("console", message => { if (message.text().includes("[chatgpt-ctl] Monaco")) log.warn(`[monaco] ${message.text()}`); });
    void page.evaluate(installChatNavigation, navigation).catch(() => undefined);
    void page.evaluate(installListeners, shortcutOptions).catch(() => undefined);
    if (monacoScript) void page.evaluate(monacoScript).catch(error=>log.debug(`[monaco] ${String(error)}`));
    void page.evaluate(installCodeRunnerButtons, codeTheme).catch(() => undefined);
    void page.evaluate(installComposerResize, new URL(cfg.chatgpt.url).origin).catch(() => undefined);
    void page.evaluate(installBrowserHookHeader, headerTheme).catch(() => undefined);
    if (appearanceCss) void page.evaluate(installChatTheme, appearanceCss).catch(() => undefined);
    const markWhenActuallyFocused = async () => {
      const focused = await page.evaluate(() =>
        document.visibilityState === "visible" && document.hasFocus()
      ).catch(() => false);
      if (!focus.restoring && focused && !page.isClosed() && normalizeUuid(page.url()) &&
          (focus.page !== page || focus.runtime !== runtime)) {
        setVirtualFocus(focus, runtime, page, "manual");
      }
    };
    page.on("domcontentloaded", () => {
      void markWhenActuallyFocused();
      focus.onChange?.("domcontentloaded");
    });
    page.on("framenavigated", (frame) => {
      if (frame === page.mainFrame()) {
        void markWhenActuallyFocused();
        focus.onChange?.("main-frame-navigation");
      }
    });
    // Keep the browser's title-bar hook summary synchronized with /hook/status.
    // There is one bounded polling task per page; it stops when that page closes.
    let hookHeaderBusy = false;
    const refreshBrowserHookHeader = async () => {
      if (page.isClosed() || hookHeaderBusy) return;
      const chatId = page.url().match(/\/(?:c|local)\/([0-9a-f-]{36})(?:[/?#]|$)/i)?.[1]?.toLowerCase() ?? null;
      if (new URL(page.url()).origin !== new URL(cfg.chatgpt.url).origin) return;
      hookHeaderBusy = true;
      try {
        await page.evaluate(installBrowserHookHeader, headerTheme);
        if (chatId) {
          const native = await page.locator('[data-app-shell-header-toolbar] .px-conversation-title-inline:visible').last().textContent({timeout:500}).catch(()=>null);
          if (native?.trim() && normalizeUuid(page.url()) === chatId) await sql`UPDATE chats SET title=${native.trim()},title_override=NULL WHERE id=${chatId}::uuid AND (title IS DISTINCT FROM ${native.trim()} OR title_override IS NOT NULL)`;
        }
        if (!chatId) return;
        try { await observeAnswerGeneration(sql, page, chatId); }
        catch (error) { if (!page.isClosed()) log.debug(`[answer-generation] ${String(error)}`); }
        if (page.isClosed() || normalizeUuid(page.url()) !== chatId) return;
        const response = await fetch(`http://${CONTROL_HOST}:${CONTROL_PORT}/hook/status?chat_id=${chatId}`);
        if (!response.ok) return;
        const data = await response.json();
        if (page.isClosed() || normalizeUuid(page.url()) !== chatId) return;
        // The shell can be replaced during navigation; re-establish the bridge
        // before delivering status rather than silently dropping the update.
        await page.evaluate(installBrowserHookHeader, headerTheme);
        await page.evaluate(({ chatId, data }) => {
          const update = (window as any).__chatgptCtlHookHeaderUpdate;
          if (typeof update === "function") update(chatId, data);
        }, { chatId, data });
      } catch (error) { log.debug(`[hook-header] ${String(error)}`); }
      finally { hookHeaderBusy = false; }
    };
    const headerPoll = setInterval(() => { void refreshBrowserHookHeader(); }, 2000);
    void refreshBrowserHookHeader();
    page.on("close", () => {
      clearInterval(headerPoll);
      if (focus.page === page) {
        focus.page = undefined;
        focus.runtime = undefined;
      }
      focus.onChange?.("page-close");
    });
  };

  runtime.context.on("page", (page) => {
    attachPage(page);
    focus.onChange?.("page-created");
  });
  for (const page of runtime.context.pages()) attachPage(page);
}

type ProjectChat = { id: string; title: string; order: number };
const projectSlugPattern = /^g-p-[a-z0-9]+$/i;
const projectFromUrl = (url: string): string | null => url.match(/\/g\/(g-p-[a-z0-9]+)(?:\/|$)/i)?.[1] ?? null;

async function projectForBrowser(sql: Sql, browserName: string): Promise<string | null> {
  const rows = await sql`SELECT default_project FROM chatgpt_watcher_browsers WHERE name=${browserName}`;
  return rows[0]?.default_project ? String(rows[0].default_project) : null;
}

// Project selection is restricted to genuine ChatGPT /g/ links. A title is
// resolved through the currently rendered project links, not URL guesswork.
async function resolveProject(page: Page, selector: string): Promise<{id:string; name:string}> {
  const candidate = selector.trim();
  const fromUrl = projectFromUrl(candidate);
  const slug = projectSlugPattern.test(candidate) ? candidate : fromUrl;
  const links = await page.locator('a[href*="/g/g-p-"][href$="/project"]').evaluateAll(nodes =>
    nodes.filter(node => (node as HTMLElement).getClientRects().length > 0).map(node => ({
      href: (node as HTMLAnchorElement).getAttribute('href') || '',
      name: (node.textContent || '').trim(),
    }))
  );
  const match = links.find(link => projectFromUrl(link.href) === slug) ||
    links.find(link => link.name.toLowerCase() === candidate.toLowerCase());
  if (match) return {id: projectFromUrl(match.href)!, name: match.name || candidate};
  if (slug) return {id: slug, name: candidate};
  throw new Error(`Project '${selector}' not found in visible project links. Open that project in ChatGPT first, or supply its /g/.../project URL.`);
}

async function enumerateProjectChats(page: Page, projectId: string, baseUrl: string): Promise<ProjectChat[]> {
  const route = `/g/${projectId}/project`;
  await page.goto(new URL(route, baseUrl).toString(), {waitUntil:'domcontentloaded', timeout:45000});

  // Project pages use a separate sidebar state for each tab. Do not mistake a
  // collapsed sidebar, or a not-yet-hydrated list, for the end of pagination.
  const listSelector = '[role="list"][aria-label^="Chats in "]';
  const list = page.locator(`${listSelector}:visible`).first();
  if (!await list.isVisible().catch(() => false)) {
    const sidebarTrigger = page.locator('[data-app-shell-sidebar-trigger][aria-expanded="false"]:visible').first();
    if (await sidebarTrigger.count()) await sidebarTrigger.click();
  }
  await list.waitFor({state:'visible',timeout:30000});
  const chatSelector = `a[href*="/g/${projectId}/c/"]`;
  const showMoreSelector = '[role="listitem"] button';
  await list.locator(`${chatSelector}, ${showMoreSelector}`).first()
    .waitFor({state:'attached',timeout:20000});

  let clicks = 0;
  let previousCount = await list.locator(chatSelector).count();
  log.info(`[rescan-all] inventory BEGIN project=${projectId} initial_chats=${previousCount}`);
  if (!previousCount) throw new Error(`Project ${projectId} displayed zero chats; refusing to mark inventory complete`);

  for (let step = 0; step < 2000; step++) {
    // Use the project list ONLY: messages and unrelated sidebar sections also
    // have buttons titled "Show more".
    const more = list.locator(showMoreSelector).filter({hasText:/^\s*Show more\s*$/i}).first();
    if (!await more.count()) {
      // Allow time for asynchronous pagination to settle. Recheck the same
      // project list before certifying that there are no more pages.
      // Allow the sidebar to populate its lazily loaded footer before
      // deciding pagination has ended. The project list can initially
      // render only five chats while its Show more control hydrates.
      await list.evaluate(el => {
        const scroll = el.closest('[data-app-action-sidebar-scroll]');
        if (scroll) scroll.scrollTop = scroll.scrollHeight;
      }).catch(() => {});
      await page.waitForTimeout(1500);
      if (!await more.count()) {
        log.info(`[rescan-all] inventory COMPLETE project=${projectId} chats=${previousCount} show_more_clicks=${clicks} pagination_exhausted=true`);
        break;
      }
    }
    if (!await more.isVisible()) {
      // A present but hidden pagination button means the inventory is NOT
      // complete. Opening the sidebar may be needed in a newly created tab.
      const trigger = page.locator('[data-app-shell-sidebar-trigger][aria-expanded="false"]:visible').first();
      if (await trigger.count()) await trigger.click();
      await more.scrollIntoViewIfNeeded().catch(() => {});
      if (!await more.isVisible()) throw new Error(`Project ${projectId}: Show more exists but is hidden; inventory incomplete`);
    }
    await more.scrollIntoViewIfNeeded();
    log.info(`[rescan-all] inventory click Show more project=${projectId} click=${clicks+1} chats_before=${previousCount}`);
    await more.click({timeout:15000});
    clicks++;
    // Explicitly wait for MORE entries, not simply for a fixed delay.
    const deadline = Date.now() + 15000;
    let count = previousCount;
    while (Date.now() < deadline) {
      count = await list.locator(chatSelector).count();
      if (count > previousCount) break;
      await page.waitForTimeout(200);
    }
    if (count <= previousCount) {
      throw new Error(`Project ${projectId}: Show more click ${clicks} added no chats after 15s (still ${count}); inventory incomplete`);
    }
    log.info(`[rescan-all] inventory expanded project=${projectId} click=${clicks} chats=${count}`);
    previousCount = count;
    if (step === 1999) throw new Error(`Project ${projectId}: exceeded 2000 Show more clicks; inventory incomplete`);
  }
  const rows = await list.locator(chatSelector).evaluateAll(anchors => anchors.map(a => ({
    url:(a as HTMLAnchorElement).getAttribute('href')||'', title:(a.getAttribute('aria-label')||a.textContent||'').trim()
  })));
  const result: ProjectChat[] = [];
  const ids = new Set<string>();
  for (const row of rows) {
    const id = row.url.match(/\/(?:c|local)\/([0-9a-f-]{36})(?:\/|$)/i)?.[1];
    if (!id || ids.has(id)) continue;
    ids.add(id);
    result.push({id,title:row.title,order:result.length});
  }
  if (result.length !== rows.length) throw new Error(`Project ${projectId}: ${rows.length} links but only ${result.length} distinct chat IDs; inventory incomplete`);
  return result;
}

function startControlServer(
  runtimes: BrowserRuntime[],
  focus: VirtualFocus,
  cfg: Config,
  configPath: string,
  sql: Sql,
  ensureRuntimeForChat: (chatId: string) => Promise<BrowserRuntime>,
  sendGate: { activeHooks: Set<string>; pendingZips: Map<string, unknown>; checkedAssistants: Map<string, string>; runningHooks: Map<string, RunningHook>; pendingHookMessages: Map<string, Map<string, number>>; streamRetries: ReturnType<typeof createStreamRetryTracker> },
) {
  const chooseDefaultRuntime = () => runtimes.find((runtime) => runtime.name === "default") ?? runtimes[0];
  const makePage = async (runtime: BrowserRuntime): Promise<Page> => {
    const page = await runtime.context.newPage();
    configurePage(page, cfg);
    attachNetworkDebug(page, cfg);
    runtime.activePage = page;
    return page;
  };
  const newChatTarget = async (runtime: BrowserRuntime): Promise<string> => {
    const project = await projectForBrowser(sql,runtime.name);
    return new URL(project ? `/g/${project}/project` : '/', cfg.chatgpt.url).toString();
  };
  // A send must not overtake either the assistant response or the ZIP hook
  // associated with that response. Read the currently selected chat, not a
  // stale globally focused page. The watcher marks each settled assistant turn
  // after its ZIP detection/build path is evaluated.
  type SendWaitMode = "none" | "wait-for-answer" | "wait-for-hook";
  const parseSendWaitMode = (raw: unknown): SendWaitMode | null =>
    raw === undefined || raw === null ? "none" :
    raw === "none" || raw === "wait-for-answer" || raw === "wait-for-hook" ? raw : null;

  // Inspect the last user turn, not the last assistant turn. Hooks can send
  // a build log as a NEW user message, which must also receive a complete
  // assistant reply before the gate opens.
  const sendGateReason = async (page: Page, mode: SendWaitMode = "wait-for-hook", requireLatest = false, mountedLatest = false): Promise<string | null> => {
    if (mode === "none") return null;
    const chatId = normalizeUuid(page.url());
    if (!chatId) return requireLatest ? "conversation identity unavailable" : null;
    try {
      const mounted = await page.evaluate(isConversationMounted, chatId);
      if (!mounted && !(mountedLatest && await page.evaluate(isShellConversationMounted, chatId))) return "conversation is still loading (active transcript not verified)";
    } catch (error) {
      return `conversation readiness probe failed: ${String(error).slice(0, 180)}`;
    }
    if (mode === "wait-for-hook") {
      if (sendGate.activeHooks.has(chatId)) return "previous hook is running";
      if (Array.from(sendGate.pendingZips.keys()).some(key => key.startsWith(`${chatId}:`)))
        return "previous ZIP download/hook is awaiting retry";
    }
    if (requireLatest && !await page.evaluate(isThreadNearEnd, mountedLatest ? "mounted" : false).catch(()=>false)) return "waiting for latest conversation turns";
    const chat = await scrapeCurrentChat(page).catch(() => null);
    if (!chat || chat.id !== chatId) return "previous conversation is still loading";
    if (await hasStreamErrorRetry(page, chatId) || sendGate.streamRetries.pending(chatId)) return "previous assistant answer failed: awaiting message-stream Retry/recovery";
    if (chat.isStreaming) return "previous assistant answer is still generating";
    const turns = chat.messages.filter(m => m.role === "assistant" || m.role === "user");
    const lastUserIndex = turns.findLastIndex(m => m.role === "user");
    if (lastUserIndex < 0) return "latest user turn not mounted";
    // Any later completed assistant response is sufficient in answer-only
    // mode; hook mode additionally requires hook evaluation for THAT response.
    const latest = turns.slice(lastUserIndex + 1).filter(m => m.role === "assistant").at(-1);
    if (!latest || !latest.completed) return "awaiting previous assistant answer (including any build-log reply)";
    if (mode === "wait-for-hook") {
      const hook = await loadChatHook(sql, chatId);
      if (hook?.enabled && sendGate.checkedAssistants.get(chatId) !== latest.id)
        return "awaiting previous answer's ZIP hook check";
      if (sendGate.activeHooks.has(chatId) || sendGate.runningHooks.has(chatId) || hookProgressByChat.get(chatId)?.status === "running") return "previous hook is running";
      if (Array.from(sendGate.pendingZips.keys()).some(key => key.startsWith(`${chatId}:`))) return "previous ZIP download/hook is awaiting retry";
      // A ZIP follow-up job itself uses this gate; never wait on its own busy flag here.
      const pendingSince=sendGate.pendingHookMessages.get(chatId)?.get(latest.id.toLowerCase());
      if(hook?.enabled && pendingSince!==undefined && Date.now()-pendingSince<8000) return "waiting for late ZIP controls";
      const current = await scrapeCurrentChat(page).catch(()=>null);
      if (!current || current.id!==chatId || current.isStreaming || current.messages.filter(m=>m.role==='user').at(-1)?.id!==turns[lastUserIndex]?.id || current.messages.filter(m=>m.role==='assistant').at(-1)?.id!==latest.id) return "conversation changed during readiness check";
      if (sendGate.activeHooks.has(chatId) || sendGate.runningHooks.has(chatId)) return "previous hook is running";
      if (Array.from(sendGate.pendingZips.keys()).some(key => key.startsWith(`${chatId}:`))) return "previous ZIP download/hook is awaiting retry";
      if (requireLatest && !await page.evaluate(isThreadNearEnd, mountedLatest ? "mounted" : false).catch(()=>false)) return "waiting for latest conversation turns";
    }
    return null;
  };
  browserDeferredGate = (page, requireLatest=false, mountedLatest=false) => sendGateReason(page, "wait-for-hook", requireLatest, mountedLatest);
  const waitForSendGate = async (page: Page, chatId: string, mode: SendWaitMode, timeoutMs = 65 * 60_000) => {
    if (mode === "none") return;
    const deadline = Date.now() + timeoutMs;
    let stable = 0;
    let lastReason = "";
    while (Date.now() < deadline) {
      if (chatId && normalizeUuid(page.url()) !== chatId)
        throw new Error(`send: target chat changed while waiting (${page.url()})`);
      const reason = await sendGateReason(page, mode);
      if (!reason) {
        stable++;
        if (stable >= 3) {
          if (lastReason) log.info(`[send] gate=${mode} completed chat=${chatId}`);
          return;
        }
      } else {
        stable = 0;
        if (reason !== lastReason) {
          log.info(`[send] gate=${mode} chat=${chatId} reason='${reason}'`);
          lastReason = reason;
        }
      }
      await page.waitForTimeout(950);
    }
    throw new Error(`send: timed out gate=${mode} chat=${chatId} reason='${lastReason}' (draft not sent)`);
  };
  // ZIP-follow-up requests are fire-and-forget after the original /send has
  // succeeded. They use the same pane/gate as regular ctl sends, never a new
  // browser context. Retries are opt-in per send.
  const zipFollowupJobs = new Map<string, { startedAt: number; remaining: number; status: string; forceRetries:boolean }>();
  const ensureZipFollowupTable = async () => {
    await sql`CREATE TABLE IF NOT EXISTS chat_send_zip_settings (
      chat_id uuid PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
      retries integer NOT NULL DEFAULT 0 CHECK(retries BETWEEN 0 AND 20),
      updated_at timestamptz NOT NULL DEFAULT now()
    )`;
  };
  const launchZipFollowup = (page: Page, chatId: string, initialUserId: string, attempts: number, forceRetries = false) => {
    if (zipFollowupJobs.has(chatId)) {
      log.warn(`[send/zip-followup] already monitoring chat=${chatId}; skipping duplicate job`);
      return;
    }
    const state = { startedAt: Date.now(), remaining: attempts, status: "awaiting assistant", forceRetries };
    zipFollowupJobs.set(chatId, state);
    void (async () => {
      let userId = initialUserId;
      const workflowReplies = new Map<string, ScrapedMessage>();
      let zipProvided = false;
      try {
        for (let attempt = 0; attempt <= attempts; attempt++) {
          const deadline = Date.now() + 65 * 60_000;
          let assistantId = "";
          let settled = 0;
          while (Date.now() < deadline) {
            if (page.isClosed() || normalizeUuid(page.url()) !== chatId)
              throw new Error("destination pane closed or navigated to another chat");
            const chat = await scrapeCurrentChat(page).catch(() => null);
            if (!chat || chat.id !== chatId) { await page.waitForTimeout(1400); continue; }
            const lastUser = chat.messages.findLastIndex(m => m.id === userId && m.role === "user");
            if (lastUser < 0) { await page.waitForTimeout(1400); continue; }
            const initialIndex = chat.messages.findIndex(m => m.id === initialUserId && m.role === "user");
            const replies = chat.messages.slice(initialIndex >= 0 ? initialIndex + 1 : lastUser + 1).filter(m => m.role === "assistant" && m.completed);
            for (const m of replies) workflowReplies.set(m.id.toLowerCase(), m);
            const reply = chat.messages.slice(lastUser + 1).filter(m => m.role === "assistant" && m.completed).at(-1);
            if (!reply || chat.isStreaming) { settled = 0; await page.waitForTimeout(1400); continue; }
            if (reply.id === assistantId) settled++; else { assistantId=reply.id; settled=1; }
            // Remember visible evidence immediately, before the hook can scroll
            // the transcript or replace the latest response with a correction.
            const messages = [...workflowReplies.values()];
            // Detect provision independently from download/build success. A hook
            // can replace its last-download cursor during corrective responses.
            const target = assistantZipTargets(await findZipTargets(page), chat.messages);
            zipProvided ||= zipProvidedForMessages(messages, target);
            if (settled < 10) { await page.waitForTimeout(1400); continue; }
            const files = zipProvided ? [] : await findChatFiles(page, chat.messages);
            const indexed = zipProvided ? [] : await sql<{message_id:string;label:string}[]>`SELECT message_id,label FROM chatgpt_watcher_files
              WHERE chat_id=${chatId} AND role='assistant'`.catch(() => []);
            const hook = await loadChatHook(sql, chatId);
            const archiveDir = hook?.enabled
              ? path.resolve(resolveFromConfig(configPath, hook.folder), ".chatgpt-ctl-downloads") : null;
            const downloaded = archiveDir ? (await loadSuccessfulZips(archiveDir))[chatId] : null;
            zipProvided ||= zipProvidedForMessages(messages, target, files, indexed, downloaded);
            // No redundant ZIP request: the automatic hook owns recovery of
            // download/build failures, independently of this retry monitor.
            const gate = zipProvided && !forceRetries ? null : await sendGateReason(page, "wait-for-hook", true);
            if (!gate && !zipProvided && !forceRetries) {
              const latest = await scrapeCurrentChat(page).catch(() => null);
              if (!latest || latest.id !== chatId || latest.isStreaming || latest.messages.filter(m=>m.role==='user').at(-1)?.id !== chat.messages.filter(m=>m.role==='user').at(-1)?.id || latest.messages.filter(m=>m.role==='assistant').at(-1)?.id !== reply.id) {
                settled=0; await page.waitForTimeout(1400); continue;
              }
              zipProvided = zipProvidedForMessages(messages, assistantZipTargets(await findZipTargets(page),latest.messages),await findChatFiles(page,latest.messages));
            }
            const decision = zipFollowupDecision({attempt,retries:attempts,verifiedZip:zipProvided,forceRetries,gateReason:gate});
            if (decision === "wait") { state.status=gate || "Waiting for hook"; await page.waitForTimeout(1600); continue; }
            if (decision === "done") {
              state.status=forceRetries ? "forced retries completed" : "ZIP response received";
              log.info(`[send/zip-followup] ${forceRetries ? "forced retries completed; ZIP present" : "ZIP present; stopping retries"} chat=${chatId} assistant=${reply.id} candidate_links=${target.length}; automatic hook owns download/build`);
              return;
            }
            if (decision === "exhausted") {
              state.status="exhausted";
              log.warn(`[send/zip-followup] retry limit reached (${attempts}) chat=${chatId}; ZIP provided=${zipProvided}; stopping`);
              return;
            }
            state.status="sending request";
            log.info(`[send/zip-followup] ${forceRetries ? "forced retry" : "no ZIP"} chat=${chatId} assistant=${reply.id}; sending follow-up ${attempt+1}/${attempts}`);
            await sendInPage(page, "Provide next version ZIP project", chatId);
            state.remaining = attempts - attempt - 1;
            // Wait for the new user message to mount. Never reuse the previous
            // user ID, which could cause duplicate requests after a long reply.
            const sentDeadline=Date.now()+120_000;
            let newUser="";
            while (Date.now()<sentDeadline) {
              const snapshot=await scrapeCurrentChat(page).catch(()=>null);
              const newest=snapshot?.messages.filter(m=>m.role==="user").at(-1);
              if (newest && newest.id !== userId && newest.content.includes("Provide next version ZIP project")) {newUser=newest.id; break;}
              await page.waitForTimeout(700);
            }
            if (!newUser) throw new Error("follow-up message was submitted but new user turn ID is unavailable");
            userId = newUser;
            state.status="awaiting follow-up reply";
            break;
          }
          if (Date.now() >= deadline) throw new Error("timed out waiting for completed assistant response and hook check");
        }
      } catch (error) {
        log.error(`[send/zip-followup] stopped chat=${chatId}: ${formatError(error)}`);
      } finally {
        zipFollowupJobs.delete(chatId);
      }
    })();
  };
  const browserZipPending=new Map<string,{remaining:number;forceRetries:boolean}>();
  browserZipStatus=chatId=>zipFollowupJobs.get(chatId)??browserZipPending.get(chatId)??null;
  browserZipBusy=chatId=>browserZipPending.has(chatId)||zipFollowupJobs.has(chatId);
  browserZipMonitor=(page,chatId,previous,retries,forceRetries)=>{
    if(browserZipBusy?.(chatId))return;
    browserZipPending.set(chatId,{remaining:retries,forceRetries});
    void (async()=>{
      try {
        const deadline=Date.now()+120_000;
        while(Date.now()<deadline&&!page.isClosed()&&normalizeUuid(page.url())===chatId){
          const snapshot=await scrapeCurrentChat(page).catch(()=>null);
          const newest=snapshot?.messages.filter(m=>m.role==='user').at(-1);
          if(newest&&newest.id!==previous){launchZipFollowup(page,chatId,newest.id,retries,forceRetries);return;}
          await page.waitForTimeout(700);
        }
        log.warn(`[browser ZIP] user turn not confirmed chat=${chatId}`);
      } finally {browserZipPending.delete(chatId);}
    })().catch(error=>log.error(`[browser ZIP] ${formatError(error)}`));
  };
  const server = Bun.serve({
    hostname: CONTROL_HOST,
    port: CONTROL_PORT,
    async fetch(request, server) {
      const url = new URL(request.url);
      if (["/hook/run", "/rescan", "/rescan-all/list"].includes(url.pathname)) server.timeout(request, 0);
      const opened = openConversationPages(runtimes);
      if(request.method==="POST" && url.pathname==="/hook/stop"){
        const body=await request.json() as {chat_id?:string};
        const id=normalizeUuid(body.chat_id??"");
        const execution=id?sendGate.runningHooks.get(id):undefined;
        if(!execution)return Response.json({error:"No active hook"},{status:409});
        execution.controller.abort();return Response.json({ok:true});
      }
      if (request.method === "GET" && url.pathname === "/hook/status") {
        const chatId = normalizeUuid(url.searchParams.get("chat_id") || "");
        if (!chatId) return Response.json({ error: "valid chat_id required" }, { status: 400 });
        const hook = await loadChatHook(sql, chatId);
        if (hookStateDirty.has(chatId) && !hookStateWrites.has(chatId)) await persistHookState(chatId);
        const latest_pr=await latestPrForHeader(sql,chatId);
        const savedGeneration = await latestAnswerGeneration(sql, chatId);
        const generation = savedGeneration ? {...savedGeneration,
          observing: savedGeneration.status === "running" &&
            opened.some(item => item.chatId === chatId) &&
            Date.now() - +new Date(savedGeneration.last_streaming_at) < 10_000} : null;
        const stream_retry = sendGate.streamRetries.status(chatId);
        if (!hook) return Response.json({ latest_pr, generation, stream_retry, pr_auto:prAutoNotice.get(chatId)??null, chat_id: chatId, configured: false, queue: hookQueues.get(chatId) ?? [], progress: hookProgressByChat.get(chatId) ?? null,
          latest_zip: hookArchiveByChat.get(chatId) ?? null, events: hookTraceByChat.get(chatId) ?? [],
          stats: hookTraceStats(hookTraceByChat.get(chatId) ?? []) });
        const directory = path.resolve(resolveFromConfig(configPath, hook.folder), ".chatgpt-ctl-downloads");
        const latest = await latestHookArchive(directory, chatId);
        return Response.json({ latest_pr, generation, stream_retry, pr_auto:prAutoNotice.get(chatId)??null, pr_enabled:hook.enabled && Boolean(hook.prStages?.length), chat_id: chatId, configured: true, enabled: hook.enabled,
          latest_zip: latest,
          queue: hookQueues.get(chatId) ?? [], progress: hookProgressByChat.get(chatId) ?? null,
          events: hookTraceByChat.get(chatId) ?? [],
          stats: hookTraceStats(hookTraceByChat.get(chatId) ?? []) });
      }
      if (request.method === "GET" && url.pathname === "/status") {
        let active: { runtime: BrowserRuntime; page: Page } | undefined;
        try { active = getVirtualFocus(focus, runtimes); } catch { /* no live page */ }
        return Response.json({
          watcher_version: packageJson.version,
          zip_followups: Array.from(zipFollowupJobs, ([chat_id, job]) => ({chat_id,...job})),
          chat_id: active ? normalizeUuid(active.page.url()) : null,
          browser_name: active?.runtime.name ?? null,
          chat_ids: opened.map((item) => item.chatId),
          panes: opened.map((item, index) => ({ chat_id: item.chatId, browser_name: item.runtime.name, pane_index: index })),
          url: active?.page.url() ?? null,
        });
      }
        if (request.method === "GET" && url.pathname === "/send/readiness") {
          const requested = normalizeUuid(url.searchParams.get("chat_id") || "");
          const selected = requested
            ? openConversationPages(runtimes).find(p => p.chatId === requested)?.page
            : (() => { try { return getVirtualFocus(focus, runtimes).page; } catch { return undefined; } })();
          if (!selected) return Response.json({ ready: false, reason: "chat pane is not open" });
          const mode = parseSendWaitMode(url.searchParams.get("wait") ?? "wait-for-hook");
          if (!mode) return Response.json({error: "wait must be none, wait-for-answer or wait-for-hook"}, {status:400});
          const reason = await sendGateReason(selected, mode);
          return Response.json({ ready: !reason, reason, wait: mode, chat_id: normalizeUuid(selected.url()) });
        }
      if (request.method !== "POST") return new Response("method not allowed", { status: 405 });
      try {
        const body = await request.json().catch(() => ({})) as {
          local?: boolean; pr?: string; reject_running?: boolean; chat_id?: string; message_id?: string; chat?: string; directory?: string; extract_to?: string; identity?: string;
          text?: string; files?: string[]; new_chat?: boolean; continue_from?: string; draft?: boolean; zip_followup?: boolean; zip_retries?: number; zip_force_retries?: boolean; wait?: string; browser_name?: string; project?: string; project_id?: string; project_order?: number;
        };
        if (url.pathname === "/project/default") {
          const browserName = body.browser_name || focus.runtime?.name || chooseDefaultRuntime()?.name;
          const runtime = runtimes.find(r => r.name === browserName);
          if (!runtime) return Response.json({error:`browser '${browserName}' not running`},{status:404});
          if (typeof body.project === 'string') {
            if (!body.project.trim() || body.project.toLowerCase()==='none' || body.project.toLowerCase()==='clear') {
              await sql`UPDATE chatgpt_watcher_browsers SET default_project=NULL WHERE name=${runtime.name}`;
            } else {
              const source = focus.runtime===runtime && focus.page && !focus.page.isClosed()
                ? focus.page : runtime.context.pages().find(p=>!p.isClosed()) || await makePage(runtime);
              const selected = await resolveProject(source,body.project);
              await sql`UPDATE chatgpt_watcher_browsers SET default_project=${selected.id}, updated_at=NOW() WHERE name=${runtime.name}`;
            }
          }
          return Response.json({ok:true,browser_name:runtime.name,default_project:await projectForBrowser(sql,runtime.name)});
        }
        if (url.pathname === "/rescan-all/list") {
          const runtime = body.browser_name
            ? runtimes.find(r=>r.name===body.browser_name)
            : focus.runtime || chooseDefaultRuntime();
          if (!runtime) return Response.json({error:'browser not available'},{status:404});
          const selector = body.project || await projectForBrowser(sql,runtime.name);
          if (!selector) return Response.json({error:'No project specified or configured; run ctl default-project PROJECT first'},{status:400});
          const listingPage = await runtime.context.newPage();
          configurePage(listingPage,cfg);
          pagesReadingAttachmentHistory.add(listingPage);
          try {
            const landing = focus.runtime===runtime && focus.page && !focus.page.isClosed()
              ? focus.page : runtime.context.pages().find(p=>p!==listingPage && !p.isClosed());
            // Project slugs and URLs are accepted even when the sidebar is collapsed.
            const resolved = await resolveProject(landing || listingPage,selector);
            const chats = await enumerateProjectChats(listingPage,resolved.id,cfg.chatgpt.url);
            // Persist the complete inventory BEFORE starting individual scans.
            for (const item of chats) {
              await sql`INSERT INTO chats(id,title,url) VALUES(${item.id}::uuid,${item.title},${new URL(`/g/${resolved.id}/c/${item.id}`,cfg.chatgpt.url).toString()})
                ON CONFLICT(id) DO UPDATE SET title=CASE WHEN EXCLUDED.title<>'' AND lower(EXCLUDED.title)<>'home' THEN EXCLUDED.title ELSE chats.title END`;
              await recordChatBrowser(sql,item.id,runtime.name);
              await sql`INSERT INTO chatgpt_watcher_project_scans(browser_name,project_id,chat_id,project_order,updated_at)
                VALUES(${runtime.name},${resolved.id},${item.id}::uuid,${item.order},NOW())
                ON CONFLICT(browser_name,project_id,chat_id) DO UPDATE SET project_order=EXCLUDED.project_order,updated_at=NOW()`;
            }
            const pending = await sql`SELECT chat_id::text AS id,project_order AS "order",scanned_at
              FROM chatgpt_watcher_project_scans WHERE browser_name=${runtime.name} AND project_id=${resolved.id}
              ORDER BY project_order ASC`;
            return Response.json({ok:true,browser_name:runtime.name,project_id:resolved.id,
              chats:pending.filter(r=>chats.some(c=>c.id===r.id)).map(r=>({id:r.id,title:chats.find(c=>c.id===r.id)?.title || r.id,order:r.order,scanned:Boolean(r.scanned_at)}))});
          } finally { pagesReadingAttachmentHistory.delete(listingPage); await listingPage.close().catch(()=>{}); }
        }
        if (url.pathname === "/rescan") {
          const requestedId = body.chat_id ? normalizeUuid(body.chat_id) : null;
          if (body.chat_id && !requestedId) return Response.json({error: 'invalid chat_id'}, {status: 400});
          const existing = requestedId
            ? openConversationPages(runtimes).find(item => item.chatId === requestedId && (!body.browser_name || item.runtime.name===body.browser_name))
            : (() => { try { return getVirtualFocus(focus, runtimes); } catch { return undefined; } })();
          const chatId = requestedId ?? (existing ? normalizeUuid(existing.page.url()) : null);
          if (!chatId) return Response.json({error:'no chat selected or under virtual focus'}, {status:404});
          // Guard by chat, not just by page: a poll already in flight, or the
          // first poll after traversal, must never apply historical archives.
          if (activeRescanChats.has(chatId)) return Response.json({error:'rescan already running for this chat'}, {status:409});
          if (existing && pagesReadingAttachmentHistory.has(existing.page)) return Response.json({error:'another history operation is using this chat'}, {status:409});
          const selectedRuntime = body.browser_name ? runtimes.find(r=>r.name===body.browser_name) : undefined;
          if (body.browser_name && !selectedRuntime) throw new Error(`browser '${body.browser_name}' not running`);
          activeRescanChats.add(chatId);
          const previousQuarantine = rescanHookQuarantine.get(chatId);
          rescanHookQuarantine.set(chatId, new Set());
          const temporary = !existing;
          let page: Page | undefined;
          let runtime: BrowserRuntime | undefined;
          try {
            runtime = existing?.runtime ?? selectedRuntime ?? await ensureRuntimeForChat(chatId);
            page = existing?.page ?? await runtime.context.newPage();
            pagesReadingAttachmentHistory.add(page);
            await sql`UPDATE chatgpt_watcher_project_scans SET scanned_at=NULL,last_error=NULL,updated_at=NOW()
              WHERE browser_name=${runtime.name} AND chat_id=${chatId}::uuid`;
            if (temporary) {
              configurePage(page,cfg);
              await page.goto(body.project_id ? new URL(`/g/${body.project_id}/c/${chatId}`,cfg.chatgpt.url).toString() : await conversationUrl(sql,cfg,chatId), {
                waitUntil:'domcontentloaded', timeout:cfg.browser?.navigation_timeout_ms ?? 45_000
              });
              // Suppress hooks before any historical navigation.
              pagesReadingAttachmentHistory.add(page);
              await waitForConversationReady(page,chatId,cfg.browser?.navigation_timeout_ms ?? 45_000);
            }
            const stats = await rescanChatHistory(sql,page,chatId,runtime.name);
            // A manual `ctl rescan` also completes any existing project scan
            // inventory entries for this chat, even when the chat is opened at
            // the ordinary /c/ URL with no project breadcrumb.
            await sql`UPDATE chatgpt_watcher_project_scans SET scanned_at=NOW(),last_error=NULL,updated_at=NOW()
              WHERE browser_name=${runtime.name} AND chat_id=${chatId}::uuid`;
            const projectId = body.project_id || projectFromUrl(page.url()) || await projectForBrowser(sql,runtime.name);
            if (projectId && projectSlugPattern.test(projectId)) {
              await sql`INSERT INTO chatgpt_watcher_project_scans(browser_name,project_id,chat_id,project_order,scanned_at,last_error,updated_at)
                VALUES(${runtime.name},${projectId},${chatId}::uuid,${Number.isInteger(body.project_order)?body.project_order:2147483647},NOW(),NULL,NOW())
                ON CONFLICT(browser_name,project_id,chat_id) DO UPDATE SET scanned_at=NOW(),last_error=NULL,updated_at=NOW()`;
            }
            return Response.json({ok:true,chat_id:chatId,...stats});
          } catch (error) {
            if (runtime) await sql`UPDATE chatgpt_watcher_project_scans SET scanned_at=NULL,last_error=${String(error).slice(0,2000)},updated_at=NOW()
                WHERE browser_name=${runtime.name} AND chat_id=${chatId}::uuid`.catch(()=>{});
            throw error;
          } finally {
            if (page) { pagesReadingAttachmentHistory.delete(page); if (temporary) await page.close().catch(() => {}); }
            if (rescanHookQuarantine.get(chatId)?.size === 0) {
              if (previousQuarantine?.size) rescanHookQuarantine.set(chatId,previousQuarantine);
              else rescanHookQuarantine.delete(chatId);
            }
            activeRescanChats.delete(chatId);
          }
        }
        if (url.pathname === "/html") {
          const requestedId = body.chat_id ? normalizeUuid(body.chat_id) : null;
          if (body.chat_id && !requestedId) return Response.json({ error: "invalid chat_id" }, { status: 400 });
          // Snapshot only an existing page; do not open, focus, navigate or scroll.
          const target = requestedId
            ? openConversationPages(runtimes).find((item) => item.chatId === requestedId)
            : (() => { try { return getVirtualFocus(focus, runtimes); } catch { return undefined; } })();
          if (!target || target.page.isClosed()) {
            return Response.json({ error: requestedId
              ? `chat ${requestedId} is not currently open; use ctl open first`
              : "no virtually focused open chat; use ctl open first" }, { status: 404 });
          }
          const html = await target.page.content();
          log.info(`[ctl] html snapshot chat=${normalizeUuid(target.page.url()) ?? "unknown"} browser=${target.runtime.name} bytes=${Buffer.byteLength(html)}`);
          return Response.json({ ok: true, chat_id: normalizeUuid(target.page.url()), browser_name: target.runtime.name, html });
        }
        if (url.pathname === "/sync-chats") {
          const counts: Array<{ browser_name: string; count: number }> = [];
          for (const runtime of runtimes) {
            let page = runtime.activePage;
            if (!page || page.isClosed()) page = await getPage(runtime.context);
            runtime.activePage = page;
            await ensureCurrentChatGPTPage(page, cfg);
            const chats = await syncSidebarChats(page, sql, true, runtime.name);
            counts.push({ browser_name: runtime.name, count: chats.length });
          }
          return Response.json({ ok: true, browsers: counts, total: counts.reduce((sum, item) => sum + item.count, 0) });
        }
        if (url.pathname === "/jump-message") {
          const chatId = normalizeUuid(body.chat_id || "");
          const messageId = normalizeUuid(body.message_id || "");
          if (!chatId || !messageId) return Response.json({ error: "valid chat_id and message_id required" }, { status: 400 });
          const existing = openConversationPages(runtimes).find((item) => item.chatId === chatId);
          const runtime = existing?.runtime ?? await ensureRuntimeForChat(chatId);
          const page = existing?.page ?? await makePage(runtime);
          if (!existing) {
            await page.goto(await conversationUrl(sql,cfg,chatId), {
              waitUntil: "domcontentloaded", timeout: cfg.browser?.navigation_timeout_ms ?? 45_000,
            });
            await waitForConversationOpen(page, chatId, cfg.browser?.navigation_timeout_ms ?? 45_000);
            await recordChatBrowser(sql, chatId, runtime.name);
          }
          // Navigating historical messages is never a new ZIP event.
          pagesReadingAttachmentHistory.add(page);
          try {
            const jump = async () => page.evaluate((id: string) => {
              const candidates = Array.from(document.querySelectorAll<HTMLElement>(
                '[data-chatgpt-search-message-ids], [data-dil-message-id], [data-content-search-unit-key]'));
              const target = candidates.find(el => {
                const ids = [el.getAttribute('data-chatgpt-search-message-ids') || '',
                  el.getAttribute('data-dil-message-id') || '',
                  el.getAttribute('data-content-search-unit-key') || ''].join(' ');
                return ids.toLowerCase().includes(id);
              });
              if (!target) return false;
              target.scrollIntoView({ block: 'center', behavior: 'instant' });
              return true;
            }, messageId);
            let found = await jump();
            let stagnant = 0;
            for (let step = 0; !found && step < 160; step++) {
              const move = await scrollChatHistoryUp(page);
              await page.waitForTimeout(180);
              found = await jump();
              stagnant = move.moved ? 0 : stagnant + 1;
              if (move.top && stagnant >= 4) break;
            }
            if (!found) return Response.json({ error: `message ${messageId} not found in loaded history`, chat_id: chatId }, { status: 404 });
            setVirtualFocus(focus, runtime, page, "ctl");
            await page.bringToFront();
            log.info(`[ctl] jump chat=${chatId} message=${messageId}`);
            return Response.json({ ok: true, chat_id: chatId, message_id: messageId });
          } finally {
            pagesReadingAttachmentHistory.delete(page);
          }
        }
        if (url.pathname === "/rename") {
          const chatId = normalizeUuid(body.chat_id || "");
          const title = typeof body.text === "string" ? body.text.trim() : "";
          if (!chatId || !title || title.length > 200 || /[\r\n\t]/.test(title)) return Response.json({error:"Invalid chat ID or title"},{status:400});
          const existing = openConversationPages(runtimes).find(item => item.chatId === chatId);
          const runtime = existing?.runtime ?? await ensureRuntimeForChat(chatId);
          const page = existing?.page ?? await makePage(runtime);
          if (!existing) {
            await page.goto(await conversationUrl(sql,cfg,chatId), {waitUntil:"domcontentloaded"});
            await waitForConversationOpen(page,chatId);
          }
          await page.bringToFront();
          const headerTitle = page.locator('[data-app-shell-header-toolbar] .px-conversation-title-inline:visible').last();
          if ((await headerTitle.textContent({timeout:5000}).catch(()=>""))?.trim() !== title) {
            const actions = page.locator('button[aria-label="Chat actions"]:visible').last();
            await actions.click({timeout:8000});
            await page.getByRole("menuitem",{name:/^Rename(?:\s|$)/i}).click({timeout:8000});
            const field = page.locator('[data-app-shell-header-toolbar] input:visible, [role="dialog"] input[type="text"]:visible, [role="dialog"] input:not([type]):visible').filter({visible:true}).last();
            await field.waitFor({state:"visible",timeout:8000});
            await field.fill(title);
            const save = page.getByRole("dialog").getByRole("button",{name:/^(Save|Rename)$/i}).filter({visible:true});
            if (await save.count()) await save.last().click(); else await field.press("Enter");
            await page.waitForFunction(expected => Array.from(document.querySelectorAll('[data-app-shell-header-toolbar] .px-conversation-title-inline')).some(el => el.getClientRects().length && el.textContent?.trim() === expected), title,{timeout:10000});
          }
          if (normalizeUuid(page.url()) !== chatId) throw new Error("Rename destination changed");
          await sql`INSERT INTO chats(id,title,url,title_override) VALUES(${chatId}::uuid,${title},${page.url()},NULL) ON CONFLICT(id) DO UPDATE SET title=EXCLUDED.title,title_override=NULL,updated_at=NOW()`;
          await recordChatBrowser(sql,chatId,runtime.name);
          setVirtualFocus(focus,runtime,page,"ctl");
          return Response.json({ok:true,chat_id:chatId,title});
        }
        if (url.pathname === "/open") {
          const openStartedAt = performance.now();
          const chatId = normalizeUuid(body.chat_id || "");
          if (!chatId) return Response.json({ error: "invalid chat_id" }, { status: 400 });
          const existing = openConversationPages(runtimes).find((item) => item.chatId === chatId);
          const runtime = existing?.runtime ?? await ensureRuntimeForChat(chatId);
          const alreadyOpen = Boolean(existing);
          const page = existing?.page ?? await makePage(runtime);
          if (!alreadyOpen) {
            const target = body.local === true ? new URL(`/local/${chatId}`,cfg.chatgpt.url).toString()
              : await conversationUrl(sql,cfg,chatId);
            await page.goto(target, { waitUntil: "domcontentloaded", timeout: cfg.browser?.navigation_timeout_ms ?? 45_000 });
            await waitForConversationOpen(page, chatId, cfg.browser?.navigation_timeout_ms ?? 45_000);
            if (body.local === true) {
              await sql`INSERT INTO chats(id,title,url) VALUES(${chatId}::uuid,'',${page.url()})
                ON CONFLICT(id) DO UPDATE SET url=EXCLUDED.url`;
            }
            await recordChatBrowser(sql, chatId, runtime.name);
          }
          // An already loaded pane is already past the expensive readiness gate.
          // Do not rescrape its entire message history just to focus it again.
          setVirtualFocus(focus, runtime, page, "ctl");
          await page.bringToFront();
          const paneIndex = openConversationPages(runtimes).findIndex((item) => item.chatId === chatId);
          const durationMs = Math.round(performance.now() - openStartedAt);
          log.info(`[ctl] open chat=${chatId} browser=${runtime.name} already_open=${alreadyOpen} duration=${durationMs}ms`);
          return Response.json({ ok: true, chat_id: chatId, browser_name: runtime.name, url: page.url(), already_open: alreadyOpen, pane_index: paneIndex, duration_ms: durationMs });
        }
        if (url.pathname === "/close") {
          const selector = (body.chat || body.chat_id || "").trim();
          if (!selector) return Response.json({ error: "close requires a chat UUID, title, or 0-based pane index" }, { status: 400 });
          const panes = openConversationPages(runtimes);
          let target = panes.find((item) => item.chatId === normalizeUuid(selector));
          if (!target && /^[0-9a-f-]{4,}$/i.test(selector)) {
            const prefix = selector.toLowerCase();
            const prefixMatches = panes.filter((item) => item.chatId.startsWith(prefix));
            if (prefixMatches.length === 1) target = prefixMatches[0];
            else if (prefixMatches.length > 1) {
              return Response.json({ error: `id prefix matches multiple opened chats: ${prefixMatches.map((item) => `${item.runtime.name}:${item.chatId}`).join(", ")}` }, { status: 409 });
            }
          }
          if (!target && /^\d+$/.test(selector)) target = panes[Number(selector)];
          if (!target) {
            const matches = await sql`
              SELECT c.id FROM chats c WHERE c.title ILIKE ${`%${selector}%`}
              ORDER BY c.updated_at DESC NULLS LAST LIMIT 20
            `;
            const ids = new Set(matches.map((row: any) => String(row.id).toLowerCase()));
            const matchingPanes = panes.filter((item) => ids.has(item.chatId));
            if (matchingPanes.length > 1) {
              return Response.json({ error: `title matches multiple opened chats: ${matchingPanes.map((item) => `${item.runtime.name}:${item.chatId}`).join(", ")}` }, { status: 409 });
            }
            target = matchingPanes[0];
          }
          if (!target) return Response.json({ error: `no opened chat matches '${selector}'` }, { status: 404 });
          const closedId = target.chatId;
          const wasFocused = target.page === focus.page;
          await target.page.close();
          if (wasFocused || !focus.page || focus.page.isClosed()) {
            const remaining = openConversationPages(runtimes);
            const next = remaining[remaining.length - 1];
            if (next) {
              setVirtualFocus(focus, next.runtime, next.page, "ctl");
              await next.page.bringToFront();
            } else {
              // Closing the last pane must not resurrect a manually closed browser.
              focus.page = undefined;
              focus.runtime = undefined;
            }
          }
          return Response.json({ ok: true, closed_chat_id: closedId, browser_name: target.runtime.name, chat_ids: openConversationPages(runtimes).map((item) => item.chatId) });
        }
        if (url.pathname === "/new-chat") {
          const runtime = focus.runtime && runtimes.includes(focus.runtime) ? focus.runtime : chooseDefaultRuntime();
          if (!runtime) return Response.json({ error: "no browser open; use ctl open <chat> or ctl send --chat <chat> first" }, { status: 409 });
          const page = await makePage(runtime);
          const target = await newChatTarget(runtime);
          await page.goto(target, { waitUntil: "domcontentloaded", timeout: cfg.browser?.navigation_timeout_ms ?? 45_000 });
          await page.locator('#prompt-textarea, [data-composer-markdown][contenteditable="true"], [contenteditable="true"][role="textbox"], textarea').first()
            .waitFor({ state: "visible", timeout: 30_000 });
          const finalUrl = page.url();
          if (normalizeUuid(finalUrl)) {
            await page.close();
            return Response.json({ error: `ChatGPT redirected away from the new-chat URL: ${finalUrl}`, url: finalUrl }, { status: 409 });
          }
          setVirtualFocus(focus, runtime, page, "ctl");
          await page.bringToFront();
          return Response.json({ ok: true, browser_name: runtime.name, url: finalUrl });
        }
        if (url.pathname === "/send") {
          const sendWait = parseSendWaitMode(body.wait);
          if (!sendWait) return Response.json({error: "wait must be none, wait-for-answer or wait-for-hook"}, {status:400});
          const text = body.text || (body.continue_from ? `Continue development using the attached current project ZIP from the previous chat.` : "");
          const files = Array.isArray(body.files) ? body.files.map((file) => path.resolve(file)) : [];
          const continueFrom = body.continue_from ? normalizeUuid(body.continue_from) : null;
          if (body.continue_from && !continueFrom) return Response.json({error: "continue_from must be a chat UUID"},{status:400});
          if (continueFrom && (!body.new_chat || body.draft))
            return Response.json({error: "--continue-from requires a submitted new chat"},{status:400});
          if (continueFrom) {
            const previousHook = await loadChatHook(sql, continueFrom);
            if (!previousHook) return Response.json({error:`chat=${continueFrom} has no hook configuration to transfer`},{status:404});
            // Construct and validate BEFORE opening/sending to the new chat.
            files.push(await createContinuationArchive(configPath, previousHook));
          }
          const draft = Boolean(body.draft);
          const sendExisting = Boolean(body.send_existing);
          const zipFollowup = (body.zip_retries ?? 0) > 0;
          if (zipFollowup && draft) return Response.json({ error: "ZIP follow-up cannot be used with draft" }, { status: 400 });
          if (body.zip_retries != null && (!Number.isInteger(body.zip_retries) || body.zip_retries < 0 || body.zip_retries > 20))
            return Response.json({error: "zip_retries must be an integer from 0 to 20"},{status:400});
          if (!text.trim() && files.length === 0 && !sendExisting) return Response.json({ error: "text or at least one file is required" }, { status: 400 });
          if (sendExisting && (draft || body.new_chat || text.trim() || files.length)) return Response.json({ error: "send_existing must submit only the current composer" }, { status: 400 });
          if (draft && body.new_chat) return Response.json({ error: "--draft cannot be combined with --new-chat; open a blank chat first" }, { status: 400 });
          for (const file of files) await access(file, constants.R_OK);
        if (url.pathname === "/hook/abort") {
          const explicit = normalizeUuid(body.chat_id || "");
          let chatId = explicit;
          if (!chatId) {
            try { chatId = normalizeUuid(getVirtualFocus(focus, runtimes).page.url()) || ""; }
            catch { /* no virtual focus */ }
          }
          if (!chatId) return Response.json({ error: "no chat specified and no virtual-focus conversation" }, { status: 409 });
          const running = sendGate.runningHooks.get(chatId);
          if (!running) return Response.json({ ok: true, chat_id: chatId, aborted: false, status: "idle" });
          log.warn(`[hook] abort requested chat=${chatId}`);
          running.controller.abort();
          // Wait for its cleanup to finish; never claim the hook has stopped prematurely.
          await running.finished;
          log.info(`[hook] aborted chat=${chatId}`);
          return Response.json({ ok: true, chat_id: chatId, aborted: true, status: "stopped" });
        }
        const requestedChatId = normalizeUuid(body.chat_id || "");
          let runtime: BrowserRuntime;
          let page: Page;
          if (requestedChatId) {
            runtime = await ensureRuntimeForChat(requestedChatId);
            const existingPane = openConversationPages([runtime]).find((item) => item.chatId === requestedChatId);
            page = existingPane?.page ?? await makePage(runtime);
            if (!existingPane) {
              const target = await conversationUrl(sql,cfg,requestedChatId);
              if (normalizeUuid(page.url()) !== requestedChatId) {
                await page.goto(target, { waitUntil: "domcontentloaded", timeout: cfg.browser?.navigation_timeout_ms ?? 45_000 });
              }
              await waitForConversationOpen(page, requestedChatId, cfg.browser?.navigation_timeout_ms ?? 45_000);
            }
            await recordChatBrowser(sql, requestedChatId, runtime.name);
          } else {
            const virtual = continueFrom ? null : getVirtualFocus(focus, runtimes);
            runtime = continueFrom ? await ensureRuntimeForChat(continueFrom) : virtual!.runtime;
            if (body.new_chat) {
              page = await makePage(runtime);
              const sourceProject = continueFrom ? (await sql`SELECT project_id FROM chatgpt_watcher_project_scans
                WHERE chat_id=${continueFrom}::uuid AND browser_name=${runtime.name}
                ORDER BY updated_at DESC LIMIT 1`)[0]?.project_id : null;
              await page.goto(sourceProject ? new URL(`/g/${sourceProject}/project`,cfg.chatgpt.url).toString() : await newChatTarget(runtime), {
                waitUntil: "domcontentloaded", timeout: cfg.browser?.navigation_timeout_ms ?? 45_000,
              });
              await page.locator('#prompt-textarea, [data-composer-markdown][contenteditable="true"], [contenteditable="true"][role="textbox"], textarea').first()
                .waitFor({ state: "visible", timeout: 30_000 });
            } else {
              page = virtual!.page;
              if (page.isClosed()) {
                page = await makePage(runtime);
                await ensureCurrentChatGPTPage(page, cfg);
              }
            }
          }
          // Select the destination as soon as the send request starts, not after
          // the potentially slow composer/upload operation. Browser activation
          // is dispatched asynchronously and must not delay sending.
          setVirtualFocus(focus, runtime, page, "ctl");
          void page.bringToFront().catch((error) => {
            log.warn(`[ctl] asynchronous send pane activation failed chat=${requestedChatId || normalizeUuid(page.url()) || "new"}: ${String(error)}`);
          });
          if (!draft && !body.new_chat && sendWait !== "none") {
            // Wait BEFORE filling or clicking the composer. Existing drafts and
            // attachments survive unchanged during the previous hook.
            await waitForSendGate(page, requestedChatId || normalizeUuid(page.url()) || "", sendWait);
          }
          if (zipFollowup && !body.new_chat && browserZipBusy?.(normalizeUuid(page.url()) || ""))
            return Response.json({error: "ZIP follow-up already running for this chat"},{status:409});
          if (sendExisting) {
            const activeComposer = page.locator('#prompt-textarea:visible, [data-composer-markdown][contenteditable="true"]:visible, [contenteditable="true"][role="textbox"]:visible, textarea:visible').last();
            await activeComposer.waitFor({ state: "visible", timeout: 20_000 });
            const form = activeComposer.locator('xpath=ancestor::form[1]');
            const send = form.locator('button[data-testid="send-button"], button[aria-label="Send message" i], button[aria-label="Send" i], button[data-composer-navigation-target="send"]').filter({ visible: true }).last();
            if (!await send.count() || !await send.isEnabled()) throw new Error("send: current composer has no enabled Send button or is still uploading");
            log.info(`[send] submitting existing composer chat=${requestedChatId || normalizeUuid(page.url()) || 'focused'}`);
          }
          const preSendUserId = zipFollowup
            ? (await scrapeCurrentChat(page).catch(() => null))?.messages.filter(m=>m.role==="user").at(-1)?.id : undefined;
          const submission = await sendInPage(page, text, undefined, files, !draft);
          if (body.new_chat) {
            await page.waitForFunction(() =>
              /\/(?:c|local)\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(location.pathname),
              null,
              { timeout: 45_000 },
            );
          }
          // Already focused and activation scheduled before the send.
          const acquiredChatId = normalizeUuid(page.url());
          if (body.new_chat && !acquiredChatId) {
            return Response.json({ error: "message was sent but ChatGPT did not expose a conversation UUID yet", url: page.url() }, { status: 504 });
          }
          if (acquiredChatId && continueFrom) {
            await sql`INSERT INTO chats(id,title,url) VALUES(${acquiredChatId}::uuid,${`Continuation of ${continueFrom}`},${page.url()}) ON CONFLICT(id) DO NOTHING`;
            await transferContinuationHook(sql, continueFrom, acquiredChatId);
            await sql`INSERT INTO chatgpt_watcher_chat_links(previous_chat_id,next_chat_id,draft_ready,archive_created,archive_path)
              VALUES(${continueFrom}::uuid,${acquiredChatId}::uuid,true,true,${files.at(-1)!})
              ON CONFLICT(previous_chat_id) DO NOTHING`;
            log.info(`[send] continuation first message ZIP attached previous=${continueFrom} next=${acquiredChatId}`);
          }
          if (acquiredChatId && (body.new_chat || requestedChatId)) {
            await recordChatBrowser(sql, acquiredChatId, runtime.name);
            await page.waitForTimeout(300);
            const firstSnapshot = await scrapeCurrentChat(page).catch(() => null);
            if (firstSnapshot?.id === acquiredChatId && body.new_chat) {
              await persistChat(sql, firstSnapshot, 0, new Map(), runtime.name);
            }
          }
          if (zipFollowup && !draft && acquiredChatId) {
            await ensureZipFollowupTable();
            if (body.new_chat) {
              await sql`INSERT INTO chats (id,title,url) VALUES (${acquiredChatId}::uuid,${"New chat"},${page.url()}) ON CONFLICT (id) DO NOTHING`;
            }
            if (body.zip_retries != null) {
              await sql`INSERT INTO chat_send_zip_settings(chat_id,retries) VALUES(${acquiredChatId}::uuid,${body.zip_retries})
                ON CONFLICT(chat_id) DO UPDATE SET retries=EXCLUDED.retries,updated_at=now()`;
            }
            const limit=body.zip_retries ?? 0;
            void (async () => {
              try {
                let userId: string | undefined;
                const findDeadline=Date.now()+120_000;
                while (Date.now()<findDeadline && !userId) {
                  const snapshot=await scrapeCurrentChat(page).catch(()=>null);
                  const newest=snapshot?.messages.filter(m=>m.role==="user").at(-1);
                  if (newest && newest.id !== preSendUserId &&
                      (sendExisting || !text.trim() || newest.content.includes(text.trim()))) userId=newest.id;
                  else await page.waitForTimeout(600);
                }
                if (userId) launchZipFollowup(page,acquiredChatId,userId,limit,body.zip_force_retries===true);
                else log.error(`[send/zip-followup] could not confirm new user turn chat=${acquiredChatId}; no monitoring started`);
              } catch(error) {log.error(`[send/zip-followup] startup failed chat=${acquiredChatId}: ${formatError(error)}`);}
            })();
          }
          return Response.json({ ok: true, chat_id: acquiredChatId, browser_name: runtime.name, url: page.url(), new_chat: Boolean(body.new_chat), draft, submitted: !draft, submission_confirmed: submission === "confirmed", submission_status: submission, zip_followup: zipFollowup });
        }

          if (url.pathname === "/files/download") {
          const chatId = normalizeUuid(body.chat_id || "");
          const identity = typeof (body as { identity?: unknown }).identity === "string"
            ? (body as { identity: string }).identity : "";
          if (!chatId || !identity || !body.directory) return Response.json({ error: "chat_id, identity and directory are required" }, { status: 400 });
          const existing = openConversationPages(runtimes).find((item) => item.chatId === chatId);
          const runtime = existing?.runtime ?? await ensureRuntimeForChat(chatId);
          // A temporary page must not steal virtual focus or stay open afterwards.
          const temporary = !existing;
          const targetPage = existing?.page ?? await runtime.context.newPage();
          try {
            if (temporary) {
              configurePage(targetPage, cfg);
              const target = await conversationUrl(sql,cfg,chatId);
              await targetPage.goto(target, { waitUntil: "domcontentloaded", timeout: cfg.browser?.navigation_timeout_ms ?? 45_000 });
              await waitForConversationReady(targetPage, chatId, cfg.browser?.navigation_timeout_ms ?? 45_000);
            }
            const current = await scrapeCurrentChat(targetPage);
            if (current?.id === chatId) {
              await upsertChat(sql, current, runtime.name);
              await indexChatFiles(sql, targetPage, current);
            }
            const saved = await downloadChatFile(targetPage, chatId, identity, path.resolve(body.directory));
            return Response.json({ ok: true, chat_id: chatId, path: saved });
          } finally {
            if (temporary) await targetPage.close().catch(() => {});
          }
        }
        const requestedChatId = normalizeUuid(body.chat_id || "");
        // Resolve virtual focus once per request; this preserves the exact page
        // selected across browser profiles and avoids a second fallback decision.
        let virtualTarget: ReturnType<typeof getVirtualFocus> | undefined;
        if (!requestedChatId) {
          try {
            virtualTarget = getVirtualFocus(focus, runtimes);
          } catch (error) {
            if (url.pathname === "/hook/run") return Response.json({
              error: "no virtual-focus conversation is available; open a chat first"
            }, { status: 409 });
            throw error;
          }
        }
        const runtime = requestedChatId ? await ensureRuntimeForChat(requestedChatId) : virtualTarget!.runtime;
        let page = requestedChatId
          ? openConversationPages([runtime]).find((item) => item.chatId === requestedChatId)?.page
          : virtualTarget!.page;
        if ((url.pathname === "/hook/run" || url.pathname === "/download-last-zip") && requestedChatId && !page) {
          page = await makePage(runtime);
          if (url.pathname === "/hook/run") {
            // Focus immediately, independently of the potentially slow navigation
            // and build. Do not await the window manager before starting work.
            setVirtualFocus(focus, runtime, page, "ctl");
            void page.bringToFront().catch((error) => log.warn(`[hook] focus failed: ${formatError(error)}`));
          }
          const target = await conversationUrl(sql,cfg,requestedChatId);
          await page.goto(target, { waitUntil: "domcontentloaded", timeout: cfg.browser?.navigation_timeout_ms ?? 45_000 });
          if (url.pathname !== "/hook/run") {
            await waitForConversationReady(page, requestedChatId, cfg.browser?.navigation_timeout_ms ?? 45_000);
          }
          await recordChatBrowser(sql, requestedChatId, runtime.name);
        }
        if (!page) return Response.json({ error: requestedChatId
          ? `chat ${requestedChatId} is not open in a watcher pane`
          : "no virtual-focus browser page is available; open a conversation first" }, { status: 404 });
        if (url.pathname === "/hook/run") {
          // With no chat_id, run against the conversation currently selected by
          // cross-browser virtual focus. A blank/new-chat page is not a valid target.
          const chatId = requestedChatId || normalizeUuid(page.url());
          if (!chatId) return Response.json({
            error: "virtual focus is not on a conversation; use `chatgpt-ctl open <chat>` or `chatgpt-ctl hook run <chat>` first"
          }, { status: 409 });
          // An explicit hook run selects the chat as soon as it is targeted,
          // before ZIP download or compilation. The focus request is deliberately
          // fire-and-forget so it cannot delay the command pipeline.
          if (requestedChatId) {
            setVirtualFocus(focus, runtime, page, "ctl");
            void page.bringToFront().catch((error) => log.warn(`[hook] focus failed: ${formatError(error)}`));
          }
          const hook = await loadChatHook(sql, chatId);
          if (!hook) return Response.json({ error: `no hook configured for ${chatId}` }, { status: 404 });
          // Use the same target as the header Play button, including answers
          // whose completion flag has not yet been persisted.
          const latest = body.pr === "latest" ? await latestPrForHeader(sql,chatId) : null;
          if (body.pr === "latest" && !latest)
            return Response.json({error:"No PR selected by the header; pass --pr URL to select an older PR"}, {status:409});
          const linked = body.pr === "latest" ? latest : body.pr ? (await sql`SELECT message_id,url FROM chat_pull_requests
            WHERE chat_id=${chatId} AND url=${body.pr} LIMIT 1`)[0] : null;
          if (body.pr && (!linked || !hook.enabled || !hook.prStages?.length))
            return Response.json({error:"PR must be linked in this chat and its PR hook enabled"}, {status:409});
          const execution=await acquireHook(chatId,linked?.url??"manual-zip",linked?.url??"Latest ZIP",sendGate.runningHooks,sendGate.activeHooks);
          if(!execution)return Response.json({ok:true,queued:true});
          let archive: string;
          let started=false;
          try {
            if (linked) {
              // The header can legitimately show UNKNOWN after a failed status
              // query. Verify the exact linked target before claiming/executing.
              if(page.isClosed()||normalizeUuid(page.url())!==chatId)
                return Response.json({error:"PR hook destination changed while queued"},{status:409});
              const current=await loadChatHook(sql,chatId);
              if(!current?.enabled||!current.prStages?.length||JSON.stringify(current)!==JSON.stringify(hook))
                return Response.json({error:"PR hook configuration changed while queued"},{status:409});
              const observation=await refreshPrState(sql,chatId,linked.url);
              if(!observation)return Response.json({error:"Unable to verify linked PR: "+(prStatusErrors.get(chatId+linked.url)??"GitHub status unavailable")},{status:503});
              if(observation.state!=="OPEN")return Response.json({error:"PR is "+observation.state+"; no hook run"},{status:409});
              assertHookActive(execution.controller.signal);
              if(page.isClosed()||normalizeUuid(page.url())!==chatId)
                return Response.json({error:"PR hook destination changed during verification"},{status:409});
              await sql`UPDATE chat_pull_requests SET claimed=true WHERE chat_id=${chatId} AND url=${linked.url}`;
              startHookProgress(chatId,linked.message_id,linked.url);started=true;prAutoNotice.delete(chatId);
              await runLinkedPr(sql,page,chatId,hook,linked.url,configPath,execution.controller.signal);
              return Response.json({ok:true,chat_id:chatId,pr:linked.url});
            }
            startHookProgress(chatId);started=true;
            archive = await runHookWithLastZip(page, chatId, hook, cfg, configPath, execution.controller.signal);
            finishHookProgress(chatId, "completed");
          } catch (error) {
            if(started)finishHookProgress(chatId, execution.controller.signal.aborted ? "aborted" : "failed", error);
            throw error;
          }
          finally {
            if (linked && started) void refreshPrState(sql,chatId,linked.url);
            await hookStateWrites.get(chatId);
            if (sendGate.runningHooks.get(chatId) === execution) {
              sendGate.runningHooks.delete(chatId);
              sendGate.activeHooks.delete(chatId);
            }
            execution.finish();
          }
          setVirtualFocus(focus, runtime, page, "ctl");
          return Response.json({ ok: true, chat_id: chatId, browser_name: runtime.name, archive, url: page.url() });
        }
        if (url.pathname === "/download-last-zip") {
          if (requestedChatId) {
            setVirtualFocus(focus, runtime, page, "ctl");
            await page.bringToFront();
          }
          const directory = body.directory
            ? path.resolve(body.directory)
            : resolveFromConfig(configPath, cfg.downloads?.directory || "./var/downloads");
          const currentChatId = requestedChatId || normalizeUuid(page.url()) || undefined;
          const saved = await downloadLastZip(page, directory);
          if (!saved) throw new Error("no assistant ZIP is available for download");
          if (body.extract_to) {
            const extractTo = path.resolve(body.extract_to);
            const listing = await commandOutput(["unzip", "-Z1", saved]);
            if (listing.code !== 0) throw new Error(`cannot list downloaded ZIP entries: ${listing.stderr}`);
            const entries = listing.stdout.split(/\r?\n/).filter(Boolean);
            for (const entry of entries) {
              const normalized = entry.replace(/\\/g, "/");
              if (normalized.startsWith("/") || /^[A-Za-z]:/.test(normalized) || normalized.split("/").some((part) => part === "..")) {
                throw new Error(`unsafe ZIP entry path: ${entry}`);
              }
            }
            await mkdir(extractTo, { recursive: true });
            const topLevel = new Set(entries.map((entry) => entry.replace(/\\/g, "/").split("/")[0]).filter(Boolean));
            const singleRoot = topLevel.size === 1 ? [...topLevel][0]! : null;
            const flattenRoot = Boolean(singleRoot && entries.some((entry) => entry.replace(/\\/g, "/").startsWith(`${singleRoot}/`)));
            if (flattenRoot && singleRoot) {
              const staging = await mkdtemp(path.join(extractTo, ".chatgpt-ctl-unzip-"));
              try {
                const extracted = await commandOutput(["unzip", "-o", "-q", saved, "-d", staging]);
                if (extracted.code !== 0) throw new Error(`ZIP extraction failed: ${extracted.stderr}`);
                const rootDir = path.join(staging, singleRoot);
                await mergeDirectoryContents(rootDir, extractTo);
                log.info(`[download] flattened and merged single root folder '${singleRoot}' from ${saved} into ${extractTo}`);
              } finally {
                await rm(staging, { recursive: true, force: true });
              }
            } else {
              const extracted = await commandOutput(["unzip", "-o", "-q", saved, "-d", extractTo]);
              if (extracted.code !== 0) throw new Error(`ZIP extraction failed: ${extracted.stderr}`);
            }
            log.info(`[download] extracted ${saved} to ${extractTo}`);
            return Response.json({ ok: true, path: saved, browser_name: runtime.name, extracted_to: extractTo, flattened: flattenRoot });
          }
          return Response.json({ ok: true, path: saved, browser_name: runtime.name });
        }
        return new Response("not found", { status: 404 });
      } catch (error) {
        log.error(`[ctl] request failed: ${formatError(error)}`);
        return Response.json({ error: formatError(error) }, { status: 500 });
      }
    },
  });
  log.info(`[ctl] listening on http://${CONTROL_HOST}:${server.port} (${runtimes.length} browser profile(s))`);
  return server;
}

/** Produce a freshly validated project snapshot before creating a continuation chat. */
async function createContinuationArchive(configPath: string, hook: ChatHook): Promise<string> {
  const folder = path.resolve(resolveFromConfig(configPath, hook.folder));
  const archive = path.join(os.homedir(), "zips", `${path.basename(folder)}.zip`);
  const started = Date.now();
  log.info(`[rollover] archive START cwd=${folder} command='wcz .'`);
  const userShell = process.env.SHELL && existsSync(process.env.SHELL) ? process.env.SHELL : "sh";
  const shellFlag = /(?:^|\/)(?:zsh|bash|fish)$/.test(userShell) ? "-ic" : "-lc";
  const proc = Bun.spawn([userShell, shellFlag, "wcz ."], {cwd: folder, stdout: "pipe", stderr: "pipe"});
  const [exit, stdout, stderr] = await Promise.all([
    proc.exited, new Response(proc.stdout).text(), new Response(proc.stderr).text(),
  ]);
  if (exit !== 0) throw new Error(`wcz . exited ${exit}: ${(stderr || stdout).slice(-1200)}`);
  const info = await stat(archive);
  if (!info.isFile() || info.size < 4 || info.mtimeMs < started - 2500)
    throw new Error(`wcz . did not refresh expected archive ${archive}`);
  const f = await open(archive, "r");
  try {
    const bytes = Buffer.alloc(4);
    await f.read(bytes, 0, 4, 0);
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || ![3, 5, 7].includes(bytes[2]))
      throw new Error(`archive is not a ZIP: ${archive}`);
  } finally { await f.close(); }
  const zipCheck = await commandOutput(["unzip", "-tqq", archive]);
  if (zipCheck.code !== 0) throw new Error(`archive failed integrity check: ${zipCheck.stderr || zipCheck.stdout}`);
  log.info(`[rollover] archive VERIFIED file=${archive} bytes=${info.size}`);
  return archive;
}

async function transferContinuationHook(sql: Sql, previousId: string, nextId: string): Promise<void> {
  await sql`INSERT INTO chat_hooks (chat_id, folder, child_folder, nix_flake, clipboard_command, build_command, stages, pr_stages, enabled)
    SELECT ${nextId}::uuid, folder, child_folder, nix_flake, clipboard_command, build_command, stages, pr_stages, enabled
    FROM chat_hooks WHERE chat_id=${previousId}::uuid
    ON CONFLICT (chat_id) DO NOTHING`;
}

async function ensureChatLinkSchema(sql: Sql): Promise<void> {
  await sql.unsafe(`CREATE TABLE IF NOT EXISTS chatgpt_watcher_chat_links (
    previous_chat_id uuid PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
    next_chat_id uuid NOT NULL UNIQUE REFERENCES chats(id) ON DELETE CASCADE,
    draft_ready boolean NOT NULL DEFAULT true,
    archive_created boolean NOT NULL DEFAULT false,
    archive_path text,
    last_error text,
    linked_at timestamptz NOT NULL DEFAULT now(),
    CHECK (previous_chat_id <> next_chat_id)
  )`);
}

/** Only examine visible application controls, never message bodies. A quoted
 * 'conversation too long' inside chat content must not start a new chat. */
async function hasConversationLengthLimit(page: Page): Promise<boolean> {
  return page.evaluate((patternSource) => {
    const phrase = new RegExp(patternSource, "i");
    const candidates = document.querySelectorAll('[role="alert"], [role="status"], [role="dialog"], [data-testid*="conversation-limit"], [data-testid*="chat-limit"], [data-testid*="max-length"], [data-testid*="conversation-too-long"], [data-testid*="composer-error"], form [class*="error"], [data-testid="conversation-turn-limit"], main [class*="notice"], main [class*="warning"], form button, footer');
    for (const element of candidates) {
      if (element.closest('[data-message-author-role], article[data-testid*="conversation-turn"]')) continue;
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height || getComputedStyle(element).visibility === "hidden") continue;
      if (phrase.test((element.textContent || "").slice(0, 800))) return true;
    }
    // Some versions render a non-alert banner next to the composer. Limit
    // traversal to its nearby wrappers: full chat DOM traversal each poll can
    // freeze very long conversations (the exact problem we're fixing).
    const composer = document.querySelector('#prompt-textarea, [data-testid="prompt-textarea"], textarea[placeholder]');
    let wrapper = composer?.parentElement;
    for (let depth = 0; depth < 6 && wrapper; depth++, wrapper = wrapper.parentElement) {
      const leaves = wrapper.querySelectorAll('span, p, button');
      if (leaves.length > 180) break;
      for (const node of leaves) {
        if (node.children.length || node.closest('[data-message-author-role], article[data-testid*="conversation-turn"]')) continue;
        const label = (node.textContent || '').trim();
        if (label.length < 12 || label.length > 230 || !phrase.test(label)) continue;
        const rect = node.getBoundingClientRect();
        if (rect.width && rect.height && getComputedStyle(node).visibility !== 'hidden') return true;
      }
    }
    // ChatGPT can show the limit as a disabled composer placeholder.
    if (composer) {
      const placeholder = composer.getAttribute('placeholder') || composer.getAttribute('data-placeholder') || '';
      if (phrase.test(placeholder)) return true;
    }
    return false;
  }, conversationLengthLimitPattern.source);
}

async function watch(cfg: Config, configPath: string) {
  driveSettings=driveShareConfig(cfg.drive_share,configPath);
  driveService=driveSettings.enabled?createDriveShare(driveSettings,args=>commandOutput(args,undefined,undefined,60000),(name,error)=>log.warn(`[drive-share] ${name}: ${formatError(error)}`)):undefined;
  const sql = openDb(cfg);
  await ensureHookSchema(sql);
  await restoreHookStates(sql);
  await sql.unsafe(GENERATION_SCHEMA);
  playNotification = createSoundPlayer(cfg.sounds, configPath, message => log.warn(message));
  const answerSounds = createAnswerSounds(event => playNotification(event));
  await ensureChatLinkSchema(sql);
  await ensureRetrySchema(sql);
  await ensureBrowserSchema(sql);
  await ensureChatFilesSchema(sql);
  const pollMs = Math.max(500, cfg.chatgpt.poll_ms ?? 1500);
  const settleMs = cfg.chatgpt.complete_settle_ms ?? 800;
  const profiles = await discoverBrowserProfiles(cfg, configPath);
  const runtimes: BrowserRuntime[] = [];
  const focus: VirtualFocus = { at: 0, source: "manual", pageFocusAt: new WeakMap<Page, number>(), restoring: true };
  try {
    for (const profile of profiles) {
      const allowed = await browserStartupEnabled(sql, profile.name);
      await registerBrowser(sql, profile);
      if (!allowed) {
        log.info(`[watch] browser=${profile.name} stays closed (manual close persisted)`);
        continue;
      }
      const context = await launchContext(cfg, configPath, cfg.browser?.headless ?? false, profile.name);
      runtimes.push({ ...profile, context, lastFocusAt: 0 });
    }
  } catch (error) {
    await Promise.all(runtimes.map((runtime) => runtime.context.close().catch(() => undefined)));
    await sql.end();
    throw error;
  }
  const sessionPersistence = createOpenChatSessionPersistence(sql, runtimes, focus);
  focus.onChange = (reason) => sessionPersistence.schedule(reason);

  const prevIncomplete = new Map<string, number>();
  const lastSeenChatByPage = new WeakMap<Page, string>();
  const readyChatByPage = new WeakMap<Page, string>();
  const initialReadySamples = new WeakMap<Page, InitialReadySample>();
  const baselineAssistantTurnByChat = new Map<string, number | null>();
  const baselineUserTurnByChat = new Map<string, number | null>();
  const baselineUserMessageByChat = new Map<string, string | null>();
  const baselineUserSequenceByChat = new Map<string, number | null>();
  let controlServer: ReturnType<typeof Bun.serve> | undefined;
  const activeRollovers = new Set<string>();
  const rolloverRetryAt = new Map<string, number>();
  const rolloverChats = async (runtime: BrowserRuntime, old: ScrapedChat, hook: ChatHook, oldPage: Page) => {
    if (pagesReadingAttachmentHistory.has(oldPage) || activeRollovers.has(old.id) || Date.now() < (rolloverRetryAt.get(old.id) || 0)) return;
    activeRollovers.add(old.id);
    let successor: Page | undefined;
    let handoffDir: string | undefined;
    try {
      const existing = await sql`SELECT next_chat_id::text AS next_id, draft_ready, archive_path
        FROM chatgpt_watcher_chat_links WHERE previous_chat_id=${old.id}::uuid`;
      if (existing.length && existing[0]!.draft_ready) return;
      // A new successor must receive the ZIP in its FIRST user message. Never
      // manufacture a separate setup turn and attach to a second draft.
      if (existing.length) {
        log.warn(`[rollover] previous=${old.id} already has an unfinished successor=${existing[0]!.next_id}; refusing to create duplicate`);
        return;
      }
      // Capture the last exchange before creating a new tab or running wcz.
      // A stale database order is never sufficient evidence for rollover.
      let live = await scrapeCurrentChat(oldPage).catch(() => null);
      if (!live || live.id !== old.id || !live.tailMounted) {
        // Unlike the shell gate, this is a one-off history handoff before
        // leaving an exhausted chat. Mount the actual tail, not an old window.
        pagesReadingAttachmentHistory.add(oldPage);
        try {
          await scrollChatHistoryToBottom(oldPage);
          live = await scrapeCurrentChat(oldPage).catch(() => null);
        } finally { pagesReadingAttachmentHistory.delete(oldPage); }
      }
      if (!live || live.id !== old.id || normalizeUuid(oldPage.url()) !== old.id || !live.tailMounted)
        throw new Error('cannot verify latest conversation tail; refusing to create a successor with stale history');
      const liveExchange = lastExchange(live.messages);
      const lastMessage = live.messages.at(-1);
      // A tail containing just the answer is valid only if the native key
      // identifies an existing question. Do not pair it with an arbitrary row.
      const expectedQuestion = lastMessage?.role === 'assistant' && lastMessage.questionId
        ? lastMessage.questionId : liveExchange?.question.id;
      if (!expectedQuestion || (!live.messages.some(m=>m.id===expectedQuestion && m.role==='user') &&
        !(await sql`SELECT 1 FROM messages WHERE chat_id=${old.id}::uuid AND id=${expectedQuestion}::uuid AND role='user'`).length))
        throw new Error('cannot identify the last question; rescan the exhausted conversation');
      await persistChat(sql, live, 0, new Map(), runtime.name);
      const indexed = await sql`WITH last_question AS (
        SELECT sequence,first_seen_at,id FROM messages WHERE chat_id=${old.id}::uuid AND role='user'
        ORDER BY sequence DESC,first_seen_at DESC,id DESC LIMIT 1
      ) SELECT m.id::text AS id,m.role,m.content,m.completed FROM messages m CROSS JOIN last_question q
        WHERE m.chat_id=${old.id}::uuid AND m.role IN ('user','assistant')
          AND (m.sequence,m.first_seen_at,m.id) >= (q.sequence,q.first_seen_at,q.id)
        ORDER BY m.sequence,m.first_seen_at,m.id` as unknown as ScrapedMessage[];
      if (lastExchange(indexed)?.question.id !== expectedQuestion)
        throw new Error('cannot verify the last question and answer; rescan the exhausted conversation');
      const handoff = continuationHandoff({chatId:old.id,url:old.url,title:old.title,
        messages:liveExchange?.question.id === expectedQuestion ? live.messages : [], indexed,
        nearEnd:liveExchange?.question.id === expectedQuestion});
      const archive = await createContinuationArchive(configPath, hook);
      handoffDir = await mkdtemp(path.join(os.tmpdir(), "ctl-continuation-"));
      const handoffPath = path.join(handoffDir, "previous-question-and-answer.txt");
      await writeFile(handoffPath, handoff, {encoding:"utf8",mode:0o600});
      const projectRows = await sql`SELECT project_id FROM chatgpt_watcher_project_scans
        WHERE chat_id=${old.id}::uuid AND browser_name=${runtime.name}
        ORDER BY updated_at DESC LIMIT 1`;
      const project = projectRows[0]?.project_id || await projectForBrowser(sql, runtime.name);
      const target = new URL(project ? `/g/${project}/project` : "/", cfg.chatgpt.url).toString();
      successor = await runtime.context.newPage();
      configurePage(successor, cfg);
      attachNetworkDebug(successor, cfg);
      await successor.goto(target, {waitUntil:"domcontentloaded", timeout:cfg.browser?.navigation_timeout_ms ?? 45000});
      await successor.locator('#prompt-textarea:visible, [data-composer-markdown][contenteditable="true"]:visible, [contenteditable="true"][role="textbox"]:visible, textarea:visible').last()
        .waitFor({state:"visible",timeout:30000});
      const opening = `Continuing the previous conversation: ${await conversationUrl(sql,cfg,old.id)}. ` +
        `The previous chat reached its length limit. The current project snapshot is attached. ` +
        `The separate previous-question-and-answer.txt contains the last recorded exchange from the old chat. ` +
        `Read it for context, then continue development using the attached ZIP as the project baseline. ` +
        `Do not assume an incomplete or missing previous answer was completed.`;
      try {
        await sendInPage(successor, opening, undefined, [archive, handoffPath], true);
      } catch (error) {
        await successor.waitForFunction(() => /\/(?:c|local)\/[0-9a-f]{8}-[0-9a-f-]{27,}/i.test(location.pathname),
          null, {timeout:7000}).catch(() => undefined);
        if (!normalizeUuid(successor.url()) || normalizeUuid(successor.url()) === old.id) throw error;
        log.warn(`[rollover] first message acknowledgement uncertain but new URL exists: ${successor.url()}`);
      }
      await successor.waitForFunction(() => /\/(?:c|local)\/[0-9a-f]{8}-[0-9a-f-]{27,}/i.test(location.pathname), null, {timeout:45000});
      const nextId = normalizeUuid(successor.url());
      if (!nextId || nextId === old.id) throw new Error('successor chat has no distinct UUID after first message');
      await upsertChat(sql, {id:nextId, title:`Continuation of ${old.title}`,
        url:successor.url(), messages:[], isStreaming:false}, runtime.name);
      await sql.begin(async tx => {
        await tx`INSERT INTO chatgpt_watcher_chat_links (previous_chat_id,next_chat_id,draft_ready,archive_created,archive_path)
          VALUES (${old.id}::uuid,${nextId}::uuid,true,true,${archive})`;
        await transferContinuationHook(tx as Sql, old.id, nextId);
      });
      await recordChatBrowser(sql, nextId, runtime.name);
      setVirtualFocus(focus, runtime, successor, "ctl");
      void successor.bringToFront().catch(() => {});
      log.info(`[rollover] COMPLETE previous=${old.id} next=${nextId} first_message_zip=${archive} handoff=previous-question-and-answer.txt`);
    } catch (err) {
      rolloverRetryAt.set(old.id, Date.now()+60_000);
      await sql`UPDATE chatgpt_watcher_chat_links SET last_error=${String(err).slice(0,2000)}
        WHERE previous_chat_id=${old.id}::uuid`.catch(()=>{});
      log.error(`[rollover] chat=${old.id} failed (retry in 60s): ${formatError(err)}`);
    } finally {
      activeRollovers.delete(old.id);
      // Keep upload backing files available until the successor closes, even
      // when the first-message acknowledgement was uncertain.
      if (handoffDir) {
        const dir = handoffDir;
        const cleanup = () => void rm(dir, {recursive:true,force:true}).catch(() => {});
        if (successor && !successor.isClosed()) successor.once("close", cleanup);
        else cleanup();
      }
    }
  };
  const handledHookDownloads = new Set<string>();
  // An automatic ZIP may become downloadable minutes after its link appears.
  // Keep first-seen eligibility across polls; never blacklist a transient failure.
  const pendingZipDownloads = new Map<string, { attempts: number; firstAt: number; nextAt: number }>();
  const initializedHookChats = new Set<string>();
  // Newly completed assistant message ids are retained briefly because the
  // downloadable ZIP control can render a poll or two after its message.
  const pendingHookMessages = new Map<string, Map<string, number>>();
  // Multiple open panes can show the same conversation. Never run its hook twice concurrently.
  const activeHookChats = new Set<string>();
  // Independent of ZIP retention, which can expire or be consumed by an
  // attachment on the very same answer. Only verified live/new tail turns arm PRs.
  const prTurns = new Map<string,PrTurnEligibility>();
  const prScheduling = new Set<string>();
  function rememberPrTurn(chat:ScrapedChat, initialized:boolean, completedIds:ReadonlySet<string> = new Set()) {
    if(rescanHookQuarantine.has(chat.id))return;
    const evidence=generationEvidence(chat);
    const assistant=evidence.assistantId?chat.messages.find(m=>m.id===evidence.assistantId):undefined;
    const before=prTurns.get(chat.id);
    const next=prTurnEligibility(before,evidence,assistant?.completed===true,
      initialized&&!!assistant&&completedIds.has(assistant.id));
    if(next){
      if(before?.questionId!==next.questionId||before?.assistantId!==next.assistantId)prAutoNotice.delete(chat.id);
      prTurns.set(chat.id,next);
    }
  }
  async function pollPullRequest(page: Page, chat: ScrapedChat, hook: ChatHook) {
    const id=chat.id,evidence=generationEvidence(chat);
    const assistant=evidence.assistantId?chat.messages.find(m=>m.id===evidence.assistantId):undefined;
    if(!hook.prStages?.length||!evidence.tail||evidence.streaming||!assistant?.completed||
        rescanHookQuarantine.has(id)||pagesReadingAttachmentHistory.has(page))return;
    const links=pullLinks(assistant);
    if(!links.length)return;
    const previous=hookProgressByChat.get(id);
    const fresh=prTurns.get(id)?.assistantId===assistant.id.toLowerCase();
    const failed=previous?.status==="failed"&&!!previous.pr&&links.includes(previous.pr);
    if(!fresh&&!failed)return;
    const schedulingKey=id+":"+assistant.id;
    if(prScheduling.has(schedulingKey))return;
    prScheduling.add(schedulingKey);
    let execution:RunningHook|null=null;
    let started=false;
    let pr:string|undefined;
    let retry=false;
    const routeValid=()=>!page.isClosed()&&normalizeUuid(page.url())===id&&
      !rescanHookQuarantine.has(id)&&!pagesReadingAttachmentHistory.has(page);
    const notice=(reason:string)=>{
      if(prAutoNotice.get(id)!==reason){prAutoNotice.set(id,reason);log.info(`[hook] PR chat=${id}: ${reason}`);}
    };
    try {
      if(!routeValid())return;
      if(fresh){
        const rows=await sql`SELECT p.url,p.state,EXISTS(
          SELECT 1 FROM chat_pull_requests q WHERE q.chat_id=p.chat_id AND q.url=p.url AND q.claimed
        ) AS claimed FROM chat_pull_requests p WHERE p.chat_id=${id} AND p.message_id=${assistant.id}`;
        // Every candidate must be from this exact completed answer. Older
        // merged/closed or already claimed links cannot block its new PR.
        const candidates=rows.filter(r=>links.includes(r.url)&&!r.claimed&&!["MERGED","CLOSED"].includes(r.state));
        if(candidates.length){
          const statuses=await Promise.all(candidates.map(async r=>({
            url:r.url,state:(await autoPrObservation(sql,id,r.url))?.state??"UNKNOWN"
          })));
          const selected=selectOpenPr(statuses);
          if(!selected.url){notice(selected.reason??"No unclaimed open PR");return;}
          pr=selected.url;
        }
      }
      if(!pr&&failed){
        // A failed build stays claimed until a new head or a draft-to-ready
        // transition is positively verified, as before.
        const oldPr=previous!.pr!;
        const observed=await autoPrObservation(sql,id,oldPr,Date.parse(previous!.completed_at??previous!.started_at));
        if(!observed||!previous!.assistant_id)return;
        if(!changedPrRevision(failedPrRevision(previous,hookTraceByChat.get(id)??[]),observed))return;
        pr=oldPr;retry=true;
      }
      if(!pr){prAutoNotice.delete(id);return;}
      if(!routeValid())return;
      // Do not claim before acquiring the queue slot and revalidating. A
      // transient status error, navigation or duplicate pane otherwise loses
      // the PR permanently without ever running its hook.
      execution=await acquireHook(id,pr,pr,runningHooks,activeHookChats);
      if(!execution||!routeValid())return;
      const currentHook=await loadChatHook(sql,id);
      if(!currentHook?.enabled||!currentHook.prStages?.length||JSON.stringify(currentHook)!==JSON.stringify(hook))return;
      const observation=await refreshPrState(sql,id,pr);
      if(!observation){notice("Waiting for GitHub PR status verification: "+pr);return;}
      if(observation.state!=="OPEN"){prAutoNotice.delete(id);return;}
      if(!routeValid()||execution.controller.signal.aborted)return;
      if(retry){
        if(hookProgressByChat.get(id)!==previous||!changedPrRevision(failedPrRevision(previous,hookTraceByChat.get(id)??[]),observation))return;
        const key=observation.headRefOid+(observation.isDraft?":draft":":ready");
        const claimed=await sql`UPDATE chat_pull_requests SET retry_key=${key}
          WHERE chat_id=${id} AND message_id=${previous!.assistant_id} AND url=${pr}
          AND state='OPEN' AND retry_key IS DISTINCT FROM ${key} RETURNING url`;
        if(!claimed.length)return;
      }else{
        const claimed=await sql`UPDATE chat_pull_requests SET claimed=true
          WHERE chat_id=${id} AND message_id=${assistant.id} AND url=${pr} AND NOT claimed
          AND state='OPEN' AND NOT EXISTS
            (SELECT 1 FROM chat_pull_requests WHERE chat_id=${id} AND url=${pr} AND claimed)
          RETURNING url`;
        if(!claimed.length)return;
      }
      prAutoNotice.delete(id);
      answerSounds.transition(id,assistant.id);
      startHookProgress(id,assistant.id,pr);started=true;
      await runLinkedPr(sql,page,id,hook,pr,configPath,execution.controller.signal);
    } catch (error) {
      if(started)finishHookProgress(id,execution?.controller.signal.aborted?"aborted":"failed",error);
      log.error(`[hook] PR pipeline failed chat=${id}: ${formatError(error)}`);
    } finally {
      if(started&&pr)void refreshPrState(sql,id,pr);
      if(execution){
        await hookStateWrites.get(id);
        if(runningHooks.get(id)===execution){runningHooks.delete(id);activeHookChats.delete(id);}
        execution.finish();
      }
      prScheduling.delete(schedulingKey);
    }
  }
  const runningHooks = new Map<string, RunningHook>();
  const hookCheckedAssistantByChat = new Map<string, string>();
  const retryClickCooldowns = new Map<string, number>();
  const deliveryRetryState = new Map<string, { attempts: number; lastAttempt: number; absentPolls: number }>();
  // Per-question backoff survives DOM removal, retry regeneration and tab close.
  const streamErrorRetries = createStreamRetryTracker();
  const closedContexts = new WeakSet<BrowserContext>();
  const manualVerificationContexts = new WeakSet<BrowserContext>();
  const manualVerificationBrowsers = new Set<string>();
  let stopping = false;
  const attachBrowserClose = (runtime: BrowserRuntime) => {
    runtime.context.on("close", () => {
      closedContexts.add(runtime.context);
      runtime.activePage = undefined;
      if (stopping || manualVerificationContexts.has(runtime.context)) return;
      // Remove the runtime from the active set: /status and ctl chats must
      // immediately reflect only live browser panes.
      const index = runtimes.indexOf(runtime);
      if (index >= 0) runtimes.splice(index, 1);
      if (focus.runtime === runtime) {
        focus.runtime = undefined;
        focus.page = undefined;
      }
      void setBrowserStartupEnabled(sql, runtime.name, false).catch((err) =>
        log.error(`[watch] cannot persist browser closure ${runtime.name}: ${formatError(err)}`));
      sessionPersistence.schedule("browser-closed");
      log.info(`[watch] browser=${runtime.name} closed by user; will remain closed on restart`);
    });
  };
  for (const runtime of runtimes) attachBrowserClose(runtime);

  /** Hand control to a non-automated Chromium using the exact same profile. */
  const resolveCaptchaManually = async (runtime: BrowserRuntime, reason: string): Promise<void> => {
    if (stopping || manualVerificationBrowsers.has(runtime.name)) return;
    manualVerificationBrowsers.add(runtime.name);
    const originalContext = runtime.context;
    const originalPages = originalContext.pages().filter((page) => !page.isClosed());
    const originalUrls = originalPages.map((page) => page.url())
      .filter((url) => /^https?:\/\//.test(url));
    const focusedUrl = focus.runtime === runtime ? focus.page?.url() : undefined;
    const targetUrl = originalUrls.find((url) => normalizeUuid(url)) ??
      originalUrls.find((url) => url.startsWith(new URL(cfg.chatgpt.url).origin)) ?? cfg.chatgpt.url;
    log.warn(`[captcha] detected browser=${runtime.name} reason=${reason}; pausing automated browsing`);
    try {
      // This flush occurs while tabs are still alive, preserving chat order and
      // virtual focus across the automation/manual-browser boundary.
      sessionPersistence.schedule('captcha-handoff');
      await sessionPersistence.flush();
      manualVerificationContexts.add(originalContext);
      // Browser profile locks require the automated process to exit first.
      await originalContext.close();
      log.warn(`[captcha] browser=${runtime.name} closed automation; opening NORMAL Chromium for manual verification`);
      log.warn(`[captcha] resolve the challenge, then CLOSE the normal browser window to resume the watcher`);
      await login(cfg, configPath, runtime.name, targetUrl);
      if (stopping) return;
      const replacement = await launchContext(cfg, configPath, cfg.browser?.headless ?? false, runtime.name);
      runtime.context = replacement;
      runtime.activePage = undefined;
      attachBrowserClose(runtime);
      await installFocusTracking(runtime, focus, cfg, sql, configPath);
      const tabs = replacement.pages().filter((page) => !page.isClosed());
      const desired = originalUrls.length ? originalUrls : [targetUrl];
      // Rebuild each previous tab in order without creating duplicate blank tabs.
      for (let i = 0; i < desired.length; i++) {
        const tab = tabs[i] ?? await replacement.newPage();
        configurePage(tab, cfg);
        await tab.goto(desired[i]!, { waitUntil: 'domcontentloaded', timeout: cfg.browser?.navigation_timeout_ms ?? 45_000 });
        attachNetworkDebug(tab, cfg);
        if (desired[i] === focusedUrl || (!runtime.activePage && desired[i] === targetUrl)) {
          runtime.activePage = tab;
        }
      }
      runtime.activePage ??= replacement.pages().find((page) => !page.isClosed());
      if (runtime.activePage && focusedUrl) setVirtualFocus(focus, runtime, runtime.activePage, 'ctl');
      await setBrowserStartupEnabled(sql, runtime.name, true);
      sessionPersistence.schedule('captcha-resumed');
      log.info(`[captcha] resumed browser=${runtime.name} tabs=${desired.length} after manual verification`);
    } catch (error) {
      log.error(`[captcha] manual verification failed for browser=${runtime.name}: ${formatError(error)}`);
      // An unattended retry must never launch a second automated browser on
      // the locked/broken profile. Leave this browser paused for explicit retry.
      const i = runtimes.indexOf(runtime);
      if (i >= 0) runtimes.splice(i, 1);
      if (focus.runtime === runtime) { focus.runtime = undefined; focus.page = undefined; }
      await setBrowserStartupEnabled(sql, runtime.name, false).catch(() => undefined);
    } finally {
      manualVerificationBrowsers.delete(runtime.name);
    }
  };

  // Explicit ctl open/send may revive a closed profile, but ordinary scans
  // and watcher startup will never do so.
  const openingRuntimes = new Map<string, Promise<BrowserRuntime>>();
  const ensureRuntimeForChat = async (chatId: string): Promise<BrowserRuntime> => {
    const existing = openConversationPages(runtimes).find((item) => item.chatId === chatId);
    if (existing) return existing.runtime;
    const preferredName = await browserNameForChat(sql, chatId) ?? "default";
    const profile = profiles.find((item) => item.name === preferredName)
      ?? profiles.find((item) => item.name === "default") ?? profiles[0];
    if (!profile) throw new Error("no browser profile is configured");
    const active = runtimes.find((item) => item.name === profile.name);
    if (active) return active;
    const inFlight = openingRuntimes.get(profile.name);
    if (inFlight) return inFlight;
    const opening = (async () => {
      const context = await launchContext(cfg, configPath, cfg.browser?.headless ?? false, profile.name);
      const runtime: BrowserRuntime = { ...profile, context, lastFocusAt: 0 };
      runtimes.push(runtime);
      attachBrowserClose(runtime);
      try {
        runtime.activePage = await getPage(context);
        await installFocusTracking(runtime, focus, cfg, sql, configPath);
        attachNetworkDebug(runtime.activePage, cfg);
        await setBrowserStartupEnabled(sql, profile.name, true);
        sessionPersistence.schedule("ctl-browser-reopened");
        log.info(`[watch] reopened browser=${profile.name} for chat=${chatId}`);
        return runtime;
      } catch (err) {
        await context.close().catch(() => undefined);
        throw err;
      }
    })();
    openingRuntimes.set(profile.name, opening);
    try { return await opening; }
    finally { openingRuntimes.delete(profile.name); }
  };

  const isClosedTargetError = (error: unknown) =>
    /(?:target page, context or browser has been closed|browser has been closed|target closed|context closed|page closed)/i.test(formatError(error));

  const stop = async () => {
    if (stopping) return;
    stopping = true;
    log.info("\n[watch] stopping...");
    controlServer?.stop(true);
    try {
      sessionPersistence.schedule("watch-shutdown");
      const savedCount = await sessionPersistence.flush();
      log.info(`[watch] saved ${savedCount} open chat(s) for the next launch`);
    } catch (error) {
      log.error(`[watch] failed to save open-chat session: ${formatError(error)}`);
    }
    for (const [chatId, execution] of runningHooks) {
      if (hookProgressByChat.get(chatId)?.status !== "running") continue;
      execution.controller.abort();
      finishHookProgress(chatId, "aborted", "Watcher stopped before hook completion");
    }
    await Promise.all(runtimes.map((runtime) => runtime.context.close().catch(() => undefined)));
    await flushHookStates();
    hookStateSql = undefined;
    await sql.end();
    process.exit(0);
  };
  process.on("SIGINT", stop);
  process.on("SIGTERM", stop);

  try {
    // Attach focus tracking before navigating restored pages so manually focused
    // tabs continue to update virtual focus across all browser profiles.
    for (const runtime of runtimes) {
      runtime.activePage = await getPage(runtime.context);
      await installFocusTracking(runtime, focus, cfg, sql, configPath);
      attachNetworkDebug(runtime.activePage, cfg);
    }

    const restoredCount = await restoreOpenChatSession(sql, runtimes, focus, cfg);
    let initialTotal = 0;
    for (const runtime of runtimes) {
      if (!runtime.activePage || runtime.activePage.isClosed()) {
        runtime.activePage = await getPage(runtime.context);
      }
      const initialPages = runtime.context.pages().filter((page) => !page.isClosed());
      let verification: string | null = null;
      for (const candidate of initialPages) {
        verification = await activeBrowserChallenge(candidate);
        if (verification) break;
      }
      if (!verification) await ensureCurrentChatGPTPage(runtime.activePage, cfg);
      if (verification) {
        await resolveCaptchaManually(runtime, verification);
        if (!runtime.activePage) continue;
      }
      const sidebarChats = await syncSidebarChats(runtime.activePage, sql, true, runtime.name);
      initialTotal += sidebarChats.length;
      log.info(`[watch] browser=${runtime.name} synchronized ${sidebarChats.length} sidebar chats`);
    }
    const initialFocus = runtimes.find((runtime) => runtime.name === "default") ?? runtimes[0];
    if (!focus.page && initialFocus?.activePage) setVirtualFocus(focus, initialFocus, initialFocus.activePage, "ctl");
    // Until this point, navigation and browser startup focus events are ignored.
    // The saved target is authoritative even when another pane opened last.
    focus.restoring = false;
    // Startup restore is complete: commit the authoritative post-restore
    // snapshot now, then keep it current from browser page/focus events.
    sessionPersistence.resume();
    sessionPersistence.schedule("watch-startup");
    await sessionPersistence.flush();
    log.info(`[watch] restored ${restoredCount} previously open chat pane(s)`);
    controlServer = startControlServer(runtimes, focus, cfg, configPath, sql, ensureRuntimeForChat,
      { activeHooks: activeHookChats, pendingZips: pendingZipDownloads, checkedAssistants: hookCheckedAssistantByChat, runningHooks, pendingHookMessages, streamRetries: streamErrorRetries });
    log.info(`[watch] synchronized ${initialTotal} sidebar chats across ${runtimes.length} browser profile(s)`);
    log.info(`[watch] poll=${pollMs}ms settle=${settleMs}ms multi-pane and multi-browser enabled`);

    while (true) {
      try {
        const entries: Array<{ runtime: BrowserRuntime; page: Page }> = [];
        for (const runtime of runtimes) {
          if (closedContexts.has(runtime.context)) continue;
          let pages: Page[];
          try {
            pages = runtime.context.pages().filter((page) => !page.isClosed());
            // A user closing all tabs must not cause the watcher to reopen one.
            if (!pages.length) {
              runtime.activePage = undefined;
              continue;
            }
            if (!runtime.activePage || runtime.activePage.isClosed() || !pages.includes(runtime.activePage)) {
              runtime.activePage = pages[0];
            }
            // Test every live tab (the challenge may be in a background chat).
            let verification: string | null = null;
            for (const page of pages) {
              verification = await activeBrowserChallenge(page);
              if (verification) break;
            }
            if (verification) {
              await resolveCaptchaManually(runtime, verification);
              continue; // Next poll uses the restored browser/tab objects.
            }
            if (runtime.activePage) {
              await syncSidebarChats(runtime.activePage, sql, false, runtime.name);
            }
            // Prevent extra panes for the same conversation from accumulating.
            // Do not touch tabs belonging to an in-progress ZIP hook: parallel
            // download probes may temporarily navigate to that same chat.
            const uniqueChats = new Map<string, Page>();
            for (const page of pages) {
              const chatId = normalizeUuid(page.url());
              if (!chatId || activeHookChats.has(chatId)) {
                entries.push({ runtime, page });
                continue;
              }
              const previous = uniqueChats.get(chatId);
              if (!previous) {
                uniqueChats.set(chatId, page);
                entries.push({ runtime, page });
                continue;
              }
              const keep = focus.page === page ? page : previous;
              const duplicate = keep === page ? previous : page;
              uniqueChats.set(chatId, keep);
              if (keep === page) {
                const index = entries.findIndex((entry) => entry.page === previous);
                if (index >= 0) entries[index] = { runtime, page };
              }
              log.warn(`[watch] closing duplicate pane browser=${runtime.name} chat=${chatId}`);
              await duplicate.close().catch((error) => {
                if (!isClosedTargetError(error)) log.warn(`[watch] duplicate pane close failed: ${formatError(error)}`);
              });
              sessionPersistence.schedule("duplicate-pane-closed");
            }
          } catch (error) {
            if (closedContexts.has(runtime.context) || isClosedTargetError(error)) {
              // Context close is recorded by attachBrowserClose. A single tab
              // closing during sidebar sync must not mark the entire browser dead.
              if (closedContexts.has(runtime.context) || runtime.activePage?.isClosed()) runtime.activePage = undefined;
              continue;
            }
            throw error;
          }
        }
        if (!entries.length) {
          // Keep the control server alive to accept explicit ctl open/send.
          await new Promise((resolve) => setTimeout(resolve, pollMs));
          continue;
        }

        await Promise.all(entries.map(async ({ runtime, page }) => {
          try {
            if (pagesReadingAttachmentHistory.has(page) || activeRescanChats.has(normalizeUuid(page.url()) || '') || activeRollovers.has(normalizeUuid(page.url()) || '')) return;
            // Explicit question navigation can mount previously unseen historical
            // responses. Do not classify them as fresh or retry historical turns.
            // Resume on the terminal viewport, so new completions can be seen.
            if (await page.evaluate(() => {
              const w=window as any;
              return Boolean(w.__ctlQuestionNavigationSearching||w.__ctlOutputNavigationSearching);
            }).catch(() => false)) return;
            if (await page.evaluate(() => Boolean((window as any).__ctlQuestionNavigationHistory||(window as any).__ctlOutputNavigationActive)).catch(()=>false) && !await page.evaluate(isThreadNearEnd, "mounted").catch(()=>false)) return;
            const chat = await scrapeCurrentChat(page);
            if (!chat) return;
            if (await page.evaluate(() => {
              const w=window as any;
              return Boolean(w.__ctlQuestionNavigationSearching||w.__ctlOutputNavigationSearching);
            }).catch(() => false)) return;
            if (await page.evaluate(() => Boolean((window as any).__ctlQuestionNavigationHistory||(window as any).__ctlOutputNavigationActive)).catch(()=>false) && !await page.evaluate(isThreadNearEnd, "mounted").catch(()=>false)) return;
            // Recover failed assistant generation before the full-history
            // readiness gate and before marking its response as completed.
            // No hook or next ctl send may proceed while the error is visible.
            const streamError = await terminalStreamErrorPanel(page, chat.id);
            if (normalizeUuid(page.url()) !== chat.id) return;
            const tail = generationEvidence(chat);
            // Observe live generation even before the initial history baseline.
            if(chat.isStreaming)rememberPrTurn(chat,false);
            // The error panel can be the latest turn before its failed assistant
            // text enters the scraped message list. Prefer its native question
            // ID; otherwise never replace a known ID with an unmounted one.
            const lastUser = [...chat.messages].reverse().find(message => message.role === "user");
            const questionId = streamError?.questionId ?? tail.questionId ??
              (streamError && chat.messages.at(-1)?.role === "user" ? lastUser?.id ?? null : null);
            const assistant = tail.assistantId ? chat.messages.find(m => m.id === tail.assistantId) : undefined;
            let completeKey: string | null = null;
            if (streamErrorRetries.pending(chat.id) && !streamError && !chat.isStreaming && tail.tail && assistant?.completed) {
              completeKey = JSON.stringify([questionId, assistant.id, assistant.content.length]);
            }
            if (normalizeUuid(page.url()) !== chat.id) return;
            const state = streamErrorRetries.observe(chat.id, {
              questionId, error: !!streamError, available: !!streamError?.retry,
              streaming: chat.isStreaming, completeKey,
            });
            if (streamError) {
              const claim = streamErrorRetries.claim(chat.id);
              if (claim) {
                let clicked = false;
                log.warn("[retry] message stream error chat=" + chat.id + " user=" + (questionId ?? "unknown") + " retry=" + claim.number);
                try {
                  clicked = await retryStreamError(page, chat.id, questionId);
                  if (!clicked) log.warn("[retry] message-stream Retry disappeared or changed before click chat=" + chat.id);
                } catch (error) {
                  log.warn("[retry] message-stream Retry failed chat=" + chat.id + ": " + formatError(error));
                } finally {
                  streamErrorRetries.finish(claim, clicked);
                  const status = streamErrorRetries.status(chat.id);
                  if (clicked && status) log.info("[retry] chat=" + chat.id + " attempts=" + status.attempts +
                    " next_eligible_at=" + new Date(status.next_attempt_at).toISOString());
                }
              }
              return;
            }
            // Do not mistake a transiently missing error panel for a complete
            // assistant response. Streaming persistence itself remains intact.
            if (state && state.phase !== "recovered" && !chat.isStreaming) return;
            const previousId = lastSeenChatByPage.get(page);
            if (chat.id !== previousId) {
              log.info(`[watch] pane chat=${chat.id} title="${chat.title}"`);
              lastSeenChatByPage.set(page, chat.id);
              readyChatByPage.delete(page);
              initialReadySamples.delete(page);
              sessionPersistence.schedule("poll-observed-route-change");
            }
            if (readyChatByPage.get(page) !== chat.id) {
              // Sample across ordinary polls instead of blocking every pane.
              // Never scroll a pane for background initialization. A historical
              // viewport cannot safely establish the latest ZIP baseline.
              const nearEnd = await page.evaluate(isThreadNearEnd, "mounted").catch(() => false);
              // Local turns can have a mounted tail without the cloud final-response marker.
              const local = new URL(chat.url).pathname.startsWith("/local/");
              const sample = nextInitialReadySample(initialReadySamples.get(page), chat,
                nearEnd || (local && chat.tailMounted === true), normalizeUuid(page.url()));
              if (!sample) {
                initialReadySamples.delete(page);
                // Persist local turns even during hydration/streaming. No hook eligibility
                // is granted until a stable terminal snapshot has established a baseline.
                if (local && chat.messages.length && normalizeUuid(page.url())===chat.id)
                  await persistChat(sql,chat,settleMs,prevIncomplete,runtime.name);
                return;
              }
              initialReadySamples.set(page, sample);
              if (sample.count < 3) return;
              initialReadySamples.delete(page);
              const readySnapshot = chat;
              await persistChat(sql, readySnapshot, settleMs, prevIncomplete, runtime.name);
              await indexChatFiles(sql, page, readySnapshot);
              const lastAssistant = [...readySnapshot.messages].reverse().find((message) => message.role === "assistant");
              const lastUser = [...readySnapshot.messages].reverse().find((message) => message.role === "user");
              baselineAssistantTurnByChat.set(chat.id, lastAssistant?.turnOrder ?? null);
              baselineUserTurnByChat.set(chat.id, lastUser?.turnOrder ?? null);
              baselineUserMessageByChat.set(chat.id, lastUser?.id ?? null);
              baselineUserSequenceByChat.set(chat.id, lastUser?.sequence ?? null);
              readyChatByPage.set(page, chat.id);
              lastSeenChatByPage.set(page, chat.id);
              const rolloverHook = await loadChatHook(sql, chat.id);
              if (rolloverHook?.enabled && await hasConversationLengthLimit(page)) {
                void rolloverChats(runtime, chat, rolloverHook, page);
                return;
              }

              const initialHook = await loadChatHook(sql, chat.id);
              if (initialHook?.enabled) {
                const initialTargets = await findZipTargets(page);
                for (const target of assistantZipTargets(initialTargets, readySnapshot.messages)) handledHookDownloads.add(`${chat.id}:${target.identity}`);
                initializedHookChats.add(chat.id);
                pendingHookMessages.delete(chat.id);
                log.info(`[hook] ready baseline chat=${chat.id}; ${readySnapshot.messages.length} messages, ${initialTargets.length} ZIP controls; no historical hook run`);
                // An answer observed generating during hydration may finish
                // before this baseline is ready. It is not historical.
                rememberPrTurn(readySnapshot,false);
                if(initialHook.prStages?.length&&prTurns.get(chat.id)?.assistantId)
                  void pollPullRequest(page,readySnapshot,initialHook).catch(error=>log.error(`[hook] PR scheduling failed: ${formatError(error)}`));
              } else {
                initializedHookChats.delete(chat.id);
                pendingHookMessages.delete(chat.id);
                prTurns.delete(chat.id);prAutoNotice.delete(chat.id);
              }
              if (lastAssistant?.completed && !readySnapshot.isStreaming)
                hookCheckedAssistantByChat.set(chat.id, lastAssistant.id);
              return;
            }

            const hook = await loadChatHook(sql, chat.id);
            if (hook?.enabled && await hasConversationLengthLimit(page)) {
              // Separate task: polling/persistence remains responsive while wcz
              // and the UI prepare the new conversation. Deduplicated by ID.
              void rolloverChats(runtime, chat, hook, page);
              return;
            }
            const hookWasInitialized = initializedHookChats.has(chat.id);
            await recordChatBrowser(sql, chat.id, runtime.name);
            // Historical scans own their DB refresh and must not race the
            // regular polling path with partial virtualized message windows.
            if (pagesReadingAttachmentHistory.has(page)) {
              log.debug(`[watch] skipping ordinary persistence/hooks during history read chat=${chat.id}`);
              return;
            }
            // Rescan is a read-only maintenance operation. Its newly mounted
            // old ZIPs must not run hooks once the scroll operation finishes.
            // Do not lift the barrier simply because the visible DOM changes:
            // virtualized history can reveal an older user turn instead.
            const quarantinedUserIds = rescanHookQuarantine.get(chat.id);
            if (quarantinedUserIds) {
              answerSounds.discard(chat.id);
              const newestUser = chat.messages.filter(m=>m.role === "user").at(-1);
              const genuinelyNewUser = !activeRescanChats.has(chat.id) && chat.tailMounted === true &&
                quarantinedUserIds.size > 0 && Boolean(newestUser && !quarantinedUserIds.has(newestUser.id));
              if (!genuinelyNewUser) {
                // Quarantine is normal idle state, not a per-poll diagnostic.
                // Its activation was already logged once by rescanChatHistory.
                return;
              }
              // A genuinely new user request starts the next generation epoch.
              // Rebaseline at the currently visible assistant turn so that an
              // old ZIP is not incorrectly eligible on this transition poll.
              const visibleTargets = await findZipTargets(page);
              for (const target of assistantZipTargets(visibleTargets, chat.messages)) {
                handledHookDownloads.add(`${chat.id}:${target.identity}`);
              }
              baselineAssistantTurnByChat.set(chat.id,
                latestAssistantFromMessages(chat.messages)?.turnOrder ?? null);
              pendingHookMessages.delete(chat.id);
              prTurns.delete(chat.id);prAutoNotice.delete(chat.id);
              initializedHookChats.add(chat.id);
              rescanHookQuarantine.delete(chat.id);
              log.info(`[hook] rescan quarantine released on new user turn chat=${chat.id}; ZIP baseline refreshed`);
              return;
            }
            const newAssistantMessages = await persistChat(sql, chat, settleMs, prevIncomplete, runtime.name);
            if(hook?.enabled&&hook.prStages?.length)rememberPrTurn(chat,hookWasInitialized,newAssistantMessages);
            else {prTurns.delete(chat.id);prAutoNotice.delete(chat.id);}
            const soundAssistant = latestAssistantFromMessages(chat.messages);
            if (chat.tailMounted && !chat.isStreaming && soundAssistant?.completed && newAssistantMessages.has(soundAssistant.id)) {
              answerSounds.observe(chat.id, soundAssistant.id, Boolean(hook?.enabled));
            }
            // Preserve eligibility for a completed assistant answer when ChatGPT
            // mounts its ZIP control in a later poll. UUID-style turn keys have
            // no numeric turnOrder, so freshness cannot be reconstructed from
            // the attachment's DOM position alone.
            if (hookWasInitialized && newAssistantMessages.size) {
              const latest = latestAssistantFromMessages(chat.messages);
              recordHookTrace(chat.id, "message complete", `assistant ${latest?.id ?? "unknown"}`);
              const updated = rememberCompletedAssistantZipMessages(
                pendingHookMessages.get(chat.id), newAssistantMessages, latest?.id ?? null
              );
              if (updated.size) {
                pendingHookMessages.set(chat.id, updated);
                log.info(`[hook] pending assistant ZIP eligibility chat=${chat.id} message=${latest?.id ?? "unknown"} (awaiting late attachment)`);
              }
            }
            await indexChatFiles(sql, page, chat);

            // Delivery-timeout recovery is automatic, even when the optional
            // generic per-chat Retry setting is off. Bound attempts per failure
            // episode to avoid repeatedly submitting a permanently failing message.
            const deliveryTimedOut = await hasTimedOutDelivery(page, chat.id);
            const deliveryState = deliveryRetryState.get(chat.id);
            if (deliveryTimedOut) {
              const state = deliveryState ?? { attempts: 0, lastAttempt: 0, absentPolls: 0 };
              state.absentPolls = 0;
              const now = Date.now();
              if (state.attempts < 3 && now - state.lastAttempt >= 30_000) {
                state.lastAttempt = now;
                state.attempts += 1;
                try {
                  await retryTimedOutDelivery(page, chat.id);
                } catch (retryError) {
                  log.warn(`[retry] chat=${chat.id} delivery-timeout Retry failed: ${formatError(retryError)}`);
                }
              } else if (state.attempts === 3 && now - state.lastAttempt >= 30_000) {
                // Stop retrying this episode until the timeout alert has cleared.
                state.lastAttempt = now;
                log.warn(`[retry] chat=${chat.id} delivery-timeout retry limit reached (3)`);
              }
              deliveryRetryState.set(chat.id, state);
            } else if (deliveryState) {
              deliveryState.absentPolls += 1;
              if (deliveryState.absentPolls >= 2) deliveryRetryState.delete(chat.id);
            }

            if (!deliveryTimedOut && await isAutoRetryEnabled(sql, chat.id)) {
              const now = Date.now();
              const lastClick = retryClickCooldowns.get(chat.id) ?? 0;
              if (now - lastClick >= 30_000) {
                try {
                  const clicked = await clickRetryAtConversationEnd(page, chat.id);
                  if (clicked) retryClickCooldowns.set(chat.id, now);
                  else retryClickCooldowns.delete(chat.id);
                } catch (retryError) {
                  retryClickCooldowns.set(chat.id, now);
                  log.warn(`[retry] chat=${chat.id} click failed: ${formatError(retryError)}`);
                }
              }
            } else {
              retryClickCooldowns.delete(chat.id);
            }

            if (hook && hook.enabled) {
              if (chat.tailMounted && !chat.isStreaming) void pollPullRequest(page, chat, hook).catch(error=>log.error(`[hook] PR scheduling failed: ${formatError(error)}`));
              const targets = await findZipTargets(page);
              // File browsing traverses older messages while the polling loop is
              // active. Record what appeared, but never auto-run a hook for it.
              if (pagesReadingAttachmentHistory.has(page)) {
                for (const target of assistantZipTargets(targets, chat.messages)) {
                  handledHookDownloads.add(`${chat.id}:${target.identity}`);
                }
                log.debug(`[hook] suppressed ZIP detection during ctl files history scan chat=${chat.id}`);
                return;
              }
              if (!hookWasInitialized) {
                // Opening/navigating to an existing chat is not a hook event.
                // Establish a baseline before accepting any new message IDs.
                for (const target of assistantZipTargets(targets, chat.messages)) handledHookDownloads.add(`${chat.id}:${target.identity}`);
                initializedHookChats.add(chat.id);
                baselineAssistantTurnByChat.set(chat.id,
                  latestAssistantFromMessages(chat.messages)?.turnOrder ?? null);
                pendingHookMessages.delete(chat.id);
                log.info(`[hook] initialized ZIP baseline for chat=${chat.id} (${targets.length} existing attachments; no hook run)`);
              } else {
                // New attachments are the hook event. They may materialize well
                // after a message is persisted, and another browser pane may
                // receive them while virtual focus belongs to a different pane.
                // The baseline above prevents processing existing attachments
                // merely because a pane was opened or the watcher restarted.
                const observed = assistantZipTargets(targets, chat.messages).sort(newestZipFirst);
                // A scroll mounts previously unseen OLD controls. Their appearance
                // is not a new assistant artifact. Compare stable turn numbers,
                // not volatile DOM positions or database insertion timestamps.
                const baselineTurn = baselineAssistantTurnByChat.get(chat.id) ?? null;
                const retained = eligibleLateZipMessageIds(pendingHookMessages.get(chat.id) ?? new Map());
                const fresh = freshZipCandidates(observed, baselineTurn, new Set([...newAssistantMessages, ...retained]));
                const pendingIds = new Set<string>();
                for (const key of pendingZipDownloads.keys()) {
                  if (key.startsWith(`${chat.id}:`)) pendingIds.add(key.slice(chat.id.length + 1));
                }
                // Retain file eligibility after the numeric assistant-turn baseline
                // advances. Otherwise the first failed click permanently loses it.
                const associated = pendingZipCandidates(observed, fresh, pendingIds);
                // A ZIP may render before its assistant turn finishes. Marking it
                // handled at this point permanently suppresses the hook once the
                // assistant actually completes. Leave in-flight attachments
                // untouched; freshness is decided on the completion poll.
                const incompleteAssistantIds = new Set(chat.messages
                  .filter(message => message.role === "assistant" && !message.completed)
                  .map(message => message.id.toLowerCase()));
                for (const historical of observed) {
                  if (shouldMarkZipHandled(historical, associated, incompleteAssistantIds)) {
                    handledHookDownloads.add(`${chat.id}:${historical.identity}`);
                  }
                }
                const newestVisibleTurn = chat.messages
                  .filter((message) => message.role === "assistant" && message.turnOrder !== undefined)
                  .reduce<number | null>((max, message) => max === null ? message.turnOrder! : Math.max(max, message.turnOrder!), baselineTurn);
                if (newestVisibleTurn !== null) baselineAssistantTurnByChat.set(chat.id, newestVisibleTurn);
                const archiveDir = path.resolve(resolveFromConfig(configPath, hook.folder), ".chatgpt-ctl-downloads");
                const savedCursor = (await loadSuccessfulZips(archiveDir))[chat.id];
                const unseen = autoZipCandidates(
                  associated,
                  new Set(associated.filter((target) => handledHookDownloads.has(`${chat.id}:${target.identity}`)).map((target) => target.identity)),
                  savedCursor?.targetIdentity
                );
                if (unseen.length && !rescanHookQuarantine.has(chat.id)) {
                  // Only retry the newest candidate. Older contemporaneous ZIPs
                  // must never be applied just because the newest is unavailable.
                  const newest = unseen[0]!;
                  const hookKey = `${chat.id}:${newest.identity}`;
                  const retry = pendingZipDownloads.get(hookKey);
                  if (retry && Date.now() < retry.nextAt) return;
                  const sameResponse = associated.filter(candidate => newest.messageId
                    ? candidate.messageId === newest.messageId
                    : candidate.messageId === null && newest.messageOrder !== null && candidate.messageOrder === newest.messageOrder);
                  const sameResponseIdentities = new Set(sameResponse.map(candidate => candidate.identity));
                  // Do not discard companion links until an archive is verified.
                  // Older assistant messages stay excluded from this attempt.
                  for (const older of unseen.slice(1)) {
                    if (sameResponseIdentities.has(older.identity)) continue;
                    handledHookDownloads.add(`${chat.id}:${older.identity}`);
                    pendingZipDownloads.delete(`${chat.id}:${older.identity}`);
                  }
                  void (async()=>{
                  const execution=await acquireHook(chat.id,hookKey,newest.label,runningHooks,activeHookChats);
                  if(!execution)return;
                  answerSounds.transition(chat.id, newest.messageId ?? undefined);
                  startHookProgress(chat.id, newest.messageId ?? undefined);
                  let downloaded = false;
                  try {
                    log.info(`[hook] auto ZIP attempt chat=${chat.id} attempt=${(retry?.attempts ?? 0) + 1} label='${newest.label}' cursor='${savedCursor?.label ?? "none"}'`);
                    // Try newest-first links from this newly completed assistant
                    // message, never from an older response.
                    const archive = await downloadLastZip(page, archiveDir, undefined, true, sameResponseIdentities);
                    if (!archive) throw new Error(`automatic ZIP not downloadable yet: ${newest.label}`);
                    assertHookActive(execution.controller.signal);
                    downloaded = true;
                    recordHookTrace(chat.id, "ZIP downloaded", path.basename(archive));
                    pendingZipDownloads.delete(hookKey);
                    // Mark after verification, before running the hook. Build
                    // failures should not cause the same source to be reapplied.
                    for (const identity of sameResponseIdentities) {
                      handledHookDownloads.add(`${chat.id}:${identity}`);
                      pendingZipDownloads.delete(`${chat.id}:${identity}`);
                    }
                    if (newest.messageId) pendingHookMessages.get(chat.id)?.delete(newest.messageId);
                    const successful = (await loadSuccessfulZips(archiveDir))[chat.id];
                    if (successful?.targetIdentity) handledHookDownloads.add(`${chat.id}:${successful.targetIdentity}`);
                    log.info(`[hook] new ZIP in open pane chat=${chat.id} browser=${runtime.name} (virtual focus unchanged)`);
                    if (rescanHookQuarantine.has(chat.id)) {
                      log.warn(`[hook] discarded auto ZIP after rescan began chat=${chat.id}; refusing historical build`);
                      return;
                    }
                    await runHookForZip(page, chat.id, hook, archive, configPath, execution.controller.signal);
                    finishHookProgress(chat.id, "completed");
                  } catch (hookError) {
                    finishHookProgress(chat.id, execution.controller.signal.aborted ? "aborted" : "failed", hookError, downloaded);
                    if (execution.controller.signal.aborted) {
                      // Cancellation is not a transient download failure. Reset
                      // retry eligibility so explicit hook run can start fresh.
                      pendingZipDownloads.delete(hookKey);
                      handledHookDownloads.add(hookKey);
                      if (newest.messageId) pendingHookMessages.get(chat.id)?.delete(newest.messageId);
                      log.warn(`[hook] auto hook aborted chat=${chat.id} file='${newest.label}'`);
                      return;
                    }
                    if (downloaded) {
                      // A verified archive reached extraction/build; never retry
                      // a failing build automatically.
                      log.error(`[hook] chat=${chat.id} failed: ${formatError(hookError)}`);
                    } else {
                      const next = nextZipAutoRetry(retry, Date.now());
                      if (next.exhausted) {
                        for (const identity of sameResponseIdentities) {
                          handledHookDownloads.add(`${chat.id}:${identity}`);
                          pendingZipDownloads.delete(`${chat.id}:${identity}`);
                        }
                        if (newest.messageId) pendingHookMessages.get(chat.id)?.delete(newest.messageId);
                        playNotification("hook_failed");
                        log.error(`[hook] auto ZIP exhausted after ${next.attempts} attempts chat=${chat.id} file='${newest.label}': ${formatError(hookError)}`);
                      } else {
                        pendingZipDownloads.set(hookKey, next);
                        log.warn(`[hook] auto ZIP not ready chat=${chat.id} attempt=${next.attempts} retry_in_ms=${next.nextAt - Date.now()} file='${newest.label}': ${formatError(hookError)}`);
                      }
                    }
                  } finally {
                    if (hookProgressByChat.get(chat.id)?.status === "running") finishHookProgress(chat.id, "aborted", "Hook exited without completing");
                    await hookStateWrites.get(chat.id);
                    if (runningHooks.get(chat.id) === execution) {
                      runningHooks.delete(chat.id);
                      activeHookChats.delete(chat.id);
                    }
                    execution.finish();
                  }
                  })().catch(error=>log.error(`[hook] ZIP scheduling failed: ${formatError(error)}`));
                }
              }
            } else {
              initializedHookChats.delete(chat.id);
              pendingHookMessages.delete(chat.id);
            }
            if (!chat.isStreaming && !activeHookChats.has(chat.id) &&
                !Array.from(pendingZipDownloads.keys()).some(key => key.startsWith(`${chat.id}:`))) {
              const latestAssistant = latestAssistantFromMessages(chat.messages);
              if (latestAssistant?.completed) {
                hookCheckedAssistantByChat.set(chat.id, latestAssistant.id);
                if (chat.tailMounted) answerSounds.settled(chat.id, latestAssistant.id);
              }
            }
          } catch (pageError) {
            if (page.isClosed() || closedContexts.has(runtime.context) || isClosedTargetError(pageError)) return;
            log.error(`[watch] pane scan failed url=${page.url()}: ${formatError(pageError)}`);
          }
        }));
      } catch (error) {
        if (isClosedTargetError(error)) {
          // A window may close between enumerating tabs and scanning them.
          // The next poll will check whether any browser windows remain.
          continue;
        }
        log.error(`[watch] scan failed:\n${formatError(error)}`);
      }
      await new Promise((resolve) => setTimeout(resolve, pollMs));
    }
  } catch (error) {
    log.error(`[watch] fatal:\n${formatError(error)}`);
    controlServer?.stop(true);
    try {
      sessionPersistence.schedule("fatal-shutdown");
      const savedCount = await sessionPersistence.flush();
      log.info(`[watch] saved ${savedCount} open chat(s) after fatal watcher error`);
    } catch (saveError) {
      log.error(`[watch] failed to save open-chat session: ${formatError(saveError)}`);
    }
    for (const [chatId, execution] of runningHooks) {
      if (hookProgressByChat.get(chatId)?.status !== "running") continue;
      execution.controller.abort();
      finishHookProgress(chatId, "aborted", "Watcher stopped before hook completion");
    }
    await Promise.all(runtimes.map((runtime) => runtime.context.close().catch(() => undefined)));
    await flushHookStates();
    hookStateSql = undefined;
    await sql.end();
    throw error;
  }
}

// ---------------------------------------------------------------------------
// Main
// ---------------------------------------------------------------------------

async function main() {
  const args = process.argv.slice(2);
  const command = args[0] || "doctor";
  const configPath = path.resolve(
    args.find((a, i) => args[i - 1] === "--config") ||
      process.env.CHATGPT_WATCHER_CONFIG ||
      path.join(import.meta.dir, "../config.toml")
  );

  const cfg = await loadConfig(configPath);

  switch (command) {
    case "doctor":
      return doctor(cfg, configPath);
    case "sync-chats":
      return syncChatsCommand(cfg, configPath, args.includes("--quiet"));
    case "open": {
      const id = args[1];
      if (!id) throw new Error("Usage: open <chat-uuid>");
      return openChatCommand(cfg, configPath, id);
    }
    case "download-last-zip": {
      const directory = args[1] ? path.resolve(args[1]) : path.resolve(cfg.downloads?.directory || "./var/downloads");
      const response = await fetch(`http://${CONTROL_HOST}:${CONTROL_PORT}/download-last-zip`, {
        method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ directory }),
      });
      const result = await response.json().catch(() => ({})) as { error?: string; path?: string };
      if (!response.ok) throw new Error(result.error || `watch control server returned ${response.status}`);
      console.log(result.path);
      return;
    }
    case "send": {
      const files: string[] = [];
      const textParts: string[] = [];
      let draft = false;
      for (let i = 1; i < args.length; i++) {
        const arg = args[i]!;
        if (arg === "--config") {
          i++;
        } else if (arg === "--draft" || arg === "--no-send") {
          draft = true;
        } else if (arg === "--file" || arg === "-f") {
          const file = args[++i];
          if (!file) throw new Error(`send: ${arg} requires a path`);
          files.push(file);
        } else if (arg.startsWith("--file=")) {
          files.push(arg.slice("--file=".length));
        } else {
          textParts.push(arg);
        }
      }
      return sendMessageCommand(cfg, configPath, textParts.join(" "), files, draft);
    }
    case "login": {
      const nameArg = args.find((arg) => arg.startsWith("--browser-name="));
      const nameIndex = args.findIndex((arg) => arg === "--browser-name");
      const browserName = nameArg
        ? nameArg.slice("--browser-name=".length)
        : nameIndex >= 0 ? args[nameIndex + 1] : "default";
      if ((nameIndex >= 0 && !browserName) || browserName === "") {
        throw new Error("login: --browser-name requires a name");
      }
      return login(cfg, configPath, browserName || "default");
    }
    case "migrate":
      return migrate(cfg);
    case "flush":
      return flush(cfg);
    case "dump":
      return dump(cfg, configPath);
    case "once":
      return once(cfg, configPath);
    case "watch":
      return watch(cfg, configPath);
    default:
      throw new Error(
        `Unknown command '${command}'. Use doctor | login | sync-chats | open | new-chat | download-last-zip | send | migrate | flush | dump | once | watch`
      );
  }
}

main().catch((error) => {
  log.error(formatError(error));
  process.exit(1);
});
