## v0.1.116 — Best-effort UI update

Full-width square composer, transparent favicon, persistent-shell terminal tab, animated Send and single deferred draft. ZIP retries default to zero when omitted. Multi-message queue, browser ZIP requirements and historical rail metadata are not implemented in this release.

## v0.1.115 — Unlimited code execution and manual Stop

- Removed automatic code execution and persistent shell startup/command deadlines. Hook and browser navigation timeouts remain unchanged.
- Play becomes a clickable Stop square while executing. Session runs retain the waiting animation with a stop square; queued cancellation skips only that request. Stopping an active session closes its shell, retains partial capture and requires restarting the session; subsequent queued requests cannot run in the closed environment.
- Independent execution cancellation targets its process group (SIGTERM, then SIGKILL after two seconds if still running). Captured output and exit metadata remain in history.
- Composer activity shows running code count independently of attachment loading. Native favicon candidates are temporarily disabled in controlled conversations so the custom status icon can take priority.
- Offline checks: `node tests/persistent-shell.mjs`, `python tests/browser-code-stop.py`, `python tests/browser-monaco-edit.py`, `npm run test:browser-ui`.

## v0.1.114 — Focused code execution shortcut

- Ctrl+Enter runs the focused Bash, SQL or Python block using the active persistent shell (FIFO), or the ordinary independent runner if no session is active. Uses current Monaco source. Ignores repeated keydown, other modifiers, IME composition, composer, output history, non-executable blocks and unsaved legacy editors. A busy session button does not fall back to independent execution.
- No dependencies, configuration or database changes.

## v0.1.107 — Unified code/output frame and live Copy

- Execution history is inside the language-colored code frame, with black output surfaces and no second outer border. Toolbar icons/buttons and output controls use the language accent; selected outputs retain explicit indicators and ANSI output colors remain intact.
- The native Copy control reads the live Monaco model or local fallback editor, replacing the separate Copy edited button. Restore original and explicit Run retain their behavior.
- History tabs display completion timestamp, duration and exit code. Older records lacking a start timestamp show an unknown duration. Running tabs update elapsed time. The Chromium hook title uses duration and a successful pipeline exit indicator instead of COMPLETED; failed/aborted runs remain explicit.
- Existing custom output background settings remain supported; set `[appearance.code.output] background = "#000000"` if retaining an older config. No schema or dependency changes.

## v0.1.106 — Live editable Monaco and generic code blocks

- Monaco is editable immediately. Run snapshots the live Monaco model at click time, with no Edit/Save transition. Changes are saved locally as the model changes; Restore original clears the local copy. Native fallback keeps Edit/Save/Reset/Cancel. Copy edited uses current model text. The original assistant code remains intact. Backend request failures also appear in stderr. Execution remains an explicit Run action and only Bash, SQL and Python are executable.
- `[appearance.code.other] monaco = true` enables Monaco for other fenced code blocks independently of `[appearance.code] monaco`. Other blocks have black backgrounds and a configurable grey `border = "#666666"`, and never get a Run button. Common additional lexical tokenizers are registered locally; unknown languages use plaintext. No new dependency or database migration.
- Output history uses a single outer border, and hidden native code-content wrappers and empty spacers no longer take up room above Monaco.
- Tests: `bun run test:browser-ui`, `python tests/browser-monaco-edit.py`, `python tests/browser-output-lazy.py`. Browser editing fixture uses a mocked Monaco API; run `bun run monaco:check` locally to verify real package bundling and tokenization.

## v0.1.105 — Hook stage popup and manual run

- Hook popup has an Overview and individual download, extract and numbered configured-stage tabs as stages are reached. Each stage displays actual command argv, working directory, exit status, duration, and separately labelled stdout/stderr. Browser download is an internal operation rather than a shell command. Outputs appear after each command exits, not as live streams. Existing bounded PostgreSQL trace limits apply; long output is truncated and older events may be evicted. Legacy untagged events remain in Overview and cannot be reliably assigned to stages.
- Run hook uses the existing manual latest-ZIP endpoint via a main-frame, origin- and chat-scoped browser binding. The popup prevents duplicate runs and the endpoint rejects a busy chat for browser requests; existing CLI replacement semantics are unchanged. Long hook requests are exempt from the server idle timeout. No schema changes.
- Offline UI test: `python tests/browser-hook-popup.py` (Playwright and Chromium required).

## v0.1.104 — Monaco builder fallback and question ordering

- Monaco remains enabled by default. Local `esbuild` (pinned to 0.25.5) is the preferred builder, with Bun.build as the fallback. Both embed CSS/font assets locally. `bun install` is required after updating. Nested AggregateError diagnostics, source locations and builder names are reported in watcher startup logs, the fallback edit tooltip and `bun run monaco:check`. Native code view stays available if both builders fail.
- The question rail treats PostgreSQL sequence as fallback order because partially mounted virtualized windows can assign misleading local sequences. It accumulates observed question precedence, pins the observed first and last questions at the actual scroll boundaries, and preserves corrections across subsequent DB refreshes. Per-chat ordering evidence is stored in browser localStorage (UUIDs and ordering pairs only); PostgreSQL message history is not rewritten. A newly appended terminal question supersedes the old last marker. Unobserved sections still depend on indexed order until visited; no automatic historical scrolling is added.
- Tests: `bun run test:browser-ui`, `python tests/browser-navigation-virtual.py`, `python tests/browser-navigation-order.py` (Python Playwright and Chromium required). The new fixture uses simulated origin storage to exercise fresh-document restoration offline. The actual Monaco/esbuild package build could not be tested in the offline development environment; run `bun run monaco:check` locally to verify it. No schema or config changes required.

## v0.1.97 — Hierarchical appearance and nonblocking open

- `config.toml` groups UI overrides under `appearance.chat`, `layout`, `user_message`, `composer`, `code` (including `bash`, `sql`, `output`), and `hook` (including `header`, `log`, `status`). Old flat appearance keys are accepted; nested keys take precedence. Composer border defaults to the user-message border. As before, `appearance.enabled` controls transcript/composer customization; code and hook controls remain available independently. Restart watcher and reload pages to apply configuration.
- `ctl open` waits for the requested conversation and composer to mount, not for generation to finish. Opening a pane for rename, message jumps or send also uses this readiness check; send still respects its selected answer/hook wait mode. Explicit operations needing completed history retain their completion gate.
- Background initialization samples completed snapshots over normal polls without scrolling. If an uninitialized pane is streaming or browsing historical turns, automatic hook baseline creation waits until a stable, completed terminal viewport is visible. This deliberately does not replay a response that was already generating when a pane first opened. Other panes continue polling. Explicit history operations can still scroll, and native ChatGPT follow behavior is unchanged.
- No database migration. Root HTML snapshots remain excluded. Run the new regression checks with `bun run test:browser-ui`.

## v0.1.96 — Persistent hook status and glass logs

- Root HTML diagnostic snapshots are omitted from this release.
- Hook log popup uses translucent black glass and status-colored borders.
- The watcher creates `chat_hook_status` automatically and restores progress, ZIP provenance and bounded lifecycle logs before opening browser panes. Writes are serialized per chat and terminal hook paths wait for pending writes. Legacy archive metadata is imported on demand; the automatic ZIP eligibility cursor remains on disk.
- A hook left running by an earlier watcher is marked aborted on restart (completion is unknown); it is not automatically rerun by status restoration.

## v0.1.95 — Browser surface and hook archive status fixes

- Paint the executable code header itself black, including sticky header layers.
- Apply glass composer styling to existing conversations as well as new chats.
- Display the actual archive passed to either manual or automatic hook execution; persist its basename and file modification timestamp separately from the automatic ZIP cursor. Old cursor data remains a fallback. No schema migration.

## v0.1.94 — PostgreSQL execution history and native titles

- Bash/SQL blocks have black surfaces and green/purple borders. Existing edit controls and appearance settings remain.
- Every completed execution is stored in PostgreSQL `chat_code_runs` (command and metadata in JSONB, exact stdout/stderr in bytea). Startup creates the table/indexes automatically; `bun run migrate` also supports it. Legacy `.chatgpt-ctl-code-outputs` entries are imported idempotently; keep that directory until the import is verified. New runs do not write files there. Legacy entries with identical code are grouped by chat/language/code, because the old format had no block identity. Old automatically queued duplicate entries are deselected. Native `flush` retains this independent execution history.
- History tabs show local completion time and exit code. The latest run is selected by default per code block; manually selected older streams remain selected. Put/Unput run toggles both streams, individual stream buttons remain available. Included stream tabs have a checkmark; viewing a history tab does not select it for sending. Selected outputs are included on the next send and cleared after composer preparation, while history remains available for re-selection. Previews are capped at 160,000 bytes; each stored stream is capped at 64 MiB. Output is buffered in memory until execution completes, then committed in PostgreSQL. Large selected streams use in-memory Playwright file payloads instead of spool files. The existing pre-send handoff does not guarantee submission if the browser fails after draft preparation.
- `ctl rename [-c CHAT] TITLE` now requires a running watcher and drives the native Chat actions > Rename menu. PostgreSQL reflects the observed native title; prior local aliases are no longer authoritative. Existing legacy aliases which never reached ChatGPT can revert to their native title. Manual native browser renames are synchronized from the visible header. The old custom Title button is removed. Native rename input/confirmation behavior must be validated on the live site (the supplied snapshot shows the menu only).
- Rebuild ctl and restart watcher; reload browser pages. Existing edited executable copies remain stored in browser localStorage.

## v0.1.93 — Full-width browser layout and hook title fix

- Transcript and composer use the full available chat pane, with configurable edge padding. The composer uses a translucent black glass surface and the existing user-message border color.
- New `[appearance]` settings: `full_width = true`, `edge_margin = 8`, `composer_opacity = 0.78`, `composer_blur = 18` (pixels). Existing appearance enable switch applies.
- Hook status now mounts in the visible toolbar even when it contains only a project breadcrumb, with a floating fallback if no toolbar exists. Fixed an invalid fallback CSS selector and early document initialization guard.
- Chromium document title includes the local chat title, latest ZIP filename/time/age and hook status/durations. Status suffix is excluded from DB title scraping. Hook status refreshes every two seconds, timers every second. Live hook history still resets on watcher restart.
- Restart watcher after installing. No new database migration.

## v0.1.92 — Inline Bash/SQL editing and local chat titles

- Pencil replaces the visible code body with an editor. Save displays the edited copy inside the same block; Reset restores the original; Cancel discards unsaved changes. Double-click an edited preview to reopen it. Copy edited copies the executable version; the native Copy button can still copy original assistant code. Play requires saving or cancelling an open editor.
- Click **✎ Title** in the watcher browser toolbar, enter a title, and Save. The title is persisted in PostgreSQL and shown in the watcher browser title and supported sidebar title nodes. It is a local alias, not a change to the OpenAI cloud conversation title. Native ChatGPT search is unchanged.
- `ctl rename "ChatGPT CTL"` renames the virtually focused chat. `ctl rename -c "Continue project development" "ChatGPT CTL"` selects by existing unique title; `-c` also accepts UUID or pane index. CLI search, lists, completion and newly opened TUI use the renamed database title. Refreshing sidebar/project/message metadata will not overwrite local aliases.
- The nullable `chats.title_override` column is added by watcher startup and `ctl rename`; `bun run migrate` also applies it. Restart watcher and rebuild CLI after installing this release.
- Local executable edits are stored in browser localStorage, not PostgreSQL; original transcript code stays available.

## v0.1.91 — Edit Bash/SQL before running in the browser

- Pencil edit button beside each Bash/SQL play button, with Save, Reset and Cancel.
- Saved edited executable copies are stored per chat and original code in browser localStorage, surviving page and watcher restart.
- Original assistant message and code block remain unchanged; Play uses the saved edited copy.
- Existing streaming stdout/stderr, share controls, and `ctl watch` are preserved.

## v0.1.90 — Browser title-bar hook status and expandable lifecycle logs

- Display latest downloaded ZIP, ZIP age, running/completed/failed status, total elapsed time, current hook stage and stage elapsed **beside the conversation title in the controlled ChatGPT browser**.
- Click the status chip in the browser header to expand a scrollable hook-event log with line count (L), word count (W), and elapsed time. The log shows message completion, ZIP retrieval, hook stages and captured stage output supplied by `/hook/status`.
- Refresh server state every two seconds; elapsed timers refresh locally every second. Header survives ChatGPT toolbar re-renders and conversation navigation without leaking another chat's status.
- Preserve all v0.1.88 `ctl watch` title-header and expandable hook-log behavior unchanged.

## v0.1.90 — Hook timeline in `ctl watch`

`chatgpt-ctl watch` reserves a visible three-line title/header area for the chat name, the last verified ZIP (and age), hook state, total elapsed time, current stage and stage elapsed time. The header refreshes every two seconds from `/hook/status?chat_id=UUID`. Press `h` in the list or message viewer to expand the hook log panel; its title displays **L** (lines), **W** (words) and live hook elapsed time. Press `[` to scroll backward through older log lines and `]` to move toward the latest; it follows the newest lines by default.

The watcher now exposes bounded per-chat event traces through `/hook/status`: assistant message completion, ZIP downloaded, hook started, extraction and stage transitions, command result/output, and final completion/failure. Stage timestamps supply actual elapsed durations. Latest successful ZIP metadata still comes from the existing download cursor file. The event trace and running timers are in memory and reset on watcher restart; the last successful ZIP remains available after restart. Command output is displayed after each command exits (not streamed while the hook command is running). No database migration is needed. The CLI must be rebuilt for the TUI changes.

## v0.1.87 — selectable stdout/stderr share buttons

- Replace the `include` checkboxes in Bash/SQL stream panels with accessible share-icon toggles. Selected streams display a green icon, border and background; deselected streams are gray. Click or keyboard-activate to toggle each stream independently.
- Fix a bug where pending runs stored boolean snapshots but the pre-send handler attempted to read `.checked` on those booleans. Pending runs now store live button references and read `aria-pressed` at send time, allowing browser and `ctl send` to attach the intended streams.
- Persist each toggle to the watcher spool, restore green/gray state after restart, serialize rapid toggle writes, and wait for pending writes before send preparation.
- No Rust rebuild or database migration is required; restart the watcher to reinject updated browser controls.

## v0.1.86 — restart-persistent code outputs

- Save completed Bash/SQL stream files and run metadata under `.chatgpt-ctl-code-outputs/` alongside the watcher configuration, rather than in temporary system storage.
- Restore pending output panels and stdout/stderr include checkboxes after a watcher or Chromium page restart, matching them to the original code block.
- Keep independent selected-stream preferences across restart and use chat-ID ownership rather than a stale browser Page object.
- Persist output handoff state to avoid automatic re-inclusion of already prepared content. Outputs currently in the middle of the send-preparation handoff are marked `prepared` rather than replayed; review a draft if a restart interrupts submission.
- Directory and metadata are local and may contain sensitive command or database output. Protect and clean them as appropriate.

## v0.1.85 — stdout/stderr tabs and deferred output inclusion

- Bash and SQL live panels now use separate stdout/stderr tabs, with live line and word counters (`42 L 420 W`) in each tab title and independent **include** checkboxes.
- Running a code block **no longer inserts the combined wcc report immediately**. Completed output is queued for the next message; checkbox choices remain editable until sending.
- Before browser Send (button or Enter) or `chatgpt-ctl send`, selected streams are inserted at the end of the draft, preserving existing text; streams over 12 KB are attached as individual `.txt` files instead.
- Backend spools each stream independently to restricted temporary files (up to 64 MiB/stream), while limiting live browser display to 160 KB/stream. `wcc -o --stream`, chat-hook cwd and Nix are preserved.
- Selected outputs are consumed once; unselected streams are omitted. Send is blocked if preparing a selected output fails. Browser console reports details.
- Stream capture is retained in the running watcher until selected; restarting the watcher clears unsubmitted run IDs. Automated browser/CLI send paths use the same pre-send preparation bridge.

## v0.1.85 — live Bash/SQL streaming output

- Bash and SQL code-block run buttons now invoke `wcc -t bash|sql -o --stream`, preserving the existing chat-hook cwd and Nix flake execution environment.
- stdout and stderr stream independently to an automatically opened, collapsible **Live output** panel below the originating code block. Each has a separate scrollable pane and safe ANSI SGR coloring (basic, 256-color, truecolor) without inserting terminal output as HTML.
- The status/play-spinner and 120-second timeout remain. Results are still appended exactly once to the existing draft after completion, preserving typed text. Browser streaming uses the Playwright binding associated with the originating page and a unique run ID; it does not automatically send the draft.
- ANSI styling is best-effort: tools must actually emit ANSI SGR codes despite piping; `FORCE_COLOR=1` and `CLICOLOR_FORCE=1` are supplied to request colored output. Terminal cursor movement and full-screen TUI protocols are not emulated.
- The browser retains at most 160,000 characters per stream for live display and final capture (with truncation notices). The process keeps draining streams even after these limits.

## v0.1.83 — live hook status beside `ctl watch` title

`chatgpt-ctl watch` shows the most recently verified ZIP, time since download, and current hook runtime/stage runtime in both list and message-view headers. The header refreshes every two seconds from the watcher `/hook/status?chat_id=UUID` endpoint. After completion, the header shows completed/failed/aborted and total elapsed duration. The watcher maintains live stage status in memory and loads successful ZIP provenance from the existing per-project `.chatgpt-ctl-downloads/last-successful-zips.json`; no database migration is needed. A watcher restart clears live stage history while keeping successful ZIP history.

## v0.1.83 — code-block execution status and language colors

- Bash code-block language headers are green (`#56d48b`); SQL headers are purple (`#b78cff`).
- Replace verbose Run Bash / Run SQL buttons with compact play `▶` controls and a spinning indicator during execution.
- While running, show local start time and updating elapsed duration. After completion, show local completion time, elapsed duration and colored `[exit_code]` (green for zero, red for nonzero); unexpected transport/editor failures display `[ERR]`.
- Preserve the existing `wcc -t bash|sql -o` hook-folder/Nix execution and append-to-composer behavior.

## v0.1.81 — controlled browser chat appearance

`config.toml` now has an `[appearance]` section for chat transcript background,
user-question bubble background, question border color/width and font family.
The included example enables black `#000000` for chat and questions, muted
reddish `#923943` bubble borders and the locally installed
`JetBrainsMono Nerd Font`. Set `enabled=false` to restore native ChatGPT styling.
Changes require watcher restart, not a CLI rebuild or database migration.
The overrides apply to the controlled ChatGPT browser only, and the font will
fall back to monospace if the requested local font is unavailable. Check the
actual family name using `fc-list : family | grep -i jetbrains`.

## v0.1.80 — optional continuation source and explicit send gating

- `chatgpt-ctl send --continue-from` resolves the currently focused chat; `--continue-from -1` (and other positive/negative open-pane indices) selects a chat relative to open panes. `--continue-from=current` allows an explicit message argument, e.g. `send --continue-from=current "Implement the next feature"`.
- `chatgpt-ctl send --wait none|wait-for-answer|wait-for-hook` defaults to **none** (immediate posting). `wait-for-answer` waits for the latest user request to have a completed assistant reply, while `wait-for-hook` additionally waits for ZIP hook evaluation and any active/pending hook. Both inspect the **latest user message**, including build logs posted by hooks, and require a completed reply to it. The wait timeout is 65 minutes per send.
- `/send/readiness?wait=...` exposes the same gate; CLI HTTP read timeout extended beyond the wait budget.
- Automatic ZIP follow-up keeps the full hook/answer gate independent of the per-send `--wait` default.

## v0.1.79 — first-message ZIP continuation and send --continue-from

- When an enabled hook chat reaches its history limit, run `wcz .` and verify the resulting project archive **before** creating the successor chat. Attach the ZIP to the successor's **very first user message**, not to a later draft. The first message includes a link to the previous conversation and asks to continue development from the attached snapshot.
- Copy the original chat's hook settings (folder, child folder, Nix, stage overrides, enabled state) only after ChatGPT creates and exposes the new conversation UUID. Persist `chatgpt_watcher_chat_links` with `draft_ready=true` to indicate the first-turn ZIP is attached and already sent; there is no second draft.
- New manual `chatgpt-ctl send --continue-from CHAT [--new-chat] "request"`. The flag implies `--new-chat`; it resolves an existing hooked chat, creates a new project ZIP with `wcz .`, uploads it into the first sent message, and copies the source chat's hook configuration and link. Without text, a default continuation message is provided. `--chat` and `--draft` cannot be combined with `--continue-from`.
- If ZIP creation fails or the archive is invalid, do not send a new chat message. Archive generation still depends on the system `wcz` shell command and its existing `~/zips/<project-folder>.zip` output convention.
- For a pre-existing, unfinished rollover record created by older releases, the watcher does not create another successor automatically; handle or clear the existing record deliberately to avoid duplicate chats.

## v0.1.78 — message timestamps and extended answer waits

- `ctl watch` displays stored question first-seen time and assistant first-seen/completion timestamps (UTC) in viewer headers and question list previews, when available. `ctl messages --json` includes `created_at`.
- `send` recognizes both legacy `[data-message-author-role]` and current `[data-conversation-role]` / `data-chatgpt-search-message-ids` markup when acknowledging a submitted user message.
- After an emptied composer, avoid a duplicate click. If the user turn is still not visible at 60 seconds, log an **unconfirmed** submission and return `submission_status: "unconfirmed"`; do not claim confirmation.
- The asynchronous ZIP follow-up response/hook gate allows 65 minutes per answer (previously 15 minutes). Prior-answer send gate allows 65 minutes; new user-turn discovery allows 2 minutes.
- Message timestamps reflect **when the watcher first saw the message**, not server-side ChatGPT message creation time; historical data cannot be reconstructed if never observed.

## v0.1.77 — Bash/SQL code-block execution via wcc

In the controlled ChatGPT browser, Bash and SQL fenced blocks now gain a `Run Bash` or
`Run SQL` button adjacent to native `Enable word wrap` / `Copy code` controls.
Clicking executes `wcc -t bash -o` or `wcc -t sql -o` with the raw code block
piped to stdin. It runs in the configured chat hook's `folder/child_folder`
and inherits the build stage's `nix_flake` override (falling back to the hook-wide
`nix_flake` setting). The stdout/stderr and exit status are appended at the end
of the **current unsent ChatGPT message draft**, using editor insertion so
existing text isn't replaced. Native ChatGPT messages are not modified; the
output remains a draft until the user sends it. The watcher logs command start,
finish, cwd, Nix flag, exit status, and output size. Running commands is opt-in
by button click; generated code is untrusted and may modify files/database.
Maximum block size 200,000 chars; timeout 120 seconds; rendered output capped
at 160,000 chars. Requires watcher restart, no Rust rebuild or DB migration.

## v0.1.76 — interactive send composer and asynchronous ZIP follow-ups

- `chatgpt-ctl send` (no arguments) opens a Ratatui composer. Top line displays the selected open chat, title, UUID and current send-readiness status. `Tab` opens chat selection, arrow keys choose a destination, `Enter` accepts the selection. `Ctrl+R` refreshes status.
- Multiline editor: type/paste, Enter newline, Backspace delete, Ctrl+U clear, `Ctrl+Enter` or `F10` send, Esc cancel. `Ctrl+Up`/`Ctrl+Left` recall older user messages (most recent first); `Ctrl+Down`/`Ctrl+Right` move toward newer messages. These are stored messages from PostgreSQL, not the current terminal input buffer.
- `Ctrl+Z` toggles ZIP follow-ups. `Ctrl++`/`Ctrl+-` change this chat's persisted retry budget (0–20, default 2).
- Noninteractive: `chatgpt-ctl send --chat CHAT --zip-followup --zip-retries 2 'request'`.
- A background watcher job monitors the specifically submitted user turn, waits for assistant completion and the existing hook/send gate, and sends `Provide next version ZIP project` only when no ZIP evidence appears. Maximum follow-ups is the per-chat PostgreSQL setting, default 2; 0 means no follow-ups. Job status is exposed in `/status` as `zip_followups` and watcher logs use `[send/zip-followup]`.
- The CLI returns after the initial send; background jobs run only for the lifetime of the watcher process, require the same conversation pane to remain open, and stop on timeout, pane navigation or errors. The preexisting automatic ZIP hook handles downloads/builds when a ZIP is found; a chat hook must be configured and enabled to build.
- Existing `chatgpt-ctl send 'message'`, `--draft`, attachments and `--new-chat` remain available. No database reset is needed; `chat_send_zip_settings` is created lazily.

## v0.1.75 — same-message fallback for generated downloads

- Restore generic assistant-generated `Open Download ...` controls as candidates, even without `ZIP` or `.zip` in their labels.
- Try controls newest-first **within the most recent eligible assistant response**. If a link fails to download or does not contain valid ZIP bytes (e.g. release notes), try the preceding link from that response.
- Never fall back to links from older assistant messages when all links in the newest response fail.
- Automatic hook now passes all same-message candidate identities and marks them handled together after ZIP verification; the chosen verified ZIP label is saved as the cursor.
- Keep `ctl files` listing all attachment types; no DB migration or Rust CLI change.

## v0.1.74 — correct ZIP selection with multiple downloadable files in one response

- Automatic and manual hooks now require ZIP evidence (`.zip` filename or `ZIP` in the link label) instead of assuming every generated `Open Download` link is an archive. `ctl files` still indexes non-ZIP downloads.
- Fixes assistant responses containing `Download hydra-eth-bundle-0.2.5.41.zip` followed by `Download complete release notes`: the later release-notes control can no longer override the archive merely because it appears later in the same UUID-only assistant turn.
- No change to downloaded ZIP signature verification, assistant ownership validation, or hook cursors. Previously exhausted attempts require explicit `chatgpt-ctl hook run` because the watcher does not replay historical completed messages automatically.

## v0.1.73 — shared ZIP filename matching and watcher version visibility

- Fix manual hooks failing to enter the `ctl files` retrieval path when the assistant ZIP control is labelled `Open example.zip` but the attachment index labels it `example.zip`. Compare normalized filenames while still requiring the same assistant message ID.
- Preserve the Files-in-chat fallback when the indexed control cannot be resolved; normalize `Open ` in release-family identification as well.
- Log the resolved assistant-owned indexed file when the shared retrieval path is used.
- `chatgpt-ctl version` prints the CLI version and additionally `watcher: <version>` when a running watcher responds to `GET /status`. `--version` retains its standard Clap output.
- The watcher status endpoint includes `watcher_version`.

## v0.1.72 — recover native Chromium ZIP downloads for hooks

- A generated DIL `Open filename.zip` control can start a successful browser download without a Playwright `download` event. The direct hook ZIP downloader now snapshots the browser download directory before clicking and recovers newly completed, stable ZIPs if the event never arrives.
- The entire hook retrieval sequence also snapshots *before* its shared `ctl files` attempt. If that attempt initiates a native download but reports no event, recover the already downloaded archive without clicking the page again.
- Strip DIL `Open` / `Open Download` display prefixes when matching the actual browser filename. Accept Chromium `(N)` duplicate suffixes for the exact same release name. Reject previous files, different versions, ambiguous new candidates, and non-ZIP signatures; never downgrade to an older assistant ZIP.
- The continuation chat can use an internal `local-chatgpt:` transcript ID; v0.1.71's ownership fix remains intact. No database migration or Rust CLI rebuild required.
- Added regression test `tests/native-hook-zip-v72.mjs` covering exact label matching, duplicate download suffix, no stale replay, version mismatch, and invalid ZIP payloads.

## v0.1.71 — per-stage Nix control and pre-completion ZIP hook repair

- Add explicit Nix-enabled/Nix-disabled overrides to each build or custom hook stage, with hook-wide `--nix-flake` retained as the default for unqualified stages. `hook show` prints stored JSON including stage overrides; hook execution logs the resolved value.
- Repair an older automatic-hook regression: ZIP controls mounted while assistant generation was still in progress were marked handled before completion, preventing hooks from ever processing that artifact. In-flight assistant ZIPs now remain unhandled until completion.
- Existing hook configurations retain their previous command wrapping; no DB migration.

## v0.1.69 — restore automatic hooks with terminal-only stream-error recovery

- A previously rendered `Error in message stream` panel must not quarantine the entire chat. Recovery only applies when the panel belongs to the current last mounted turn at the transcript bottom; historic/virtualized panels allow normal ZIP polling and hooks to continue.
- The Retry click is scoped to the actionable alert and remains limited to three attempts per user message.
- Added regression coverage for historic-error guard and automatic-hook continuation.

### v0.1.68: stream-error retry and conversation title fix

- Automatically retry the visible **Error in message stream** panel (maximum three attempts per user message, 30-second cooldown), with diagnostic logs. The watcher does not persist or trigger hooks while the error is present.
- Correct conversation titles from the chat header instead of the global `[aria-current="page"]` Home button. Reject `Home` as a replacement title in database upserts, including sidebar and rescan paths. Existing corrupted `Home` titles are repaired when their conversation is scanned again.

## v0.1.63 — prevent manual hook downgrade when Files in chat has a newer ZIP

For `ctl hook run`, the watcher now compares the selected assistant-owned transcript ZIP to versioned ZIP filenames in **Files in chat**. A strictly newer version in the same filename family is downloaded from that panel and ZIP-verified, instead of building an older transcript ZIP. If that newer panel ZIP cannot be downloaded/verified, the hook fails rather than silently downgrading. Unrelated filename families or unversioned ZIPs cannot override the assistant-owned candidate. The regular `ctl files` behavior is unchanged.

## v0.1.63 — wait for previous answer and hook before ctl send

`ctl send` (including no-argument submission of the existing composer) now **waits** before uploading, replacing or sending anything when the target conversation has an unanswered user message, a streaming assistant response, an active hook, a pending ZIP retry, or an assistant response whose ZIP hook check has not finished. The watcher observes the same selected conversation through its existing browser pane and runs a three-sample idle barrier to avoid racing a newly completed response. Hook failures that have finished are considered *performed*, not successful; exhausted download retries do not silently block forever. The wait has a 9-minute timeout (the CLI request timeout is 10 minutes), failing without sending on timeout or navigation away from the selected chat.

When blocked, `ctl` prints an immediate informational message, for example:

```text
[send] Awaiting previous answer and hook: previous assistant answer is still generating. New message will be sent automatically when ready.
```

The watcher also logs state transitions under `[send] awaiting previous answer ...`. The CLI checks `GET /send/readiness` for the immediate status but **the server enforces the wait again** before submitting. `ctl send --draft` and `ctl send --new-chat` bypass the predecessor barrier. No new database migration is needed. **Rebuild the Rust ctl binary** for the CLI-side status; watcher-side gating is in `src/index.ts`.

## v0.1.61 — recover missed native browser downloads

If the browser completes a download but Playwright misses its download event, `ctl files` now inspects newly created files in the browser download directory (`$XDG_DOWNLOAD_DIR` or `~/Downloads`), requires an unambiguous filename and completed stable bytes, and verifies ZIP magic before copying into the requested watcher destination. Existing Playwright downloads remain the first choice. No preexisting or ambiguous file is reused.

## v0.1.59 — Never replay older ZIP when a newer assistant release exists

- `ctl hook run` selects only the newest assistant-owned ZIP by message turn/position, not the previously successful ZIP, saved cursor, or arbitrary Files-in-chat menu order.
- If a DIL download control opens a preview rather than downloading directly, retry through the exact message-owned file retrieval path, including preview-header Download.
- If the newest ZIP cannot be verified, abort **without extracting or building an older release**.
- The `wrong_zip.html` case contains a `v0.4.0` DIL link without `.zip`/`aria-label` in assistant turn 4 and the older `v0.3.zip` in turn 3. The scanner includes descriptive DIL download links and never downgrades.
- When viewer filenames differ from DIL link labels, the downloader identifies the single newly opened file tab by comparing tab IDs captured before the click.

## v0.1.58 — Recover DIL ZIP downloads and send existing composer

- `ctl hook run` detects assistant-owned `[role="link"]` ZIP pressables even when ChatGPT provides no `aria-label` (verified against `zip_fail.html`).
- Before scanning transcript attachments, hook tries the chat Files menu; if the primary ZIP scanner fails, it tries assistant-owned indexed file controls and verifies the ZIP header before extraction. Never execute user-uploaded content.
- `ctl send` with no arguments submits the *already populated* focused composer, including a staged attachment. It does not fill or erase text; `ctl send -c CHAT` works too. A disabled or missing Send button fails safely.
- `ctl send --draft -f FILE` remains unchanged; `ctl send --new-chat` still requires text or an attachment.

## v0.1.57 — Automatic chat-length rollover and ordered chat links

When a **visible conversation-length limit** is shown in a chat with an enabled
hook, the watcher creates a successor chat in the same project when its project
is known (otherwise uses the browser's default project). A short continuation
message containing the predecessor URL is sent to materialize the new chat UUID.
The watcher then persists the predecessor → successor relation and copies the
old `chat_hooks` record, including the folder, child folder, build command,
pipeline stages and enabled state.

After opening/focusing the successor, the watcher executes `wcz .` through
the user's `$SHELL` (interactive zsh/bash/fish when available, otherwise `sh`),
with `cwd` set to the predecessor hook's `folder`. It expects a fresh
`~/zips/<folder_basename>.zip`, verifies the ZIP header and `unzip -tqq`, and
prepares that attachment in the new chat using the same composer/upload code as
`ctl send --draft -f ~/zips/<folder_basename>.zip`. **The ZIP is not sent**;
the user can write the next instruction and send the message manually.

The link and archive/draft progress persist in PostgreSQL. A failed `wcz` or
upload is retried after 60 seconds without creating another successor, and
once the ZIP was built successfully an upload retry reuses the archive.
The old conversation and old hook remain unchanged; no hook build runs on
this handoff. Each old chat has at most one successor and each successor at
most one predecessor.

Ordered manual links:

```bash
ctl link OLD_CHAT NEW_CHAT       # previous -> next (UUID, title, or pane index)
ctl links OLD_CHAT              # show adjacent predecessor/successor links
ctl links NEW_CHAT
```

Link insertion rejects self-links, cycles, and ambiguous branching. Manually
linked chats don't automatically stage a ZIP; automatic rollover applies only
when the old chat reaches a visible length limit and has an enabled hook.

**Detection caveat:** The exact new ChatGPT length-limit HTML was not available
in this release's test files. The implementation uses several known UI phrases
and restricts detection to visible warnings, controls, and composer-adjacent
nodes, avoiding message content. A future DOM variant may need an additional
selector. The watcher requires `wcz` (either on PATH or defined in the user's shell
configuration) and `unzip` in its runtime environment.

## v0.1.57 — Retry newly generated ZIPs until downloadable

Automatic ZIP hooks no longer mark transient download failures as handled. Newly observed assistant-owned archives remain eligible for bounded, backoff-based retries across subsequent watcher polls, even after the assistant-turn baseline advances. Only the newest new ZIP is attempted. Successful verified downloads are marked handled before build; build failures are not retried.

## v0.1.55 — Lossless failed-build logs and immediate hook focus

`[hooks] failure_report_max_chars` now sets the inline-report threshold (default 6500), **not** a limit on diagnostics. Short failed-build output is sent inline; longer output is saved intact under `./var/build-logs/build-<chat-id>-<timestamp>.log` and attached to the ChatGPT failure message. The local log remains available if the upload or message send fails. The source is still `wcc build -o` stdout, with stderr used only if stdout is empty. Existing hook-failure exceptions are abbreviated for readability, but the complete build diagnostic is never truncated before persistence or upload.

`ctl hook run <chat>` now selects and focuses the target Chromium tab before downloading/building, using a non-blocking focus request. A new target tab is also focused immediately before its navigation/readiness wait; the full hook command itself remains synchronous and reports its final outcome.

## v0.1.54 — Configurable build default and low-lag failure reports

Set `[hooks] default_build_command = "wcc build -o"` in config.toml. Existing legacy chat hooks that store `wcc build` resolve to this configurable default; explicit per-chat commands still override it. `none` still skips the build. The build's stdout (the `-o` output) is used directly for failure diagnostics, with stderr fallback; clipboard reads were removed. The failure report is capped by `failure_report_max_chars` (default 6500, 1024–24000). Submission acknowledgement inspects only the latest user DOM bubble rather than scraping the full conversation repeatedly, reducing long-thread CPU/UI load.

## v0.1.54 — Reliable build failure diagnostic submission

- Build hooks now use their captured stdout/stderr as the primary diagnostic source, rather than invoking `wl-paste` before posting.
- When command output is empty, clipboard fallback is bounded to 3 seconds.
- Reports are capped to the last 24,000 characters to avoid flooding the browser editor.
- Send is scoped to the active composer form before falling back to the visible page control; a new locator is obtained on retries.
- Retains v0.1.44's message-confirmation and duplicate-prevention behavior.

## v0.1.52 — Save focused browser pane HTML by hotkey

While `bun run watch` is running, focus any ChatGPT browser pane and press
**Alt+Shift+H**. The watcher saves the complete current DOM HTML to the directory
where the watcher was launched, named
`chatgpt-<browser>-<chat-uuid>-<UTC-timestamp>.html`.

Configure in `config.toml`:

```toml
[snapshots]
hotkey = "Alt+Shift+H"  # or "Ctrl+Shift+H"; "off" disables
directory = "."       # relative to the watcher's process cwd
```

This is a Chromium-page hotkey, not a Zellij hotkey. It works on the foreground
browser tab, including when a project/file popup is open. It does not navigate
or change focus. Saved HTML contains page contents and possibly private data;
handle it accordingly. The shortcut is installed in each browser profile and
reinstalled after CAPTCHA/manual-login handoff.

## v0.1.52 — Files-in-chat menu first, ZIP-hook source comparison

- `ctl files` now attempts to download the selected exact filename using the right-hand **Files in chat** panel (`[role="tabpanel"][aria-label="Files in chat"]`) first. It opens that file’s preview and clicks the **Download** control in its viewer header. If the panel or file is unavailable, the existing message-scoped attachment downloader remains the fallback.
- Manual `ctl hook run` compares the first ZIP in the Files-in-chat panel (displayed newest-first) against the latest assistant-owned ZIP in the chat. If the filenames differ, it downloads and ZIP-signature-verifies the panel ZIP before running the hook; if they match, the chat ZIP workflow stays unchanged. Failed panel downloads fall back to the chat ZIP.
- Project-file retrieval is scoped to the **Files in chat** panel found in the supplied snapshot; the panel must be accessible in the active ChatGPT UI. Live navigation to the panel and actual browser downloads still require verification.

## v0.1.50 — Manual CAPTCHA handoff and resume

When a visible browser verification challenge is detected, `bun run watch` saves
its currently open tabs/focus, closes only the affected automated Chromium
context (releasing its profile lock), launches the **normal non-Playwright**
Chromium on the **same named profile** (identical to `bun run login --browser-name
<browser>`), and waits until you close it. The watcher then recreates the
previous tabs on a fresh automated context and resumes without restarting the
watcher process. No CAPTCHA solver or automated challenge-bypass code is used.

Detection intentionally requires active challenge UI or challenge navigation;
normal chat text discussing CAPTCHA and the background Cloudflare JS include do
not count. If manual login/browser relaunch fails, that browser is left paused
and a log entry is emitted rather than automatically retrying in a loop.

## v0.1.48 — chat-centric file search and index-only inventory

- `ctl files --open-chat`: dynamic fzf search over **indexed filenames**, showing one row per matching conversation. Each row displays the highest-ranked filename, abbreviated conversation title/UUID, project recency index (`0` = newest, `-` = not inventoried), and number of matching files. `Enter` calls the existing `/open` endpoint to open or focus the chat; it never downloads the file. This mode requires `fzf` and `python3` and cannot be combined with `--copy`, `--edit`, or `--download`.
- `ctl rescan-all Dima --index-only`: repeatedly expands `Show more`, refreshes project chat order/title/IDs in PostgreSQL, then exits **without running chat history workers**. Existing `scanned_at` markers remain intact. `--order-only` and `--recency-only` are aliases.
- Fuzzy filename selection is recalculated on every query change without database round trips. Multiple files in the same conversation produce only one selectable chat row.

## v0.1.47 — complete project inventory before rescanning

- `ctl rescan-all` now has an explicit **inventory phase**: opens the requested project, attempts to expand its project-specific **Show more** button until it disappears, waits for the number of chat links to grow after each click, and aborts instead of scanning only the first five chats if an expansion fails.
- Watcher logs `inventory BEGIN`, `inventory click Show more`, `inventory expanded`, and `inventory COMPLETE`. Only after all chat IDs and list positions are stored in PostgreSQL does the CLI print `[inventory] COMPLETE` / `[scan] START` and launch concurrent scan workers.
- Every scanned/failed row includes its ChatGPT title alongside its ID, and resumable runs retain the same order and previously scanned state.
- The inventory is scoped to `role=list[aria-label^="Chats in "]`, never to a conversation message's `Show more` button. Tabs opened by the inventory/scanner are closed as before.

## v0.1.46 — per-browser default projects and resumable project rescans

- `ctl default-project Dima` sets the default ChatGPT project for the virtually focused browser profile. `ctl default-project -b NAME Dima` selects a named browser, `ctl default-project` shows its current project, `ctl default-project clear` disables it. A ChatGPT project URL or `g-p-*` ID is also accepted.
- `ctl new-chat` and `ctl send --new-chat ...` open the configured project home page before composing, so new chats belong to that project. If no project is configured, they use the usual ChatGPT root.
- `ctl rescan-all [PROJECT] [--browser NAME] [--jobs N] [--force]` opens the project page in a temporary browser tab, expands its scoped chat list with `Show more`, persists the complete ordered inventory (newest first) in PostgreSQL, and rescans pending conversations. `--jobs` (default 2, max 8) controls parallel temporary tabs; existing tabs are reused and left open. Scan progress is persisted per browser, project and chat as each chat completes. A rerun skips completed chats; `--force` rescans them. Project inventory order is kept in `chatgpt_watcher_project_scans.project_order` (zero-based). A standalone `ctl rescan` also updates the per-project scan marker.
- Rescan keeps automatic historical ZIP hooks quarantined. Temporary tabs are closed afterward without taking virtual focus. Failed scans are not marked complete, and can resume on a subsequent run.
- Project extraction uses `a[href*="/g/g-p-"][href$="/project"]` to resolve project names and the project's `role=list[aria-label^="Chats in "]` for message-safe `Show more` clicks. Supplied ChatGPT DOM confirmed these selectors.
- New metadata is created by `ensureBrowserSchema`; old databases migrate on watcher startup without a manual reset.

## v0.1.45 — owner-scoped attachment downloads and unavailable-preview diagnostics

`ctl files` now clicks resource-card Download controls only inside the selected attachment’s original message. If ChatGPT shows “Couldn’t load this file”, the CLI reports that failure rather than treating the error banner as file contents. This change cannot restore an attachment no longer served by ChatGPT.

## v0.1.45 — verified hook diagnostic submission

- Hook failure reports no longer equate a successful Playwright click with a successful ChatGPT submission.
- `sendInPage` targets a visible Send control, waits for it to become enabled, and checks for a *new* user message matching the report.
- If the draft remains in the composer, submission may be retried (up to three bounded attempts). If the composer clears without message confirmation, submission is reported as ambiguous and **not retried**, preventing duplicate posts.
- Log entries distinguish `confirmed submitted`, `draft remains`, and ambiguous submission. `ctl send` uses the same safety checks.

## v0.1.43 — wrapped TUI preview and syntax-colored assistant code

- `ctl watch` **Enter** opens the in-terminal question/answer or code-block viewer with **word wrapping enabled by default**. Press `w` while viewing to toggle wrap on/off. Wrapping preserves indentation (`Wrap { trim: false }`), and the mode is shown in the footer. The setting is retained when switching between previews in a watch session.
- Assistant answers in the question/answer preview now recognize Markdown code fences (backticks or tildes), extract language tags, and apply the same lightweight Rust/Bash/TOML/Python/JS/TS syntax colors as the Code tab. Prose remains ordinary text with fuzzy-search highlighting.
- Viewer `End`, `PgUp`, and `PgDn` account for wrapped content to improve navigating long code and answers. The browse-in-browser shortcut `b` is unchanged.
- No database schema changes or watcher rescan required when code blocks are already indexed.

## v0.1.42 — TOML extraction and exact code-language filters

- `ctl rescan` now extracts both legacy `<pre><code>` blocks and modern
  `[data-code-block="true"]` containers with standalone `<code>` nodes. The latter
  is used for TOML in the current ChatGPT UI; each block is indexed once.
- In the Code tab (`ctl watch`, key `2`), filtering with just `rust`, `bash`,
  or `toml` shows **only** matching-language blocks, not text mentions in
  code or questions. Common aliases are recognized (`rs`, `sh`, `shell`, etc.).
  `lang:toml` explicitly filters a language as well. All other queries still
  use fuzzy matching across code, language, and the preceding question.
- TOML receives lightweight code coloring in the viewer.
- Re-run `ctl rescan -c "Bollinger viewer update"` after restarting watcher
  to replace previously stored messages with newly captured TOML blocks.

## v0.1.42 — interactive `ctl watch` viewer and search history

- `Enter`: opens the selected question/answer or full syntax-colored code block **inside Ratatui**, without changing the browser.
- `b` (alias `o`): opens the associated message in ChatGPT and scrolls to it, from either list or viewer.
- Viewer: arrows or `j/k` scroll; PageUp/PageDown, Home/End, Escape/Enter to return to list.
- Fuzzy search: visible Unicode-aware editing cursor, Left/Right/Home/End, Backspace/Delete; Up/Down browse previous submitted queries. Going past the newest history entry restores the unsent draft.
- Search history persists for the current `ctl watch` session; submit a search with Enter.

## v0.1.42 — quiet rescan quarantine and reliable bottom restoration

- The expected post-rescan hook quarantine is no longer logged on every polling tick. The initial `rescan complete` log and eventual `quarantine released` log remain.
- `ctl rescan` now returns the actual (possibly remounted) conversation transcript scroller to the newest messages, irrespective of its initial position, and waits for virtualization/layout to settle before removing history-read hook suppression.
- Errors during rescan still attempt to restore the viewport to the bottom in `finally`.

## v0.1.29 — `ctl files` preview and older-history retrieval

- If an indexed file click opens a preview instead of downloading, attempt its Download action, then save readable text/code from the preview as a local file (same `--copy`, `--edit`, and `--download` modes).
- If an indexed file is missing from the mounted chat DOM, scan incrementally upward through virtualized chat history, then restore the original scroll position (including bottom anchoring).
- The scan is bounded at 90 iterations; files deleted remotely or inaccessible through ChatGPT still report an error. Binary previews without a download control cannot be reconstructed from text.

# chatgpt-ctl

CLI (+ optional Bun scraper) for **ChatGPT conversation history** stored in **PostgreSQL**.

- **`chatgpt-ctl`** — minimal Rust binary (no Bun, Chromium, rustc, or PostgreSQL client in the runtime closure)
- Shell **completions** installed with the package (bash / zsh / fish), plus DB-backed chat suggestions
- **NixOS module** for global install + optional local DB/schema
- Optional **watcher** (`bun run watch`) that scrapes chatgpt.com using a persistent Chromium profile

---

## Shell completion in v0.1.25

Bash and Zsh both offer database-backed chat UUID suggestions at chat arguments
(`open`, `open -c`, `send -c`, `close`, `history`, `retry`, and `hook set/show/run/enable/disable/remove`).
The static Clap completion supplies subcommand names and options (`--folder`, `--stage`, `--chat`, etc.).

For the **local binary**, generating completion files does not automatically register them in your existing shell. Use either:

```bash
# Bash, for this session (run from the repository root):
source <(ctl/target/release/chatgpt-ctl completions bash)

# Zsh, for this session (run from the repository root):
source <(ctl/target/release/chatgpt-ctl completions zsh)
compdef _chatgpt-ctl chatgpt-ctl ctl
```

Nix-installed commands load their completion from the system's shell-completion search path.
After a NixOS rebuild, start a fresh interactive shell so the new definition is loaded.

Check database completion independently of the shell with:

```bash
ctl/target/release/chatgpt-ctl __complete-chat ""
```

That helper must print tab-separated UUID/title pairs. If it errors, check
`CHATGPT_DATABASE_URL` and the PostgreSQL server; if it succeeds but Tab shows
files, the shell completion definition is not registered for the command.

`chatgpt-ctl open -c 0` and `chatgpt-ctl open -c -1` are supported in addition
to the original `chatgpt-ctl open 0`/`open -1` forms.

## Install `chatgpt-ctl` only on NixOS (global)

### 1. Flake input

```nix
# flake.nix
{
  inputs.chatgpt-ctl.url = "github:YOUR_USER/chatgpt-ctl";  # or path:./chatgpt-ctl

  outputs = { self, nixpkgs, chatgpt-ctl, ... }: {
    nixosConfigurations.yourHost = nixpkgs.lib.nixosSystem {
      system = "x86_64-linux";
      modules = [
        ./configuration.nix
        chatgpt-ctl.nixosModules.default
        {
          nixpkgs.overlays = [ chatgpt-ctl.overlays.default ];
        }
      ];
    };
  };
}
```

### 2. Module options

```nix
# configuration.nix (or a dedicated module)
{
  programs.chatgpt-ctl = {
    enable = true;

    # Optional: create role + database + apply schema via systemd oneshot
    # (starts services.postgresql if needed)
    database.ensureLocal = true;
    database.name = "chatgpt_history";
    database.user = "chatgpt";
    # database.passwordFile = "/run/secrets/chatgpt-db-password";  # optional

    # Default CHATGPT_DATABASE_URL for shells (socket peer auth when ensureLocal)
    # databaseUrl = "postgres://chatgpt@/chatgpt_history?host=/run/postgresql";
  };
}
```

Then:

```bash
sudo nixos-rebuild switch
chatgpt-ctl chats
chatgpt-ctl history current
```

Completions ship with the package (`share/bash-completion`, `share/zsh/site-functions`, …). The NixOS module links these directories into `/run/current-system/sw/share` so enabled Bash/Zsh/Fish completion frameworks discover them automatically. `CHATGPT_DATABASE_URL` is used **only** for the optional dynamic chat UUID/title candidates; subcommand/flag completion works without a database connection.

For **Zsh** on NixOS, make sure completion support is enabled (typically `programs.zsh.enableCompletion = true;`) and run `exec zsh` after `nixos-rebuild switch`. If an older cached completion persists, remove `~/.zcompdump*` and restart Zsh. This release fixes an invalid top-level Zsh completion snippet generated by v0.1.21. Also works for `./ctl/target/release/chatgpt-ctl` if the packaged completion file is present in `fpath`.

### 3. Package-only (no module)

```bash
# one-off
nix profile install github:YOUR_USER/chatgpt-ctl

# or in configuration.nix without the module:
environment.systemPackages = [ inputs.chatgpt-ctl.packages.${system}.chatgpt-ctl ];
```

If you already ran `nix run .#setup-db`, set `CHATGPT_DATABASE_URL` to that instance:

```bash
export CHATGPT_DATABASE_URL='postgres://chatgpt:chatgpt@127.0.0.1:5432/chatgpt_history'
# or socket:
export CHATGPT_DATABASE_URL='postgres://chatgpt@/chatgpt_history?host=/run/postgresql'
```

### 4. Build from this repo

```bash
nix build .#chatgpt-ctl          # root flake
nix build ./ctl#chatgpt-ctl      # ctl-only flake (no watcher inputs)
nix run .#chatgpt-ctl -- chats
```

Runtime of the result is only the binary + completions + `share/chatgpt-ctl/*.sql`.  
**Not** pulled in: Bun, Chromium, rustc, PostgreSQL server/client, GTK, etc.

---

## `ctl/flake.nix`

Standalone flake for the Rust CLI alone:

```bash
cd ctl
nix build
./result/bin/chatgpt-ctl --help
```

---

## CLI usage

```text
chatgpt-ctl chats [--open] [--limit N] [-q substring] [--refresh]
chatgpt-ctl send "message text" [--chat CHAT | --new-chat] [-f PATH]...  # focused, targeted, or new chat
chatgpt-ctl open [CHAT|current]              # UUID/title; new pane unless already open
chatgpt-ctl close <CHAT|INDEX>               # close by UUID/title or 0-based chats index
chatgpt-ctl new-chat                         # open a blank chat in a separate pane
chatgpt-ctl download-last-zip [DIRECTORY] [--chat CHAT] [--extract-to DIR]  # virtual focus or routed chat
chatgpt-ctl history [CHAT|current] [--all] [--follow] [--json]
chatgpt-ctl retry <CHAT> enable|disable      # auto-click the final Retry button per chat
chatgpt-ctl history                          # interactive; TAB completes titles/UUIDs from DB
chatgpt-ctl message <uuid>
chatgpt-ctl hook set|list|show|enable|disable|remove ...
chatgpt-ctl completions bash|zsh|fish|elvish|powershell
```

The generated shell completions include all CLI subcommands and options. Chat arguments also have
DB-backed suggestions available through the hidden `__complete-chat` helper; `open` and `history`
retain their interactive TAB-completion prompts when invoked without a chat argument. For Bash,
add this after sourcing the generated completion file to enable dynamic chat UUID suggestions:

```bash
# Preserve the generated clap completion function, then augment chat arguments.
if declare -f _chatgpt_ctl >/dev/null; then
  eval "$(declare -f _chatgpt_ctl | sed '1s/_chatgpt_ctl/_chatgpt_ctl_static/')"
fi
_chatgpt_ctl() {
  local cur prev words cword
  _init_completion || return
  case "${words[1]}" in
    open|history|retry|close)
      if (( cword == 2 )); then
        mapfile -t COMPREPLY < <(chatgpt-ctl __complete-chat "$cur" 2>/dev/null | cut -f1)
        (( ${#COMPREPLY[@]} )) && return
      fi ;;
    hook)
      if [[ "${words[2]}" =~ ^(set|show|enable|disable|remove)$ ]] && (( cword == 3 )); then
        mapfile -t COMPREPLY < <(chatgpt-ctl __complete-chat "$cur" 2>/dev/null | cut -f1)
        (( ${#COMPREPLY[@]} )) && return
      fi ;;
  esac
  _chatgpt_ctl_static "$@"
}
complete -o default -F _chatgpt_ctl chatgpt-ctl
```

After updating the binary, regenerate shell completion files or rebuild/reinstall the Nix package.

For **zsh without Nix**, build the Rust CLI and install completions directly from that binary:

```bash
cargo build --release --manifest-path ctl/Cargo.toml
./scripts/install-zsh-completion.sh ./ctl/target/release/chatgpt-ctl
```

Ensure `~/.zshrc` contains the following before starting a new shell:

```zsh
fpath=("${ZDOTDIR:-$HOME}/.zfunc" $fpath)
autoload -Uz compinit && compinit
```

Then refresh the completion cache and start a new shell:

```bash
rm -f "${ZDOTDIR:-$HOME}"/.zcompdump*
exec zsh
```

The completion file is regenerated from the current binary, supports
`chatgpt-ctl`, the short command name `ctl`, and executable paths ending in `chatgpt-ctl`
(such as `./ctl/target/release/chatgpt-ctl`). It completes all current subcommands and options,
uses directory completion for `hook set --folder` and `--child-folder`, and file/directory
completion for attachment and ZIP paths. Chat-taking arguments also query PostgreSQL for UUID
candidates and display their titles; this dynamic part needs a working `CHATGPT_DATABASE_URL`.

`CHAT` may be a UUID, a title substring, `current`, or a live open-pane index. Numeric indices are shared across every chat-taking command: `0` is the first open chat, `-1` the last, `-2` the one before last, and so forth. If the watcher has no open panes, numeric selectors fail with an out-of-range error.
`open` without an argument and `history` without an argument provide interactive title/UUID autocomplete.

The browser-backed commands (`chats --refresh`, `open`, `new-chat`, and `send`) require Bun and the optional watcher.
Run them from the repository root, or set `CHATGPT_WATCHER=/absolute/path/to/src/index.ts`.
`CHATGPT_WATCHER_CONFIG` selects a non-default watcher config. For example:

```bash
chatgpt-ctl chats --refresh                 # fetch all sidebar chats and proper titles
chatgpt-ctl open "NixOS Wayland"            # unique title substring
chatgpt-ctl open                            # interactive title/UUID completion
chatgpt-ctl send "Review these files" -f ./notes.md -f ./src/main.rs
```

The watcher performs a full sidebar synchronization at startup and refreshes visible titles on every
watch tick, so renamed chats are updated in PostgreSQL. `chats --refresh` forces another full scan.

While `bun run watch` is running, it exposes a localhost control endpoint
(default `127.0.0.1:17381`). Each conversation is kept in its own Chromium tab/page:
`chatgpt-ctl open <CHAT>` focuses the existing page when that chat is already open,
or creates a new page and opens it otherwise. The watcher polls and persists messages,
Retry settings, and ZIP/build hooks independently in every open conversation page.
`chatgpt-ctl chats` marks every opened conversation with a cyan `●`. `chatgpt-ctl close <CHAT>`
closes a pane by UUID or unique title substring; `chatgpt-ctl close 0` closes the first
currently open chat and `chatgpt-ctl close -1` closes the last. Numeric chat selectors
always use the live `OPEN#` ordering, not the database-history `DB#` column. Closing the active pane focuses another open conversation,
or creates a blank ChatGPT page if none remain. `chatgpt-ctl send` submits into the virtual-focus chat by default. Use `--chat CHAT` to
send to a specific chat by UUID or title substring; if it is not already open, the watcher creates
a new pane for it. Sending focuses the destination pane. Browser tab focus is tracked from page
focus/visibility events, in addition to `open` and `send` commands.
`chatgpt-ctl new-chat` opens a separate browser pane at ChatGPT's root URL (`/`), leaving
existing conversation panes untouched. Set `CHATGPT_CTL_ADDR` for the CLI
or `CHATGPT_CTL_HOST` / `CHATGPT_CTL_PORT` for the watcher to override the address.
The interactive `open` prompt uses cached PostgreSQL chat titles and UUIDs for TAB completion.

`chatgpt-ctl download-last-zip [DIRECTORY]` asks the watcher to download the newest ZIP attachment
belonging to the latest assistant message in the virtual-focus conversation. Hook runs use the same
strict message-identity check and refuse to fall back to an older attachment when the latest assistant
message has no identifiable ZIP control. Pass `--chat CHAT` to route to a UUID, title, or chats index. With no directory it uses `[downloads].directory` from
`config.toml` (default `./var/downloads`). Add `--extract-to DIR` (alias `--unzip-to`) to
extract the downloaded archive into `DIR`; the original ZIP is kept. If the archive contains
exactly one top-level directory, its contents are merged directly into `DIR` (so no redundant
wrapper directory is created). Existing directories are merged recursively; files supplied by the
archive replace files at the same relative path, while unrelated existing files are preserved.
Relative paths are resolved from the directory where you run
`chatgpt-ctl`; `--extract-to` is marked as a directory argument for shell path completion. Example:

```bash
chatgpt-ctl download-last-zip ./var/downloads --extract-to ./work/latest-project
```

`chatgpt-ctl send "message text" [--chat CHAT | --new-chat] [-f PATH]... [--draft]` uses the watcher's browser
context. Without `--chat`, it sends to the virtual-focus pane. With `--chat`, it resolves a
UUID, title substring, or unfiltered chats index and sends to that conversation in its mapped
browser, opening a new pane if necessary. Use
`--new-chat` (alias `--new`) to create a separate blank pane, send the first message, wait for
ChatGPT to assign the conversation UUID, and print that acquired UUID. The watcher immediately persists the acquired UUID and first visible messages to PostgreSQL,
so the new conversation is available to `chats`, `open`, and `history` without waiting for the
next poll. The `--chat` and `--new-chat` options are mutually exclusive. It can also send file
attachments without message text. Add `--draft` (alias `--no-send`) to attach the files and fill the
composer without submitting; the draft remains editable in the selected browser pane. `--draft`
cannot be combined with `--new-chat` because ChatGPT does not assign a conversation UUID until a
message is submitted. Examples:

```bash
chatgpt-ctl send "Review this" -f ./src/main.rs
chatgpt-ctl send --chat "NixOS Wayland" "Check this fix"
chatgpt-ctl send --chat 6ae4c5ad-6410-83ed-abf0-7944c8969abf -f ./archive.zip
chatgpt-ctl send -f ./archive.zip
chatgpt-ctl send --new-chat "Start a new project and inspect this archive" -f ./archive.zip
chatgpt-ctl send --new "First message in a new chat"
chatgpt-ctl send --draft "Please inspect these files" -f ./src/main.rs -f ./project.zip
chatgpt-ctl send --chat "NixOS Wayland" --draft "Review this config" -f ./configuration.nix
```

### Per-chat automatic Retry button

Automatic retry clicking is configured independently from ZIP/build hooks and persisted in
PostgreSQL. The watcher checks the currently open conversation on each poll and, when enabled,
clicks the last visible button whose accessible name is exactly `Retry`. This targets the Retry
action at the end of the conversation (including the delivery-timeout alert shown in the supplied
ChatGPT page snapshot). A 30-second per-chat cooldown prevents repeated clicks if the UI keeps the
button visible after a click.

```bash
chatgpt-ctl retry "My project chat" enable
chatgpt-ctl retry "My project chat" disable
```

The command accepts a chat UUID or unique title substring. It can be used without configuring a
ZIP/build hook. The setting is stored in `chat_retry_settings` and takes effect on the next watcher
poll; no watcher restart is required. Automatic clicking only applies while the watcher is on that
conversation and a visible, enabled exact-name `Retry` button is present.

### Local conversations

Use `ctl open https://chatgpt.com/local/UUID` to open a local conversation in
the watcher profile that owns it. The watcher retains the local route during
session restore, history scans and subsequent opens by ID. To index older
turns in the focused conversation, run `ctl rescan`. Rescanning also indexes
PR links without starting historical builds.

### Optional pull request pipeline

The watcher indexes GitHub PR links in assistant replies. The question rail
shows each link and GitHub's OPEN, CLOSED or MERGED state. UNKNOWN means the
state could not be verified. The header uses conversation order to choose
between PR and ZIP answers. Historical links are indexed without running a build.

Configure the project with `hook set`, authenticate GitHub CLI, and make sure
`git remote -v` in the project root shows the matching GitHub origin.
`hook show` detects the repository automatically.

```bash
chatgpt-ctl hook show "My project chat"
chatgpt-ctl hook pr "My project chat"
# Optional additional check after the configured build, before merging
chatgpt-ctl hook pr "My project chat" --stage build --stage 'cargo test'
# Run a command automatically after every confirmed merge and main sync
chatgpt-ctl hook pr "My project chat" --stage build --after-merge 'hydra-zellij reset'
# Run the latest indexed PR (no URL copying)
chatgpt-ctl hook run "My project chat" --pr latest
# Explicitly run an existing link from this chat
chatgpt-ctl hook run "My project chat" --pr https://github.com/OWNER/REPO/pull/42
chatgpt-ctl hook pr "My project chat" --disable
```

If entering the development shell already builds the project, select a standalone
PR build command. For example, a flake exposing a cached `build-all` app can use

```bash
chatgpt-ctl hook pr "My project chat" \
  --build-command 'nix run .#build-all' \
  --stage 'custom@no-nix:hydra-zellij stop' \
  --stage build \
  --stage merge \
  --stage 'custom@no-nix:hydra-zellij reset'
```

PR hooks share the general hook's folder and Nix setting. As in `hook set`,
`custom:COMMAND` inherits that setting and `custom@nix:` or `custom@no-nix:`
overrides it. The watcher checks out the PR before the first stage. Place
`merge` after the build to squash-merge and sync main before the remaining
custom commands. If a check fails, the reset is skipped and services can
remain stopped. Without a merge marker, verified pipelines merge after
all checks. Bare shell commands retain their existing non-Nix behavior.

The standalone build runs once through `sh -lc` in the build directory, bypassing
the inherited `nix develop` wrapper and replacing the usual build command for
PRs only. The command must exit nonzero on build failure. If specifying stages
explicitly, include exactly one `--stage build` or `--stage build@no-nix`.

Use repeated `--after-merge` flags for ordered commands in the configured build
directory. This requires the project to start on `main`. Commands run via
`sh -lc` after GitHub confirms the merge and the local fast-forward succeeds.
A failure stops remaining commands and appears in the popup. The PR stays
merged. Stages before `merge` remain pre-merge checks.

**Enabling the default PR hook allows unattended builds and squash merges.**
Only enable it for trusted projects. A newly completed assistant answer with
one unclaimed, verified OPEN PR triggers the pipeline. An answer observed generating
before the initial baseline is also eligible; opening a historical reply alone is not.
PR eligibility is independent of late ZIP controls and stays pending within the running
watcher until a newer verified turn supersedes it. The watcher skips already claimed or
terminal PR links; multiple remaining OPEN PRs require an explicit choice. Repository-wide
polling is removed. Use the header run button for the latest linked PR or pass its canonical
URL to `hook run --pr`. A cached UNKNOWN status no longer disables Play; the backend checks
GitHub before claiming or running any PR. CLOSED and MERGED targets remain disabled. Plain `hook run`
still targets ZIP files. Use `ctl hook run --pr latest` for the latest indexed PR
in the virtual-focus chat, or `ctl hook run "My project chat" --pr latest` for
an explicit chat. The selector matches the header Play button, including indexed answers whose
completion flag is not yet persisted. To select an older PR or another link,
pass its exact URL. `ctl hook show` also displays the selected PR and live hook
progress when the watcher is running.

For an open PR targeting `main` from the configured repository, including
drafts, the watcher fetches the exact PR head and checks it out detached **in
the general hook's local folder**. It runs the configured build in the child
folder with the hook's Nix setting. Local settings and caches are available.
Build commands have the watcher's host permissions. Keep tracked files clean
and avoid editing or switching branches during the build.

The PR build inherits the ZIP build stage's Nix override. Use `--stage build@nix`
or `--stage build@no-nix` to override it. The watcher also recognizes older
`build` markers saved as shell commands.

If the latest completed assistant answer still links only the failed PR, the
watcher retries when GitHub reports a new head commit or a draft becoming
ready. An unchanged PR stays stopped. For older failures without a saved
revision or matching GitHub trace, use the header run button.

Only a failed build sends stdout and stderr to chat. Long logs are attached.
Custom checks still block merging and their errors stay in the hook popup. If delivery fails or cannot be confirmed,
the popup shows the saved log path under `var/build-logs` for recovery.
It restores the original branch or detached commit on success, failure and
cancellation. If Git cannot restore without overwriting files, the hook stops
and reports the checkout error. It never forces a reset.

After all checks pass, the watcher rechecks the head, runs `gh pr ready` for a
draft, then runs `gh pr merge NUMBER --repo OWNER/REPO --match-head-commit SHA
--squash --delete-branch`. After GitHub confirms the merge, it fast-forwards
local `main` when checked out, or fetches `origin main` on other branches.

The old standalone `gh-merge-latest -y` stage now selects this verified workflow.
Custom-only pipelines without that helper or a `build` stage continue running
their commands at the project root without automatic checkout or merge.
The Last PR popup tab retains command output within the bounded event history.

### Ordered hook pipeline (v13)

A hook is an ordered list of stages. The **default pipeline is `build → git-add`**;
`git-commit` is optional and **is no longer automatic**. Define stages with repeated
`--stage` options when configuring the hook. Order is preserved, and a nonzero
exit stops subsequent stages:

```bash
# Default build + Git staging, using the existing wcc build command:
chatgpt-ctl hook set "My project chat" --folder ~/src/my-project

# Build → staging → commit:
chatgpt-ctl hook set "My project chat" --folder ~/src/my-project \
  --stage build --stage git-add --stage git-commit

# Custom preparation / tests between or after stages:
chatgpt-ctl hook set "My project chat" --folder ~/src/my-project \
  --stage 'custom:./scripts/prepare.sh' \
  --stage build \
  --stage 'custom:cargo test --workspace' \
  --stage git-add \
  --stage git-commit \
  --stage 'custom:echo Finished'

# Override Nix per shell stage; unqualified stages inherit --nix-flake:
chatgpt-ctl hook set "My project chat" --folder ~/src/my-project \
  --nix-flake \
  --stage build@nix \
  --stage 'custom@no-nix:hydra-zellij reset' \
  --stage 'custom@nix:cargo test --workspace' \
  --stage git-add

# Custom stages may also be used without a build stage:
chatgpt-ctl hook set "My project chat" --folder ~/src/my-project \
  --stage 'custom:make lint' --stage git-add
```

`build` runs `--build-command` (default `wcc build`) in `--child-folder`, and
`build` and `custom:COMMAND` inherit the hook-wide `--nix-flake` setting
unless the individual stage explicitly overrides it via `build@nix`,
`build@no-nix`, `custom@nix:COMMAND` or `custom@no-nix:COMMAND`.
Stage settings are stored in the existing `stages` JSON (`nix_flake: true/false`);
no schema migration is necessary. Git stages run normally without Nix. `git-add` stages only archive files that `git ls-files --cached
--others --exclude-standard` considers tracked or non-ignored, respecting
`.gitignore`, `.git/info/exclude`, and global excludes. Ignored files stay
on disk but are not force-added. `git-commit` commits the staged index only
when changes exist; its message uses the staged Markdown diff, falling back
to `Auto update`. All stages log START and FINISHED with their position in the
pipeline, and shell stages log the executable command and exit code.

Existing hooks with no `stages` column value automatically use build + git-add,
so old configurations remain usable without reconfiguring them. A new `hook set`
replaces the hook's stage configuration. `hook show` prints the saved stages.

### Per-chat ZIP automation hooks

Hooks are managed dynamically by `chatgpt-ctl` and stored in PostgreSQL; no hook entries are
needed in `config.toml`, and changes are picked up by the running watcher on its next poll.

```bash
chatgpt-ctl hook set "My project chat" --folder ~/src/my-project
chatgpt-ctl hook set "My Rust chat" --folder ~/src/my-project --child-folder rust-edge-gui --nix-flake
chatgpt-ctl hook set "Docs chat" --folder ~/src/docs --child-folder website --build-command "bun run build"
chatgpt-ctl hook set "No build chat" --folder ~/src/docs --child-folder website --build-command none
chatgpt-ctl hook list
chatgpt-ctl hook chats                        # hook root is the current directory
chatgpt-ctl hook chats --folder ~/src/docs    # also accepts a positional path
chatgpt-ctl hook chats --repo owner/repo      # match GitHub origin across checkouts
chatgpt-ctl hook chats --repo --open         # select chats for current checkout's GitHub origin
chatgpt-ctl hook chats --all --open          # fuzzy search all configured hooks
chatgpt-ctl hook copy 0 -1                    # first open pane to last
chatgpt-ctl hook copy "My Rust chat" "New project" --replace
chatgpt-ctl hook show "My project chat"
chatgpt-ctl hook run                           # run against the virtual-focus chat
chatgpt-ctl hook run "My project chat"      # manually use the newest ZIP in a specific chat
chatgpt-ctl hook disable "My project chat"  # keep configuration, pause automation
chatgpt-ctl hook enable "My project chat"
chatgpt-ctl hook remove "My project chat"
```

`hook copy SOURCE DESTINATION` (alias `hook translate`) accepts UUIDs, unique title
substrings and live pane indices on either side. It copies ZIP and PR stages,
folder, build, Nix and clipboard settings and the enabled state. The source
stays intact. Run history and logs stay with their original chat. Use
`--replace` to overwrite an existing destination hook.

`hook chats [DIR]` lists UUIDs, titles and enabled states for all chats with
that exact hook root, including closed panes and disabled hooks. It resolves
relative paths and symlinks and defaults to the current working directory.

`--folder` is resolved and stored as an absolute path. `--child-folder` defaults to `.`.
`--build-command` is a shell command executed with the child folder as its working directory;
it defaults to `wcc build`. Set it to `none` to skip the build step entirely. With
`--nix-flake`, the command runs inside `nix develop <build-dir> -c sh -lc <build-command>`.
The clipboard command defaults to
`wl-paste -n`; override it with `--clipboard-command xclip --clipboard-arg -selection
--clipboard-arg clipboard --clipboard-arg -o` (repeat `--clipboard-arg` for each argument).

When a conversation pane is opened or navigated to, the watcher scrolls to the bottom, waits for
the composer and conversation UI to hydrate, and requires several consecutive stable message-list
snapshots with no active generation. It then persists the existing history and records the latest
assistant turn, latest user turn/message, and all existing ZIP controls as a baseline; this
initialization never runs a hook. Automatic hooks additionally require a newly completed latest
assistant message and a genuinely new user turn beyond that baseline. Before clicking, the watcher
re-resolves the ZIP target by its message identity; if the target is no longer uniquely present or
Playwright does not report a download, it refuses to click a fallback button and skips the hook.
This is deliberately fail-closed to avoid accidental clicks while switching chats or editing old turns.
After initialization, automatic processing is restricted to a ZIP control whose stable message UUID
belongs to the latest assistant message, or whose stable turn number exactly matches that latest
assistant message when a DIL portal exposes a different ancestor UUID. The turn must be newer than
the baseline, and its assistant message must have just completed. Historical ZIP links revealed by
scrolling, revisiting, or editing older turns are therefore ignored. ZIP controls without stable
message/turn metadata fail closed rather than triggering automation. Run `chatgpt-ctl hook run [chat]` (also available as `hook trigger`) to
manually download the ZIP attached to the latest assistant message in that conversation and run the same extraction,
build, and Git commit pipeline immediately. It refuses to substitute an older attachment if the latest
assistant message has no ZIP. An explicit chat argument opens that chat in its owning browser pane
if needed; with no argument, the watcher uses the already selected virtual-focus page. Manual runs
also work while a hook is disabled; disabling only pauses automatic
processing of new attachments. Omitting the chat argument (or using `hook trigger`)
selects the conversation under virtual focus across all browser profiles. With no argument,
`chatgpt-ctl` does not need to open its own PostgreSQL connection; the running watcher resolves
virtual focus and returns the selected chat UUID. If virtual focus is on a blank/new-chat page
rather than a conversation, the watcher returns an explicit error instead of guessing another chat. Each new ZIP is saved under
`<folder>/.chatgpt-ctl-downloads/`, checked for path-traversal entries, and extracted into
`folder`. The configured `build_command` runs from `child_folder` (or `.`) before any Git staging
or commit. The default is `wcc build`; set `--build-command none` to skip building explicitly.
A nonzero build exit sends the diagnostic to the hooked conversation, keeps the extracted files for
inspection, and stops without staging or committing anything. After a successful build (or when
building is explicitly disabled), the hook stages only actual files supplied by the archive and
skips paths matched by the repository's `.gitignore` rules. An optional `git-commit` stage uses the staged Markdown diff as the commit message
(or `Auto update` if no Markdown changes are present). `--nix-flake` runs
the configured build command inside that directory's Nix flake dev shell. Build failures read the
configured clipboard command (default `wl-paste -n`) and send that diagnostic to the hooked conversation.

The hook requires `unzip` and `git`; the configured build executable and, when `--nix-flake` is
used, `nix` must be on the watcher's `PATH`. The target folder must already be a Git repository with commit identity configured.

```bash
# Generate from the current binary; use the installer above for path + DB chat support.
chatgpt-ctl completions zsh > ~/.zfunc/_chatgpt-ctl
```

---

## Optional: Bun watcher (scraper)

Only needed if you scrape chatgpt.com into the same DB. **Not** required for the global `chatgpt-ctl` install.

```bash
nix develop .#watcher          # Bun + tools; no Chromium package (use your profile binary)
# config.toml:
#   [browser]
#   executable_path = "/home/YOU/.nix-profile/bin/chromium-regular"

bun install
bun run login                  # normal Chromium → var/chatgpt-profile
bun run migrate                # or rely on NixOS module schema service
bun run watch                  # persist messages when streaming completes
```

Login uses a **non-Playwright** Chromium process with `--user-data-dir` so Google/OpenAI cookies land in the profile; `watch` reuses it via `launchPersistentContext`.

Chromium launched by Playwright uses `chromiumSandbox = true` by default, so Playwright does not pass `--no-sandbox` and Chromium does not display its unsupported-flag warning. This can be changed in `[browser]` in `config.toml`; keep it enabled unless the host cannot provide a working Chromium sandbox.

---

## Layout

| Path | Purpose |
|------|---------|
| `ctl/` | Rust `chatgpt-ctl` source + `ctl/flake.nix` |
| `modules/chatgpt-ctl.nix` | NixOS module (`programs.chatgpt-ctl`) |
| `flake.nix` | Package, overlay, nixosModule, setup-db/flush-db apps |
| `sql/` | `schema.sql` / `flush.sql` (also under `$out/share/chatgpt-ctl/`) |
| `src/` | Optional Bun/Playwright watcher |
| `config.toml` | Watcher config |

---

## Database (already set up)

If you previously ran `nix run .#setup-db`, the module’s `database.ensureLocal` is optional — point `CHATGPT_DATABASE_URL` at that instance and install only the package:

```nix
programs.chatgpt-ctl.enable = true;
programs.chatgpt-ctl.database.ensureLocal = false;
programs.chatgpt-ctl.databaseUrl =
  "postgres://chatgpt:chatgpt@127.0.0.1:5432/chatgpt_history";
```

## ZIP download selection fix (2026-10-30)

The `download-last-zip` watcher checks ancestor conversation metadata for turn
numbers, logs detected ZIP candidates, and prefers candidates with a known
conversation turn over unpositioned resource-card attachments. This prevents
an uploaded ZIP card without turn metadata from overriding an assistant
attachment whose conversation position is known.
\n
## Watch hook repair (2026-10-30)

The automatic ZIP hook now shares the same `findZipTargets` and
`downloadZipTarget` helpers as the manual `download-last-zip` command. ZIP
attachments are de-duplicated using their containing message ID and filename,
and existing attachments are marked as the initial baseline when a hook starts.


## Conversation loading and hook safety (2026-10-31)

Every pane now has an initialization barrier: navigate, scroll to the bottom, wait for the composer
and message list to hydrate, then wait for three consecutive stable snapshots while generation is
idle. The watcher persists this snapshot and establishes the per-chat hook baseline before processing
any automation. Hook candidates must be the newest completed assistant message and have a stable
turn number greater than the initialization baseline. This prevents historical ZIP links that appear
when scrolling through or editing older messages from being clicked by automatic hooks.


## Multiple isolated browser accounts

The watcher now manages one Chromium profile per browser name while keeping a single
control server on the existing `127.0.0.1:17381` port. The existing
`[chatgpt].profile_dir` remains the `default` browser profile, so existing login
cookies and local storage are reused without moving the profile.

The existing profile is named `default`; `bun run login` creates/opens that profile.
Create another independently authenticated profile with:

```bash
bun run login --browser-name work
bun run login --browser-name research
```

Both `--browser-name name` and `--browser-name=name` are accepted. Stop the watcher
before logging into a profile that it currently has open; otherwise Chromium may refuse
to acquire the profile lock. After adding a new profile, restart `bun run watch` so it
can discover and attach to it.

Each command launches a normal Chromium window for ChatGPT. Sign into the account,
then close the window. Named profiles are stored beside the default profile in a
`<profile_dir>.profiles/<browser-name>/` directory. Browser names are lowercase
letters, digits, `_` or `-`; `default` is reserved for the original profile.

Start the watcher normally:

```bash
bun run watch
```

It discovers `default` and every named profile directory and attaches a separate
persistent Playwright context to each. Cookies, local storage, and browser session
state remain isolated. No browser-name option is needed for chat commands: a chat's
saved browser mapping determines where the command runs.

`chatgpt-ctl chats` now displays one combined table for all browser profiles (all rows by default; use `--limit N` to cap it), with
browser name, open/focused state, and separate `OPEN#` / `DB#` indices. Use the live
`OPEN#` index (including negative offsets from the end) wherever a chat selector is accepted, for example `chatgpt-ctl open 0` or
`chatgpt-ctl send --chat 1 "message"`. Titles must resolve uniquely; duplicate
matches are reported with their browser names. `chatgpt-ctl chats --refresh` asks
the running watcher to refresh all profiles, avoiding a second Chromium process
trying to lock the same profile.

The watcher maintains a virtual focus shared across browser profiles. `open` sets
it to the requested chat; focusing or manually navigating to a conversation in any profile
updates it as well. Blank tabs and non-conversation pages do not steal the last-chat focus.
Commands
without an explicit chat target (such as `send` and `download-last-zip`) use that
virtual focus. `download-last-zip --chat CHAT` also accepts a UUID, title, or chats index
and opens/routs that target automatically. A chat-specific command (`open`, `send --chat`, `retry`, or `hook run`)
is dispatched to the profile associated with that chat.

Open conversation panes and virtual focus are persisted continuously (debounced) whenever
a tab is opened, navigated, focused, or closed—not only on **Ctrl+C**. The watcher also
forces a final checkpoint on Ctrl+C/SIGTERM. On the next `bun run watch`, it reopens those
conversations in the same browser profiles, retains their per-browser tab order, and
restores the last focused conversation as virtual focus. Blank tabs and transient new-chat
pages are not saved. If a saved conversation is no longer accessible and ChatGPT redirects away from
that conversation, that entry is skipped rather than becoming the restored focus.
The session is stored in the additive `chatgpt_watcher_open_chats` PostgreSQL table; no
manual migration is needed because the watcher creates it automatically.

Focusing a chat that is already open no longer waits for the full conversation
readiness scan or re-scrapes the message history. It focuses the existing page and
returns immediately; the normal watcher scan continues to enforce conversation
readiness before persistence and automatic hooks. Newly opened chats still wait for
the initial page readiness gate. `chatgpt-ctl open` reports both total command time
and watcher-side time, which separates database/CLI delay from browser focus delay.

### Persistence regression check

The repeated-message persistence regression can be checked against any PostgreSQL database (the test uses a temporary table and rolls back):

```bash
psql "$CHATGPT_DATABASE_URL" -v ON_ERROR_STOP=1 -f tests/persistence-idempotency.sql
```

It verifies that identical watcher polls do not update message rows and that an incomplete-to-completed transition is reported only once.

### ZIP candidate selection and history

`chatgpt-ctl hook run` and the watcher's auto-hook use the same ZIP selector.
For the latest assistant message only, a sole download control whose label contains
`.zip` or the word `ZIP` is selected directly. Otherwise up to three candidate
controls are probed concurrently in isolated temporary tabs, and only a verified
ZIP is accepted. Non-ZIP downloads are removed; losing concurrent downloads are
also removed. No attachments from older assistant messages are eligible.

The last successful verified ZIP selection for each chat is saved in
`<hook folder>/.chatgpt-ctl-downloads/last-successful-zips.json`. This record
helps prioritize retries and re-runs; it does not bypass latest-message matching.

### Automatic delivery-timeout recovery

When the active conversation displays the exact error `Message delivery timed out. Please try again.`, the watcher automatically clicks the `Retry` button inside the matching visible alert. This works regardless of the optional per-chat generic Retry toggle. Retries are limited to three per error episode with at least 30 seconds between attempts. The counter resets once the alert is absent for two consecutive scans. Unrelated Retry buttons are not clicked by this recovery path.

### Browser close persistence and on-demand reopen (v9)

Closing a browser window manually marks its browser profile `auto_open=false` in
`chatgpt_watcher_browsers`, removes its open panes from the live `ctl chats` indicators
and from the persisted open-pane snapshot, and prevents it from reopening when the
watcher restarts. The watcher stays alive with no browser windows so its control
server can still handle requests. `ctl open <CHAT_ID>` or `ctl send --chat <CHAT_ID>`
will reopen the profile previously associated with that chat, and mark it eligible
for launch on later restarts. Browser focus is still event-driven; no compositor
or polling integration is added.

Normal watcher shutdown (`Ctrl+C`/SIGTERM) does not mark browsers manually closed.
Existing installations begin with `auto_open=true` until a browser is first
closed using the updated watcher.


### Live open-pane indices and virtual focus (v14)

`chatgpt-ctl chats` displays `OPEN#` as the watcher's live zero-based pane
index (`-` means not open). This is distinct from `DB#`, which indexes the
full saved-chat history. Opening or closing tabs automatically changes the
`OPEN#` values; CLI numeric selectors resolve against the latest live status. For every
chat-taking command, `-1` means the last open chat, `-2` the penultimate, etc.
Negative indices are accepted directly as positional arguments and as `-c` / `--chat` values.

```bash
chatgpt-ctl current                 # print only focused chat UUID
chatgpt-ctl current --verbose       # UUID and stored title
chatgpt-ctl send -c 0 "Hello"       # send to the first currently open pane
chatgpt-ctl send -c 1 "Hello"       # send to the second currently open pane
chatgpt-ctl send -c -1 "Hello"      # send to the last currently open pane
chatgpt-ctl send -c -2 "Hello"      # send to the second-last open pane
chatgpt-ctl open 0                  # focus the first currently open pane
chatgpt-ctl open -1                 # focus the last currently open pane
chatgpt-ctl close -2                # close the second-last open pane
chatgpt-ctl hook show -1            # inspect hook of the last open pane
chatgpt-ctl history -1              # history for the last open pane
chatgpt-ctl open                   # interactive fzf for saved chats
chatgpt-ctl send --chat UUID "Hi"   # send to saved chat; open its pane if needed
chatgpt-ctl send --help
chatgpt-ctl open --help
chatgpt-ctl current --help
```

When `send` begins its browser operation, it updates virtual focus and
dispatches `bringToFront()` asynchronously. Browser activation does not delay
the send operation. The watcher does not start background focus polling.

### CLI version (0.1.15)

```bash
chatgpt-ctl version    # prints 0.1.15
chatgpt-ctl --version  # prints chatgpt-ctl 0.1.15
```

The CLI reads its version from `ctl/Cargo.toml` at compile time via `CARGO_PKG_VERSION`. Nix package versions are synchronized to `0.1.15`. Rebuild the CLI after updating.

## ZIP hooks: assistant-only timeline cursor (v0.1.16)

- User-uploaded files (including `.zip` resource cards) are **never** hook candidates.
- Assistant-owned generated download links are associated with their message UUID, or unambiguous assistant turn metadata if UUID is absent.
- Candidate links are considered newest-first by assistant turn, then link order. A link without `.zip` in its text is eligible only when it is a generated assistant download control, and its bytes must validate as ZIP before use.
- For each chat, the successful cursor is stored under the hook project's `.chatgpt-ctl-downloads/last-successful-zips.json`. It is advanced after a verified download, not after an unsuccessful click. Later assistant files remain eligible even if they arrive in the same message.
- Hook execution extracts the **actual verified ZIP selected by the downloader**, not the most recent attachment text or a user upload. Old attachments are baselined on watcher startup and do not automatically retrigger a hook.


## Hook inspection (v0.1.17)

`chatgpt-ctl hook show` displays the hook configured for the current
virtual-focus conversation. The watcher must be running and have a focused
chat; this does not fall back to the most recently updated PostgreSQL chat.

```sh
chatgpt-ctl hook show                     # currently virtually focused chat
chatgpt-ctl hook show <chat-uuid>          # explicit chat
chatgpt-ctl hook show "project chat title" # existing title matching
chatgpt-ctl hook show --help              # updated CLI help
```

The explicit argument keeps its previous meaning.

## ZIP cursor and repeat suppression (v0.1.19)

Automatic ZIP hooks only attempt assistant-owned attachments newer than the
per-chat successful-download cursor. If no newer candidate exists, the watcher
skips the download and hook without an error. A failed/non-ZIP candidate is
marked as attempted for the current watcher session to prevent re-downloading
it on every scan. New attachment identities remain eligible. Explicit
`chatgpt-ctl hook run` can intentionally replay the last successful ZIP; the
cursor is not moved backward or rewritten on replay even if the attachment's
DOM index has shifted.

## Latest assistant ZIP selection (v0.1.19)

`chatgpt-ctl hook run` probes assistant-owned downloads in newest-to-oldest
conversation order, independent of the persisted automatic-hook cursor. The
first verified ZIP is extracted and passed to the configured hook. User
uploads are excluded. If the saved attachment is still visible, automatic
updates compare *actual current timeline position* instead of a stale stored
turn/DOM index; this prevents an old `.zip` from suppressing newer assistant
artifacts. A manual run may replay an older ZIP if newer downloads fail, but
never rolls the cursor backward.


## Persisted virtual focus (v0.1.20)

The watcher now saves the **explicit virtual-focus chat and browser** in a singleton
`chatgpt_watcher_virtual_focus` row (created automatically at startup). This is
independent of pane order and the last page navigated at startup.

During session restoration, synthetic page-focus/navigation events are ignored.
After all saved panes are restored and sidebar sync completes, focus tracking
resumes with the saved target. If the saved chat is no longer open or fails to
restore, the watcher falls back to the most recently focused surviving pane.

`ctl current` and `ctl current -v` should show the same chat before shutdown and
after relaunch, provided that chat's browser profile is still enabled and its
pane successfully restores.

Expected startup log: `[watch] restored virtual focus chat=... browser=... source=saved-target`.
No manual database migration is needed.

### Negative chat indices (v0.1.21)

All commands that accept a CHAT selector resolve signed numeric arguments against the
**live open-pane list** reported by the watcher. Positive indices count from the
beginning (`0`, `1`, ...), and negative indices count backwards (`-1`, `-2`, ...).
UUID and title selectors still resolve normally, including for chats that are not open.

```bash
ctl open -1                   # last open chat
ctl send -c -2 "message"     # second-last open chat
ctl close -1                  # last open chat
ctl hook show -1              # hook for last open chat
ctl hook run -1               # run hook for last open chat
ctl download-last-zip -c -1   # latest assistant ZIP in last open chat
ctl history -1                # history for last open chat
ctl retry -1 enable           # retry configuration for last open chat
```

Out-of-range negative indices fail without selecting a different conversation.

### v0.1.22 — system-wide and direct-binary shell completions

- Zsh dynamic chat candidates are injected **inside** the generated `_chatgpt-ctl` function (not at top level). This fixes `local`/`return` errors that prevented completions from initializing.
- NixOS module links `share/zsh`, `share/bash-completion`, and `share/fish` from installed packages.
- Works with system-wide `chatgpt-ctl` and Zsh path invocations like `./ctl/target/release/chatgpt-ctl`, once shell completion initialization is enabled.
- The standalone `ctl/flake.nix` no longer references SQL files outside its own flake root. The root flake retains SQL packaging.
- `chatgpt-ctl completions zsh` and all completion generators run without connecting to PostgreSQL. DB-backed candidates still require `CHATGPT_DATABASE_URL` (which may already be exported system-wide).

To check Zsh registration after reinstalling:

```zsh
print -l $fpath | grep -F site-functions
whence -w _chatgpt-ctl
print -r -- ${_comps[chatgpt-ctl]}
chatgpt-ctl completions zsh | head -n 3
```

## Automatic ZIP hooks: late attachments (v0.1.24)

An enabled hook treats an assistant-owned download control that **appears after
its chat's initial ready baseline** as a new event, including controls appended
to an existing assistant turn. The persisted successful ZIP cursor continues to
prevent replay of its own attachment, but a stale or absent cursor anchor never
filters out a genuinely new link *before* download. Automatic hook downloads
are restricted to newly observed assistant controls; they cannot fall back to
an older already-processed archive. Attempted controls are deduplicated for the
current watcher session, preventing repeated download/error loops. `ctl hook run`
still intentionally selects the latest verified assistant ZIP regardless of
the automatic hook baseline.

When the watcher starts with an already-present ZIP, it remains part of the
baseline and will not trigger automatically. Use `ctl hook run` to apply an
archive that arrived while the watcher was stopped.


### Zsh completion registration (v0.1.24)

The Zsh completion file now starts with `#compdef chatgpt-ctl ctl -p '*chatgpt-ctl'`.
The two explicit names register `chatgpt-ctl` and `ctl` in compinit's
command table; the pattern enables invocation through a path, e.g.
`./ctl/target/release/chatgpt-ctl`. Previous releases used `#compdef -p`
without registering the command names, which could fall back to file completion.

For a system-wide NixOS installation, enable `programs.zsh.enable = true` and
`programs.zsh.enableCompletion = true` in the NixOS configuration, then rebuild
and open a new Zsh session (or remove stale `~/.zcompdump*` and `exec zsh`).
Check with `print -r -- ${_comps[chatgpt-ctl]}` and
`chatgpt-ctl <TAB>`. The generated file is installed to
`$out/share/zsh/site-functions/_chatgpt-ctl`.

For a source-checkout binary **without a system-wide package**, install the
completion function once using `scripts/install-zsh-completion.sh` and ensure
`~/.zfunc` is on `fpath` *before* compinit. Merely building a Rust binary does
not automatically register completions in an already-running shell.


## v0.1.26 — verified extraction before hook stages

`hook run` and automatic ZIP hooks now log `extract START`, `extract FINISHED`,
`build sources ready`, and then `stage START`. Every archive is expanded to a
private staging directory, merged into the configured `folder` (flattening a
single top-level ZIP directory), and representative source-file hashes are
checked against the extracted bytes before invoking the configured build.
The `child_folder` controls the **working directory for build/custom stages**,
not the extraction destination. For example, `folder=~/gh/chatgpt-history-watcher`,
`child_folder=ctl`, `build_command=wcc build` extracts into the project root
and runs `wcc build` inside `ctl`.

If a hook downloads the wrong project ZIP, the log now identifies the actual
archive and destination **before any build command runs**. Build failures caused
by unrelated commands inside a custom stage are separate from extraction.

## v0.1.27 — interactive file browser

`chatgpt-ctl files` (or `ctl files`) opens **fzf** over files observed in
conversation panes. Both generated assistant downloads and user-uploaded file
controls are indexed in PostgreSQL. The picker shows the link/card display name,
the beginning of the associated user message, chat title, UUID, live open-pane
index (`-` when closed), and file owner. Rows are ordered by conversation-file
freshness (message timestamps, then message/attachment order).

```bash
ctl files                         # select, download to temp, open with xdg-open
ctl files -c 0                    # filter to first open chat
ctl files -c -1                   # last open chat
ctl files -c "Watcher project"    # filter by title
ctl files --download ~/Downloads # save the selected file to a directory
ctl files --copy                 # download and put file CONTENTS in wl-copy
ctl files --edit                 # download and open with $EDITOR or vi
ctl files --edit --editor 'code --wait'
ctl files --help
```

`fzf`, `xdg-open`, and optionally `wl-copy` / `$EDITOR` must be installed. The
watcher must be running to download from ChatGPT, including for previously
observed, currently closed conversations. A closed conversation is opened in a
temporary watcher page for download, then that page is closed. The separate
file-index table is created automatically at watcher startup.

**Index coverage:** Files are added as the watcher observes each conversation
in its browser panes. Preexisting *unvisited* chats are not backfilled by the
PostgreSQL message-history table because that table stores text, not attachment
references. Open an older chat once to index its downloadable controls. ChatGPT
may change how its user-upload file preview exposes the Download button; when
no download event can be obtained the command returns an error rather than
clicking an unrelated page control. File actions don't run project ZIP hooks.


## v0.1.28 — list only currently opened chats

`chatgpt-ctl chats --open` (or `chatgpt-ctl chats -o`) displays only
conversations currently open in watcher browser panes, in the watcher's
live `OPEN#` order. The existing `chats` default still includes history.
The `--limit N` option limits **open rows after filtering**, not the first N
rows of history. `--query` filters chat titles/UUIDs; `--refresh` remains
available. The `--open` variant requires the watcher control server running
so a connection error is reported rather than silently showing an empty list.

```bash
chatgpt-ctl chats --open
chatgpt-ctl chats -o -l 3
chatgpt-ctl chats --open --query watcher
chatgpt-ctl chats --open --refresh
```


### v0.1.30: `ctl files` indexed attachment recovery

Recognizes ChatGPT resource buttons such as `Open preview of example.sh`
(including shell scripts and other development artifacts). The previous
scanner missed these controls entirely, so retries incorrectly reported
that the file was missing. If an indexed attachment is outside the mounted
message range, the watcher now scrolls the conversation's message viewport
upward in bounded increments, logs each scroll attempt at DEBUG level,
and restores the original conversation scroll position afterwards.

### Live HTML snapshot (`ctl html`, v0.1.32)

```bash
ctl html > chat.html
ctl html -c -1 -o /tmp/chat.html
ctl html 0 -o /tmp/first-chat.html
ctl html 6ae588eb-c258-83eb-a545-7681d9b1b082 > /tmp/watcher.html
```

Without a selector the command captures the virtually focused open chat. The HTML comes directly from Playwright's currently mounted DOM. The command does not scroll, navigate, open tabs, or alter virtual focus. An explicitly selected chat must already be open. HTML snapshots can contain private conversation content and account identifiers.


### v0.1.32 — history scrolling does not trigger hooks

`ctl files` may scroll through old assistant messages to recover an indexed file.
The watcher suppresses ZIP automation during such scans and rejects previously
unseen ZIP controls belonging to assistant turns older than the most recently
observed assistant turn. Late attachments from the current turn and actual new
turns continue to work. A message without a stable turn number must be newly
completed before its attachment can trigger an automatic hook.

### v0.1.33 — scoped attachment preview retrieval

`ctl files` only clicks Download controls belonging to the newly opened file preview (never a global body button). If the preview's Download action is blocked or no download occurs, it attempts to extract the text/code preview instead. Preview cleanup runs in `finally`, followed by the existing chat scroll restoration even on failure.

### v0.1.34 — attachment download event synchronization

`ctl files` retains download listeners on the conversation and preview popup pages throughout retrieval instead of timing out after 1.8–2.5 seconds. It awaits `Download.saveAs()` and checks the saved file before acknowledging success, gives delayed download events precedence over text preview fallback, and always disposes listeners and closes previews. History-scroll restoration and suppression of automatic hooks during file retrieval remain in place.


### v0.1.35: file picker and retrieval hardening

* Deduplicate a file's inline `Open Download` link and resource-card `Open preview` control by (message UUID, displayed filename).
* Prefer the attachment-specific inline download control; fall back to the resource-card path.
* Suppress previously persisted duplicate rows in the CLI picker, and clean up duplicate identities when the watcher reindexes a message.
* Restore chat scroll position even after failed retrieval, including subsequent virtualized layout reflow.


## Ratatui history navigator (`ctl watch`) — v0.1.37

Use `ctl watch` to browse the conversation under watcher virtual focus, or `ctl watch -c 0`, `ctl watch -c -1`, `ctl watch -c UUID`, or `ctl watch TITLE`. This is a full-screen terminal UI backed by persisted PostgreSQL message content; it needs no page scraping to show history.

- **1 / 2 / Tab**: switch between questions (newest-first, displaying relevant assistant matches) and fenced code blocks (all messages, each labeled with the preceding user question).
- **/**: fuzzy filter on user questions and model answers, or on question headers and code content; matching characters appear highlighted; results rank by fuzzy match quality. **Enter** or **Esc** stops typing.
- **Up/Down**, **j/k**, **PgUp/PgDn**, **Home/End**: navigate.
- **Enter** when not typing: open the corresponding assistant answer (or exact code source message) in the watcher-controlled browser; the watcher loads older history incrementally if necessary. It does not run ZIP hooks while navigating.
- **Esc**: clear filter, then quit; **q**: quit.

Code tab indexes Markdown fenced code (backtick or tilde fences) from user and assistant messages. The picker previews the first four lines of each block. ChatGPT content that the database does not contain cannot be shown until the watcher observes and persists it.


## v0.1.37 — Rust build fix

Moved the `mod watch;` declaration below the crate-level `//!` documentation in `ctl/src/main.rs`. This resolves `E0753: expected outer doc comment` when building v0.1.36. No intended behavior changes to `ctl watch`.


## v0.1.38 — rescan and code highlighting

`ctl rescan` (or `ctl rescan -c CHAT`) revisits the selected conversation,
loading historical windows incrementally, and refreshes PostgreSQL messages
and file records without triggering ZIP hooks. Existing browser scroll is
restored on exit. `ctl watch` now recognizes actual ChatGPT `<pre><code>`
blocks persisted as fenced code with language labels and highlights common
Rust/Bash/Python/JS syntax in the Code tab.

## v0.1.39 — rescan must never run historical ZIP hooks

`ctl rescan` now quarantines automatic hooks **by chat**, before navigation begins and after the history walk completes. Page-level scrolling suppression alone was insufficient: the regular poll reclassified older ZIP controls as fresh as soon as the scan ended. The quarantine survives until a user sends a genuinely new message (not merely an older virtualized DOM window becoming visible). On release, the watcher rebases ZIP identities and ignores that transition poll. Explicit `ctl hook run` remains available. A guard is also checked immediately before an in-flight automatic build.


### v0.1.49 — ChatGPT file-tab downloads

Recognizes the file preview right-hand `role="tabpanel"` (`data-tab-id="chatgpt-file:…"`) and clicks its header Download button for the exact requested filename. Archive unsupported preview messages are not accepted as file contents.

### v0.1.60 — manual hook readiness and current-route safeguards

- Explicit `ctl hook run` now waits for a **stable assistant-owned ZIP** in the requested `/c/<uuid>` route instead of requiring the entire React message-history DOM to stabilize first. This handles generated files already present in the pane despite history-readiness timeout; it does not select user uploads.
- Checks that the download belongs to the correct chat and the assistant has finished streaming, polling for up to 20 seconds by default. Selects the newest assistant-owned ZIP and refuses to downgrade on download failure.
- Avoids the redundant 45-second full-history readiness wait when opening a new pane specifically for `hook run`.
- General watcher readiness detects when the pane URL has changed and aborts stale-route waits instead of retrying the wrong chat for 45 seconds.


### v0.1.64: hook downloads reuse `ctl files`

Assistant ZIP hooks now first retrieve the newest message-owned archive through the same
`downloadChatFile` path as `ctl files`. This supports file-preview tabs, native
browser download recovery, and indexed controls. A prose download label such as
`ChatGPT History Watcher v0.1.62 — complete project ZIP` can also be resolved
to a uniquely matching Files-in-chat filename such as
`chatgpt-history-watcher-v0.1.62.zip` after a failed indexed retrieval.
Assistant ownership and newest-turn selection remain required, and ZIP signature
verification happens before extraction; hooks never fall back to an older ZIP.


### v0.1.65: chronological Code tab and clipboard/editor actions

- `chatgpt-ctl watch`: the Code tab displays blocks by persisted message sequence descending, with later blocks within one message first. Filtering by text or language retains chronological order instead of fuzzy-score order.
- In the code-block viewer (`2` → select a block → `Enter`), press `c` to copy the **complete raw code** (without line numbers/ANSI sequences) via `wl-copy`. This works inside Zellij with a Wayland clipboard (`wl-clipboard` required).
- Press `e` to write the selected block to a temporary file with a language-appropriate extension and open it using `$EDITOR` (fallback `vi`). The TUI temporarily leaves its alternate screen while the editor runs and returns afterward. The temporary file is left in `/tmp/chatgpt-ctl-code/` for reuse.
- The viewer footer shows the new shortcuts. Rebuild the Rust `chatgpt-ctl` binary after updating.


### v0.1.66: late ZIP controls for UUID-keyed assistant turns

The automatic hook now retains the latest newly completed assistant message ID
while waiting for its ZIP download control to mount. On ChatGPT layouts with
UUID-based turn keys (`<uuid>:2:assistant`) and no numeric `turn-N` key, a ZIP
rendered several polls after message persistence is still eligible. Older ZIPs
from history loading or watcher startup are **not** eligible. A newer completed
assistant reply supersedes unresolved eligibility from an older reply. ZIP
verification, retry backoff, and hook failure safeguards remain unchanged.

If the watcher was opened **after** the answer and ZIP were already complete,
its initial baseline deliberately ignores that existing artifact. Use
`chatgpt-ctl hook run` to apply that existing ZIP explicitly.


### v0.1.67: cancellable hooks and replace-on-run

- `chatgpt-ctl hook abort [CHAT]` aborts an active automatic/manual hook and waits for its cleanup. Without CHAT it targets virtual focus. An idle hook reports no running hook.
- `chatgpt-ctl hook run [CHAT]` cancels the previous hook for that chat by default, waits for completion, and starts a new download/build using the latest ZIP.
- Build/custom commands run in isolated process sessions on Linux so abort signals the entire shell/Nix command group, not just the shell.
- Aborted pipeline stages cannot proceed to the next stage or send normal build-failure diagnostics. Other chats' hooks are unaffected.
- CLI rebuild and watcher restart required. Cancellation is cooperative for browser downloads and file extraction; archive merge is not transactional.


### v0.1.71: local-chatgpt assistant ownership fix

The message scraper now accepts assistant nodes tagged with the active visible transcript's `local-chatgpt:` selection UUID, even when the URL uses a different canonical chat UUID. It continues excluding unrelated conversation surfaces. This fixes manual-hook readiness timeouts where a complete assistant ZIP is visible but `scrapeCurrentChat()` drops all assistant messages. Readiness timeout errors now include scraped message counts, assistant counts and streaming status.


## v0.1.98 — question navigation rail and configurable chat hotkeys

The watcher injects a page-scoped keyboard handler and a narrow clickable rail at the edge of the conversation. The larger dot and `current/total` counter follow the question at or immediately above the reading line. The rail uses PostgreSQL user message IDs in stored sequence order plus newly mounted DOM questions; it does not fetch message bodies. On incompletely indexed chats, counts/order may be incomplete until `ctl rescan -c CHAT` has indexed the conversation. Click any dot to navigate; unmounted turns are located by bounded incremental scrolling. Escape or manual wheel/touch input cancels a search. No background scrolling is performed. While navigating historical questions explicitly, ordinary automatic hook/retry polling is suspended for that page until it returns near the bottom, to avoid executing old attachments.

```toml
[appearance.navigation]
enabled = true
rail = true
in_editors = false
side = "right"
color = "#923943"
muted = "#666666"

[appearance.navigation.hotkeys]
previous = ["Ctrl+H", "Ctrl+Shift+ArrowUp"]
next = ["Ctrl+Shift+ArrowDown"]
```

`previous` first jumps to the user question above the reading line, then to the preceding question. `next` jumps to the next user question. Bindings may be strings or arrays; use `"off"` or `[]` to disable an action. Duplicate bindings and conflicts with `[snapshots].hotkey` are rejected. Set `rail = false` to keep hotkeys without a rail. By default hotkeys do not intercept typing/editing in the composer, code editors or other editable controls; set `in_editors = true` to opt in. Native Chromium accelerators may take priority (especially Ctrl+H); the page handler cannot guarantee overriding browser chrome. Use Ctrl+Shift+Up/Down if necessary. Only controlled ChatGPT conversation routes are affected. Restart the watcher and reload the page after configuration changes. No database migration.

## v0.1.99 — Python execution and question previews

- Python and `py` blocks have a configurable yellow border (`appearance.code.python.border`, default `#e5c34b`) and use the same local editing, output history, PostgreSQL persistence and per-stream selection as Bash/SQL.
- Python runs via `wcc -t bash -o --stream`, feeding a quoted heredoc to `python3 -` in the existing hook cwd and optional Nix shell. Python must be available in that environment. The original Python source is stored in execution metadata. Code executes only after an explicit Run click. Standard input is used for source, so interactive Python input is not supported.
- Code toolbar buttons inherit native control sizing and spacing; empty status and hidden Copy edited controls no longer occupy space.
- Hovering or focusing question markers shows an animated black glass preview with the navigation accent border, question order, and up to 1200 characters of indexed or mounted question text. Reduced-motion preferences are respected.
- No database migration required. Restart the watcher and reload the conversation.


## v0.1.100 — shared code toolbar, Monaco and docked question navigation

Bash, SQL and Python now share the same code controls, including a fallback
header for plain fenced blocks without the native ChatGPT toolbar. Python still
executes through the quoted Bash heredoc wrapper via `wcc`.

```toml
[appearance.code]
monaco = true
background = "#000000"
border_width = 1

[appearance.navigation]
side = "left"
```

Run `bun install` after updating: the watcher now depends on pinned
`monaco-editor` 0.52.2. The watcher bundles Monaco from local dependencies
using Bun, with no CDN scripts. It initializes the editor on demand when a
supported code block mounts. Read-only Monaco views have line numbers, lexical
syntax highlighting and black backgrounds; the existing Edit / Save / Reset /
Cancel controls switch to an editable model and preserve original assistant code.
The same saved local source is sent through `wcc`. Native wrap controls update
Monaco word wrapping. `monaco = false` (or bundle/initialization failure) retains
the previous native rendering and textarea editor. This is a lightweight code
editor, not a language-server integration. Models are disposed when their DOM
hosts disappear.

The question rail defaults to the native left App navigation rail. If that rail
is not visible, it falls back to the left transcript edge. Existing
`side = "right"` remains an explicit opt-in to the right overlay; change it to
`"left"` when merging an older config. Current-question tracking uses the
viewport's virtualized turn container, or the nearest preceding mounted question,
without reusing a stale marker from another part of the chat. The current marker
updates without replacing the other buttons; hovering shows a transparent animated
outline and the existing black glass question preview. Reduced-motion mode is
supported.

No database migration is required. After installing dependencies, restart the
watcher and reload its browser panes.

## v0.1.101 — compact question rail

The left docked rail sits directly below the native navigation shortcuts, with the profile controls still at the bottom. The current question retains a small colored center dot surrounded by a larger transparent outline; hovering expands the outline without hiding the dot. The connecting line begins and ends at the centers of the first and last chronological markers (no line for a single question). No new configuration or database migration is needed.


## v0.1.102 — question rail navigation and Monaco diagnostics

The active transcript is resolved before selecting its scroll host; inactive/inert
conversation surfaces are ignored. The question index is calculated from the
viewport reading anchor, not the top of the entire transcript. Mounted prompt
IDs take precedence over virtual turn wrapper keys, and mounted order corrects
stale DB order among the observed prompts. Marker clicks are intercepted in the
capture phase and carry a stable prompt UUID. Navigation compensates for CSS zoom,
rechecks alignment after virtualized remounts, can reverse its search at an edge,
and permits a newer click to supersede an ongoing jump. The last visible question
is selected at the bottom even when its short answer prevents top alignment.

Monaco registers Bash (`shell`), SQL and Python tokenizers synchronously instead
of relying on dynamic language chunks. The watcher logs bundle preparation and
initialization errors. A dashed yellow edit-button outline and tooltip identify
loading/fallback mode; `data-ctl-renderer` on the block exposes `monaco`, `native`,
`loading`, or `fallback`. The existing appearance configuration is unchanged.
After extracting, run `bun install`, then optionally run the credential-free local
Monaco diagnostic:

```bash
CHROMIUM_PATH=/etc/profiles/per-user/mg/bin/chromium-regular bun run monaco:check
```

The diagnostic builds the actual local Monaco dependency, intercepts every browser
request with a local HTML fixture, and verifies tokenization and editing. Restart
the watcher and reload the chat after updating. No schema migration is required.

## v0.1.103 — lazy code output previews and tab status

- The browser restores saved execution metadata first, creates history panels in small asynchronous batches, and loads only the visible/open history stream. Other runs and stderr load on selection; loaded previews are cached in their mounted panels. PostgreSQL remains authoritative for full output and send selections.
- A small progress label before the composer model/effort selector shows history restoration and output-preview loading. No full-page loading overlay. Preview rendering yields between 4 KiB chunks.
- Chromium chat tabs receive a local generated status favicon: amber hook running, blue assistant generating, purple output loading/aborted, green hook completed, red hook failed, muted blue idle. Native favicon selection may depend on Chromium/site policy.
- The question rail is owned by a body-level portal, aligned to currently visible native sidebar controls and free space. It no longer changes native flex layout. When there is insufficient free space it falls back to the chat edge.
- No schema migration or new dependencies. Offline browser fixtures: `python tests/browser-output-lazy.py`, `python tests/browser-navigation-virtual.py` (requires Python Playwright and Chromium).

### v0.1.108 — selected output attachments

`[outputs] always_attach_files = true` uses separate stdout/stderr text files, including small outputs. Empty streams are omitted. `prepare_on_selection = true` reconciles native composer attachments asynchronously after run completion or selection changes. `open_previews = false` makes clicking a recognized run attachment navigate to the source block; enable it to allow Alt/Ctrl-click to open the native preview. Unrelated attachments are untouched. Files use the existing run-ID filenames and PostgreSQL metadata. Uploads use temporary private disk files rather than large inline editor inserts or buffer payloads. Native upload completion remains dependent on ChatGPT. Source navigation searches mounted blocks and virtualized history; legacy attachments without matching run metadata are unchanged.

### v0.1.109 — attachment lifetime and stream colors

Retain private upload backing files until the browser context closes, rather than deleting them when a pending attachment card first appears. Abrupt termination may leave temporary directories in the system temp directory. Restore independent stdout/stderr and history tab colors and borders; the language color remains on the shared outer frame and code toolbar.

### v0.1.110
Combined per-run output reports with command and exit code, bounded concurrent preparation, batched native upload, filename normalization and attachment metadata/progress. Live upload not verified.

### v0.1.111

Output attachment cards now use green (stdout), red (stderr), or split green/red (combined) borders, with a black command preview instead of filename and O/E marks. Exit codes are independently colored. Native remove controls sit above the card overlay and remain clickable. Command previews are limited to 1024 characters for indexed runs; the attached report retains the complete source. Native upload progress remains visible.

### v0.1.112 — persistent shell sessions

The hook popup has borderless Play and shell toggle controls. The latter uses the build-stage Nix override or hook-wide default, starting one Bash process per chat in its configured working directory (optionally under `nix develop`). The session run button on executable blocks queues work in that process; normal Play continues using independent wcc invocations. Bash is sourced, Python runs as a child interpreter, and SQL uses wcc within the existing shell. Environment variables, shell functions and cwd survive Bash runs. Shell session output is captured in temporary files and displayed at completion, not streamed while running. The 120-second command timeout closes the session; queued commands fail if it closes. Sessions are noninteractive and do not survive watcher restarts. A sourced command can change shell behavior or exit the session; no TTY or stdin interaction is provided. Output capture retains the existing database size limit, but temporary files may grow during execution. Combined attachment borders use a continuous green-to-red gradient. Run `node tests/persistent-shell.mjs` for a real Bash regression and `python tests/browser-monaco-edit.py` for mocked browser execution routing.

### v0.1.114 — execution attachment presentation

- Hide native document labels and icons on recognized execution cards in drafts and history.
- Use configured monospace font and source language color for execution timestamps; retain independent exit-code and stream colors.

### v0.1.117

- Flush composer against the bottom edge; remove native footer spacer. Composer Stop uses a transparent background and the native action accent.
- `[appearance] cursor_glow = true` (default): clipped, mouse-following highlight for composer, question bubbles, code blocks and custom popups. Set `false` to disable. Respects reduced-motion preference.
- Persist successful hook completion at the pipeline boundary; recover terminal status from matching run trace evidence after restart. An interrupted run with no terminal evidence is still marked aborted.

### v0.1.118
Smooth cursor glow with scroll hit-testing, white default question/composer/rail accents, full-width questions, optional `appearance.user_message.text_accent`, visible current rail dot enlargement, inline progress beside picker, browser ZIP retry input (0 disables; positive values invoke existing ZIP monitor). Browser ZIP option resets on send. Deferred send is still single-draft, not a durable queue.

### v0.1.119

Click the composer’s running-code indicator to jump to the executing block; repeat to cycle through concurrent runs. Enter/Space also work when the indicator is focused. Execution attachment previews support wheel/trackpad scrolling without visible scrollbars; click-to-source and native removal remain available. Command previews are bounded to 8192 characters. The hook header shows a green Bash (`$_`) or Nix (`❄`) glyph while the persistent shell is active.

### v0.1.120

- Composer activity uses normal text sizing and live execution elapsed time; queued shell commands show Waiting and link to an active shell code block when available. Backend reports actual execution start.
- ZIP retry slider, outside-click hook dismissal, header active-code elapsed time.
- Repair incomplete executable block initialization and re-hide replaced native source beside Monaco.

### v0.1.121

- Deferred Send now polls the existing backend wait-for-hook gate, including ZIP downloads, corrective build-log responses and ZIP follow-ups. A failing readiness check holds the draft instead of sending it.
- Automatic backend sends preserve deferred text in memory and restore it once the gate opens. Native queued attachments cannot be safely transferred across drafts: conflicting automatic follow-ups stop rather than send those files with diagnostics. If a diagnostic fails or is unconfirmed, deferred sending remains blocked; cancel the queue and verify the report before retrying. This is still a single deferred draft, not a persistent multi-message queue.
- ZIP retry slider is attached to the document body, positioned above the trigger, closed on outside click/Escape and adjusted with the wheel over the trigger or popup. The control remains available in an empty existing-conversation composer. Values remain 0–20, initially zero.
- Offline regression: `python tests/browser-deferred-send.py` exercises a clipped single-line composer, wheel adjustment, waiting for backend readiness and automatic diagnostic submission followed by restoration of a queued text message.

### v0.1.122

Sanitize NUL bytes and unpaired UTF-16 surrogates in hook trace text and all `sql.json()` metadata writes. Valid Unicode, literal backslash escapes, and raw `bytea` stdout/stderr are preserved. No schema migration is required. Regression: `node tests/postgres-safe-json.mjs`.

### v0.1.123: automatic persistent shells and hook-aware command queue

Opening a controlled chat with a configured hook now starts its Bash/Nix shell automatically (the Nix choice follows the build stage). The persistent Run icon is available while initialization is in progress, and Ctrl+Enter selects this mode for configured chats. Shell startup errors are displayed in the hook popup and automatic retries are throttled to 15 seconds. Manual Stop suppresses auto-start on that page until a different chat is visited or a shell command is explicitly requested.

Persistent code-block and terminal commands share the per-chat FIFO. At the head of the queue, commands wait for initialization, the existing deferred-send hook readiness gate, and ZIP follow-ups (including build-diagnostic responses). Cancelling a waiting code block does not close the shell. Regular Play remains independent. This gate is checked before starting each command; it does not prevent a new manual hook from starting after a shell command is already running. A response that has not settled or been evaluated by the watcher can keep commands waiting; there is no execution deadline.

Regression: `node tests/shell-hook-gate.mjs` and `python tests/browser-code-stop.py`. Authenticated browser, live Nix and PostgreSQL integration are not covered by these offline tests.

### v0.1.124

Output history and stdout/stderr tabs use neutral gray text and borders when excluded from the next message and the configured output selection green when included. Active views retain a subtle background tint independent of inclusion.

## v0.2.0

- Ctrl+Enter accepts a live, visible executable-block cursor highlight when keyboard focus is neutral. Focused code editors retain their normal shortcut priority; the message composer is excluded.
- ZIP retry controls mount beside the native model/reasoning picker after the composer geometry is stable for 600 ms. Stale controls are removed on navigation. The rail waits for a stable sidebar gap and is hidden when no non-overlapping docking space exists.
- Rail previews show indexed question time, observed assistant duration and indexed user/assistant attachments (including ZIPs). Hook progress carries the selected assistant ID for new runs, allowing the last hooked question to be colored. Historical timings and message associations depend on the accuracy of the index; unobserved values are unavailable. Existing hook states without source IDs may not have a marker.
- Deferred Send requires explicit backend readiness, two stable ready observations, and a final check after output preparation. Missing latest turns, pending hook work, and unresolved ZIP workflow readiness block submission. Late ZIP controls have an additional eight-second grace period after newly observed assistant completion. ZIP follow-ups themselves do not wait on their own busy flag. Return to the latest conversation viewport if historical browsing prevents readiness verification.
- Browser tests include stable rail docking, hover metadata, hook markers, deferred diagnostic priority and existing execution shortcuts. Live authenticated browser, Bun/PostgreSQL and Nix integration have not been verified for this release.
- Runtime download cursors are not included in the release ZIP, so installing an update does not overwrite local successful-ZIP history.

### v0.2.1

- Mount ZIP retry controls inside the native trailing picker row; enforce horizontal alignment.
- Reserve a sidebar rail slot when native navigation leaves insufficient space; retain stable layout gating and rail metadata.
- Add offline Chromium regression coverage for crowded navigation and vertical composer wrappers.

### v0.2.2 — ZIP retry defaults and stop-on-artifact

- `ctl send 'request'` sends an explicit zero retry budget. The omitted flag no longer serializes to `null` or inherits earlier settings. The terminal composer starts at zero as well. A positive `--zip-retries N` enables up to N automatic follow-ups (0–20); `--zip-followup` remains accepted for compatibility but does not enable retries by itself.
- Normal retry monitoring stops when an assistant-owned ZIP download/link is detected in the current request/retry workflow, including earlier replies before automatic build corrections. Evidence includes visible controls, indexed assistant file metadata, or a matching verified download cursor. Old assistant turns and user uploads do not count. ZIP provision is distinct from successful download/build; the automatic hook still owns that workflow. Missing artifacts are rechecked after hook readiness before sending a retry.
- Hover over the browser ZIP control or slider and press a digit 0–9 to set the count directly. Wheel/slider adjustment still supports 0–20. The unchecked-by-default `Force all retries even if ZIP provided` checkbox opts into the previous unconditional request behavior. A `!` suffix marks forced mode. The choice remains selected until unchecked or the conversation changes; the numeric budget resets to zero after submission. CLI equivalent: `ctl send --zip-retries 2 --zip-force-retries 'request'`.
- Forced follow-ups continue to wait for the assistant and hook/build correction workflow; the retry count is a budget, not permission to bypass readiness or failed submissions.
- Pass attachment selector arguments explicitly into Playwright browser callbacks rather than relying on unavailable lexical closures. Accept native `data-message-id` ownership and actual ZIP extensions in link destinations.
- Regression checks: `node tests/zip-followup-policy.mjs`, `python tests/browser-zip-evidence.py`, `python tests/browser-deferred-send.py`. Live authenticated ChatGPT, Bun/PostgreSQL and Rust CLI builds are not covered by these offline tests. No new dependencies or database migrations.

### v0.2.3 — Reading anchors

With `[appearance] cursor_glow = true`, assistant responses have an 85px-radius reddish hover glow (other surfaces retain their existing glow). Hover over answer text and press `Alt+Shift+A` to pin a larger 155px-radius reading marker. Press the same shortcut again to clear it. `Alt+Shift+R` returns to the marked text if the answer is mounted. The anchor follows text offsets through scrolling and ordinary streaming DOM replacement, using a message/search-unit identifier when available. It is local to the current page and clears on conversation changes; it is not persisted across reloads. If a virtualized answer is unmounted, the marker is hidden until it is mounted again. Both shortcuts can be configured under `[appearance]` (`reading_anchor_hotkey`, `reading_anchor_jump_hotkey`); set either to an empty string to disable it. The watcher does not alter native auto-scroll behavior.

### v0.2.4

- Stable composer ZIP/status ordering; active ZIP remaining counter and visible forced retry checkbox.
- Batched live output rendering and slower status updates; exclude local UI mutations from transcript scans.
- Backend run status reconciliation, explicit shell waiting reasons, and collapsible Runs tab with saved and live history. When waiting for latest conversation turns, click the waiting status to return to the bottom.

### v0.2.5 — automatic rollover handoff

Automatic conversation-length rollover for a chat with an enabled hook attaches both the freshly generated and integrity-checked `wcz .` project ZIP and `previous-question-and-answer.txt` to the successor's first user message. The handoff includes the old conversation ID, title and URL, the latest captured user question, and subsequent assistant content. Incomplete or missing answers are labeled explicitly. The current conversation tail is preferred when mounted; otherwise the indexed PostgreSQL history is used. Temporary handoff files are private and retained until the successor pane closes to support native attachment uploads. The explicit `ctl send --continue-from` behavior is unchanged.

Test: `node tests/continuation-handoff.mjs`.

### v0.2.6

- Sidebar and question-rail wheel events scroll the chat by default; disable with `[appearance.navigation] sidebar_scroll_chat = false`.
- Global fallback cursor glow is enabled by default when appearance and cursor glow are enabled. `[appearance] global_cursor_glow`, `global_cursor_glow_color`, and `global_cursor_glow_radius` configure the fallback; existing local accents and reading anchors retain priority.
- Taller reserved rail slot, smaller top gap, 28px bottom clearance, white question counter. Native sidebar controls retain priority over rail height.

### v0.2.7
Double-click assistant text to move the reading anchor; an expanding red ripple marks placement. `appearance.reading_anchor_double_click` and `appearance.reading_anchor_ripple` default to true. Existing hotkeys remain available.

### v0.2.8 — shell conversation readiness

Resolve the scroll host from the visible transcript ancestry rather than the first matching pane. Ordinary readiness checks remain read-only. An explicitly queued persistent-shell command can recover a historical viewport by scrolling to the actual conversation end up to three times, spaced at least three seconds apart, when not generating or navigating. Hook checks, ZIP retries, cancellation and FIFO ordering still apply. The watcher uses the same transcript geometry when leaving historical navigation.

### v0.2.9 — native conversation-end detection

Prefer the scroll host containing the route-matched transcript. For the Codex-style virtualized layout, recognize a hidden native footer Scroll to bottom control with a completed final response and a zero-height trailing spacer even when the geometric bottom is more than 250px away. Do not use similarly named code-block buttons. Preserve generation, hook evaluation, pending ZIP and FIFO gates. Correct the TypeScript signature for explicit viewport recovery. Regression coverage uses the observed footer/virtualizer structure, not the live authenticated page.

### v0.2.10

Shell FIFO readiness no longer scrolls the transcript automatically. A mounted completed final turn with a zero trailing virtual spacer can satisfy latest-turn readiness independently of scroll position. Hook, ZIP and cancellation gates remain intact; if the latest turn is unmounted, click its waiting status to return manually.

### v0.2.11

Live reruns retain output selection when saved history is restored. Clicking the running status or run history tab reopens live stdout/stderr without restarting the command.


### v0.2.12 — canonical conversation chronology and `ctl last`

Virtualized transcript windows assign local sequence numbers starting at zero. Persisting these numbers directly caused earlier messages to appear at the end of the database history (and at the top of `ctl watch`). The watcher now merges observed chronological windows into a single conversation-wide sequence, with the verified mounted tail taking precedence over legacy ordering. Sequence changes and message writes commit together under a per-chat PostgreSQL advisory transaction lock. No schema migration is required. Existing rows are preserved; disconnected historical windows without known order are conservatively placed before the known suffix.

The automatic rollover captures and persists the actual mounted tail before creating the successor or building its first-message project ZIP. If the tail is unmounted, it explicitly mounts the end once using a bounded history traversal. It will not submit an older indexed exchange when the latest question cannot be verified. An unanswered question is retained; an assistant-only tail can recover its exact already-indexed parent question from the native search key. Normal shell execution and ordinary polling never scroll the transcript for this repair.

```
ctl last                       # latest recorded exchange of the virtually focused chat
ctl last -c -1                 # latest exchange of the last open pane
ctl last -c CHAT_UUID --json   # question, answers, IDs and completion metadata
ctl last CHAT_UUID > last-exchange.txt
ctl last-exchange              # alias
```

`ctl last` is a read-only PostgreSQL query and shares the chronological sort used by `ctl watch` and rollover. It does not navigate, trigger hooks, or wait for generation. An unfinished response is explicitly labeled; an unanswered question does not fall back to an older answered pair. Reopen an existing `ctl watch` TUI to reload the corrected history.

For data indexed by older versions, opening the conversation with its newest turn mounted repairs the observed suffix automatically. Run `ctl rescan -c CHAT_UUID` to rebuild the order across earlier virtualized windows as well, including closed chats. Rescan explicitly starts at the verified settled tail and merges overlapping windows while walking backwards. Historical records from inactive branches or unmounted windows are not deleted; a bounded rescan may not reach every old turn. A legacy closed chat that has not been revisited/rescanned may still contain incorrect sequence numbers.

Regression tests: `npm run test:conversation-order` and `python tests/browser-conversation-tail.py` (offline Chromium with Playwright).

### v0.2.13
- Rescan traverses historical windows until verified genesis, with bounded no-progress detection and partial-history preservation.
- Persistent-shell readiness accepts an active route-owned transcript independently of composer visibility; tail, streaming and hook checks remain mandatory. Probe failures are reported separately from a missing transcript. No automatic scrolling.


## v0.2.14 — Persistent SQL connection override

SQL blocks include a Connection field above the code, shared across SQL blocks in the same conversation. It saves immediately in browser localStorage, survives reloads in the same browser profile, and is isolated by conversation UUID. Reset clears the override and restores the existing `wcc -t sql -o --stream` path. Normal Play and the persistent shell both snapshot the connection at submission; editing the field does not change an already queued run. Enter in the field does not run SQL. Bash and Python are unchanged.

The field accepts libpq connection parameters, e.g. `service=hydra`, `postgresql://localhost/hydra`, `host=/run/postgresql dbname=hydra user=mg`, or a database name. Because the wcc SQL connection override interface is not part of this source tree, explicit overrides use `psql -X -w -v ON_ERROR_STOP=1 --dbname=...` with SQL on stdin, in the existing hook cwd / Nix environment. The existing watcher output capture, selection, history and cancellation paths are retained; wcc-specific formatting is not used for explicit overrides. `psql` must be available in the execution environment. Authentication must be noninteractive. The persistent shell retains its previous output delivery behavior (capture at completion). No target is saved into watcher run metadata, but browser localStorage and process arguments are not secret stores: do not enter passwords; use `.pgpass` (0600) or a local libpq service. The override does not change the watcher's own database or wcc's saved default. Each new chat starts with no override.

Regression: `node tests/code-execution.mjs`, `python tests/browser-sql-connection.py` (mocked storage and execution in offline Chromium), browser UI, shell gate, Monaco and live rerun tests. No new package dependencies or database migrations. Live PostgreSQL/psql and Nix integration not tested.

## v0.2.15 — wcc SQL connection selector

Replaces the v0.2.14 browser-local libpq text field with a compact native select beside the SQL language label and a refresh button. Connections are read using `wcc connection list --json` from the exact code-execution directory (`hook.folder` resolved relative to config, plus `hook.child_folder`), in the hook's configured Nix environment when applicable. The first entry in the MRU list is selected. Changing the option invokes `wcc connection set USER DATABASE`, verifies the resulting list, and synchronizes mounted SQL blocks. No new browser-local connection storage is used; persistence belongs to wcc. Reloading a pane reads the saved list again. A focused pane also refreshes at most every 30 seconds; the manual refresh button is available for external changes. Previous browser-local URI overrides are ignored.

Both Run and persistent-shell SQL use `wcc -t sql -o --stream`, not direct psql. The selected user/database and folder are captured on submission, checked against the current saved list, and reasserted with `wcc connection set` immediately before the SQL process starts. The SQL source is passed via stdin; names are arguments, not interpolated shell code. Persistent-shell SQL runs in a subshell rooted at the hook directory even if an earlier Bash command changed its working directory. A failed selection, missing list, changed hook folder, or empty history will not silently execute against an unknown default. Populate an empty list using the installed wcc connection commands in the hook directory.

Because wcc may share a global default, watcher-managed SQL execution and connection changes are serialized across all chats. This can delay a selection until another SQL command finishes. External wcc processes and manually authored Bash commands are outside this lock. The watcher does not read or return passwords. Requires the wcc release supporting `connection list --json` and `connection set USER DATABASE`. No new package dependencies or database migrations. Tests: `node tests/wcc-connections.mjs`, `python tests/browser-sql-connection.py`, browser UI regressions. Real wcc/PostgreSQL and Nix integration require local verification.

### v0.2.16 — SQL connection diagnostics

Filter watcher output for `[sql-connections]` to inspect request validation, hook paths, subprocess arguments, exit status, bounded stdout/stderr, timing and parse/folder validation errors. Review logs before sharing, as subprocess output may contain private information. Connection behavior is unchanged.

### v0.2.17 — host-side wcc connection discovery

All `wcc connection list --json` calls (initial load, refresh, selection validation, post-selection verification and pre-execution validation) run directly using the watcher process PATH and the resolved hook working directory, even when the hook enables Nix. Connection selection (`set`) and SQL execution retain their configured execution environment. Debug logs distinguish hook_nix from discovery_nix. The host and Nix wcc installations must use compatible connection storage.


### v0.2.18 — completion sounds and animated favicon

Six original synthesized PCM WAV sounds are bundled in `sounds/`. The watcher plays them on the host using `paplay` (included in the watcher Nix development shell), never inside a hook's Nix environment. The `[sounds]` table controls global enable and player; event subtables independently control `enabled`, `volume` (0..1), and optional `file` (relative to config or absolute). The executable must support paplay arguments. Missing player/audio server is logged without blocking execution. Existing configs without these tables use bundled defaults. Set `[sounds] enabled = false` to mute all notifications. Regenerate the sounds with `python3 scripts/generate-notification-sounds.py`.

Answer completion is announced after live persistence. Hook-enabled answers wait for the eight-second late ZIP window and a successful hook check. Automatic hook transitions play a distinct sound once per assistant message; a ZIP arriving after the grace window can produce both the earlier plain answer sound and the later transition. Hook success and terminal failure have separate sounds; transient download retries and cancellation are silent. Code block success/nonzero exit chimes occur after output persistence, not on history restoration; cancellations and pre-execution failures are silent. Startup baselines and historical rescans do not emit completion sounds. Concurrent sounds may overlap. Actual playback needs an accessible PulseAudio/PipeWire audio server.

`[favicon] animate = true`, `interval_ms = 200` (150..2000) animate blue answer, amber hook, yellow code and purple loading rings. Terminal icons are static; reduced-motion preference disables animation. Chromium may throttle background tab timers. No database migration. Tests: `node tests/notification-sounds.mjs`, `python tests/browser-favicon-animation.py`.

### Edit individual hook stages

```sh
ctl hook append --chat 1 --pr 'custom@no-nix:hydra-zellij reset'
ctl hook remove-stage --chat 1 --pr 2
ctl hook append 'custom@no-nix:echo done'
ctl hook remove-stage 3
```

Without `--chat`, use virtual focus. Without `--pr`, edit ZIP stages. Removal uses one-based indices in the JSON stage array printed by `hook show`. PR custom stages appended this way run before automatic merge. Existing hook settings are preserved.

### Project chat index

Use the hook directory or its GitHub origin to find related conversations without scrolling the ChatGPT sidebar.

```sh
ctl hook chats                               # list chats with this exact hook root
ctl hook chats --folder ~/src/chatgpt-ctl
ctl hook chats --repo misssglory/chatgpt-ctl  # list across checkout paths
ctl hook chats --repo                        # detect the current checkout's origin
ctl hook chats --all                         # list all configured hooks
ctl hook chats --all --open                  # select a chat with fzf
ctl open --folder                            # interactive picker for current hook root
ctl open --folder ~/src/chatgpt-ctl
ctl open --repo misssglory/chatgpt-ctl
ctl open --repo                              # current checkout's GitHub origin
ctl open --hooks                             # interactive picker for all configured hooks
```

All listings are newest indexed message first, with local date/time, indexed message count, stored UTF-8 message text size (B/KiB/MiB/GiB), hook state, title, normalized GitHub repository, root directory and chat UUID. Dates represent recorded message creation/completion timestamps (the watcher observes these locally), with chat metadata as a fallback if no messages have been indexed. They are not guaranteed to be the original ChatGPT timestamps for older rescanned conversations. Sizes describe indexed message text only; attachments and code-run output are excluded. Partial or unindexed conversations have correspondingly partial or zero sizes.

Folder matching uses the configured canonical hook root, not title text or a nested build directory. Repository matching resolves each distinct hook folder's local Git origin once per invocation and normalizes HTTPS and SSH GitHub URLs to case-insensitive owner/repo names. Both enabled and disabled hooks are included. Missing/non-GitHub origins remain available in folder/all listings but cannot be associated with a GitHub repository automatically. Chats without a configured hook are not included. No GitHub network calls or new database schema are required.

The picker uses the same fzf layout as `ctl open`, with ANSI-colored searchable rows; Enter opens/focuses the selected UUID, Esc cancels. Normal listings colorize terminals only (respecting NO_COLOR). Listing requires PostgreSQL; opening a selection also requires the running watcher. Rebuild the Rust CLI after updating. Unit tests cover repository normalization, filtering, row formatting and argument conflicts (`cargo test --manifest-path ctl/Cargo.toml`).


### Automatic message-stream recovery (exponential backoff)

A verified current-turn **Error in message stream** panel is retried automatically: first Retry immediately, then after 1 minute, 2 minutes, 4 minutes, 8 minutes and so on, capped at 60 minutes between clicks. There is no three-attempt limit. The delay runs from the last successful Retry click; an error that returns after the deadline is eligible immediately. A vanished/failed click is not counted and is rechecked after five seconds. Retry must be visible and enabled, generation must not be in progress, and the actual transcript tail must be verified. Historical error panels and disabled controls cannot be clicked.

A separate amber prompt-row status (e.g. `Retries: 2 · next in 1m 43s`) shows successful automatic Retry clicks, the live countdown, regenerating/verifying state, and the recovered count until the next verified user question. This is independent of ZIP retries. A transiently absent error panel and regenerated answer do not reset backoff. The watcher will not auto-click a closed/navigated-away tab; reopening the same chat retains its schedule within the running watcher. A watcher-process restart resets this in-memory recovery state.

Restart the watcher and reload controlled tabs. Offline tests: `node tests/stream-error-retry.mjs` and `python tests/browser-stream-error-retry.py`. No new dependencies or database migrations.


### Insert saved code-run output from an attachment

Right-click a recognized run output attachment in the composer. The custom menu shows separate stdout (green) and stderr (red) character/word/line counts, including the stream not selected for attachment. Counts are for the complete captured output, not the live preview.

- **Insert raw stdout / Insert raw stderr:** insert only the corresponding captured text into the draft.
- **Insert WCC output (full run):** reconstruct a WCC-style transcript from the original command, both streams (including empty sections), and exit code. Capture-limit truncation is explicitly marked.
- **Copy exact output** and the Bash/SQL/Python wrapping options continue to act on the clicked attachment stream.

Insertion never sends the message, removes an attachment, or re-executes the command. Existing capture and 1,000,000-character inline insertion limits remain; larger captured output can still be copied or attached. No database migration or wcc upgrade is required. Regression: `node tests/output-attachment-menu.mjs`.


### PR hook status and delayed arrivals

GitHub status lookup failures now leave previously verified states intact, display the lookup error in the hook popup, and retry live unclaimed candidates without the ZIP's former 60-second eligibility deadline. The latest answer's non-terminal PR takes precedence over terminal links in the same answer; numerical PR IDs are used instead of lexical URL ordering. The popup explains why Play is unavailable, including disabled PR-hook configuration and terminal PR states.

A manual or automatic PR is freshly verified after gaining its queue slot and before setting the claim. A transient lookup failure or route change before this point cannot consume its automatic claim. Previously claimed PRs are not automatically replayed after an upgrade; use `ctl hook run --pr latest` or the explicit linked PR URL to recover one intentionally. Read-only history rescans still never arm hooks. In-memory live-turn eligibility survives tab remount but not a watcher restart. Existing verified build/merge and changed-revision retry checks remain in place. No database migration or new dependencies. Regression: `node tests/pr-hook-scheduling.mjs`.


### Code execution and shells without a chat hook

A controlled conversation with no configured chat hook uses the watcher process user's home directory (`~`, resolved via `os.homedir()`) as its execution root. Independent Bash/Python/SQL Run, persistent Session Run, the header Terminal, and wcc SQL connection discovery/selection use that same target. Home execution uses host wcc/Bash/Python and never wraps commands in `nix develop`. SQL still requires a saved wcc connection for that directory; use the SQL selector/refresh or configure a wcc connection from `~`. No synthetic hook is created, and ZIP/PR Play and automatic hooks remain unconfigured.

The shell toggle and Session Run are available in hookless chats. To avoid launching shells just by opening unrelated chats, home sessions start on explicit use; configured project sessions retain their existing automatic startup. Ctrl+Enter uses the independent runner in a hookless chat until a persistent session is active/starting. The popup shows the home fallback path. A configured hook (even if its automatic hook execution is disabled) retains its configured folder/child folder and build-stage Nix override. Invalid configured directories report errors rather than silently falling back to home.

If the hook is added, removed, or its execution directory/Nix mode changes, the next explicit session execution replaces an idle shell with one rooted at the new target. Busy sessions are not killed automatically; finish/stop the queue before requesting a new session. Queued work refuses to execute in a stale shell environment. A deliberate `cd` within an unchanged persistent Bash session still persists, and SQL remains rooted in the resolved execution directory. Existing explicit execution, FIFO, cancellation and output-history behavior is preserved. No new configuration, dependencies or database migrations. Regression: `node tests/execution-target.mjs`.

### Pull request cards

The watcher indexes both normal GitHub PR links and rendered ChatGPT pull-request cards (the PR icon, `PR #number`, repository caption, and Open/View pull request button). It uses the same GitHub verification, deduplication, queue and Play controls for both formats. It does not click the card or trust its displayed status. Historical answers are indexed for manual Play; merely reopening one does not automatically run a hook.


### Temporary Google Drive links for attachments

Enable this explicitly in the watcher configuration, then restart the watcher:

```toml
[drive_share]
enabled = true
directory = "~/GoogleDrive"
max_browser_file_bytes = 134217728
send_wait_ms = 45000
```

The mount must already exist and `gshare` must be on the watcher's PATH. CTL
saves uniquely named copies under `GoogleDrive/chatgpt-ctl/<chat-or-draft-id>/<artifact-id>/`
and invokes `gshare "$PATH"` using an argument vector, with no shell interpolation.
Access duration is controlled by gshare (e.g. its one-hour default). These are
**public read-only links** until gshare revokes the permission; enabling this
includes captured code output and build logs, which may contain secrets. Only
enable it when this is appropriate. No automatic deletion of your Drive copies.

Files attached by ctl or chosen/dropped/pasted into the active Chromium composer,
selected code outputs, and failed-build log files are shared asynchronously in a
bounded queue. Finished code runs also prepare their captured output independently
of submitting a question. Before sending, currently attached files get a
Google Drive link list appended to the question; native ChatGPT attachments stay
intact. Sharing timeouts/failures do not stop the native submission. Browser
capture has the configured byte limit and supports the native composer file events;
files attached by another mechanism may not expose browser File objects.
Unidentifiable/duplicate filenames are not guessed. Link creation is not a
guarantee that the assistant will be able to access the link after expiration.

Right-click previously sent run output files for the exact stdout/stderr stats,
copy/insert raw outputs and full WCC transcript, or copy/insert the temporary
Drive link. For other recognized sent file controls, the Drive menu can retrieve
the exact message-owned attachment on explicit request. Already sent messages
are never edited and historical files are not automatically republished.
Run history also provides a Drive link copy button when sharing is enabled.

## JSON attachment inspector and shared opacity

Click an attached `.json` file (draft or sent) or right-click → **Inspect JSON tree**. Alt-click retains the native file preview. The Monaco overlay displays original subtree sizes as left-gutter bars; click a branch arrow or bar to collapse/expand, or use Alt+Enter on the branch line. **Insert raw** inserts the displayed JSON (no code fence) and shows its exact byte/character/word/line counts. Folded branches are replaced with explicit JSON strings describing the omitted subtree, not silently deleted. Expand all restores the original values and numeric lexemes with pretty formatting. Sent-file counts are calculated on demand, not by downloading every attachment; draft files are captured locally on attachment. Reattach a draft if its bytes are unavailable after reload. The inspector accepts UTF-8 JSON up to 8 MiB, 100,000 values and 180 nesting levels; insert is limited to 1,000,000 characters.

Set `[appearance] opacity = 0.3` (30% opaque surface background) to control the shared UI appearance. Existing composer and hook-log overrides remain supported for compatibility; the supplied config comments them out so both inherit the global default. Text and controls remain fully legible.


### Resize the question composer

Drag the small grip above the composer’s upper-right corner **up** to grow the draft or **down** to shrink it. Only the editable text area's height changes; the native attachment row, send/stop controls, and composer width are preserved. Long drafts scroll within the editor. The grip supports pointer capture and frame-coalesced updates. The height is bounded to leave room for the transcript and the existing composer controls.

The chosen height is remembered in the browser's local storage (shared preference for its chats on this origin) and restored after reloading or replacing the composer. Narrower viewports temporarily clamp the displayed height without changing the saved preference. Double-click the grip, or focus it and press Home, to restore native auto-sizing. Up/Down increase/decrease the height by 24 px; Shift+Up/Down use 80 px. Escape cancels an active drag.

No configuration or database migration is needed. Tests: `node tests/composer-resize.mjs`, `python tests/browser-composer-resize.py` (offline Chromium fixture).

JSON attachment cards share the code-output card layout, 110 px minimum height, background opacity and scrollable preview. Their header contains the original filename and size counters; the preview is the first 4,096 characters of the exact JSON, not a command. Native Remove controls are excluded from attachment identity (including drafts with only a labelled Remove button). Newly selected JSON bytes are read locally; matching previews may carry forward to the newly observed user turn. For older sent attachments or lost draft bytes, click to inspect the exact attachment or reattach the file, respectively. Historical previews are not populated by background browser downloads.

Long clipboard pastes that ChatGPT converts to `Pasted text(...).txt` are recognized as JSON when the original clipboard text is a valid object or array and can be uniquely associated with the newly created native attachment. The filename remains unchanged. Previously sent pasted-text attachments can be checked using right-click → **Inspect pasted text as JSON**; the exact file is retrieved and validated. Ordinary text and ambiguous paste associations remain native. Code command editors no longer draw the blue Monaco/native focus ring; the language-colored outer border and keyboard focus styling on toolbar controls remain.

### Unified attachment menu and composer resizing

Right-click a draft or sent native attachment for **Insert head (8 KiB) as raw text**, **Insert tail (8 KiB) as raw text**, and (when Drive sharing is enabled) **Copy/Insert Google Drive link**. Code-output cards keep their earlier exact-stream/WCC options. Excerpts use UTF-8 and reject invalid/binary data; exact sent files are downloaded into temporary local storage and deleted afterwards. Draft operations use locally captured files or existing Drive records; reattach a draft if its bytes are unavailable. JSON uses a purple border and regular native attachments use gray; valid JSON pasted as text uses the same inspector. Ordinary pasted text can also be excerpted/shared without being classified as JSON. The drag grip holds a manually chosen height until the next edit, then permits natural expansion to the viewport cap; an old fixed-height preference is deliberately reset once. Double-click/Home resets to native auto sizing.

JSON Lines (JSONL/NDJSON) is supported alongside ordinary JSON, including `Pasted text(...).txt` files containing one valid JSON value per line. Automatic text recognition requires at least one object or array and rejects mixed non-JSON lines. The inspector displays a virtual array of records with independent folding and original byte-size bars; **Insert raw JSONL** exports the chosen state as one compact JSON value per line (not an array), preserving numeric lexemes and explicit collapse markers. Old sent pasted-text cards are probed on their first normal click; non-JSON content returns to its native preview, and Alt-click always opens the native viewer.

Attachment cards use the same compact layout for ordinary files, JSON/JSONL and execution outputs. JSON has a purple border, ordinary files a gray border, and execution outputs preserve stream colors. Captured text files show a bounded raw preview and size; historical ordinary files can populate their previews via the Head action without automatically downloading all attachments. Sent preview metadata is cached per chat/message/file in the current browser session so native card remounts retain their styling.
