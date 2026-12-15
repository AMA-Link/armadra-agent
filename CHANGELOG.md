# Changelog

English · [简体中文](CHANGELOG.zh-CN.md)

> This file is in English starting with 0.6.0. Release notes for 0.1 through 0.5.1 are in Chinese in
> [CHANGELOG.zh-CN.md](CHANGELOG.zh-CN.md). New entries go into both files.

## 0.29.0 (2026-12-15)

### Maintenance

- **Release aligned with the unified version**: no changes in the agent.

## 0.28.2 (2026-12-14)

### Maintenance

- **Patch release aligned with the unified version**: no changes in the agent.

## 0.28.1 (2026-12-12)

### Maintenance

- **Patch release aligned with the unified version**: no changes in the agent.

## 0.28.0 (2026-12-11)

### Added

- **`host` and `at` in `task`** (#346): when a host adapter is present, `task` also takes optional `host` (the machine that runs the sub-agent) and `at` (its start point on that machine; needs `host`). They are passed to the host runner as is (`SubagentRunRequest.host` / `.at`) and left out when absent; without a host the tool table is byte-identical. Only host-provided agents accept them: native sub-sessions and self-started CLIs refuse instead of quietly running locally. The host's refusals for cross-machine dispatch (`host_unknown`, `host_disabled`, `host_offline`, `host_outdated`, `host_forbidden`, `checkout_missing`, `ref_not_pushed`, `ref_mismatch`, `ref_unavailable`, `worktree_conflict`, `task_conflict`, `resume_unsupported`) reach the model verbatim with the code in `details.refusal` and are not retried. `HOST_API_VERSION` / `HOST_API_MINOR` are unchanged.
- **Workflow files accept Armadra delivery fields** (Refs Armadra#1141): prompt steps take `expect` (`commit`, `files`, `note`; relative paths only; `null` kept), collect steps take `integrate` (`{ into?, check? }`; `into` must be a valid branch name), and `roles[].worktree` may be `auto` (no shared-worktree warning). The parser, formatter and JSON Schema keep these fields as written; ama does not run integration.

## 0.27.0 (2026-12-10)

### Added

- **Delivery fields, host isolation and refusal codes in `task`** (#349, host-api 1.6): when a host adapter is present, `task` also takes optional `expect` (string array such as `commit`, `files=<path>`, `note`), `owns`, `run`, `helper` (`verifier` / `writer`) and `fork`; they are passed to the host runner as is and left out when absent (without a host the tool table is byte-identical). `isolation: "worktree"` goes to a host runner instead of ama creating its own worktree. A host refusal (`delivery_rejected`, `helpers_off`, `helper_*`, `run_member_limit`, `model_switch_unsupported`) reaches the model verbatim with the code in `details.refusal` and is not retried. The description gains one line telling coordinators to give editing members `isolation` and `expect` and to forward by reference.
- **Structured error kind on host events** (#349): `agent_end` (with `stopReason: "error"`) and the new host event `auto_retry_start` carry `error_kind` (`quota` / `rate_limited` / `auth`) and `status`, so a host can record the node as blocked with a reason instead of guessing from text; session events carry `errorKind` / `status` likewise. `HOST_API_MINOR` is 6; `HOST_API_VERSION` is unchanged.

## 0.26.1 (2026-12-08)

### Changed

- **Single-file build and cold start**: `ama.cjs` is minified to about half its size and no longer inlines `quickjs.wasm`; QuickJS codemode reads it on first use from the same directory (or `assets/quickjs/` in the npm package). Releases ship `quickjs.wasm` as an extra asset, so a single-file install keeps `ama.cjs`, `ama-sandbox.cjs` and `quickjs.wasm` in one directory. `--version` / `--help` skip the TUI and model catalog setup; the built-in models.dev snapshot is parsed per provider on demand.
- **Long-session memory**: after resume and compaction, persisted `toolResult` text of 32K or more is read back from the session file on demand; what the model and exports see is unchanged. Checkpoint GC scans session files line by line. Request bodies reuse serialized fragments of unchanged history messages, keeping prompt caching byte-identical.

## 0.26.0 (2026-12-06)

### Added

- **Classified end reasons and a circuit breaker** (#340): `SubagentResult`, `TaskInfo` and the `task` result `details` carry `endReason` (`reported`, `unreported`, `error`, `exited`, `timeout`, `stopped`, `start_failed`, `lost`) plus `exitCode` / `signal` for an exited external CLI (best effort). `<task-notification>` gains `ended="…"`, and `error`, `exited` and `lost` add one fixed English line before the body (also in `task` results and `task_ctl wait`); `unreported` has the attribute but no line, and workflow step outputs never contain the line. After 3 consecutive `error` / `exited` / `start_failed` endings of one taskId, further continuation is refused until a new task is started; any other ending resets the count. Host runners may return `endReason` (including `lost`); `HOST_API_VERSION` and `RPC_PROTOCOL_VERSION` are unchanged.
- **Standard brief for external workers** (#338): the first turn of an external `task` (claude, codex, `acp:…`) is prefixed with a fixed English brief (task id; the coordinator sees only the final reply; do it yourself; end with a `QUESTION:` line when stuck; last line `STATUS: succeeded|failed|blocked`). Continuations and host runners get no brief. Without a native report, the trailing `STATUS:` / `QUESTION:` line of the final text becomes the report (`ready` / `failed` / `blocked`, or `waiting` with `question`); without markers nothing changes.
- **Sub-agents ask their coordinator** (#339): `report` takes an optional `question` (at most 300 characters, single slot like `humanAction`: given replaces, omitted keeps, `null` clears) addressed to the main agent. The `task` result, `<task-notification>` and `task_ctl wait` text gain `[question for you] …` and a fixed rule line after the `[report]` and `[needs a person]` lines: answer with `task_ctl send` or `task` with the same taskId when the task or the user's instructions settle it, otherwise relay it to the user. `question` does not change `state`; sub-agents normally report `waiting`. Permission requests and an external CLI's native questions still go to a person only. The `report` tool schema, its description and the sub-agent role hint changed accordingly; the `HOST_API_VERSION`, `RPC_PROTOCOL_VERSION` and session format are unchanged (optional field).

## 0.25.1 (2026-11-27)

### Maintenance

- **Patch release aligned with the unified version**: no changes in the agent.

## 0.25.0 (2026-11-27)

### Maintenance

- **Patch release aligned with the unified version**: no changes in the agent.

## 0.24.0 (2026-11-25)

### Added

- **ACP client extension requests**: `AcpClientOptions.onExtRequest(method, params, signal)` receives requests whose method starts with `_` (e.g. grok's `_x.ai/exit_plan_mode`); params are handed over untouched, the return value is the result, a thrown `RpcError` is answered as that error, and `signal` aborts when the peer withdraws the request or the connection closes. `AcpClient.features.extRequest` is `true`. Without the callback these requests still answer -32601, as do unknown methods without the `_` prefix.

## 0.23.0 (2026-11-24)

### Added

- **ACP client session `_meta`**: `AcpClient.features.sessionMeta` (`true`) and `AcpSessionOptions.meta`; `newSession` / `resumeSession` / `loadSession` forward `meta` verbatim as `_meta` in the request params (vendor namespaces are neither interpreted nor validated). With no `meta` (absent, `undefined` or `{}`) no `_meta` key is sent and the wire is unchanged; `prompt` and other requests never carry it.
- **Model tiers**: `models.tiers.<light|standard|strong|max>` maps each tier to a model, an external agent, or both, with an optional `thinkingLevel` (user level only). The `task` tool takes `tier` (with a one-line scale in its description); the tier is resolved with fallback to the nearest configured tier, may reroute to an external agent (not in plan mode), and the hit tier is recorded on the task. Built-in `explore` uses `tier: light`; agent definition files accept `tier:`.
- **`ama --tier <tier>`**: picks the main session model and thinking level from `models.tiers` (`--model` and `--thinking` win). When no tier near it is configured it keeps going (session record, `defaultModel`, picker) and writes one line to stderr.
- **`ama models tiers`**: prints each tier's target, thinking level, price per 1M tokens and the estimated cost of a typical task.
- **`subagents.maxDepth`** (1-3, default 2; project level can only lower it) and the **`workflows`** config section (`dirs`, `unattendedGate`).
- **Nested dispatch**: `subagents.maxDepth` now takes effect. Fresh sub-sessions can call `task` (fork sub-sessions cannot). Permissions do not leak outward: a nested task takes the mode of the sub-session that started it, tasks started by a read-only parent stay read-only, external agents started from a nested task run in `plan`, and a read-only caller cannot reroute to a higher tier. The whole tree shares the concurrency pool and queue limit, and a parent waiting on subtasks gives up its slot. Budgets are per run, siblings reserve from the parent's balance, and descendant spend is charged to every ancestor. A stopped parent cancels its descendants. Nested and workflow tasks do not go to the background, and the model cannot continue a workflow task.
- **Behavior change: ama sub-task spend now counts.** It is included in the root `--max-cost` and `budgetUsd` now applies to ama sub-tasks; before, neither did. `subagent_end` and `get_tasks` carry `costUsd` for ama sub-tasks.
- **`alwaysAsk` permission layer**: a tool declaring `annotations.alwaysAsk` asks in every mode, after deny rules and before dangerous commands and the mode; allow rules, hook allow and session grants do not release it, and unattended means deny.
- **`workflow_save` tool**: saves a validated workflow as `.ama/workflows/<id>.md` (or the user config dir). Not in any preset (`+workflow_save` enables it; codemode can call it only when explicitly enabled), always asks. Workflows are discovered from `workflows.dirs`, `<configDir>/workflows` and the project's `.ama/workflows` (skipped when the project is untrusted).
- **Workflow scheduler**: parallel steps, serial same-role steps that continue one task, gates, verification with send-back and escalation, `workflow_update` events and `ama.workflow` run records. Unattended, gates follow `workflows.unattendedGate` and a failed verification fails the run (`approve` does not release it); a run budget ends it with `limit_reached`.
- **`/workflow` command**: `list`, `show <id>`, `run <id> [name=value …]` (preview, confirmation, per-step progress lines, confirmation dialogs for gates and verification escalations), `save [id] [--user]` and `cancel`, in the interactive UI and line mode. See [docs/guides/workflows.md](docs/guides/workflows.md) (Chinese).
- **`ama -p --workflow <id> [--param name=value]…`**: runs a workflow unattended. Exit codes 0 (done or handed to the host), 1 (step or verification failed), 2 (not found, invalid, bad parameters), 8 (budget limit), 10 (gate rejected or stopped at a gate, or the host needs a person to confirm); `--output-format json` and `stream-json` carry `workflow_update`.
- **SDK**: `listWorkflows(options)` and `runWorkflow(session, idOrDocument, options)` with `onGate`, `onVerifyFailed`, `onUpdate`, `unattendedGate` and `limits`.
- **RPC**: commands `get_workflows`, `run_workflow { workflowId, params? }`, `respond_workflow_gate` and `cancel_workflow` (48 commands in total), capability `workflow_gates` (without it gates follow `workflows.unattendedGate` and a verification escalation fails). `RPC_PROTOCOL_VERSION` unchanged.
- **ACP**: each workflow step is a synthetic tool call `workflow:<runId>:<stepId>` with `_meta.ama.workflow`; no `plan` is sent and nested reports attach to the step call.
- **Host API 1.5**: `workflows.provide(handler)` (`versions`, `run(request) -> { runId, url? }`; one handler per HostContext, a second throws `workflow_handler_exists`; `workflow_unsupported` means waiting for confirmation on the canvas), the `workflow_update` host event. After hand-off ama does not mirror progress and cannot cancel. `HOST_API_MINOR` is now 5.
- **Task tree**: tasks carry optional `parentTaskId`, `depth` and `tier`; `/tasks`, `task_ctl list` and the agent bar show them as an indented tree with a "waiting for subtasks" state; RPC, host runner requests and ACP `_meta.ama` carry the optional fields (`HOST_API_MINOR` and `RPC_PROTOCOL_VERSION` unchanged).
- **`@armadra/agent/workflow`**: a pure subpath export (`validateWorkflow`, `parseWorkflowFile`, `formatWorkflowFile`, `renderWorkflowPrompt`, `resolveWorkflowParams`, `validateOwnsGlob`, `globsOverlap`, `workflowJsonSchema`) plus the JSON files `@armadra/agent/workflow.schema.json` and `@armadra/agent/workflow-glob-vectors.json`.

### Removed

- **Breaking: `models.aliases`, `subagents.defaultModel`, the `task` `thinkingLevel` parameter, and `model: fast` / `model: strong` in agent definition files.** Configs that still set the keys get an unknown-key warning and the keys are ignored, `thinkingLevel` is rejected with a hint to use `tier`, and definition files with `model: fast|strong` are skipped with a warning. Use `models.tiers` and `tier` instead.

## 0.22.0 (2026-11-24)

### Added

- **`task_land`**: lands a worktree task's commits on the current branch through the permission pipeline. On conflict, or when parent uncommitted work would be overwritten, the parent is restored and the worktree is kept.
- **`subagents.worktreeSetup`**: a user-level command run once in each new task worktree, for example to link dependencies.

### Changed

- **Worktree tasks now see uncommitted work**: they start from a snapshot of staged, unstaged and untracked changes. The parent index and working tree are not touched, and inherited changes are not reported or landed.

### Fixed

- **`-p` denial hint**: when the auto-mode classifier is unavailable, the summary states that cause instead of suggesting the mode already in use.

## 0.21.0 (2026-11-19)

### Maintenance

- **Patch release aligned with the unified version**: no changes in the agent.

## 0.20.0 (2026-11-17)

### Maintenance

- **Patch release aligned with the unified version**: no changes in the agent.

## 0.19.0 (2026-11-16)

### Added

- **Local extensions (#301)**: user-installed host adapters, several at once, next to the `--host` adapter. They load from `<configDir>/extensions/*.{mjs,cjs}` (sorted by file name) and then profile `extensions` (absolute paths); each gets its own `HostApi` sharing the tool registry, event bus, approval broker slot, resources and warming handlers. Tool names are first-wins, instructions append to the `host` section in load order, the first `approvals.setBroker` wins, the last `cache.onWarmingDecision` wins, status keys merge; a failing extension (load, version mismatch, `create()` error or timeout) only warns and is skipped, and all are disposed in reverse order on exit. Without extensions the system prompt and tool table are unchanged. See `docs/guides/extensions.md`.
- **`api.commands.register` (host-api 1.4)**: host adapters and extensions register slash commands (`name`, `description`, `args?`, `run(args, ctx)` returning `{ kind: "handled", message? }` or `{ kind: "prompt", text }`), dispatched after built-in commands and before prompt templates in interactive, line and RPC modes, and listed by `/help`, completion and RPC `get_commands` (`source: "extension"`, additive; `RPC_PROTOCOL_VERSION` unchanged). Names that clash with built-ins, aliases or other commands throw. `HOST_API_MINOR` is 4.
- **Extensions can provide sub-agent runners (#306)**: `runners.provide` / `runners.onDone` now go through one runner registry shared by the host adapter and extensions, so `task`, `/agents` and RPC `get_agents` use extension runners with or without a host adapter (same priority as host-injected ones; the "hosted, do not spawn external CLIs" rule still depends only on the host adapter). Across modules the first provider of an id wins and a later one throws `runner_exists` (a module providing the same id again still replaces its own); `onDone` fires only for the module's own runners; a revoked extension's runners are removed. `HOST_API_MINOR` is unchanged.
- **Hash trust for extensions**: `trust.json` gains an optional `extensions` section recording `{ path, sha256, trusted, at }`; interactive startup asks once for new or changed files (path and sha256), non-interactive runs skip untrusted extensions with a warning, `--no-trust` loads none, and `trustProject` does not apply. `ama doctor` lists enabled and skipped extensions with hash prefixes and reasons without running their code.
- **Directory extensions (#305)**: `<configDir>/extensions/<name>/index.{mjs,cjs}` loads next to single-file extensions (sorted together by entry name), and a profile `extensions` entry may be a directory. A directory extension is trusted by the sha256 of its whole tree: regular files sorted by forward-slash relative path, each hashed as relative path plus content with length prefixes, nothing skipped (`.git` included), symlinks followed and hashed by target content (cyclic or dangling links count as unreadable). More than 2000 files, 2000 directories, 32 levels or 50 MiB skips the extension with its own reason. The `trust.json` entry shape is unchanged; a change to any nested file asks again, and the interactive prompt and `ama doctor` mark directories. Single-file behaviour is unchanged.

### Fixed

- **Extension activation failures are rolled back (#304)**: when an extension's `create()` throws, times out or returns no adapter, its tools (and tool disables), event subscriptions, commands, instructions, status keys, warming handlers, broker (if it owns the slot), runners and resources are revoked, and later registration calls from that module (such as late ones after a timeout) are ignored with a warning. The system prompt and tool table end up byte-identical to running without it. Host adapter failure rules are unchanged.

- **Extension slash commands in `-p` and ACP (#303)**: a `-p` prompt or ACP `session/prompt` that is entirely `/name args` and matches an extension command is dispatched inside ama. `handled` prints `message` to stdout and exits 0 (`json` and `stream-json` print one `result` object) or, in ACP, emits it as an `agent_message_chunk` and ends with `end_turn`, with no model turn; `prompt` sends its `text`; a throwing command exits 1 in `-p` and answers an internal error in ACP. ACP `available_commands_update` lists extension commands (`args` as `input.hint`), shadowing same-name prompt templates. In `-p`, only a command-line prompt is dispatched: with piped stdin the text goes to the model unchanged.

### Maintenance

- **Host API docs**: the minor-version table now says minor 2 and 3 first shipped in 0.16.0 (they were still marked unreleased). The local-extensions design draft became a current-state guide (`docs/guides/extensions.md`, with an English translation).

## 0.18.0 (2026-11-15)

### Added

- **codemode scripts**: inner `tools.bash` output is widened to 1 MiB (longer output keeps the first and last 512 KiB around an omission marker, `truncated` is set, `fullOutputPath` points at the full file); direct bash results are unchanged.
- **codemode worker limit**: at most 2 sandbox child processes are alive at once across all sessions in the process (`codemode.maxWorkers`, overridden by `AMA_CODEMODE_MAX_WORKERS`); extra scripts queue FIFO for up to 60 s or until their own `timeout_ms` (the wait counts toward it), then fail without running. Slots are released when the child process has actually exited.
- **codemode globals**: `searchTools(query, { limit?, namespace? })` ranks callable tools by BM25 over name and description; `image(value)` attaches a PNG / JPEG / GIF / WebP (base64 data URL, `{ image_url }` or `{ type: "image", data, mimeType }`; MIME from magic bytes, remote URLs rejected) to the result and saves it under the session outputs directory. `tools.read` on an image now resolves to an image block that `image()` accepts.
- **Recovery for killed scripts**: completed inner calls are recorded as `ama.codemode-call` custom entries (additive, format version unchanged); when the process dies mid-script, the resume reminder lists them and says not to repeat them blindly.
- **Prompt budget**: the `codemode-only` preset budget is raised from 1950 to 2000 tokens (measured 1937 to 1982) for the two new global descriptions; `default` grows by about 26 tokens (1607 to 1633).
- **QuickJS codemode engine (#290)**: codemode scripts can run in QuickJS compiled to WebAssembly (one worker thread per execution) instead of a Node child process. New setting `codemode.engine`: `auto` (default; the Node child process when the network is isolated by Node >= 25 or an OS sandbox, QuickJS otherwise), `node`, `quickjs`. With QuickJS the scripts reach nothing but `tools.*`, so `codemode` is a `read`-class tool and the `default` preset enables it on every platform, including Windows and Node 22 / 24 without an OS sandbox. Same script surface and result format; timeouts and aborts interrupt spinning scripts, `codemode.maxHeapMb` limits the QuickJS heap, built-ins are frozen, and a script awaiting a promise that can never settle fails at once. Still zero runtime dependencies: the engine is a vendored wasm file (`assets/quickjs/`, inlined into `ama.cjs`). `ama config show` and `ama doctor` report the effective engine and why.

### Changed

- **Executed arguments visible**: when lenient coercion changed a tool call's arguments, `tool_execution_start` now carries the optional `coercedArguments` (what the gate, hooks and tool received; `args` is still the model's original). RPC events include it (no protocol version change, ACP wire shapes unchanged), and the interactive tool row shows the executed arguments with a dim "(arguments adjusted)" marker.
- **QuickJS recursion**: unbounded recursion in a QuickJS script now throws a catchable `RangeError: Maximum call stack size exceeded` (JS stack limit 320 KB, about 1300 simple frames), like the Node engine. Native recursion that bypasses the JS stack check (extremely deep JSON) still traps the instance; it ends the script with an error that starts with the same `RangeError` sentence and keeps earlier output.
- **codemode `image()`**: validation (MIME by magic bytes, base64, 8-image limit) now lives once in the shared bootstrap script instead of two copies; behavior and messages are unchanged.
- **Lenient tool-argument coercion**: when strict schema validation fails, the runner tries one schema-driven coercion pass (numeric strings to numbers, `"true"`/`"false"` to booleans, numbers/booleans to strings, a single value to a one-element array, a JSON string to an object/array, `null` dropped on optional properties) and re-validates; enums must still match exactly and defaults are never filled. The permission pipeline, hooks and the tool see the coerced arguments; the assistant message and session history keep the model's original call. Applies to codemode inner calls too.

### Fixed

- **Message threads fallback**: when a thread request is rejected as unsupported (error code, a 400 naming `thread`, or the endpoint refusing the beta header value), the resent full request now drops both `thread` and the threads beta header, and that session and that endpoint + model stop using threads for the rest of the process, so other sessions no longer pay the extra 400. Forked sessions now continue their own thread (new stream option `threadKey`, default `sessionId`) while sharing the prompt cache key. New manual check `scripts/verify-anthropic-threads.mjs` (real key, not run in CI).

### Model efficiency

- **Anthropic message threads**: requests with a stable session id and `cacheRetention` not `none` now continue the previous reply on the server (beta `message-threads-2026-08-12`) and send only the new messages instead of the whole conversation. Compaction, rewinds and branch switches, and changes to the model, system prompt, tools or thinking level fall back to a full request that starts a new thread; so do thread-not-found style rejections (resent once). On by default only on `api.anthropic.com`; set `compat.messageThreads` to change it. New stream option `disableContinuation` keeps a request from using or replacing thread state; cache warming and compaction summaries set it. Token usage and cache reporting are unchanged. See `docs/guides/providers.md`.

### Maintenance

- **models.dev snapshot refreshed (2026-11-13)**: catalog overrides for models removed upstream are dropped (Groq `qwen/qwen3.6-27b`, `llama-3.3-70b-versatile`, `llama-3.1-8b-instant`; Anthropic `claude-sonnet-4-5`; MiniMax M2.x, small model now `MiniMax-M3.1-Flash`; Volcengine `doubao-seed-2-0-code-preview-260215`). `ama models discover` no longer warns "unmatched" for relay ids that resolve through a catalog alias. The weekly refresh workflow now fails when its CI check fails or the PR cannot be opened.

## 0.17.3 (2026-11-13)

### Maintenance

- **Patch release aligned with the unified version**: no changes in the agent; the fixes in this patch are in the Armadra app.

## 0.17.2 (2026-11-12)

### Maintenance

- **Patch release aligned with the unified version**: no changes in the agent; the fixes in this patch are in the Armadra app.

## 0.17.1 (2026-11-10)

### Maintenance

- **Patch release aligned with the unified version**: no changes in the agent; the fixes in this patch are in the Armadra app.

## 0.17.0 (2026-11-10)

### Maintenance

- **Maintenance release aligned with the unified version**: no user-visible changes. The toolchain moves to pnpm 12.18.0 and prettier 3.9.10, with no formatting changes (#283).

## 0.16.0 (2026-11-09)

### Sessions

- **Recovery reminder after an unclean end**: when a session is resumed (`--resume` / `--continue`, `/resume`, RPC `switch_session`, ACP `session/load`, a `taskId` continuation reopening a sub-agent session) and its last turn did not end normally — tool calls without results, an `aborted` stop that was not a user interrupt, or a turn without its end marker — a one-time reminder goes out through the reminder channel (`ama.reminder` with `details.recovery`, not the system prompt, so the prompt prefix is unchanged) before the first new prompt: it lists the tool calls of that turn (bash: first word of the command; write / edit: the path; never outputs) and asks the model to inspect the workspace, git history and external state before repeating any external action. The decision reads only the session file; a clean exit, an Esc interrupt or a crash before any tool ran does not trigger it, and a second resume does not repeat it. Interrupted sub-agent tasks carry the same note in `task_ctl` `list` / `output` / `wait`. See [docs/reference/session-format.md](docs/reference/session-format.md) (#268).

### Host

- **Host resource namespace, read through the built-in `read`** (host-api 1.2): `api.resources.register({ scheme, describe, read })` exposes host data as `scheme://path`; the model pages it with `read`'s `offset` / `limit`, the result carries the `(untrusted)` marking of `web_fetch`, obeys the same truncation and session caps, and runs as permission class `read` (never asks, so the host's `read` must be side-effect free). The system prompt's tools section gains one sorted line listing the schemes, fixed at session start; an unregistered scheme returns an error listing the registered ones, `http(s)://` points to `web_fetch`, and codemode scripts can call `tools.read({ path: "scheme://…" })`. `@armadra/agent/host` exports `pageResourceText`. See [docs/reference/host-api.md](docs/reference/host-api.md) "Host resources" (#270).
- **host-api 1.3**: the `session_start` event carries `uncleanEnd` when `reason` is `resume`, using the same decision (#268).

### Permissions

- **Switching the permission mode re-evaluates approvals that are already waiting**: Shift+Tab / `/permission`, RPC `set_permission_mode`, ACP `session/set_mode` and plan approval all re-run the waiting and queued approvals through the pipeline under the new mode. What the new mode allows is answered allow automatically (the dialog or dock closes, one line "Auto-allowed N pending approvals under <mode>"), what it denies is answered deny with a reason that names the switch, the rest keep waiting. Never touched: requests a host broker has taken, dangerous-command hits (still ask under Bypass), external-agent requests, `allow_session` memory. Shift+Tab still cycles while the approval dialog is open (Tab stays with the dialog; Bypass still asks to confirm first). RPC / ACP clients get `permission_resolved{reason:"mode_changed"}` and `permission_mode_changed.reevaluated{allowed, denied}`. See [docs/guides/permissions.md](docs/guides/permissions.md) (#271).

### Hooks

- **Hook matchers see the normalised resource reference**: for a `read` call whose `path` is a registered host resource reference, `toolInput.path` is normalised to `lowercase-scheme://path` before the matcher runs and before the hook script receives it, so a `PreToolUse` hook with matcher `read(demo://*)` also catches `DEMO://…` and `Demo://…` — the same form the permission rules, session memory and the actual read use. The scheme in the matcher pattern is case-insensitive as well (`read(DEMO://*)` keeps working; the path part stays case-sensitive). Unregistered schemes and plain file paths stay verbatim; other tools are untouched. See [docs/guides/hooks.md](docs/guides/hooks.md) "matcher" (#277).

### Tools and permissions

- **A foreground `bash` command moves to the background after a threshold** (`tools.bashAutoBackgroundAfterMs`): when it is still running after the threshold, the process is handed to the background job table without being restarted and the tool returns at once with `{ jobId, outputPath, movedToBackground: true, output }` (the output so far); steering messages and task notifications no longer wait for the command, the exit is reported through the reminder channel as for any background job, and `bash {job, action}` works as usual. The default is 15 s under `--mode rpc` / `--mode acp`, in an embedding host (with a profile) and with the `coordinator` preset, and off (`0`) in a standalone terminal and with `-p`. Permission checks, sandbox wrapping, output truncation and the Windows process tree are unchanged; the 120 s / 600 s timeout no longer applies to a moved command, which is governed by the lifetime cap instead (#266).
- **Lifetime caps for background jobs and background sub-agents**: `tools.bashBackgroundMaxMs` (default 2 hours) kills a background command's process tree when it is reached (SIGTERM → grace → SIGKILL; `taskkill /T` on Windows) and `subagents.backgroundMaxMs` (default 1 hour) stops a background sub-agent; `0` means unlimited. The model is told through the reminder channel ("stopped at its lifetime cap") and the output file is kept. A command moved from the foreground, or a task moved to the background, counts from the move. One extension per job or task: `bash {job, action: "extend", timeoutMs?}` and `task_ctl {action: "extend", taskId, timeoutMs?}` add at most one more cap; caps are limited to 2^31 − 1 ms (#267).
- **`bash {job, action: "wait"}` is capped at 5 s under the `coordinator` preset**, like `task_ctl wait`; the capped reply says so (#242).

### Sub-agents

- **Structured sub-agent reports** (#269): sub-sessions get a `report` tool, `{ state: ready | blocked | failed | waiting, summary, humanAction? }`. `humanAction` is a single slot for things only a person can decide (given replaces, omitted keeps, `null` clears; reset at each run, so a `taskId` follow-up starts clean). The parent's `task` result, `<task-notification>` and `task_ctl wait` text start with a `[report] state · summary` line and, with a human action, `[needs a person] …` plus the fixed rule "Relay this question to the user verbatim; do not answer it yourself."; `details.report`, `TaskInfo.report`, `subagent_update{kind:"report"}` and `subagent_end.report` carry the same value (optional fields, `RPC_PROTOCOL_VERSION` unchanged). The agent bar, `/tasks`, the tool-row status line and the terminal program status (`blocked:question`) show the state and the question so a person sees it even if the main agent does not relay it; ACP clients get it as `_meta.ama.report` on the originating `task` call. External agents map `refusal` → failed and `max_tokens` / `max_turn_requests` → blocked; `end_turn` is not mapped. Without a `report` call everything is byte-identical to before. `report` is a companion of `task` (present but rejected in the parent, so sub-session tool tables stay identical to the parent's and cache prefixes keep working); the `default + task` and `codemode-only` prompt budgets widen to 2300 / 1950 tokens (2300 includes the `extend` actions of #266 / #267). See [docs/guides/agents.md](docs/guides/agents.md).
- **Fixed: continuing a stopped sub-agent no longer ends as `aborted`**: after `task_ctl stop` or a lifetime-cap stop, a `taskId` continuation of an ama sub-session that completes normally now reports `completed` (and sends its `<task-notification>`); before, the runner kept judging the new run by the first run's already-aborted signal. Each run now has its own abort signal: `stop` and a parent-turn abort only end the current run, and a later continuation starts clean (#278).

## 0.15.1 (2026-11-06)

### Maintenance

- **Maintenance release aligned with the unified version 0.15.1**: no user-visible changes. Dev-toolchain dependency security updates: vite 8.3.5 and vitest 4.1.12 (#253, #263).

## 0.15.0 (2026-11-05)

### External agents

- **omp joins the driver catalog**: `agent: "omp"` starts `omp acp` (Bun >= 1.4.4 required). Verified against omp 18.16.0: session modes `default` / `plan` (the other ama modes stay in `default`), session list / resume / fork / close, image prompts; shown in `/agents`. See [docs/guides/agents.md](docs/guides/agents.md) (#259).

## 0.14.0 (2026-11-05)

### ACP

- **A Pi bridge, `ama --mode acp --bridge pi`**: ama itself exposes the locally installed Pi as an ACP agent, with no ama key or model needed (it branches off before bootstrap). Each ACP session is one `pi --mode rpc --session-id <id>` child; `session/new` / `load` / `resume` / `close` / `prompt` / `cancel`, the `model` and `thought_level` config options, and `usage_update` with cost (from 1.5.0 it says whether the cost is a billed total). The four permission modes (`default` / `auto-edit` / `plan` / `full-auto`) are implemented by the approval gate and `session/set_mode` takes effect at once; requests that need a human go out as `session/request_permission` and the bridge never answers for the user. The client's `mcpServers` (stdio and http) are handed to Pi's built-in MCP, and the client's own tools carry `_meta.is_mcp_tool_call`. Arguments after `--` pass through to pi (flags the bridge manages are refused). Todos become `plan`, subagent calls carry `_meta["armadra.subagent"]`, and other extensions' dialogs become `elicitation/create`. It adapts to the Pi version: floor 1.1.0 (older answers `pi_outdated`), verified range `>=1.1.0 <2.0.0`, newer or unreadable versions run with a notice (`_meta["armadra.pi"].verified: false`), and only commands in the capability table are sent. The bridge registers no todo or questionnaire tools of its own; when Pi lacks them the gap shows in `_meta["armadra.pi"].capabilities`. See [docs/reference/acp.md](docs/reference/acp.md) (#254).

### External agents

- **The pi driver and the bridge share one extension**: `pi-gate` is merged into `pi-extension` (besides the approval gate it hands over MCP servers, reports capabilities and returns refusal reasons); request correlation, the command table and the 10 s deadline for non-prompt commands of `pi-rpc` moved into `pi-rpc-core`. Driver behaviour is unchanged (#254).

## 0.13.0 (2026-11-04)

### Maintenance

- **Maintenance release aligned with the unified version**: no user-visible changes. Timing-sensitive tests (scripted provider, background approval docking, the code-mode sandbox timeout, session stats and trace generation) now use gates and manual clocks instead of wall-clock sleeps and absolute time limits; the absolute limits are asserted only with `AMA_PERF=1` (#249, #250).

## 0.12.0 (2026-11-02)

### Tools and permissions

- **The `coordinator` preset never blocks**: when `task` / `task_ctl` are exposed, `task` defaults to background (regardless of `-p` and `subagents.background`; an explicit `background` argument and an agent definition's `background:` still win) and `task_ctl wait` is capped at 5 s (the default and larger `timeoutMs` included); the timed-out reply says the wait was capped and that a `<task-notification>` follows. Other presets, tool descriptions and schemas are byte-identical (#242).
- **`env` / `printenv` are no longer auto-safe**: the bash subprocess inherits the whole process environment (provider API keys included), so in Auto mode a bare `env`, `printenv`, `env FOO=1` or `env | grep …` now goes to the classifier / approval instead of being allowed statically; `env FOO=1 cmd` is still judged as `cmd`. The read-only list for Plan already excluded them, so both lists now agree (#240).

### ACP client

- **Authentication**: `AcpClient.authenticate(methodId)` and `logout()` (`supportsLogout()`), `isAuthRequiredError` for -32000, and the `authTerminal` option that declares `clientCapabilities.auth.terminal`. `authMethods` keeps id, name, description, type and, for terminal methods, `args` / `env`; a known terminal method is refused locally by `authenticate` (-32602) as the spec requires. `isTerminalAuthMethod` and the types `AcpAuthenticateResult`, `AcpLogoutResult`, `AcpTerminalAuthMethod` are exported (#245).
- **`elicitation/complete` and richer forms**: `onElicitationComplete` handles the notification (declaring `elicitation: { form: {}, url: {} }`) and dismisses a still-pending request with the same `elicitationId`; form fields gain `array` multi-select and titled `oneOf` / `anyOf`, `content` values may be string arrays, and `multiSelectOptions` / `singleSelectOptions` normalize the option lists (#245).
- **Sessions**: `listSessions` takes a `signal`, `listAllSessions` follows `nextCursor`, `closeSession` takes a `signal` and first answers the session's pending permission and elicitation requests with cancel; `AcpSessionInfo` gains `additionalDirectories` and `_meta`. `AcpClient.features` gains `auth` and `elicitationComplete`. Default wire output is unchanged unless the new options are used (#245).

## 0.11.0 (2026-10-30)

### Tools and permissions

- **`web_fetch`**: a new built-in tool in the `default` preset that GETs one public http(s) URL and returns its main content as Markdown (HTML, zero-dependency converter), pretty JSON or plain text; binaries are not parsed. Output is cut at `maxChars` (50 000 by default) with `offset` to continue, the full text goes to `outputs/`, and the first line marks the content as untrusted. Same-host redirects are followed (≤ 5, re-checked per hop), cross-host ones are reported. 30 s total / 15 s first byte / 5 MB body. Search is not included (#232).
- **Permission class `network`**: `web_fetch` asks in Manual / Accept edits (the second option becomes "allow `<host>` for this session"), asks in Plan, is denied under `-p` unless an allow rule matches, goes to the classifier in Auto and is allowed in Bypass. Rules `web_fetch(<pattern>)` match `host/path`; a bare domain covers its subdomains. Whatever the mode, local host names, private, link-local and cloud-metadata addresses (every resolved address, IPv4-mapped forms included) are refused and the connection is pinned to the checked address. No new config keys: turn it off with `tools.disabled: ["web_fetch"]`, `tools.default: ["-web_fetch"]` or `permission.deny`. The exported `ToolPermission` type gains `"network"`; protocol constants are unchanged.
- **Hooks**: matcher `web_fetch(...)` matches against the `url`.
- **Commands follow capabilities**: `/memory` is listed only when memory is enabled and `/tasks` only when task can be called (directly or from codemode), in `/help`, completion and RPC `get_commands`; typing them still answers as before. A new contract test (`src/cli/capability-off.test.ts`) locks that switching off memory, codemode, task, todo or `web_fetch` removes it from the tool table, prompt sections and rules, codemode `ALL_TOOLS`, the command list and sub-session tools, and that the request prefix is byte-identical to a build without it (#232).
- **Prompt budgets**: `default` grows by about 120 tokens (≈ 1 600 with codemode); the `codemode-only` limit rises from 1 775 to 1 900 (measured 1 835, the `web_fetch` declaration is inlined) and `default` + task gets its own 2 150 limit (measured 2 116). Sessions resumed from an older version miss the cache once.

### Host adapter

- **Runner done event (host-api 1.1)**: `HostApi.runners.onDone(handler)` is called with a `RunnerDoneEvent` (`runner`, `taskId?`, `sessionId`, `round`, `status`, `isError`, `text?` / `error?`, `startedAt`, `endedAt`, `durationMs`) whenever a round of a host-injected runner ends, so hosts no longer need to poll for task completion; handlers only observe and a throw is just logged. Adds the minor version `HOST_API_MINOR = 1` and `api.minor`; `HOST_API_VERSION` stays 1, existing hosts are unaffected, and hosts detect the feature with `typeof api.runners?.onDone === "function"`. Docs: docs/reference/host-api.md "Versioning" and "Runner done event" (#226).

### Docs

- docs/guides/hooks.md gains "Scope" (task sub-sessions do not fire SessionStart / SessionEnd; calls inside external agents bypass hooks) and "Hooking up each capability" (which event and matcher `web_fetch`, sub-agent start / end, background tasks, external agents and codemode orchestration use, with a hooks.json and two script examples); docs/guides/agents.md "Configuration" gains a three-line per-role model example (#227).

## 0.10.0 (2026-10-23)

Version aligned with Armadra and armadra-cloud (all three ship 0.10.0); protocol constants unchanged. Nothing else was merged after 0.9.3.

## 0.9.3 (2026-10-22)

Version aligned with Armadra and armadra-cloud (all three ship 0.9.3); protocol constants unchanged. Nothing else was merged after 0.9.2.

## 0.9.2 (2026-10-22)

Version aligned with Armadra and armadra-cloud (all three ship 0.9.2); protocol constants unchanged.

### TUI

- **Interrupt-and-send moves to `Ctrl+Enter`, `Ctrl+X` stays as the fallback**: `app.message.interrupt` now defaults to `["ctrl+enter", "ctrl+x"]`; the hint line, `/help` and the `/interrupt` description show `Ctrl+Enter`. To make `Ctrl+Enter` distinguishable from Enter, the real terminal now writes the kitty keyboard protocol disambiguate flag and xterm modifyOtherKeys level 1 at start (enable sequences only, no query, so no replies mix into input) and restores them when it stops; `AMA_KEYBOARD_PROTOCOL=off` disables it. kitty, Ghostty and iTerm2 work out of the box; macOS Terminal, Windows Terminal and the xterm.js terminal node cannot tell it from Enter, so use `Ctrl+X` there. Custom `app.message.interrupt` bindings keep working. Docs: docs/guides/tui.md (#221).

## 0.9.1 (2026-10-21)

### ACP

- **`AcpClient` can serve `terminal/*`**: the new `onTerminal(method, params, signal)` constructor option makes `initialize` declare `clientCapabilities.terminal: true` and hands `terminal/create|output|wait_for_exit|kill|release` to the host; without it nothing changes on the wire. `AcpClient.features.terminal` is `true` (#218).

## 0.9.0 (2026-10-20)

Version aligned with Armadra and armadra-cloud (all three products now share 0.9.0). No protocol constants changed.

### Fixes

- **Checkpoints no longer slow down the first request**: the wait for the session root registration now happens before the checkpoint entry is written to disk, and the turn-start snapshot waits for that registration, so the end-of-turn cleanup of the temporary directory no longer races with it (#211, #213).

### Maintenance

- **models.dev snapshot refreshed**: two Mistral overrides removed because upstream withdrew those models; the cache keep-warm break-even golden values now use fixed prices so they do not drift when the snapshot is refreshed (#215, #216).
- **CI**: docs-only changes run only the light `docs` job; the models.dev refresh job no longer fails when it lacks permission to open a PR and prints a manual link in the summary instead (#210, #212, #214).

## 0.8.1 (2026-10-11)

### Maintenance

- **Repository moved to the AMA-Link organization**: the source, issues and releases now live at github.com/AMA-Link/armadra-agent; the package metadata, the built-in docs link, the OpenRouter `HTTP-Referer` and the config schema `$id` point there. Old links redirect (#206, #207).
- **Toolchain**: development uses pnpm 12.8.1 and CI runs single-version jobs on Node 24; the published package still supports Node ≥ 22 and is tested on 22 and 24 (#205).

## 0.8.0 (2026-10-10)

### External agents

- **New `pi` driver**: `task(agent="pi")` drives `pi --mode rpc` (verified with pi 1.1.0). pi has no approval channel of its own, so ama loads a minimal extension for that run (`-e`, written to a per-session temp dir and deleted on close; pi's config is untouched) that routes every non-read-only tool call to ama: rejected in `plan` / `allowlist` (which also only enable `read,grep,find,ls`), `edit` / `write` allowed from `auto-edit` up, everything else asks you. Dialogs from your own pi extensions are cancelled, never answered. Two-turn resume, steer, interrupt, USD usage and context occupancy are reported. The community `pi-acp` adapter is not listed: it never sends permission requests (#198).
- **Cursor CLI listed as unverified**: `task(agent="cursor")` runs `cursor-agent acp` per Cursor's ACP docs (modes `agent` / `plan` / `ask`); not tested locally because it is not installed (#198).
- **Codex one-shot mode works outside git repos**: `codex exec` / `exec resume` now pass `--skip-git-repo-check` (ama only starts external agents in directories it already trusts); previously they failed immediately in a non-git directory (#198).
- **ACP adapters no longer stay in a looser mode**: explicit mode maps for claude-agent-acp (`auto-edit` → `acceptEdits`, `full-auto` → `auto`, so a user default of `bypassPermissions` is replaced), codex-acp (`plan` / `default` → `read-only`, `auto-edit` → `workspace-write`, `auto` / `full-auto` → `agent`; `plan` used to refuse to start) and Copilot (URL mode ids `…#plan` / `…#agent`). Modes that open every permission are never chosen (#198).
- **`model` reaches ACP agents**: `agents.<id>.model` and the `task` `model` argument are now applied through the agent's `model` session config option (matched by value, name, or the model part of `provider/model`); when nothing matches you get a notice and the agent's default model (#198).
- **Usage numbers corrected**: Codex (app-server and `exec`) and Copilot report input tokens including cache hits, and Copilot's ACP usage is a session total; ama now subtracts the cached part and takes per-turn differences, so totals no longer count cache reads twice. Claude stream-json now reports context occupancy and window like the other drivers (#198).
- **Verified ranges updated** after a real-CLI audit on 2026-10-10: claude-agent-acp 0.89, codex-acp 2.2, Copilot 1.0.95, OpenCode 1.18, pi 1.1; capability matrix in docs/guides/agents.md, numbers in docs/benchmarks/external-agents-2026-10.md (#198).
- **`model_unavailable` for ChatGPT models the account cannot use**: a codex-backend 400 "model is not supported when using Codex with a ChatGPT account" now fails with `model_unavailable` and tells you to refresh the list with `ama models discover chatgpt` (the backend withdrew `gpt-6-astra`, which an older discovery cache still listed) (#198).

## 0.7.6 (2026-10-10)

### Model efficiency

- **The auto-mode classifier picks a small model on relays and custom providers too**: when the session model inherits an official catalog entry by id (e.g. `packy/deepseek-v4-pro`), the classifier uses the same vendor's catalog `small` model if the provider's model table lists it (`packy/deepseek-v4-flash`); only listed models are used, never synthesized ones. `permission.autoModel` still overrides (#153).
- **Fork sub-agents are steered back to their task when `task` / `task_ctl` is rejected**: the rejection now says the caller is a forked sub-agent that cannot start sub-agents, asks it to do the sub-task itself, and quotes the first line of its `<task>` instructions (fresh sub-agents keep the old text; the tool list and the first request are unchanged). DeepSeek retest: one run made no `task` call, the other made one and then read the file and reported (#191).
- **Learned `max_tokens` limits persist across processes**: when an endpoint rejects with a 400 stating its output limit, the limit is now also written to `<dataDir>/models/max-tokens-caps.json` and loaded back on startup, so later processes no longer get the first request rejected once per model (packy `kimi-k2.5`: second process 0 rejections, previously 1). Entries expire after 30 days; delete the file to re-probe.
- **Warning for a wrong `models[].catalog` reference**: `catalog: "provider/id"` that matches no catalog entry now produces a registry warning (startup header count, `ama models list`, `AMA_LOG`) instead of silently inheriting nothing.

### Sessions

- **Unreadable session images are reported**: when a downgraded image cannot be read back because the session file was changed by another process, the warning now reaches the session log (`ama: [warn] cannot read session entry …` on stderr, filtered by `AMA_LOG`; a notice in the TUI) instead of being dropped. Warnings raised while the file is being opened are buffered and shown once the session is ready (at most 16, the rest counted); the source session of `--fork` reports through the same log.
- **`subagents.forkMaxContextRatio`**: the share of (window − `compaction.reserveTokens`) above which a fork sub-agent falls back to fresh is now configurable (0.05–0.95, default 0.5, user level only). Built-in types, `general` included, stay fresh by default; docs/guides/agents.md explains the per-turn cost of re-reading the parent context.
- **Fork sub-agents are told `task` / `task_ctl` are unavailable**: the `<task>` message now lists them and asks not to call them (they stay in the tool list and are still rejected by depth). In two DeepSeek retests the sub-agent still made one rejected `task` call each time.
- **Background fork tasks report their mode right away**: the `running` result of a background `task` now carries `details.context` (`fork` / `fresh`) once the mode is known; a queued task or one waiting for its worktree still gets it later in `TaskInfo.context`.
- **Background `bash` job output fits the session result limit in one cut**: `{job, action: "wait" | "output" | "stop"}` now tail-truncates to the same byte limit as foreground `bash` (50 KB or `maxToolResultChars` − 512, whichever is smaller) instead of a fixed 2000 lines / 50 KB that the session then cut again in the middle; the note still gives the shown line count and `Full output: <path>`.

### Checkpoints

- **A slow first shadow snapshot no longer downgrades the session**: the first snapshot (which builds the index) is no longer timed, and the session downgrades to `tools` only after two snapshots in a row exceed 3 seconds (one slow snapshot followed by a normal one keeps shadow-git). The one-time notice now says so (#194).

## 0.7.5 (2026-10-10)

### Memory footprint

- **`read` no longer blocks the event loop on large files**: the byte-window path for text files over 1 MiB now reads 64 KiB chunks asynchronously, awaiting once per chunk, so TUI/RPC/ACP stay responsive while a 256 MB file is scanned (longest event-loop stall about 170–320 ms → under 20 ms). Output is byte-for-byte identical (the sync and async readers share one line parser); peak memory is unchanged (still one chunk buffer).
- **Request bodies with images no longer copy each image**: image data goes from the transcript straight into the request body instead of first being joined into a new data-URL string on every request, its escape check runs once per image, and the body is encoded in chunks of at most 256 Ki characters instead of one whole image at a time. Mock 300-step session with 15 images: peak RSS about 630–690 → 390–400 MB, peak heapUsed about 270 → 85 MB. Request bytes are unchanged; SDK `onPayload` callbacks now see large images as objects with `toJSON` (`JSON.stringify` gives the same text).
- **Old images released after downgrade**: once `context_edit` (for example `image_budget`) replaces a message on the active branch, its image base64 is no longer kept in memory — only the line's position in the session file — and is read back on demand: `get_entries` and fork return the original, and moving the leaf back before the edit (`/tree`, rewind) restores the images. Resuming a session also strips those images while reading, so they no longer count toward the peak (55 MB session with 10 downgraded 3 MB images: peak RSS about 254 → 210 MB). The JSONL format is unchanged; in `entries()` / `branch()` / SDK `session.entries` such image blocks now have `data: ""`.
- **Closed ACP sessions free the startup session too**: `Runtime.session` and `Runtime.sessionManager` now follow the current session instead of staying on the one created at startup, so after `session/close` its transcript and images are garbage-collected like any other session's (8 sessions × 4 rounds, all closed: external 16.3 → 7.0 MB). SDK code that reads `runtime.session` after a session switch now gets the new session.
- **ACP `session/prompt` usage covers only its own turn**: a prompt that waited for a background subagent's notification turn no longer counts that turn's tokens in `usage`.
- **`session/close` during a notification turn**: it used to fail with -32603 and keep the session in memory; now running background subagents are stopped, the running turn (notification turns included) is interrupted, already queued notifications no longer start a turn, and the session is released with no further `session/update`. Closing stdin quiets sessions the same way.

## 0.7.4 (2026-10-10)

- **Parallel worktree isolation**: two isolated tasks starting together could fail with `could not read .git/worktrees/<id>/commondir`, because `git worktree add` read the other task's half-created admin directory. Worktree add / remove and branch deletion now run one at a time per repository, and the same transient errors from another ama process are retried briefly.

### Model efficiency

Fewer full-price re-reads of the prompt prefix and fewer failed requests (docs/history/model-efficiency-plan.md; measurements in docs/benchmarks/efficiency-2026-10.md). Grouped by area: sub-agents, prompt prefix and compaction, the request layer, then catalog and tools.

- **Fork-style sub-agents** (`task.context: "fork"`, or `context: fork` in an agent definition; default stays `fresh`): the sub-agent inherits the conversation up to the `task` call, with the same system prompt and tool table as the parent, so its first request reuses the parent's cached prefix (measured on relays: Kimi 97.5% cached, DeepSeek the same as the parent's own next turn). Type tool limits are enforced at execution time instead of changing the tool table. Falls back to `fresh` (logged, `details.context` and `TaskInfo.context` show the actual mode) when another model or thinking level is requested, the parent has not sent a request yet, or the parent context exceeds half of the usable window. The turn-limit final round no longer sends `toolChoice: "none"`, which broke the cached prefix; the report prompt alone asks for no tools.
- **The head of the prompt is written once per session**: compaction no longer folds mid-session system patches back into the leading system prompt — the checkpoint replays only what was sent before the conversation started and later patches follow the summary as a `<system-reminder>`, so the first request after compaction has the same system + tools bytes as before. Removing a tool mid-session keeps its declaration in the tool table, adds a reminder that it is no longer available and rejects calls with `Tool "X" is not available in this session.` (also the text for unknown tools, which used to be `Tool X not found`); adding it back only says it is available again. The reminder's closing sentence now also mentions tool availability notes.
- **Compaction summarizes by continuation instead of pruning first**: when pruning tool results would still leave the context over budget and the cache is warm, the summary continues the last request's cached prefix without pruning (pruning would break that prefix and force a full-price standalone summary); with a cold cache it prunes first as before and no longer attempts the continuation. With thinking enabled, the continuation's output limit is the summary limit plus the thinking budget.
- **Soft context window and per-section fingerprints**: `compaction.contextBudget` now takes effect — pruning, summarization, the circuit breaker and `context_pressure` use min(model window, budget). `cache_miss.detail` names the changed system sections (`system:hooks,memory`) and `/cache fingerprint` lists a hash per section. Cache warming on `openai-responses` uses `maxTokens` 16 (the protocol minimum) instead of 1.
- **Fourth Anthropic cache breakpoint**: besides the last user message, end of system and last tool, the second-to-last user message (where the previous request wrote) is now marked too, so a turn with many parallel tool results no longer rewrites the whole stretch when it falls outside the lookback window. With `maxCacheBreakpoints` below 4, the last tool is dropped first.
- **Retries honor Retry-After and treat rate limits separately**: the backoff is `max(exponential backoff, Retry-After)`, capped at `retry.maxDelayMs`, with ±20 % jitter; 429 / 529 / "rate limit" errors get two more attempts than `retry.maxRetries` (`auto_retry_start.maxAttempts` shows it). 5xx is only recognized as a leading status code or after `status` / `HTTP`, so "500 tokens" in an error is no longer a server error. With `fallbackModel` set, overloaded is retried once quickly (1 s) before switching models.
- **max_tokens no longer fails the first request**: when the context window is known, `max_tokens` is clamped to what is left in the window (Anthropic budgeted thinking excepted); a 400 that states the endpoint's limit (`Range of max_tokens should be [1, N]` and similar) is resent once with that limit, and later requests in the same process use it directly. Anthropic's `input length and max_tokens exceed context limit` is resent with the room left, or handled as an overflow when under 1024 tokens.
- **Tool-call arguments are replayed byte for byte**: Completions and Responses requests send back the model's own arguments string instead of re-serializing it, so spacing differences no longer break the prefix cache. Older sessions fall back to serializing.
- **Separate idle timeout inside the stream**: `request.idleTimeoutMs` (300 s) now only covers waiting for the response headers; gaps between chunks once the stream has started use the new `request.streamIdleTimeoutMs` (default 180 s, `AMA_STREAM_IDLE_TIMEOUT_MS`, 0 disables). Previously `idleTimeoutMs` covered both, so if you raised or disabled it for a slow endpoint, set `streamIdleTimeoutMs` as well.
- **Relay models inherit the official catalog**: a relay or custom model whose id uniquely matches a built-in catalog entry (lowercased, one vendor prefix and `:latest` stripped, also via catalog `aliases`) inherits `reasoning`, `input`, `thinkingLevelMap`, `promptCache.minTokens` and `compat.requiresReasoningContentOnAssistantMessages`, and models.dev matches that entry's snapshot; prices, TTLs and `thinkingFormat` are not inherited. Ids with a thinking-tier suffix (`gemini-3.8-flash-low`) match after stripping it, inheriting images and window without turning thinking on — relay Gemini Flash models now accept images instead of being refused. `models[].catalog: false` turns it off, `"provider/id"` names the entry; `ama models list` shows `catalog (via id)` and the entry. `deepseek-v4-flash` is an alias of `deepseek-flash`.
- **Tool results are cut once**: `read`, `grep` and `bash` truncate to the session's `tools.maxToolResultChars` (capped at 50 KB) themselves, so the note states the real limit and where to continue instead of a second middle cut by the session; their descriptions no longer quote fixed sizes (shorter prefix). `glob` now returns at most 200 files by default (was 1000).
- **auto mode classifies with a small model**: without `permission.autoModel`, the classifier uses the session provider's catalog small model (`small` in the catalog: deepseek-flash, claude-haiku-4-5, gpt-6-luna, gemini-3.5-flash-lite, kimi-k2.6, …) when it exists and has a key, otherwise the session model.
- **Compatibility**: everything above adds only optional fields — `rawArguments` on tool-call blocks and `retryAfterMs` on failed assistant messages (session files and RPC), `context` on `ama.task` data and `TaskInfo`, `system:<sections>` values of `cache_miss.detail`, `aliases` / `small` in the built-in catalog, and the config keys `compaction.contextBudget`, `request.streamIdleTimeoutMs` and `models[].catalog`. Session format and RPC / ACP protocol versions are unchanged.

### Memory footprint

Lower peaks with large inputs and long sessions, and closed ACP sessions are freed (docs/history/memory-plan.md; report in docs/research/memory-2026-10.md, before / after measurements in docs/benchmarks/memory-2026-10.md). Grouped by area: large files and sessions, requests and images, protocol modes, then distribution and limits. Session files, request bytes and tool output are unchanged.

- **`read` on large files no longer loads the whole file**: text files over 1 MiB are scanned in 64 KiB blocks and only the lines being shown are decoded; reading 100 lines of a 256 MB file peaks at about 103 MB instead of 775 MB. Output (line numbers, total line count, truncation notes) is byte-for-byte the same.
- **Session list and resume no longer read whole files**: session files are read line by line in chunks. `ama sessions list` (and the resume picker and ACP `session/list`, which share it) only parses each file's header, first entry, renames and first prompt — 4 × 55 MB sessions: about 540 → 88 MB; `--resume` parses line by line without a whole-file string and split array — 55 MB session: about 300 → 218 MB. The listed fields are unchanged.
- **Request bodies with images no longer go through one giant string**: when a request carries strings of 64 KiB or more (image base64), the body is assembled piece by piece and streamed with an exact `content-length` (never chunked); small requests are sent exactly as before. The bytes on the wire are identical (byte-for-byte tests against `JSON.stringify`), so prompt caching is unaffected. A local 300-step run with 15 image reads peaks at about 0.7 GB instead of 1.03 GB.
- **Images are deduplicated by content**: an image read several times by `read`, attached with `--image` / `@path` and then read again, or repeated in a resumed session keeps a single base64 copy in memory. With these changes a TUI session with three 2.4 MB images peaked at 218 MB instead of 276 MB on a real model.
- **ACP: closed sessions are freed**: a closed session stayed in memory with its transcript and images — the cancel listener of each `session/prompt` was never removed, a session opened next to it kept a reference to the session that was in the foreground at the time, and the process-wide cache-reporting table kept each endpoint's last request whole. All three are fixed; after 8 sessions × 4 rounds are closed, heap and external memory return to about 16 MB each. The session created at process start (claimed by the first `session/new`) is still held until exit.
- **ACP: `session/prompt` during a background subagent's notification turn** (#139): the prompt failed with "a run is in progress" (-32603) because the notification turn does not go through the ACP prompt queue. It now waits for that turn to end and then starts; `session/cancel` while it waits answers `cancelled` and the prompt is not sent later.
- **RPC `compact_events`**: a client that declares it with `set_client_capabilities` no longer gets the body of tool results (and of user messages with images) repeated in `turn_end`, `message_start` and `entry_appended` — marked `contentOmitted: true`, the body still comes in `message_end` and `tool_execution_end`. In a 100-step fake run stdout drops from 91.6 MB to 37.0 MB. `hello.capabilities` now lists it; without the declaration, and in `stream-json`, events are unchanged.
- **The global `ama` command runs the single-file bundle**: `bin.ama` now points to `dist/bundle/ama.cjs` instead of the ESM entry, so an npm-installed `ama --version` starts in about 0.10 s instead of 0.18 s with about 25 MB less peak RSS; library imports (`@armadra/agent`, `/host`, `/rpc`, `/tui`, `/acp`) are unchanged. After `pnpm link`, run `pnpm build` so the bundle exists.
- **Fewer retained sub-agent sessions**: finished sub-agent sessions kept in memory for `taskId` follow-ups drop from 16 to 4 (least recently used are released; the JSONL stays and a released task reopens from it when continued). Configure with `subagents.retainSessions` (user-level, 0 releases on finish).
- **Codemode heap limit**: the script subprocess starts with `--max-old-space-size=256`; a script that exceeds it ends with the script error `Script exceeded the codemode memory limit (256 MB)` instead of growing until the timeout. Configure with `codemode.maxHeapMb` (user-level, 0 disables).

## 0.7.3 (2026-10-09)

- **`/context` before the first request**: it showed `0 / <window>` and left the system prompt and tool declarations out while the status bar already showed the baseline; it now estimates both from what the first request will send (shared with the status-bar baseline), and "Used" always matches the status bar and `getStats()`.

## 0.7.2 (2026-10-09)

- **Prompt cache survives mid-session context changes**: when AGENTS.md, Skills or SessionStart hook output changed on
  resume, host instructions were refreshed or the memory section was re-rendered after compaction, the changed section
  used to be folded back into the leading system prompt on endpoints without mid-conversation system messages, so the
  whole context was billed at full price from token 0. It is now delivered as a `<system-reminder>` user message at the
  end, and the previous request stays a byte-for-byte prefix; only a patch that removes tools still rewrites the head.
  DeepSeek accepts a mid-conversation system message but measurably keeps answering from the leading one, so it stays off
  there (docs/benchmarks/cache-midconvo-2026-10-09.md).
- **No early pruning on a guessed cache lifetime**: tier-one pruning no longer treats the cache as cold after an implicit
  10 minutes when the catalog promises no TTL (implicit caches may live for hours); the 10 minutes remain for miss
  attribution only.
- **DeepSeek catalog cache data**: `promptCache: { short: 3600, minTokens: 2048 }` (the vendor says unused cache is
  cleared after a few hours to a few days; reads were measured in 2048-token blocks).
- **`ama models cache-probe` advice**: without a catalog lifetime it no longer suggests filling in `short: 300`; it
  explains that ama then neither warms nor prunes early and to fill in only a documented lifetime.
- **Terminal program status (OSC 7501)**: the interactive interface reports idle / working / blocked (permission,
  question, auth) / done / error to the terminal with the
  [Program Status Protocol](https://www.superlogical.com/rex/docs/build/program-status), sub-agent tasks as child records
  `task/<id>`, and clears its records on exit. `ui.programStatus`: `auto` (default, only after the terminal answers the
  detection query; off inside tmux), `on` (no detection; tmux passthrough), `off`. Detection replies never reach the input
  box. Print / RPC / ACP modes send nothing.
- **ACP context usage right away**: `ama --mode acp` now sends `usage_update` after the `session/new`, `session/load`
  (after the replay) and `session/resume` responses, after a model change and at the end of every assistant message (so
  multi-tool turns update too), instead of only at the end of a turn; unchanged values are not resent. With an unknown
  context window there is still no `usage_update` (`size` is required by the schema).
- **`-p --output-format json` context**: the result object carries `context: { tokens, window, percent }`; unknown items
  are omitted.
- **External agents' context**: when an external agent reports its context usage and window (ACP `usage_update`, Codex
  app-server `tokenUsage`), the numbers go into the task record and `ama.agent-usage`, `getStats().external.byAgent`
  keeps the latest, and `/tasks` and the Agent bar show `ctx 34%`.
- **`/context`**: a new command that breaks the context down by category — system prompt (per section), tool
  declarations (per tool), user messages, assistant text, reasoning, tool-call arguments, tool results (per tool name),
  images, summaries and custom messages — with estimated tokens, share and a bar each. The top shows used / window, tokens
  left, the source ("reported usage X + estimated Y" or "estimated in full") and the auto-compact trigger; the bottom
  lists the largest tool results by ordinal, tool name and size only, never their content. Panel in the TUI, plain text
  in line mode. Read-only; the request body and cache prefix are unchanged.
- **Context usage from the start**: before the first request, `contextTokens` is now a baseline estimated from the system
  prompt and tool declarations that are about to be sent (stats only; nothing is written to the session and the request
  body is unchanged), so a new session no longer shows `Ctx 0.0%`. `SessionStats.context` (`getStats()`, RPC
  `get_session_stats`) tells where the number comes from (`usage` / `estimate` / `prefix`) and carries the
  auto-compaction thresholds `autoCompactAt` / `pruneAt`; absent fields mean "unknown" (docs/guides/sessions.md).
- **Status bar**: `full` shows `Ctx 3.0% 8.2k/272k auto` (used / window, `auto` while auto-compaction is on; narrow
  screens drop `auto`, then `/window`, then the used tokens); estimates get a leading `≈`; the warning color starts at
  the tier-one pruning threshold; `compact` keeps one decimal below 1%. Ctx refreshes right after a message is submitted
  and, while streaming, follows usage reported by the reply (at most twice a second). The rate line marks billed tokens
  as the session total `Σ↑ ↓` with cache reads / writes as `R` / `W`. A model without a context window gets a one-time
  hint on how to set one.
- **`/session`**: the usage row is labeled as the session total; the context row adds the distance to auto-compaction
  (or "auto-compaction off") and `≈` for estimates.
- **Contributing**: the repository now has issue forms (bug report, feature request, provider / model compatibility,
  documentation), a pull request template, `CONTRIBUTING.md`, `SECURITY.md` and an `AGENTS.md` with the hard constraints
  and review rules. None of these ship in the npm package.
- **Docs**: design notes, plans and research reports no longer name the third-party projects they were compared with;
  those are described generically or by code names. Agents, providers and protocols that ama actually drives or supports
  keep their names.

## 0.7.1 (2026-10-05)

- **Windows: concurrent OAuth refresh**: while one ama process releases the `auth.json.lock`, another one opening it
  got EPERM (the file is "delete pending" on NTFS) and failed the refresh; it now keeps waiting for the lock. Replacing
  or reading `auth.json` while another process has it open retries briefly on EPERM / EACCES / EBUSY (Windows only).
- **Checkpoints (shadow-git)**: the 3-second snapshot budget no longer includes creating the shadow repository the first
  time (a dozen `git` processes, several seconds on Windows), which could downgrade a session to `tools` on its first turn.

## 0.7.0 (2026-10-04)

ACP completion: `ama --mode acp` as an agent for editors (Zed and other ACP clients) and `AcpClient` / `AcpDriver` as a
client, checked in-repo against the official ACP v1 schema 1.24.1. Docs: docs/reference/acp.md (English: docs/en/reference/acp.md).

- **No model, no exit**: without a model `ama --mode acp` no longer exits with code 4. It answers `initialize` (two
  terminal auth methods when the client declares `clientCapabilities.auth.terminal`: their `args`,
  `--acp-terminal-auth chatgpt` / `api-key`, are appended to the configured command as the spec says, and ama then runs
  `ama auth login chatgpt` / `ama auth set` instead of ACP mode; the start-up `--auth-file` / profile `authFile` is passed on), answers session
  methods with -32000 (the no-model guidance, `data.authMethods`) and retries start-up on them at most once per second;
  once a model is available the same connection is handed to the normal ACP server (no new `initialize`). `authenticate`
  answers -32602; closing stdin exits 0. stdout is taken over before start-up in ACP mode. `ama auth set` without a
  provider on a TTY now lets you pick one with the arrow keys (non-TTY is still a usage error).
- **Several sessions**: every ACP session stays open in memory (an empty one can be switched back to); one turn runs at
  a time and `session/prompt` for another session is queued (FIFO) instead of failing busy. `session/new` / `load` /
  `resume` / `list` / `set_mode` / `set_config_option` / `close` work while a turn runs. Permission modes are kept per
  session and applied when its turn starts. `session/cancel` on a queued prompt answers `cancelled`. `session/list`
  filters by `cwd`, pages 50 at a time with `nextCursor` (an invalid cursor is invalid params) and strips embedded
  resources from titles; `session_info_update` (title, `updatedAt`) is sent at the end of each turn. A refusal (Anthropic
  `stop_reason: "refusal"`, new `StopReason` value) answers `refusal`; elsewhere the message still ends as an error
  (`stopReasonOf()` tells them apart; the fake provider script accepts `stopReason: "refusal"`). `mcpServers` /
  `additionalDirectories` are ignored with one stderr line. **Behavior change**: after `session/close`, requests for
  that id answer -32002 (it used to reopen); open it again with `session/load` / `session/resume`.
- **Tool calls in detail**: `tool_call` carries `name`; each tool call inside a codemode script is listed as its own
  `tool_call` (title prefixed `codemode › `, `_meta.ama.parentToolCallId` points at the outer call) and closes on its
  own, and permission requests use the requesting call's id, so they no longer point at unknown ids. While a permission
  request is open the call goes back to `pending`, then `in_progress` once allowed. `edit` / `write` fill the new
  `ToolResult.fileChange` (raw before / after text with BOM and CRLF, `oldText: null` for a new file, omitted above
  256 KiB per side; never persisted and stripped from RPC / stream-json events), and the completed update carries a
  `diff` plus the first 4 KB of text, with `locations[].line` at the first changed line. Replayed tool results
  (`session/load`) carry their first 4 KB of text (no diff). Permission modes get display names and localized
  descriptions.
- **Config options and command list**: session-open results carry `configOptions` — `mode` (the permission mode, the same state as `modes`; clients with config options such
  as Zed ignore `modes`), `model` (grouped by provider,
  values `provider/model-id`, the same "configured" view as the TUI `/model` picker: only providers with a key, an OAuth
  login or local, `models.enabled` respected, `fake` hidden by the usual rule) and `thinking` (category `thought_level`,
  only the levels the current model supports); no boolean options. `session/set_config_option`
  switches them (unknown ids / values answer -32602) and model / thinking level changes send `config_option_update`.
  After a session opens, `available_commands_update` lists skills as `skill:<name>` and prompt templates as `<name>`
  (`argument-hint` as `input.hint`); built-in slash commands are not listed. Prompt templates in
  `LoadedResources.prompts` now carry `description` / `argumentHint`.
- **`$/cancel_request` both ways**: `JsonRpcPeer` takes `cancelRequests` (on for both ACP sides, off by default so the
  Codex app-server wire is byte-for-byte unchanged): an aborted outgoing request notifies the peer, a peer-cancelled
  incoming request aborts its `ctx.signal` and answers -32800. A prompt withdrawn with `$/cancel_request` stops the turn
  and answers -32800; a permission request the agent no longer needs is withdrawn so the client can close its dialog.
- **Client side (`task(agent="acp:…")`)**: `AcpClient` declares `clientCapabilities.session.configOptions: {}`; an agent
  withdrawing a pending permission request closes the approval and answers `cancelled`. `AcpDriver` falls back to a
  `mode`-category config option when an agent has no `modes`, reports -32000 as `agent_auth_required` listing the
  agent's auth methods (terminal ones with the command to run), treats -32800 after a cancel as `cancelled`, and counts
  `diff` paths in `filesTouched`. Docs: docs/guides/agents.md.
- **Types and tests**: the ACP types gain `authenticate`, `$/cancel_request`, -32800, terminal auth methods, client
  `session` / `auth` capabilities, tool call `name` / `_meta`, `config_option_update` and `ACP_META_KEY` (exported from
  `@armadra/agent/acp`); the prompt `usage` is marked UNSTABLE; select config options are either all flat or all grouped
  (the fake agent's `model` option is now grouped). The fake ACP agent adds `--config-only`, `--auth-required` and
  `[cancel-request]`. Every ACP line in the tests and golden recordings is validated against the bundled schema.
- **Zed run-through fixes**: terminal auth `args` are now `--acp-terminal-auth chatgpt|api-key` because clients append them
  to the configured command; config options gain `mode` (Zed ignores `modes` once `configOptions` exist); a session's own
  mode changes are remembered for the queue; `session/load` / `resume` of an unknown UUID (an empty session that was never
  written before ama restarted) opens a new empty session with that id instead of -32002; tool call ids that the upstream reuses in a later turn get a `#n`
  suffix on the wire so they stay unique within the session (Zed merged them into one entry).

## 0.6.8 (2026-10-04)

- **ACP client: elicitation and session config options**: `AcpClient` takes an optional `onElicitation(params, signal)`;
  when given, `initialize` declares `clientCapabilities.elicitation` and `elicitation/create` goes to it (answers normalized
  to `accept` / `decline` / `cancel`; pending ones resolve `cancel` on `cancel(sessionId)` or connection close). New
  `setConfigOption(sessionId, configId, value)` and `configOptions` on session-open results. `AcpClient.features` gains
  `elicitation` and `configOptions`. Without a handler the wire is unchanged. The fake ACP agent adds `[elicit]`, `[model]`
  and `[env NAME]` markers and `--config-options`. Docs: docs/reference/acp.md.

## 0.6.7 (2026-10-03)

- **A host runner with id `ama` is used**: when the host registers a runner for `ama` via `HostApi.runners.provide`
  (for example another ama node on an Armadra canvas), `task(agent="ama")` now goes to it instead of being unknown; without
  one nothing changes, and the built-in types (`general` / `explore` / `plan`) are always ama sub-sessions. Docs:
  docs/guides/agents.md.

## 0.6.6 (2026-10-03)

- **Local search hints**: when both `grep` and `glob` are directly available, the system prompt's rules gain one line
  ("Locate code with grep/glob before reading; do not guess file paths."); the `grep` / `glob` descriptions now say when
  to use them; `grep` takes `filesOnly: true` to list only the matching files (deduplicated, sorted by path, `limit` counts
  files). `read` on a directory now points at a tool the model can actually call: `ls` when active, otherwise `glob`
  (e.g. `pattern "src/*"`), otherwise a file inside it. In `-p` with the `minimal` / `coordinator` preset, a denied bash
  `grep` / `rg` / `find` adds one stderr line on how to bring the tools back (`tools.default: ["+grep","+glob"]`). Tools
  get the session's active tool set as the optional, read-only `ToolContext.activeTools`. This changes the `default`
  prefix (about +35 tokens), so the first request after upgrading misses the cache once. Docs: docs/design/design.md §5.6,
  docs/guides/codemode.md.

## 0.6.5 (2026-10-03)

- **`AcpClient` can pass MCP servers when opening a session**: `newSession`, `resumeSession` and `loadSession` take an
  optional third argument `{ mcpServers }` that is forwarded as-is in `session/new|resume|load` (default still `[]`, the
  wire is unchanged when it is omitted). `AcpClient.features.mcpServers` lets a host detect support. ama itself still
  sends none. Docs: docs/reference/acp.md "As a client".

## 0.6.4 (2026-10-03)

- **Interrupt and send now**: while a run is in progress, Enter still queues the message as a steer (delivered at the next
  delivery point), and the new `Ctrl+X` (key action `app.message.interrupt`) stops the current turn at once (model stream and
  running tools; every tool call keeps exactly one result, `aborted by user`) and immediately starts a new turn with the
  input, queued steers joined in front (`origin: "interrupt"`, `↳ interrupt` in the message area); with an empty input it
  sends the queued steers now. Esc is unchanged. `ui.enterWhileRunning: "queue" | "interrupt"` (default queue, editable in
  `/config`) swaps Enter and `Ctrl+X`. The running line shows `Enter queue · Ctrl+X interrupt & send` while the input box has
  text. The sub-agent view supports the same key: an ama sub-agent stops its turn and starts a new one with the message; an
  external agent is interrupted when its driver can cancel a single turn (ACP, Claude stream-json, Codex) and otherwise the
  message is queued with a hint. Line mode accepts `/interrupt <text>`; RPC `prompt` / `steer` and the SDK take
  `interrupt: true`. The new request keeps the interrupted request as its prefix, so the cache keeps hitting. Docs:
  docs/guides/tui.md, docs/reference/rpc.md.
- **Status line split into sides; quota labels fixed**: the `full` layout now keeps state and switches on the left and
  metrics and the model on the right. The rate line's left side holds `codemode on` (with `net!`) · sandbox · preset ·
  `→ fallback model` · queue count · host status, and its right side `tps … (avg · ttft) · ↑ ↓ · cache · re-billing · [-]`;
  the status bar keeps the permission mode and the `shift+tab` hint on the left; the quota line is right-aligned. When
  narrow, right-side metrics drop before left-side switches; the permission mode, `tps` and `[-]` never drop; the
  single-line `compact` layout keeps its token order. Quota labels follow the window length: a weekly window sent as
  primary reads `Weekly` instead of `7d:`, and the 5-hour window comes first; the all-zero "no such window" the server
  sends is no longer rendered as `0d: 0.0%` (filtered both when parsing and when rendering). Docs: docs/guides/tui.md.

## 0.6.3 (2026-10-03)

- **TUI: `Ctrl+B` moves foreground tasks to the background; background approvals dock in the agent bar**: while the main
  turn waits for a foreground sub-agent task (or `task_ctl wait`), `Ctrl+B` moves it to the background whatever is in the
  input box: the tool line turns into `⎿ moved to the background · 12s` with a follow-up status line, the main turn carries
  on and you can keep chatting, and the task reports back with a `<task-notification>` turn. With nothing to move, `Ctrl+B`
  still moves the cursor left. The running line shows `Ctrl+B to background`; in tmux press `C-b C-b`. In the agent bar, `b`
  moves the selected task to the background and `x` stops it (press twice); `/tasks bg [id]` does the same from the command
  line (line mode too). Esc interrupts only the foreground and says which background tasks keep running. Approvals of
  background tasks no longer pop up while the main session is busy or the input box has a draft: they dock in the agent bar
  ("needs approval", running line `↓ handle approval`) and pop up once the main session is idle with an empty input, or
  when you open that task's view; approvals of the main session and of foreground tasks are unchanged. Docs: docs/guides/tui.md.
- **Background sub-agents: config, `-p` and RPC**: new `subagents.background: "auto" | "always" | "never"` (default auto:
  task runs in the background by default in the TUI / RPC / ACP and in the foreground with `-p`; the call argument and the
  agent type's `background:` take precedence) and `subagents.autoBackgroundAfterMs` (move a foreground task to the background
  after it has run this long; default 0, off). Both are accepted at project level and editable in `/config`. When background
  tasks are still running after the main turn, `-p` prints one stderr line and waits for them and their notification turns
  before printing the result (bounded by `--max-turns` / `--max-cost`, exit 8 at the limit; Ctrl+C still stops); the json
  result carries `tasks`. RPC adds `background_task { taskId? }` → `{ backgrounded }` and the `subagent_background` event
  (44 commands), and the SDK `session.backgroundTask(taskId?)`. Docs: docs/guides/agents.md, docs/reference/rpc.md.
- **Agent bar is reachable again**: `↓` on an empty input is now the only default key into the agent bar and works whenever
  the session has tasks, even after the bar collapsed (it used to require the bar to be visible). `Ctrl+B` no longer enters
  the bar (tmux's default prefix swallowed it); it is reserved for moving foreground tasks to the background and still moves
  the cursor left for now (`"app.agents.focus": ["down", "ctrl+b"]` restores the old key). Pressing `↓` with text in the input
  box, with `ui.agentBar: "off"` or with no tasks now shows a one-line hint instead of doing nothing silently; `↓` while
  browsing input history still steps through history. The running line ends with `↓ Agent bar` while the bar has tasks
  (dropped on narrow terminals). Embedding hosts (with a profile) no longer default to `ui.agentBar: "off"`; a host that does
  not want the bar sets it in its profile's config file.
- **Sub-agents run in the background by default; foreground tasks can be moved to the background**: in the TUI, RPC and
  ACP a `task` without `background` now returns a taskId at once and the result arrives later as a `<task-notification>`;
  `-p` keeps waiting in the foreground (setting `subagents.background`: `auto` (default) / `always` / `never`; an agent
  definition's `background:` and the call's own argument still win, and built-in types no longer pin `background: false`).
  A blocking foreground `task` or `task_ctl wait` can be moved to the background (`session.backgroundTask(taskId?)`, event
  `subagent_background`): the tool returns a fixed "Moved to the background …; it was not interrupted" result, the task is
  detached from the parent turn (Esc no longer stops it) and reports with the usual notification;
  `subagents.autoBackgroundAfterMs` (default 0, off) does the same after a timeout. The `task` description and its one rule
  were rewritten for the background default (session constants; the tool table differs between the TUI and `-p`).

- **ChatGPT subscription models use the backend's context window**: the context window reported by the ChatGPT backend's
  model list (codex `context_window`, and siwc entries when they carry it) now takes precedence over models.dev, which lists
  the API window (1.1M for some models) while the subscription backend accepts less (272k); auto-compaction used to plan for
  the larger window, so long sessions were rejected past 272k. models.dev still fills fields the backend leaves out (output
  limit and the like) but no longer overrides input modalities or reasoning efforts the backend reports; when neither has a
  context window, `chatgpt` models use a conservative 128k instead of turning auto-compaction off. `ama models discover chatgpt`
  shows the backend window marked "(backend)" and lists models the backend reported none for. Caches written by older
  versions without windows keep the models.dev value until `ama models discover chatgpt` refreshes them.

- **Status line: subscription quota line and reference colors**: with a ChatGPT subscription model the `full` layout gets a
  third line below the status bar, `Session: 10.0% | Reset: 2h 18m | Weekly: 31.0% | Weekly Reset: 6d 5h` (from
  `quota_update`; refreshed once a minute; `5h 10% ↻2h18m · wk 31% ↻6d5h` below 80 columns; the codex flavor shows a
  placeholder until the first request, siwc without data and non-subscription models show nothing). `compact` only appends a
  short `5h 10% wk 31%` item at the end, keeping the existing order. The `full` lines are recolored after the reference (dim
  labels; purple rates, durations and reset times; blue model, thinking level and amounts; green directory and branch; yellow
  cost; threshold-colored percentages), and the branch shows `↑N` / `↓N` ahead of / behind its upstream. Docs: docs/guides/tui.md
  "Layout".
- **Startup header with an AMA logo and a short light-up animation**: the boxed info block is replaced by a 5-row "AMA" logo
  (block characters, colored letter by letter with the theme's accent → user → tool; a `_ / \ |` version in ASCII mode) with
  the version, model, directory, mode and key hints beside it (72+ columns) or below it (48–71 columns); below 48 columns a
  two-line header is shown. On startup a one-off sweep of about a second lights the logo up and settles in place, leaving no
  frames in the scrollback; any key settles it at once and still reaches the input box. It does not play with
  `ui.animation: false`, without colors, outside a TTY, in an embedding host, under `CI`, with a command-line prompt or in a
  short terminal. New `ui.logo: "auto" | "off"` (off shows only the info lines). Docs: docs/en/guides/tui.md "Startup screen".

## 0.6.2 (2026-10-03)

- **ChatGPT codex sign-in lists models, and the channel follows the sign-in method**: the codex model list
  (`GET /models?client_version=…`) used to send ama's own version, which the backend filters against each model's minimum
  Codex client version, so it returned no models; it now sends a Codex CLI version (default `0.160.0`, new user-level
  `auth.chatgpt.codexClientVersion`, environment `AMA_CHATGPT_CODEX_CLIENT_VERSION`) and suggests raising it when codex still
  returns none. The context window, input modalities and reasoning efforts from the codex response go into the discovery cache
  and are used when models.dev has no data. Requests to `chatgpt` now pick the channel from the current sign-in at request time:
  a model without an explicit `@channel` follows it, so a running session keeps working after switching between siwc and codex,
  and a resumed session ignores the channel it recorded; only an explicit `@channel` that differs reports
  `chatgpt_flavor_mismatch`, now with a clearer message. Login always rewrites the discovery cache (an empty list included)
  after deleting the old one, and a cache whose flavor differs from the current sign-in counts as stale. `not_eligible` now
  lists the likely causes (plan, workspace account, region or preview rollout — the most likely one for Pro accounts) and
  suggests `--flavor codex`; a siwc login notes that eligibility is only confirmed on the first request. Also fixed: an
  unlisted slug with an explicit `@channel` (`chatgpt/<slug>@siwc`) kept the default channel's endpoint. Docs:
  docs/en/guides/providers.md "ChatGPT login".

## 0.6.1 (2026-10-03)

- **The model picker shows only configured models; ChatGPT models can be picked**: `/model` (and the startup picker and
  `/config` model items) lists only providers with a key, a valid OAuth sign-in or a local server, one row per model on
  multi-channel providers (other channels in the description; type `@` in the filter for `model@channel` rows); the current
  model is pinned when it is not listed. `Tab` switches to "all" (unconfigured providers marked "no key configured", with an
  `ama auth set` hint), `Space` adds / removes the highlighted model to / from the new user-level `models.enabled` list
  (`provider/model[@channel]`, `provider/*`), which, once set, is all the picker shows; `ama models enable | disable` and
  `ama models list --enabled` edit and show it. `ama auth login chatgpt` now fetches the models available to the account
  (read-only, no usage) into `<dataDir>/models/discovered/chatgpt.json`, `ama models discover chatgpt` rewrites it and
  logout deletes it; the registry merges the cache into providers with an empty model table, so ChatGPT models appear in
  `/model` and `ama models list`. Note: with only a ChatGPT sign-in and no `defaultModel`, the first cached ChatGPT model can
  now be chosen as the default model. Docs: docs/en/guides/tui.md, docs/en/guides/providers.md "ChatGPT login".

- **`ama auth login chatgpt` explains a refused sign-in**: when the OAuth callback carries `error=access_denied` (or another
  error) the message now lists the likely causes (the authorization page was cancelled or plan usage was not checked; the
  account / plan is not eligible — sharing is Plus / Pro only, Team / Enterprise workspaces may not offer it, the browser may be
  signed in to another account; the region is not supported) and, for siwc, suggests the fallback
  `ama auth login chatgpt --flavor codex`. Nothing is retried or switched automatically.

- **`ama config set` reports the written value when a higher layer overrides it**: with e.g. `AMA_LANG=zh`,
  `ama config set ui.language en` used to print the effective value `zh` labelled "(user)". The first line is now the value just
  written and its layer (`ui.language = en (written to user)`), and the second line names the override and the effective value
  (`Still overridden by AMA_LANG (zh); the effective value is zh`). `ama config get` still shows the effective value and its
  real source.

## 0.6.0 (2026-10-03)

Wave 6: the agent bar and sub-agent view, traces, memory, ChatGPT login, the `/config` settings panel, and a bilingual
(Chinese / English) interface. The design and decision table are in docs/history/wave6-plan.md; current docs per topic are linked below.

### Breaking changes and upgrade notes

- **The interface may switch to English**: the new default `ui.language: "auto"` decides from `LC_ALL` / `LC_MESSAGES` / `LANG`;
  `zh*` is Chinese and everything else (including undecidable) is English. The common macOS `LANG=en_US.UTF-8` makes Chinese
  users see English after upgrading; to keep Chinese, run `ama config set ui.language zh` (or use `--lang zh`, `AMA_LANG=zh`).
- **README and CHANGELOG are now English**: `README.md` / `CHANGELOG.md` are English (shown on the npm page); the Chinese versions
  are `README.zh-CN.md` / `CHANGELOG.zh-CN.md` (with all notes for 0.1–0.5.1). Chinese docs keep their paths; `docs/en/` has six
  English translations.
- **Markers sent to the model are now English** (independent of the interface language; requests are byte-identical in both):
  the tool-result truncation marker `[… N chars omitted …]`, the compaction prune placeholder `[pruned: …]`, summary
  serialization truncation, `Tool calls:` / `Files changed:` and failure notes in external agent reports, hook block reasons,
  allowlist denial notes, errors that land in `task` tool results (unknown external agent, host-only agent, queued interrupt) and
  the "… N more tool calls" summary line. Only tool results produced after upgrading are affected and the cache prefix is
  untouched; **scripts that parse tool results by the old Chinese markers need updating**.
- **Session files gain `custom{customType:"ama.trace"}` entries** (one per model request, plus retry waits, fallbacks,
  compaction, auxiliary requests and external agent turn skeletons; ids, times and counts only, never in the context and never
  changing requests). RPC clients see extra `entry_appended` events for them; scripts that walk session entries should skip them.
- **`/tasks` now focuses the agent bar**, and `/tasks <id>` opens the sub-agent view directly; with `ui.agentBar: "off"` (the
  default in embedding hosts) it is still the old picker.
- **`ama sessions list` hides sub-agent (task) sessions by default**; `--all` lists them marked `↳ subagent`. `ama -c` and the
  `--resume` / `/resume` pickers no longer pick them (see "Other fixes and improvements").
- **`ama --help` changed**: both languages now list `--lang`, `--memory` / `--no-memory`, `ama auth login | logout | status`,
  `ama config get | set | unset | list`, `ama memory` and `ama sessions trace`; scripts that parse the help text need updating.
- **The `ama stats` index version was bumped**: the first run rescans all sessions automatically (incremental afterwards).
- **`PresetResolution.warnings` is structured**: the warnings of `resolvePreset()` changed from Chinese strings to
  `{ kind: "codemode_only_fallback" | "codemode_unavailable" | "unknown_tool", … }`, rendered by the caller.
- **18 built-in providers** (new: `chatgpt`): scripts that enumerate built-in providers see one more.
- **One cache miss** (only when the matching feature is turned on): the first request after enabling memory (the new `memory`
  system section and `memory` tool), and the first session after setting `ui.replyLanguage` (one more line at the end of
  `rules`). With neither, the system prompt and tool table sent for the `default` / `minimal` presets are byte-identical to 0.5.1.
- Protocol version constants (`RPC_PROTOCOL_VERSION`, `HOST_API_VERSION`, session format version) are unchanged; all new events,
  commands and fields are optional; exit codes are unchanged.

### Agent bar and sub-agent view

- **Agent bar** ([docs/en/guides/tui.md](docs/en/guides/tui.md) "Agent bar"): sub-agent tasks are listed above the status line (queued /
  running · elapsed · turns · latest tool / awaiting approval / done / failed / stopped), at most 3 lines plus "N more"; finished
  tasks stay until viewed, at most 10 minutes. Enter it with `Ctrl+B` or `↓` on an empty input (key action `app.agents.focus`;
  with text `Ctrl+B` still moves the cursor left; use `↓` in tmux), ↑↓ to select, Enter to open. Hidden by default in embedding
  hosts (`ui.agentBar: "off"`).
- **Sub-agent view**: a full-screen overlay on the main screen (rows − 1) that follows the sub-session's messages and tool calls
  live; external agents show live output kept in memory (≤ 2000 items / 1 MB, never written to disk). The input box talks to the
  sub-agent directly: while it runs the message is queued until the turn ends, external agents get it after the current run, and
  finished tasks continue in the background; the sub-session records it as `origin: "direct"`. Esc goes back (no interrupt); the
  sub-agent's approvals pop up over the view with their origin; `/tasks stop <id>` works inside the view too.

### Traces

- **Timing on disk**: every model request records an `ama.trace` entry (time to first token, decode, tools, retry waits,
  fallbacks, compaction, auxiliary requests); sub-sessions measure time to first token and throughput too. Ids, times and counts
  only, no content.
- **`/trace`** ([docs/en/guides/tui.md](docs/en/guides/tui.md) "Traces"): turn → request → tool → sub-call / sub-agent, each row with duration,
  TTFT / decode / tool bars, tokens and cache hits; Enter for details; sub-agents expand into their sub-sessions; long sessions
  load from the tail and follow while running; `/trace <task id>` for one task; line mode prints a text tree. Older sessions
  without timing records are estimated from entry times and marked `≈`, without changing the session file.
- **`ama sessions trace <id|file>`** ([docs/en/guides/sessions.md](docs/en/guides/sessions.md) "Traces"): exports a self-contained single-file
  HTML page (tree + waterfall, TTFT / decode / tool colors, nested sub-agents and external agents, search, jump to turn, zoom,
  details, virtual list, light and dark; inline styles and script with a CSP that blocks all external loads; data and content
  redacted twice and the data block escaped against injection). `--json` prints the same shape as `get_trace`, `--no-content`
  keeps only structure and numbers, `--children` embeds child-session previews, `--open` opens a browser and `--now` pins the
  generation time (byte-for-byte deterministic output).
- **RPC `get_trace`** ([docs/en/reference/rpc.md](docs/en/reference/rpc.md) "Traces"): tail-first paging (`turnLimit` / `before`), increments by
  `since` (driven by `entry_appended`), `taskId` sub-traces and redacted previews with `content: "preview"`; 43 RPC commands in
  total. SDK `session.trace()`; the pure function `buildTrace()` and the `Trace` type are exported from the package entry.

### Memory

- Cross-session memory ([docs/guides/memory.md](docs/guides/memory.md), Chinese), **off by default**: enable with `ama memory enable`,
  `--memory` or `AMA_MEMORY=1`. Entries are Markdown files with frontmatter under
  `<data dir>/memory/{user,projects/<dir>-<sha8>}/`, with an auto-rebuilt `MEMORY.md` index; the project scope requires a
  trusted project; when disabled the request body is byte-for-byte unchanged.
- New `memory` tool (`view` / `create` / `str_replace` / `delete`, paths limited to `/memories/<scope>/`) with a `memory`
  permission class: in default mode the first write asks and can be allowed for the session; content that looks like a
  credential is refused; sub-agents are read-only; `memory(...)` rules match by command or logical path. Project level can only
  set `memory.enabled` to `false`.
- New `memory` system-prompt section (after `skills`, index only): fixed at session start, writes take effect next session,
  refreshed by `/memory reload` and after compaction; post-compaction notes list memory paths read or written.
- `/memory` (panel, show, edit, rm, on|off, reload) and `ama memory list|show|edit|rm|path|enable|disable`. Disabled by default
  for embedding hosts and the SDK; enable with `memory: { enabled, dir }` (workspace scope only, no user scope).

### ChatGPT login

- `ama auth login chatgpt` drives ama with your own ChatGPT Plus / Pro plan ([docs/en/guides/providers.md](docs/en/guides/providers.md)
  "ChatGPT login"). By default it uses OpenAI's official Sign in with ChatGPT (dynamic registration, id_token verified against
  JWKS); `--flavor codex` is an opt-in fallback (borrowing the Codex CLI public client after a one-time "unofficial, personal use
  only" confirmation). `--paste` pastes the callback URL (SSH / hosts), `--device` uses a device code (codex only);
  `ama auth status` / `logout chatgpt`; `ama auth list` shows `oauth · <flavor> · <plan>`.
- New built-in provider `chatgpt` (channels `siwc` / `codex`, defaulting to the signed-in flavor); list its models with
  `ama models discover chatgpt`.
- Credentials are an OAuth entry in `auth.json` (`type: "oauth"`, 0600), refreshed automatically and serialized across processes
  with `auth.json.lock`; failures report `auth_expired`; tokens never reach logs, sessions, events or errors; RPC `keySource` may
  be `oauth`.
- Plan requests record `cost = 0` with `billing: "subscription"`; `/session` lists subscription usage and quota, and `ama stats`
  has its own "Subscription" row (not in the cost, not counted as unpriced); new event `quota_update` (RPC and host events); an
  exhausted quota reports `quota_exceeded` without retrying.

### `/config` and `ama config`

- **`/config` settings panel** ([docs/en/guides/tui.md](docs/en/guides/tui.md) "The `/config` settings panel and `ama config`"): lists scalar
  settings by group with their effective value, source (default / user / profile / project / cli / env) and when a change takes
  effect (immediately / new session / restart); ↑↓ Enter / Space to change, `/` to search, Tab to switch the target layer
  (project level may only tighten), overridden items marked locked. Changes are written at once (re-read before writing, one key
  only, `.bak` kept); immediate items apply to the current session right away, with a summary on close. `/config key=value`
  sets a single key (line mode too).
- **`ama config get | set | unset | list`**: `--project` writes the project level, `--json-value` passes lists / objects; unknown
  keys, invalid values and loosening at project level exit with 3; persisting `permission.mode full-auto` asks for confirmation
  in a terminal and needs `--yes` otherwise.
- **`ui.replyLanguage`**: when set, `Reply to the user in <language>.` is appended to the end of the system prompt's `rules`
  section at session start; requests are byte-identical when unset (user level only).

### Bilingual interface

- **Interface language**: `AMA_LANG`, `--lang zh|en`, config `ui.language` (`auto` / `zh` / `en`), and `language` for profiles
  and the SDK. The CLI (`--help`, startup screen, errors, subcommand output), the TUI and line mode (startup header, status line,
  approval dialog and preview, Plan dialog, rewind, panels and pickers, notices and key hints), the stderr of `-p`,
  human-readable RPC `error` and ACP error / permission option names, approval previews in `permission_request`, slash command
  descriptions and replies, `ama doctor` (with a new "UI language" line), Markdown session export, config key descriptions and
  validation diagnostics, and `ama init` output all follow it. Chinese output is unchanged word for word; compact status line
  notation (`ctx`, `cache`, `$`, `↑ ↓`) is not translated; JSON fields of RPC and `-p --output-format json` do not change.
  `config.schema.json` descriptions are written in the current language; run `ama init` again after switching.
- **Hosts decide by `code`** and must never parse the human-readable `error` / `message` ([docs/en/reference/rpc.md](docs/en/reference/rpc.md)).
- **Bilingual docs**: `docs/en/` adds English versions of `tui`, `permissions`, `providers`, `rpc`, `host-api` and `sessions`
  (each header records the Chinese commit it translates); development conventions are in [docs/guides/i18n.md](docs/guides/i18n.md) (Chinese).

### Other fixes and improvements

- **Continue / resume skip sub-agent sessions**: `ama -c`, the `--resume` picker, the interactive `/resume` picker and ACP
  `session/list` no longer pick or list sub-agent (task) sessions — those whose header has `parentSession` and whose first
  entry is `custom{ama.task}` (forks still count). `-c` only reads the first two lines of each file. An explicit
  `--resume <sub-agent session id>` still works; `prune`, `stats` and `sessions search` are unchanged.
- The bundle is emitted as UTF-8 (Chinese is no longer escaped as `\uXXXX`), about 40 KB smaller.
- RPC `permission_request.context` may carry `toolCallId` (approvals for this session's own tool calls now have `context` too).
- `ama memory enable / disable` write through the same path as `/config` (re-read before writing, one key only, `.bak` kept).
- The `/trace` detail key column fits the longest key (no misalignment in English); the `/config` footer no longer truncates at
  80 columns in English.

### Interfaces, tests and release

- Wave 6 contracts (docs/history/wave6-plan.md §7, all optional and backward compatible): the `Trace` type and `buildTrace()`, SDK
  `session.trace()` and the `memory` option, RPC `get_trace` (optional result fields `task` and `previews`), the `quota_update`
  event, `oauth` in `KeySource`, OAuth entries in `auth.json`, and the config keys `ui.language` / `ui.replyLanguage` /
  `ui.agentBar` / `memory.*` / `auth.chatgpt.*` (written to `config.schema.json`).
- `pnpm check:i18n` runs in CI in strict mode: any Chinese line in `src/**` fails; the few allowed lines (input aliases, paste
  markers, `_reason` in price data) each carry a reason. Tests pin zh by default, plus English frame goldens and CLI samples.
- `release-check` understands the bilingual changelogs (both need a section for the current version) and notes (without failing)
  when a Chinese doc changed more than 5 times since the commit its `docs/en/` translation is based on.
- New bundle-level e2e: `ama auth status` without entries, deterministic `ama sessions trace --html` without external links,
  `AMA_LANG=en -p` requests byte-identical to zh, `ama config set / get / unset` round trips, and a `--memory` write visible in
  `ama memory list`.
- The npm package now also ships `docs/guides/memory.md` and `docs/en/*.md`.

### Known limitations

- **ChatGPT login is not yet verified with a real account**: both flavors are tested against a local mock only. Three items
  await a real Plus / Pro account: the tool `namespace` shape on the official (siwc) path (`toolsInNamespace` stays off), whether
  the codex device code needs enabling in ChatGPT security settings, and the fields of the codex `wham/usage` quota response.
  Real-account checks run locally with `AMA_E2E_CHATGPT=1` (never in CI).
- The Linux sandbox (bubblewrap) is still not verified on real machines, only by unit tests and Ubuntu CI.
- Memory has no automatic extraction (writes happen only when the model calls the `memory` tool or the user runs a command);
  entering the agent bar with `↓` in tmux and the light / dark HTML trace are covered by automated tests only and await a manual
  check.

## Earlier releases

See [CHANGELOG.zh-CN.md](CHANGELOG.zh-CN.md) (Chinese).
