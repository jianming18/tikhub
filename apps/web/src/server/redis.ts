import { createHmac } from "node:crypto";
import { authStorage, redisClient } from "@tikhub/redis";
import { parseRedisEnv } from "@tikhub/shared/server";
import { getWebEnv, loadServerEnv } from "./env";
import { webLogger } from "./log";

function connectCore() {
  loadServerEnv();
  const config = parseRedisEnv();
  return {
    core: redisClient(config, "core"),
    prefix: config.REDIS_KEY_PREFIX,
    config,
  };
}
export function webCore() {
  runtime.tikhubCore ??= connectCore();
  return runtime.tikhubCore;
}

function connect() {
  const { ENCRYPTION_MASTER_KEY: master, TRUST_CADDY_CLIENT_IP } = getWebEnv();
  const { config, prefix, core } = webCore();
  return {
    core,
    trustClientIp: TRUST_CADDY_CLIENT_IP === "true",
    prefix,
    cache: redisClient(config, "cache"),
    storage: authStorage(core, prefix, master, () =>
      webLogger.warn("Session storage unavailable"),
    ),
    limitKey(operation: string, identity?: string) {
      const suffix = identity
        ? createHmac("sha256", master).update(`limit:${identity}`).digest("hex")
        : "global";
      return `${prefix}:v1:limit:${operation}:${suffix}`;
    },
  };
}
const runtime = globalThis as typeof globalThis & {
  tikhubCore?: ReturnType<typeof connectCore>;
  tikhubRedis?: ReturnType<typeof connect>;
};
export function webRedis() {
  runtime.tikhubRedis ??= connect();
  return runtime.tikhubRedis;
}
