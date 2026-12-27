import { randomUUID } from "node:crypto";
import { setTimeout as wait } from "node:timers/promises";
import type { Redis } from "ioredis";

const renew = `if redis.call("get",KEYS[1]) == ARGV[1] then return redis.call("pexpire",KEYS[1],ARGV[2]) end return 0`;
const release = `if redis.call("get",KEYS[1]) == ARGV[1] then return redis.call("del",KEYS[1]) end return 0`;

export async function withDistributedLock<T>(
  client: Redis,
  key: string,
  ttlMs: number,
  waitMs: number,
  action: (signal: AbortSignal) => Promise<T>,
) {
  const token = randomUUID();
  const deadline = performance.now() + waitMs;
  while (!(await client.set(key, token, "PX", ttlMs, "NX"))) {
    if (performance.now() >= deadline) throw new Error("Lock unavailable");
    await wait(25 + Math.random() * 40);
  }
  const controller = new AbortController();
  let pending = false;
  const timer = setInterval(
    async () => {
      if (pending || controller.signal.aborted) return;
      pending = true;
      try {
        if ((await client.eval(renew, 1, key, token, ttlMs)) !== 1)
          controller.abort();
      } catch {
        controller.abort();
      } finally {
        pending = false;
      }
    },
    Math.max(1, Math.floor(ttlMs / 3)),
  );
  try {
    const result = await action(controller.signal);
    controller.signal.throwIfAborted();
    return result;
  } finally {
    clearInterval(timer);
    await client.eval(release, 1, key, token).catch(() => undefined);
  }
}
