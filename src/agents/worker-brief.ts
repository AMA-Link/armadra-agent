/**
 * 外部 worker 的标准前缀与结尾标记（#338）。
 *
 * - `task(agent=claude|codex|acp:…)` 的第一回合前置固定英文前缀：告诉外部 CLI 它是被派出的 worker、
 *   协调者只看得到最终回复、不要再委派、不清楚时以 `QUESTION:` 行结束、结尾写 `STATUS:` 行。
 *   续聊（`send`、带 `taskId` 的 `task`）不再加；宿主 runner（`HostApi.runners`）不经过这里，由宿主自己负责。
 * - {@link parseWorkerMarkers} 从最终文本末尾读回这两种标记（`drivers/turn.ts` 的 `reportFromTurn` 用），
 *   没有标记时返回 undefined，调用方的行为与没有前缀时逐字节相同。
 * - 发给模型的文本全部固定英文、字节稳定（只含任务 id 与原始任务）。
 */

import type { SubagentReport } from "../tools/types.js";
import { REPORT_TEXT_MAX } from "./report.js";

/** 前缀与原始任务之间的分隔行。 */
export const WORKER_BRIEF_SEPARATOR = "---";

/** 前缀正文；`taskId` 缺省时不写任务编号。 */
export function workerBriefHead(taskId: string | undefined): string {
  const who = taskId === undefined ? "" : ` (task ${taskId})`;
  return [
    `You are a worker dispatched by another agent${who}. It cannot see your work, only your final reply.`,
    "Do this task yourself; do not delegate to sub-agents.",
    "If the task is unclear and you cannot proceed, end your turn with a line `QUESTION: <one question>`.",
    "Finish with a short report (what you did, evidence, files changed) whose last line is `STATUS: succeeded`, `STATUS: failed` or `STATUS: blocked`.",
  ].join("\n");
}

/** 第一回合发给外部 worker 的完整文本：前缀 + 分隔行 + 原始任务。 */
export function buildWorkerBrief(taskId: string | undefined, task: string): string {
  return `${workerBriefHead(taskId)}\n\n${WORKER_BRIEF_SEPARATOR}\n\n${task}`;
}

const STATUS_RE = /^STATUS:\s*(succeeded|failed|blocked)\s*$/i;
const QUESTION_RE = /^QUESTION:\s*(\S.*?)\s*$/i;
/** 只在最后几行非空行里找标记（QUESTION 行之后可以还有一行 STATUS）。 */
const TAIL_LINES = 3;

const STATE_OF = { succeeded: "ready", failed: "failed", blocked: "blocked" } as const;

function clip(text: string): string {
  return text.length > REPORT_TEXT_MAX ? `${text.slice(0, REPORT_TEXT_MAX - 1)}…` : text;
}

/**
 * 末尾标记 → 报告。`QUESTION:` → `waiting` + `question`；`STATUS:` → ready | failed | blocked；两者都有时
 * `QUESTION:` 为准。摘要取最终文本第一个非空行（标记行本身不算，没有别的行时用固定句）。
 */
export function parseWorkerMarkers(finalText: string): SubagentReport | undefined {
  const lines = finalText
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line !== "");
  let status: keyof typeof STATE_OF | undefined;
  let question: string | undefined;
  for (const line of lines.slice(-TAIL_LINES)) {
    const s = STATUS_RE.exec(line);
    if (s !== null) status = s[1]!.toLowerCase() as keyof typeof STATE_OF;
    const q = QUESTION_RE.exec(line);
    if (q !== null) question = q[1]!;
  }
  if (status === undefined && question === undefined) return undefined;
  const first = lines.find((line) => !STATUS_RE.test(line) && !QUESTION_RE.test(line));
  if (question !== undefined)
    return {
      state: "waiting",
      summary: first === undefined ? "The worker has a question." : clip(first),
      question: clip(question),
    };
  const state = STATE_OF[status as keyof typeof STATE_OF];
  return {
    state,
    summary: first === undefined ? `The worker finished: ${status}.` : clip(first),
  };
}
