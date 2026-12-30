import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import {
  type NativeConnection,
  Worker,
  type WorkerOptions,
} from "@temporalio/worker";
import type { parseWorkerEnv } from "@tikhub/shared/server";
import type { createActivityHandlers } from "./activities.js";
import { taskQueues, workflowTaskQueue } from "./contracts.js";

type WorkerDeps = {
  connection: NativeConnection;
  env: ReturnType<typeof parseWorkerEnv>;
  workerId: string;
  activities: ReturnType<typeof createActivityHandlers>;
};

function resolveWorkflowSource(
  env: ReturnType<typeof parseWorkerEnv>,
): Pick<WorkerOptions, "workflowBundle" | "workflowsPath"> {
  const bundlePath = fileURLToPath(
    new URL("../workflows.bundle.js", import.meta.url),
  );
  if (existsSync(bundlePath))
    return { workflowBundle: { codePath: bundlePath } };
  if (env.NODE_ENV === "production")
    throw new Error(
      `Temporal workflow bundle is missing at ${bundlePath}; build @tikhub/worker first`,
    );
  const sourcePath = fileURLToPath(
    new URL("./workflows/index.ts", import.meta.url),
  );
  if (existsSync(sourcePath)) return { workflowsPath: sourcePath };
  return {
    workflowsPath: fileURLToPath(
      new URL("./workflows/index.js", import.meta.url),
    ),
  };
}

export async function createTemporalWorkers(deps: WorkerDeps) {
  const common = {
    connection: deps.connection,
    namespace: deps.env.TEMPORAL_NAMESPACE,
    identity: deps.workerId,
    maxHeartbeatThrottleInterval: "15s",
    shutdownGraceTime: "35s",
    shutdownForceTime: "40s",
  } as const;
  const { activities } = deps;
  const activityWorker = (
    taskQueue: string,
    handlers: object,
    maxConcurrentActivityTaskExecutions: number,
  ) =>
    Worker.create({
      ...common,
      taskQueue,
      activities: handlers,
      maxConcurrentActivityTaskExecutions,
    });
  return Promise.all([
    Worker.create({
      ...common,
      taskQueue: workflowTaskQueue,
      ...resolveWorkflowSource(deps.env),
    }),
    activityWorker(
      taskQueues.publish,
      {
        publishVideoActivity: activities.publishVideoActivity,
        pollPublishStatusActivity: activities.pollPublishStatusActivity,
        setYoutubeCoverActivity: activities.setYoutubeCoverActivity,
      },
      100,
    ),
    activityWorker(
      taskQueues.sync,
      {
        syncAccountActivity: activities.syncAccountActivity,
        refreshHourlyViewsActivity: activities.refreshHourlyViewsActivity,
      },
      100,
    ),
    activityWorker(
      taskQueues.cleanup,
      { cleanupObjectActivity: activities.cleanupObjectActivity },
      100,
    ),
    activityWorker(
      taskQueues.media,
      { inspectMediaActivity: activities.inspectMediaActivity },
      100,
    ),
    activityWorker(
      taskQueues.independent,
      {
        revokeYoutubeActivity: activities.revokeYoutubeActivity,
        r2UsageSyncActivity: activities.r2UsageSyncActivity,
        sendNotificationActivity: activities.sendNotificationActivity,
      },
      100,
    ),
    activityWorker(
      taskQueues.maintenance,
      {
        maintainActivity: activities.maintainActivity,
        sweepTourAssetsActivity: activities.sweepTourAssetsActivity,
        reconcileJobActivity: activities.reconcileJobActivity,
      },
      10,
    ),
  ]);
}
