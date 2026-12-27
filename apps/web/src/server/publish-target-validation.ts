import { isDeepStrictEqual } from "node:util";
import {
  type ApiError,
  type CreatorInfo,
  ERROR_CODES as codes,
  minimumScheduleLeadMs,
  type Platform,
  type PublishSubmit,
  type PublishTarget,
  type PublishTargetEdit,
  platformSchema,
  publishFields,
  publishStatusSchema,
  tiktokMediaChecks,
  utcDay,
} from "@tikhub/shared";
import {
  hasScheduleOverlap,
  parsePublishSchedule,
} from "@tikhub/shared/server";
import { ApiFailure } from "./http";

type Issue = Pick<ApiError["error"], "code" | "details"> & { field?: string };
type Quota = { used: number; limit: number };

function assertOneAccountPerPlatform(
  targets: readonly { platform: Platform }[],
) {
  const seen = new Set<Platform>();
  for (const { platform } of targets) {
    if (seen.has(platform))
      throw new ApiFailure(
        codes.VALIDATION_ERROR,
        "Select one account per platform",
        {
          field: "socialAccountId",
          reason: "duplicate_platform",
          platform,
        },
      );
    seen.add(platform);
  }
}

function assertPublicationTargets(
  targets: readonly Pick<PublishTarget, "mediaFileId" | "platform">[],
) {
  if (new Set(targets.map((t) => t.mediaFileId)).size > 1)
    throw new ApiFailure(
      codes.VALIDATION_ERROR,
      "Select one video per publication",
    );
  assertOneAccountPerPlatform(targets);
}

export function assertDraftTargets(
  targets: PublishSubmit["targets"],
  accounts: { id: string; platform: Platform }[],
  existing: Pick<PublishTarget, "id" | "platform" | "mediaFileId">[],
) {
  const platforms = new Map(accounts.map((a) => [a.id, a.platform]));
  const ids = new Set(existing.map((row) => row.id));
  const rows = [...existing];
  for (const target of targets) {
    const platform = platforms.get(target.socialAccountId);
    if (platform && !ids.has(target.id)) rows.push({ ...target, platform });
  }
  assertPublicationTargets(rows);
}

export function missingTarget() {
  return new ApiFailure(codes.NOT_FOUND, "Publication target was not found");
}

export function targetConflict(
  target: Pick<PublishTarget, "status" | "version">,
  retryTargetId?: string,
) {
  return new ApiFailure(
    codes.PUBLISH_TARGET_CONFLICT,
    "Publication target changed",
    {
      status: target.status,
      version: target.version,
      ...(retryTargetId ? { retryTargetId } : {}),
    },
  );
}

export function draftInput(platform: Platform, input: PublishTargetEdit) {
  const { scheduledAt, scheduleTimeZone, copy, platformParams } = input;
  const tiktok = platform === platformSchema.enum.tiktok;
  if (
    (copy &&
      (tiktok
        ? "title" in copy || "description" in copy || "tags" in copy
        : "caption" in copy || "hashtags" in copy)) ||
    Object.keys(platformParams).some((key) => key !== platform)
  ) {
    throw new ApiFailure(
      codes.VALIDATION_ERROR,
      "Use copy and parameters for the target platform",
    );
  }
  const instant =
    scheduledAt && scheduleTimeZone
      ? parsePublishSchedule(scheduledAt, scheduleTimeZone)
      : null;
  if ((scheduledAt !== null || scheduleTimeZone !== null) && !instant)
    throw new ApiFailure(
      codes.INVALID_SCHEDULE_TIME,
      "Schedule does not match the time zone",
      {
        field: "scheduledAt",
      },
    );
  return { copy, platformParams, scheduledAt: instant, scheduleTimeZone };
}

function matchesDraft(current: PublishTarget, input: PublishTargetEdit) {
  const edit = draftInput(current.platform, input);
  // SQL materializes absent copy fields as null, and JSONB does not preserve key order.
  const copy = (value: PublishTargetEdit["copy"]) =>
    Object.fromEntries(
      Object.entries(value ?? {}).filter(([, field]) => field != null),
    );
  return (
    isDeepStrictEqual(copy(current.copy), copy(edit.copy)) &&
    isDeepStrictEqual(current.platformParams, edit.platformParams) &&
    current.scheduledAt === (edit.scheduledAt?.toISOString() ?? null) &&
    current.scheduleTimeZone === edit.scheduleTimeZone
  );
}

export function matchesSubmission(
  current: PublishTarget,
  input: PublishSubmit["targets"][number],
) {
  if (
    current.status === publishStatusSchema.enum.draft ||
    current.retryOfId ||
    current.mediaFileId !== input.mediaFileId ||
    current.socialAccountId !== input.socialAccountId
  )
    return false;
  // Immediate requests store their actual enqueue time.
  return matchesDraft(
    !current.scheduleTimeZone ? { ...current, scheduledAt: null } : current,
    input,
  );
}

export function assessTarget(
  target: PublishTarget,
  source: {
    mediaReady: boolean;
    accountReady: boolean;
    durationSeconds?: number | null;
    specifications?: Parameters<typeof tiktokMediaChecks>[0];
    creator?: CreatorInfo;
    authorizationEndsAt?: Date | null;
  },
  now: Date,
) {
  const { id, mediaFileId, socialAccountId, scheduledAt, scheduleTimeZone } =
    target;
  const blockers: Issue[] = [];
  const warnings: Issue[] = [];
  const runAt = scheduledAt ? new Date(scheduledAt) : now;
  const day = utcDay(runAt);

  if (!source.mediaReady)
    blockers.push({
      code: codes.INVALID_STATE_TRANSITION,
      field: "mediaFileId",
    });
  if (
    !source.accountReady ||
    (source.authorizationEndsAt &&
      source.authorizationEndsAt.getTime() <= runAt.getTime() + 60000)
  )
    blockers.push({
      code: codes.INVALID_STATE_TRANSITION,
      field: "socialAccountId",
    });
  if (source.specifications && target.platform === platformSchema.enum.tiktok) {
    for (const field of tiktokMediaChecks(source.specifications)) {
      warnings.push({ code: codes.VIDEO_SPECIFICATION_WARNING, field });
    }
  }
  for (const field of publishFields(
    target.platform,
    target.platformParams,
    target.copy,
    source.durationSeconds,
    source.creator,
  ))
    blockers.push({ code: codes.VALIDATION_ERROR, field });
  if (scheduledAt && runAt.getTime() < now.getTime() + minimumScheduleLeadMs)
    blockers.push({ code: codes.INVALID_SCHEDULE_TIME, field: "scheduledAt" });
  if (scheduleTimeZone && hasScheduleOverlap(runAt, scheduleTimeZone))
    warnings.push({ code: codes.SCHEDULE_DST_OVERLAP, field: "scheduledAt" });
  return {
    runAt,
    item: {
      id,
      mediaFileId,
      socialAccountId,
      quotaUtcDate: day,
      blockers,
      warnings,
    },
  };
}

export function quotaBlock(quotaUtcDate: string, { used, limit }: Quota) {
  return {
    code: codes.DAILY_PUBLISH_LIMIT_EXCEEDED,
    details: { quotaUtcDate, used, limit },
  };
}

export function assertEligible([issue]: Issue[]) {
  if (issue) {
    throw new ApiFailure(issue.code, "Publication target is blocked", {
      ...issue.details,
      ...(issue.field ? { field: issue.field } : {}),
    });
  }
}
