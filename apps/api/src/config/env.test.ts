import { afterEach, describe, expect, it } from "vitest";
import { getSetupEnv, removeSetupTokenFile } from "./env.js";

const original = { ...process.env };

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in original)) delete process.env[key];
  }
  Object.assign(process.env, original);
});

describe("API setup env", () => {
  it("reads setup token and caddy env", () => {
    for (const key of [
      "DATABASE_URL",
      "ENCRYPTION_MASTER_KEY",
      "BETTER_AUTH_SECRET",
      "BETTER_AUTH_URL",
    ]) {
      delete process.env[key];
    }
    process.env.SETUP_TOKEN = "a".repeat(64);
    process.env.CADDY_ADMIN_URL = "http://127.0.0.1:2019";
    const env = getSetupEnv();
    expect(env.token.success).toBe(true);
    expect(env.caddy.success).toBe(true);
    expect(typeof env.complete).toBe("boolean");
  });

  it("removes a configured setup token file", () => {
    delete process.env.SETUP_TOKEN_FILE;
    expect(() => removeSetupTokenFile()).not.toThrow();
  });
});
