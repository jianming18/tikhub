import type { parseRedisEnv } from "@tikhub/shared/server";
import { Redis } from "ioredis";

export type RedisConfig = ReturnType<typeof parseRedisEnv>;

export function redisClient(
  env: RedisConfig,
  role: "core" | "cache" | "consumer" | "producer",
) {
  const blocking = role === "consumer";
  const client = new Redis(
    role === "cache" ? env.REDIS_CACHE_URL : env.REDIS_CORE_URL,
    {
      lazyConnect: true,
      connectTimeout: env.REDIS_CONNECT_TIMEOUT_MS,
      ...(!blocking && { commandTimeout: env.REDIS_COMMAND_TIMEOUT_MS }),
      maxRetriesPerRequest: role === "consumer" ? null : 1,
      retryStrategy: (attempt) => Math.min(200 * attempt, 3000),
      autoResendUnfulfilledCommands: role === "consumer",
      enableReadyCheck: true,
    },
  );
  // Callers classify command failures. Never log connection errors containing the endpoint.
  client.on("error", () => {});
  return client;
}
