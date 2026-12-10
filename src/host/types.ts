/**
 * 宿主适配器契约（设计 §6.2，`@armadra/agent/host`）。[B0] 契约文件，实现归 B5。
 *
 * 补全与偏差：
 * - `InstructionSource` 设计未展开，按 v1 §8.5 补全为 file / text 两种。
 * - `ApprovalBroker / ApprovalRequest / ApprovalDecision` 定义在 permissions/types.ts，此处再导出。
 * - `HostMode` 抽成具名类型；`AgentEvents` 中空载荷用 `Record<string, never>` 表示
 *   （设计写 `{}`，在 strict 下 `{}` 意为「任意非空值」，语义不对）。
 * - `HostAdapterHandle` 是 Runtime 持有的已激活适配器（loader.ts 产出）。
 * - （W3-C0）第三波 §1.10 / §1.7：`AgentEvents` 加 `cache_miss`、`context_pressure`；
 *   `HostApi.cache.onWarmingDecision` 为可选面（HOST_API_VERSION 不变，旧宿主不受影响），
 *   多个处理器时最后注册的生效。
 * - （W5-C0）第五波 §5.5 / §6.5 / §7.5：可选面 `HostApi.runners`（宿主注入的子 Agent runner，
 *   以 `task(agent=…)` 入口出现；有宿主时内置外部 runner 一律不可用，实现归 W5-E / W5-G）；
 *   `AgentEvents` 加 `subagent_start / subagent_end / plan_proposed / plan_resolved`。
 *   HOST_API_VERSION 不变。
 * - （#226）host-api 1.1：可选面 `HostApi.runners.onDone`（宿主 runner 每轮结束的 {@link RunnerDoneEvent}）
 *   与 `HostApi.minor`。主版本 `HOST_API_VERSION` 要求宿主严格相等，只在破坏性变化时改；只加不改的
 *   增量递增 {@link HOST_API_MINOR}，宿主按成员是否存在做特性探测。
 * - （#270）host-api 1.2：可选面 `HostApi.resources`（宿主资源命名空间，内置 `read` 读 `scheme://path`；
 *   类型在 tools/resource-ref.ts，此处再导出）。
 * - （#301）host-api 1.4：可选面 `HostApi.commands`（`register` 斜杠命令，宿主适配器与本地扩展都可用）。
 *   只加不改，主版本不变。
 * - （#268）host-api 1.3：`session_start` 在 `reason: "resume"` 时带 `uncleanEnd`（上一轮没有正常结束，
 *   判定见 session/unclean-end.ts）。只加不改，主版本不变。
 * - （#349）host-api 1.6：`agent_end` 带 `error_kind`（`quota` / `rate_limited` / `auth`）与 `status`；新事件
 *   `auto_retry_start`（同两个字段，不带错误原文）；`SubagentRunRequest` 加可选 `expect / owns / isolation /
 *   run / helper / fork`；宿主 runner 的拒绝码原样交给模型（agents/refusal.ts）。只加不改，主版本不变。
 */

import type { CacheMiss, WarmingDecisionHandler } from "../ai/cache/types.js";
import type { ErrorKind } from "../agent/error-kind.js";
import type { HookEvent } from "../hooks/types.js";
import type { ApprovalBroker, ApprovalDecision } from "../permissions/types.js";
import type { SubagentRunner, SubagentStatus, ToolDefinition } from "../tools/types.js";
import type { HostResource } from "../tools/resource-ref.js";
import type { QuotaUpdateEvent } from "../agent/types-w6.js";
import type {
  PlanProposedEvent,
  PlanResolvedEvent,
  SubagentEndEvent,
  SubagentStartEvent,
  WorkflowUpdateEvent,
} from "../agent/types-w5.js";
import type {
  HostWorkflowHandler,
  HostWorkflowRunRequest,
  HostWorkflowStarted,
  WorkflowUpdate,
} from "../workflows/run-types.js";
import type { WorkflowDocument } from "../workflows/types.js";

export type {
  ActionPreview,
  ActionPreviewTarget,
  ApprovalBroker,
  ApprovalDecision,
  ApprovalReason,
  ApprovalRequest,
  ApprovalRequestContext,
} from "../permissions/types.js";
export type {
  RunnerHandle,
  SubagentEvent,
  SubagentRunRequest,
  SubagentRunner,
  ToolAnnotations,
  ToolContext,
  ToolDefinition,
  ToolExecutionMode,
  ToolPermission,
  ToolResult,
} from "../tools/types.js";
export type { JsonSchema } from "../ai/types.js";
export type {
  HostResource,
  HostResourceContent,
  HostResourceReadOptions,
} from "../tools/resource-ref.js";
export type { CacheMiss, WarmDecision, WarmingDecisionHandler } from "../ai/cache/types.js";

export const HOST_API_VERSION = 1 as const;
export type HostApiVersion = typeof HOST_API_VERSION;
/**
 * host-api 小版本：只加不改的可选面每加一批递增（1 = `runners.onDone`，2 = `resources`，3 = `session_start.uncleanEnd`，4 = `commands`，5 = `workflows`、`workflow_update` 与任务树字段，6 = `agent_end` / `auto_retry_start` 的 `error_kind` 与 `status`、`SubagentRunRequest` 的 `expect / owns / isolation / run / helper / fork`）；
 * 旧运行时没有 `api.minor`，按 0 算。
 */
export const HOST_API_MINOR = 6 as const;

export type HostMode = "interactive" | "line" | "print" | "rpc";

export type InstructionSource =
  { kind: "file"; path: string } | { kind: "text"; text: string; name?: string };

export interface HostModule {
  readonly hostApi: HostApiVersion;
  create(api: HostApi): HostAdapter | undefined | Promise<HostAdapter | undefined>;
}

export interface HostAdapter {
  readonly id: string;
  /** session_shutdown 后调用，幂等。 */
  dispose?(): void | Promise<void>;
}

type Empty = Record<string, never>;

export interface AgentEvents {
  session_start: {
    sessionId: string;
    sessionFile?: string;
    cwd: string;
    reason: "startup" | "resume" | "new" | "fork";
    /** [#268] 只在 `reason: "resume"` 时出现：上一轮没有正常结束（host-api 1.3）。 */
    uncleanEnd?: boolean;
  };
  before_agent_start: { prompt: string };
  agent_start: Empty;
  turn_start: Empty;
  turn_end: Empty;
  tool_call: { toolCallId: string; toolName: string; input: unknown };
  tool_result: { toolCallId: string; toolName: string; isError: boolean };
  /**
   * `error_kind` / `status`（host-api 1.6）：`stopReason` 为 `error` 时，失败的结构化类别（额度 / 限流 / 认证）
   * 与 HTTP 状态；判不出时缺省，宿主退回文本。
   */
  agent_end: {
    stopReason: string;
    willRetry: boolean;
    error_kind?: ErrorKind;
    status?: number;
  };
  /** [#349] 会话层要重试一次失败的请求（host-api 1.6）；`error_kind` / `status` 同 `agent_end`。 */
  auto_retry_start: {
    attempt: number;
    maxAttempts: number;
    delayMs: number;
    error_kind?: ErrorKind;
    status?: number;
  };
  agent_before_settle: Empty;
  agent_settled: { warning?: string };
  session_compact: { tokensBefore: number };
  model_select: { model: { id: string; provider: string } };
  tool_approval_requested: { requestId: string; toolName: string };
  tool_approval_resolved: { requestId: string; decision: ApprovalDecision };
  hook_executed: { event: HookEvent; command: string; exitCode: number | null; durationMs: number };
  session_shutdown: Empty;
  /** [W3-C0] 一次缓存未命中（重计费 token / 金额与原因）。 */
  cache_miss: CacheMiss;
  /** [W3-C0] 上下文占用跨越 70% / 90%。 */
  context_pressure: {
    percent: number;
    threshold: 70 | 90;
    remainingTokens?: number;
    estimatedTurnsLeft?: number;
  };
  /** [W5-C0] 子 Agent 任务开始 / 结束（含宿主 runner 与外部 Agent）。 */
  subagent_start: Omit<SubagentStartEvent, "type">;
  subagent_end: Omit<SubagentEndEvent, "type">;
  /** [W5-C0] 计划提出 / 审批结果。 */
  plan_proposed: Omit<PlanProposedEvent, "type">;
  plan_resolved: Omit<PlanResolvedEvent, "type">;
  /** [W6-O] ChatGPT 订阅配额更新（docs/history/wave6-plan.md §4.5）。 */
  quota_update: Omit<QuotaUpdateEvent, "type">;
  /** [#318] 工作流运行 / 步骤状态变化（host-api 1.5）。 */
  workflow_update: Omit<WorkflowUpdateEvent, "type">;
}

/** [#301] `commands.register` 的命令：`name` 不带斜杠，`^[a-z][a-z0-9-]{0,63}$`。 */
export interface HostCommand {
  readonly name: string;
  readonly description: string;
  /** 参数占位（`/help`、补全里显示），如 `"[topic]"`。 */
  readonly args?: string;
  run(args: string, ctx: HostCommandContext): HostCommandResult | Promise<HostCommandResult>;
}

/** [#301] 传给命令 `run` 的上下文（刻意很小；要更多能力用注册时拿到的 `api`）。 */
export interface HostCommandContext {
  readonly mode: HostMode;
  readonly session: { id(): string; cwd(): string };
}

/**
 * [#301] 命令结果：`handled` 把 `message` 显示给用户（不进对话）；`prompt` 改发 `text` 作为用户提示。
 * 返回 `undefined` 等同 `{ kind: "handled" }`；其它形状按错误处理。
 */
export type HostCommandResult =
  { kind: "handled"; message?: string } | { kind: "prompt"; text: string } | undefined;

/** [W5-C0] 宿主注入的 runner：`id` 即 `task(agent=<id>)` 的名字，`description` 进 task 工具描述。 */
export type HostRunner = SubagentRunner & { readonly description: string };

/**
 * [#226] 宿主 runner 的一轮结束（`runners.onDone`）：`start()` 之后第一轮、每次续聊（`send` / `interrupt`）
 * 之后的下一轮各一次。`wait()` 返回时带 `text`，抛错时带 `error`；中断（任务的 signal abort 或 `stop()`）
 * 时 `status` 为 `aborted`。时间都是 epoch 毫秒。
 */
export interface RunnerDoneEvent {
  /** 宿主 runner 的 id（即 `task(agent=<id>)`）。 */
  runner: string;
  /** [#317] 父任务 id 与深度（直接子任务 = 1）；根层缺省。 */
  parentTaskId?: string;
  depth?: number;
  /** ama 的任务 id（`SubagentRunRequest.taskId`）；直接调用 runner 时缺省。 */
  taskId?: string;
  /** runner 自己的会话 id（`RunnerHandle.id`）。 */
  sessionId: string;
  /** 第几轮，从 1 起。 */
  round: number;
  status: SubagentStatus;
  isError: boolean;
  /** `wait()` 返回的结果文本。 */
  text?: string;
  /** `wait()` 抛出的错误信息。 */
  error?: string;
  startedAt: number;
  endedAt: number;
  durationMs: number;
}

export type {
  HostWorkflowHandler,
  HostWorkflowRunRequest,
  HostWorkflowStarted,
  WorkflowDocument,
  WorkflowUpdate,
};
export type { SubagentWorkflowRef } from "../tools/types.js";

export type AgentEventName = keyof AgentEvents;

export interface HostApi {
  readonly version: HostApiVersion;
  /** [#226] host-api 小版本（{@link HOST_API_MINOR}）；旧版本运行时没有它，按 0 算。 */
  readonly minor?: number;
  readonly agent: { readonly name: "ama"; readonly version: string };
  readonly env: Readonly<NodeJS.ProcessEnv>;
  readonly mode: HostMode;
  readonly session: {
    id(): string;
    file(): string | undefined;
    cwd(): string;
    model(): { provider: string; id: string } | undefined;
  };
  readonly tools: {
    /** 同名已存在则抛错。 */
    register(tool: ToolDefinition): void;
    /** 隐藏内置工具（如 task）。 */
    disable(name: string): void;
    list(): readonly string[];
  };
  /** 追加到系统提示 `host` 节（最后）。 */
  readonly instructions: { add(source: InstructionSource): void };
  readonly events: {
    on<E extends AgentEventName>(
      name: E,
      handler: (event: AgentEvents[E]) => void | Promise<void>,
    ): () => void;
  };
  readonly approvals: { setBroker(broker: ApprovalBroker): void };
  /** 以 user 消息注入（运行中按 steer 入队），origin 缺省 "host"。 */
  readonly messages: { sendUser(text: string, origin?: string): Promise<"started" | "queued"> };
  /** print / rpc 下 notify → stderr / 事件。 */
  readonly ui: {
    notify(message: string, level?: "info" | "warn" | "error"): void;
    setStatus(key: string, text?: string): void;
  };
  readonly log: (
    level: "debug" | "info" | "warn" | "error",
    message: string,
    detail?: unknown,
  ) => void;
  /**
   * [W3-C0] 缓存保温的否决钩子（第三波 §1.7）：每次保温前以内置决策调用，返回 `"stop"` 即不发；
   * 处理器出错回落内置决策。返回值用于注销。可选面：旧版本运行时没有它。
   */
  readonly cache?: {
    onWarmingDecision(handler: WarmingDecisionHandler): () => void;
  };
  /**
   * [W5-C0] 宿主注入的子 Agent runner（画布节点等，docs/history/wave5-plan.md §5.5）：注入后同名的内置
   * 外部 runner 被替换；返回值用于注销。可选面：旧版本运行时没有它（实现归 W5-E / W5-G）。
   */
  readonly runners?: {
    provide(runner: HostRunner): () => void;
    /**
     * [#226] 宿主 runner 每轮结束时调用（只观察：抛错只记日志，不影响 `wait()` 的结果）；返回值用于注销。
     * 可选面（host-api 1.1）：旧版本运行时没有它，用前判断 `typeof api.runners?.onDone === "function"`。
     */
    onDone?(handler: (event: RunnerDoneEvent) => void | Promise<void>): () => void;
  };
  /**
   * [#301] 斜杠命令（host-api 1.4）：在内置命令之后、提示模板之前分派；与内置命令（含别名）或已注册的命令
   * 同名则抛错；返回值用于注销。`/help`、补全与 RPC `get_commands`（`source: "extension"`）都列出。
   * 可选面：旧版本运行时没有它，用前判断 `api.commands !== undefined`。
   */
  readonly commands?: {
    register(command: HostCommand): () => void;
    /** 已注册的命令名（全部模块），按注册顺序。 */
    list(): readonly string[];
  };
  /**
   * [#318] 宿主执行工作流（host-api 1.5，只交出并起跑）；返回值用于注销，已有提供者时抛
   * `workflow_handler_exists`。可选面：旧版本运行时没有它，用前判断 `api.workflows !== undefined`。
   */
  readonly workflows?: { provide(handler: HostWorkflowHandler): () => void };
  /**
   * [#270] 宿主资源命名空间（host-api 1.2）：注册后内置 `read` 认 `<scheme>://<path>`，按 `read` 的分页与
   * 截断规则返回宿主给的文本（首行标注不可信），权限类 read、从不询问；系统提示工具节多一行列出全部
   * scheme 与 `describe`。只能在 `create()` 里注册（会话开始后列表固定，再注册抛错）。
   * 可选面：旧版本运行时没有它，用前判断 `api.resources !== undefined`。
   */
  readonly resources?: {
    register(resource: HostResource): void;
    /** 已注册的 scheme，按名排序。 */
    list(): readonly string[];
  };
}

/** Runtime 持有的已激活适配器。 */
export interface HostAdapterHandle {
  readonly adapter: HostAdapter;
  readonly api: HostApi;
  /** 模块来源（路径或 "sdk"）。 */
  readonly source: string;
  /** 宿主 setStatus 的当前值（状态栏显示）。 */
  status(): ReadonlyMap<string, string>;
}
