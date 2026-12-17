import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { withFullText, type HistoryEntry } from "./full-messages";

type Entry = HistoryEntry & { text: string };
const short = (id: string, role: string): Entry => ({ role, text: "start\n...(truncated)...", __openclaw: { id, truncated: true } });
const whole: Entry = { role: "assistant", text: "hello", __openclaw: { id: "a" } };

describe("long messages in the chat history", () => {
  it("fetches the whole text of shortened user and assistant messages, in place", async () => {
    const asked: unknown[] = [];
    const client = { call: async (method: string, params: Record<string, unknown>) => {
      asked.push([method, params]);
      return { ok: true, message: { role: "assistant", text: "start and the rest", __openclaw: { id: params.messageId } } };
    } };
    const out = await withFullText(client, "agent:ana:main", [whole, short("b", "assistant"), short("c", "toolResult")]);
    assert.deepEqual(out.map((e) => e.text), ["hello", "start and the rest", "start\n...(truncated)..."]);
    assert.deepEqual(asked, [["chat.message.get", { sessionKey: "agent:ana:main", messageId: "b" }]]);
  });

  it("keeps the shortened message when the gateway cannot return the whole one", async (t) => {
    const logged = [t.mock.method(console, "error", () => {}), t.mock.method(console, "warn", () => {})];
    const failing = { call: async () => { throw new Error("gateway closed"); } };
    const gone = { call: async () => ({ ok: false }) };
    assert.deepEqual(await withFullText(failing, "k", [short("b", "user")]), [short("b", "user")]);
    assert.deepEqual(await withFullText(gone, "k", [short("b", "user")]), [short("b", "user")]);
    assert.deepEqual(logged.map((m) => m.mock.callCount()), [1, 1]);
  });
});
