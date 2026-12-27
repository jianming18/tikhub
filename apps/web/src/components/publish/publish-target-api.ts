import {
  ERROR_CODES,
  type PublishSubmit,
  type PublishTarget,
  publicationWithTargetSchema,
  publishBatchResultsSchema,
  publishStatusSchema,
  publishSubmitSchema,
} from "@tikhub/shared";
import {
  jsonMutation,
  requestError,
  workspaceRequest,
} from "@/lib/workspace-api";

export async function publishTargets(
  batchId: string,
  targets: PublishSubmit["targets"],
) {
  const input = publishSubmitSchema.parse({ batchId, targets });
  try {
    return await workspaceRequest(
      "/api/publish",
      publishBatchResultsSchema,
      jsonMutation("POST", input),
    );
  } catch (error) {
    const code = requestError(error);
    if (code !== "NETWORK" && code !== ERROR_CODES.INTERNAL_ERROR) throw error;
    // Inspect the same IDs without issuing a second submit or retrying a platform job.
    const results = await Promise.all(
      input.targets.map(async (target) => {
        const { id } = target;
        const record = await workspaceRequest(
          `/api/publish/${encodeURIComponent(id)}`,
          publicationWithTargetSchema,
        ).catch(() => undefined);
        const state = publishStatusSchema.enum;
        if (
          record &&
          record.id === id &&
          record.batchId === batchId &&
          (record.status === state.queued ||
            record.status === state.running ||
            record.status === state.platform_accepted ||
            record.status === state.published)
        ) {
          const accepted: PublishTarget = {
            id: record.id,
            batchId: record.batchId,
            version: record.version,
            mediaFileId: record.mediaFileId,
            socialAccountId: record.socialAccountId,
            platform: record.platform,
            status: record.status,
            copy: record.copy,
            platformParams: record.targetPlatformParams,
            scheduledAt: record.scheduledAt,
            scheduleTimeZone: record.scheduleTimeZone,
            quotaUtcDate: record.quotaDate,
            retryOfId: null,
            updatedAt: record.updatedAt,
          };
          return { id, target: accepted };
        }
        return {
          id,
          error: {
            code:
              record && record.status !== state.draft
                ? ERROR_CODES.PUBLISH_TARGET_CONFLICT
                : code,
          },
        };
      }),
    );
    return { batchId, results };
  }
}

export function submitWriteError(input: PublishSubmit["targets"][number]) {
  if (!input.scheduledAt && input.scheduleTimeZone)
    return ERROR_CODES.INVALID_SCHEDULE_TIME;
  if (!publishSubmitSchema.shape.targets.element.safeParse(input).success)
    return ERROR_CODES.VALIDATION_ERROR;
}
