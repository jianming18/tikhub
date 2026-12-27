import { r2Limits } from "@tikhub/shared";

type Bucket = {
  capacityLimitBytes: number | bigint;
  usedBytes: number | bigint;
  objectBytes: number | bigint | null;
};

export function storageSummary(nodes: readonly Bucket[]) {
  let totalCapacityBytes = 0;
  let usedBytes = 0;
  for (const node of nodes) {
    totalCapacityBytes += Math.min(
      Number(node.capacityLimitBytes) || r2Limits.bytes,
      r2Limits.bytes,
    );
    // 上传预留只影响分配，未写入的字节不计入已用。
    usedBytes += Math.max(
      Number(node.usedBytes),
      Number(node.objectBytes ?? 0),
    );
  }
  return { usedBytes, totalCapacityBytes, bucketCount: nodes.length };
}
