import { createHash, randomUUID } from "node:crypto";
import type { Redis } from "ioredis";
import { withDistributedLock } from "./lock.js";

function versionKey(prefix: string, scope: string) {
  return `${prefix}:v1:version:${createHash("sha256").update(scope).digest("hex")}`;
}
export function invalidate(client: Redis, prefix: string, scope: string) {
  return client.set(versionKey(prefix, scope), randomUUID(), "EX", 3600);
}

export async function cached<T>(
  clients: { core: Redis; cache: Redis; prefix: string },
  scope: string,
  query: unknown,
  ttl: number,
  schema: { parse: (v: unknown) => T },
  load: () => Promise<T>,
): Promise<T> {
  const { cache, core, prefix } = clients;
  if (["close", "reconnecting", "end"].includes(cache.status)) return load();
  const version = versionKey(prefix, scope);
  const hash = createHash("sha256").update(JSON.stringify(query)).digest("hex");
  let source: Promise<T> | undefined;
  const read = () => {
    source ??= load();
    return source;
  };
  try {
    // A new random generation on a missing version prevents eviction from reviving old data.
    let generation = await cache.get(version);
    if (!generation) {
      await cache.set(version, randomUUID(), "EX", 3600, "NX");
      generation = await cache.get(version);
      if (!generation) return read();
    }
    const key = `${version}:${generation}:${hash}`;
    const hit = await cache.get(key);
    if (hit !== null) return schema.parse(JSON.parse(hit));
    return await withDistributedLock(
      core,
      `${key}:fill`,
      5000,
      350,
      async (signal) => {
        const second = await cache.get(key);
        if (second !== null) return schema.parse(JSON.parse(second));
        const value = await read();
        if (!signal.aborted && (await cache.get(version)) === generation)
          await cache.set(
            key,
            JSON.stringify(value),
            "EX",
            Math.ceil(ttl * (0.9 + Math.random() * 0.1)),
          );
        return value;
      },
    );
  } catch {
    return read();
  }
}

export async function redisHealth(client: Redis) {
  const start = performance.now();
  try {
    const info = await client.info();
    const number = (field: string) => {
      const match = info.match(new RegExp(`^${field}:([0-9]+)`, "m"));
      return match ? Number(match[1]) : null;
    };
    return {
      online: true,
      latencyMs: Math.round(performance.now() - start),
      usedBytes: number("used_memory"),
      maxBytes: number("maxmemory"),
      connections: number("connected_clients"),
      hits: number("keyspace_hits"),
      misses: number("keyspace_misses"),
      evictions: number("evicted_keys"),
      aof: number("aof_enabled") === 1,
    };
  } catch {
    return {
      online: false,
      latencyMs: null,
      usedBytes: null,
      maxBytes: null,
      connections: null,
      hits: null,
      misses: null,
      evictions: null,
      aof: null,
    };
  }
}
