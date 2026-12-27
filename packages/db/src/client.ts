import { createLogger, parseDatabaseEnv } from "@tikhub/shared/server";
import { drizzle } from "drizzle-orm/node-postgres";
import pg, { type PoolConfig } from "pg";
import * as schema from "./schema/index.js";

type Connection = string | PoolConfig;

export function createDb(connection: Connection) {
  const config =
    typeof connection === "string"
      ? { connectionString: connection }
      : connection;
  const pool = new pg.Pool({
    ...config,
    async onConnect(client) {
      await config.onConnect?.(client);
      // Quota dates and daily snapshots use UTC even if the server defaults to another zone.
      await client.query("SET TIME ZONE 'UTC'");
    },
  });
  pool.on("error", () => {
    createLogger({ service: "db" }).error("Idle PostgreSQL connection failed");
  });
  return drizzle({ client: pool, schema });
}

export type Db = ReturnType<typeof createDb>;

let singleton: Db | undefined;
let closing: Promise<void> | undefined;

export function getDb(connection?: Connection): Db {
  if (closing) {
    throw new Error("Database pool is closing");
  }
  singleton ??= createDb(connection ?? parseDatabaseEnv().DATABASE_URL);
  return singleton;
}

export function closeDb(): Promise<void> {
  if (!closing && singleton) {
    closing = singleton.$client.end().finally(() => {
      singleton = undefined;
      closing = undefined;
    });
  }
  return closing ?? Promise.resolve();
}
