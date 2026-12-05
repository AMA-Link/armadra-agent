/**
 * 子任务结束原因分类与熔断（#340）。
 *
 * - `endReason` 把「status / stopReason」分不清的几种结局拆开：有报告、正常结束没报告、模型出错、外部进程
 *   退出（带退出码 / 信号）、超时、被停止、启动失败、宿主 runner 失联。runner 给了就用 runner 的（外部进程退出、
 *   宿主的 `lost`），没给就由注册表收尾时按 status / stopReason / report 推出（{@link classifyEnd}）。
 * - `<task-notification>` 的 `ended` 属性与 `error` / `exited` / `lost` 的正文前固定英文说明
 *   在 agents/result.ts；本文件放文案与分类。宿主 runner 没有「已确认失联」的信号时不编造 `lost`，只有宿主自己在
 *   结果里写 `endReason: "lost"` 才会出现。
 * - 熔断：同一 taskId 连续 {@link STREAK_LIMIT} 次以 `error` / `exited` / `start_failed` 结束后，再续聊
 *   （`task` 带 taskId、`task_ctl send`）被拒；任一次别的结局清零。计数在任务记录里（内存，不落盘）。
 */

import { AmaError } from "../errors.js";
import type { SubagentEndReason, SubagentResult, SubagentStatus } from "../tools/types.js";

export const END_REASONS: readonly SubagentEndReason[] = [
  "reported",
  "unreported",
  "error",
  "exited",
  "timeout",
  "stopped",
  "start_failed",
  "lost",
];

export function isEndReason(value: unknown): value is SubagentEndReason {
  return typeof value === "string" && (END_REASONS as readonly string[]).includes(value);
}

/** 结局的附加信息（外部进程退出时的退出码 / 信号）。 */
export interface EndInfo {
  endReason: SubagentEndReason;
  exitCode?: number;
  signal?: string;
}

/** runner 没给 `endReason` 时按终态推：被停止 → stopped、超时 → timeout、出错 → error，其余看有无报告。 */
export function classifyEnd(
  result: Pick<SubagentResult, "stopReason" | "isError" | "report">,
  status: SubagentStatus,
): SubagentEndReason {
  if (status === "aborted") return "stopped";
  if (result.stopReason === "timeout") return "timeout";
  if (status === "failed" || result.isError) return "error";
  return result.report === undefined ? "unreported" : "reported";
}

/** 取 runner 给的结局（校验过），没有或不认识返回 undefined。 */
export function givenEnd(result: SubagentResult): EndInfo | undefined {
  if (!isEndReason(result.endReason)) return undefined;
  return {
    endReason: result.endReason,
    ...(typeof result.exitCode === "number" ? { exitCode: result.exitCode } : {}),
    ...(typeof result.signal === "string" ? { signal: result.signal } : {}),
  };
}

const START_FAILED = Symbol("startFailed");

/** 把 runner 启动阶段抛出的错误标记为 `start_failed`（subagent-handle.ts）。 */
export function markStartFailed(error: unknown): Error {
  const out = error instanceof Error ? error : new Error(String(error));
  (out as Error & { [START_FAILED]?: true })[START_FAILED] = true;
  return out;
}

/**
 * 异常 → 结局：启动阶段的错误 → start_failed；驱动的 `agent_exited`（带退出码 / 信号的 `detail`）→ exited；
 * 其余 → error。
 */
export function endInfoOfError(error: unknown): EndInfo {
  if ((error as { [START_FAILED]?: true } | null)?.[START_FAILED] === true)
    return { endReason: "start_failed" };
  if (error instanceof AmaError && error.code === "agent_exited") {
    const detail = (error.detail ?? {}) as { exitCode?: unknown; signal?: unknown };
    return {
      endReason: "exited",
      ...(typeof detail.exitCode === "number" ? { exitCode: detail.exitCode } : {}),
      ...(typeof detail.signal === "string" ? { signal: detail.signal } : {}),
    };
  }
  return { endReason: "error" };
}

/** 正文前的固定英文说明；只有 error / exited / lost 有，其余（含 unreported）返回 undefined。 */
export function endNote(reason: SubagentEndReason): string | undefined {
  switch (reason) {
    case "error":
    case "exited":
      return "[ended with an error] You may retry once with task and this taskId.";
    case "lost":
      return "[lost] Not proven to have exited; do not retry automatically — check task_ctl output or ask the user.";
    default:
      return undefined;
  }
}

/** 去掉结果正文最前面的结束说明行（工作流取步骤输出与摘要时用，免得说明行进下一步的提示）。 */
export function stripEndNote(text: string): string {
  for (const reason of END_REASONS) {
    const note = endNote(reason);
    if (note !== undefined && text.startsWith(`${note}\n\n`)) return text.slice(note.length + 2);
  }
  return text;
}

/** 连续这么多次 error / exited / start_failed 之后拒绝续聊。 */
export const STREAK_LIMIT = 3;

const BREAKER_REASONS: ReadonlySet<SubagentEndReason> = new Set([
  "error",
  "exited",
  "start_failed",
]);

/** 新的连续失败计数：失败类结局 +1，其余清零。 */
export function nextStreak(previous: number | undefined, reason: SubagentEndReason): number {
  return BREAKER_REASONS.has(reason) ? (previous ?? 0) + 1 : 0;
}

/** 熔断后拒绝续聊的固定英文文案；没熔断返回 undefined。 */
export function breakerRejection(taskId: string, streak: number | undefined): string | undefined {
  if ((streak ?? 0) < STREAK_LIMIT) return undefined;
  return (
    `Task ${taskId} ended with an error ${STREAK_LIMIT} times in a row, so it will not be ` +
    "continued. Do not retry it; tell the user, or start a new task if the work is still needed."
  );
}
