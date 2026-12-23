import { spawn } from "node:child_process";
import { join } from "node:path";
import type { Readable } from "node:stream";
import { reportFailure } from "@/lib/http/failure";

const MAX_OUTPUT = 16 * 1024;
const MAX_ACTIVE = 2;
const MAX_WAITING = 8;
const unavailable = "The Python worker is unavailable.";
const busy = "Python is busy. Try again shortly.";
const slowStart = "Python took too long to start. Try again shortly.";
const timedOut = "Python calculation timed out.";
const cancelled = () => new DOMException("Python calculation cancelled.", "AbortError");

// Each request loads the interpreter in a fresh process: a 28 MB WebAssembly
// module, seconds of CPU on a fast host and several times that on a small or
// busy one. The start has its own allowance, so that a slow start is never
// reported as a slow calculation. The calculation itself is limited by Monty
// (0.5 s) and, from the moment the worker reports that the interpreter is
// loaded, by runMs. A request waits up to queueMs for one of the two workers.
export type PythonLimits = { startupMs: number; runMs: number; queueMs: number };
const defaults: PythonLimits = { startupMs: 30_000, runMs: 3_000, queueMs: 20_000 };

// Share capacity across Next route bundles, never sessions or user data.
const key = Symbol.for("flatclaw.flatcode.python.queue");
type Slots = { active: number; waiting: Array<() => void> };
const slots = (globalThis as typeof globalThis & { [key]?: Slots })[key] ??= { active: 0, waiting: [] };

// A conservative subset for calculations, not the sandbox. Allow only simple
// single-line imports. These reserved words also apply in strings and comments.
const safeImport = /^(?:import[ \t]+(?:math|statistics|decimal)|from[ \t]+(?:math|statistics|decimal)[ \t]+import[ \t]+[a-zA-Z]\w*)(?:[ \t]+as[ \t]+[a-zA-Z]\w*)?$/;

// Operators need to know that the worker failed and how. The kind is one of our
// own labels and the helper keeps only the type and system code of an error,
// so neither carries Python source, output or an abort reason.
const report = (kind: string, error?: unknown) => reportFailure(`Python worker ${kind}`, error);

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
      // Descriptor 3 carries one byte from the worker when the interpreter is loaded.
      env: { NODE_ENV: "production" }, stdio: ["pipe", "pipe", "ignore", "pipe"], windowsHide: true,
      signal, killSignal: "SIGKILL",
    });
  } catch (error) {
    report("could not be started", error);
    throw new Error(unavailable);
  }
}

// Wait for a worker instead of failing at once: a model often asks for several
// calculations in one step, and each one spends seconds loading the interpreter.
function acquire(signal: AbortSignal, queueMs: number): Promise<void> {
  if (slots.active < MAX_ACTIVE) {
    slots.active++;
    return Promise.resolve();
  }
  if (slots.waiting.length >= MAX_WAITING) return Promise.reject(new Error(busy));
  return new Promise<void>((resolve, reject) => {
    const settle = () => {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
    };
    // release() hands its slot over, so the count of active workers stays the same.
    const granted = () => {
      settle();
      resolve();
    };
    const leave = (error: Error) => {
      const at = slots.waiting.indexOf(granted);
      if (at < 0) return;
      slots.waiting.splice(at, 1);
      settle();
      reject(error);
    };
    const abort = () => leave(cancelled());
    const timer = setTimeout(() => leave(new Error(busy)), queueMs);
    signal.addEventListener("abort", abort, { once: true });
    slots.waiting.push(granted);
  });
}

function release() {
  const next = slots.waiting.shift();
  if (next) next();
  else slots.active--;
}

function calculate(code: string, signal: AbortSignal, { startupMs, runMs }: PythonLimits) {
  const child = launch(signal);
  const { stdin, stdout } = child;
  const ready = child.stdio[3] as Readable | null | undefined;
  if (!stdin || !stdout || !ready) {
    child.kill("SIGKILL");
    report("started without its pipes");
    throw new Error(unavailable);
  }
  return new Promise<string>((resolve, reject) => {
    const output = Buffer.alloc(MAX_OUTPUT);
    let size = 0;
    let failed: string | undefined;
    let expired: "start" | "run" | undefined;
    const kill = () => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
    };
    const stop = (kind: string) => (error?: unknown) => {
      if (!failed && !signal.aborted) report(kind, error);
      failed ??= kind;
      kill();
    };
    const expire = (phase: "start" | "run") => () => {
      expired ??= phase;
      kill();
    };
    let timer = setTimeout(expire("start"), startupMs);
    ready.on("error", stop("lost its ready pipe"));
    ready.once("data", () => {
      clearTimeout(timer);
      timer = setTimeout(expire("run"), runMs);
    });
    // An abort arrives here as an error too; the close handler reports it as cancelled.
    child.on("error", (error) => {
      if (!failed && !signal.aborted) report("failed", error);
      failed ??= "failed";
    });
    stdin.on("error", stop("lost its input pipe"));
    stdout.on("error", stop("lost its output pipe"));
    stdout.on("data", (chunk: Buffer) => {
      if (size + chunk.length > MAX_OUTPUT) return stop("wrote more than the output limit")();
      size += chunk.copy(output, size);
    });
    // Hold the slot through abort/timeout until the process and pipes close.
    // Never forward a worker diagnostic, partial result or abort reason.
    child.once("close", (status, killedBy) => {
      clearTimeout(timer);
      if (signal.aborted) return reject(cancelled());
      if (failed) return reject(new Error(unavailable));
      // A worker that finished by itself is valid even if a deadline passed as it exited.
      if (status === 0) return resolve(output.toString("utf8", 0, size));
      if (expired === "start") {
        report(`did not load the interpreter within ${startupMs} ms`);
        return reject(new Error(slowStart));
      }
      if (expired === "run" || status === 12) return reject(new Error(timedOut));
      if (status === 10) return reject(new Error("Python failed. Check syntax and supported operations."));
      if (status === 11) return reject(new Error("Python exceeded a memory, recursion or output limit."));
      report(`ended with ${killedBy ?? `status ${status}`}`);
      reject(new Error(unavailable));
    });
    stdin.end(code);
  });
}

export async function python(code: string, signal: AbortSignal, limits: Partial<PythonLimits> = {}): Promise<string> {
  if (signal.aborted) throw cancelled();
  if (typeof code !== "string" || code.length > 8_000 || Buffer.byteLength(code) > 8_000 || !code.trim() || !code.isWellFormed()) {
    throw new Error("Provide Python code up to 8000 UTF-8 bytes.");
  }
  const source = code.normalize("NFKC");
  if (/__|\b(?:eval|exec|compile)\b|\\[\r\n]/.test(source) ||
      source.split(/[\r\n]/).some(line => /\bimport\b/.test(line) && !safeImport.test(line.trim()))) {
    throw new Error("Use simple math, statistics or decimal imports only. Dynamic code is disabled.");
  }
  const applied = { ...defaults, ...limits };
  await acquire(signal, applied.queueMs);
  try {
    return await calculate(code, signal, applied);
  } finally {
    release();
  }
}
