/**
 * 外部 worker 的标准前缀与末尾标记解析（#338，agents/worker-brief.ts）。
 */

import { describe, expect, it } from "vitest";
import { REPORT_TEXT_MAX } from "./report.js";
import { buildWorkerBrief, parseWorkerMarkers, workerBriefHead } from "./worker-brief.js";

describe("buildWorkerBrief", () => {
  it("固定英文：任务 id、不可见过程、不委派、QUESTION 与 STATUS 约定，再是分隔行与原始任务", () => {
    expect(buildWorkerBrief("t3", "Fix the bug.")).toBe(
      [
        "You are a worker dispatched by another agent (task t3). It cannot see your work, only your final reply.",
        "Do this task yourself; do not delegate to sub-agents.",
        "If the task is unclear and you cannot proceed, end your turn with a line `QUESTION: <one question>`.",
        "Finish with a short report (what you did, evidence, files changed) whose last line is `STATUS: succeeded`, `STATUS: failed` or `STATUS: blocked`.",
        "",
        "---",
        "",
        "Fix the bug.",
      ].join("\n"),
    );
  });

  it("没有任务 id 时不写编号；同样输入逐字节相同", () => {
    expect(workerBriefHead(undefined).split("\n")[0]).toBe(
      "You are a worker dispatched by another agent. It cannot see your work, only your final reply.",
    );
    expect(buildWorkerBrief("t1", "x")).toBe(buildWorkerBrief("t1", "x"));
  });
});

describe("parseWorkerMarkers", () => {
  it("STATUS：succeeded / failed / blocked → ready / failed / blocked，摘要是第一个非空行", () => {
    const text = "\n  Fixed the parser.  \n\nFiles: a.ts\nSTATUS: succeeded";
    expect(parseWorkerMarkers(text)).toEqual({ state: "ready", summary: "Fixed the parser." });
    expect(parseWorkerMarkers("Could not build.\nSTATUS: failed")).toMatchObject({
      state: "failed",
    });
    expect(parseWorkerMarkers("Need creds.\nSTATUS: blocked")).toMatchObject({ state: "blocked" });
  });

  it("大小写、行尾空白与 CRLF 都认；标记前的行不限格式", () => {
    expect(parseWorkerMarkers("done\r\nstatus:   Succeeded \t \r\n")).toEqual({
      state: "ready",
      summary: "done",
    });
    expect(parseWorkerMarkers("done\nSTATUS:blocked")).toMatchObject({ state: "blocked" });
  });

  it("QUESTION → waiting + question；与 STATUS 同时出现时以 QUESTION 为准", () => {
    expect(parseWorkerMarkers("Stopped early.\nQUESTION: Which dir?")).toEqual({
      state: "waiting",
      summary: "Stopped early.",
      question: "Which dir?",
    });
    expect(parseWorkerMarkers("Partial.\nQUESTION: Which dir?\nSTATUS: blocked")).toMatchObject({
      state: "waiting",
      question: "Which dir?",
    });
    expect(parseWorkerMarkers("QUESTION: Only this?")).toEqual({
      state: "waiting",
      summary: "The worker has a question.",
      question: "Only this?",
    });
  });

  it("摘要与问题按上限截断", () => {
    const long = "x".repeat(REPORT_TEXT_MAX + 50);
    const report = parseWorkerMarkers(`${long}\nQUESTION: ${long}`)!;
    expect(report.summary).toHaveLength(REPORT_TEXT_MAX);
    expect(report.question).toHaveLength(REPORT_TEXT_MAX);
  });

  it("没有标记、标记不在末尾、状态词不认、空问题 → undefined", () => {
    expect(parseWorkerMarkers("")).toBeUndefined();
    expect(parseWorkerMarkers("All done.")).toBeUndefined();
    expect(parseWorkerMarkers("STATUS: succeeded\na\nb\nc")).toBeUndefined();
    expect(parseWorkerMarkers("x\nSTATUS: done")).toBeUndefined();
    expect(parseWorkerMarkers("x\nSTATUS: succeeded.")).toBeUndefined();
    expect(parseWorkerMarkers("x\nQUESTION:   ")).toBeUndefined();
    expect(parseWorkerMarkers("The STATUS: succeeded marker")).toBeUndefined();
  });
});
