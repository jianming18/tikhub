import {
  invalidate,
  platformGate,
  redisClient,
  withDistributedLock,
} from "@tikhub/redis";
import type { Platform } from "@tikhub/shared";
import { parseRedisEnv } from "@tikhub/shared/server";

let connection: ReturnType<typeof redisClient> | undefined;
export function workerPlatformGate(platform: Platform) {
  const config = parseRedisEnv();
  connection ??= redisClient(config, "core");
  return platformGate(connection, config.REDIS_KEY_PREFIX, platform);
}
export function withRefreshLock<T>(
  accountId: string,
  run: (signal: AbortSignal) => Promise<T>,
) {
  const config = parseRedisEnv();
  connection ??= redisClient(config, "core");
  return withDistributedLock(
    connection,
    `${config.REDIS_KEY_PREFIX}:v1:lock:refresh:${accountId}`,
    30000,
    5000,
    run,
  );
}
let cache: ReturnType<typeof redisClient> | undefined;
export async function invalidateMetrics(owner: string) {
  const config = parseRedisEnv();
  cache ??= redisClient(config, "cache");
  await Promise.all([
    invalidate(cache, config.REDIS_KEY_PREFIX, "admin"),
    ...(owner ? [invalidate(cache, config.REDIS_KEY_PREFIX, owner)] : []),
  ]);
}
export function closeRedis() {
  cache?.disconnect();
  cache = undefined;
  connection?.disconnect();
  connection = undefined;
}
