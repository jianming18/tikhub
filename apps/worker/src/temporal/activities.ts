import { Context } from "@temporalio/activity";
import { type Db, jobs } from "@tikhub/db";
import { type JobType, WORKER_FAILURE_CODES } from "@tikhub/shared";
import type { createLogger, parseWorkerEnv } from "@tikhub/shared/server";
import { eq, sql } from "drizzle-orm";
import { failJob, jobRegistry } from "../job-registry.js";
import { maintain, readScheduler } from "../maintenance.js";
import {
  claim,
  type Job,
  payloadId,
  releaseUnstarted,
  renew,
  withLease,
} from "../queue.js";
import { invalidateMetrics } from "../redis.js";
import { sweepTourAssets } from "../tour-cleanup.js";
import {
  type JobAttemptResult,
  type JobWorkflowInput,
  parseJobWorkflowInput,
  type ReconcileJobInput,
  type ReconcileResult,
} from "./contracts.js";
import { limiterKeyForJobType, type PoolLimiter } from "./limiter.js";
import { decideReconcile } from "./reconcile.js";
import type { TaskRegistry } from "./tasks.js";

export type TemporalActivityDeps = {
  db: Db;
  env: ReturnType<typeof parseWorkerEnv>;
  logger: ReturnType<typeof createLogger>;
  workerId: string;
  limiter: PoolLimiter;
  stop: AbortSignal;
  tasks: TaskRegistry;
};

function startHeartbeat(phase: string, details: Record<string, unknown> = {}) {
  const ctx = Context.current();
  ctx.heartbeat({ phase, ...details });
  const timer = setInterval(() => {
    try {
      ctx.heartbeat({ phase, ...details });
    } catch {
      // The activity context is already closed or cancelled.
    }
  }, 15_000);
  return () => clearInterval(timer);
}

async function executeJobAttempt(
  deps: TemporalActivityDeps,
  type: JobType,
  rawInput: unknown,
): Promise<JobAttemptResult> {
  const input = parseJobWorkflowInput(rawInput, type);
  const ctx = Context.current();
  const abort = new AbortController();
  const onCancel = () => abort.abort(new Error("Activity cancelled"));
  ctx.cancellationSignal.addEventListener("abort", onCancel, { once: true });
  if (ctx.cancellationSignal.aborted) onCancel();
  let heartbeatTimer: ReturnType<typeof setInterval> | undefined;
  let leaseTimer: ReturnType<typeof setInterval> | undefined;
  let release: (() => void) | undefined;
  let job: Job | undefined;
  let resolveDone: (() => void) | undefined;
  try {
    ctx.heartbeat({
      phase: "entered",
      jobId: input.jobId,
      deliveryId: input.deliveryId,
      type,
    });
    heartbeatTimer = setInterval(() => {
      try {
        ctx.heartbeat({
          phase: "running",
          jobId: input.jobId,
          deliveryId: input.deliveryId,
          type,
        });
      } catch {
        onCancel();
      }
    }, 15_000);
    const waitSignal = AbortSignal.any([abort.signal, deps.stop]);
    release = await deps.limiter.acquire(
      limiterKeyForJobType(type),
      waitSignal,
    );
    if (deps.stop.aborted) throw new Error("Worker is stopping");
    const [claimed] = await claim(deps.db, deps.workerId, [type], 1, {
      id: input.jobId,
      deliveryId: input.deliveryId,
    });
    if (!claimed) return { status: "not_claimed" };
    job = claimed;
    if (deps.stop.aborted) {
      await withLease(deps.db, claimed, (tx) => releaseUnstarted(tx, claimed));
      return { status: "released" };
    }
    const done = new Promise<void>((resolve) => {
      resolveDone = resolve;
    });
    deps.tasks.add(claimed.deliveryId, { job: claimed, abort, done });
    const log = deps.logger.child({
      jobId: claimed.id,
      userId: payloadId(claimed, "userId") || null,
      recordId: payloadId(claimed, "publishRecordId") || null,
      type,
      deliveryId: claimed.deliveryId,
    });
    let renewing = false;
    leaseTimer = setInterval(() => {
      if (renewing) return;
      renewing = true;
      renew(deps.db, claimed)
        .then((renewed) => {
          if (!renewed) abort.abort(new Error("Task lease lost"));
        })
        .catch(() => log.warn("Task lease renewal failed"))
        .finally(() => {
          renewing = false;
        });
    }, 30_000);
    try {
      await jobRegistry[type].handler(
        deps.db,
        claimed,
        deps.env.ENCRYPTION_MASTER_KEY,
        abort.signal,
        deps.env.BETTER_AUTH_URL,
      );
    } catch (error) {
      log.warn(
        { err: error, type, attempt: claimed.attempts },
        "Task execution failed",
      );
      try {
        await withLease(deps.db, claimed, (tx) =>
          failJob(tx, claimed, WORKER_FAILURE_CODES.TASK_EXECUTION_FAILED),
        );
      } catch (error) {
        log.error({ err: error }, "Task outcome could not be persisted");
        throw error;
      }
    }
    return { status: "settled" };
  } finally {
    if (heartbeatTimer) clearInterval(heartbeatTimer);
    if (leaseTimer) clearInterval(leaseTimer);
    ctx.cancellationSignal.removeEventListener("abort", onCancel);
    if (job) {
      await invalidateMetrics(payloadId(job, "userId")).catch(() =>
        deps.logger.warn("Metrics cache invalidation failed"),
      );
      deps.tasks.delete(job.deliveryId);
    }
    resolveDone?.();
    release?.();
  }
}

export async function reconcileJob(
  db: Db,
  rawInput: ReconcileJobInput | unknown,
): Promise<ReconcileResult> {
  const input = parseJobWorkflowInput(rawInput);
  return db.transaction(async (tx) => {
    const [result] = await tx
      .select({ job: jobs, now: sql<Date>`now()` })
      .from(jobs)
      .where(eq(jobs.id, input.jobId))
      .for("update");
    const now = result ? new Date(result.now) : new Date();
    const decision = decideReconcile(
      result
        ? {
            status: result.job.status,
            deliveryId: result.job.deliveryId,
            lockedUntil: result.job.lockedUntil,
          }
        : null,
      input.deliveryId,
      now,
    );
    if (decision.action === "queued") return { status: "queued" };
    if (decision.action === "terminal") return { status: "terminal" };
    if (decision.action === "waiting")
      return { status: "waiting", waitUntil: decision.waitUntil.toISOString() };
    if (result) {
      await failJob(tx, result.job, WORKER_FAILURE_CODES.LEASE_EXPIRED);
      return { status: "reconciled" };
    }
    return { status: "terminal" };
  });
}

async function maintainActivity(deps: TemporalActivityDeps) {
  const stopHeartbeat = startHeartbeat("maintain");
  let release: (() => void) | undefined;
  try {
    release = await deps.limiter.acquire("maintenance", deps.stop);
    const settings = await readScheduler(deps.db, deps.env);
    const removed = await maintain(deps.db, settings);
    if (removed.deletedLogs) deps.logger.info(removed, "Admin logs pruned");
    return removed;
  } finally {
    release?.();
    stopHeartbeat();
  }
}

async function sweepTourAssetsActivity(deps: TemporalActivityDeps) {
  const stopHeartbeat = startHeartbeat("sweepTourAssets");
  let release: (() => void) | undefined;
  try {
    release = await deps.limiter.acquire("maintenance", deps.stop);
    await sweepTourAssets(deps.db, deps.env.ENCRYPTION_MASTER_KEY, deps.logger);
  } finally {
    release?.();
    stopHeartbeat();
  }
}

export function createActivityHandlers(deps: TemporalActivityDeps) {
  const execute = (type: JobType) => (input: JobWorkflowInput) =>
    executeJobAttempt(deps, type, input);
  return {
    publishVideoActivity: execute("publish_video"),
    pollPublishStatusActivity: execute("poll_publish_status"),
    setYoutubeCoverActivity: execute("set_youtube_cover"),
    syncAccountActivity: execute("sync_account"),
    refreshHourlyViewsActivity: execute("refresh_hourly_views"),
    cleanupObjectActivity: execute("cleanup_object"),
    revokeYoutubeActivity: execute("revoke_youtube"),
    r2UsageSyncActivity: execute("r2_usage_sync"),
    sendNotificationActivity: execute("send_notification"),
    inspectMediaActivity: execute("inspect_media"),
    reconcileJobActivity: (input: ReconcileJobInput) =>
      reconcileJob(deps.db, input),
    maintainActivity: () => maintainActivity(deps),
    sweepTourAssetsActivity: () => sweepTourAssetsActivity(deps),
  };
}
