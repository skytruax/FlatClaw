import { writeSync } from "node:fs";
import { text } from "node:stream/consumers";
import { CollectString, Monty, MontyComplete, MontyCrashedError, MontyRuntimeError } from "@pydantic/monty/wasm";

// One disposable process per request. The WASM worker has no WASI preopens,
// environment or socket imports. Never use the native/remote entrypoints here.
const output = new CollectString(16 * 1024);

// Apply the same byte budget to print and the trailing expression. Don't
// stringify an entire graph: a tiny list can reference itself or fan out.
/** @param {unknown} value */
function append(value, depth = 0) {
  if (depth > 32) throw new RangeError();
  /** @param {string} part */
  const write = part => output.write("stdout", part);
  if (value === null) write("None");
  else if (typeof value === "boolean") write(value ? "True" : "False");
  else if (typeof value === "number" || typeof value === "bigint") write(String(value));
  else if (typeof value === "string") {
    if (value.length > 16 * 1024) throw new RangeError();
    write(depth ? JSON.stringify(value) : value);
  } else if (Array.isArray(value) || value instanceof Map || value instanceof Set) {
    write(Array.isArray(value) ? "[" : "{");
    let first = true;
    for (const item of value) {
      if (!first) write(", ");
      first = false;
      if (value instanceof Map) {
        append(item[0], depth + 1);
        write(": ");
        append(item[1], depth + 1);
      } else append(item, depth + 1);
    }
    write(Array.isArray(value) ? "]" : "}");
  } else if (typeof value === "object" && "__monty_type__" in value && value.__monty_type__ === "Decimal" &&
             "value" in value && typeof value.value === "string") {
    write(value.value);
  } else throw new TypeError();
}

// Until the interpreter is loaded, a failure is ours and not the caller's code.
let loaded = false;
try {
  const code = await text(process.stdin);
  const pool = await Monty.create({ maxProcesses: 1, requestTimeout: 1, feedDurationLimitGrace: 0.25 });
  try {
    const session = await pool.checkout({
      assertMessageAnnotations: false,
      osPolicy: { datetime: new Date(0), sleep: "zero", randomStart: { seed: 0 } },
      limits: {
        maxFeedDurationSecs: 0.5, maxMemory: 4 * 1024 * 1024, maxRecursionDepth: 64,
        maxSuspensions: 0, maxTotalSleepSecs: 0,
      },
    });
    try {
      // Loading is the slow part and has its own allowance in the parent. One
      // byte on descriptor 3 starts the parent's clock for the calculation.
      writeSync(3, "\n");
      loaded = true;
      // Never answer a lookup, non-bundled import, OS request or callback.
      // The capped collector replaces Monty's default stdout/stderr logging.
      const result = await session.feedStart(code, { printCallback: output });
      if (!(result instanceof MontyComplete)) throw new Error();
      if (result.output !== null || !output.output) append(result.output);
    } finally {
      await session.close();
    }
  } finally {
    await pool.close();
  }
  process.stdout.write(output.output);
} catch (error) {
  // The parent reports each status in fixed words; nothing of the error leaves this process.
  const type = error instanceof MontyRuntimeError ? error.exception.typeName : null;
  if (!loaded) process.exitCode = 13;
  else if (type === "TimeoutError" || (error instanceof MontyCrashedError && error.timedOut)) process.exitCode = 12;
  else if (type === "MemoryError" || type === "RecursionError" || error instanceof RangeError) process.exitCode = 11;
  else process.exitCode = 10;
}
