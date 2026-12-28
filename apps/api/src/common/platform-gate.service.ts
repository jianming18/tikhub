import { Injectable } from "@nestjs/common";
import { createPlatformGate } from "@tikhub/redis";
import type { Platform } from "@tikhub/shared";
import { RedisService } from "./redis.service.js";

@Injectable()
export class PlatformGateService {
  private readonly gate;

  constructor(redis: RedisService) {
    this.gate = createPlatformGate({ core: () => redis.getCoreRedis() });
  }

  forPlatform(platform: Platform) {
    return this.gate(platform);
  }
}
