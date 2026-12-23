import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { ConnectionBusy, disconnect, withConnection } from "./connections-client";

test("a catalog cold start waits for discovery capacity without queuing tool calls", async t => {
  t.mock.method(Client.prototype, "connect", async () => {});
  t.mock.method(Client.prototype, "close", async function (this: Client) { this.onclose?.(); });
  const target = (i: number) => ({
    userId: "fixture", service: `catalog-${i}`, account: null, mode: "read" as const,
    entry: { transport: "streamable-http" as const, url: "https://example.invalid/" },
  });
  const release = Promise.withResolvers<void>();
  let peak = 0;
  let active = 0;
  const controller = new AbortController();
  const discover = (i: number, signal: AbortSignal) => withConnection(target(i), async () => {
    peak = Math.max(peak, ++active);
    await release.promise;
    active--;
    return i;
  }, signal);
  const burst = Array.from({ length: 121 }, (_, i) => discover(i, new AbortController().signal));
  t.after(() => {
    release.resolve();
    burst.forEach((_, i) => disconnect("fixture", target(i).service));
  });
  const abort = new AbortController();
  const cancelled = discover(burst.length, abort.signal);
  abort.abort();
  await assert.rejects(cancelled, ConnectionBusy);
  await assert.rejects(withConnection(target(burst.length + 1), async () => assert.fail("unexpected dispatch")), ConnectionBusy);
  await assert.rejects(discover(0, controller.signal), ConnectionBusy);
  release.resolve();
  assert.deepEqual(await Promise.all(burst), burst.map((_, i) => i));
  assert.equal(peak, 32);
});
