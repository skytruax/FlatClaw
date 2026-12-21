import { spawn } from "node:child_process";
import { join } from "node:path";

const MAX_OUTPUT = 16 * 1024;
const unavailable = "The Python worker is unavailable.";
const cancelled = () => new DOMException("Python calculation cancelled.", "AbortError");

// Share capacity across Next route bundles, never sessions or user data.
const key = Symbol.for("flatclaw.flatcode.python");
const slots = (globalThis as typeof globalThis & { [key]?: { active: number } })[key] ??= { active: 0 };

// A conservative subset for calculations, not the sandbox. Allow only simple
// single-line imports. These reserved words also apply in strings and comments.
const safeImport = /^(?:import[ \t]+(?:math|statistics|decimal)|from[ \t]+(?:math|statistics|decimal)[ \t]+import[ \t]+[a-zA-Z]\w*)(?:[ \t]+as[ \t]+[a-zA-Z]\w*)?$/;

function launch(signal: AbortSignal) {
  // Next standalone must trace this fixed entry and the three runtime packages
  // below. No shell, user-controlled argv, NODE_OPTIONS or inherited SDK hooks.
  const root = process.cwd();
  try {
    return spawn(process.execPath, [
      "--permission", "--allow-worker", "--no-addons", "--no-warnings",
      `--allow-fs-read=${join(root, "node_modules/@pydantic/monty")}`,
      `--allow-fs-read=${join(root, "node_modules/@bytecodealliance/preview2-shim")}`,
      `--allow-fs-read=${join(root, "node_modules/@opentelemetry/api")}`,
      "--disallow-code-generation-from-strings", "--disable-proto=throw",
      // Independent of Monty's Python heap, cap WASM allocations at 512 x
      // 64 KiB per linear memory, including compilation and buffered output.
      "--wasm-max-mem-pages=512", "--max-old-space-size=48", "--max-semi-space-size=4",
      join(root, "lib/flatcode/python-worker.mjs"),
    ], {
      ...(process.geteuid?.() === 0 ? { uid: 65534, gid: 65534 } : {}),
      env: { NODE_ENV: "production" }, stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
      signal, timeout: 4_000, killSignal: "SIGKILL",
    });
  } catch {
    throw new Error(unavailable);
  }
}

export async function python(code: string, signal: AbortSignal): Promise<string> {
  if (signal.aborted) throw cancelled();
  if (typeof code !== "string" || code.length > 8_000 || Buffer.byteLength(code) > 8_000 || !code.trim() || !code.isWellFormed()) {
    throw new Error("Provide Python code up to 8000 UTF-8 bytes.");
  }
  const source = code.normalize("NFKC");
  if (/__|\b(?:eval|exec|compile)\b|\\[\r\n]/.test(source) ||
      source.split(/[\r\n]/).some(line => /\bimport\b/.test(line) && !safeImport.test(line.trim()))) {
    throw new Error("Use simple math, statistics or decimal imports only. Dynamic code is disabled.");
  }
  if (slots.active >= 2) throw new Error("Python is busy. Try again shortly.");
  slots.active++;
  try {
    const child = launch(signal);
    return await new Promise<string>((resolve, reject) => {
      const output = Buffer.alloc(MAX_OUTPUT);
      let size = 0;
      let failed = false;
      const stop = () => {
        failed = true;
        if (!child.killed) child.kill("SIGKILL");
      };
      child.on("error", () => { failed = true; });
      child.stdin.on("error", stop);
      child.stdout.on("error", stop);
      child.stdout.on("data", (chunk: Buffer) => {
        if (size + chunk.length > MAX_OUTPUT) return stop();
        size += chunk.copy(output, size);
      });
      // Hold the slot through abort/timeout until the process and pipes close.
      // Never forward a worker diagnostic, partial result or abort reason.
      child.once("close", (status, killedBy) => {
        if (signal.aborted) return reject(cancelled());
        if (failed) return reject(new Error(unavailable));
        if (status === 0) return resolve(output.toString("utf8", 0, size));
        if (status === 10) return reject(new Error("Python failed. Check syntax and supported operations."));
        if (status === 11) return reject(new Error("Python exceeded a memory, recursion or output limit."));
        if (status === 12 || killedBy === "SIGKILL") return reject(new Error("Python calculation timed out."));
        reject(new Error(unavailable));
      });
      child.stdin.end(code);
    });
  } finally {
    slots.active--;
  }
}
