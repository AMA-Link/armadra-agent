/**
 * 子任务结束原因分类、说明行与熔断计数（#340，agents/end-reason.ts + agents/result.ts）。
 */

import { describe, expect, it } from "vitest";
import { AmaError } from "../errors.js";
import {
  STREAK_LIMIT,
  breakerRejection,
  classifyEnd,
  endInfoOfError,
  endNote,
  givenEnd,
  isEndReason,
  markStartFailed,
  nextStreak,
  stripEndNote,
} from "./end-reason.js";
import { decorateTaskText, taskNotification } from "./result.js";

const done = { stopReason: "stop", isError: false } as const;

describe("classifyEnd：runner 没给时按终态推", () => {
  it("被停止 → stopped；超时 → timeout；出错 → error", () => {
    expect(classifyEnd({ ...done }, "aborted")).toBe("stopped");
    expect(classifyEnd({ stopReason: "timeout", isError: true }, "failed")).toBe("timeout");
    expect(classifyEnd({ stopReason: "error", isError: true }, "failed")).toBe("error");
    expect(classifyEnd({ stopReason: "end_turn", isError: true }, "completed")).toBe("error");
  });

  it("正常结束：有报告 reported，没有 unreported（max_turns、interrupted 同理）", () => {
    const report = { state: "ready", summary: "ok" } as const;
    expect(classifyEnd({ ...done, report }, "completed")).toBe("reported");
    expect(classifyEnd({ ...done }, "completed")).toBe("unreported");
    expect(classifyEnd({ ...done }, "max_turns")).toBe("unreported");
    expect(classifyEnd({ ...done, report }, "max_turns")).toBe("reported");
  });
});

describe("givenEnd / isEndReason", () => {
  it("只认八个值；带上退出码与信号", () => {
    expect(isEndReason("lost")).toBe(true);
    expect(isEndReason("nope")).toBe(false);
    const base = { text: "", usage: {} as never, stopReason: "x", isError: true };
    expect(givenEnd({ ...base })).toBeUndefined();
    expect(givenEnd({ ...base, endReason: "bogus" as never })).toBeUndefined();
    expect(givenEnd({ ...base, endReason: "exited", exitCode: 2, signal: "SIGTERM" })).toEqual({
      endReason: "exited",
      exitCode: 2,
      signal: "SIGTERM",
    });
  });
});

describe("endInfoOfError", () => {
  it("启动阶段 → start_failed；agent_exited → exited（带 detail 里的退出码 / 信号）；其余 error", () => {
    expect(endInfoOfError(markStartFailed(new Error("spawn ENOENT")))).toEqual({
      endReason: "start_failed",
    });
    expect(endInfoOfError(markStartFailed("plain string"))).toEqual({ endReason: "start_failed" });
    expect(
      endInfoOfError(
        new AmaError("agent_exited", "x", { detail: { exitCode: 3, signal: "SIGKILL" } }),
      ),
    ).toEqual({ endReason: "exited", exitCode: 3, signal: "SIGKILL" });
    expect(endInfoOfError(new AmaError("agent_exited", "x"))).toEqual({ endReason: "exited" });
    expect(endInfoOfError(new AmaError("agent_failed", "x"))).toEqual({ endReason: "error" });
    expect(endInfoOfError(new Error("boom"))).toEqual({ endReason: "error" });
    expect(endInfoOfError(undefined)).toEqual({ endReason: "error" });
  });
});

describe("说明行与通知属性（固定英文）", () => {
  it("error / exited / lost 有说明行，其余（含 unreported）没有", () => {
    expect(endNote("error")).toBe(
      "[ended with an error] You may retry once with task and this taskId.",
    );
    expect(endNote("exited")).toBe(endNote("error"));
    expect(endNote("lost")).toBe(
      "[lost] Not proven to have exited; do not retry automatically — check task_ctl output or ask the user.",
    );
    for (const reason of ["reported", "unreported", "timeout", "stopped", "start_failed"] as const)
      expect(endNote(reason)).toBeUndefined();
  });

  it("decorateTaskText：说明行在最前；没有 endReason 或没有说明时与原来相同", () => {
    const report = { state: "blocked", summary: "s" } as const;
    expect(decorateTaskText("body", "failed", undefined, undefined)).toBe("body");
    expect(decorateTaskText("body", "completed", undefined, undefined, "reported")).toBe("body");
    expect(decorateTaskText("body", "completed", undefined, undefined, "unreported")).toBe("body");
    expect(decorateTaskText("body", "failed", report, undefined, "error")).toBe(
      `${endNote("error")}\n\n[report] blocked · s\n\nbody`,
    );
    expect(stripEndNote(decorateTaskText("body", "failed", undefined, undefined, "lost"))).toBe(
      "body",
    );
    expect(stripEndNote("body")).toBe("body");
  });

  it("<task-notification> 有 endReason 时带 ended 属性，没有时不带", () => {
    const base = { taskId: "t1", agent: "claude", status: "failed", report: "x" } as const;
    expect(taskNotification(base)).toBe(
      '<task-notification taskId="t1" agent="claude" status="failed">\nx\n</task-notification>',
    );
    expect(taskNotification({ ...base, endReason: "exited" })).toBe(
      '<task-notification taskId="t1" agent="claude" status="failed" ended="exited">\nx\n</task-notification>',
    );
  });
});

describe("熔断计数", () => {
  it("error / exited / start_failed 累加，任一次别的结局清零；第 3 次之后拒绝", () => {
    let streak: number | undefined;
    for (const reason of ["error", "exited", "start_failed"] as const) {
      expect(breakerRejection("t1", streak)).toBeUndefined();
      streak = nextStreak(streak, reason);
    }
    expect(streak).toBe(STREAK_LIMIT);
    expect(breakerRejection("t1", streak)).toBe(
      "Task t1 ended with an error 3 times in a row, so it will not be continued. Do not retry it; tell the user, or start a new task if the work is still needed.",
    );
    for (const reason of ["reported", "unreported", "timeout", "stopped", "lost"] as const)
      expect(nextStreak(2, reason)).toBe(0);
    expect(nextStreak(undefined, "error")).toBe(1);
  });
});
