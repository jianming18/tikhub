import { Injectable, type OnApplicationShutdown } from "@nestjs/common";
import {
  type AppRedis,
  type CoreRedis,
  createRedisRuntime,
} from "@tikhub/redis";
import { parseRedisEnv } from "@tikhub/shared/server";
import { getApiEnv } from "../config/env.js";
import { LoggerService } from "./logger.service.js";

@Injectable()
export class RedisService implements OnApplicationShutdown {
  private readonly runtime;

  constructor(private readonly logger: LoggerService) {
    this.runtime = createRedisRuntime({
      redisEnv: () => parseRedisEnv(),
      appEnv: () => {
        const env = getApiEnv();
        return {
          masterKey: env.ENCRYPTION_MASTER_KEY,
          trustClientIp: env.TRUST_CADDY_CLIENT_IP === "true",
        };
      },
      logger: {
        warn: (message) => this.logger.warn({}, message),
      },
    });
  }

  getCoreRedis(): CoreRedis {
    return this.runtime.getCoreRedis();
  }

  getAppRedis(): AppRedis {
    return this.runtime.getAppRedis();
  }

  async onApplicationShutdown() {
    await this.runtime.closeAppRedis();
  }
}
