/**
 * [#338] ProcessRunner 的 worker 前缀：只在外部任务的第一回合前置，续聊与 resume 不加；解析末尾标记成报告。
 */

import { afterEach, describe, expect, it } from "vitest";
import { buildWorkerBrief } from "../agents/worker-brief.js";
import type { SubagentRunRequest } from "../tools/types.js";
import { AcpDriver } from "./acp/driver.js";
import { runFakeAcpAgent } from "./acp/testing/fake-agent.js";
import { DriverPool } from "./pool.js";
import { createProcessRunner } from "./runner.js";
import { memoryTransport, spawnRecorder } from "./test-support.js";

const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const c of cleanups.splice(0)) await c();
});

function runner() {
  const rec = spawnRecorder(() => memoryTransport((i, o) => runFakeAcpAgent(i, o)));
  const driver = new AcpDriver(
    "acp:fake",
    { kind: "acp", program: "fake", args: [] },
    { spawn: rec.spawn, cancelGraceMs: 50 },
  );
  return createProcessRunner(driver, {
    approve: async () => "allow",
    pool: new DriverPool(3),
    env: { PATH: "/bin" },
    trusted: () => true,
  });
}

function request(prompt: string, extra: Partial<SubagentRunRequest> = {}): SubagentRunRequest {
  return {
    prompt,
    cwd: "/work",
    mode: "default",
    signal: new AbortController().signal,
    onEvent: () => undefined,
    ...extra,
  };
}

describe("[#338] 外部 worker 前缀", () => {
  it("第一回合带前缀与任务 id；send 续聊逐字节原样", async () => {
    const handle = await runner().start(request("do it", { taskId: "t7" }));
    cleanups.push(() => handle.stop());
    expect((await handle.wait()).text).toContain(`echo: ${buildWorkerBrief("t7", "do it")}`);
    await handle.send("and then");
    expect((await handle.wait()).text).toBe("echo: and then");
  });

  it("以 resume 重开的续聊不加前缀", async () => {
    const handle = await runner().start(request("again", { taskId: "t7", resume: "fake-1" }));
    cleanups.push(() => handle.stop());
    expect((await handle.wait()).text).toBe("echo: again");
  });

  it("结尾的 STATUS / QUESTION 行映射成报告；没有标记时没有 report", async () => {
    const handle = await runner().start(request("plain", { taskId: "t1" }));
    cleanups.push(() => handle.stop());
    expect((await handle.wait()).report).toBeUndefined();
    await handle.send("did stuff\nSTATUS: failed  ");
    expect((await handle.wait()).report).toEqual({ state: "failed", summary: "echo: did stuff" });
    await handle.send("half\nQUESTION: Which dir?");
    expect((await handle.wait()).report).toEqual({
      state: "waiting",
      summary: "echo: half",
      question: "Which dir?",
    });
  });
});
