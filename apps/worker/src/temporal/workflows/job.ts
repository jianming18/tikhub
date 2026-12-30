import {
  CancellationScope,
  isCancellation,
  proxyActivities,
  sleep,
} from "@temporalio/workflow";
import type { JobType } from "@tikhub/shared";
import {
  type JobAttemptResult,
  type JobWorkflowInput,
  jobActivityNames,
  jobActivityOptions,
  parseJobWorkflowInput,
  type ReconcileJobInput,
  type ReconcileResult,
  reconcileActivityOptions,
} from "../contracts.js";

type JobActivities = Record<
  string,
  (input: JobWorkflowInput) => Promise<JobAttemptResult>
>;

type ReconcileActivities = {
  reconcileJobActivity: (input: ReconcileJobInput) => Promise<ReconcileResult>;
};

function jobActivityProxy(type: JobType) {
  const options = jobActivityOptions[type];
  return proxyActivities<JobActivities>({
    taskQueue: options.taskQueue,
    startToCloseTimeout: options.startToCloseTimeout,
    heartbeatTimeout: options.heartbeatTimeout,
    retry: { maximumAttempts: 1 },
  });
}

const activityProxies: Record<JobType, JobActivities> = {
  publish_video: jobActivityProxy("publish_video"),
  poll_publish_status: jobActivityProxy("poll_publish_status"),
  set_youtube_cover: jobActivityProxy("set_youtube_cover"),
  sync_account: jobActivityProxy("sync_account"),
  refresh_hourly_views: jobActivityProxy("refresh_hourly_views"),
  cleanup_object: jobActivityProxy("cleanup_object"),
  revoke_youtube: jobActivityProxy("revoke_youtube"),
  r2_usage_sync: jobActivityProxy("r2_usage_sync"),
  send_notification: jobActivityProxy("send_notification"),
  inspect_media: jobActivityProxy("inspect_media"),
};

const reconcileProxy = proxyActivities<ReconcileActivities>({
  taskQueue: reconcileActivityOptions.taskQueue,
  startToCloseTimeout: reconcileActivityOptions.startToCloseTimeout,
  retry: reconcileActivityOptions.retry,
});

function failureReason(error: unknown) {
  const message = error instanceof Error ? error.message : String(error);
  return message.slice(0, 500);
}

async function reconcileUntilSettled(input: JobWorkflowInput, reason: string) {
  let outcome = await reconcileProxy.reconcileJobActivity({ ...input, reason });
  while (outcome.status === "waiting") {
    const waitMs = new Date(outcome.waitUntil).getTime() - Date.now() + 1000;
    await sleep(Math.max(1000, waitMs));
    outcome = await reconcileProxy.reconcileJobActivity({ ...input, reason });
  }
  return outcome;
}

async function runJobWorkflow(type: JobType, rawInput: unknown) {
  const input = parseJobWorkflowInput(rawInput, type);
  let retries = 0;
  for (;;) {
    let failure: unknown;
    try {
      return await activityProxies[type][jobActivityNames[type]](input);
    } catch (error) {
      failure = error;
    }
    if (isCancellation(failure)) {
      return await CancellationScope.nonCancellable(async () => {
        await reconcileUntilSettled(input, "CANCELLED");
        throw failure;
      });
    }
    const outcome = await reconcileUntilSettled(input, failureReason(failure));
    if (outcome.status === "queued") {
      if (retries < 3) {
        retries++;
        await sleep(5000);
        continue;
      }
      throw failure;
    }
    return outcome;
  }
}

export async function publishVideoWorkflow(input: unknown) {
  return runJobWorkflow("publish_video", input);
}

export async function pollPublishStatusWorkflow(input: unknown) {
  return runJobWorkflow("poll_publish_status", input);
}

export async function setYoutubeCoverWorkflow(input: unknown) {
  return runJobWorkflow("set_youtube_cover", input);
}

export async function syncAccountWorkflow(input: unknown) {
  return runJobWorkflow("sync_account", input);
}

export async function refreshHourlyViewsWorkflow(input: unknown) {
  return runJobWorkflow("refresh_hourly_views", input);
}

export async function cleanupObjectWorkflow(input: unknown) {
  return runJobWorkflow("cleanup_object", input);
}

export async function revokeYoutubeWorkflow(input: unknown) {
  return runJobWorkflow("revoke_youtube", input);
}

export async function r2UsageSyncWorkflow(input: unknown) {
  return runJobWorkflow("r2_usage_sync", input);
}

export async function sendNotificationWorkflow(input: unknown) {
  return runJobWorkflow("send_notification", input);
}

export async function inspectMediaWorkflow(input: unknown) {
  return runJobWorkflow("inspect_media", input);
}
