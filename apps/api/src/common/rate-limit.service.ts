import { Injectable } from "@nestjs/common";
import { consumeLimit, createRateLimiter } from "@tikhub/redis";
import { RedisService } from "./redis.service.js";
import { RequestSamplesService } from "./request-samples.service.js";

type AuthOperation =
  | "ai"
  | "password"
  | "setup"
  | "login"
  | "register"
  | "reset"
  | "verify";
type RequestOperation =
  | "setup"
  | "login"
  | "register"
  | "reset"
  | "password"
  | "verify";

@Injectable()
export class RateLimitService {
  private readonly limiter;

  constructor(redis: RedisService, samples: RequestSamplesService) {
    this.limiter = createRateLimiter({
      redis: () => redis.getAppRedis(),
      onAuthLimit: (at) => samples.recordAuthLimit(at),
      consume: consumeLimit,
    });
  }

  limitAuthAttempt(operation: AuthOperation, identity?: string) {
    return this.limiter.limitAuthAttempt(operation, identity);
  }

  limitAiRequest(owner: string) {
    return this.limiter.limitAiRequest(owner);
  }

  limitAuthRequest(request: Request, operation: RequestOperation) {
    return this.limiter.limitAuthRequest(request, operation);
  }

  consumeExportBudget(owner: string) {
    return this.limiter.consumeExportBudget(owner);
  }
}
