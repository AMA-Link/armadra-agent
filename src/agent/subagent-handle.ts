/**
 * 子 Agent 任务的句柄获取（从 subagent-registry.ts 拆出，保持 ≤ 600 行）。[W5-G]
 *
 * 续聊时复用保留的句柄（视图里发的消息走 `message(…, "send")`），否则按 runner 类型启动：ama 子会话
 * （session-subagent.ts 的工厂）或外部 / 宿主 runner；启动后记下会话引用并发 `subagent_start`。
 */

import { markStartFailed } from "../agents/end-reason.js";
import type { SubagentRequest } from "../tools/types.js";
import type { AgentDefinition } from "../agents/types.js";
import type { TierName } from "../agents/tier-ladder.js";
import type { SubagentRunRequest, SubagentRunner } from "../tools/types.js";
import {
  applyRunnerEvent,
  startEvent,
  type AmaRunnerSpec,
  type ProgressSink,
  type TaskHandle,
  type TaskRecord,
} from "../agents/task-record.js";
import type { PermissionMode } from "../permissions/types.js";
import type { SessionEvent } from "./types.js";

export interface HandleContext {
  runners(agent: AgentDefinition): SubagentRunner | undefined;
  /** 父会话的权限模式（子会话继承）。 */
  mode: PermissionMode;
  /** 句柄 LRU：复用时标记为最近使用。 */
  touch(taskId: string): void;
  emit(event: SessionEvent): void;
  sink(): ProgressSink;
}

export async function startHandle(
  record: TaskRecord,
  request: SubagentRequest,
  ama: (spec: AmaRunnerSpec) => SubagentRunner,
  signal: AbortSignal,
  ctx: HandleContext,
): Promise<TaskHandle> {
  const live = record.handle;
  const direct = record.directNext === true;
  delete record.directNext;
  if (live !== undefined) {
    ctx.touch(record.info.taskId);
    ctx.emit(startEvent(record, live));
    if (direct && live.message !== undefined) await live.message(request.prompt, "send");
    else await live.send(request.prompt);
    return live;
  }
  const ref = record.info.sessionRef;
  const runner =
    record.agent.runner === "ama"
      ? ama({
          taskId: record.info.taskId,
          agent: record.agent,
          request,
          ...(record.modelRef === undefined ? {} : { modelRef: record.modelRef }),
          cwd: record.cwd,
          ...(ref?.sessionFile === undefined ? {} : { resumeFile: ref.sessionFile }),
          isolated: record.worktree !== undefined,
          ...(direct ? { origin: "direct" } : {}),
        })
      : ctx.runners(record.agent);
  if (runner === undefined) throw new Error(`runner ${record.agent.runner} is not available`);
  const { parentTaskId, workflow } = record.info;
  // 请求的档（不是解析结果）：请求显式给的，否则 Agent 定义里的
  const tier: TierName | undefined = request.tier ?? record.agent.tier;
  const handle: TaskHandle = await runner
    .start({
      prompt: request.prompt,
      cwd: record.cwd,
      mode: ctx.mode,
      ...(record.modelRef === undefined ? {} : { model: record.modelRef }),
      ...(ref !== undefined && record.agent.runner !== "ama" ? { resume: ref.sessionId } : {}),
      ...(request.budgetUsd === undefined ? {} : { budgetUsd: request.budgetUsd }),
      taskId: record.info.taskId,
      ...(parentTaskId === undefined ? {} : { parentTaskId }),
      depth: record.info.depth ?? 1,
      ...(tier === undefined ? {} : { tier }),
      ...(workflow === undefined ? {} : { workflow }),
      ...deliveryFields(record, request, ref !== undefined, runner),
      signal,
      onEvent: (event) => applyRunnerEvent(record, event, ctx.sink()),
    })
    .catch((error: unknown) => {
      throw markStartFailed(error); // [#340] 没起来与回合里出错分开
    });
  record.handle = handle;
  record.info.sessionRef = {
    runner: record.agent.runner,
    sessionId: handle.id,
    ...(handle.sessionFile === undefined ? {} : { sessionFile: handle.sessionFile }),
  };
  ctx.emit(startEvent(record, handle));
  return handle;
}

/**
 * [#349] 交付要求、归属、运行 id、帮手与分叉：请求里有才传，没有不出现在 runner 请求里（旧宿主的形状不变）。
 * `isolation: "worktree"` 只对宿主 runner 传、且只在首跑（续聊沿用原目录）：宿主自己建隔离目录。
 */
function deliveryFields(
  record: TaskRecord,
  request: SubagentRequest,
  resumed: boolean,
  runner: SubagentRunner,
): Partial<SubagentRunRequest> {
  const out: Partial<SubagentRunRequest> = {};
  if (request.expect !== undefined) out.expect = request.expect;
  if (request.owns !== undefined) out.owns = request.owns;
  if (request.run !== undefined) out.run = request.run;
  if (request.helper !== undefined) out.helper = request.helper;
  if (request.fork !== undefined) out.fork = request.fork;
  if (request.host !== undefined) out.host = request.host; // [#346]
  if (request.at !== undefined) out.at = request.at;
  if (runner.host === true && !resumed && record.isolation === "worktree")
    out.isolation = "worktree";
  return out;
}
