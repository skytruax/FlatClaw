import assert from "node:assert/strict";
import { test } from "node:test";
import { describeFailure, reportFailure } from "./failure";

test("keeps the type, code and status of an error and of its causes", () => {
  const refused = Object.assign(new Error("connect ECONNREFUSED 10.0.0.7:443"), { code: "ECONNREFUSED" });
  assert.equal(describeFailure(new TypeError("fetch failed", { cause: refused })), "TypeError <- Error ECONNREFUSED");
  assert.equal(describeFailure(Object.assign(new Error("Unauthorized"), { status: 401 })), "Error HTTP 401");
  assert.equal(describeFailure(Object.assign(new Error("x"), { name: "McpError", code: -32603 })), "McpError code -32603");
  assert.equal(describeFailure(new DOMException("stopped", "AbortError")), "AbortError code 20");
  assert.equal(describeFailure({ statusCode: 429 }), "Error HTTP 429");
});

test("never records a message, a stack, a thrown value or an unusual name or code", () => {
  const secret = "private-fixture";
  const error = Object.assign(new Error(`token ${secret}`, { cause: `${secret} cause` }), {
    name: `${secret} name`, code: `bearer ${secret}`, status: `${secret}`, statusCode: 99999,
  });
  for (const value of [error, secret, { message: secret, cause: { message: secret } }, [secret], Symbol(secret)]) {
    assert.doesNotMatch(describeFailure(value), /private-fixture/);
  }
  assert.equal(describeFailure(error), "Error <- thrown string");
  assert.equal(describeFailure(secret), "thrown string");
  assert.equal(describeFailure(undefined), "no error value");
  assert.equal(describeFailure(null), "no error value");
});

test("stops at four causes and survives a value that cannot be read", () => {
  let deep: Error = new RangeError("end");
  for (let i = 0; i < 9; i++) deep = new Error(`level ${i}`, { cause: deep });
  assert.equal(describeFailure(deep), "Error <- Error <- Error <- Error");
  const hostile = new Proxy({}, { get() { throw new Error("private-fixture"); } });
  assert.equal(describeFailure(hostile), "unreadable");
  assert.equal(describeFailure(new Error("outer", { cause: hostile })), "Error <- unreadable");
});

test("writes one warning line with our wording and the safe description", (t) => {
  const warn = t.mock.method(console, "warn", () => {});
  reportFailure("Scheduler status could not be read", Object.assign(new Error("private-fixture"), { code: "ETIMEDOUT" }));
  reportFailure("Python worker started without its pipes");
  assert.deepEqual(warn.mock.calls.map(call => call.arguments), [
    ["[portal] Scheduler status could not be read: Error ETIMEDOUT"],
    ["[portal] Python worker started without its pipes"],
  ]);
});
