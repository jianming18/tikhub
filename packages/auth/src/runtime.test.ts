import { ERROR_CODES } from "@tikhub/shared";
import { expect, it } from "vitest";
import { createAuthRuntime } from "./runtime.js";

function runtimeWithSetting(setting: {
  valueJson: Record<string, unknown>;
  secretsEncrypted: string | null;
}) {
  return createAuthRuntime({
    getEnv: () => ({
      BETTER_AUTH_SECRET: "secret",
      BETTER_AUTH_URL: "http://127.0.0.1:3101",
      ENCRYPTION_MASTER_KEY: "ab".repeat(32),
    }),
    getDb: () => ({}) as never,
    isInitialized: async () => true,
    readSetting: async () => setting,
    registrationEnabled: async () => true,
    defaultTierId: async () => undefined,
    findUserByEmail: async () => undefined,
    getRedis: () => ({}) as never,
    limitAuthAttempt: async () => {},
    limitAuthRequest: async () => {},
    logger: { error: () => {} },
  });
}

it("fails explicitly when auth mutations are called without rate limiters", async () => {
  const runtime = createAuthRuntime({
    getEnv: () => ({
      BETTER_AUTH_SECRET: "secret",
      BETTER_AUTH_URL: "http://127.0.0.1:3101",
      ENCRYPTION_MASTER_KEY: "ab".repeat(32),
    }),
    getDb: () => ({}) as never,
    isInitialized: async () => true,
    readSetting: async () => undefined,
    registrationEnabled: async () => true,
    defaultTierId: async () => undefined,
    findUserByEmail: async () => undefined,
    getRedis: () => ({}) as never,
    logger: { error: () => {} },
  });
  await expect(
    runtime.authPost(
      new Request("http://127.0.0.1:3101/api/auth/sign-in/email", {
        method: "POST",
        headers: {
          origin: "http://127.0.0.1:3101",
          host: "127.0.0.1:3101",
          "content-type": "application/json",
        },
        body: JSON.stringify({
          email: "member@example.test",
          password: "Password123!",
        }),
      }),
      "sign-in/email",
    ),
  ).rejects.toMatchObject({
    code: ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
    message: "Auth rate limiting is not configured",
  });
});

it("reports SMTP credential decryption failures instead of treating email as disabled", async () => {
  const runtime = runtimeWithSetting({
    valueJson: {
      enabled: true,
      host: "mail.example.test",
      port: 587,
      from: "sender@example.test",
      username: "sender",
    },
    secretsEncrypted: "not-encrypted",
  });
  await expect(runtime.readMailer()).rejects.toMatchObject({
    code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
    message: "SMTP credentials could not be decrypted",
  });
  await expect(runtime.requireMailer()).rejects.toMatchObject({
    code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
  });
  await expect(
    runtime.authPost(
      new Request("http://127.0.0.1:3101/api/auth/request-password-reset", {
        method: "POST",
        headers: {
          origin: "http://127.0.0.1:3101",
          host: "127.0.0.1:3101",
          "content-type": "application/json",
        },
        body: JSON.stringify({ email: "member@example.test" }),
      }),
      "request-password-reset",
    ),
  ).rejects.toMatchObject({
    code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
  });
});

it("keeps disabled SMTP settings reported as email disabled", async () => {
  const runtime = runtimeWithSetting({
    valueJson: { enabled: false },
    secretsEncrypted: "not-encrypted",
  });
  await expect(runtime.readMailer()).resolves.toBeNull();
  await expect(runtime.requireMailer()).rejects.toMatchObject({
    code: ERROR_CODES.EMAIL_SERVICE_DISABLED,
    message: "Email service is disabled",
  });
});
