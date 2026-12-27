import { createHmac } from "node:crypto";
import { decryptSecret, encryptSecret } from "@tikhub/shared/server";
import type { Redis } from "ioredis";

export function authStorage(
  client: Redis,
  prefix: string,
  master: string,
  unavailable: () => void,
) {
  const key = (name: string) =>
    prefix +
    ":v1:auth:" +
    createHmac("sha256", master).update(`session:${name}`).digest("hex");
  return {
    async increment(name: string, ttl: number) {
      return Number(
        await client.eval(
          "local n=redis.call('incr',KEYS[1]); if n==1 then redis.call('expire',KEYS[1],ARGV[1]) end; return n",
          1,
          key(`counter:${name}`),
          ttl,
        ),
      );
    },
    async getAndDelete(name: string) {
      if (name.startsWith("verification:")) return null;
      const value = await client.getdel(key(name));
      return value ? decryptSecret(value, master) : null;
    },
    async get(name: string) {
      if (name.startsWith("verification:")) return null;
      try {
        const value = await client.get(key(name));
        return value ? decryptSecret(value, master) : null;
      } catch {
        unavailable();
        return null;
      }
    },
    async set(name: string, value: string, ttl?: number) {
      if (name.startsWith("verification:") || !ttl || ttl <= 0) return;
      try {
        await client.set(key(name), encryptSecret(value, master), "EX", ttl);
      } catch {
        unavailable();
      }
    },
    async delete(name: string) {
      try {
        await client.del(key(name));
      } catch {
        unavailable();
      }
    },
  };
}
