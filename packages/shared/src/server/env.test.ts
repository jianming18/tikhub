import { describe, expect, it } from "vitest";
import {
  parseDatabaseEnv,
  parseRedisEnv,
  parseWebEnv,
  parseWorkerEnv,
  webEnvSchema,
  workerEnvSchema,
} from "./index.js";

const shared = {
  DATABASE_URL: "postgresql://test:test@localhost:5432/tikhub",
  ENCRYPTION_MASTER_KEY: "ab".repeat(32),
};
const web = {
  ...shared,
  BETTER_AUTH_SECRET: "test-auth-secret".repeat(3),
  BETTER_AUTH_URL: "http://localhost:3000",
};

describe("server startup environment", () => {
  it("parses Web configuration with optional setup token and Caddy endpoint", () => {
    expect(
      parseWebEnv({
        ...web,
        NODE_ENV: "development",
        SETUP_TOKEN: "setup-only",
        CADDY_ADMIN_URL: "http://caddy:2019",
        UNRELATED: "ignored",
      }),
    ).toEqual({
      ...web,
      NODE_ENV: "development",
      SETUP_TOKEN: "setup-only",
      CADDY_ADMIN_URL: "http://caddy:2019",
      WORKER_PUBLISH_CONCURRENCY: 3,
      WORKER_SYNC_CONCURRENCY: 5,
      WORKER_CLEANUP_CONCURRENCY: 3,
    });
    expect(
      parseWebEnv({ ...web, SETUP_TOKEN: "", CADDY_ADMIN_URL: "" }),
    ).toMatchObject({
      NODE_ENV: "production",
      SETUP_TOKEN: undefined,
      CADDY_ADMIN_URL: undefined,
    });
    expect(webEnvSchema.safeParse(web).success).toBe(true);
  });

  it("supplies Worker concurrency fallbacks and parses decimal overrides", () => {
    expect(parseWorkerEnv(shared)).toEqual({
      WORKER_MEDIA_CONCURRENCY: 1,
      ...shared,
      NODE_ENV: "production",
      WORKER_PUBLISH_CONCURRENCY: 3,
      WORKER_SYNC_CONCURRENCY: 5,
      WORKER_CLEANUP_CONCURRENCY: 3,
      WORKER_ENGINE: "temporal",
      TEMPORAL_ADDRESS: "127.0.0.1:7233",
      TEMPORAL_NAMESPACE: "default",
    });
    expect(
      parseWorkerEnv({
        ...shared,
        WORKER_PUBLISH_CONCURRENCY: "2",
        WORKER_SYNC_CONCURRENCY: "3",
        WORKER_CLEANUP_CONCURRENCY: "4",
      }),
    ).toMatchObject({
      WORKER_PUBLISH_CONCURRENCY: 2,
      WORKER_SYNC_CONCURRENCY: 3,
      WORKER_CLEANUP_CONCURRENCY: 4,
    });
    expect(workerEnvSchema.safeParse(shared).success).toBe(true);
  });

  it("parses Temporal worker settings and rejects invalid engine or address values", () => {
    expect(
      parseWorkerEnv({
        ...shared,
        WORKER_ENGINE: "temporal",
        TEMPORAL_ADDRESS: "temporal:7233",
        TEMPORAL_NAMESPACE: "tikhub",
        TEMPORAL_TLS: "true",
        TEMPORAL_API_KEY: "secret-key",
      }),
    ).toMatchObject({
      WORKER_ENGINE: "temporal",
      TEMPORAL_ADDRESS: "temporal:7233",
      TEMPORAL_NAMESPACE: "tikhub",
      TEMPORAL_TLS: "true",
      TEMPORAL_API_KEY: "secret-key",
    });
    expect(
      parseWorkerEnv({
        ...shared,
        TEMPORAL_TLS: "",
        TEMPORAL_API_KEY: "",
      }),
    ).toMatchObject({ TEMPORAL_TLS: undefined, TEMPORAL_API_KEY: undefined });
    expect(() => parseWorkerEnv({ ...shared, WORKER_ENGINE: "redis" })).toThrow(
      /WORKER_ENGINE: invalid/,
    );
    for (const address of [
      "",
      "localhost",
      "localhost:0",
      "localhost:70000",
      "bad host:7233",
    ])
      expect(() =>
        parseWorkerEnv({ ...shared, TEMPORAL_ADDRESS: address }),
      ).toThrow(/TEMPORAL_ADDRESS: invalid/);
    expect(() =>
      parseWorkerEnv({ ...shared, TEMPORAL_NAMESPACE: "bad namespace" }),
    ).toThrow(/TEMPORAL_NAMESPACE: invalid/);
    expect(() => parseWorkerEnv({ ...shared, TEMPORAL_TLS: "yes" })).toThrow(
      /TEMPORAL_TLS: invalid/,
    );
  });

  it("reports missing configuration with variable names and reasons", () => {
    expect(() => parseWebEnv({})).toThrow(
      expect.objectContaining({
        code: "INVALID_ENVIRONMENT",
        issues: [
          { variable: "DATABASE_URL", reason: "missing" },
          { variable: "ENCRYPTION_MASTER_KEY", reason: "missing" },
          { variable: "BETTER_AUTH_SECRET", reason: "missing" },
          { variable: "BETTER_AUTH_URL", reason: "missing" },
        ],
      }),
    );
    expect(() => parseWorkerEnv({})).toThrow(/ENCRYPTION_MASTER_KEY: missing/);
  });

  it("excludes original invalid values from both the message and structured issues", () => {
    const invalid = {
      DATABASE_URL: "mysql://user:db-password@localhost/tikhub",
      ENCRYPTION_MASTER_KEY: "private-key-material",
      BETTER_AUTH_SECRET: "private-auth-secret",
      BETTER_AUTH_URL: "ftp://localhost",
      SETUP_TOKEN: "setup token",
      CADDY_ADMIN_URL: "http://user:admin-password@localhost",
    };
    expect(() => parseWebEnv(invalid)).toThrow(
      expect.objectContaining({
        code: "INVALID_ENVIRONMENT",
        issues: Object.keys(invalid).map((variable) => ({
          variable,
          reason: "invalid",
        })),
      }),
    );
    try {
      parseWebEnv(invalid);
    } catch (error) {
      for (const value of Object.values(invalid)) {
        expect(String(error)).not.toContain(value);
        expect(JSON.stringify(error)).not.toContain(value);
      }
    }
  });

  it.each(["", "0", "-1", "1.5", "1e2", "9007199254740992"])(
    "rejects invalid concurrency %j",
    (value) => {
      expect(() =>
        parseWorkerEnv({ ...shared, WORKER_SYNC_CONCURRENCY: value }),
      ).toThrow(/WORKER_SYNC_CONCURRENCY: invalid/);
    },
  );

  it("allows database commands to validate only DATABASE_URL", () => {
    expect(parseDatabaseEnv(shared)).toEqual({
      DATABASE_URL: shared.DATABASE_URL,
    });
    expect(() =>
      parseDatabaseEnv({ DATABASE_URL: "https://localhost" }),
    ).toThrow(/DATABASE_URL: invalid/);
  });
});

it("isolates Core and Cache and never reports Redis credentials", () => {
  const env = {
    REDIS_CORE_URL: "redis://:secret@localhost",
    REDIS_CACHE_URL: "redis://localhost:6380",
  };
  expect(parseRedisEnv(env)).toMatchObject({
    REDIS_KEY_PREFIX: "tikhub",
    REDIS_COMMAND_TIMEOUT_MS: 1000,
  });
  expect(() =>
    parseRedisEnv({ ...env, REDIS_CACHE_URL: "redis://:other@localhost:6379" }),
  ).toThrow("REDIS_CACHE_URL: invalid");
  expect(() =>
    parseRedisEnv({ ...env, REDIS_CORE_URL: "http://secret@localhost" }),
  ).toThrow(/^Environment configuration failed \(REDIS_CORE_URL: invalid\)$/);
});

it("requires explicit proxy trust and rejects ambiguous values", () => {
  expect(parseWebEnv(web).TRUST_CADDY_CLIENT_IP).toBeUndefined();
  expect(
    parseWebEnv({ ...web, TRUST_CADDY_CLIENT_IP: "true" })
      .TRUST_CADDY_CLIENT_IP,
  ).toBe("true");
  expect(() => parseWebEnv({ ...web, TRUST_CADDY_CLIENT_IP: "yes" })).toThrow(
    "TRUST_CADDY_CLIENT_IP",
  );
});
