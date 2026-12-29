import { createHmac } from "node:crypto";
import { ApiFailure, ERROR_CODES } from "@tikhub/shared";
import {
  createLogger,
  decryptSecret,
  encryptSecret,
} from "@tikhub/shared/server";
import type { Redis } from "ioredis";

type AuthStorageLogger = { error: (context: object, message: string) => void };
const defaultLogger = createLogger({ service: "redis-auth-storage" });

export function authStorage(
  client: Redis,
  prefix: string,
  master: string,
  unavailable: (error?: unknown) => void,
  logger: AuthStorageLogger = defaultLogger,
) {
  const key = (name: string) =>
    prefix +
    ":v1:auth:" +
    createHmac("sha256", master).update(`session:${name}`).digest("hex");
  const decryptStored = (value: string, operation: "get" | "getAndDelete") => {
    try {
      return decryptSecret(value, master);
    } catch (err) {
      logger.error(
        { err, operation },
        "Stored session value could not be decrypted",
      );
      throw new ApiFailure(
        ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
        "Stored session value could not be decrypted",
      );
    }
  };
  const read = async (
    operation: "get" | "getAndDelete",
    name: string,
    load: () => Promise<string | null>,
  ) => {
    if (name.startsWith("verification:")) return null;
    let value: string | null;
    try {
      value = await load();
    } catch (err) {
      unavailable(err);
      return null;
    }
    return value ? decryptStored(value, operation) : null;
  };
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
    getAndDelete(name: string) {
      return read("getAndDelete", name, () => client.getdel(key(name)));
    },
    get(name: string) {
      return read("get", name, () => client.get(key(name)));
    },
    async set(name: string, value: string, ttl?: number) {
      if (name.startsWith("verification:") || !ttl || ttl <= 0) return;
      try {
        await client.set(key(name), encryptSecret(value, master), "EX", ttl);
      } catch (err) {
        unavailable(err);
      }
    },
    async delete(name: string) {
      try {
        await client.del(key(name));
      } catch (err) {
        unavailable(err);
      }
    },
  };
}
