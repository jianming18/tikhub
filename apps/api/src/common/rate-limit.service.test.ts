import { ERROR_CODES } from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { RateLimitService } from "./rate-limit.service.js";
import type { RedisService } from "./redis.service.js";
import type { RequestSamplesService } from "./request-samples.service.js";

const consume = vi.hoisted(() => vi.fn());
vi.mock("@tikhub/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tikhub/redis")>()),
  consumeLimit: consume,
}));

function service() {
  const samples = { recordAuthLimit: vi.fn() };
  const redis = {
    getAppRedis: () => ({
      core: {},
      trustClientIp: false,
      limitKey: (operation: string, identity?: string) => [operation, identity],
    }),
  };
  return {
    samples,
    limiter: new RateLimitService(
      redis as unknown as RedisService,
      samples as unknown as RequestSamplesService,
    ),
  };
}

it("maps rate limit failures to stable error codes and reports auth limits", async () => {
  const { limiter, samples } = service();
  consume.mockResolvedValueOnce(true);
  await limiter.limitAuthAttempt("login", "member@example.test");
  expect(consume).toHaveBeenLastCalledWith(
    {},
    ["login", "member@example.test"],
    10,
    undefined,
  );
  consume.mockResolvedValueOnce(false);
  await expect(limiter.limitAuthAttempt("login")).rejects.toMatchObject({
    code: ERROR_CODES.RATE_LIMITED,
  });
  expect(samples.recordAuthLimit).toHaveBeenCalledTimes(1);
  consume.mockRejectedValueOnce(new Error("offline"));
  await expect(limiter.limitAuthAttempt("login")).rejects.toMatchObject({
    code: ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
  });
  expect(samples.recordAuthLimit).toHaveBeenCalledTimes(1);
});

it("skips IP budgets unless the gateway header is trusted", async () => {
  const { limiter } = service();
  consume.mockReset().mockResolvedValue(true);
  await limiter.limitAuthRequest(
    new Request("https://test.invalid", {
      headers: { "x-tikhub-client-ip": "192.0.2.1" },
    }),
    "login",
  );
  expect(consume).toHaveBeenCalledTimes(1);
  expect(consume.mock.calls[0][1]).toEqual(["login", undefined]);
});

it("charges one global and one personal AI token without reporting auth limits", async () => {
  const { limiter, samples } = service();
  consume.mockReset().mockResolvedValue(true);
  await limiter.limitAiRequest("viewer");
  expect(consume.mock.calls).toEqual([
    [{}, ["ai", undefined], 300, "tokenBucket"],
    [{}, ["ai", "viewer"], 6, "tokenBucket"],
  ]);
  consume.mockResolvedValueOnce(false);
  await expect(limiter.limitAiRequest("viewer")).rejects.toMatchObject({
    code: ERROR_CODES.RATE_LIMITED,
  });
  expect(samples.recordAuthLimit).not.toHaveBeenCalled();
  consume.mockRejectedValueOnce(new Error("offline"));
  await expect(limiter.limitAiRequest("viewer")).rejects.toMatchObject({
    code: ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
  });
});
