import { afterEach, expect, it, vi } from "vitest";
import { AdminMonitorService } from "./admin-monitor.service.js";

const original = { ...process.env };

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in original)) delete process.env[key];
  }
  Object.assign(process.env, original);
  vi.useRealTimers();
});

function service() {
  const samples = { startRequestSampling: vi.fn() };
  return {
    samples,
    monitor: new AdminMonitorService(
      { getDb: vi.fn() } as never,
      { warn: vi.fn(), error: vi.fn(), info: vi.fn() } as never,
      samples as never,
      { reconcileDomain: vi.fn() } as never,
      { collectGateway: vi.fn() } as never,
      { scanAdminAlerts: vi.fn() } as never,
      { dispatchAdminAlerts: vi.fn() } as never,
    ),
  };
}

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
  process.env.NODE_ENV = "test";
  delete process.env.API_DISABLE_BACKGROUND_JOBS;
  const first = service();
  expect(() => first.monitor.onApplicationBootstrap()).not.toThrow();
  expect(first.samples.startRequestSampling).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);

  process.env.NODE_ENV = "production";
  process.env.API_DISABLE_BACKGROUND_JOBS = "true";
  const second = service();
  expect(() => second.monitor.onApplicationBootstrap()).not.toThrow();
  expect(second.samples.startRequestSampling).not.toHaveBeenCalled();
  expect(vi.getTimerCount()).toBe(0);
});
