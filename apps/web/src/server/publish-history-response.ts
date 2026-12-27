import { toTarget } from "./publish-target-data";
import { serializePublication } from "./serialization";

export function serializePublicationTarget(
  row: Parameters<typeof serializePublication>[0],
) {
  const { batchId, version, copy, scheduleTimeZone, platformParams } =
    toTarget(row);
  return {
    ...serializePublication(row),
    batchId,
    version,
    copy,
    scheduleTimeZone,
    targetPlatformParams: platformParams,
  };
}
