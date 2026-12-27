import { ERROR_CODES } from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import * as pressure from "./admin/request-samples";
import {
  limitAiRequest,
  limitAuthAttempt,
  limitAuthRequest,
} from "./rate-limit";

const proxy = vi.hoisted(() => ({ trusted: false }));
const consume = vi.hoisted(() => vi.fn());
vi.mock("@tikhub/redis", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tikhub/redis")>()),
  consumeLimit: consume,
}));
vi.mock("./redis", () => ({
  webRedis: () => ({
    core: {},
    trustClientIp: proxy.trusted,
    limitKey: (op: string, id?: string) => [op, id],
  }),
}));

it("keeps global, identity and AI limits distinct and only reports auth rejections", async () => {
  const record = vi.spyOn(pressure, "recordAuthLimit");
  try {
    const email = "test@example.test";
    consume.mockResolvedValue(true);
    await limitAuthAttempt("login", email);
    expect(consume).toHaveBeenLastCalledWith(
      {},
      ["login", email],
      10,
      undefined,
    );
    await limitAuthAttempt("login");
    expect(consume).toHaveBeenLastCalledWith(
      {},
      ["login", undefined],
      300,
      undefined,
    );
    consume.mockResolvedValue(false);
    await expect(limitAuthAttempt("setup")).rejects.toMatchObject({
      code: ERROR_CODES.RATE_LIMITED,
    });
    await expect(limitAuthAttempt("ai", email)).rejects.toMatchObject({
      code: ERROR_CODES.RATE_LIMITED,
    });
    expect(consume).toHaveBeenLastCalledWith(
      {},
      ["ai", email],
      6,
      "tokenBucket",
    );
    consume.mockRejectedValue(new Error("offline"));
    await expect(limitAuthAttempt("login")).rejects.toMatchObject({
      code: ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
    });
    expect(record).toHaveBeenCalledTimes(1);
  } finally {
    record.mockRestore();
  }
});

it("trusts only the gateway header when enabled and rejects a blocked IP before the global budget", async () => {
  const check = (ip: string) =>
    limitAuthRequest(
      new Request("https://test.invalid", {
        headers: {
          "x-tikhub-client-ip": ip,
          "x-forwarded-for": "192.0.2.88",
          "x-real-ip": "192.0.2.89",
        },
      }),
      "login",
    );
  consume.mockReset().mockResolvedValue(true);
  await check("192.0.2.1");
  expect(consume).toHaveBeenCalledTimes(1);
  expect(consume.mock.calls[0][1]).toEqual(["login", undefined]);
  proxy.trusted = true;
  const record = vi.spyOn(pressure, "recordAuthLimit");
  try {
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
    expect(record).toHaveBeenCalledTimes(1);
    consume.mockRejectedValueOnce(new Error("offline"));
    await expect(check("192.0.2.1")).rejects.toMatchObject({
      code: ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
    });
    expect(record).toHaveBeenCalledTimes(1);
  } finally {
    proxy.trusted = false;
    record.mockRestore();
  }
});

it("charges one global and one personal token per AI request", async () => {
  consume.mockClear().mockResolvedValue(true);
  await limitAiRequest("viewer");
  expect(consume.mock.calls).toEqual([
    [{}, ["ai", undefined], 300, "tokenBucket"],
    [{}, ["ai", "viewer"], 6, "tokenBucket"],
  ]);
});
