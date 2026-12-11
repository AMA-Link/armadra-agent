/**
 * [#349] task 的交付字段透传与宿主 runner 的拒绝码：字段原样交给宿主 runner、缺省不传；
 * `isolation: "worktree"` 交给宿主、ama 自己不建 worktree；拒绝码带宿主原话交给模型、不重试。
 */

import { describe, expect, it } from "vitest";
import { AgentCatalog } from "../agents/catalog.js";
import { AmaError } from "../errors.js";
import type { ToolResultMessage } from "../ai/types.js";
import type { SubagentRunRequest, SubagentRunner } from "../tools/types.js";
import { registryOf } from "./subagent-registry.js";
import type { ScriptCall, ScriptStep } from "./testing/scripted-api.js";
import {
  agentDef,
  isChild,
  lastIsToolResult,
  subagentHarness,
} from "./testing/subagent-harness.js";

const ZERO = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0 };

function hostRunner(log: SubagentRunRequest[], startError?: Error): SubagentRunner {
  return {
    id: "claude",
    host: true,
    async start(request) {
      log.push(request);
      if (startError !== undefined) throw startError;
      return {
        id: "host-1",
        send: async () => undefined,
        wait: async () => ({
          text: "member done",
          usage: ZERO,
          stopReason: "stop",
          isError: false,
        }),
        stop: async () => undefined,
      };
    },
  };
}

function build(runner: SubagentRunner, args: Record<string, unknown>, hosted = true) {
  return subagentHarness({
    hosted,
    env: {
      catalog: new AgentCatalog([agentDef("claude", { runner: "claude", source: "host" })]),
      runners: (agent) => (agent.runner === "claude" ? runner : undefined),
    },
    script: (call: ScriptCall): ScriptStep => {
      if (isChild(call)) return { text: "child" };
      if (lastIsToolResult(call)) return { text: "parent done" };
      return { toolCalls: [{ name: "task", args: { prompt: "work", agent: "claude", ...args } }] };
    },
  });
}

const resultOf = (h: ReturnType<typeof build>): ToolResultMessage =>
  h.session.messages.flatMap((m) => (m.role === "toolResult" ? [m as ToolResultMessage] : []))[0]!;

describe("[#349] task 交付字段透传", () => {
  it("expect / owns / run / helper / fork / isolation 原样交给宿主 runner", async () => {
    const log: SubagentRunRequest[] = [];
    const h = build(hostRunner(log), {
      expect: ["commit", "files=src/a.ts"],
      owns: ["src/a.ts"],
      run: "run-1",
      helper: "verifier",
      fork: "sess-7",
      isolation: "worktree",
    });
    await h.session.prompt("go");
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({
      expect: ["commit", "files=src/a.ts"],
      owns: ["src/a.ts"],
      run: "run-1",
      helper: "verifier",
      fork: "sess-7",
      isolation: "worktree",
    });
    // ama 没有自己建 worktree：cwd 仍是派发者的目录
    expect(log[0]?.cwd).toBe(h.session.state.cwd);
    expect(registryOf(h.manager.id)?.get("t1")?.status).toBe("completed");
  });

  it("字段缺省时不出现在 runner 请求里（旧行为）", async () => {
    const log: SubagentRunRequest[] = [];
    const h = build(hostRunner(log), {});
    await h.session.prompt("go");
    const keys = Object.keys(log[0] ?? {});
    for (const name of ["expect", "owns", "run", "helper", "fork", "isolation"])
      expect(keys).not.toContain(name);
  });

  it("没有宿主适配器时这些参数不在 schema 里：被当作未知参数拒绝", async () => {
    const log: SubagentRunRequest[] = [];
    const h = build(hostRunner(log), { expect: ["commit"] }, false);
    await h.session.prompt("go");
    expect(log).toHaveLength(0);
    expect(resultOf(h).isError).toBe(true);
  });

  it("类型不对的值被拒绝，不进 runner", async () => {
    const log: SubagentRunRequest[] = [];
    const h = build(hostRunner(log), { expect: ["commit", ""] });
    await h.session.prompt("go");
    expect(log).toHaveLength(0);
    expect(String(resultOf(h).content)).toMatch(/expect/);
  });
});

describe("[#349] 宿主 runner 的拒绝码", () => {
  for (const code of [
    "delivery_rejected",
    "helpers_off",
    "helper_depth_limit",
    "run_member_limit",
    "model_switch_unsupported",
  ]) {
    it(`${code}：宿主原话与拒绝码原样交给模型，只启动一次`, async () => {
      const log: SubagentRunRequest[] = [];
      const h = build(hostRunner(log, new Error(`something specific (${code})`)), {
        expect: ["commit"],
      });
      await h.session.prompt("go");
      expect(log).toHaveLength(1);
      const result = resultOf(h);
      expect(result.isError).toBe(true);
      expect(String(result.content)).toContain(`something specific (${code})`);
      expect(String(result.content)).toContain("Do not retry");
      expect(result.details).toMatchObject({ refusal: code });
    });
  }

  it("AmaError 的 code 字段同样识别；普通失败没有 refusal", async () => {
    const coded = build(
      hostRunner([], new AmaError("helpers_off", "helpers are off for this run")),
      {},
    );
    await coded.session.prompt("go");
    expect(resultOf(coded).details).toMatchObject({ refusal: "helpers_off" });
    expect(String(resultOf(coded).content)).toContain("helpers are off for this run");

    const plain = build(hostRunner([], new Error("boom")), {});
    await plain.session.prompt("go");
    expect(String(resultOf(plain).content)).toContain("Sub-agent failed: boom");
    expect(resultOf(plain).details).not.toHaveProperty("refusal");
  });
});

describe("[#346] task 的 host 与 at", () => {
  it("host 与 at 原样交给宿主 runner（去首尾空白），缺省不出现", async () => {
    const log: SubagentRunRequest[] = [];
    const h = build(hostRunner(log), { host: " studio ", at: "feat/x" });
    await h.session.prompt("go");
    expect(log[0]).toMatchObject({ host: "studio", at: "feat/x" });

    const none: SubagentRunRequest[] = [];
    const g = build(hostRunner(none), {});
    await g.session.prompt("go");
    expect(Object.keys(none[0] ?? {})).not.toContain("host");
    expect(Object.keys(none[0] ?? {})).not.toContain("at");
  });

  it("at 没有 host、空字符串都在 ama 这一层被拒绝，不进 runner", async () => {
    for (const args of [{ at: "feat/x" }, { host: "" }, { host: "m", at: "  " }]) {
      const log: SubagentRunRequest[] = [];
      const h = build(hostRunner(log), args);
      await h.session.prompt("go");
      expect(log).toHaveLength(0);
      expect(resultOf(h).isError).toBe(true);
    }
  });

  it("没有宿主适配器时 host / at 不在 schema 里", async () => {
    const log: SubagentRunRequest[] = [];
    const h = build(hostRunner(log), { host: "studio" }, false);
    await h.session.prompt("go");
    expect(log).toHaveLength(0);
    expect(resultOf(h).isError).toBe(true);
  });

  it("不是宿主 runner 时拒绝，不悄悄在本机跑", async () => {
    const log: SubagentRunRequest[] = [];
    const runner = hostRunner(log);
    const h = subagentHarness({
      hosted: true,
      env: {
        catalog: new AgentCatalog([agentDef("claude", { runner: "claude", source: "host" })]),
        runners: () => ({ ...runner, host: false }),
      },
      script: (call: ScriptCall): ScriptStep =>
        lastIsToolResult(call)
          ? { text: "parent done" }
          : { toolCalls: [{ name: "task", args: { prompt: "w", agent: "claude", host: "m" } }] },
    });
    await h.session.prompt("go");
    expect(log).toHaveLength(0);
    expect(String(resultOf(h as never).content)).toMatch(/another machine/);
  });

  for (const code of [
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
  ]) {
    it(`${code}：宿主原话与拒绝码原样交给模型，只启动一次`, async () => {
      const log: SubagentRunRequest[] = [];
      const h = build(hostRunner(log, new Error(`the machine said no (${code})`)), {
        host: "studio",
      });
      await h.session.prompt("go");
      expect(log).toHaveLength(1);
      expect(String(resultOf(h).content)).toContain(`the machine said no (${code})`);
      expect(String(resultOf(h).content)).toContain("Do not retry");
      expect(resultOf(h).details).toMatchObject({ refusal: code });
    });
  }
});
