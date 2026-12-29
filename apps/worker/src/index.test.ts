import { afterEach, describe, expect, it, vi } from "vitest";

const runWorker = vi.hoisted(() => vi.fn(async () => {}));
const closeRedis = vi.hoisted(() => vi.fn());
vi.mock("./runtime.js", () => ({ runWorker }));
vi.mock("./redis.js", () => ({ closeRedis }));
vi.mock("@tikhub/db", () => ({
  closeDb: vi.fn(async () => {}),
  getDb: vi.fn(),
}));

import { startupEnv } from "./index.js";

const original = { ...process.env };

afterEach(() => {
  for (const key of Object.keys(process.env)) {
    if (!(key in original)) delete process.env[key];
  }
  Object.assign(process.env, original);
});

function validWorkerEnv() {
  process.env.DATABASE_URL = "postgresql://test:test@localhost:5432/tikhub";
  process.env.ENCRYPTION_MASTER_KEY = "ab".repeat(32);
  process.env.REDIS_CORE_URL = "redis://localhost:6379";
  process.env.REDIS_CACHE_URL = "redis://localhost:6380";
}

describe("Worker startup environment", () => {
  it("validates Redis configuration alongside the worker environment", () => {
    validWorkerEnv();
    expect(startupEnv()).toMatchObject({
      DATABASE_URL: "postgresql://test:test@localhost:5432/tikhub",
      ENCRYPTION_MASTER_KEY: "ab".repeat(32),
    });
    expect(runWorker).not.toHaveBeenCalled();
  });

  it("fails startup when Redis configuration is missing or invalid", () => {
    validWorkerEnv();
    delete process.env.REDIS_CORE_URL;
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
