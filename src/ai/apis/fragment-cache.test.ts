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

  describe("交错 toolCall / toolResult 与混合图文消息：缓存与非缓存逐字节一致", () => {
    const smallPng =
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=";
    const largeImageData = "A".repeat(LARGE_STRING_BYTES + 1024);

    function mixedUserTurn(step: number): UserMessage {
      return {
        role: "user",
        content: [
          { type: "text", text: `Turn ${step}: 请查看截图 😀 "quoted"\\path` },
          {
            type: "image",
            mimeType: "image/png",
            data: step === 0 ? largeImageData : smallPng,
          },
          { type: "text", text: `Follow-up note #${step}` },
        ],
        timestamp: 10 + step * 10,
      };
    }

    function parallelAssistantTurn(step: number, model: Model): AssistantMessage {
      return {
        role: "assistant",
        content: [
          { type: "text", text: `Inspecting step ${step}` },
          {
            type: "toolCall",
            id: `call_${step}_a`,
            name: "read",
            arguments: { path: `src/file_${step}.ts`, range: [1, 40] },
          },
          {
            type: "toolCall",
            id: `call_${step}_b`,
            name: "screenshot",
            arguments: { target: `view_${step}` },
          },
        ],
        api: model.api,
        provider: model.provider,
        model: model.id,
        usage: { input: 20, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 30 },
        stopReason: "toolUse",
        timestamp: 11 + step * 10,
      };
    }

    function toolResultPair(step: number): ToolResultMessage[] {
      return [
        {
          role: "toolResult",
          toolCallId: `call_${step}_a`,
          toolName: "read",
          content: [
            {
              type: "text",
              text: `file_${step}: 中文输出 🚀\n"escaped"\\n\n` + "b".repeat(8 * 1024),
            },
          ],
          isError: step % 2 === 1,
          timestamp: 12 + step * 10,
        },
        {
          role: "toolResult",
          toolCallId: `call_${step}_b`,
          toolName: "screenshot",
          content: [
            { type: "text", text: `captured view_${step}` },
            { type: "image", mimeType: "image/png", data: smallPng },
          ],
          isError: false,
          timestamp: 13 + step * 10,
        },
      ];
    }

    const interleavedBuilders: {
      name: string;
      model: Model;
      build: (model: Model, messages: Message[], o?: StreamOptions) => Record<string, unknown>;
    }[] = [
      ...cases,
      {
        name: "openai-completions (standard)",
        model: makeModel("openai-completions", "gpt-4o"),
        build: (m, messages, o = opts()) => buildOpenAIRequest(m, { messages }, o).body,
      },
      {
        name: "google-generative-ai (gemini-2.5 image fallback)",
        model: makeModel("google-generative-ai", "gemini-2.5-flash"),
        build: (m, messages, o = opts()) => buildGoogleRequest(m, { messages }, o).body,
      },
    ];

    for (const { name, model, build } of interleavedBuilders) {
      it(`${name}：交错 toolCall + toolResult + 混合图文在 2..N 轮命中缓存且与非缓存逐字节相同`, async () => {
        const messages: Message[] = [
          { role: "system", sections: { preamble: "System instructions." }, timestamp: 0 },
        ];

        for (let step = 0; step < 4; step++) {
          messages.push(mixedUserTurn(step));
          messages.push(parallelAssistantTurn(step, model));
          messages.push(...toolResultPair(step));

          const cachedBody = build(model, messages, opts());
          const uncachedBody = build(model, messages, opts({ onPayload: (p) => p }));
          const wantUncached = Buffer.from(JSON.stringify(uncachedBody), "utf8");

          const hitsBefore = fragmentHits.count;
          const gotBuf = serializeJsonBody(cachedBody);
          const sent = await fetchToBuffer(cachedBody);
          const turnHits = fragmentHits.count - hitsBefore;

          expect(gotBuf.equals(wantUncached)).toBe(true);
          expect(sent.buf.equals(wantUncached)).toBe(true);
          if (wantUncached.length >= LARGE_STRING_BYTES) {
            expect(sent.contentLength).toBe(wantUncached.length);
          }
          // 第 2..N 轮（step >= 1）每轮都必须命中历史片段缓存
          if (step >= 1) {
            expect(turnHits).toBeGreaterThan(0);
          }
        }
      });
    }
  });

  describe("系统提示变更与 cache_control 断点移动不返回陈旧字节", () => {
    for (const { name, model, build } of cases) {
      it(`${name}：修改 system 提示后与非缓存结果逐字节一致且不含旧系统提示`, async () => {
        const history: Message[] = [
          { role: "user", content: "initial request", timestamp: 1 },
          assistantTurn(0, model),
          toolTurn(0, "tool output 0"),
        ];

        const turn1Messages: Message[] = [
          { role: "system", sections: { preamble: "SYSTEM_PROMPT_V1" }, timestamp: 0 },
          ...history,
        ];
        const body1 = build(model, turn1Messages, opts());
        const want1 = Buffer.from(
          JSON.stringify(build(model, turn1Messages, opts({ onPayload: (p) => p }))),
          "utf8",
        );
        expect(serializeJsonBody(body1).equals(want1)).toBe(true);
        expect(want1.toString("utf8")).toContain("SYSTEM_PROMPT_V1");

        // 下一轮追加新消息，同时改写 system preamble 并增加新 section
        history.push(assistantTurn(1, model), toolTurn(1, "tool output 1"));
        const turn2Messages: Message[] = [
          {
            role: "system",
            sections: { preamble: "SYSTEM_PROMPT_V2", extra: "UPDATED_RULE" },
            timestamp: 0,
          },
          ...history,
        ];

        const hitsBefore = fragmentHits.count;
        const body2 = build(model, turn2Messages, opts());
        const uncached2 = build(model, turn2Messages, opts({ onPayload: (p) => p }));
        const want2 = Buffer.from(JSON.stringify(uncached2), "utf8");
        const gotBuf2 = serializeJsonBody(body2);
        const sent2 = await fetchToBuffer(body2);

        expect(gotBuf2.equals(want2)).toBe(true);
        expect(sent2.buf.equals(want2)).toBe(true);
        expect(fragmentHits.count).toBeGreaterThan(hitsBefore);
        const utf8 = gotBuf2.toString("utf8");
        expect(utf8).toContain("SYSTEM_PROMPT_V2");
        expect(utf8).toContain("UPDATED_RULE");
        expect(utf8).not.toContain("SYSTEM_PROMPT_V1");
      });
    }

    it("Anthropic 与 OpenAI(anthropic cache_control)：断点随回合移动与切换 retention（short/long/none）无陈旧断点", async () => {
      const cacheControlCases = [
        {
          name: "anthropic-messages",
          model: makeModel("anthropic-messages", "claude-sonnet-4-6", {
            baseUrl: "https://api.anthropic.com",
          }),
          build: (m: Model, messages: Message[], o: StreamOptions) =>
            buildAnthropicRequest(m, { messages }, o).body,
        },
        {
          name: "openai-completions (anthropic cache_control)",
          model: makeModel("openai-completions", "anthropic/claude-sonnet-4-6", {
            baseUrl: "https://openrouter.ai/api/v1",
            compat: { cacheControlFormat: "anthropic", supportsLongCacheRetention: true },
          }),
          build: (m: Model, messages: Message[], o: StreamOptions) =>
            buildOpenAIRequest(m, { messages }, o).body,
        },
      ];

      for (const { model, build } of cacheControlCases) {
        const u0: UserMessage = { role: "user", content: "user zero", timestamp: 1 };
        const a0 = assistantTurn(0, model);
        const t0 = toolTurn(0, "result zero");
        const a1 = assistantTurn(1, model);
        const t1 = toolTurn(1, "result one");
        const u1: UserMessage = { role: "user", content: "user one", timestamp: 500 };

        const stages: {
          messages: Message[];
          retention: NonNullable<StreamOptions["cacheRetention"]>;
        }[] = [
          {
            messages: [{ role: "system", sections: { preamble: "sys" }, timestamp: 0 }, u0, a0, t0],
            retention: "short",
          },
          {
            messages: [
              { role: "system", sections: { preamble: "sys" }, timestamp: 0 },
              u0,
              a0,
              t0,
              a1,
              t1,
            ],
            retention: "short",
          },
          {
            messages: [
              { role: "system", sections: { preamble: "sys" }, timestamp: 0 },
              u0,
              a0,
              t0,
              a1,
              t1,
              u1,
            ],
            retention: "long",
          },
          {
            messages: [
              { role: "system", sections: { preamble: "sys" }, timestamp: 0 },
              u0,
              a0,
              t0,
              a1,
              t1,
              u1,
            ],
            retention: "none",
          },
          {
            messages: [
              { role: "system", sections: { preamble: "sys" }, timestamp: 0 },
              u0,
              a0,
              t0,
              a1,
              t1,
              u1,
            ],
            retention: "short",
          },
        ];

        for (const { messages, retention } of stages) {
          const cached = build(model, messages, opts({ cacheRetention: retention }));
          const uncached = build(
            model,
            messages,
            opts({ cacheRetention: retention, onPayload: (p) => p }),
          );
          const want = Buffer.from(JSON.stringify(uncached), "utf8");
          const gotBuf = serializeJsonBody(cached);
          const sent = await fetchToBuffer(cached);

          expect(gotBuf.equals(want)).toBe(true);
          expect(sent.buf.equals(want)).toBe(true);
          if (retention === "none") {
            expect(gotBuf.toString("utf8")).not.toContain("cache_control");
          } else if (retention === "long") {
            expect(gotBuf.toString("utf8")).toContain('"ttl":"1h"');
          } else {
            expect(gotBuf.toString("utf8")).toContain('"cache_control"');
            expect(gotBuf.toString("utf8")).not.toContain('"ttl":"1h"');
          }
        }
      }
    });
  });
});
