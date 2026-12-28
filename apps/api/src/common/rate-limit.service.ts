import { Injectable } from "@nestjs/common";
import { consumeLimit, createRateLimiter } from "@tikhub/redis";
import { ApiFailure, ERROR_CODES } from "@tikhub/shared";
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

  async assertExportBudget(owner: string) {
    const retryAfter = await this.limiter.consumeExportBudget(owner);
    if (retryAfter)
      throw new ApiFailure(
        ERROR_CODES.RATE_LIMITED,
        "Too many report exports",
        undefined,
        { "Retry-After": String(retryAfter) },
      );
  }
}
