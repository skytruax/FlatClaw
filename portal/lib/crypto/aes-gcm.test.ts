import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { decrypt, encrypt } from "./aes-gcm";

describe("vault key", () => {
  it("round-trips with a 64-hex key and with a non-hex secret", () => {
    const saved = process.env.PORTAL_SECRETS_KEY;
    try {
      process.env.PORTAL_SECRETS_KEY = "0123456789abcdef".repeat(4);
      const a = encrypt("hello", "aad:1");
      assert.equal(decrypt(a, "aad:1"), "hello");
      assert.throws(() => decrypt(a, "aad:2"));
      // A key that is not hex: built here so that no key-shaped literal sits in the repository.
      process.env.PORTAL_SECRETS_KEY = Buffer.from("a base64 secret that is not hex at all").toString("base64");
      const b = encrypt("hello", "aad:1");
      assert.equal(decrypt(b, "aad:1"), "hello");
      assert.throws(() => decrypt(a, "aad:1"), "a row sealed under another key must not open");
      process.env.PORTAL_SECRETS_KEY = "short";
      assert.throws(() => encrypt("x"), /too short/);
    } finally {
      if (saved === undefined) delete process.env.PORTAL_SECRETS_KEY; else process.env.PORTAL_SECRETS_KEY = saved;
    }
  });
});
