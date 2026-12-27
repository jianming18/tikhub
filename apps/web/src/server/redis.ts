import { createRedisRuntime } from "@tikhub/redis";
import { parseRedisEnv } from "@tikhub/shared/server";
import { getWebEnv, loadServerEnv } from "./env";
import { webLogger } from "./log";

const runtime = globalThis as typeof globalThis & {
  tikhubRedisRuntime?: ReturnType<typeof createRedisRuntime>;
};

function getRuntime() {
  runtime.tikhubRedisRuntime ??= createRedisRuntime({
    redisEnv: () => {
      loadServerEnv();
      return parseRedisEnv();
    },
    appEnv: () => {
      const env = getWebEnv();
      return {
        masterKey: env.ENCRYPTION_MASTER_KEY,
        trustClientIp: env.TRUST_CADDY_CLIENT_IP === "true",
      };
    },
    logger: webLogger,
  });
  return runtime.tikhubRedisRuntime;
}

export function webCore() {
  return getRuntime().getCoreRedis();
}

export function webRedis() {
  return getRuntime().getAppRedis();
}
