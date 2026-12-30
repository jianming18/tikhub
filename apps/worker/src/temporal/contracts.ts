import type { JobType } from "@tikhub/shared";

export const jobTypes = [
  "publish_video",
  "poll_publish_status",
  "set_youtube_cover",
  "sync_account",
  "refresh_hourly_views",
  "cleanup_object",
  "revoke_youtube",
  "r2_usage_sync",
  "send_notification",
  "inspect_media",
] as const satisfies readonly JobType[];

export const workflowTaskQueue = "tikhub-main";

export const taskQueues = {
  publish: "tikhub-publish",
  sync: "tikhub-sync",
  cleanup: "tikhub-cleanup",
  media: "tikhub-media",
  independent: "tikhub-independent",
  maintenance: "tikhub-maintenance",
} as const;

export const jobWorkflowNames = {
  publish_video: "publishVideoWorkflow",
  poll_publish_status: "pollPublishStatusWorkflow",
  set_youtube_cover: "setYoutubeCoverWorkflow",
  sync_account: "syncAccountWorkflow",
  refresh_hourly_views: "refreshHourlyViewsWorkflow",
  cleanup_object: "cleanupObjectWorkflow",
  revoke_youtube: "revokeYoutubeWorkflow",
  r2_usage_sync: "r2UsageSyncWorkflow",
  send_notification: "sendNotificationWorkflow",
  inspect_media: "inspectMediaWorkflow",
} as const satisfies Record<JobType, string>;

export const jobActivityNames = {
  publish_video: "publishVideoActivity",
  poll_publish_status: "pollPublishStatusActivity",
  set_youtube_cover: "setYoutubeCoverActivity",
  sync_account: "syncAccountActivity",
  refresh_hourly_views: "refreshHourlyViewsActivity",
  cleanup_object: "cleanupObjectActivity",
  revoke_youtube: "revokeYoutubeActivity",
  r2_usage_sync: "r2UsageSyncActivity",
  send_notification: "sendNotificationActivity",
  inspect_media: "inspectMediaActivity",
} as const satisfies Record<JobType, string>;

export const jobActivityOptions = {
  publish_video: {
    taskQueue: taskQueues.publish,
    startToCloseTimeout: "2h",
    heartbeatTimeout: "3m",
  },
  poll_publish_status: {
    taskQueue: taskQueues.publish,
    startToCloseTimeout: "2m",
    heartbeatTimeout: "1m",
  },
  set_youtube_cover: {
    taskQueue: taskQueues.publish,
    startToCloseTimeout: "10m",
    heartbeatTimeout: "3m",
  },
  sync_account: {
    taskQueue: taskQueues.sync,
    startToCloseTimeout: "1h",
    heartbeatTimeout: "3m",
  },
  refresh_hourly_views: {
    taskQueue: taskQueues.sync,
    startToCloseTimeout: "30m",
    heartbeatTimeout: "3m",
  },
  cleanup_object: {
    taskQueue: taskQueues.cleanup,
    startToCloseTimeout: "10m",
    heartbeatTimeout: "3m",
  },
  revoke_youtube: {
    taskQueue: taskQueues.independent,
    startToCloseTimeout: "2m",
    heartbeatTimeout: "1m",
  },
  r2_usage_sync: {
    taskQueue: taskQueues.independent,
    startToCloseTimeout: "5m",
    heartbeatTimeout: "2m",
  },
  send_notification: {
    taskQueue: taskQueues.independent,
    startToCloseTimeout: "1m",
    heartbeatTimeout: "1m",
  },
  inspect_media: {
    taskQueue: taskQueues.media,
    startToCloseTimeout: "10m",
    heartbeatTimeout: "3m",
  },
} as const satisfies Record<
  JobType,
  { taskQueue: string; startToCloseTimeout: string; heartbeatTimeout: string }
>;

export const maintenanceActivityOptions = {
  taskQueue: taskQueues.maintenance,
  startToCloseTimeout: "2m",
  heartbeatTimeout: "1m",
} as const;

export const reconcileActivityOptions = {
  taskQueue: taskQueues.maintenance,
  startToCloseTimeout: "30s",
  retry: {
    maximumAttempts: 5,
    initialInterval: "1s",
    backoffCoefficient: 2,
    maximumInterval: "30s",
  },
} as const;

export const maintenanceScheduleId = "tikhub-maintenance";
export const maintenanceWorkflowName = "maintenanceWorkflow";
export const maintenanceInterval = "15s";

export type JobWorkflowInput = {
  jobId: string;
  deliveryId: string;
  type: JobType;
};

export type ReconcileJobInput = JobWorkflowInput & { reason?: string };

export type JobAttemptResult =
  | { status: "settled" }
  | { status: "not_claimed" }
  | { status: "released" };

export type ReconcileResult =
  | { status: "queued" }
  | { status: "terminal" }
  | { status: "waiting"; waitUntil: string }
  | { status: "reconciled" };

const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function workflowIdFor(jobId: string, deliveryId: string) {
  return `job:${jobId}:${deliveryId}`;
}

export function parseJobWorkflowInput(
  input: unknown,
  expectedType?: JobType,
): JobWorkflowInput {
  if (!input || typeof input !== "object")
    throw new Error("Job workflow input must be an object");
  const value = input as Record<string, unknown>;
  if (typeof value.jobId !== "string" || !value.jobId.trim())
    throw new Error("Job workflow input requires a jobId");
  if (
    typeof value.deliveryId !== "string" ||
    !uuidPattern.test(value.deliveryId)
  )
    throw new Error("Job workflow input requires a UUID deliveryId");
  if (
    typeof value.type !== "string" ||
    !jobTypes.includes(value.type as JobType)
  )
    throw new Error("Job workflow input requires a known job type");
  if (expectedType && value.type !== expectedType)
    throw new Error(
      `Job workflow input type ${value.type} does not match ${expectedType}`,
    );
  return {
    jobId: value.jobId,
    deliveryId: value.deliveryId,
    type: value.type as JobType,
  };
}
