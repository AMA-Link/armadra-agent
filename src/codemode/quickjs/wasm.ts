/**
 * QuickJS 引擎的资源定位：编译好的 `WebAssembly.Module`（进程内缓存，传给每个 worker）与 worker 入口。[#290]
 *
 * - `quickjs.wasm` 延迟到首次运行 QuickJS codemode 时才从磁盘读取（不内联进 `ama.cjs`，避免每次 CLI 启动解析
 *   851 KB base64）：按顺序找同目录 `quickjs.wasm`（独立发布 / `dist/bundle/quickjs.wasm`）、上两级
 *   `assets/quickjs/quickjs.wasm`（npm 包里的 `dist/bundle/ama.cjs`）与上三级 `assets/quickjs/quickjs.wasm`
 *   （tsc 产物 `dist/codemode/quickjs/wasm.js` 与源码树）；
 * - worker 入口：bundle 内嵌为 `__AMA_QUICKJS_WORKER_SOURCE__`（体积小，无额外文件），否则同目录 `worker.js` / `worker.ts`。
 */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

declare const __AMA_QUICKJS_WORKER_SOURCE__: string | undefined;

let compiled: Promise<WebAssembly.Module> | undefined;

/** 定位 quickjs.wasm 磁盘路径；找不到时抛错。 */
export function resolveQuickjsWasmPath(moduleUrl: string = import.meta.url): string {
  const here = dirname(fileURLToPath(moduleUrl));
  const candidates = [
    join(here, "quickjs.wasm"),
    join(here, "..", "..", "assets", "quickjs", "quickjs.wasm"),
    join(here, "..", "..", "..", "assets", "quickjs", "quickjs.wasm"),
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  throw new Error(
    `codemode QuickJS wasm not found (looked in ${candidates.join(", ")}); ` +
      "put quickjs.wasm from the release next to ama.cjs, or set codemode.engine to node",
  );
}

/** wasm 字节：按需从磁盘读取。 */
export function readQuickjsWasm(moduleUrl: string = import.meta.url): Buffer {
  return readFileSync(resolveQuickjsWasmPath(moduleUrl));
}

/** 编译一次，之后每个 worker 复用（`WebAssembly.Module` 可经 workerData 结构化克隆）。 */
export function quickjsModule(): Promise<WebAssembly.Module> {
  compiled ??= WebAssembly.compile(readQuickjsWasm()).catch((error: unknown) => {
    compiled = undefined;
    throw error;
  });
  return compiled;
}

/** worker 的启动方式：bundle 里是内嵌源码（eval worker），否则是文件。 */
export type WorkerSource = { eval: true; code: string } | { eval: false; file: URL };

export function resolveQuickjsWorker(moduleUrl: string = import.meta.url): WorkerSource {
  if (typeof __AMA_QUICKJS_WORKER_SOURCE__ !== "undefined") {
    return { eval: true, code: __AMA_QUICKJS_WORKER_SOURCE__ };
  }
  const here = dirname(fileURLToPath(moduleUrl));
  for (const name of ["worker.js", "worker.ts"]) {
    if (existsSync(join(here, name))) return { eval: false, file: new URL(name, moduleUrl) };
  }
  throw new Error("codemode QuickJS worker not found (build the package first)");
}
