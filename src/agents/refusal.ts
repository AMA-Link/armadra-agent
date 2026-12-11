/**
 * 宿主 runner 的拒绝码（#349）：宿主在 `start` 里拒绝一次派发（交付要求不成立、帮手被关、运行里成员已满、目标机离线……）
 * 时，错误文本以 `(<code>)` 结尾，或错误带同名 `code`。ama 不重试、不改写，把宿主的原话与码一起交给模型，
 * 并在 `details.refusal` 里带码，调用方改参数或问人，不原样再来一次。
 */

import type { SubagentResult } from "../tools/types.js";
import { failedResult } from "./task-record.js";

const FIXED_CODES: ReadonlySet<string> = new Set([
  "delivery_rejected",
  "helpers_off",
  "run_member_limit",
  "model_switch_unsupported",
  // [#346] 跨机派活（Armadra 契约 §152）：宿主按原话拒绝，码原样交给模型
  "host_unknown",
  "host_disabled",
  "host_offline",
  "host_outdated",
  "host_forbidden",
  "checkout_missing",
  "ref_not_pushed",
  "ref_mismatch",
  "ref_unavailable",
  "worktree_conflict",
  "task_conflict",
  "resume_unsupported",
]);

/** 认得的拒绝码：固定几个，加 `helper_` 开头的一族。 */
export function isRefusalCode(code: string): boolean {
  return FIXED_CODES.has(code) || /^helper_[a-z0-9_]+$/.test(code);
}

/** 从启动失败的错误里取拒绝码（`code` 字段优先，其次文本末尾的 `(<code>)`）；不是拒绝返回 undefined。 */
export function refusalCodeOf(error: unknown): string | undefined {
  const own = (error as { code?: unknown } | null)?.code;
  if (typeof own === "string" && isRefusalCode(own)) return own;
  const message = error instanceof Error ? error.message : typeof error === "string" ? error : "";
  const hit = /\(([a-z][a-z0-9_]*)\)\s*$/.exec(message.trim());
  return hit?.[1] !== undefined && isRefusalCode(hit[1]) ? hit[1] : undefined;
}

/** 交给模型的正文：宿主的原话不动，后面一行固定英文说明不要重试。 */
export function refusalText(error: unknown, code: string): string {
  const message = error instanceof Error ? error.message : String(error);
  const original = message.includes(`(${code})`) ? message : `${message} (${code})`;
  return (
    `Sub-agent refused: ${original}\n` +
    "The host refused this dispatch. Do not retry it unchanged; adjust the task fields or tell the user."
  );
}

/** 任务失败（含启动阶段）的结果：拒绝给宿主原话 + 不重试说明与拒绝码，其余沿用 `Sub-agent failed:`。 */
export function failureOf(error: unknown): SubagentResult {
  const refusal = refusalCodeOf(error);
  if (refusal !== undefined) return { ...failedResult(refusalText(error, refusal)), refusal };
  const message = error instanceof Error ? error.message : String(error);
  return failedResult(`Sub-agent failed: ${message}`);
}
