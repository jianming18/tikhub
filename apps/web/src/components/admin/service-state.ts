import {
  type AdminHealth,
  type AdminIncident,
  ERROR_CODES as errors,
  WORKER_FAILURE_CODES as worker,
} from "@tikhub/shared";
export function dispatchDelayed(data: AdminHealth) {
  return (
    data.dispatchDelaySeconds !== null &&
    data.dispatchThresholdSeconds !== null &&
    data.dispatchDelaySeconds >= data.dispatchThresholdSeconds
  );
}
export function serviceState(data?: AdminHealth) {
  if (!data) return "unknown";
  if (
    !data.web.online ||
    !data.postgres.online ||
    !data.worker.online ||
    !data.caddy.online ||
    !data.redis.core.online ||
    dispatchDelayed(data)
  )
    return "degraded";
  return data.redis.cache.online ? "allOnline" : "slow";
}

// 仅复制白名单字段，原始错误与载荷可能包含用户信息。
export function safeJobDetails({
  id,
  type,
  status,
  attempts,
  maxAttempts,
  runAt,
}: import("@tikhub/shared").AdminJob) {
  return JSON.stringify(
    { id, type, status, attempts, maxAttempts, runAt },
    null,
    2,
  );
}

export function diagnosticAdvice(code: AdminIncident["code"]) {
  switch (code) {
    case worker.PUBLICATION_RESULT_UNKNOWN:
      return "review";
    case worker.REAUTHORIZATION_REQUIRED:
    case errors.OAUTH_FAILED:
      return "auth";
    case worker.LEASE_EXPIRED:
    case errors.QUEUE_UNAVAILABLE:
      return "queue";
    case worker.VIDEO_POSTING_LIMIT:
    case errors.RATE_LIMITED:
    case errors.DAILY_PUBLISH_LIMIT_EXCEEDED:
      return "quota";
    case worker.PUBLICATION_SOURCE_UNAVAILABLE:
    case errors.STORAGE_NODE_UNAVAILABLE:
    case errors.STORAGE_CAPACITY_EXCEEDED:
      return "storage";
    case worker.VIDEO_FORMAT_REJECTED:
    case worker.VIDEO_POLICY_REJECTED:
    case worker.VIDEO_DUPLICATE:
    case worker.VIDEO_PROCESSING_FAILED:
    case worker.PLATFORM_REJECTED_PUBLICATION:
      return "content";
    default:
      return "unknown";
  }
}
