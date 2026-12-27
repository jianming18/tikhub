import { describe, expect, it } from "vitest";
import {
  decryptJson,
  decryptSecret,
  encryptJson,
  encryptSecret,
} from "./index.js";

const key = "a1".repeat(32);
const secret = "凭据 🔐";

describe("AES-256-GCM secrets", () => {
  it.each([secret, ""])(
    "round-trips UTF-8 strings, including empty strings (%j)",
    (value) => {
      const payload = encryptSecret(value, key);
      expect(payload).toMatch(/^v1:[0-9a-f]{24}:[0-9a-f]{32}:[0-9a-f]*$/);
      expect(decryptSecret(payload, key)).toBe(value);
    },
  );

  it("uses a fresh IV for each encryption", () => {
    const first = encryptSecret(secret, key);
    const second = encryptSecret(secret, key);
    expect(first).not.toBe(second);
    expect(first.split(":")[1]).not.toBe(second.split(":")[1]);
  });

  it.each([
    { field: "IV", index: 1 },
    { field: "authentication tag", index: 2 },
    { field: "ciphertext", index: 3 },
  ])("rejects a tampered $field", ({ index }) => {
    const fields = encryptSecret(secret, key).split(":");
    const field = fields[index];
    fields[index] = (field.startsWith("0") ? "1" : "0") + field.slice(1);
    expect(() => decryptSecret(fields.join(":"), key)).toThrow(
      "authentication failed",
    );
  });

  it("rejects an incorrect key and unsupported versions", () => {
    const payload = encryptSecret(secret, key);
    expect(() => decryptSecret(payload, "b2".repeat(32))).toThrow(
      "authentication failed",
    );
    expect(() => decryptSecret(payload.replace("v1:", "v2:"), key)).toThrow(
      "Unsupported encrypted secret version",
    );
  });

  it.each(["wrong", "xx".repeat(32), `${key}\n`])(
    "rejects malformed master keys",
    (invalidKey) => {
      expect(() => encryptSecret(secret, invalidKey)).toThrow(/64 hexadecimal/);
      expect(() =>
        decryptSecret(encryptSecret(secret, key), invalidKey),
      ).toThrow(/64 hexadecimal/);
    },
  );

  it("rejects invalid ciphertext encodings without including the payload", () => {
    const payload = encryptSecret(secret, key);
    expect(() => decryptSecret(`${payload}x`, key)).toThrow(
      "Invalid encrypted secret format",
    );
    expect(() => decryptSecret(payload.slice(0, -1), key)).toThrow(
      "Invalid encrypted secret format",
    );
    expect(() => decryptSecret("v1:too-short", key)).toThrow(
      "Invalid encrypted secret format",
    );
  });

  it("handles JSON objects and rejects other decrypted JSON values", () => {
    const value = { secret, nested: { scopes: ["read"], enabled: true } };
    expect(decryptJson(encryptJson(value, key), key)).toEqual(value);
    expect(() => decryptJson(encryptSecret("[]", key), key)).toThrow(
      /must contain an object/,
    );
    expect(() =>
      decryptJson(encryptSecret("raw sensitive content", key), key),
    ).toThrow(/invalid JSON/);
  });
});
