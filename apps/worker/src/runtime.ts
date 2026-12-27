import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";
import { type Db, workerHeartbeats } from "@tikhub/db";
import { createQueues } from "@tikhub/queue";
import {
  jobTypeSchema,
  WORKER_FAILURE_CODES,
  workerHeartbeatStatusSchema,
} from "@tikhub/shared";
import {
  type createLogger,
  parseRedisEnv,
  type parseWorkerEnv,
  processStats,
} from "@tikhub/shared/server";
import { sql } from "drizzle-orm";
import { failJob, jobRegistry } from "./job-registry.js";
import { maintain, readScheduler } from "./maintenance.js";
import { dispatch } from "./outbox.js";
import {
  claim,
  type Job,
  payloadId,
  releaseUnstarted,
  renew,
  withLease,
} from "./queue.js";
import { invalidateMetrics } from "./redis.js";
import { runTemporalWorker } from "./temporal/runtime.js";
import { sweepTourAssets } from "./tour-cleanup.js";

type Logger = ReturnType<typeof createLogger>;
type Env = ReturnType<typeof parseWorkerEnv>;
type Task = { job: Job; abort: AbortController; done: Promise<void> };
const heartbeatState = workerHeartbeatStatusSchema.enum;

export async function runWorker(
  db: Db,
  env: Env,
  logger: Logger,
  stop: AbortSignal,
  workerId = randomUUID(),
) {
  if (env.WORKER_ENGINE === "temporal")
    return runTemporalWorker(db, env, logger, stop, workerId);
  const startedAt = new Date();
  const tasks = new Map<string, Task>();
  let settings = await readScheduler(db, env);
  let nextHeartbeat = 0;
  let nextSettingsRefresh = 0;
  let nextRegistration = 0;
  let publishing = 0;
  const queues = createQueues(parseRedisEnv(), () =>
    logger.warn("Queue operation failed"),
  );
  function configure() {
    const limits = {
      publish: settings.publishConcurrency,
      sync: settings.syncConcurrency,
      cleanup: settings.cleanupConcurrency,
      media: env.WORKER_MEDIA_CONCURRENCY,
      independent: 2,
    };
    for (const kind of jobTypeSchema.options) {
      const { pool } = jobRegistry[kind];
      queues.consume(kind, limits[pool], async (delivery) => {
        // Publishing, polling and cover jobs share one I/O budget across their queues.
        const shared = pool === "publish";
        while (
          shared &&
          publishing >= settings.publishConcurrency &&
          !stop.aborted
        )
          await sleep(100);
        if (stop.aborted) return;
        if (shared) publishing++;
        try {
          const [job] = await claim(db, workerId, [kind], 1, delivery);
          if (!job) return;
          if (stop.aborted)
            await withLease(db, job, (tx) => releaseUnstarted(tx, job));
          else await start(job);
        } finally {
          if (shared) publishing--;
        }
      });
    }
  }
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

  function start(job: Job) {
    const abort = new AbortController();
    const log = logger.child({
      jobId: job.id,
      userId: payloadId(job, "userId") || null,
      recordId: payloadId(job, "publishRecordId") || null,
    });
    const done = jobRegistry[job.type]
      .handler(
        db,
        job,
        env.ENCRYPTION_MASTER_KEY,
        abort.signal,
        env.BETTER_AUTH_URL,
      )
      .catch(async () => {
        log.warn(
          { type: job.type, attempt: job.attempts },
          "Task execution failed",
        );
        await withLease(db, job, (tx) =>
          failJob(tx, job, WORKER_FAILURE_CODES.TASK_EXECUTION_FAILED),
        );
      })
      .catch(() => log.error("Task outcome could not be persisted"))
      .then(() =>
        invalidateMetrics(payloadId(job, "userId")).catch(() =>
          log.warn("Metrics cache invalidation failed"),
        ),
      )
      .finally(() => {
        tasks.delete(job.deliveryId);
      });
    tasks.set(job.deliveryId, { job, abort, done });
    return done;
  }

  async function refreshLeases() {
    await Promise.all(
      [...tasks.values()]
        .filter(({ abort }) => !abort.signal.aborted)
        .map(async ({ job, abort }) => {
          if (!(await renew(db, job))) abort.abort();
        }),
    );
  }

  let sending: Promise<void> | undefined;
  let registration: Promise<void> | undefined;
  try {
    await heartbeat(heartbeatState.running);
    nextHeartbeat = Date.now() + 30_000;
    logger.info({ workerId }, "Worker started");
    configure();
    while (!stop.aborted) {
      try {
        const now = Date.now();
        if (now >= nextHeartbeat) {
          await refreshLeases();
          await heartbeat(heartbeatState.running);
          nextHeartbeat = now + 30000;
        }
        if (now >= nextSettingsRefresh) {
          settings = await readScheduler(db, env);
          configure();
          nextSettingsRefresh = now + 15000;
        }
        if (now >= nextRegistration && !registration) {
          nextRegistration = now + 60000;
          registration = queues
            .schedule(async () => {
              if (stop.aborted) return;
              const removed = await maintain(db, settings);
              if (removed.deletedLogs)
                logger.info(removed, "Admin logs pruned");
              await sweepTourAssets(db, env.ENCRYPTION_MASTER_KEY, logger);
            })
            .catch(() => logger.warn("Could not register maintenance"))
            .finally(() => {
              registration = undefined;
            });
        }
        // A stalled Redis connection must never block heartbeat and execution fencing.
        if (!sending)
          sending = dispatch(db, queues)
            .then(() => undefined)
            .catch(() => logger.warn("Outbox dispatch failed"))
            .finally(() => {
              sending = undefined;
            });
      } catch {
        logger.error({ workerId }, "Worker could not refresh runtime state");
      }
      await sleep(1000, undefined, { signal: stop }).catch(() => undefined);
    }
  } finally {
    const deadline = AbortSignal.timeout(35_000);
    while (tasks.size && !deadline.aborted) {
      await refreshLeases().catch(() =>
        logger.warn(
          { workerId },
          "Leases could not be renewed during shutdown",
        ),
      );
      await Promise.race([
        Promise.all([...tasks.values()].map(({ done }) => done)),
        sleep(1000, undefined, { signal: deadline }).catch(() => undefined),
      ]);
    }
    for (const { abort } of tasks.values()) abort.abort();
    // Let in-flight scheduling and outbox writes finish before disconnecting Redis.
    await Promise.race([
      Promise.allSettled([sending, registration]),
      sleep(2000, undefined, { ref: false }),
    ]);
    await queues.close(deadline.aborted);
    await heartbeat(heartbeatState.stopped);
    logger.info({ workerId, unfinishedTasks: tasks.size }, "Worker stopped");
  }
}
