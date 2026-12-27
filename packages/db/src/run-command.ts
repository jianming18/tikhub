import { existsSync } from "node:fs";
import process from "node:process";
import { createLogger } from "@tikhub/shared/server";
import { closeDb, type Db, getDb } from "./client.js";

export async function runDatabaseCommand(
  command: "migrate" | "seed",
  run: (db: Db) => Promise<void>,
): Promise<void> {
  const envFile = new URL("../../../.env", import.meta.url);
  if (existsSync(envFile)) {
    process.loadEnvFile(envFile);
  }

  const logger = createLogger({ service: "db" });
  // Environment validation exposes only variable names and validation reasons.
  const db = getDb();

  try {
    await run(db);
    logger.info({ command }, "Database command completed");
  } catch (error) {
    const cause = error instanceof Error ? (error.cause ?? error) : error;
    const code =
      cause && typeof cause === "object" && "code" in cause
        ? cause.code
        : undefined;
    const sqlState =
      typeof code === "string" && /^[A-Z0-9]{5}$/.test(code) ? code : undefined;
    logger.error({ command, sqlState }, "Database command failed");
    process.exitCode = 1;
  } finally {
    await closeDb();
  }
}
