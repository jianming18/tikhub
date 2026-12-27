import { type AuthRuntime, createAuthRuntime } from "@tikhub/auth";
import {
  type Db,
  defaultTierId,
  findUserByEmail,
  isInitialized,
  readSetting,
  registrationEnabled,
} from "@tikhub/db";
import { createRateLimiter, createRedisRuntime } from "@tikhub/redis";
import { ApiFailure, responseStatuses } from "@tikhub/shared";
import { parseRedisEnv, parseWebEnv } from "@tikhub/shared/server";

export function createTestAuth({
  db,
  origin,
  keyPrefix,
}: {
  db: Db;
  origin: string;
  keyPrefix: string;
}) {
  const redis = createRedisRuntime({
    redisEnv: () => ({ ...parseRedisEnv(), REDIS_KEY_PREFIX: keyPrefix }),
    appEnv: () => {
      const env = parseWebEnv();
      return {
        masterKey: env.ENCRYPTION_MASTER_KEY,
        trustClientIp: env.TRUST_CADDY_CLIENT_IP === "true",
      };
    },
  });
  const limiter = createRateLimiter({ redis: () => redis.getAppRedis() });
  const runtime: AuthRuntime = createAuthRuntime({
    getEnv: () => ({ ...parseWebEnv(), BETTER_AUTH_URL: origin }),
    getDb: () => db,
    isInitialized: (reader) => isInitialized(reader ?? db),
    readSetting: (key, reader) => readSetting(key, reader ?? db),
    registrationEnabled: (reader) => registrationEnabled(reader ?? db),
    defaultTierId: (reader) => defaultTierId(reader ?? db),
    findUserByEmail: (email, reader) => findUserByEmail(email, reader ?? db),
    getRedis: () => redis.getAppRedis(),
    limitAuthAttempt: (operation, identity) =>
      limiter.limitAuthAttempt(operation, identity),
    limitAuthRequest: (request, operation) =>
      limiter.limitAuthRequest(request, operation),
    logger: { error: () => {} },
  });
  const host = new URL(origin).host;

  async function signIn(email: string, password: string, userAgent?: string) {
    const response = await runtime.authPost(
      new Request(`${origin}/api/auth/sign-in/email`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin,
          host,
          ...(userAgent ? { "user-agent": userAgent } : {}),
        },
        body: JSON.stringify({ email, password }),
      }),
      "sign-in/email",
    );
    if (!response.ok)
      throw new Error(`Test sign-in failed with status ${response.status}`);
    return response.headers
      .getSetCookie()
      .map((entry) => entry.split(";")[0])
      .join("; ");
  }

  async function getSession(cookie: string) {
    try {
      return await runtime.authGet(
        new Request(`${origin}/api/auth/get-session`, {
          headers: { cookie, host },
        }),
        "get-session",
      );
    } catch (error) {
      if (error instanceof ApiFailure)
        return Response.json(
          {
            ok: false,
            error: { code: error.code, message: error.message },
          },
          { status: responseStatuses[error.code] },
        );
      throw error;
    }
  }

  function signOut(cookie: string) {
    return runtime.authPost(
      new Request(`${origin}/api/auth/sign-out`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin,
          cookie,
          host,
        },
        body: "{}",
      }),
      "sign-out",
    );
  }

  return {
    signIn,
    getSession,
    signOut,
    close: () => redis.closeAppRedis(),
  };
}
