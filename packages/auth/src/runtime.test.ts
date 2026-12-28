import { ERROR_CODES } from "@tikhub/shared";
import { expect, it } from "vitest";
import { createAuthRuntime } from "./runtime.js";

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
