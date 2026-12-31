import type { AdminHealth } from "@tikhub/shared";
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
