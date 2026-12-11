# Host adapter API (@armadra/agent/host)

English · [简体中文](../../reference/host-api.md)

> Translated from the Chinese [docs/reference/host-api.md](../../reference/host-api.md) as of commit `979608b`. When the two differ, the Chinese
> version is authoritative.

A host adapter is a local JS module that ama loads at startup and hands a `HostApi`. With it the adapter can register tools, append to the system prompt, observe events, answer approvals, inject user messages and show notifications and status in the interface. The Armadra canvas plugs in as a host adapter (the canvas tools `canvas_*` / `context_*` are all registered by the adapter). The types are defined in `src/host/types.ts` and exported from `@armadra/agent/host`; `HOST_API_VERSION = 1`, `HOST_API_MINOR = 6` (host-api 1.6, see "Versioning"). The design rationale is in [design.md](../../design/design.md) §6.2, §6.3 and §11.1 step 13 (Chinese).

## Module shape

```js
// my-host.mjs
export const hostApi = 1;
export function create(api) {
  if (!api.env.MY_HOST_ENABLED) return undefined; // not activated: ama falls back to plain standalone mode
  api.tools.register({
    name: "my_lookup",
    description: "Look up a ticket by id.",
    parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
    permission: "read",
    async execute(input) {
      return { content: `ticket ${input.id}: …` };
    },
  });
  api.instructions.add({
    kind: "text",
    name: "my-host",
    text: "Tickets live in the tracker; use my_lookup.",
  });
  api.events.on("agent_settled", () => api.ui.setStatus("my-host", "idle"));
  return { id: "my-host", dispose() {} };
}
```

- Export `hostApi` (must equal `HOST_API_VERSION`) and `create(api)`; they may also sit on the default export (ESM `export default { hostApi, create }` or CJS `module.exports = { hostApi, create }`).
- `create` activates the adapter by returning a `HostAdapter` (`{ id: string, dispose?() }` with a non-empty `id`); returning `undefined` means "not activated this time". It may be async.
- `dispose()` is called on exit (after the `session_shutdown` event) and is idempotent.

## Loading

- Source: `--host <module>` or the profile's `host` (the command line wins); relative paths resolve against cwd.
- `.mjs` uses dynamic `import()`; `.cjs` uses `require`; `.js` tries `require` first and falls back to `import()` on ESM errors (`ERR_REQUIRE_ESM` etc.). The single-file build `ama.cjs` can load ESM adapters too.
- Timing: step 13 of the startup sequence, after config, resources, the model and the tool registry are ready and before the session is assembled. Tools and instructions registered in `create()` enter the system prompt and tool table of the first request, so the prefix is stable from the first request on.
- Failures:

| Case                                                       | Exit code |
| ---------------------------------------------------------- | --------- |
| File missing, loading throws, `hostApi` / `create` missing | 6         |
| `hostApi` differs from `HOST_API_VERSION`                  | 78        |
| `create()` throws or does not return within 10 seconds     | 6         |
| The returned adapter has no `id`                           | 6         |

## Versioning

- **Major** `HOST_API_VERSION` (`api.version`): the host's exported `hostApi` must equal it exactly. It changes only for breaking changes (removing or changing existing members or semantics) and then requires a breaking ama release (`pnpm release:check`).
- **Minor** `HOST_API_MINOR` (`api.minor`): bumped once per batch of additive optional members; existing hosts are unaffected and the major version stays. Older runtimes have no `api.minor`, which reads as 0.
- Hosts feature-detect by member presence (for example `typeof api.runners?.onDone === "function"`), which is more reliable than comparing `api.agent.version`.

| Minor | First ama version | Added                                                                                                                                                                                        |
| ----- | ----------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0     | —                 | Every existing member (optional facets such as `cache?` and `runners?.provide` still need a check)                                                                                           |
| 1     | 0.11.0            | `minor`, `runners?.onDone` (see "Runner done event")                                                                                                                                         |
| 2     | 0.16.0            | `resources?.register` / `resources?.list` (see "Host resources")                                                                                                                             |
| 3     | 0.16.0            | `session_start.uncleanEnd` (with `reason: "resume"`, #268)                                                                                                                                   |
| 4     | Unreleased        | `commands?.register` / `commands?.list` (see "Slash commands", #301)                                                                                                                         |
| 5     | Unreleased        | `workflows?.provide`, the `workflow_update` event (see "Workflow handler", #318)                                                                                                             |
| 6     | Unreleased        | `error_kind` and `status` on `agent_end` / `auto_retry_start`; `expect` / `owns` / `isolation` / `run` / `helper` / `fork` on `SubagentRunRequest` (see "Events", "Runner done event", #349) |

## HostApi

| Member                                          | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`                                       | `HOST_API_VERSION`                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| `agent`                                         | `{ name: "ama", version }`                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `env`                                           | A frozen copy of the environment variables at startup                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `mode`                                          | `interactive` / `line` / `print` / `rpc`                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| `session.id()` / `file()` / `cwd()` / `model()` | The current session (follows the new session after a switch); `file()` is `undefined` until the first request is written to disk                                                                                                                                                                                                                                                                                                                                             |
| `tools.register(tool)`                          | Register a tool (shape below); the name must match `^[a-z][a-z0-9_]{1,63}$`, and an existing name throws `tool_exists`. A prefix is recommended (`canvas_*`)                                                                                                                                                                                                                                                                                                                 |
| `tools.disable(name)`                           | Hide a built-in tool (Armadra disables `task`, for example); the tools section of the system prompt stops listing it                                                                                                                                                                                                                                                                                                                                                         |
| `tools.list()`                                  | All current tool names                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `instructions.add(source)`                      | Append to the final `host` section of the system prompt; `{ kind: "file", path }` or `{ kind: "text", text, name? }`                                                                                                                                                                                                                                                                                                                                                         |
| `events.on(name, handler)`                      | Observe events (table below); returns an unsubscribe function                                                                                                                                                                                                                                                                                                                                                                                                                |
| `approvals.setBroker(broker)`                   | Set the approval answerer (see "Approvals")                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| `messages.sendUser(text, origin?)`              | Inject a user message: when idle it starts a run (`"started"`), while running it is queued as a steer (`"queued"`); `origin` defaults to `"host"`, is persisted on the message and shown as `↳ host`                                                                                                                                                                                                                                                                         |
| `ui.notify(message, level?)`                    | Goes to the message area in interactive / line mode; becomes a `notification` event in rpc mode (with a copy on stderr); written to stderr in print mode                                                                                                                                                                                                                                                                                                                     |
| `ui.setStatus(key, text?)`                      | A host item in the status bar; an empty or missing `text` removes the key                                                                                                                                                                                                                                                                                                                                                                                                    |
| `log(level, message, detail?)`                  | Logging; `warn` / `error` go to stderr                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `cache?.onWarmingDecision(handler)`             | Veto hook for cache warming (see "Cache warming"); an optional facet missing in older runtimes, so check `api.cache !== undefined` before use                                                                                                                                                                                                                                                                                                                                |
| `runners?.provide(runner)`                      | Injects a sub-agent runner: `id` is the name in `task(agent=<id>)` and `description` goes into the task tool description; with a host adapter, ama starts no external CLI of its own and only uses runners injected here; the host adapter and local extensions share one table, across modules the first provider of an id wins and a later one throws `runner_exists`, while a module providing the same id again replaces its own (#306); returns an unsubscribe function |
| `runners?.onDone(handler)`                      | Called whenever a round of one of this module's own runners ends (see "Runner done event"); returns an unsubscribe function. Since host-api 1.1, so check `typeof api.runners?.onDone === "function"` before use                                                                                                                                                                                                                                                             |
| `resources?.register(resource)`                 | Registers a read-only resource namespace `scheme://…` that the built-in `read` reads (see "Host resources"); only callable inside `create()`. Since host-api 1.2, so check `api.resources !== undefined` before use                                                                                                                                                                                                                                                          |
| `resources?.list()`                             | The registered schemes, sorted by name                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| `commands?.register(command)`                   | Register a slash command (see "Slash commands"); available to host adapters and local extensions, returns an unregister function; since host-api 1.4, check `api.commands !== undefined` first                                                                                                                                                                                                                                                                               |
| `workflows?.provide(handler)`                   | Provide the workflow handler (see "Workflow handler"), returns an unregister function; one per HostContext; since host-api 1.5, check `api.workflows !== undefined` first                                                                                                                                                                                                                                                                                                    |
| `commands?.list()`                              | Registered command names (all modules), in registration order                                                                                                                                                                                                                                                                                                                                                                                                                |
| `minor?`                                        | `HOST_API_MINOR` (see "Versioning"); missing in older runtimes                                                                                                                                                                                                                                                                                                                                                                                                               |

During `create()` the session is not assembled yet: `session.*` returns the values fixed at startup, and `sendUser` is rejected with `busy`. To send a message at startup, wait for the `session_start` event.

### Tool definition

```ts
interface ToolDefinition<I = unknown> {
  name: string;
  label?: string; // TUI title
  description: string;
  parameters: JsonSchema;
  permission: "read" | "write" | "execute"; // class used by the permission pipeline
  executionMode?: "sequential" | "parallel"; // default: read runs in parallel, the rest sequentially
  annotations?: { readOnly?: boolean; destructive?: boolean; openWorld?: boolean };
  promptSnippet?: string; // one line in the system prompt's tools section
  promptGuidelines?: string[]; // system prompt rules section
  execute(input: I, ctx: ToolContext): Promise<ToolResult>;
  renderCall?(input: I, width: number): string[];
  renderResult?(result: ToolResult, width: number, expanded: boolean): string[];
}
interface ToolResult {
  content: string | ContentBlock[];
  isError?: boolean;
  details?: unknown; // persisted, never enters the context
  structured?: unknown; // return value of tools.<name>() in codemode scripts
  terminate?: boolean; // the run ends early only when every result in the batch sets it
}
```

`ToolContext` provides `toolCallId`, `cwd`, `sessionId`, `sessionFile?`, `signal`, `depth`, `model?`, `thinkingLevel?`, `outputDir?`, `onUpdate(partial)` (output while running), `readFiles` / `markRead`, `activeTools?` (read-only snapshot of the session's active tool set, so tools can give actionable hints), `tools.executeTool(name, input)` (nested calls through the same pipeline), `session.appendCustom` / `lastCustom` (custom entries that never enter the context, see [session-format.md](../../reference/session-format.md), Chinese), `spawnSubagent?` and `log`.

Host tools take the same path as built-in tools: schema validation → command hook PreToolUse → permission pipeline (classified by `permission`) → approval → execution → PostToolUse. They can also be called from codemode scripts as `tools.<name>()`.

The exported `ToolPermission` type gains `"network"` (used by the built-in `web_fetch`; judged as execute and asks in plan, see [permissions.md](../guides/permissions.md) "Network class"); tools registered by a host through `tools.register` still accept only `read` / `write` / `execute`, and `HOST_API_VERSION` is unchanged.

## Slash commands

`api.commands.register({ name, description, args?, run(args, ctx) })` (host-api 1.4): registers a `/name` command and returns an unregister function.

```ts
interface HostCommand {
  name: string; // ^[a-z][a-z0-9-]{0,63}$, no slash
  description: string; // shown in /help and completion
  args?: string; // argument placeholder, e.g. "[day]"
  run(args: string, ctx: HostCommandContext): HostCommandResult | Promise<HostCommandResult>;
}
interface HostCommandContext {
  mode: "interactive" | "line" | "print" | "rpc";
  session: { id(): string; cwd(): string };
}
type HostCommandResult =
  { kind: "handled"; message?: string } | { kind: "prompt"; text: string } | undefined;
```

- `register` throws (`command_exists`) for a built-in command, an alias (`quit`, `q`, `?`), an interactive-UI command (`tree`, `permissions`) or an already registered name; a bad name format, `description` or `run` throws `invalid_arguments`.
- Dispatch is after built-in commands and before prompt templates; `args` is everything after the command name, trimmed.
- A `handled` `message` is shown to the user (message area in interactive / line, a `notification` event in RPC) and does not enter the conversation; `prompt` sends `text` as the user prompt; `undefined` means `{ kind: "handled" }`; any other shape, or an empty `text`, throws and is shown as a command error.
- Dispatched in interactive, line and RPC modes; `-p` and ACP do not dispatch slash commands. Listed by `/help`, completion and RPC `get_commands` (`source: "extension"`).
- Host adapters and local extensions share one table, so command names are globally unique.

## Events

`events.on` handlers only observe: a throw is just logged and does not affect the run; handlers are called and awaited in order, and `session_shutdown` is awaited (so you can clean up before exit).

| Event                                                             | Payload                                                                                                                                                                                                                                                                                                                                                                                               | Source                                                                                                                                   |
| ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `session_start`                                                   | `sessionId`, `sessionFile?`, `cwd`, `reason: startup \| resume \| new \| fork`, `uncleanEnd?` (host-api 1.3: only with `reason: "resume"`; the previous turn did not end normally — dangling tool calls, an `aborted` stop that was not a user interrupt, or a turn without its end marker; decided from the session file alone, see [session-format.md](../../reference/session-format.md), Chinese) | Startup and session switches                                                                                                             |
| `before_agent_start`                                              | `prompt`                                                                                                                                                                                                                                                                                                                                                                                              | After the user prompt is expanded, before the run starts                                                                                 |
| `agent_start` / `turn_start` / `turn_end` / `agent_before_settle` | `{}`                                                                                                                                                                                                                                                                                                                                                                                                  | Runs and turns                                                                                                                           |
| `agent_end`                                                       | `stopReason`, `willRetry`, `error_kind?`, `status?` (host-api 1.6: with `stopReason: "error"`, the structured kind `quota \| rate_limited \| auth` and the HTTP status; absent when unknown, so the host falls back to the text)                                                                                                                                                                      |                                                                                                                                          |
| `auto_retry_start`                                                | `attempt`, `maxAttempts`, `delayMs`, `error_kind?`, `status?` (host-api 1.6; no error text; kind and status as in `agent_end`)                                                                                                                                                                                                                                                                        | The session is about to retry a failed request                                                                                           |
| `agent_settled`                                                   | `warning?`                                                                                                                                                                                                                                                                                                                                                                                            | The run has fully ended                                                                                                                  |
| `tool_call`                                                       | `toolCallId`, `toolName`, `input`                                                                                                                                                                                                                                                                                                                                                                     | A tool starts executing (permission already granted)                                                                                     |
| `tool_result`                                                     | `toolCallId`, `toolName`, `isError`                                                                                                                                                                                                                                                                                                                                                                   | A tool finished executing                                                                                                                |
| `tool_approval_requested`                                         | `requestId`, `toolName`                                                                                                                                                                                                                                                                                                                                                                               | Approval needed                                                                                                                          |
| `tool_approval_resolved`                                          | `requestId`, `decision`                                                                                                                                                                                                                                                                                                                                                                               | Approval decided                                                                                                                         |
| `session_compact`                                                 | `tokensBefore`                                                                                                                                                                                                                                                                                                                                                                                        | Compaction succeeded                                                                                                                     |
| `model_select`                                                    | `model: { provider, id }`                                                                                                                                                                                                                                                                                                                                                                             | Model switched                                                                                                                           |
| `hook_executed`                                                   | `event`, `command`, `exitCode`, `durationMs`                                                                                                                                                                                                                                                                                                                                                          | Each command hook finished                                                                                                               |
| `cache_miss`                                                      | `missedTokens`, `missedCost?`, `reason`, `detail?`, `idleMs`                                                                                                                                                                                                                                                                                                                                          | A cache miss (including those below the interface threshold)                                                                             |
| `context_pressure`                                                | `percent`, `threshold: 70 \| 90`, `remainingTokens?`, `estimatedTurnsLeft?`                                                                                                                                                                                                                                                                                                                           | Context usage crossed 70% / 90%                                                                                                          |
| `quota_update`                                                    | `provider`, `planType?`, `primary?`, `secondary?` (`{ usedPercent, resetsAt?, windowMinutes? }`)                                                                                                                                                                                                                                                                                                      | ChatGPT subscription quota updated ([W6-O]; an exhausted quota has its own error code `quota_exceeded`, an expired login `auth_expired`) |
| `workflow_update`                                                 | `runId`, `workflowId`, `title`, `status: running \| waiting \| succeeded \| failed \| cancelled`, `host` (already handed to the host), `step?` (on step changes; shape in the `ama.workflow` entry of session-format.md); host-api 1.5                                                                                                                                                                |
| `session_shutdown`                                                | `{}`                                                                                                                                                                                                                                                                                                                                                                                                  | Before exit (followed by the SessionEnd hook and `dispose`)                                                                              |

For token-level streaming content or the full event stream, use RPC or the SDK's `subscribe`; host events are a trimmed set.

## Approvals

`approvals.setBroker({ ask(request, signal) })`: when a tool call needs confirmation, the approval chain asks **the host broker → the UI (TUI dialog / RPC client / SDK callback) → deny when nobody answers**, in that order.

- `ask` answers by returning `"allow"` / `"deny"` / `"allow_session"`; returning `undefined` passes to the next answerer; a throw counts as deny.
- `request`: `requestId`, `toolName`, `input`, `reason: "mode" | "dangerous" | "hook"`, `hookReason?`, `preview?` (the pre-execution preview, see [rpc.md](rpc.md) "Approvals"), `context?` (`depth > 0` means it comes from a `task` sub-agent; codemode inner calls carry `parentToolCallId`).
- On timeout (10 minutes by default, `AMA_APPROVAL_TIMEOUT_MS`) or when the run is interrupted, `signal` aborts and the decision is deny. Approvals are serial: only one request waits at a time.
- Timing: the broker is looked up at each approval, so it can be set in `create()` or set / replaced at any later time; within one module the last `setBroker` wins. With several modules (a host adapter plus [local extensions](../guides/extensions.md)) only the first setter counts; later calls are ignored with a warning.
- The host broker only decides "who answers an ask"; it cannot loosen deny rules, command hook denies or dangerous-command detection ([design.md](../../design/design.md) §6.3, Chinese).

## Cache warming

`api.cache.onWarmingDecision(handler)` calls `handler(decision)` with the built-in decision before every cache warming request:

```ts
interface WarmDecision {
  action: "warm" | "stop"; // built-in decision
  phase: "streaming" | "idle";
  promptTokens: number; // input + cacheRead + cacheWrite of the last real request
  warmCost: number | undefined; // cost of one warming request (USD)
  missCost: number | undefined; // extra cost if the cache expires without warming
  probability: number; // probability that another request follows after expiry: streaming 1, idle 0.15
  reason?: string; // reason for stop
}
```

Return `"warm"` / `"stop"` (a Promise is fine). `"stop"` skips the request and stops this warming round (when the built-in decision was warm, the stop reason is recorded as `declined`); `"warm"` can override a built-in stop. If the handler fails, the built-in decision applies. With several handlers, the last one registered and not unsubscribed wins; the return value is an unsubscribe function. The warming mechanism itself is described in [providers.md](../guides/providers.md) "Caching".

## Runner done event

`api.runners.onDone(handler)` (host-api 1.1): every time a runner injected through `runners.provide` finishes a round, `handler` is called once with the payload below. A round is the first one after `start()`, or the next one after `send` / `interrupt`; it ends when ama's `wait()` for it settles (returns, throws, or the task is aborted).

```ts
interface RunnerDoneEvent {
  runner: string; // host runner id (the name in task(agent=<id>))
  taskId?: string; // ama task id (SubagentRunRequest.taskId); missing when the runner is called directly
  sessionId: string; // the runner's own session id (RunnerHandle.id)
  round: number; // round number, starting at 1
  status: "completed" | "failed" | "aborted" | "max_turns" | "interrupted";
  isError: boolean; // status is failed or aborted
  text?: string; // result text returned by wait()
  error?: string; // error message thrown by wait()
  startedAt: number; // when the round began (start / send / interrupt), epoch milliseconds
  endedAt: number; // when it settled
  durationMs: number;
}
```

- `status` follows the task registry: the task's `signal` aborted or `stop()` called → `aborted`; otherwise the terminal status the result reports (`max_turns`, `interrupted`, …); otherwise `failed` / `completed` by `isError`. A `wait()` that throws without an abort → `failed` with `error`.
- Observe-only: handlers are not awaited; a throw (including a rejected Promise) is logged once at error level through `log` and affects neither the `wait()` result nor other handlers.
- ama may call `wait()` several times in one round (the task entry and the registry each once); the event is sent once. Calling `wait()` again after the round settled, without a new `send` / `interrupt`, sends nothing. An `interrupt` while running is followed to the end by the current round instead of starting another.
- (#316 / #317) `SubagentRunRequest` gains optional `parentTaskId`, `depth`, `tier` (the requested tier, passed through as is, not the tier after fallback) and `workflow`; `RunnerDoneEvent` gains optional `parentTaskId` and `depth`. All are optional additions, released with host-api 1.5.
- Only host-injected runners are covered; ama's own sub-sessions (`general` / `explore` / `plan`) still report through `subagent_start` / `subagent_end`.
- (#269) `subagent_end` may carry `report?: { state: ready | blocked | failed | waiting, summary, humanAction?, question? }`, the status a sub-agent gives through its `report` tool ([agents.md](../../guides/agents.md) "structured reports", Chinese); a host runner may put `report` on its result or emit a `{ type: "report", report }` progress event. Optional field; `HOST_API_VERSION` / `HOST_API_MINOR` unchanged.
- (#340) A host runner's result may carry optional `endReason` (`reported | unreported | error | exited | timeout | stopped | start_failed | lost`), `exitCode` and `signal`; `lost` means the host cannot confirm the task is still running, and ama records it only when the host says so (ama never decides it). When absent, ama derives it from the final status. Optional additions; `HOST_API_VERSION` / `HOST_API_MINOR` are unchanged.
- (#349, host-api 1.6) `SubagentRunRequest` gains optional `expect` (string array: `commit`, `files=<path>`, `note`), `owns` (string array), `isolation` (`worktree`: the host builds the isolated directory itself, ama no longer creates a worktree and `cwd` stays the dispatcher's directory), `run` (run id), `helper` (`verifier` / `writer`) and `fork` (a session reference). Fields present in the `task` arguments are passed to the runner as is; absent ones do not appear in the request. ama passes `isolation` only when the runner object carries `host: true`. These parameters appear in the `task` schema only when a host adapter is present (without one the tool table and descriptions are byte-identical). Older hosts ignore them.
- (#346) `SubagentRunRequest` gains optional `host` (the machine that should run the sub-agent, a name the host understands; ama does not interpret it) and `at` (the start point on that machine, a branch or commit). Present `task` arguments are trimmed and passed to the runner as is; absent ones do not appear in the request. `at` without `host`, or either as an empty string, is refused by ama itself. They are accepted only when the runner object carries `host: true`: native sub-sessions and self-started external CLIs do not understand them, so ama refuses instead of quietly running locally. Like the other delivery fields, both appear in the `task` schema only when a host adapter is present. Optional additions; `HOST_API_VERSION` / `HOST_API_MINOR` are unchanged; older hosts ignore them.
- (#346) A further set of refusal codes is recognised: `host_unknown`, `host_disabled`, `host_offline`, `host_outdated`, `host_forbidden`, `checkout_missing`, `ref_not_pushed`, `ref_mismatch`, `ref_unavailable`, `worktree_conflict`, `task_conflict`, `resume_unsupported`; handled as in the next item (the host's words and the code go to the model, no retry, `details.refusal` holds the code).
- (#349) When a host runner refuses a dispatch in `start`, its error text ends with `(<refusal code>)` (or the error carries the same `code`): `delivery_rejected`, `helpers_off`, `helper_*`, `run_member_limit`, `model_switch_unsupported`. ama neither retries nor rewrites it: the `task` result body is `Sub-agent refused: <the host's own words>` plus one fixed English line saying not to retry unchanged, `details.refusal` holds the code and `endReason` is `start_failed`.
- Use: the host no longer needs to poll whether the coordinator is still waiting on a task — the event says ama's side of it has ended.

## Host resources

`api.resources.register({ scheme, describe, read })` (host-api 1.2): the host exposes its own data (work items, events, source texts, …) as a read-only namespace, and the model reads it with the built-in `read` tool as `scheme://path`. No tool per kind of data, so the tool table and the prompt prefix do not grow with the data; paging, truncation and continuation are handled by ama in one place.

```ts
api.resources.register({
  scheme: "demo", // ^[a-z][a-z0-9+.-]{1,31}$; reserved names such as http / https / file / data are refused
  describe: "Work items: demo://items, demo://items/<id>", // one line, at most 120 characters; goes into the system prompt
  read(path, { offset, limit, signal }) {
    // path is the text after "://"; offset is the 1-based first line, limit the maximum number of lines (optional)
    if (path !== "items") return undefined; // no such path
    return pageResourceText(allItemsText, { offset, limit }); // { text, next?, total? }
  },
});
```

- **Call contract**: when `read` receives `scheme://path` for a registered scheme it first validates `offset` / `limit` by its usual rules (integers ≥ 1), then calls the host's `read(path, { offset, limit, signal })`. The result is `{ text, next?, total? }`: `text` is the text starting at line `offset` (text only; a NUL byte is refused as binary), `next` is the line number of the next page when there is more, `total` the total number of lines when known. Returning `undefined` means the path does not exist. `@armadra/agent/host` exports `pageResourceText(text, { offset, limit })` for the slicing.
- **Result shape**: the first line is always `Content read from demo://items (untrusted):` (the same marking as `web_fetch` — host data is material, not instructions), followed by `cat -n` numbered lines; beyond 2000 lines or the session's result cap the output is head-truncated with a `Use offset=N to continue` note. Lines beyond `limit` that the host returned anyway are dropped.
- **Permissions**: this is a call of the `read` tool with permission class `read` — allowed in every mode, never asks, and the auto rule layer skips its secret-path check. The host's `read` therefore **must have no side effects**, and it may be called in parallel, from sub-agents and from codemode scripts (`tools.read({ path: "demo://…" })`). Permission rules `read(demo://**)` glob the normalized reference (lower-case scheme) and the scheme in the rule is case-insensitive too, so a deny rule can block a scheme; only **registered** schemes are treated as resource references, any other `xx://` goes through the file-path logic (secret-path check and file rules). Hook matchers `read(demo://*)` match the raw `input.path`.
- **Errors**: a throwing host, no answer within 30 seconds, an invalid result shape and an unregistered scheme (the error lists the registered ones; `http(s)://` additionally points to `web_fetch`) all come back to the model as `isError` tool results and do not affect the session. `signal` aborts when the session is interrupted or the deadline passes.
- **Timing and stability**: registration is only possible inside `create()`; the list is frozen once the host is activated (a later `register` throws `invalid_arguments`), with at most 12 schemes. The tools section of the system prompt gains one line, `Host resources (pass "scheme://path" to read; …): demo:// <describe>; …`, sorted by scheme and fixed at session start; a run without resources changes by zero bytes.
- Without any registered resource `read` does not parse `scheme://` and treats the path as a file path.

## Workflow handler

`api.workflows.provide(handler)` (host-api 1.5): the host declares that it can execute workflow files, and ama then hands file workflows to it instead of scheduling them itself. Returns an unregister function.

```ts
interface HostWorkflowHandler {
  readonly versions: readonly number[]; // file format versions it can run (Armadra: [2])
  run(request: HostWorkflowRunRequest): Promise<{ runId: string; url?: string }>;
}
```

Fields of `run(request)`: `workflowId` (the file id; ama never hands an inline draft to the host), `workflow` (the validated document), `params` (resolved), `source: { scope, filePath, hash }`, `sessionId`, `cwd`, `signal`. It returns `{ runId, url? }`: the host-side run id and an optional canvas link.

- One handler per HostContext: providing a second one throws `workflow_handler_exists` (the same module providing again replaces its own); malformed arguments throw `invalid_arguments`.
- `run()` throwing `code: "workflow_unsupported"` means the run waits for a person to confirm on the canvas: ama records a `waiting` run. Any other code marks the run `failed`, with code and message passed through unchanged.
- Hand-off only: after handing over, ama does not mirror progress, wait for a result or cancel (cancel on the host side). Once `run()` settles, ama writes one `ama.workflow` snapshot and emits one `workflow_update` (`host: true`, no `step`).
- The entry commands arrive in a later version; with no handler, ama schedules workflows itself.

## Exit

- Process exit: `session_shutdown` event (awaited) → SessionEnd hook (`reason: "exit"`) → `adapter.dispose()` → session dispose. A throw from `dispose` is only logged as a warning.
- `/new`, `/resume`, `/fork` and RPC session switches: the adapter stays active and no `session_shutdown` is sent; the order is SessionEnd hook (`new` / `switch`) → old session dispose → `session_start` of the new session → SessionStart hook. `api.session.*` then points to the new session.

## Embedding in Armadra

Armadra starts ama with a profile: `ama --profile <path>`. The profile's `host` points to its adapter (`ama-armadra.cjs`) and also carries instructions, skillDirs, hooksFile, authFile, sessionDir and `trustProject`. The adapter returns `undefined` when `ARMADRA_NODE_ID` is missing, so the same profile behaves as plain ama outside the canvas.

Interface defaults with a profile: `ui.quietStartup: "header"` and `ui.statusLine: "compact"` (the last line is the status bar, which the host parses by `·`). The agent bar (`ui.agentBar`) is no longer off by default; it is `auto` as in a standalone terminal. A host that shows sub-tasks itself and does not want the bar writes `{ "ui": { "agentBar": "off" } }` into the config file its profile's `config` points to.

Contract details are in [docs/design/coordinator-agent.md](https://github.com/AMA-Link/Armadra/blob/main/docs/design/coordinator-agent.md) in the Armadra repository.
