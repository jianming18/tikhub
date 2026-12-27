import { Buffer } from "node:buffer";
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";

const version = "v1";
const algorithm = "aes-256-gcm";
const ivBytes = 12;
const tagBytes = 16;
const nonHex = /[^0-9a-f]/i;

export function isEncryptionMasterKey(value: string): boolean {
  return value.length === 64 && !nonHex.test(value);
}

function decodeMasterKey(masterKey: string): Buffer {
  if (!isEncryptionMasterKey(masterKey)) {
    throw new Error(
      "Encryption master key must contain 64 hexadecimal characters",
    );
  }
  return Buffer.from(masterKey, "hex");
}

export function encryptSecret(plaintext: string, masterKey: string): string {
  const key = decodeMasterKey(masterKey);
  const iv = randomBytes(ivBytes);
  const cipher = createCipheriv(algorithm, key, iv, {
    authTagLength: tagBytes,
  });
  const ciphertext = Buffer.concat([
    cipher.update(plaintext, "utf8"),
    cipher.final(),
  ]);
  return [
    version,
    iv.toString("hex"),
    cipher.getAuthTag().toString("hex"),
    ciphertext.toString("hex"),
  ].join(":");
}

export function decryptSecret(payload: string, masterKey: string): string {
  const key = decodeMasterKey(masterKey);
  const parts = payload.split(":");
  if (parts.length !== 4) {
    throw new Error("Invalid encrypted secret format");
  }
  const [payloadVersion, iv, authTag, ciphertext] = parts;
  if (payloadVersion !== version) {
    throw new Error("Unsupported encrypted secret version");
  }
  if (
    iv.length !== ivBytes * 2 ||
    authTag.length !== tagBytes * 2 ||
    ciphertext.length % 2 !== 0 ||
    [iv, authTag, ciphertext].some((part) => nonHex.test(part))
  ) {
    throw new Error("Invalid encrypted secret format");
  }

  try {
    const decipher = createDecipheriv(algorithm, key, Buffer.from(iv, "hex"), {
      authTagLength: tagBytes,
    });
    decipher.setAuthTag(Buffer.from(authTag, "hex"));
    return Buffer.concat([
      decipher.update(Buffer.from(ciphertext, "hex")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    throw new Error("Encrypted secret authentication failed");
  }
}

export function encryptJson(
  value: Record<string, unknown>,
  masterKey: string,
): string {
  let json: string;
  try {
    json = JSON.stringify(value);
  } catch {
    throw new Error("Secret JSON object could not be serialized");
  }
  if (!json?.startsWith("{")) {
    throw new Error("Secret JSON must contain an object");
  }
  return encryptSecret(json, masterKey);
}

export function decryptJson(
  payload: string,
  masterKey: string,
): Record<string, unknown> {
  const plaintext = decryptSecret(payload, masterKey);
  let value: unknown;
  try {
    value = JSON.parse(plaintext);
  } catch {
    throw new Error("Encrypted secret contains invalid JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("Secret JSON must contain an object");
  }
  return value as Record<string, unknown>;
}
