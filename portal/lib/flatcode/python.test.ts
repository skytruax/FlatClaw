import assert from "node:assert/strict";
import { getEventListeners } from "node:events";
import { test } from "node:test";
import { python } from "./python";

const run = (code: string) => python(code, new AbortController().signal);

test("runs calculations in Monty, collecting print and the final expression", async () => {
  assert.equal(await run("sum(i*i for i in range(6))"), "55");
  assert.equal(await run("print(2**80)"), "1208925819614629174706176\n");
  assert.equal(await run('from decimal import Decimal\nDecimal("0.1") + Decimal("0.2")'), "0.3");
  assert.equal(await run(`import math
from statistics import mean
values = [math.factorial(i) for i in range(1, 4)]
print("values:")
{"values": values, "mean": mean(values)}`), 'values:\n{"values": [1, 2, 6], "mean": 3}');
});

test("applies UTF-8 limits to source and combined output without truncation", async () => {
  const full = "42 #" + "\u00e9".repeat(3998);
  assert.equal(await run(full), "42");
  await assert.rejects(run(full + "x"), /8000 UTF-8 bytes/);
  await assert.rejects(run(" \n\t"), /Provide Python code/);
  await assert.rejects(run('"\ud800"'), /Provide Python code/);
  assert.equal(await run('"\u00e9" * 8192'), "\u00e9".repeat(8192));
  await assert.rejects(run('"\u00e9" * 8193'), /output limit/);
  await assert.rejects(run('print("\u00e9" * 8192)'), /output limit/);
  await assert.rejects(run('print("x" * 16383)\n1'), /output limit/);
  await assert.rejects(run("x = [0]\nfor i in range(18): x = [x, x]\nx"), /limit/);
});

test("rejects unsafe imports and dynamic code, including aliases and continuations", async () => {
  for (const source of [
    'import os\nos.getenv("FIXTURE")', "from pathlib import Path", "import socket as s",
    "import subprocess", "import math, sys", "import math; import os", "from os \\\nimport math",
    '__import__("os")', 'eval("42")', 'f = exec\nf("x=42")', '\uff45val("42")',
  ]) await assert.rejects(run(source), /imports only/);
});

test("never services a file or host lookup, even inside try/except, and discards state", async () => {
  await assert.rejects(run('try:\n    open("fixture.invalid")\nexcept:\n    pass'), /Python failed/);
  await assert.rejects(run('fetch("fixture.invalid")'), /Python failed/);
  assert.equal(await run("previous = 40\nprevious + 2"), "42");
  await assert.rejects(run("previous"), /Python failed/);
});

test("redacts syntax and runtime failures, including partial prints", async () => {
  for (const source of ['print("private-fixture")\n1/0', 'raise ValueError("private-fixture")', '"private-fixture" +']) {
    await assert.rejects(run(source), (error: Error) => {
      assert.equal(error.message, "Python failed. Check syntax and supported operations.");
      assert.equal(error.cause, undefined);
      assert.doesNotMatch(error.stack ?? "", /private-fixture/);
      return true;
    });
  }
});

test("bounds memory, recursion and execution time", async () => {
  await assert.rejects(run("len([0] * 1000000)"), /memory/);
  await assert.rejects(run("def f(n): return f(n-1) if n else n\nf(100)"), /recursion/);
  await assert.rejects(run("while True: pass"), /timed out/);
});

test("gives the start its own allowance and keeps a hard limit on the calculation", async () => {
  // A host too slow to load the interpreter is not the caller's slow code.
  await assert.rejects(python("1", new AbortController().signal, { startupMs: 1 }), /too long to start/);
  // Independent of Monty's own limit, the parent ends a calculation that overruns.
  await assert.rejects(python("while True: pass", new AbortController().signal, { runMs: 1 }), /timed out/);
  assert.equal(await run("40 + 2"), "42");
});

test("queues for a worker, refuses when the wait is over, reaps aborted workers and releases every slot", async () => {
  const controllers = [new AbortController(), new AbortController()];
  const cancelled = { name: "AbortError", message: "Python calculation cancelled." };
  const running = controllers.map(({ signal }) => assert.rejects(python("while True: pass", signal), cancelled));
  const waiters = Array.from({ length: 8 }, () => new AbortController());
  let queued: Promise<void>[] = [];
  try {
    // Both workers are loading. A short wait ends as busy, an aborted wait as cancelled.
    await assert.rejects(python("42", new AbortController().signal, { queueMs: 20 }), /busy/);
    const leaving = new AbortController();
    const left = assert.rejects(python("42", leaving.signal), cancelled);
    leaving.abort(new Error("private-fixture"));
    await left;
    assert.equal(getEventListeners(leaving.signal, "abort").length, 0);
    // Eight requests may wait. The ninth is refused at once.
    queued = waiters.map(({ signal }) => assert.rejects(python("42", signal), cancelled));
    await assert.rejects(run("42"), /busy/);
  } finally {
    for (const controller of waiters.concat(controllers)) controller.abort(new Error("private-fixture"));
    await Promise.all(queued.concat(running));
  }
  for (const { signal } of waiters.concat(controllers)) assert.equal(getEventListeners(signal, "abort").length, 0);
  await assert.rejects(python("42", controllers[0].signal), cancelled);
  // A third request waits for a worker instead of failing.
  assert.deepEqual(await Promise.all([run("1"), run("2"), run("3")]), ["1", "2", "3"]);
});
