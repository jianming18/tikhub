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

function service(core: object = {}, trustClientIp = false) {
  const samples = { recordAuthLimit: vi.fn() };
  const redis = {
    getAppRedis: () => ({
      core,
      trustClientIp,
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

it("normalizes trusted gateway client addresses and rejects blocked IPs", async () => {
  const { limiter } = service({}, true);
  consume.mockReset().mockResolvedValue(true);
  const check = (ip: string) =>
    limiter.limitAuthRequest(
      new Request("https://test.invalid", {
        headers: {
          "x-tikhub-client-ip": ip,
          "x-forwarded-for": "192.0.2.88",
          "x-real-ip": "192.0.2.89",
        },
      }),
      "login",
    );
  for (const [input, want] of [
    ["192.0.2.1", "192.0.2.1"],
    ["::ffff:c000:201", "192.0.2.1"],
    ["2001:0db8:0::1", "2001:db8::1"],
    ["", "unknown"],
    ["1.2.3.4, 5.6.7.8", "unknown"],
    ["invalid", "unknown"],
  ]) {
    consume.mockClear();
    await check(input);
    expect(consume).toHaveBeenNthCalledWith(1, {}, ["ip:login", want], 30);
    expect(consume).toHaveBeenCalledTimes(2);
  }
  consume.mockClear().mockResolvedValueOnce(false);
  await expect(check("192.0.2.1")).rejects.toMatchObject({
    code: ERROR_CODES.RATE_LIMITED,
  });
  expect(consume).toHaveBeenCalledTimes(1);
});

it("maps export budgets to a shared 429 with Retry-After", async () => {
  const evalMock = vi.fn();
  const { limiter } = service({ eval: evalMock });
  evalMock.mockResolvedValueOnce(0);
  await expect(limiter.assertExportBudget("owner")).resolves.toBeUndefined();
  evalMock.mockResolvedValueOnce(7);
  await expect(limiter.assertExportBudget("owner")).rejects.toMatchObject({
    code: ERROR_CODES.RATE_LIMITED,
    message: "Too many report exports",
    headers: { "Retry-After": "7" },
  });
  evalMock.mockRejectedValueOnce(new Error("offline"));
  await expect(limiter.assertExportBudget("owner")).rejects.toMatchObject({
    code: ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
  });
});
