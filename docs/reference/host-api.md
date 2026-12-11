# 宿主适配器 API（@armadra/agent/host）

宿主适配器是一个本地 JS 模块，ama 启动时加载它并交给它一个 `HostApi`：它可以注册工具、追加系统提示、观察事件、回答审批、注入用户消息、在界面上显示通知与状态。Armadra 画布就是以宿主适配器的形式接入的（画布工具 `canvas_*` / `context_*` 都由适配器注册）。类型定义在 `src/host/types.ts`，从 `@armadra/agent/host` 导出，`HOST_API_VERSION = 1`、`HOST_API_MINOR = 6`（host-api 1.6，见「版本」）。设计依据见 [design.md](../design/design.md) §6.2、§6.3、§11.1 第 13 步。

## 模块形状

```js
// my-host.mjs
export const hostApi = 1;
export function create(api) {
  if (!api.env.MY_HOST_ENABLED) return undefined; // 不激活：ama 退化为普通独立模式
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

- 导出 `hostApi`（必须等于 `HOST_API_VERSION`）与 `create(api)`；也可以放在默认导出（ESM `export default { hostApi, create }` 或 CJS `module.exports = { hostApi, create }`）。
- `create` 返回 `HostAdapter`（`{ id: string, dispose?() }`，`id` 非空）激活；返回 `undefined` 表示本次不激活。可以是 async。
- `dispose()` 在退出时调用（`session_shutdown` 事件之后），幂等。

## 加载

- 来源：`--host <模块>` 或 profile 的 `host`（命令行优先）；相对路径按 cwd 解析。
- `.mjs` 用动态 `import()`；`.cjs` 用 `require`；`.js` 先 `require`，遇到 ESM（`ERR_REQUIRE_ESM` 等）再 `import()`。单文件发行版 `ama.cjs` 里同样能加载 ESM 适配器。
- 时机：启动序列第 13 步——配置、资源、模型与工具注册表就绪之后，组装会话之前。`create()` 里注册的工具与指令进入首个请求的系统提示与工具表，前缀从第一个请求起就稳定。
- 失败：

| 情形                                          | 退出码 |
| --------------------------------------------- | ------ |
| 文件不存在、加载抛错、缺 `hostApi` / `create` | 6      |
| `hostApi` 不等于 `HOST_API_VERSION`           | 78     |
| `create()` 抛错或 10 秒内未返回               | 6      |
| 返回的适配器缺 `id`                           | 6      |

## 版本

- **主版本** `HOST_API_VERSION`（`api.version`）：宿主导出的 `hostApi` 必须与它严格相等，只在破坏性变化（删改已有成员或语义）时递增，并要求 ama 破坏性版本升级（`pnpm release:check`）。
- **小版本** `HOST_API_MINOR`（`api.minor`）：只加不改的可选成员每加一批递增一次，旧宿主不受影响，不改主版本。旧运行时没有 `api.minor`，按 0 算。
- 宿主按成员是否存在做特性探测（如 `typeof api.runners?.onDone === "function"`），比按 `api.agent.version` 比较更可靠。

| 小版本 | ama 起始版本 | 新增                                                                                                                                                                                     |
| ------ | ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0      | —            | 现有全部成员（`cache?`、`runners?.provide` 等可选面同样要先判断）                                                                                                                        |
| 1      | 0.11.0       | `minor`、`runners?.onDone`（见「runner 完成事件」）                                                                                                                                      |
| 2      | 0.16.0       | `resources?.register` / `resources?.list`（见「宿主资源」）                                                                                                                              |
| 3      | 0.16.0       | `session_start.uncleanEnd`（`reason: "resume"` 时，#268）                                                                                                                                |
| 4      | 未发布       | `commands?.register` / `commands?.list`（见「斜杠命令」，#301）                                                                                                                          |
| 5      | 未发布       | `workflows?.provide`、`workflow_update` 事件（见「工作流处理器」，#318）                                                                                                                 |
| 6      | 未发布       | `agent_end` / `auto_retry_start` 的 `error_kind` 与 `status`；`SubagentRunRequest` 的 `expect` / `owns` / `isolation` / `run` / `helper` / `fork`（见「事件」「runner 完成事件」，#349） |

## HostApi

| 成员                                            | 说明                                                                                                                                                                                                                                                                          |
| ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `version`                                       | `HOST_API_VERSION`                                                                                                                                                                                                                                                            |
| `agent`                                         | `{ name: "ama", version }`                                                                                                                                                                                                                                                    |
| `env`                                           | 启动时环境变量的冻结副本                                                                                                                                                                                                                                                      |
| `mode`                                          | `interactive` / `line` / `print` / `rpc`                                                                                                                                                                                                                                      |
| `session.id()` / `file()` / `cwd()` / `model()` | 当前会话（换会话后跟随新会话）；`file()` 在首次请求落盘前为 `undefined`                                                                                                                                                                                                       |
| `tools.register(tool)`                          | 注册工具（形状见下）；名字须匹配 `^[a-z][a-z0-9_]{1,63}$`，同名已存在抛 `tool_exists`。建议加前缀（`canvas_*`）                                                                                                                                                               |
| `tools.disable(name)`                           | 隐藏内置工具（如 Armadra 禁用 `task`），系统提示的工具节随之不再列它                                                                                                                                                                                                          |
| `tools.list()`                                  | 当前全部工具名                                                                                                                                                                                                                                                                |
| `instructions.add(source)`                      | 追加到系统提示最后的 `host` 节；`{ kind: "file", path }` 或 `{ kind: "text", text, name? }`                                                                                                                                                                                   |
| `events.on(name, handler)`                      | 观察事件（下表），返回注销函数                                                                                                                                                                                                                                                |
| `approvals.setBroker(broker)`                   | 设置审批回答者（见「审批」）                                                                                                                                                                                                                                                  |
| `messages.sendUser(text, origin?)`              | 以 user 消息注入：空闲时开始一次运行（`"started"`），运行中按 steer 入队（`"queued"`）；`origin` 缺省 `"host"`，落盘在消息上，界面标 `↳ host`                                                                                                                                 |
| `ui.notify(message, level?)`                    | 交互 / line 模式进消息区；rpc 模式变成 `notification` 事件（stderr 另有一份）；print 模式写 stderr                                                                                                                                                                            |
| `ui.setStatus(key, text?)`                      | 状态栏的宿主项；`text` 为空或缺省则移除该键                                                                                                                                                                                                                                   |
| `log(level, message, detail?)`                  | 日志；`warn` / `error` 写 stderr                                                                                                                                                                                                                                              |
| `cache?.onWarmingDecision(handler)`             | 缓存保温的否决钩子（见「缓存保温」）；可选面，旧版本运行时没有它，用前判断 `api.cache !== undefined`                                                                                                                                                                          |
| `runners?.provide(runner)`                      | 注入子 Agent runner：`id` 即 `task(agent=<id>)` 的名字，`description` 进 task 工具描述；有宿主适配器时 ama 不自起外部 CLI，只认这里注入的；宿主适配器与本地扩展共用一张表，模块之间同 id 先到先得，后来者抛 `runner_exists`，同一模块再次提供替换自己的（#306）；返回注销函数 |
| `runners?.onDone(handler)`                      | 本模块提供的 runner 每轮结束时回调（见「runner 完成事件」），返回注销函数；host-api 1.1 起，用前判断 `typeof api.runners?.onDone === "function"`                                                                                                                              |
| `resources?.register(resource)`                 | 注册一个只读资源命名空间 `scheme://…`，内置 `read` 读它（见「宿主资源」）；只能在 `create()` 里调用；host-api 1.2 起，用前判断 `api.resources !== undefined`                                                                                                                  |
| `resources?.list()`                             | 已注册的 scheme，按名排序                                                                                                                                                                                                                                                     |
| `commands?.register(command)`                   | 注册斜杠命令（见「斜杠命令」）；宿主适配器与本地扩展都可用，返回注销函数；host-api 1.4 起，用前判断 `api.commands !== undefined`                                                                                                                                              |
| `workflows?.provide(handler)`                   | 提供工作流处理器（见「工作流处理器」），返回注销函数；一个 HostContext 只能有一个；host-api 1.5 起，用前判断 `api.workflows !== undefined`                                                                                                                                    |
| `commands?.list()`                              | 已注册的命令名（全部模块），按注册顺序                                                                                                                                                                                                                                        |
| `minor?`                                        | `HOST_API_MINOR`（见「版本」）；旧运行时缺省                                                                                                                                                                                                                                  |

`create()` 期间会话还没组装完：`session.*` 返回启动时确定的值，`sendUser` 会以 `busy` 拒绝——要在启动时发消息，等 `session_start` 事件之后再调用。

### 工具定义

```ts
interface ToolDefinition<I = unknown> {
  name: string;
  label?: string; // TUI 标题
  description: string;
  parameters: JsonSchema;
  permission: "read" | "write" | "execute"; // 权限管线的分类
  executionMode?: "sequential" | "parallel"; // 缺省 read 并行、其余串行
  annotations?: { readOnly?: boolean; destructive?: boolean; openWorld?: boolean };
  promptSnippet?: string; // 系统提示 tools 节一行
  promptGuidelines?: string[]; // 系统提示 rules 节
  execute(input: I, ctx: ToolContext): Promise<ToolResult>;
  renderCall?(input: I, width: number): string[];
  renderResult?(result: ToolResult, width: number, expanded: boolean): string[];
}
interface ToolResult {
  content: string | ContentBlock[];
  isError?: boolean;
  details?: unknown; // 落盘，不进上下文
  structured?: unknown; // codemode 脚本里 tools.<name>() 的返回值
  terminate?: boolean; // 整批结果都为 true 才提前结束本次运行
}
```

`ToolContext` 提供 `toolCallId`、`cwd`、`sessionId`、`sessionFile?`、`signal`、`depth`、`model?`、`thinkingLevel?`、`outputDir?`、`onUpdate(partial)`（运行中输出）、`readFiles` / `markRead`、`activeTools?`（会话活动集的只读快照，工具据此给可执行的提示）、`tools.executeTool(name, input)`（嵌套调用，受同一管线）、`session.appendCustom` / `lastCustom`（不进上下文的 custom 条目，见 [session-format.md](session-format.md)）、`spawnSubagent?`、`log`。

宿主工具与内置工具走同一条路径：schema 校验 → 命令式 Hook PreToolUse → 权限管线（按 `permission` 分类）→ 审批 → 执行 → PostToolUse。在 codemode 脚本里也能以 `tools.<name>()` 调用。

导出的 `ToolPermission` 类型多了 `"network"`（内置 `web_fetch` 用，按 execute 判定、plan 下询问，见 [permissions.md](../guides/permissions.md)「网络类」）；宿主经 `tools.register` 注册的工具仍只接受 `read` / `write` / `execute`，`HOST_API_VERSION` 不变。

## 斜杠命令

`api.commands.register({ name, description, args?, run(args, ctx) })`（host-api 1.4）：注册 `/名` 命令，返回注销函数。

```ts
interface HostCommand {
  name: string; // ^[a-z][a-z0-9-]{0,63}$，不带斜杠
  description: string; // /help 与补全里显示
  args?: string; // 参数占位，如 "[day]"
  run(args: string, ctx: HostCommandContext): HostCommandResult | Promise<HostCommandResult>;
}
interface HostCommandContext {
  mode: "interactive" | "line" | "print" | "rpc";
  session: { id(): string; cwd(): string };
}
type HostCommandResult =
  { kind: "handled"; message?: string } | { kind: "prompt"; text: string } | undefined;
```

- 与内置命令、别名（`quit`、`q`、`?`）、交互界面命令（`tree`、`permissions`）或已注册的命令同名时 `register` 抛错（`command_exists`）；名字格式、`description`、`run` 不合法抛 `invalid_arguments`。
- 分派在内置命令之后、提示模板之前；`args` 是命令名之后的整段文本（已去首尾空白）。
- `handled` 的 `message` 显示给用户（交互 / line 进消息区，RPC 为 `notification` 事件），不进对话；`prompt` 把 `text` 改发为用户提示；返回 `undefined` 等同 `{ kind: "handled" }`；其它形状或 `text` 为空抛错，按命令错误显示。
- 交互、line、RPC 三种模式分派；`-p` 与 ACP 不分派斜杠命令。`/help`、补全与 RPC `get_commands`（`source: "extension"`）列出。
- 宿主适配器与本地扩展共用一张表，命令名全局唯一。

## 事件

`events.on` 的处理器只观察：抛错只记日志，不影响运行；处理器依次调用并等待，`session_shutdown` 被 await（退出前可以做清理）。

| 事件                                                              | 载荷                                                                                                                                                                                                                                                                                             | 来源                                                                                         |
| ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- |
| `session_start`                                                   | `sessionId`、`sessionFile?`、`cwd`、`reason: startup \| resume \| new \| fork`、`uncleanEnd?`（host-api 1.3：只在 `reason: "resume"` 时出现，上一轮没有正常结束——悬空的工具调用、非人为的 `aborted`、回合没结束；判定只看会话文件，见 [session-format.md](session-format.md)「异常结束的判定」） | 启动与换会话                                                                                 |
| `before_agent_start`                                              | `prompt`                                                                                                                                                                                                                                                                                         | 用户提示展开后、运行开始前                                                                   |
| `agent_start` / `turn_start` / `turn_end` / `agent_before_settle` | `{}`                                                                                                                                                                                                                                                                                             | 运行与回合                                                                                   |
| `agent_end`                                                       | `stopReason`、`willRetry`、`error_kind?`、`status?`（host-api 1.6：`stopReason` 为 `error` 时失败的结构化类别 `quota \| rate_limited \| auth` 与 HTTP 状态，判不出时缺省，宿主退回文本）                                                                                                         |                                                                                              |
| `auto_retry_start`                                                | `attempt`、`maxAttempts`、`delayMs`、`error_kind?`、`status?`（host-api 1.6，不带错误原文；类别与状态同 `agent_end`）                                                                                                                                                                            | 会话层要重试失败的请求                                                                       |
| `agent_settled`                                                   | `warning?`                                                                                                                                                                                                                                                                                       | 运行彻底结束                                                                                 |
| `tool_call`                                                       | `toolCallId`、`toolName`、`input`                                                                                                                                                                                                                                                                | 工具开始执行（已通过权限）                                                                   |
| `tool_result`                                                     | `toolCallId`、`toolName`、`isError`                                                                                                                                                                                                                                                              | 工具执行结束                                                                                 |
| `tool_approval_requested`                                         | `requestId`、`toolName`                                                                                                                                                                                                                                                                          | 需要审批                                                                                     |
| `tool_approval_resolved`                                          | `requestId`、`decision`                                                                                                                                                                                                                                                                          | 审批结论                                                                                     |
| `session_compact`                                                 | `tokensBefore`                                                                                                                                                                                                                                                                                   | 压缩成功                                                                                     |
| `model_select`                                                    | `model: { provider, id }`                                                                                                                                                                                                                                                                        | 切换模型                                                                                     |
| `hook_executed`                                                   | `event`、`command`、`exitCode`、`durationMs`                                                                                                                                                                                                                                                     | 每条命令式 Hook 结束                                                                         |
| `cache_miss`                                                      | `missedTokens`、`missedCost?`、`reason`、`detail?`、`idleMs`                                                                                                                                                                                                                                     | 一次缓存未命中（含低于界面门槛的）                                                           |
| `context_pressure`                                                | `percent`、`threshold: 70 \| 90`、`remainingTokens?`、`estimatedTurnsLeft?`                                                                                                                                                                                                                      | 上下文占用跨过 70% / 90%                                                                     |
| `quota_update`                                                    | `provider`、`planType?`、`primary?`、`secondary?`（`{ usedPercent, resetsAt?, windowMinutes? }`）                                                                                                                                                                                                | ChatGPT 订阅配额更新（[W6-O]；配额耗尽另有错误码 `quota_exceeded`，登录失效 `auth_expired`） |
| `workflow_update`                                                 | `runId`、`workflowId`、`title`、`status: running \| waiting \| succeeded \| failed \| cancelled`、`host`（是否已交给宿主）、`step?`（步骤状态变化时带，形状见 [session-format.md](session-format.md) 的 `ama.workflow`）；host-api 1.5                                                           |
| `session_shutdown`                                                | `{}`                                                                                                                                                                                                                                                                                             | 退出前（之后跑 SessionEnd Hook、`dispose`）                                                  |

需要逐 token 的流式内容或完整事件流时用 RPC 或 SDK 的 `subscribe`，宿主事件是精简过的。

## 审批

`approvals.setBroker({ ask(request, signal) })`：工具调用需要确认时，审批链依次问**宿主 broker → UI（TUI 对话框 / RPC 客户端 / SDK 回调）→ 无人作答 deny**。

- `ask` 返回 `"allow"` / `"deny"` / `"allow_session"` 作答；返回 `undefined` 交给下一个回答者；抛错按 deny。
- `request`：`requestId`、`toolName`、`input`、`reason: "mode" | "dangerous" | "hook"`、`hookReason?`、`preview?`（执行前预览，见 [rpc.md](rpc.md)「审批」）、`context?`（`depth > 0` 表示来自 `task` 子 Agent；codemode 内层调用带 `parentToolCallId`）。
- 超时（缺省 10 分钟，`AMA_APPROVAL_TIMEOUT_MS`）或运行被中断时 `signal` abort，结论为 deny。审批串行，同一时刻只有一个请求在等。
- 时机：broker 每次审批时现取，可以在 `create()` 里设，也可以之后任何时候设或替换；同一个模块里最后一次 `setBroker` 生效。有多个模块（宿主适配器 + [本地扩展](../guides/extensions.md)）时只认第一个设置者，其余的调用被忽略并 warning。
- 宿主 broker 只决定「谁来回答 ask」，不能放宽 deny 规则、命令式 Hook 的 deny 与危险命令识别（[design.md](../design/design.md) §6.3）。

## 缓存保温

`api.cache.onWarmingDecision(handler)` 在每次缓存保温请求前以内置决策调用 `handler(decision)`：

```ts
interface WarmDecision {
  action: "warm" | "stop"; // 内置决策
  phase: "streaming" | "idle";
  promptTokens: number; // 上一次真实请求的 input + cacheRead + cacheWrite
  warmCost: number | undefined; // 一次保温的花费（美元）
  missCost: number | undefined; // 不保温而失效时多付的金额
  probability: number; // 失效后仍会再发请求的概率：streaming 1、idle 0.15
  reason?: string; // stop 的原因
}
```

返回 `"warm"` / `"stop"`（可以是 Promise）。返回 `"stop"` 即不发并停止本轮保温（内置决策本是 warm 时，停止原因记为 `declined`）；返回 `"warm"` 可以覆盖内置的 stop。处理器出错回落内置决策。注册多个时最后注册且未注销的那个生效；返回值是注销函数。保温机制本身见 [providers.md](../guides/providers.md)「缓存」。

## runner 完成事件

`api.runners.onDone(handler)`（host-api 1.1）：经 `runners.provide` 注入的 runner 每跑完一轮，以下面的载荷调用一次 `handler`。一轮 = `start()` 之后的第一轮，或 `send` / `interrupt` 之后的下一轮；以 ama 对该轮 `wait()` 的落定为准（返回、抛错、或任务被中断）。

```ts
interface RunnerDoneEvent {
  runner: string; // 宿主 runner 的 id（即 task(agent=<id>)）
  taskId?: string; // ama 的任务 id（SubagentRunRequest.taskId）；直接调用 runner 时缺省
  sessionId: string; // runner 自己的会话 id（RunnerHandle.id）
  round: number; // 第几轮，从 1 起
  status: "completed" | "failed" | "aborted" | "max_turns" | "interrupted";
  isError: boolean; // status 为 failed 或 aborted
  text?: string; // wait() 返回的结果文本
  error?: string; // wait() 抛出的错误信息
  startedAt: number; // 这一轮开始（start / send / interrupt 的时刻），epoch 毫秒
  endedAt: number; // 落定时刻
  durationMs: number;
}
```

- `status` 与任务注册表一致：任务的 `signal` 已 abort 或调过 `stop()` → `aborted`；否则取结果自报的终态（`max_turns` / `interrupted` 等）；再按 `isError` 分 `failed` / `completed`。`wait()` 抛错且未中断 → `failed`，带 `error`。
- 只观察：处理器不被 await，抛错（含 Promise 拒绝）只经 `log` 记一条 error，不影响 `wait()` 的结果与其它处理器。
- 同一轮里 ama 可能多次调用 `wait()`（任务入口与注册表各一次），事件只发一次；该轮落定后、没有新的 `send` / `interrupt` 时再调用 `wait()` 不再发。运行中的 `interrupt` 由当前这一轮跟到结束，不另起一轮。
- （#316 / #317）`SubagentRunRequest` 新增可选字段 `parentTaskId`、`depth`、`tier`（请求的档，原样透传，不是回落后的档）与 `workflow`；`RunnerDoneEvent` 新增可选 `parentTaskId`、`depth`。都是可选新增，随 host-api 1.5 一并发布。
- 只覆盖宿主注入的 runner；ama 自己的子会话（`general` / `explore` / `plan`）仍看 `subagent_start` / `subagent_end` 事件。
- （#269）`subagent_end` 可带 `report?: { state: ready | blocked | failed | waiting, summary, humanAction?, question? }`——子 Agent 用 `report` 工具自报的状态（[agents.md](../guides/agents.md)「结构化报告」）；宿主 runner 可在结果里带 `report`，或发 `{ type: "report", report }` 进度事件。可选字段，`HOST_API_VERSION` / `HOST_API_MINOR` 不变。
- （#340）宿主 runner 的结果可带可选的 `endReason`（`reported | unreported | error | exited | timeout | stopped | start_failed | lost`）、`exitCode` 与 `signal`；`lost` 表示宿主无法确认任务是否仍在运行，只有宿主这样写 ama 才会这样记（ama 不自行判定）。没给时由 ama 按终态推出。可选新增，`HOST_API_VERSION` / `HOST_API_MINOR` 不变。
- （#349，host-api 1.6）`SubagentRunRequest` 新增可选 `expect`（字符串数组：`commit`、`files=<路径>`、`note`）、`owns`（字符串数组）、`isolation`（`worktree`；宿主自己建隔离目录，ama 不再建 worktree，`cwd` 保持派发者的目录）、`run`（运行 id）、`helper`（`verifier` / `writer`）、`fork`（会话引用）。`task` 的参数里有就原样交给 runner、没有就不出现在请求里；runner 对象带 `host: true` 时 ama 才传 `isolation`。这几个参数只在有宿主适配器时出现在 `task` 的 schema 里（没有宿主时工具表与描述逐字节不变）。旧宿主不认识就忽略。
- （#346）`SubagentRunRequest` 新增可选 `host`（执行这个子 Agent 的机器名，宿主认的名字，ama 不解释）与 `at`（在该机器上的起点，分支或提交）。`task` 的参数里有就去掉首尾空白后原样交给 runner，没有就不出现在请求里；`at` 没有 `host`、两者为空字符串，ama 直接拒绝。只有 runner 对象带 `host: true` 时才接受：原生子会话与自起的外部 CLI 不认，ama 拒绝而不是悄悄在本机跑。两个参数与其它交付字段一样只在有宿主适配器时出现在 `task` 的 schema 里。可选新增，`HOST_API_VERSION` / `HOST_API_MINOR` 不变；旧宿主不认识就忽略。
- （#346）拒绝码再认一组：`host_unknown`、`host_disabled`、`host_offline`、`host_outdated`、`host_forbidden`、`checkout_missing`、`ref_not_pushed`、`ref_mismatch`、`ref_unavailable`、`worktree_conflict`、`task_conflict`、`resume_unsupported`，处理同上一条（原话与码交给模型，不重试，`details.refusal` 带码）。
- （#349）宿主 runner 在 `start` 里拒绝一次派发时，错误文本以 `(<拒绝码>)` 结尾（或错误带同名 `code`）：`delivery_rejected`、`helpers_off`、`helper_*`、`run_member_limit`、`model_switch_unsupported`。ama 不重试、不改写：`task` 的结果正文是 `Sub-agent refused: <宿主原话>` 加一行固定英文说明不要原样重试，`details.refusal` 是拒绝码，`endReason` 记 `start_failed`。
- 用途：宿主不必轮询「协调者是否还在等这个任务」——收到事件即知道 ama 这一侧的任务结束了。

## 宿主资源

`api.resources.register({ scheme, describe, read })`（host-api 1.2）：宿主把自己的数据（工作项、事件、来源原文……）暴露成一个只读命名空间，模型用内置 `read` 以 `scheme://path` 读取——不用为每种数据注册一个工具，工具表与前缀不随数据种类增长，分页、截断、续读都由 ama 统一处理。

```ts
api.resources.register({
  scheme: "demo", // ^[a-z][a-z0-9+.-]{1,31}$；http / https / file / data 等保留字不可用
  describe: "Work items: demo://items, demo://items/<id>", // 单行 ≤ 120 字符，进系统提示
  read(path, { offset, limit, signal }) {
    // path 是 "://" 之后的原文；offset 是 1 起的首行，limit 是最多行数（可缺省）
    if (path !== "items") return undefined; // 没有这个路径
    return pageResourceText(allItemsText, { offset, limit }); // { text, next?, total? }
  },
});
```

- **调用口径**：`read` 收到 `scheme://path` 且该 scheme 已注册时，先按 `read` 的规则校验 `offset` / `limit`（整数 ≥ 1），再调宿主 `read(path, { offset, limit, signal })`。返回 `{ text, next?, total? }`：`text` 是从第 `offset` 行起的文本（只收文本，含 NUL 按二进制拒绝）；`next` 是还有更多时下一页的行号；`total` 是总行数（已知时）。返回 `undefined` 表示没有这个路径。`@armadra/agent/host` 导出 `pageResourceText(text, { offset, limit })` 做这个切分。
- **结果形状**：首行固定 `Content read from demo://items (untrusted):`（与 `web_fetch` 同一套标注——宿主数据按资料对待，不是指令），随后 `cat -n` 编号的行；超过 2000 行或会话结果上限时头截断，并提示 `Use offset=N to continue`。宿主多给的行按 `limit` 丢弃。
- **权限**：这是 `read` 工具的一次调用，权限类 `read`——所有模式放行，从不询问，auto 规则层不对它做机密路径检查。因此宿主的 `read` **必须没有副作用**，并且可能被并行、子 Agent 与 codemode 脚本（`tools.read({ path: "demo://…" })`）调用。权限规则 `read(demo://**)` 对规范化后的引用（scheme 小写）做 glob，规则里的 scheme 也不分大小写，可以用 deny 规则挡住某个 scheme；只有**已注册**的 scheme 才按资源引用处理，其它 `xx://` 一律按文件路径走机密路径检查与文件规则。Hook matcher `read(demo://*)` 对 `input.path` 原文匹配。
- **出错**：宿主抛错、超过 30 秒未返回、返回形状不对、未注册的 scheme（错误里列出已注册的；`http(s)://` 另提示用 `web_fetch`）都以 `isError` 的工具结果回给模型，不影响会话。`signal` 在会话中断或超时时 abort。
- **时机与稳定性**：只能在 `create()` 里注册，宿主激活后列表冻结（再注册抛 `invalid_arguments`）；最多 12 个 scheme。系统提示工具节多一行 `Host resources (pass "scheme://path" to read; …): demo:// <describe>; …`，按 scheme 排序，会话开始时固定；没有注册资源的运行零字节变化。
- 没有注册任何资源时，`read` 不解析 `scheme://`，仍按文件路径处理。

## 工作流处理器

`api.workflows.provide(handler)`（host-api 1.5）：宿主声明自己能执行工作流文件，之后 ama 把文件工作流交给它而不是自己调度。返回注销函数。

```ts
interface HostWorkflowHandler {
  readonly versions: readonly number[]; // 能执行的文件格式版本（Armadra：[2]）
  run(request: HostWorkflowRunRequest): Promise<{ runId: string; url?: string }>;
}
```

`run(request)` 的字段：`workflowId`（文件 id；ama 不把内联草案交给宿主）、`workflow`（已校验的文档）、`params`（已解析的参数）、
`source: { scope, filePath, hash }`、`sessionId`、`cwd`、`signal`。返回 `{ runId, url? }`：宿主侧的运行 id 与可选的画布链接。

- 一个 HostContext 只能提供一个处理器：重复提供抛 `workflow_handler_exists`（同一模块再次提供替换自己的）；参数不合格抛 `invalid_arguments`。
- `run()` 抛 `code: "workflow_unsupported"` 表示这次要等人在画布上确认：ama 记一条 `waiting` 的运行；抛其它 code 则运行记为 `failed`，code 与 message 原样透传。
- 只交出并起跑：交出后 ama 不镜像进度、不等结果、也不能取消（要取消在宿主侧）。`run()` 落定后 ama 记一条 `ama.workflow` 快照
  并发一条 `workflow_update`（`host: true`，没有 `step`）。
- 入口命令在后续版本提供；没有处理器时，工作流由 ama 自己调度。

## 退出

- 进程退出：`session_shutdown` 事件（await）→ SessionEnd Hook（`reason: "exit"`）→ `adapter.dispose()` → 会话 dispose。`dispose` 抛错只记 warning。
- `/new`、`/resume`、`/fork` 与 RPC 换会话：适配器保持激活，不发 `session_shutdown`；顺序是 SessionEnd Hook（`new` / `switch`）→ 旧会话 dispose → 新会话的 `session_start` → SessionStart Hook。`api.session.*` 随之指向新会话。

## 嵌入 Armadra

Armadra 用 profile 启动 ama：`ama --profile <path>`，profile 的 `host` 指向它的适配器（`ama-armadra.cjs`），另带 instructions、skillDirs、hooksFile、authFile、sessionDir、`trustProject`。适配器在 `ARMADRA_NODE_ID` 缺失时返回 `undefined`，同一个 profile 在画布外退化为普通 ama。

有 profile 时的界面缺省：`ui.quietStartup: "header"`、`ui.statusLine: "compact"`（最后一行是状态栏，宿主按 `·` 解析）。Agent 栏（`ui.agentBar`）不再缺省关闭，与独立终端一样是 `auto`；宿主自己展示子任务、不要栏时在 profile 的 `config` 指向的配置文件里写 `{ "ui": { "agentBar": "off" } }`。

契约细节见 Armadra 仓库 [docs/design/coordinator-agent.md](https://github.com/AMA-Link/Armadra/blob/main/docs/design/coordinator-agent.md)。
