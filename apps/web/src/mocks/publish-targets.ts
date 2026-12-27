import { randomUUID } from "node:crypto";
import {
  type ApiError,
  ERROR_CODES,
  mediaFileStatusSchema,
  type Publication,
  type PublishBatchSelection,
  type PublishCalendarReschedule,
  type PublishQuery,
  type PublishRetry,
  type PublishSubmit,
  type PublishTarget,
  type PublishTargetEdit,
  platformParamsSchema,
  platformSchema,
  publishStatusSchema,
  socialAccountStatusSchema,
  storageNodeStatusSchema,
  utcDay,
} from "@tikhub/shared";
import { ApiFailure } from "@/server/http";
import {
  assertCalendarVersion,
  parseCalendarReschedule,
} from "@/server/publish-scheduling";
import {
  assertDraftTargets,
  assertEligible,
  assessTarget,
  draftInput,
  matchesSubmission,
  missingTarget,
  quotaBlock,
  targetConflict,
} from "@/server/publish-target-validation";
import { paginate } from "@/server/serialization";
import {
  mediaFiles,
  publishRecords,
  socialAccounts,
  storageNodes,
  workspace,
} from "./data";
import { enqueueMockPublication } from "./publish-actions";
import {
  findProfile,
  mockAdmin,
  ok,
  publicationJob,
  publishUsage,
} from "./workspace";

const state = publishStatusSchema.enum;
const { publishBatchOwners: batches, publishTargetDetails: details } =
  workspace;

export function mockTarget(record: Publication): PublishTarget {
  const {
    id,
    status,
    platform,
    mediaFileId,
    socialAccountId,
    quotaDate,
    updatedAt,
  } = record;
  return {
    id,
    status,
    platform,
    mediaFileId,
    socialAccountId,
    quotaUtcDate: quotaDate,
    updatedAt,
    batchId: id,
    version: 1,
    retryOfId: null,
    scheduledAt: record.scheduledAt,
    scheduleTimeZone: "UTC",
    copy:
      platform === platformSchema.enum.tiktok
        ? {
            caption: record.description,
            hashtags: record.tags,
          }
        : {
            title: record.title,
            description: record.description,
            tags: record.tags,
          },
    platformParams: record.platformParams,
    ...details.get(record),
  };
}

export function mockPublicationTarget(record: Publication) {
  const { batchId, version, copy, scheduleTimeZone, platformParams } =
    mockTarget(record);
  return {
    ...record,
    batchId,
    version,
    copy,
    scheduleTimeZone,
    targetPlatformParams: platformParams,
  };
}

function read(
  owner: string,
  id: string,
  expectedVersion: number,
  status: Publication["status"],
  batch?: string,
) {
  const record = publishRecords.find(
    (row) => row.userId === owner && row.id === id,
  );
  if (!record) throw missingTarget();
  const current = mockTarget(record);
  if (batch !== undefined && current.batchId !== batch) throw missingTarget();
  if (current.status !== status || current.version !== expectedVersion)
    throw targetConflict(current);
  return record;
}

function mockDraftSource(
  owner: string,
  {
    mediaFileId,
    socialAccountId,
  }: Pick<PublishTarget, "mediaFileId" | "socialAccountId">,
) {
  const file = mediaFiles.find(
    (row) => row.userId === owner && row.id === mediaFileId,
  );
  const account = socialAccounts.find(
    (row) => row.userId === owner && row.id === socialAccountId,
  );
  if (!file || !account) throw missingTarget();
  const node = storageNodes.find(({ id }) => id === file.storageNodeId);
  return {
    platform: account.platform,
    durationSeconds: file.durationSeconds,
    specifications: file,
    mediaStatus: file.status,
    mediaReady:
      file.status === mediaFileStatusSchema.enum.ready &&
      Boolean(node) &&
      node?.status !== storageNodeStatusSchema.enum.disabled,
    accountReady:
      !account.paused &&
      account.status === socialAccountStatusSchema.enum.active,
  };
}

function errorBody(error: unknown): ApiError["error"] {
  if (!(error instanceof ApiFailure)) throw error;
  return { code: error.code, message: error.message, details: error.details };
}

function respond<T>(run: () => T) {
  try {
    return ok(run());
  } catch (error) {
    return { ok: false as const, error: errorBody(error) };
  }
}

function results<T extends { id: string }>(
  batchId: string,
  items: T[],
  write: (item: T) => PublishTarget,
) {
  return ok({
    batchId,
    results: items.map((item) => {
      try {
        return { id: item.id, target: write(item) };
      } catch (error) {
        return { id: item.id, error: errorBody(error) };
      }
    }),
  });
}

function edited(platform: Publication["platform"], input: PublishTargetEdit) {
  const values = draftInput(platform, input);
  return { ...values, scheduledAt: values.scheduledAt?.toISOString() ?? null };
}

export function rememberMockTarget(record: Publication, value: PublishTarget) {
  const {
    batchId,
    copy,
    platformParams,
    retryOfId,
    scheduledAt,
    scheduleTimeZone,
    version,
  } = value;
  details.set(
    record,
    structuredClone({
      batchId,
      copy,
      platformParams,
      retryOfId,
      scheduledAt,
      scheduleTimeZone,
      version,
    }),
  );
}

function write(record: Publication, value: PublishTarget) {
  rememberMockTarget(record, value);
  const { copy, platformParams, scheduledAt } = value;
  Object.assign(record, {
    title:
      copy && "title" in copy
        ? (copy.title ?? "")
        : copy && "caption" in copy
          ? (copy.caption?.slice(0, 100) ?? "")
          : "",
    description: copy && "description" in copy ? (copy.description ?? "") : "",
    tags:
      copy && "tags" in copy
        ? (copy.tags ?? [])
        : copy && "hashtags" in copy
          ? (copy.hashtags ?? [])
          : [],
    platformParams: platformParamsSchema.safeParse(platformParams).data ?? {},
    quotaDate: value.quotaUtcDate,
    scheduledAt: scheduledAt ?? record.createdAt,
    status: value.status,
    updatedAt: value.updatedAt,
  });
  return value;
}

function newRecord(owner: string, value: PublishTarget) {
  const {
    id,
    mediaFileId,
    socialAccountId,
    platform,
    status,
    quotaUtcDate,
    scheduledAt,
    updatedAt,
  } = value;
  const entry: Publication = {
    id,
    userId: owner,
    mediaFileId,
    socialAccountId,
    platform,
    status,
    title: "",
    description: "",
    tags: [],
    platformParams: {},
    quotaDate: quotaUtcDate,
    scheduledAt: scheduledAt ?? updatedAt,
    platformPostId: null,
    platformPostUrl: null,
    errorCode: null,
    errorMessage: null,
    publishedAt: null,
    createdAt: updatedAt,
    updatedAt,
  };
  write(entry, value);
  publishRecords.unshift(entry);
  return entry;
}

export function requireMockBatch(owner: string, batchId: string) {
  if (
    batches.get(batchId) !== owner &&
    !publishRecords.some(
      (row) => row.userId === owner && mockTarget(row).batchId === batchId,
    )
  )
    throw missingTarget();
}

export function readMockBatchDraft(
  owner: string,
  batchId: string,
  { id, expectedVersion }: PublishBatchSelection["targets"][number],
) {
  return mockTarget(read(owner, id, expectedVersion, state.draft, batchId));
}

export function mockGroupPage<T extends { batchId: string | null; id: string }>(
  rows: T[],
  query: PublishQuery,
) {
  const groups = [
    ...Map.groupBy(rows, (row) =>
      row.batchId === null ? `record:${row.id}` : `batch:${row.batchId}`,
    ).values(),
  ];
  const offset = (query.page - 1) * query.pageSize;
  return paginate(
    groups.slice(offset, offset + query.pageSize).flat(),
    groups.length,
    query,
  );
}

export function mockPublish(
  owner: string,
  { batchId, targets }: PublishSubmit,
) {
  if (mockAdmin(owner))
    owner =
      socialAccounts.find((a) => a.id === targets[0]?.socialAccountId)
        ?.userId ?? owner;
  assertDraftTargets(
    targets,
    socialAccounts.filter((a) => a.userId === owner),
    publishRecords
      .filter((row) => row.userId === owner)
      .map(mockTarget)
      .filter((t) => t.batchId === batchId && !t.retryOfId),
  );
  return results(batchId, targets, (input) => {
    const existing = publishRecords.find(({ id }) => id === input.id);
    if (existing) {
      const current = mockTarget(existing);
      if (existing.userId !== owner || current.batchId !== batchId)
        throw missingTarget();
      if (!matchesSubmission(current, input)) throw targetConflict(current);
      return current;
    }
    const assets = mockDraftSource(owner, input);
    if (
      assets.mediaStatus !== mediaFileStatusSchema.enum.ready &&
      assets.mediaStatus !== mediaFileStatusSchema.enum.pending_upload
    )
      throw new ApiFailure(
        ERROR_CODES.INVALID_STATE_TRANSITION,
        "Media is unavailable",
      );
    const batchOwner = batches.get(batchId);
    if (batchOwner && batchOwner !== owner) throw missingTarget();
    const duplicate = publishRecords.find(
      (row) =>
        row.userId === owner &&
        row.mediaFileId === input.mediaFileId &&
        row.socialAccountId === input.socialAccountId &&
        mockTarget(row).batchId === batchId &&
        !mockTarget(row).retryOfId,
    );
    if (duplicate) throw targetConflict(mockTarget(duplicate));

    const value: PublishTarget = {
      ...edited(assets.platform, input),
      batchId,
      id: input.id,
      platform: assets.platform,
      mediaFileId: input.mediaFileId,
      socialAccountId: input.socialAccountId,
      version: 1,
      quotaUtcDate: null,
      retryOfId: null,
      status: state.queued,
      updatedAt: new Date().toISOString(),
    };
    const result = queued(owner, value);
    batches.set(batchId, owner);
    enqueueMockPublication(newRecord(owner, result));
    return result;
  });
}

function quota(owner: string, day: string) {
  const profile = findProfile(owner);
  if (!profile) throw missingTarget();
  return {
    used: publishUsage(owner, day),
    limit: profile.tier ? profile.tier.maxDailyPublishes : null,
  };
}

function queued(owner: string, value: PublishTarget): PublishTarget {
  const now = new Date();
  const { item, runAt } = assessTarget(
    value,
    mockDraftSource(owner, value),
    now,
  );
  assertEligible(item.blockers);
  const day = item.quotaUtcDate;
  const capacity = quota(owner, day);
  if (capacity.limit !== null && capacity.used >= capacity.limit)
    assertEligible([
      quotaBlock(day, { used: capacity.used, limit: capacity.limit }),
    ]);
  return {
    ...value,
    status: state.queued,
    quotaUtcDate: day,
    scheduledAt: runAt.toISOString(),
    updatedAt: now.toISOString(),
  };
}

export function mockRetryTarget(
  owner: string,
  id: string,
  input: PublishRetry,
) {
  return respond(() => {
    if (mockAdmin(owner))
      owner = publishRecords.find((r) => r.id === id)?.userId ?? owner;
    const prior = publishRecords.find(
      (row) => row.id === id && row.userId === owner,
    );
    if (!prior) throw missingTarget();
    const retry = publishRecords.find(
      (row) => row.userId === owner && details.get(row)?.retryOfId === id,
    );
    if (retry) throw targetConflict(mockTarget(prior), retry.id);
    const row = read(owner, id, input.expectedVersion, state.failed);
    const value = queued(owner, {
      ...mockTarget(row),
      ...edited(row.platform, input),
      id: randomUUID(),
      version: 1,
      retryOfId: row.id,
    });
    enqueueMockPublication(newRecord(owner, value));
    return { target: value };
  });
}

export function mockReschedulePublication(
  owner: string,
  id: string,
  input: PublishCalendarReschedule,
) {
  if (mockAdmin(owner))
    owner = publishRecords.find((r) => r.id === id)?.userId ?? owner;
  return respond(() => {
    const row = publishRecords.find(
      (row) => row.userId === owner && row.id === id,
    );
    if (!row) throw missingTarget();
    const current = mockTarget(row);
    const job = publicationJob(id);
    const { status, scheduledAt, version } = current;
    assertCalendarVersion(
      { status, scheduledAt, version },
      job,
      input.expectedVersion,
    );
    const now = new Date();
    const next = parseCalendarReschedule(input, now);
    const quotaUtcDate = utcDay(next);
    if (quotaUtcDate !== current.quotaUtcDate) {
      const capacity = quota(owner, quotaUtcDate);
      if (capacity.limit !== null && capacity.used >= capacity.limit)
        assertEligible([
          quotaBlock(quotaUtcDate, {
            used: capacity.used,
            limit: capacity.limit,
          }),
        ]);
    }
    const updated = {
      ...current,
      scheduledAt: next.toISOString(),
      scheduleTimeZone: input.scheduleTimeZone,
      quotaUtcDate,
      version: version + 1,
      updatedAt: now.toISOString(),
    };
    rememberMockTarget(row, updated);
    Object.assign(row, {
      scheduledAt: updated.scheduledAt,
      quotaDate: quotaUtcDate,
      updatedAt: updated.updatedAt,
    });
    job.runAt = updated.scheduledAt;
    return { target: updated };
  });
}
