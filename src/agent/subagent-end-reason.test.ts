/**
 * [#340] 结束原因端到端：外部 runner 的结局 → TaskInfo / 结果 / 通知；连续失败熔断与清零。
 */

import { describe, expect, it } from "vitest";
import { AgentCatalog } from "../agents/catalog.js";
import { endNote } from "../agents/end-reason.js";
import { AmaError } from "../errors.js";
import type { ToolResultMessage } from "../ai/types.js";
import type { SubagentResult, SubagentRunner } from "../tools/types.js";
import { registryOf } from "./subagent-registry.js";
import type { ScriptCall, ScriptStep } from "./testing/scripted-api.js";
import {
  agentDef,
  isChild,
  lastIsToolResult,
  subagentHarness,
  userTexts,
  waitUntil,
} from "./testing/subagent-harness.js";

type H = ReturnType<typeof subagentHarness>;
const results = (h: H) =>
  h.session.messages.flatMap((m) => (m.role === "toolResult" ? [m as ToolResultMessage] : []));
const notes = (h: H) =>
  h.session.messages.flatMap((m) =>
    m.role === "user" && typeof m.content === "string" && m.content.startsWith("<task-notification")
      ? [m]
      : [],
  );
const lastUser = (call: ScriptCall) => userTexts(call.context).at(-1) ?? "";
const task = (args: Record<string, unknown>): ScriptStep => ({
  toolCalls: [{ name: "task", args }],
});
const ZERO = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };

function result(extra: Partial<SubagentResult> = {}): SubagentResult {
  return { text: "ext text", usage: ZERO, stopReason: "stop", isError: false, ...extra };
}

/** 每次 `wait()` 依次取 `outcomes` 里的结果（或抛出）；启动可按 `startError` 失败。 */
function runner(
  outcomes: (SubagentResult | Error)[],
  options: { startError?: Error } = {},
): SubagentRunner {
  let n = 0;
  return {
    id: "claude",
    async start() {
      if (options.startError !== undefined) throw options.startError;
      return {
        id: "ext-1",
        send: async () => undefined,
        wait: async () => {
          const next = outcomes[Math.min(n++, outcomes.length - 1)]!;
          if (next instanceof Error) throw next;
          return next;
        },
        stop: async () => undefined,
      };
    },
  };
}

/** 父会话：每句 `go N` 对应一个 task 调用，`more` 续聊 t1；其余收尾。 */
function build(ext: SubagentRunner, extra: Record<string, unknown> = {}) {
  return subagentHarness({
    env: {
      catalog: new AgentCatalog([agentDef("claude", { runner: "claude", source: "host" })]),
      runners: (agent) => (agent.runner === "claude" ? ext : undefined),
    },
    script: (call: ScriptCall): ScriptStep => {
      if (isChild(call)) return { text: "child" };
      if (lastIsToolResult(call) || lastUser(call).startsWith("<task-notification"))
        return { text: "parent done" };
      return lastUser(call) === "more"
        ? task({ prompt: "more", taskId: "t1" })
        : task({ prompt: "work", agent: "claude", ...extra });
    },
  });
}

describe("[#340] endReason 映射（外部 runner）", () => {
  it("有报告 reported；没有 unreported（无说明行）；TaskInfo 同步", async () => {
    const withReport = build(runner([result({ report: { state: "ready", summary: "done" } })]));
    await withReport.session.prompt("go");
    expect(results(withReport)[0]?.details).toMatchObject({ endReason: "reported" });
    expect(String(results(withReport)[0]?.content)).not.toContain("[ended");
    expect(registryOf(withReport.manager.id)?.get("t1")).toMatchObject({ endReason: "reported" });

    const plain = build(runner([result()]));
    await plain.session.prompt("go");
    expect(String(results(plain)[0]?.content)).toBe("[task t1] ext text");
    expect(results(plain)[0]?.details).toMatchObject({ endReason: "unreported" });
    expect(registryOf(plain.manager.id)?.get("t1")).toMatchObject({ endReason: "unreported" });
  });

  it("runner 给的 exited 带退出码与信号；notification 有 ended 属性与说明行", async () => {
    const h = build(
      runner([
        result({
          isError: true,
          status: "failed",
          stopReason: "error",
          endReason: "exited",
          exitCode: 137,
          signal: "SIGKILL",
        }),
      ]),
      { background: true },
    );
    await h.session.prompt("go");
    await waitUntil(() => notes(h).length === 1);
    await h.session.waitForIdle();
    const note = String(notes(h)[0]?.content);
    expect(note).toMatch(/^<task-notification [^>]*status="failed"[^>]* ended="exited">/);
    expect(note).toContain(`${endNote("exited")}\n\next text`);
    expect(registryOf(h.manager.id)?.get("t1")).toMatchObject({
      endReason: "exited",
      exitCode: 137,
      signal: "SIGKILL",
    });
    await h.session.dispose();
  });

  it("runner 抛 agent_exited → exited；抛别的 → error；启动失败 → start_failed", async () => {
    const exited = build(
      runner([new AmaError("agent_exited", "gone", { detail: { exitCode: 9 } })]),
    );
    await exited.session.prompt("go");
    expect(registryOf(exited.manager.id)?.get("t1")).toMatchObject({
      endReason: "exited",
      exitCode: 9,
    });
    expect(String(results(exited)[0]?.content)).toContain(endNote("exited"));

    const broken = build(runner([new Error("boom")]));
    await broken.session.prompt("go");
    expect(registryOf(broken.manager.id)?.get("t1")?.endReason).toBe("error");

    const failedStart = build(runner([], { startError: new Error("spawn ENOENT") }));
    await failedStart.session.prompt("go");
    const info = registryOf(failedStart.manager.id)?.get("t1");
    expect(info?.endReason).toBe("start_failed");
    expect(String(results(failedStart)[0]?.content)).not.toContain("[ended");
  });

  it("超时 → timeout；宿主给的 lost 原样带出并有固定说明", async () => {
    const timeout = build(
      runner([result({ isError: true, status: "failed", stopReason: "timeout" })]),
    );
    await timeout.session.prompt("go");
    expect(registryOf(timeout.manager.id)?.get("t1")?.endReason).toBe("timeout");

    const lost = build(runner([result({ isError: true, status: "failed", endReason: "lost" })]));
    await lost.session.prompt("go");
    expect(registryOf(lost.manager.id)?.get("t1")?.endReason).toBe("lost");
    expect(String(results(lost)[0]?.content)).toContain(endNote("lost"));
  });
});

describe("[#340] 熔断", () => {
  const fail = (): SubagentResult =>
    result({ isError: true, status: "failed", stopReason: "error", endReason: "error" });

  it("连续 3 次失败后续聊被拒；之前的续聊照常跑", async () => {
    const h = build(runner([fail()]));
    await h.session.prompt("go");
    await h.session.prompt("more");
    await h.session.prompt("more");
    const texts = results(h).map((r) => String(r.content));
    expect(texts).toHaveLength(3);
    expect(texts.every((t) => t.includes(endNote("error") as string))).toBe(true);
    await h.session.prompt("more");
    expect(String(results(h)[3]?.content)).toBe(
      "Task t1 ended with an error 3 times in a row, so it will not be continued. Do not retry it; tell the user, or start a new task if the work is still needed.",
    );
  });

  it("中间有一次正常结束就清零", async () => {
    const ok = result({ report: { state: "ready", summary: "ok" } });
    const h = build(runner([fail(), fail(), ok, fail(), fail()]));
    await h.session.prompt("go");
    for (let i = 0; i < 4; i += 1) await h.session.prompt("more");
    const texts = results(h).map((r) => String(r.content));
    expect(texts).toHaveLength(5);
    expect(texts.some((t) => t.includes("3 times in a row"))).toBe(false);
  });
});
