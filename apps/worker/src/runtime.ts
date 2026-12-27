import { setTimeout as sleep } from "node:timers/promises";
import { IllegalStateError, type Worker } from "@temporalio/worker";
import { type Db, workerHeartbeats } from "@tikhub/db";
import { workerHeartbeatStatusSchema } from "@tikhub/shared";
import {
  type createLogger,
  type parseWorkerEnv,
  processStats,
} from "@tikhub/shared/server";
import { sql } from "drizzle-orm";
import { readScheduler } from "./maintenance.js";
import { createActivityHandlers } from "./temporal/activities.js";
import { connectTemporal } from "./temporal/client.js";
import { dispatchTemporal } from "./temporal/dispatcher.js";
import { limitsFromSettings, PoolLimiter } from "./temporal/limiter.js";
import { ensureMaintenanceSchedule } from "./temporal/schedule.js";
import { TaskRegistry } from "./temporal/tasks.js";
import { createTemporalWorkers } from "./temporal/worker.js";

type Logger = ReturnType<typeof createLogger>;
type Env = ReturnType<typeof parseWorkerEnv>;
const heartbeatState = workerHeartbeatStatusSchema.enum;

export async function runWorker(
  db: Db,
  env: Env,
  logger: Logger,
  stop: AbortSignal,
  workerId: string,
) {
  const startedAt = new Date();
  const tasks = new TaskRegistry();
  let settings = await readScheduler(db, env);
  const limiter = new PoolLimiter(
    limitsFromSettings(settings, env.WORKER_MEDIA_CONCURRENCY),
  );
  const internalStop = new AbortController();
  const onStop = () => internalStop.abort();
  if (stop.aborted) internalStop.abort();
  else stop.addEventListener("abort", onStop, { once: true });
  let connection:
    | Awaited<ReturnType<typeof connectTemporal>>["connection"]
    | undefined;
  let client: Awaited<ReturnType<typeof connectTemporal>>["client"] | undefined;
  let workers: Worker[] = [];
  let runs: Promise<void>[] = [];
  let workerError: unknown;
  let sending: Promise<void> | undefined;
  let started = false;
  let nextHeartbeat = 0;
  let nextSettingsRefresh = 0;

  async function heartbeat(
    status: (typeof heartbeatState)[keyof typeof heartbeatState],
  ) {
    const { publishConcurrency, syncConcurrency, cleanupConcurrency } =
      settings;
    const values = {
      status,
      lastHeartbeatAt: sql`now()`,
      metadata: {
        process: processStats(),
        publishConcurrency,
        syncConcurrency,
        cleanupConcurrency,
      },
    };
    await db
      .insert(workerHeartbeats)
      .values({ workerId, startedAt, ...values })
      .onConflictDoUpdate({ target: workerHeartbeats.workerId, set: values });
  }

  let failure: unknown;
  try {
    try {
      const connected = await connectTemporal(env);
      connection = connected.connection;
      client = connected.client;
      await ensureMaintenanceSchedule(client, logger);
      const activities = createActivityHandlers({
        db,
        env,
        logger,
        workerId,
        limiter,
        stop: internalStop.signal,
        tasks,
      });
      workers = await createTemporalWorkers({
        connection,
        env,
        workerId,
        activities,
      });
    } catch (error) {
      logger.error({ err: error, workerId }, "Temporal worker could not start");
      throw error;
    }
    runs = workers.map((worker) =>
      worker.run().catch((error) => {
        workerError ??= error;
        internalStop.abort();
      }),
    );
    await heartbeat(heartbeatState.running);
    started = true;
    nextHeartbeat = Date.now() + 30_000;
    nextSettingsRefresh = Date.now() + 15_000;
    logger.info({ workerId, engine: "temporal" }, "Worker started");
    while (!internalStop.signal.aborted) {
      try {
        const now = Date.now();
        if (now >= nextHeartbeat) {
          await tasks.refreshLeases(db);
          await heartbeat(heartbeatState.running);
          nextHeartbeat = now + 30_000;
        }
        if (now >= nextSettingsRefresh) {
          settings = await readScheduler(db, env);
          limiter.setLimits(
            limitsFromSettings(settings, env.WORKER_MEDIA_CONCURRENCY),
          );
          nextSettingsRefresh = now + 15_000;
        }
        if (!sending && client)
          sending = dispatchTemporal(db, client, logger)
            .then(() => undefined)
            .catch((error) =>
              logger.warn({ err: error }, "Temporal dispatch failed"),
            )
            .finally(() => {
              sending = undefined;
            });
      } catch (error) {
        logger.error(
          { err: error, workerId },
          "Worker could not refresh runtime state",
        );
      }
      await sleep(1000, undefined, { signal: internalStop.signal }).catch(
        () => undefined,
      );
    }
  } catch (error) {
    failure = error;
  } finally {
    const deadline = AbortSignal.timeout(35_000);
    for (const worker of workers) {
      try {
        worker.shutdown();
      } catch (error) {
        // The SDK runtime may already be shutting workers down on SIGTERM/SIGINT.
        if (!(error instanceof IllegalStateError)) failure ??= error;
      }
    }
    while (tasks.size && !deadline.aborted) {
      await tasks
        .refreshLeases(db)
        .catch(() =>
          logger.warn(
            { workerId },
            "Leases could not be renewed during shutdown",
          ),
        );
      await Promise.race([
        tasks.waitAll(),
        sleep(1000, undefined, { signal: deadline }).catch(() => undefined),
      ]);
    }
    tasks.abortAll();
    await Promise.race([
      Promise.allSettled(runs),
      sleep(5000, undefined, { ref: false }),
    ]);
    await Promise.race([
      Promise.allSettled([sending]),
      sleep(2000, undefined, { ref: false }),
    ]);
    if (connection)
      await connection
        .close()
        .catch((error) =>
          logger.warn({ err: error }, "Temporal connection close failed"),
        );
    if (started)
      await heartbeat(heartbeatState.stopped).catch((error) =>
        logger.warn({ err: error }, "Could not record stopped heartbeat"),
      );
    logger.info({ workerId, unfinishedTasks: tasks.size }, "Worker stopped");
    stop.removeEventListener("abort", onStop);
  }
  if (workerError) throw workerError;
  if (failure) throw failure;
}
