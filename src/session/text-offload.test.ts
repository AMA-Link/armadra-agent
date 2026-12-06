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

import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
});
