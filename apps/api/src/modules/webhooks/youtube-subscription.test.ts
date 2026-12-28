import { afterEach, expect, it, vi } from "vitest";
import { YouTubeSubscriptionService } from "./youtube-subscription.service.js";

const env = vi.hoisted(() => ({
  NODE_ENV: "production",
  API_DISABLE_BACKGROUND_JOBS: "false",
  ENCRYPTION_MASTER_KEY: "master",
  YOUTUBE_WEBHOOK_MODE: "observe" as "off" | "observe" | "recheck",
}));
const getApiEnv = vi.hoisted(() => vi.fn(() => env));
vi.mock("../../config/env.js", () => ({
  backgroundJobsDisabled: () =>
    env.NODE_ENV === "test" || env.API_DISABLE_BACKGROUND_JOBS === "true",
  getApiEnv,
  getYouTubeWebhookMode: () => env.YOUTUBE_WEBHOOK_MODE,
}));
vi.mock("@tikhub/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tikhub/db")>()),
  readSchedulingPolicy: vi.fn(async () => ({
    activeWindowDays: 14,
    syncCooldownHours: 2,
  })),
}));

afterEach(() => {
  env.NODE_ENV = "production";
  env.API_DISABLE_BACKGROUND_JOBS = "false";
  env.YOUTUBE_WEBHOOK_MODE = "observe";
  vi.useRealTimers();
  vi.clearAllMocks();
});

function service() {
  const db = { marker: "db" };
  const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
  const gate = { forPlatform: vi.fn(() => async () => {}) };
  const sessions = { siteOrigin: vi.fn(async () => "https://site.example") };
  const subscription = new YouTubeSubscriptionService(
    { getDb: () => db } as never,
    sessions as never,
    gate as never,
    logger as never,
  );
  return { subscription, db, logger, gate, sessions };
}

it("skips background work before reading env when disabled or in tests", () => {
  vi.useFakeTimers();
  env.NODE_ENV = "test";
  const first = service();
  first.subscription.onApplicationBootstrap();
  expect(getApiEnv).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);

  env.NODE_ENV = "production";
  env.API_DISABLE_BACKGROUND_JOBS = "true";
  const second = service();
  second.subscription.onApplicationBootstrap();
  expect(getApiEnv).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});

it("skips the loop when YouTube webhooks are off", () => {
  vi.useFakeTimers();
  env.YOUTUBE_WEBHOOK_MODE = "off";
  const { subscription } = service();
  subscription.onApplicationBootstrap();
  expect(vi.getTimerCount()).toBe(0);
});

it("runs the subscription scan after 2s and every 60s until shutdown", async () => {
  vi.useFakeTimers();
  const { subscription, db } = service();
  const maintain = vi
    .spyOn(subscription, "maintainSubscriptions")
    .mockResolvedValue(undefined);
  subscription.onApplicationBootstrap();
  expect(vi.getTimerCount()).toBe(1);
  await vi.advanceTimersByTimeAsync(1999);
  expect(maintain).not.toHaveBeenCalled();
  await vi.advanceTimersByTimeAsync(1);
  expect(maintain).toHaveBeenCalledWith(
    db,
    "https://site.example",
    "master",
    14,
  );
  await vi.advanceTimersByTimeAsync(60_000);
  expect(maintain).toHaveBeenCalledTimes(2);
  subscription.onApplicationShutdown();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(maintain).toHaveBeenCalledTimes(2);
});

it("logs scan failures without stopping the loop", async () => {
  vi.useFakeTimers();
  const { subscription, logger } = service();
  const maintain = vi
    .spyOn(subscription, "maintainSubscriptions")
    .mockRejectedValueOnce(new Error("db"));
  subscription.onApplicationBootstrap();
  await vi.advanceTimersByTimeAsync(2000);
  expect(logger.warn).toHaveBeenCalledWith(
    {},
    "YouTube subscription scan failed",
  );
  await vi.advanceTimersByTimeAsync(60_000);
  expect(maintain).toHaveBeenCalledTimes(2);
  subscription.onApplicationShutdown();
});
