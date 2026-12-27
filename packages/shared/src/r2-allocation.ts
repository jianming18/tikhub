import { type AdminStorageNode, r2Limits } from "./admin.js";
import {
  type Platform,
  platformSchema,
  storageNodeStatusSchema,
} from "./enums.js";

type Resources = { periodStart?: string; periodEnd?: string } & Pick<
  AdminStorageNode,
  | "status"
  | "fresh"
  | "classA"
  | "classB"
  | "capacityLimitBytes"
  | "objectBytes"
  | "usedBytes"
  | "reservedBytes"
>;
export const r2PutSeconds = 900;
export function multipartWriteCost(parts: number) {
  return parts > 0 ? parts + 2 + Math.ceil(parts / 1000) : 0;
}

// Eligibility only. The caller rotates eligible accounts by last selection.
export function r2Allocation(
  node: Resources,
  bytes = 1,
  requiredA = 1,
  requiredB = 2,
  now = Date.now(),
) {
  const { classA: a, classB: b } = node;
  const cap = Math.min(
    node.capacityLimitBytes || r2Limits.bytes,
    r2Limits.bytes,
  );
  const remaining =
    cap - Math.max(node.usedBytes, node.objectBytes ?? 0) - node.reservedBytes;
  const pauseReason =
    !node.fresh ||
    node.objectBytes === null ||
    a === null ||
    b === null ||
    (node.periodStart && Date.parse(node.periodStart) > now)
      ? ("STATS_UNAVAILABLE" as const)
      : node.periodEnd && Date.parse(node.periodEnd) - now < r2PutSeconds * 1000
        ? ("PERIOD_END" as const)
        : remaining < bytes
          ? ("STORAGE_LIMIT" as const)
          : a + requiredA > r2Limits.a - r2Limits.margin
            ? ("CLASS_A_LIMIT" as const)
            : b + requiredB > r2Limits.b - r2Limits.margin
              ? ("CLASS_B_LIMIT" as const)
              : null;
  const writeAvailable =
    node.status === storageNodeStatusSchema.enum.active && !pauseReason;
  return {
    pauseReason,
    writeAvailable,
    available: writeAvailable ? remaining : 0,
  };
}

// Keep the streaming protocol and the R2 read reservation in sync. TikTok folds the remainder into the final chunk.
export const publishChunks = {
  youtube: 8 * 1024 * 1024,
  tiktok: 20000000,
  tiktokLimit: 1000,
};
export function publishReadPlan(platform: Platform, bytes: number) {
  if (platform === platformSchema.enum.youtube)
    return {
      chunkSize: publishChunks.youtube,
      chunks: Math.ceil(bytes / publishChunks.youtube),
    };
  const chunkSize = Math.min(
    bytes,
    Math.max(
      publishChunks.tiktok,
      Math.ceil(bytes / publishChunks.tiktokLimit),
    ),
  );
  return { chunkSize, chunks: Math.max(1, Math.floor(bytes / chunkSize)) };
}
