import {
  jobStatusSchema,
  jobTypeSchema,
  mediaFileStatusSchema,
  r2Allocation,
  r2FailureSchema,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import { jobs, mediaFiles, storageNodes } from "./data";

const status = jobStatusSchema.enum;
const errors = r2FailureSchema.enum;

// 预览没有 Worker。读取时按计划时间推进，避免后台定时器在切换样例后写回旧节点。
export function advanceMockSyncs(cancelNode?: string) {
  const now = Date.now();
  for (const job of jobs) {
    if (
      job.type !== jobTypeSchema.enum.r2_usage_sync ||
      (job.status !== status.queued && job.status !== status.running)
    )
      continue;
    const node = storageNodes.find((n) => n.id === job.payload.nodeId);
    if (
      !node ||
      node.status === storageNodeStatusSchema.enum.disabled ||
      node.id === cancelNode
    ) {
      job.status = status.cancelled;
      continue;
    }
    const start = Date.parse(job.runAt);
    if (now < start + 1000) continue;
    job.attempts = 1;
    const end = start + 4000;
    if (now < end) {
      job.status = status.running;
      continue;
    }
    // East 固定模拟上游故障，失败保留旧样本，不能把失败时间当作采集时间。
    const error =
      !node.hasAnalyticsToken || !node.hasCredentials
        ? errors.permission
        : node.id === "storage-east"
          ? errors.upstream
          : null;
    job.status = error ? status.failed : status.succeeded;
    job.lastError = error;
    node.fresh = !error;
    node.nextSyncAt = new Date(
      end + (error === errors.permission ? 1800000 : error ? 60000 : 300000),
    ).toISOString();
    if (!error)
      node.lastSuccessAt =
        node.sampleAt =
        node.operationsAt =
          new Date(end).toISOString();
    const state = r2Allocation({ ...node, usedBytes: 0 });
    node.writeAvailable = state.writeAvailable;
    node.pauseReason = state.pauseReason;
  }
}

export function mockNodeUsage(node: (typeof storageNodes)[number]) {
  let usedBytes = 0,
    reservedBytes = 0;
  const states = mediaFileStatusSchema.enum;
  for (const file of mediaFiles) {
    if (file.storageNodeId !== node.id || file.status === states.deleted)
      continue;
    const bytes = file.sizeBytes + (file.thumbnailSizeBytes ?? 0);
    if (file.status === states.ready) usedBytes += bytes;
    else if (file.status === states.pending_upload) reservedBytes += bytes;
  }
  const usage = {
    ...node,
    usedBytes,
    reservedBytes,
  };
  const state = r2Allocation(usage);
  return {
    ...usage,
    writeAvailable: state.writeAvailable,
    pauseReason: state.pauseReason,
  };
}
