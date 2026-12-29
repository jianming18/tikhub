import { afterEach, describe, expect, it, vi } from "vitest";

const getApiEnv = vi.hoisted(() =>
  vi.fn(() => ({
    API_BODY_LIMIT: "16mb",
    API_PORT: 3001,
    API_HOST: "127.0.0.1",
  })),
);
vi.mock("./config/env.js", () => ({ getApiEnv }));
vi.mock("./app.module.js", () => ({ AppModule: class {} }));
vi.mock("@nestjs/core", () => ({ NestFactory: { create: vi.fn() } }));
vi.mock("./common/logger.service.js", () => ({ LoggerService: class {} }));
vi.mock("./common/security-headers.middleware.js", () => ({
  securityHeadersMiddleware: () => {},
}));

import { startupEnv } from "./main.js";

const original = { ...process.env };

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in original)) delete process.env[key];
  }
  Object.assign(process.env, original);
  getApiEnv.mockClear();
});

describe("API startup environment", () => {
  it("validates Redis configuration alongside the API environment", () => {
    process.env.REDIS_CORE_URL = "redis://localhost:6379";
    process.env.REDIS_CACHE_URL = "redis://localhost:6380";
    expect(startupEnv()).toEqual({
      API_BODY_LIMIT: "16mb",
      API_PORT: 3001,
      API_HOST: "127.0.0.1",
    });
    expect(getApiEnv).toHaveBeenCalledOnce();
  });

  it("fails startup when Redis configuration is missing or invalid", () => {
    delete process.env.REDIS_CORE_URL;
    process.env.REDIS_CACHE_URL = "redis://localhost:6380";
    expect(() => startupEnv()).toThrow(
      expect.objectContaining({
        code: "INVALID_ENVIRONMENT",
        issues: [{ variable: "REDIS_CORE_URL", reason: "missing" }],
      }),
    );
    process.env.REDIS_CORE_URL = "redis://localhost:6379";
    process.env.REDIS_CACHE_URL = "redis://localhost:6379";
    expect(() => startupEnv()).toThrow(/REDIS_CACHE_URL: invalid/);
  });
});
