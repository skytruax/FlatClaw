import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

const ALGO = "aes-256-gcm";
const IV_LENGTH = 12;

/**
 * The vault key. 64 hex characters are used as the 256-bit key directly;
 * any other secret of at least 32 characters is hashed to one (a tenant
 * provisioned with a random base64 string, as an early tenant was, must not
 * fail its first sealing with "must be 32 bytes"). A hex key keeps its
 * meaning, so rows sealed before this change still open.
 */
function key(): Buffer {
  const raw = (process.env.PORTAL_SECRETS_KEY ?? "").trim();
  if (!raw) {
    throw new Error("PORTAL_SECRETS_KEY env var is required (64 hex chars, or a secret of at least 32 characters)");
  }
  if (/^[0-9a-fA-F]{64}$/.test(raw)) return Buffer.from(raw, "hex");
  if (raw.length < 32) {
    throw new Error("PORTAL_SECRETS_KEY is too short: give 64 hex chars, or a secret of at least 32 characters");
  }
  return createHash("sha256").update(raw, "utf8").digest();
}

export interface SealedSecret {
  ciphertext: string;
  iv: string;
  authTag: string;
}

export function encrypt(plaintext: string, aad?: string): SealedSecret {
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGO, key(), iv);
  if (aad) cipher.setAAD(Buffer.from(aad, "utf8"));
  const enc = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  return {
    ciphertext: enc.toString("base64"),
    iv: iv.toString("base64"),
    authTag: cipher.getAuthTag().toString("base64"),
  };
}

export function decrypt(sealed: SealedSecret, aad?: string): string {
  const iv = Buffer.from(sealed.iv, "base64");
  const authTag = Buffer.from(sealed.authTag, "base64");
  const ciphertext = Buffer.from(sealed.ciphertext, "base64");
  const decipher = createDecipheriv(ALGO, key(), iv);
  if (aad) decipher.setAAD(Buffer.from(aad, "utf8"));
  decipher.setAuthTag(authTag);
  return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString(
    "utf8",
  );
}
