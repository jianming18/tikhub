import { randomUUID } from "node:crypto";
import { platformEndpointSchema, platformSchema } from "@tikhub/shared";
import { parseRedisEnv } from "@tikhub/shared/server";
import { expect, it, vi } from "vitest";
import {
  authStorage,
  cached,
  consumeLimit,
  fixedWindow,
  invalidate,
  platformGate,
  redisClient,
  redisHealth,
  withDistributedLock,
} from "./index.js";

it.runIf(process.env.TIKHUB_REDIS_TEST === "1")(
  "keeps a late overview read out of the new admin cache generation",
  async () => {
    const env = parseRedisEnv();
    const core = redisClient(env, "core");
    const cache = redisClient(env, "cache");
    const prefix = randomUUID();
    const started = Promise.withResolvers<void>();
    const pending = Promise.withResolvers<number>();
    const read = (load: () => Promise<number>) =>
      cached(
        { core, cache, prefix },
        "admin",
        ["overview"],
        15,
        { parse: Number },
        load,
      );
    try {
      const old = read(() => {
        started.resolve();
        return pending.promise;
      });
      await started.promise;
      await invalidate(cache, prefix, "admin");
      const fresh = vi.fn(async () => 2);
      expect(await read(fresh)).toBe(2);
      pending.resolve(3);
      expect(await old).toBe(3);
      expect(await read(fresh)).toBe(2);
      expect(fresh).toHaveBeenCalledOnce();
    } finally {
      pending.resolve(3);
      core.disconnect();
      cache.disconnect();
    }
  },
);

it.runIf(process.env.TIKHUB_REDIS_TEST === "1")(
  "shares budgets across connections, fences expired owners and encrypts sessions",
  async () => {
    const env = parseRedisEnv();
    const a = redisClient(env, "core"),
      b = redisClient(env, "core"),
      cache = redisClient(env, "cache");
    const key = randomUUID();
    const clients = [a, b];
    try {
      const clientsByRole = { core: a, cache, prefix: key };
      const read = vi.fn(async () => ({ n: 1 }));
      const schema = { parse: (input: unknown) => input as { n: number } };
      const metrics = (user: string) =>
        cached(clientsByRole, user, {}, 30, schema, read);
      await Promise.all([metrics("one"), metrics("one")]);
      expect(read).toHaveBeenCalledTimes(1);
      await metrics("two");
      await invalidate(cache, key, "one");
      await metrics("one");
      expect(read).toHaveBeenCalledTimes(3);
      expect(await redisHealth(a)).toMatchObject({ online: true });
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, i) =>
          consumeLimit(clients[i % 2], key, 10),
        ),
      );
      expect(results.filter(Boolean)).toHaveLength(10);
      expect(await cache.exists(key)).toBe(0);
      await a.pexpire(key, 1);
      await expect.poll(() => consumeLimit(b, key, 10)).toBe(true);
      expect(await consumeLimit(a, `${key}ai`, 1, "tokenBucket")).toBe(true);
      expect(await consumeLimit(b, `${key}ai`, 1, "tokenBucket")).toBe(false);
      expect(await fixedWindow(a, `${key}fixed`, 1, 60)).toBe(0);
      expect(await fixedWindow(b, `${key}fixed`, 1, 60)).toBeGreaterThan(0);
      const lock = `${key}lock`;
      await withDistributedLock(a, lock, 3000, 0, async () => {
        await expect(
          withDistributedLock(b, lock, 3000, 0, async () => true),
        ).rejects.toThrow("unavailable");
        await b.set(lock, "replacement", "PX", 5000);
      });
      expect(await b.get(lock)).toBe("replacement");
      const storage = authStorage(a, key, "ae".repeat(32), vi.fn());
      await storage.set("session-123", "sensitive", 60);
      const [name] = await b.keys(`${key}:v1:auth:*`);
      expect(name).not.toContain("session-123");
      expect(await b.get(name)).not.toContain("sensitive");
      expect(await storage.getAndDelete("session-123")).toBe("sensitive");
      expect(await storage.get("session-123")).toBeNull();
    } finally {
      a.disconnect();
      b.disconnect();
      cache.disconnect();
    }
  },
);

it.runIf(process.env.TIKHUB_REDIS_TEST === "1")(
  "shares platform budgets by endpoint across connections and supports abort during refill",
  async () => {
    const env = parseRedisEnv();
    const a = redisClient(env, "core"),
      b = redisClient(env, "core");
    const prefix = randomUUID();
    const { tiktok, youtube } = platformSchema.enum;
    const { publish_init, identity } = platformEndpointSchema.enum;
    try {
      const producer = platformGate(a, prefix, tiktok);
      const consumer = platformGate(b, prefix, tiktok);
      await Promise.all(
        Array.from({ length: 6 }, () => producer(publish_init)),
      );
      await expect(
        consumer(publish_init, AbortSignal.timeout(100)),
      ).rejects.toThrow();
      await consumer(identity);
      await platformGate(b, prefix, youtube)(publish_init);
      await consumer(publish_init);
    } finally {
      a.disconnect();
      b.disconnect();
    }
  },
);

it.each(["close", "reconnecting", "end"] as const)(
  "reads from source without queueing cache commands while %s",
  async (status) => {
    const cache = redisClient(
      parseRedisEnv({
        REDIS_CORE_URL: "redis://localhost:6379",
        REDIS_CACHE_URL: "redis://localhost:6380",
      }),
      "cache",
    );
    const get = vi.spyOn(cache, "get").mockResolvedValue(null);
    const load = vi.fn(async () => 42);
    try {
      cache.status = status;
      expect(
        await cached(
          { core: cache, cache, prefix: "test" },
          "scope",
          {},
          30,
          { parse: Number },
          load,
        ),
      ).toBe(42);
      expect(get).not.toHaveBeenCalled();
      expect(load).toHaveBeenCalledOnce();
    } finally {
      cache.disconnect();
    }
  },
);
