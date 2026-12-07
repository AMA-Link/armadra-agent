/**
 * Bundle 体积预算、冷启动快速路径与旁路 quickjs.wasm 加载回归守护。
 */

import { spawn } from "node:child_process";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it } from "vitest";
import { createTmpHome, type TmpHome } from "../helpers/tmp-home.js";
import { BUNDLE, hasBundle, jsonLines, runAma, type SpawnResult } from "./spawn.js";

const ROOT = fileURLToPath(new URL("../..", import.meta.url));
const BUNDLE_DIR = dirname(BUNDLE);
const SIBLING_WASM = join(BUNDLE_DIR, "quickjs.wasm");
const ASSET_WASM = join(ROOT, "assets", "quickjs", "quickjs.wasm");
const MAX_BUNDLE_BYTES = Math.floor(2.6 * 1024 * 1024);
const CODEMODE_SCRIPT = fileURLToPath(
  new URL("../fixtures/scripts/codemode-parallel.json", import.meta.url),
);

const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")) as {
  version: string;
};

let home: TmpHome | undefined;
let isolatedDir: string | undefined;

afterEach(() => {
  home?.cleanup();
  home = undefined;
  if (isolatedDir !== undefined) {
    rmSync(isolatedDir, { recursive: true, force: true });
    isolatedDir = undefined;
  }
});

function runBundleAt(
  bundlePath: string,
  h: TmpHome,
  argv: string[],
  env: Record<string, string> = {},
): Promise<SpawnResult> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [bundlePath, ...argv], {
      cwd: h.cwd,
      env: { ...h.env, AMA_NO_LOCAL_PROBE: "1", ...env },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d: Buffer) => (stdout += d.toString("utf8")));
    child.stderr.on("data", (d: Buffer) => (stderr += d.toString("utf8")));
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      reject(new Error(`isolated ama 超时：${argv.join(" ")}\n${stderr}`));
    }, 15_000);
    child.on("error", reject);
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
    child.stdin.end("");
  });
}

describe.skipIf(!hasBundle)("e2e：bundle 体积预算、冷启动与旁路 quickjs.wasm 加载", () => {
  it("dist/bundle/ama.cjs 体积 < 2.6 MiB、带 shebang，且 quickjs.wasm 旁路存放未 base64 内联", () => {
    const bundleBytes = statSync(BUNDLE).size;
    expect(bundleBytes).toBeGreaterThan(100 * 1024);
    expect(bundleBytes).toBeLessThan(MAX_BUNDLE_BYTES);

    const bundleText = readFileSync(BUNDLE, "utf8");
    expect(bundleText.startsWith("#!/usr/bin/env node\n")).toBe(true);

    expect(existsSync(SIBLING_WASM)).toBe(true);
    const siblingBuf = readFileSync(SIBLING_WASM);
    const assetBuf = readFileSync(ASSET_WASM);
    // WebAssembly 二进制魔数 \0asm
    expect(siblingBuf.subarray(0, 4).equals(Buffer.from([0x00, 0x61, 0x73, 0x6d]))).toBe(true);
    expect(siblingBuf.equals(assetBuf)).toBe(true);
    // 防止回归成把 quickjs.wasm base64 内联进 ama.cjs（取头部 64 字节 base64 特征串校验）
    const wasmHeadBase64 = assetBuf.subarray(0, 48).toString("base64");
    expect(bundleText).not.toContain(wasmHeadBase64);
  });

  it("--version / -v 快速路径输出精确版本号、无 stderr、不建配置目录", async () => {
    home = createTmpHome();
    const configDir = join(home.root, "cold-config");
    for (const flag of ["--version", "-v"]) {
      const r = await runAma(home, [flag], {
        env: { AMA_CONFIG_DIR: configDir, AMA_NO_INIT: "" },
      });
      expect(r.code).toBe(0);
      expect(r.stdout).toBe(`${pkg.version}\n`);
      expect(r.stderr).toBe("");
      expect(existsSync(configDir)).toBe(false);
    }
  });

  it("--help / -h 快速路径输出帮助文本、无 stderr、不建配置目录", async () => {
    home = createTmpHome();
    const configDir = join(home.root, "help-config");
    for (const flag of ["--help", "-h"]) {
      const r = await runAma(home, [flag], {
        env: { AMA_CONFIG_DIR: configDir, AMA_NO_INIT: "" },
      });
      expect(r.code).toBe(0);
      expect(r.stdout).toContain("ama");
      expect(r.stdout).toContain("--model");
      expect(r.stdout).toContain("--version");
      expect(r.stdout).toContain("--help");
      expect(r.stderr).toBe("");
      expect(existsSync(configDir)).toBe(false);
    }
  });

  it("独立目录仅放置 ama.cjs + 旁路 quickjs.wasm（无 assets 目录）时，QuickJS codemode 正常执行", async () => {
    home = createTmpHome();
    home.write("home/.config/ama/config.json", {
      version: 1,
      permission: { allow: ["codemode"] },
      codemode: { engine: "quickjs" },
    });
    home.write("work/README.md", "# demo\nline 2\nline 3\n");
    home.write("work/notes.md", "TODO one\nTODO two\n");

    isolatedDir = mkdtempSync(join(tmpdir(), "ama-bundle-qjs-"));
    const isolatedBinDir = join(isolatedDir, "bin");
    mkdirSync(isolatedBinDir, { recursive: true });
    const isolatedBundle = join(isolatedBinDir, "ama.cjs");
    copyFileSync(BUNDLE, isolatedBundle);
    copyFileSync(SIBLING_WASM, join(isolatedBinDir, "quickjs.wasm"));

    const r = await runBundleAt(
      isolatedBundle,
      home,
      [
        "-p",
        "summarize",
        "--model",
        "fake/echo",
        "--tools-preset",
        "codemode",
        "--output-format",
        "stream-json",
      ],
      { AMA_FAKE_SCRIPT: CODEMODE_SCRIPT },
    );
    expect(r.code, r.stderr).toBe(0);
    const events = jsonLines(r.stdout);
    const outer = events.find(
      (e) => e["type"] === "tool_execution_end" && e["toolName"] === "codemode",
    );
    expect(outer).toBeDefined();
    expect(outer?.["isError"]).not.toBe(true);
    const content = (outer?.["result"] as { content: string }).content;
    expect(content).toMatch(
      /^Script completed in \d+\.\d\ds\n\nREADME lines: 3\nTODO hits: 2\nmarkdown files: 2$/,
    );
  });

  it("独立目录缺失 quickjs.wasm 时，QuickJS codemode 返回明确错误而不产生未捕获崩溃", async () => {
    home = createTmpHome();
    home.write("home/.config/ama/config.json", {
      version: 1,
      permission: { allow: ["codemode"] },
      codemode: { engine: "quickjs" },
    });
    home.write("work/README.md", "# demo\n");

    isolatedDir = mkdtempSync(join(tmpdir(), "ama-bundle-no-wasm-"));
    const isolatedBundle = join(isolatedDir, "ama.cjs");
    copyFileSync(BUNDLE, isolatedBundle);

    const r = await runBundleAt(
      isolatedBundle,
      home,
      [
        "-p",
        "summarize",
        "--model",
        "fake/echo",
        "--tools-preset",
        "codemode",
        "--output-format",
        "stream-json",
      ],
      { AMA_FAKE_SCRIPT: CODEMODE_SCRIPT },
    );
    expect(r.code, r.stderr).toBe(0);
    expect(r.stderr).not.toContain("未捕获");
    const events = jsonLines(r.stdout);
    const outer = events.find(
      (e) => e["type"] === "tool_execution_end" && e["toolName"] === "codemode",
    );
    expect(outer).toBeDefined();
    expect(outer?.["isError"]).toBe(true);
    const content = (outer?.["result"] as { content: string }).content;
    expect(content).toContain("codemode QuickJS wasm not found");
  });
});
