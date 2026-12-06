import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { readQuickjsWasm, resolveQuickjsWasmPath } from "./wasm.js";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ama-qjs-wasm-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("resolveQuickjsWasmPath / readQuickjsWasm", () => {
  it("优先读取同目录 quickjs.wasm（独立 bundle / dist/bundle）", () => {
    const bundleDir = join(root, "dist", "bundle");
    const assetsDir = join(root, "assets", "quickjs");
    mkdirSync(bundleDir, { recursive: true });
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(join(bundleDir, "quickjs.wasm"), Buffer.from("sibling"));
    writeFileSync(join(assetsDir, "quickjs.wasm"), Buffer.from("assets"));

    const entryUrl = pathToFileURL(join(bundleDir, "ama.cjs")).href;
    expect(resolveQuickjsWasmPath(entryUrl)).toBe(join(bundleDir, "quickjs.wasm"));
    expect(readQuickjsWasm(entryUrl).toString("utf8")).toBe("sibling");
  });

  it("同目录不存在时回退到 ../../assets/quickjs/quickjs.wasm（npm 包内的 dist/bundle/ama.cjs）", () => {
    const bundleDir = join(root, "dist", "bundle");
    const assetsDir = join(root, "assets", "quickjs");
    mkdirSync(bundleDir, { recursive: true });
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(join(assetsDir, "quickjs.wasm"), Buffer.from("pkg-assets"));

    const entryUrl = pathToFileURL(join(bundleDir, "ama.cjs")).href;
    expect(resolveQuickjsWasmPath(entryUrl)).toBe(join(assetsDir, "quickjs.wasm"));
    expect(readQuickjsWasm(entryUrl).toString("utf8")).toBe("pkg-assets");
  });

  it("再回退到 ../../../assets/quickjs/quickjs.wasm（tsc 产物与源码树）", () => {
    const srcDir = join(root, "dist", "codemode", "quickjs");
    const assetsDir = join(root, "assets", "quickjs");
    mkdirSync(srcDir, { recursive: true });
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(join(assetsDir, "quickjs.wasm"), Buffer.from("src-assets"));

    const entryUrl = pathToFileURL(join(srcDir, "wasm.js")).href;
    expect(resolveQuickjsWasmPath(entryUrl)).toBe(join(assetsDir, "quickjs.wasm"));
    expect(readQuickjsWasm(entryUrl).toString("utf8")).toBe("src-assets");
  });

  it("全部候选路径都不存在时抛出明确错误", () => {
    const emptyDir = join(root, "isolated", "dir");
    mkdirSync(emptyDir, { recursive: true });
    const entryUrl = pathToFileURL(join(emptyDir, "ama.cjs")).href;
    expect(() => resolveQuickjsWasmPath(entryUrl)).toThrow(/codemode QuickJS wasm not found/);
  });
});
