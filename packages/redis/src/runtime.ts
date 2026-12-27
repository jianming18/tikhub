import { createHmac } from "node:crypto";
import type { Redis } from "ioredis";
import { authStorage } from "./auth-storage.js";
import { type RedisConfig, redisClient } from "./client.js";

export type CoreRedis = {
  core: Redis;
  prefix: string;
  config: RedisConfig;
};

export type AppRedis = {
  core: Redis;
  cache: Redis;
  storage: ReturnType<typeof authStorage>;
  prefix: string;
  trustClientIp: boolean;
  limitKey(operation: string, identity?: string): string;
};

export type RedisRuntimeOptions = {
  redisEnv: () => RedisConfig;
  appEnv: () => { masterKey: string; trustClientIp: boolean };
  logger?: { warn: (message: string) => void };
};

export function createRedisRuntime({
  redisEnv,
  appEnv,
  logger,
}: RedisRuntimeOptions) {
  let core: CoreRedis | undefined;
  let app: AppRedis | undefined;

  const getCoreRedis = () => {
    if (!core) {
      const config = redisEnv();
      core = {
        core: redisClient(config, "core"),
        prefix: config.REDIS_KEY_PREFIX,
        config,
      };
    }
    return core;
  };

  const getAppRedis = () => {
    if (!app) {
      const { masterKey, trustClientIp } = appEnv();
      const { config, prefix, core: coreClient } = getCoreRedis();
      app = {
        core: coreClient,
        trustClientIp,
        prefix,
        cache: redisClient(config, "cache"),
        storage: authStorage(coreClient, prefix, masterKey, () =>
          logger?.warn("Session storage unavailable"),
        ),
        limitKey(operation: string, identity?: string) {
          const suffix = identity
            ? createHmac("sha256", masterKey)
                .update(`limit:${identity}`)
                .digest("hex")
            : "global";
          return `${prefix}:v1:limit:${operation}:${suffix}`;
        },
      };
    }
    return app;
  };

  const closeAppRedis = async () => {
    app?.cache.disconnect();
    core?.core.disconnect();
    app = undefined;
    core = undefined;
  };

  return { getCoreRedis, getAppRedis, closeAppRedis };
}
