import { consumeLimit, createRateLimiter } from "@tikhub/redis";
import { recordAuthLimit } from "./admin/request-samples";
import { webRedis } from "./redis";

const limiter = createRateLimiter({
  redis: webRedis,
  onAuthLimit: (at) => recordAuthLimit(at),
  consume: consumeLimit,
});

export const limitAuthAttempt = limiter.limitAuthAttempt;
export const limitAiRequest = limiter.limitAiRequest;
export const limitAuthRequest = limiter.limitAuthRequest;
export const consumeExportBudget = limiter.consumeExportBudget;
