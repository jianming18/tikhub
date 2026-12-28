import { afterEach, expect, it, vi } from "vitest";
import { AdminMonitorService } from "./admin-monitor.service.js";

const env = vi.hoisted(() => ({
  NODE_ENV: "production",
  API_DISABLE_BACKGROUND_JOBS: "false",
  CADDY_ADMIN_URL: "http://caddy:2019",
  ENCRYPTION_MASTER_KEY: "master",
}));
vi.mock("../../config/env.js", () => ({
  getApiEnv: () => env,
  backgroundJobsDisabled: () =>
    env.NODE_ENV === "test" || env.API_DISABLE_BACKGROUND_JOBS === "true",
}));

afterEach(() => {
  env.NODE_ENV = "production";
  env.API_DISABLE_BACKGROUND_JOBS = "false";
  vi.useRealTimers();
  vi.clearAllMocks();
});

function service() {
  const samples = { startRequestSampling: vi.fn() };
  const settings = {
    reconcileDomain: vi.fn(async () => {}),
  };
  const gateway = { collectGateway: vi.fn(async () => {}) };
  const detector = { scanAdminAlerts: vi.fn(async () => {}) };
  const delivery = { dispatchAdminAlerts: vi.fn(async () => {}) };
  const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
  const db = { marker: "db" };
  const monitor = new AdminMonitorService(
    { getDb: () => db } as never,
    logger as never,
    samples as never,
    settings as never,
    gateway as never,
    detector as never,
    delivery as never,
  );
  return {
    monitor,
    samples,
    settings,
    gateway,
    detector,
    delivery,
    logger,
    db,
  };
}

it("skips background work when disabled or in tests", () => {
  vi.useFakeTimers();
  env.NODE_ENV = "test";
  const { monitor, samples } = service();
  monitor.onApplicationBootstrap();
  expect(samples.startRequestSampling).not.toHaveBeenCalled();
  env.NODE_ENV = "production";
  env.API_DISABLE_BACKGROUND_JOBS = "true";
  monitor.onApplicationBootstrap();
  expect(samples.startRequestSampling).not.toHaveBeenCalled();
  env.API_DISABLE_BACKGROUND_JOBS = "false";
});

it("runs the monitor tick and reschedules until shutdown", async () => {
  vi.useFakeTimers();
  env.NODE_ENV = "production";
  env.API_DISABLE_BACKGROUND_JOBS = "false";
  const { monitor, samples, settings, gateway, detector, delivery } = service();
  monitor.onApplicationBootstrap();
  expect(samples.startRequestSampling).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(1000);
  expect(settings.reconcileDomain).toHaveBeenCalledTimes(1);
  expect(gateway.collectGateway).toHaveBeenCalledWith("http://caddy:2019");
  expect(detector.scanAdminAlerts).toHaveBeenCalledWith({ marker: "db" });
  expect(delivery.dispatchAdminAlerts).toHaveBeenCalledWith(
    { marker: "db" },
    "master",
  );
  await vi.advanceTimersByTimeAsync(60_000);
  expect(settings.reconcileDomain).toHaveBeenCalledTimes(2);
  monitor.onApplicationShutdown();
  await vi.advanceTimersByTimeAsync(120_000);
  expect(settings.reconcileDomain).toHaveBeenCalledTimes(2);
});

it("logs domain reconciliation and scan failures without stopping the loop", async () => {
  vi.useFakeTimers();
  env.NODE_ENV = "production";
  env.API_DISABLE_BACKGROUND_JOBS = "false";
  const { monitor, settings, detector, logger } = service();
  settings.reconcileDomain.mockRejectedValueOnce(new Error("caddy"));
  detector.scanAdminAlerts.mockRejectedValueOnce(new Error("db"));
  monitor.onApplicationBootstrap();
  await vi.advanceTimersByTimeAsync(1000);
  expect(logger.warn).toHaveBeenCalledWith(
    { err: expect.any(Error) },
    "Domain reconciliation failed",
  );
  expect(logger.warn).toHaveBeenCalledWith(
    { err: expect.any(Error) },
    "Administrator alert scan could not complete",
  );
  monitor.onApplicationShutdown();
});
