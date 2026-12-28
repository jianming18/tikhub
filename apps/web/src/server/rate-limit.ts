import { consumeLimit, createRateLimiter } from "@tikhub/redis";
import { webRedis } from "./redis";
import { recordAuthLimit } from "./request-samples";

const limiter = createRateLimiter({
  redis: webRedis,
  onAuthLimit: (at) => recordAuthLimit(at),
  consume: consumeLimit,
});

export const limitAuthAttempt = limiter.limitAuthAttempt;
export const limitAuthRequest = limiter.limitAuthRequest;
