/** [#349] 模拟 429 / 额度 / 认证错误：`agent_end` 与 `auto_retry_start` 带 `errorKind` / `status`，并桥接成宿主事件。 */

import { describe, expect, it } from "vitest";
import { bridgeEvent } from "../cli/compose-events.js";
import { AgentEventBus } from "../host/api-impl.js";
import type { AgentEvents } from "../host/types.js";
import { SessionManager } from "../session/manager.js";
import { AgentSessionImpl } from "./session.js";
import { createScriptedApi, type ScriptCall, type ScriptStep } from "./testing/scripted-api.js";
import { fakeModel, stubRegistry, stubTool } from "./testing/stubs.js";
import type { SessionEvent } from "./types.js";

function run(script: (call: ScriptCall) => ScriptStep) {
  const model = fakeModel();
  const session = new AgentSessionImpl({
    sessionManager: SessionManager.inMemory("/work"),
    providers: stubRegistry([model], [createScriptedApi(script).api]),
    model,
    tools: [stubTool({ name: "ls" })],
    retry: { baseDelayMs: 1, maxDelayMs: 2, maxRetries: 1 },
  });
  const events: SessionEvent[] = [];
  const bus = new AgentEventBus();
  const hosted: { agent_end: AgentEvents["agent_end"][]; auto_retry_start: unknown[] } = {
    agent_end: [],
    auto_retry_start: [],
  };
  bus.on("agent_end", (event) => void hosted.agent_end.push(event));
  bus.on("auto_retry_start", (event) => void hosted.auto_retry_start.push(event));
  session.subscribe((event) => {
    events.push(event);
    bridgeEvent(event, bus);
  });
  return { session, events, hosted };
}

describe("[#349] 结构化错误类别", () => {
  it("429 限流：重试前发 auto_retry_start 带类别与状态，用尽后 agent_end 同样带", async () => {
    const h = run(() => ({ kind: "error", message: "429 Too Many Requests" }));
    await h.session.prompt("go");
    const retry = h.events.find((e) => e.type === "auto_retry_start");
    expect(retry).toMatchObject({ errorKind: "rate_limited", status: 429 });
    const ends = h.events.filter((e) => e.type === "agent_end");
    expect(ends.at(-1)).toMatchObject({
      stopReason: "error",
      errorKind: "rate_limited",
      status: 429,
    });
    // 宿主事件用 error_kind / status，且不带错误原文
    expect(h.hosted.auto_retry_start[0]).toEqual({
      attempt: 1,
      maxAttempts: expect.any(Number),
      delayMs: expect.any(Number),
      error_kind: "rate_limited",
      status: 429,
    });
    expect(h.hosted.agent_end.at(-1)).toMatchObject({
      stopReason: "error",
      error_kind: "rate_limited",
      status: 429,
    });
  });

  it("额度用尽：不重试，agent_end 带 quota", async () => {
    const h = run(() => ({
      kind: "error",
      message: "429 You exceeded your current quota, please check your plan and billing",
    }));
    await h.session.prompt("go");
    expect(h.events.some((e) => e.type === "auto_retry_start")).toBe(false);
    expect(h.hosted.agent_end.at(-1)).toMatchObject({ error_kind: "quota", status: 429 });
  });

  it("未登录 / key 无效：agent_end 带 auth", async () => {
    const h = run(() => ({ kind: "error", message: "401 invalid x-api-key" }));
    await h.session.prompt("go");
    expect(h.hosted.agent_end.at(-1)).toMatchObject({ error_kind: "auth", status: 401 });
  });

  it("普通回复：agent_end 没有 error_kind / status", async () => {
    const h = run(() => ({ text: "ok" }));
    await h.session.prompt("go");
    expect(h.hosted.agent_end.at(-1)).toEqual({ stopReason: "stop", willRetry: false });
  });
});
