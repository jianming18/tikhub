import { randomUUID } from "node:crypto";
import { writeFile } from "node:fs/promises";
import process from "node:process";
import { closeDb, getDb } from "@tikhub/db";
import { createLogger, parseWorkerEnv } from "@tikhub/shared/server";
import { closeRedis } from "./redis.js";
import { runWorker } from "./runtime.js";

const logger = createLogger({ service: "worker" });
const stop = new AbortController();
function shutdown() {
  if (stop.signal.aborted) return;
  stop.abort();
  setTimeout(() => {
    logger.error("Worker shutdown exceeded its deadline");
    process.exit(1);
  }, 45_000).unref();
}
process.once("SIGINT", shutdown);
process.once("SIGTERM", shutdown);

try {
  const env = parseWorkerEnv();
  const workerId = randomUUID();
  if (env.NODE_ENV === "production")
    await writeFile("/tmp/tikhub-worker-id", workerId, { mode: 0o600 });
  await runWorker(
    getDb({
      connectionString: env.DATABASE_URL,
      connectionTimeoutMillis: 5000,
      statement_timeout: 10000,
    }),
    env,
    logger,
    stop.signal,
    workerId,
  );
} catch (error) {
  logger.error({ err: error }, "Worker could not run");
  process.exitCode = 1;
} finally {
  closeRedis();
  await closeDb();
}
