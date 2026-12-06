/**
 * 不可变历史消息前缀投影与序列化缓存测试（src/ai/apis/fragment-cache.ts + json-body.ts）：
 * - 四种协议（Anthropic / OpenAI Completions / OpenAI Responses / Google）跨多轮构建请求体，
 *   缓存命中的前缀与 `Buffer.from(JSON.stringify(body), "utf8")` 逐字节相同；
 * - Anthropic / OpenRouter 的 cache_control 断点跨轮移动时不污染已缓存的历史片段；
 * - `convertToLlm` 保留未改动历史消息的对象身份（`===`）；
 * - 大文本多轮（无图、总长 ≥ 64 KiB）走流式 `jsonFetchBody`，声明长度准确、字节一致；
 * - 提供 `onPayload` 时绕过缓存，避免调用方就地改写污染后续回合。
 */

import { describe, expect, it } from "vitest";
import { convertToLlm } from "../../agent/transform.js";
import {
  cacheJsonFragment,
  fragmentHits,
  jsonFetchBody,
  LARGE_STRING_BYTES,
  serializeJsonBody,
} from "../json-body.js";
import type {
  Api,
  AssistantMessage,
  Message,
  Model,
  StreamOptions,
  ToolResultMessage,
  UserMessage,
} from "../types.js";
import { buildAnthropicRequest } from "./anthropic-request.js";
import { buildGoogleRequest } from "./google-request.js";
import { buildOpenAIRequest } from "./openai-request.js";
import { buildResponsesRequest } from "./openai-responses-request.js";

function makeModel(api: Api, id: string, extra: Partial<Model> = {}): Model {
  return {
    id,
    name: id,
    provider: "p",
    api,
    baseUrl: "https://example.test/v1",
    input: ["text", "image"],
    reasoning: true,
    maxTokens: 4096,
    ...extra,
  };
}

function opts(extra: Partial<StreamOptions> = {}): StreamOptions {
  return {
    signal: new AbortController().signal,
    apiKey: "sk-test",
    sessionId: "sess-prefix-cache",
    thinkingLevel: "low",
    cacheRetention: "short",
    ...extra,
  };
}

async function fetchToBuffer(body: unknown): Promise<{ buf: Buffer; contentLength?: number }> {
  const { body: payload, contentLength } = jsonFetchBody(body);
  if (typeof payload === "string") {
    return {
      buf: Buffer.from(payload, "utf8"),
      ...(contentLength !== undefined ? { contentLength } : {}),
    };
  }
  const chunks: Uint8Array[] = [];
  for await (const chunk of payload) chunks.push(chunk);
  return {
    buf: Buffer.concat(chunks),
    ...(contentLength !== undefined ? { contentLength } : {}),
  };
}

function assistantTurn(index: number, model: Model): AssistantMessage {
  return {
    role: "assistant",
    content: [
      { type: "text", text: `Calling tool #${index}` },
      { type: "toolCall", id: `call_${index}`, name: "read", arguments: { path: `f${index}.txt` } },
    ],
    api: model.api,
    provider: model.provider,
    model: model.id,
    usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15 },
    stopReason: "toolUse",
    timestamp: 100 + index,
  };
}

function toolTurn(index: number, text: string): ToolResultMessage {
  return {
    role: "toolResult",
    toolCallId: `call_${index}`,
    toolName: "read",
    content: [{ type: "text", text }],
    isError: false,
    timestamp: 200 + index,
  };
}

describe("不可变历史消息前缀缓存", () => {
  it("convertToLlm 跨回合保持未变动历史消息的对象身份（===）", () => {
    const model = makeModel("openai-responses", "gpt-5");
    const u0: UserMessage = { role: "user", content: "start", timestamp: 1 };
    const a0 = assistantTurn(0, model);
    const t0 = toolTurn(0, "output 0");
    const a1 = assistantTurn(1, model);
    const t1 = toolTurn(1, "output 1");

    const turn1 = convertToLlm([u0, a0, t0], { provider: model.provider, model: model.id });
    const turn2 = convertToLlm([u0, a0, t0, a1, t1], {
      provider: model.provider,
      model: model.id,
    });
    expect(turn1[0]).toBe(u0);
    expect(turn1[1]).toBe(a0);
    expect(turn1[2]).toBe(t0);
    expect(turn2[0]).toBe(turn1[0]);
    expect(turn2[1]).toBe(turn1[1]);
    expect(turn2[2]).toBe(turn1[2]);
  });

  const cases: {
    name: string;
    model: Model;
    build: (model: Model, messages: Message[], o?: StreamOptions) => Record<string, unknown>;
  }[] = [
    {
      name: "anthropic-messages",
      model: makeModel("anthropic-messages", "claude-sonnet-4-6"),
      build: (m, messages, o = opts()) => buildAnthropicRequest(m, { messages }, o).body,
    },
    {
      name: "openai-completions (anthropic cache_control)",
      model: makeModel("openai-completions", "anthropic/claude-sonnet-4-6", {
        compat: { cacheControlFormat: "anthropic" },
      }),
      build: (m, messages, o = opts()) => buildOpenAIRequest(m, { messages }, o).body,
    },
    {
      name: "openai-responses",
      model: makeModel("openai-responses", "gpt-5"),
      build: (m, messages, o = opts()) => buildResponsesRequest(m, { messages }, o).body,
    },
    {
      name: "google-generative-ai",
      model: makeModel("google-generative-ai", "gemini-3-flash-preview"),
      build: (m, messages, o = opts()) => buildGoogleRequest(m, { messages }, o).body,
    },
  ];

  for (const { name, model, build } of cases) {
    it(`${name}：跨多轮复用缓存片段，serializeJsonBody 与 jsonFetchBody 逐字节一致`, async () => {
      const messages: Message[] = [
        { role: "system", sections: { preamble: "You are ama." }, timestamp: 0 },
        { role: "user", content: "Begin task", timestamp: 1 },
      ];
      let totalHits = 0;

      for (let step = 0; step < 5; step++) {
        messages.push(assistantTurn(step, model));
        messages.push(
          toolTurn(step, `step ${step}: 中文\n"quoted"\\slash\n` + "a".repeat(20 * 1024)),
        );
        const body = build(model, messages);
        const want = Buffer.from(JSON.stringify(body), "utf8");

        const before = fragmentHits.count;
        const gotBuf = serializeJsonBody(body);
        const sent = await fetchToBuffer(body);
        totalHits += fragmentHits.count - before;

        expect(gotBuf.equals(want)).toBe(true);
        expect(sent.buf.equals(want)).toBe(true);
        if (want.length >= LARGE_STRING_BYTES) {
          expect(sent.contentLength).toBe(want.length);
        }
      }
      // 第 2..5 轮均命中了历史前缀缓存
      expect(totalHits).toBeGreaterThan(10);
    });
  }

  it("提供 onPayload 时绕过前缀缓存，外部就地修改不会污染后续请求", () => {
    const model = makeModel("anthropic-messages", "claude-sonnet-4-6");
    const messages: Message[] = [
      { role: "user", content: "first", timestamp: 1 },
      assistantTurn(0, model),
      toolTurn(0, "ok"),
      { role: "user", content: "second", timestamp: 2 },
    ];
    const req1 = buildAnthropicRequest(model, { messages }, opts({ onPayload: (p) => p }));
    ((req1.body["messages"] as Record<string, unknown>[])[0] as Record<string, unknown>)[
      "content"
    ] = "MUTATED";

    const req2 = buildAnthropicRequest(model, { messages }, opts());
    const serialized = serializeJsonBody(req2.body).toString("utf8");
    expect(serialized).toContain('"first"');
    expect(serialized).not.toContain("MUTATED");
  });

  it("cacheJsonFragment 对单条大对象与数组都能逐字节精确复用", async () => {
    const frag = cacheJsonFragment({
      role: "tool",
      content: 'line1\n"line2" 中文 😀 ' + "z".repeat(40 * 1024),
    });
    const body1 = { items: [frag, { tail: 1 }] };
    const body2 = { items: [frag, { tail: 2 }] };
    const want1 = Buffer.from(JSON.stringify(body1), "utf8");
    const want2 = Buffer.from(JSON.stringify(body2), "utf8");

    expect(serializeJsonBody(body1).equals(want1)).toBe(true);
    const before = fragmentHits.count;
    expect(serializeJsonBody(body2).equals(want2)).toBe(true);
    expect(fragmentHits.count).toBeGreaterThan(before);
    expect((await fetchToBuffer(body2)).buf.equals(want2)).toBe(true);
  });
});
