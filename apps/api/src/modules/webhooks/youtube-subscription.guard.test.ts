import { afterEach, expect, it, vi } from "vitest";
import { YouTubeSubscriptionService } from "./youtube-subscription.service.js";

const original = { ...process.env };

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in original)) delete process.env[key];
  }
  Object.assign(process.env, original);
  vi.useRealTimers();
});

it("skips background work before reading env in tests or when disabled", () => {
  for (const key of [
    "DATABASE_URL",
    "ENCRYPTION_MASTER_KEY",
    "BETTER_AUTH_SECRET",
    "BETTER_AUTH_URL",
  ]) {
    delete process.env[key];
  }
  vi.useFakeTimers();
  const service = () =>
    new YouTubeSubscriptionService(
      { getDb: vi.fn() } as never,
      { siteOrigin: vi.fn() } as never,
      { forPlatform: vi.fn() } as never,
      { warn: vi.fn(), error: vi.fn(), info: vi.fn() } as never,
    );

  process.env.NODE_ENV = "test";
  delete process.env.API_DISABLE_BACKGROUND_JOBS;
  expect(() => service().onApplicationBootstrap()).not.toThrow();
  expect(vi.getTimerCount()).toBe(0);

  process.env.NODE_ENV = "production";
  process.env.API_DISABLE_BACKGROUND_JOBS = "true";
  expect(() => service().onApplicationBootstrap()).not.toThrow();
  expect(vi.getTimerCount()).toBe(0);
});
