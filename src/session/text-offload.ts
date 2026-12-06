/**
 * 会话大文本 toolResult 卸载：已落盘的会话里，超过 {@link TEXT_OFFLOAD_BYTES} 的 `toolResult`
 * 文本块（或字符串 `content`）只在内存里保留行位置与预计算的 token / 字节元数据，正文改为透明的
 * 磁盘惰性 getter——读取 `.text` / `JSON.stringify` / `structuredClone` 都按需从 JSONL 原行回读，
 * 与原对象语义逐字节一致；`estimateMessageTokens` / `estimateContentTokens` / `planPrune` 直接
 * 使用预计算元数据，不触发回读、不在堆里常驻几十 MB 旧工具输出。
 *
 * - `--resume`（`SessionManager.open`）：逐行解析时立即卸载全部大文本 `toolResult`，堆峰值保持平坦；
 * - 长会话（`append` / `flush` / `setLeaf`）：被活动分支上 `context_edit` 改写或被 `compaction`
 *   之前的条目立即卸载（不改原有消息对象，避免影响其它持有者）；
 * - `original(entry)`（`getEntries` / `fork`）：从文件回读普通数据对象（不带惰性 getter）；
 * - 读不回（文件被外部改写 / 删除）：通过告警通道告警一次，就地退化为 `""`，不抛错、不重复告警。
 */

import { internImage } from "../ai/image-intern.js";
import type {
  ContentBlock,
  ImageBlock,
  Message,
  TextBlock,
  ToolResultMessage,
} from "../ai/types.js";
import { collectContextEdits } from "./projection.js";
import type { CompactionEntry, SessionEntry } from "./types.js";
import { PENDING_WARNINGS, readLineAt, type LineLocator } from "./offload.js";

/** 超过该 UTF-16 长度（32 KiB）的 `toolResult` 文本才卸载。 */
export const TEXT_OFFLOAD_BYTES = 32 * 1024;

/** 卸载文本的预计算元数据（24 字节，替代数十 KB 字符串驻留）。 */
export interface OffloadedTextMeta {
  readonly wide: number;
  readonly narrow: number;
  readonly bytes: number;
  readonly length: number;
}

const metaMap = new WeakMap<object, OffloadedTextMeta>();

/** 与 compaction/estimate.ts 同口径的宽字符判定（session 层不 import compaction）。 */
function isWideCode(code: number): boolean {
  return (
    (code >= 0x4e00 && code <= 0x9fff) ||
    (code >= 0x3400 && code <= 0x4dbf) ||
    (code >= 0xf900 && code <= 0xfaff) ||
    (code >= 0x3040 && code <= 0x30ff) ||
    (code >= 0x31f0 && code <= 0x31ff) ||
    (code >= 0xac00 && code <= 0xd7af) ||
    (code >= 0x1100 && code <= 0x11ff) ||
    (code >= 0x3130 && code <= 0x318f) ||
    (code >= 0x3000 && code <= 0x303f) ||
    (code >= 0xff00 && code <= 0xffef)
  );
}

function measureText(text: string): OffloadedTextMeta {
  let wide = 0;
  let narrow = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x1100) narrow++;
    else if (code >= 0xd840 && code <= 0xd87f) {
      wide++;
      i++;
    } else if (isWideCode(code)) wide++;
    else narrow++;
  }
  return { wide, narrow, bytes: Buffer.byteLength(text, "utf8"), length: text.length };
}

/** 对象的卸载文本元数据（`TextBlock` 或字符串 `content` 被卸载的 `ToolResultMessage`）。 */
export function offloadedTextMeta(target: object): OffloadedTextMeta | undefined {
  return metaMap.get(target);
}

/** `content` 是惰性 getter（被卸载的字符串）时返回 true，不触发 getter。 */
export function hasLazyContent(message: object): boolean {
  return Object.getOwnPropertyDescriptor(message, "content")?.get !== undefined;
}

/**
 * 若 `toolResult` 含已卸载文本，直接用预计算字节数算出 `contentToText` 的 UTF-8 字节数（不读盘）；
 * 不含卸载文本时返回 undefined，交由调用方照常处理。
 */
export function offloadedContentBytes(message: ToolResultMessage): number | undefined {
  const direct = metaMap.get(message);
  if (direct !== undefined) return direct.bytes;
  if (hasLazyContent(message)) return undefined;
  const content = message.content;
  if (!Array.isArray(content)) return undefined;
  let hasOffloaded = false;
  let bytes = 0;
  for (let i = 0; i < content.length; i++) {
    const block = content[i];
    if (block === undefined) continue;
    if (i > 0) bytes += 1; // "\n" 分隔符
    if (block.type === "text") {
      const meta = metaMap.get(block);
      if (meta !== undefined) {
        hasOffloaded = true;
        bytes += meta.bytes;
      } else {
        bytes += Buffer.byteLength(block.text, "utf8");
      }
    } else {
      bytes += Buffer.byteLength(`[image ${block.mimeType}]`, "utf8");
    }
  }
  return hasOffloaded ? bytes : undefined;
}

function isToolResultEntry(entry: SessionEntry): entry is SessionEntry & {
  type: "message";
  message: ToolResultMessage;
} {
  return entry.type === "message" && entry.message.role === "toolResult";
}

function isLargeTextBlock(block: unknown): block is TextBlock {
  if (typeof block !== "object" || block === null) return false;
  if ((block as { type?: unknown }).type !== "text") return false;
  const desc = Object.getOwnPropertyDescriptor(block, "text");
  if (desc?.get !== undefined) return true;
  return typeof desc?.value === "string" && desc.value.length >= TEXT_OFFLOAD_BYTES;
}

/** `toolResult` 条目含达到阈值的文本块或字符串 `content`（不触发已有 getter）。 */
export function hasLargeToolText(entry: SessionEntry): boolean {
  if (!isToolResultEntry(entry)) return false;
  const message = entry.message;
  const desc = Object.getOwnPropertyDescriptor(message, "content");
  if (desc?.get !== undefined) return true;
  const content = desc?.value;
  if (typeof content === "string") return content.length >= TEXT_OFFLOAD_BYTES;
  return Array.isArray(content) && content.some(isLargeTextBlock);
}

/** 复制 `ToolResultMessage` 除 `content` 外的全部自有属性（不触发 `content` getter）。 */
export function cloneToolResultWithoutContent(
  message: ToolResultMessage,
  content: string | ContentBlock[],
): ToolResultMessage {
  const copy: Record<string, unknown> = {};
  for (const key of Object.keys(message)) {
    if (key === "content") copy["content"] = content;
    else copy[key] = (message as unknown as Record<string, unknown>)[key];
  }
  if (!("content" in copy)) copy["content"] = content;
  return copy as unknown as ToolResultMessage;
}

function isImageBlock(block: unknown): block is ImageBlock {
  return (
    typeof block === "object" &&
    block !== null &&
    (block as { type?: unknown }).type === "image" &&
    typeof (block as { data?: unknown }).data === "string"
  );
}

/** 收集活动分支上已退出上下文的条目 id：被 `context_edit` 改写的 + 最新 `compaction` 保留区之前的。 */
function inactiveBranchIds(branch: readonly SessionEntry[]): Set<string> {
  const ids = new Set<string>();
  const edits = collectContextEdits(branch);
  for (const entry of branch) {
    if (edits.has(entry.id)) ids.add(entry.id);
  }
  let compactionAt = -1;
  for (let i = branch.length - 1; i >= 0; i--) {
    if (branch[i]?.type === "compaction") {
      compactionAt = i;
      break;
    }
  }
  if (compactionAt >= 0) {
    const compaction = branch[compactionAt] as CompactionEntry;
    const keptStart = branch.findIndex((entry) => entry.id === compaction.firstKeptEntryId);
    const cutoff = keptStart >= 0 && keptStart < compactionAt ? keptStart : compactionAt;
    for (let i = 0; i < cutoff; i++) {
      const entry = branch[i];
      if (entry !== undefined) ids.add(entry.id);
    }
  }
  return ids;
}

export class TextOffload {
  /** 含大文本 toolResult 条目的行位置（只有已落盘的条目才有）。 */
  private readonly locators = new Map<string, LineLocator>();
  private readonly offloaded = new Set<string>();
  private readonly failed = new Set<string>();

  private warn: ((message: string) => void) | undefined;
  private readonly pending: string[] = [];
  private dropped = 0;

  constructor(warn?: (message: string) => void) {
    this.warn = warn;
  }

  /** 接上（或换掉）告警通道；之前缓冲的告警按序冲出。 */
  setWarn(warn: (message: string) => void): void {
    this.warn = warn;
    const pending = this.pending.splice(0);
    if (this.dropped > 0)
      pending.push(`and ${this.dropped} more session entries could not be read back`);
    this.dropped = 0;
    for (const message of pending) warn(message);
  }

  /** 记下条目的行位置；不含大文本 toolResult 的条目忽略。 */
  track(entry: SessionEntry, locator: LineLocator): void {
    if (hasLargeToolText(entry)) this.locators.set(entry.id, locator);
  }

  /**
   * 读文件时逐行调用（`SessionManager.open`）：记下行位置并就地把大文本换成透明磁盘惰性 getter
   * （刚解析出的对象，别处没有引用）。
   */
  load(file: string, line: SessionEntry, locator: LineLocator): void {
    if (typeof line.id !== "string" || !isToolResultEntry(line)) return;
    if (!hasLargeToolText(line)) return;
    this.locators.set(line.id, locator);
    this.installLazy(file, line, locator, true);
    this.offloaded.add(line.id);
  }

  isOffloaded(id: string): boolean {
    return this.offloaded.has(id);
  }

  /** 已卸载大文本的条目数（测试与诊断用）。 */
  get size(): number {
    return this.offloaded.size;
  }

  /** 把条目里的大文本换成惰性 getter（不改原有 message 对象）；无行位置或已卸载时返回 false。 */
  offload(file: string, entry: SessionEntry): boolean {
    if (!isToolResultEntry(entry) || this.offloaded.has(entry.id)) return false;
    const locator = this.locators.get(entry.id);
    if (locator === undefined || !hasLargeToolText(entry)) return false;
    this.installLazy(file, entry, locator, false);
    this.offloaded.add(entry.id);
    return true;
  }

  /** 按活动分支卸载：被 `context_edit` 改写或已被 `compaction` 摘要替代的大文本 `toolResult` 立即卸载。 */
  sync(
    file: string,
    branch: readonly SessionEntry[],
    index: ReadonlyMap<string, SessionEntry>,
  ): void {
    if (this.locators.size === 0) return;
    for (const id of inactiveBranchIds(branch)) {
      if (this.offloaded.has(id) || !this.locators.has(id)) continue;
      const entry = index.get(id);
      if (entry !== undefined) this.offload(file, entry);
    }
  }

  /** 原文：已卸载的条目从文件读一份普通对象副本（不带惰性 getter），否则原样返回。 */
  original(file: string, entry: SessionEntry): SessionEntry {
    if (!this.offloaded.has(entry.id)) return entry;
    const copy = this.readEntry(file, entry.id);
    if (copy === undefined) return this.materializeFallback(entry);
    if (copy.type === "message") {
      const content = (copy.message as { content?: unknown }).content;
      if (Array.isArray(content)) {
        for (let i = 0; i < content.length; i++) {
          const block = content[i];
          if (isImageBlock(block)) content[i] = internImage(block);
        }
      }
    }
    return copy;
  }

  private installLazy(
    file: string,
    entry: SessionEntry & { type: "message"; message: ToolResultMessage },
    locator: LineLocator,
    inPlace: boolean,
  ): void {
    const message = entry.message;
    const contentDesc = Object.getOwnPropertyDescriptor(message, "content");
    if (contentDesc?.get !== undefined) return;
    const content = contentDesc?.value;
    if (typeof content === "string") {
      if (content.length < TEXT_OFFLOAD_BYTES) return;
      const meta = measureText(content);
      const target = inPlace ? message : cloneToolResultWithoutContent(message, "");
      Object.defineProperty(target, "content", {
        enumerable: true,
        configurable: true,
        get: () => this.readStringContent(file, entry.id, locator, target),
      });
      metaMap.set(target, meta);
      if (!inPlace) (entry as { message: Message }).message = target;
      return;
    }
    if (!Array.isArray(content)) return;
    const blocks = inPlace ? (content as ContentBlock[]) : [...(content as ContentBlock[])];
    for (let i = 0; i < blocks.length; i++) {
      const block = blocks[i];
      if (!isLargeTextBlock(block)) continue;
      const textDesc = Object.getOwnPropertyDescriptor(block, "text");
      if (textDesc?.get !== undefined) continue;
      const raw = textDesc?.value;
      if (typeof raw !== "string" || raw.length < TEXT_OFFLOAD_BYTES) continue;
      const meta = measureText(raw);
      const lazyBlock: TextBlock = inPlace ? block : { ...block, text: "" };
      const blockIndex = i;
      Object.defineProperty(lazyBlock, "text", {
        enumerable: true,
        configurable: true,
        get: () => this.readBlockText(file, entry.id, locator, blockIndex, lazyBlock),
      });
      metaMap.set(lazyBlock, meta);
      blocks[i] = lazyBlock;
    }
    if (!inPlace) {
      (entry as { message: Message }).message = cloneToolResultWithoutContent(message, blocks);
    }
  }

  private readStringContent(
    file: string,
    entryId: string,
    locator: LineLocator,
    target: ToolResultMessage,
  ): string {
    const line = this.readAt(file, entryId, locator);
    const content =
      line !== undefined && isToolResultEntry(line) ? line.message.content : undefined;
    if (typeof content === "string") return content;
    this.fail(file, entryId, new Error("line content is not a string"));
    Object.defineProperty(target, "content", {
      value: "",
      writable: true,
      enumerable: true,
      configurable: true,
    });
    metaMap.delete(target);
    return "";
  }

  private readBlockText(
    file: string,
    entryId: string,
    locator: LineLocator,
    blockIndex: number,
    target: TextBlock,
  ): string {
    const line = this.readAt(file, entryId, locator);
    const content =
      line !== undefined && isToolResultEntry(line) ? line.message.content : undefined;
    const block = Array.isArray(content) ? content[blockIndex] : undefined;
    if (block?.type === "text" && typeof block.text === "string") return block.text;
    this.fail(file, entryId, new Error("line text block does not match"));
    Object.defineProperty(target, "text", {
      value: "",
      writable: true,
      enumerable: true,
      configurable: true,
    });
    metaMap.delete(target);
    return "";
  }

  private readEntry(file: string, entryId: string): SessionEntry | undefined {
    const locator = this.locators.get(entryId);
    if (locator === undefined) {
      this.fail(file, entryId, new Error("no line locator"));
      return undefined;
    }
    return this.readAt(file, entryId, locator);
  }

  private readAt(file: string, entryId: string, locator: LineLocator): SessionEntry | undefined {
    if (this.failed.has(entryId)) return undefined;
    try {
      const line = readLineAt(file, locator) as SessionEntry;
      if (line.id !== entryId || !isToolResultEntry(line)) {
        throw new Error("line does not match the entry");
      }
      return line;
    } catch (error) {
      this.fail(file, entryId, error);
      return undefined;
    }
  }

  private fail(file: string, entryId: string, error: unknown): void {
    if (this.failed.has(entryId)) return;
    this.failed.add(entryId);
    this.locators.delete(entryId);
    this.offloaded.delete(entryId);
    this.report(`cannot read session entry ${entryId} back from ${file}: ${String(error)}`);
  }

  /** 回读失败时返回不含惰性 getter 的占位副本。 */
  private materializeFallback(entry: SessionEntry): SessionEntry {
    if (!isToolResultEntry(entry)) return entry;
    const message = entry.message;
    if (hasLazyContent(message)) {
      return { ...entry, message: cloneToolResultWithoutContent(message, "") };
    }
    if (!Array.isArray(message.content)) return entry;
    const content = message.content.map((block) => {
      if (block.type !== "text") return block;
      const desc = Object.getOwnPropertyDescriptor(block, "text");
      return desc?.get !== undefined ? { ...block, text: "" } : block;
    });
    return { ...entry, message: cloneToolResultWithoutContent(message, content) };
  }

  private report(message: string): void {
    if (this.warn !== undefined) this.warn(message);
    else if (this.pending.length < PENDING_WARNINGS) this.pending.push(message);
    else this.dropped++;
  }
}
