/**
 * 模型请求失败的结构化类别（#349，host-api 1.6）：`agent_end` / `auto_retry_start` 带 `error_kind`
 * （`quota` / `rate_limited` / `auth`）与 `status`（HTTP 状态），宿主据此把节点记为受阻并说明原因，
 * 不用再从错误文本里猜。
 *
 * 只看失败助手消息的 `errorMessage`（供应商错误已被 http 层格式化为「状态码 + 说明」）；判不出类别时
 * 不给 `error_kind`，只给读得出的 `status`。判定次序：额度 → 认证 → 限流（很多供应商额度用尽也回 429，
 * 文本里有额度词就是额度）。与重试分类（retry.ts）同源的措辞，但这里把「不可重试」的一族拆成额度与认证。
 */

export type ErrorKind = "quota" | "rate_limited" | "auth";

export interface ErrorKindInfo {
  errorKind?: ErrorKind;
  status?: number;
}

const QUOTA: readonly RegExp[] = [
  /insufficient[_ ]quota/i,
  /quota exceeded/i,
  /exceeded your (?:current )?quota/i,
  /billing/i,
  /monthly usage limit/i,
  /usage limit/i,
  /credit balance/i,
  /insufficient (?:funds|credits?|balance)/i,
  /\b402\b/,
];

const AUTH: readonly RegExp[] = [
  /invalid[_ ]api[_ ]key/i,
  /incorrect api key/i,
  /no[_ ]api[_ ]key/i,
  /\b(?:401|403)\b/,
  /unauthori[sz]ed/i,
  /authentication/i,
  /not logged in/i,
];

const RATE: readonly RegExp[] = [/\b(?:429|529)\b/, /rate[_ ]?limit/i, /too many requests/i];

/** 错误文本里的 HTTP 状态：开头的三位数，或 `status` / `HTTP` 之后的；认不出返回 undefined。 */
export function statusOf(text: string): number | undefined {
  const hit = /^\s*(\d{3})\b/.exec(text) ?? /\b(?:status|HTTP)\s*[:=]?\s*(\d{3})\b/i.exec(text);
  const value = hit?.[1] === undefined ? undefined : Number(hit[1]);
  return value !== undefined && value >= 400 && value <= 599 ? value : undefined;
}

/** 失败文本 → 结构化类别与状态；两者都没有时返回空对象。 */
export function errorKindOf(errorMessage: string | undefined): ErrorKindInfo {
  if (errorMessage === undefined || errorMessage === "") return {};
  const out: ErrorKindInfo = {};
  const kind = QUOTA.some((p) => p.test(errorMessage))
    ? "quota"
    : AUTH.some((p) => p.test(errorMessage))
      ? "auth"
      : RATE.some((p) => p.test(errorMessage))
        ? "rate_limited"
        : undefined;
  if (kind !== undefined) out.errorKind = kind;
  const status = statusOf(errorMessage);
  if (status !== undefined) out.status = status;
  return out;
}
