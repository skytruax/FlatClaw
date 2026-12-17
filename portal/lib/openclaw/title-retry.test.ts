import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { titleRetry } from "./title-retry";

describe("the second request for a session title", () => {
  it("gives a hosted model room to think, and sends no field a hosted endpoint would reject", () => {
    assert.deepEqual(titleRetry(true), { max_tokens: 2000, reasoning_effort: "low" });
  });
  it("switches thinking off on a self-hosted model, and sends no reasoning flag", () => {
    assert.deepEqual(titleRetry(false), { max_tokens: 400, chat_template_kwargs: { enable_thinking: false } });
  });
});
