/** [#349] 失败文本 → `error_kind` / `status`。 */

import { describe, expect, it } from "vitest";
import { errorKindOf, statusOf } from "./error-kind.js";

describe("errorKindOf", () => {
  it("额度：429 带额度词记 quota，402 记 quota", () => {
    expect(errorKindOf("429 You exceeded your current quota, please check your plan")).toEqual({
      errorKind: "quota",
      status: 429,
    });
    expect(errorKindOf("402 Payment Required")).toEqual({ errorKind: "quota", status: 402 });
    expect(errorKindOf("Your credit balance is too low")).toEqual({ errorKind: "quota" });
  });

  it("限流：429 / 529 / rate limit / too many requests", () => {
    expect(errorKindOf("429 Too Many Requests")).toEqual({
      errorKind: "rate_limited",
      status: 429,
    });
    expect(errorKindOf("529 overloaded: rate limit")).toEqual({
      errorKind: "rate_limited",
      status: 529,
    });
    expect(errorKindOf("HTTP 429: slow down")).toEqual({
      errorKind: "rate_limited",
      status: 429,
    });
  });

  it("认证：401 / 403 / invalid api key / unauthorized", () => {
    expect(errorKindOf("401 Unauthorized")).toEqual({ errorKind: "auth", status: 401 });
    expect(errorKindOf("Incorrect API key provided")).toEqual({ errorKind: "auth" });
    expect(errorKindOf("status: 403 forbidden")).toEqual({ errorKind: "auth", status: 403 });
  });

  it("判不出类别：只给读得出的状态；没有文本给空对象", () => {
    expect(errorKindOf("500 Internal Server Error")).toEqual({ status: 500 });
    expect(errorKindOf("fetch failed")).toEqual({});
    expect(errorKindOf(undefined)).toEqual({});
    expect(statusOf("200 tokens left")).toBeUndefined();
  });
});
