/**
 * 大文本 toolResult 卸载测试（src/session/text-offload.ts）：
 * - open()（--resume）逐行卸载 ≥ TEXT_OFFLOAD_BYTES 的 toolResult 文本块与字符串 content；
 * - 透明回读：直接访问、JSON.stringify、structuredClone、投影、getEntries、fork 均逐字节一致；
 * - 估算与裁剪零回读：estimateMessageTokens / estimateContentTokens / planPrune 用预计算元数据，
 *   不触发磁盘回读且与原文估算完全一致（含 CJK 宽字符与代理对）；
 * - 长会话：context_edit（prune）与 compaction 保留区之前的大文本 toolResult 自动卸载，且不改原引用；
 * - 文件损坏：告警一次、退化为空串、不抛错；
 * - 堆占用验证：打开多条 MB 级 toolResult 会话时常驻堆显著低于原始文本大小。
 */

import { mkdtempSync, readFileSync, rmSync, truncateSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import type { ContentBlock, TextBlock, ToolResultMessage } from "../ai/types.js";
import { estimateContentTokens, estimateMessageTokens } from "../compaction/estimate.js";
import { planPrune, prunePolicy } from "../compaction/prune-tier.js";
import { SessionManager } from "./manager.js";
import { migrateSessionLines } from "./migrate.js";
import { buildProjection } from "./projection.js";
import { readSessionLines } from "./store.js";
import { TEXT_OFFLOAD_BYTES, offloadedContentBytes, offloadedTextMeta } from "./text-offload.js";
import type { SessionEntry } from "./types.js";

const root = mkdtempSync(join(tmpdir(), "ama-text-offload-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));
let seq = 0;
const freshDir = (): string => join(root, `s${seq++}`);

function bigText(tag: string, chars = TEXT_OFFLOAD_BYTES + 2048): string {
  const unit = `${tag}: 中文测试 😀 0123456789 abcdefghijklmnopqrstuvwxyz\n`;
  return unit.repeat(Math.ceil(chars / unit.length));
}

function toolResultBlock(id: string, text: string): ToolResultMessage {
  return {
    role: "toolResult",
    toolCallId: id,
    toolName: "read",
    content: [{ type: "text", text }],
    isError: false,
    timestamp: 1,
  };
}

function toolResultString(id: string, text: string): ToolResultMessage {
  return {
    role: "toolResult",
    toolCallId: id,
    toolName: "bash",
    content: text,
    isError: false,
    timestamp: 2,
  };
}

function isGetter(obj: object, prop: string): boolean {
  return Object.getOwnPropertyDescriptor(obj, prop)?.get !== undefined;
}

describe("TextOffload 大文本 toolResult 卸载", () => {
  it("open() 卸载 ≥ 32 KiB 的 toolResult（块与字符串），小结果与非 toolResult 不动，读取与序列化逐字节一致", () => {
    const dir = freshDir();
    const created = SessionManager.create(dir, "/work");
    const big1 = bigText("block1");
    const big2 = bigText("str2");
    const small = "small result";
    const bigUser = bigText("user-msg");

    const u = created.append({
      type: "message",
      message: { role: "user", content: bigUser, timestamp: 1 },
    });
    const t1 = created.append({ type: "message", message: toolResultBlock("c1", big1) });
    const t2 = created.append({ type: "message", message: toolResultString("c2", big2) });
    const tSmall = created.append({ type: "message", message: toolResultBlock("c3", small) });
    created.flush();
    const file = created.file()!;
    created.close();

    const opened = SessionManager.open(file);
    expect(opened.offloadedTextCount()).toBe(2);
    expect(opened.offloadedCount()).toBe(0);

    // 确认内存里挂的是惰性 getter，不是直接持有的大字符串
    const e1 = opened.getEntry(t1.id) as SessionEntry & {
      type: "message";
      message: ToolResultMessage;
    };
    const e2 = opened.getEntry(t2.id) as SessionEntry & {
      type: "message";
      message: ToolResultMessage;
    };
    const eSmall = opened.getEntry(tSmall.id) as SessionEntry & {
      type: "message";
      message: ToolResultMessage;
    };
    const eUser = opened.getEntry(u.id)!;

    const block1 = (e1.message.content as ContentBlock[])[0] as TextBlock;
    expect(isGetter(block1, "text")).toBe(true);
    expect(isGetter(e2.message, "content")).toBe(true);
    expect(isGetter((eSmall.message.content as ContentBlock[])[0] as TextBlock, "text")).toBe(
      false,
    );
    expect(isGetter((eUser as { message: object }).message, "content")).toBe(false);

    // 透明读取、JSON.stringify、structuredClone、投影、getEntries、fork 全部一致
    expect(block1.text).toBe(big1);
    expect(e2.message.content).toBe(big2);
    expect(JSON.stringify(e1)).toBe(JSON.stringify(t1));
    expect(JSON.stringify(e2)).toBe(JSON.stringify(t2));
    expect(structuredClone(e1)).toEqual(t1);
    expect(structuredClone(e2)).toEqual(t2);

    const fromFile = migrateSessionLines(readSessionLines(file).lines).entries;
    const rawEntries = opened.getEntries().entries;
    expect(rawEntries).toEqual(fromFile);
    // getEntries 返回独立普通对象，不含惰性 getter
    const rawT1 = rawEntries.find((e) => e.id === t1.id) as typeof e1;
    const rawT2 = rawEntries.find((e) => e.id === t2.id) as typeof e2;
    expect(isGetter((rawT1.message.content as ContentBlock[])[0] as TextBlock, "text")).toBe(false);
    expect(isGetter(rawT2.message, "content")).toBe(false);

    // fork 写出完整原文到新文件，并在新文件上同样卸载
    const forked = opened.fork(opened.leafId()!);
    expect(readFileSync(forked.file()!, "utf8")).toContain(JSON.stringify(big1).slice(1, 200));
    expect(forked.getEntries().entries).toEqual(fromFile);
    forked.close();
    opened.close();
  });

  it("estimateMessageTokens / estimateContentTokens / planPrune 直接使用预计算元数据，不触发磁盘回读", () => {
    const dir = freshDir();
    const created = SessionManager.create(dir, "/work");
    const big1 = bigText("est1");
    const big2 = bigText("est2");
    const plain1 = toolResultBlock("c1", big1);
    const plain2 = toolResultString("c2", big2);
    const wantTokens1 = estimateMessageTokens(plain1);
    const wantTokens2 = estimateMessageTokens(plain2);
    const wantBytes1 = Buffer.byteLength(big1, "utf8");
    const wantBytes2 = Buffer.byteLength(big2, "utf8");

    created.append({ type: "message", message: { role: "user", content: "go", timestamp: 0 } });
    const e1 = created.append({ type: "message", message: plain1 });
    const e2 = created.append({ type: "message", message: plain2 });
    created.flush();
    const file = created.file()!;
    created.close();

    const warnings: string[] = [];
    const opened = SessionManager.open(file, { warn: (m) => warnings.push(m) });
    // 删除文件：如果估算或无 outputDir 裁剪触发了回读，会告警且拿到空串
    rmSync(file, { force: true });

    const m1 = (opened.getEntry(e1.id) as { message: ToolResultMessage }).message;
    const m2 = (opened.getEntry(e2.id) as { message: ToolResultMessage }).message;
    expect(offloadedTextMeta((m1.content as ContentBlock[])[0] as TextBlock)).toBeDefined();
    expect(offloadedTextMeta(m2)).toBeDefined();
    expect(offloadedContentBytes(m1)).toBe(wantBytes1);
    expect(offloadedContentBytes(m2)).toBe(wantBytes2);
    expect(estimateMessageTokens(m1)).toBe(wantTokens1);
    expect(estimateContentTokens(m1.content)).toBe(wantTokens1);
    expect(estimateMessageTokens(m2)).toBe(wantTokens2);

    const items = buildProjection(opened.branch()).items;
    const plan = planPrune(items, {
      policy: { ...prunePolicy(100_000), keepResults: 0, protectTokens: 0, clearAtLeast: 100 },
    });
    expect(plan.items).toHaveLength(2);
    expect(plan.items[0]?.originalBytes).toBe(wantBytes1);
    expect(plan.items[1]?.originalBytes).toBe(wantBytes2);
    // 整个过程中从未尝试回读磁盘
    expect(warnings).toEqual([]);
    opened.close();
  });

  it("长会话：context_edit（prune）与 compaction 保留区之前自动卸载，不改原引用，rewind 后可透明回读", () => {
    const dir = freshDir();
    const m = SessionManager.create(dir, "/work");
    m.flush();
    const big1 = bigText("live1");
    const big2 = bigText("live2");
    const msg1 = toolResultBlock("c1", big1);
    const msg2 = toolResultString("c2", big2);

    const e1 = m.append({ type: "message", message: msg1 });
    const e2 = m.append({ type: "message", message: msg2 });
    const before = m.leafId()!;
    expect(m.offloadedTextCount()).toBe(0);

    // 1. prune context_edit 触发 e1 卸载
    m.append({
      type: "context_edit",
      targetId: e1.id,
      replacement: "[pruned]",
      reason: "prune",
    });
    expect(m.offloadedTextCount()).toBe(1);
    // 原先持有的 msg1 引用未被改动
    expect(isGetter((msg1.content as ContentBlock[])[0] as TextBlock, "text")).toBe(false);
    expect(((msg1.content as ContentBlock[])[0] as TextBlock).text).toBe(big1);
    // 条目上的新 message 已挂惰性 getter
    const stored1 = (m.getEntry(e1.id) as { message: ToolResultMessage }).message;
    expect(isGetter((stored1.content as ContentBlock[])[0] as TextBlock, "text")).toBe(true);
    expect(((stored1.content as ContentBlock[])[0] as TextBlock).text).toBe(big1);

    // 2. compaction 触发保留区之前的 e2 卸载
    const kept = m.append({
      type: "message",
      message: { role: "user", content: "next", timestamp: 3 },
    });
    m.append({
      type: "compaction",
      summary: "summary",
      firstKeptEntryId: kept.id,
      tokensBefore: 50_000,
    });
    expect(m.offloadedTextCount()).toBe(2);
    const stored2 = (m.getEntry(e2.id) as { message: ToolResultMessage }).message;
    expect(isGetter(stored2, "content")).toBe(true);
    expect(stored2.content).toBe(big2);

    // 3. rewind 回到编辑与压缩之前，投影仍能透明读回完整原文
    m.setLeaf(before);
    const projected = buildProjection(m.branch()).messages;
    expect(((projected[0] as ToolResultMessage).content as TextBlock[])[0]?.text).toBe(big1);
    expect((projected[1] as ToolResultMessage).content).toBe(big2);
    m.close();
  });

  it("文件被外部改写：告警一次、退化为空串、不抛错；setWarn 后接可冲出缓冲告警", () => {
    const dir = freshDir();
    const created = SessionManager.create(dir, "/work");
    const e1 = created.append({
      type: "message",
      message: toolResultBlock("c1", bigText("corrupt")),
    });
    created.flush();
    const file = created.file()!;
    created.close();

    const opened = SessionManager.open(file);
    writeFileSync(file, "{}\n".repeat(4), "utf8");
    const block = (
      (opened.getEntry(e1.id) as { message: ToolResultMessage }).message.content as TextBlock[]
    )[0]!;
    expect(block.text).toBe("");
    // 再次访问不再触发告警
    expect(block.text).toBe("");
    const warnings: string[] = [];
    opened.setWarn((msg) => warnings.push(msg));
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(new RegExp(`^cannot read session entry ${e1.id} back from `));
    opened.close();
  });

  it("打开 16 MB 大会话时，保留的 toolResult 文本不常驻堆内存", () => {
    const dir = freshDir();
    const created = SessionManager.create(dir, "/work");
    const payloadSize = 64 * 1024;
    const count = 256; // 16 MB total text
    for (let i = 0; i < count; i++) {
      created.append({
        type: "message",
        message: toolResultBlock(`c_${i}`, `${i}_` + "x".repeat(payloadSize)),
      });
    }
    created.flush();
    const file = created.file()!;
    created.close();

    const gc = (globalThis as { gc?: () => void }).gc;
    gc?.();
    const before = process.memoryUsage().heapUsed;
    const opened = SessionManager.open(file);
    gc?.();
    const after = process.memoryUsage().heapUsed;

    expect(opened.offloadedTextCount()).toBe(count);
    // 抽样验证首尾可读回准确内容
    const first = (opened.entries()[0] as { message: ToolResultMessage }).message
      .content as TextBlock[];
    const last = (opened.entries().at(-1) as { message: ToolResultMessage }).message
      .content as TextBlock[];
    expect(first[0]?.text.startsWith("0_xxxx")).toBe(true);
    expect(last[0]?.text.startsWith(`${count - 1}_xxxx`)).toBe(true);
    expect(last[0]?.text.length).toBe(`${count - 1}_`.length + payloadSize);

    // 仅在暴露 gc 时严格断言堆增量远小于 16 MB（通常 < 2 MB）
    if (gc !== undefined) {
      expect(after - before).toBeLessThan(8 * 1024 * 1024);
    }
    opened.close();
  });

  it("多字节 CJK、CJK 扩展 B 与 4 字节 emoji（≥ 32 KiB）：bytes 与 .length 元数据精确，回读逐字节一致", () => {
    const dir = freshDir();
    const created = SessionManager.create(dir, "/work");

    // 1. 纯 BMP CJK：1 UTF-16 码元 = 3 UTF-8 字节
    const cjkChars = TEXT_OFFLOAD_BYTES + 123;
    const pureCjk = "中".repeat(cjkChars);
    expect(pureCjk.length).toBe(cjkChars);
    expect(Buffer.byteLength(pureCjk, "utf8")).toBe(cjkChars * 3);

    // 2. 纯 4 字节 emoji（代理对）：每 emoji 2 UTF-16 码元 = 4 UTF-8 字节
    const emojiCount = TEXT_OFFLOAD_BYTES / 2 + 100;
    const pureEmoji = "😀".repeat(emojiCount);
    expect(pureEmoji.length).toBe(emojiCount * 2);
    expect(Buffer.byteLength(pureEmoji, "utf8")).toBe(emojiCount * 4);

    // 3. 混合 BMP CJK + 补充平面 CJK 扩展 B（𠀀，U+20000，4 UTF-8 字节 / 2 UTF-16 码元）+ 4 字节 emoji + ASCII
    const mixedUnit = "中文测试𠀀😀🚀abc\n";
    const mixed = mixedUnit.repeat(Math.ceil((TEXT_OFFLOAD_BYTES + 512) / mixedUnit.length));
    expect(mixed.length).toBeGreaterThanOrEqual(TEXT_OFFLOAD_BYTES);
    expect(Buffer.byteLength(mixed, "utf8")).toBeGreaterThan(mixed.length);

    const plainCjk = toolResultBlock("mb-cjk", pureCjk);
    const plainEmoji = toolResultString("mb-emoji", pureEmoji);
    const plainMixed = toolResultBlock("mb-mixed", mixed);
    const wantTokensCjk = estimateMessageTokens(plainCjk);
    const wantTokensEmoji = estimateMessageTokens(plainEmoji);
    const wantTokensMixed = estimateMessageTokens(plainMixed);

    const eCjk = created.append({ type: "message", message: plainCjk });
    const eEmoji = created.append({ type: "message", message: plainEmoji });
    const eMixed = created.append({ type: "message", message: plainMixed });
    created.flush();
    const file = created.file()!;
    created.close();

    const opened = SessionManager.open(file);
    expect(opened.offloadedTextCount()).toBe(3);

    const mCjk = (opened.getEntry(eCjk.id) as { message: ToolResultMessage }).message;
    const mEmoji = (opened.getEntry(eEmoji.id) as { message: ToolResultMessage }).message;
    const mMixed = (opened.getEntry(eMixed.id) as { message: ToolResultMessage }).message;

    const blkCjk = (mCjk.content as ContentBlock[])[0] as TextBlock;
    const blkMixed = (mMixed.content as ContentBlock[])[0] as TextBlock;

    const metaCjk = offloadedTextMeta(blkCjk);
    const metaEmoji = offloadedTextMeta(mEmoji);
    const metaMixed = offloadedTextMeta(blkMixed);

    expect(metaCjk).toEqual({
      wide: cjkChars,
      narrow: 0,
      bytes: cjkChars * 3,
      length: cjkChars,
    });
    expect(metaEmoji).toEqual({
      wide: 0,
      narrow: emojiCount * 2,
      bytes: emojiCount * 4,
      length: emojiCount * 2,
    });
    expect(metaMixed).toBeDefined();
    expect(metaMixed?.length).toBe(mixed.length);
    expect(metaMixed?.bytes).toBe(Buffer.byteLength(mixed, "utf8"));
    expect(metaMixed!.bytes).toBeGreaterThan(metaMixed!.length);

    expect(offloadedContentBytes(mCjk)).toBe(Buffer.byteLength(pureCjk, "utf8"));
    expect(offloadedContentBytes(mEmoji)).toBe(Buffer.byteLength(pureEmoji, "utf8"));
    expect(offloadedContentBytes(mMixed)).toBe(Buffer.byteLength(mixed, "utf8"));

    expect(estimateMessageTokens(mCjk)).toBe(wantTokensCjk);
    expect(estimateContentTokens(mCjk.content)).toBe(wantTokensCjk);
    expect(estimateMessageTokens(mEmoji)).toBe(wantTokensEmoji);
    expect(estimateMessageTokens(mMixed)).toBe(wantTokensMixed);

    // 逐字节 UTF-8 回读校验
    expect(Buffer.from(blkCjk.text, "utf8").equals(Buffer.from(pureCjk, "utf8"))).toBe(true);
    expect(
      Buffer.from(mEmoji.content as string, "utf8").equals(Buffer.from(pureEmoji, "utf8")),
    ).toBe(true);
    expect(Buffer.from(blkMixed.text, "utf8").equals(Buffer.from(mixed, "utf8"))).toBe(true);
    opened.close();
  });

  it("rewind（setLeaf）到 compaction 与 prune 之前的分支后新建分叉并重开，已卸载 toolResult 完整回读", () => {
    const dir = freshDir();
    const m = SessionManager.create(dir, "/work");
    m.flush();
    const bigA = bigText("rewind-A");
    const bigB = bigText("rewind-B");

    m.append({ type: "message", message: { role: "user", content: "start", timestamp: 1 } });
    const eA = m.append({ type: "message", message: toolResultBlock("rw1", bigA) });
    const eB = m.append({ type: "message", message: toolResultString("rw2", bigB) });
    const rewindTarget = eB.id;

    // 触发 prune（卸载 eA）与 compaction（卸载 eB）
    m.append({
      type: "context_edit",
      targetId: eA.id,
      replacement: "[pruned]",
      reason: "prune",
    });
    const kept = m.append({
      type: "message",
      message: { role: "user", content: "after-prune", timestamp: 4 },
    });
    m.append({
      type: "compaction",
      summary: "compacted branch",
      firstKeptEntryId: kept.id,
      tokensBefore: 60_000,
    });
    expect(m.offloadedTextCount()).toBe(2);

    // rewind 到 prune / compaction 之前，并在新分支继续追加消息
    m.setLeaf(rewindTarget);
    m.append({ type: "message", message: { role: "user", content: "new-branch", timestamp: 5 } });

    const projected = buildProjection(m.branch()).messages;
    expect(projected).toHaveLength(4);
    expect(((projected[1] as ToolResultMessage).content as TextBlock[])[0]?.text).toBe(bigA);
    expect((projected[2] as ToolResultMessage).content).toBe(bigB);
    expect(JSON.stringify(projected[1])).toBe(JSON.stringify(toolResultBlock("rw1", bigA)));
    expect(JSON.stringify(projected[2])).toBe(JSON.stringify(toolResultString("rw2", bigB)));

    const file = m.file()!;
    m.close();

    // 重新打开持久化文件：leaf 指向新分支，两个大文本 toolResult 仍准确回读
    const reopened = SessionManager.open(file);
    const reopenedProjected = buildProjection(reopened.branch()).messages;
    expect(reopenedProjected).toHaveLength(4);
    expect(((reopenedProjected[1] as ToolResultMessage).content as TextBlock[])[0]?.text).toBe(
      bigA,
    );
    expect((reopenedProjected[2] as ToolResultMessage).content).toBe(bigB);
    reopened.close();
  });

  it("fork 与 JSON.stringify 产出纯独立字符串，不残留 getter 陷阱且脱离父文件后仍可读", () => {
    const dir = freshDir();
    const created = SessionManager.create(dir, "/work");
    const big1 = bigText("fork-block");
    const big2 = bigText("fork-str");
    const t1 = created.append({ type: "message", message: toolResultBlock("f1", big1) });
    const t2 = created.append({ type: "message", message: toolResultString("f2", big2) });
    created.append({
      type: "context_edit",
      targetId: t1.id,
      replacement: "[pruned]",
      reason: "prune",
    });
    created.flush();
    const parentFile = created.file()!;
    created.close();

    const opened = SessionManager.open(parentFile);
    expect(opened.offloadedTextCount()).toBe(2);

    // JSON.stringify -> JSON.parse 产出纯数据属性，无任何 getter
    const parsedT1 = JSON.parse(JSON.stringify(opened.getEntry(t1.id))) as {
      message: ToolResultMessage;
    };
    const parsedT2 = JSON.parse(JSON.stringify(opened.getEntry(t2.id))) as {
      message: ToolResultMessage;
    };
    const parsedBlock1 = (parsedT1.message.content as ContentBlock[])[0] as TextBlock;
    expect(isGetter(parsedBlock1, "text")).toBe(false);
    expect(isGetter(parsedT2.message, "content")).toBe(false);
    expect(parsedBlock1.text).toBe(big1);
    expect(parsedT2.message.content).toBe(big2);

    // fork 活跃分支（含被 prune 的 t1 与活跃的 t2）：
    // getEntries() 返回纯独立字符串无 getter；删除父文件后 forked 依然逐字节完整
    const forked = opened.fork(opened.leafId()!);
    const forkedEntries = forked.getEntries().entries;
    const fT1 = forkedEntries.find((e) => e.id === t1.id) as { message: ToolResultMessage };
    const fT2 = forkedEntries.find((e) => e.id === t2.id) as { message: ToolResultMessage };
    expect(isGetter((fT1.message.content as ContentBlock[])[0] as TextBlock, "text")).toBe(false);
    expect(isGetter(fT2.message, "content")).toBe(false);
    expect(
      offloadedTextMeta((fT1.message.content as ContentBlock[])[0] as TextBlock),
    ).toBeUndefined();
    expect(offloadedTextMeta(fT2.message)).toBeUndefined();

    // 活跃条目 t2 在 fork 后的 entries() 里也是纯字符串（未被 prune/compaction）
    const activeT2 = forked.getEntry(t2.id) as { message: ToolResultMessage };
    expect(isGetter(activeT2.message, "content")).toBe(false);
    expect(activeT2.message.content).toBe(big2);

    // 关闭并删除父会话文件：forked 的独立文件和内存对象不受影响
    opened.close();
    rmSync(parentFile, { force: true });
    expect(((fT1.message.content as ContentBlock[])[0] as TextBlock).text).toBe(big1);
    expect(fT2.message.content).toBe(big2);
    expect(JSON.parse(JSON.stringify(forked.getEntry(t1.id)))).toMatchObject({
      message: { content: [{ type: "text", text: big1 }] },
    });
    expect(JSON.parse(JSON.stringify(forked.getEntry(t2.id)))).toMatchObject({
      message: { content: big2 },
    });
    forked.close();
  });

  it("外部删除或截断文件：平滑退化为空串、不抛未捕获异常、每条只告警一次并清除 getter", () => {
    for (const mode of ["delete", "truncate-zero", "truncate-short"] as const) {
      const dir = freshDir();
      const created = SessionManager.create(dir, "/work");
      const eBlock = created.append({
        type: "message",
        message: toolResultBlock("deg1", bigText(`deg-blk-${mode}`)),
      });
      const eStr = created.append({
        type: "message",
        message: toolResultString("deg2", bigText(`deg-str-${mode}`)),
      });
      created.flush();
      const file = created.file()!;
      created.close();

      const warnings: string[] = [];
      const opened = SessionManager.open(file, { warn: (msg) => warnings.push(msg) });
      expect(opened.offloadedTextCount()).toBe(2);

      if (mode === "delete") rmSync(file, { force: true });
      else if (mode === "truncate-zero") truncateSync(file, 0);
      else truncateSync(file, 32);

      const mBlock = (opened.getEntry(eBlock.id) as { message: ToolResultMessage }).message;
      const mStr = (opened.getEntry(eStr.id) as { message: ToolResultMessage }).message;
      const blk = (mBlock.content as ContentBlock[])[0] as TextBlock;

      // 直接读取、二次读取与 JSON.stringify 均不抛错并退化为空串
      expect(blk.text).toBe("");
      expect(blk.text).toBe("");
      expect(mStr.content).toBe("");
      expect(mStr.content).toBe("");
      expect(isGetter(blk, "text")).toBe(false);
      expect(isGetter(mStr, "content")).toBe(false);
      expect(offloadedTextMeta(blk)).toBeUndefined();
      expect(offloadedTextMeta(mStr)).toBeUndefined();
      expect(JSON.parse(JSON.stringify(mBlock))).toMatchObject({
        content: [{ type: "text", text: "" }],
      });
      expect(JSON.parse(JSON.stringify(mStr))).toMatchObject({ content: "" });

      // getEntries 与 fork 也不抛错且返回无 getter 的空串副本
      const entries = opened.getEntries().entries;
      expect(entries).toHaveLength(2);
      const forked = opened.fork(eStr.id);
      const forkedStr = forked.getEntry(eStr.id) as { message: ToolResultMessage };
      expect(forkedStr.message.content).toBe("");
      expect(isGetter(forkedStr.message, "content")).toBe(false);

      // 每条失败的条目只告警一次
      expect(warnings).toHaveLength(2);
      expect(warnings.some((w) => w.includes(eBlock.id))).toBe(true);
      expect(warnings.some((w) => w.includes(eStr.id))).toBe(true);

      forked.close();
      opened.close();
    }
  });
});
