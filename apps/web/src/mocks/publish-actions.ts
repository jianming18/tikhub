import { randomUUID } from "node:crypto";
import {
  ERROR_CODES,
  jobStatusSchema,
  jobTypeSchema,
  minimumScheduleLeadMs,
  type Platform,
  type Publication,
  type PublishEdit,
  platformSchema,
  publishStatusSchema,
  userRoleSchema,
  utcDay,
} from "@tikhub/shared";
import { canReschedulePublication } from "@/server/publish-scheduling";
import type { MockActor } from "./auth";
import { jobs, publishRecords } from "./data";
import { mockTarget, rememberMockTarget } from "./publish-targets";
import {
  failure,
  invalidState,
  notFound,
  ok,
  publicationJob,
} from "./workspace";

const statuses = publishStatusSchema.enum;
const jobStatuses = jobStatusSchema.enum;

function invalidPublication() {
  return failure(
    ERROR_CODES.VALIDATION_ERROR,
    "Provide future scheduling and platform parameters",
  );
}

export function enqueueMockPublication(record: Publication) {
  jobs.push({
    id: randomUUID(),
    type: jobTypeSchema.enum.publish_video,
    status: jobStatuses.queued,
    payload: { publishRecordId: record.id, userId: record.userId },
    dedupeKey: `publish:${record.id}`,
    attempts: 0,
    maxAttempts: 1,
    runAt: record.scheduledAt,
    lockedAt: null,
    lockedUntil: null,
    lockedBy: null,
    lastError: null,
    createdAt: new Date().toISOString(),
  });
}

function paramsFor(platform: Platform, params: PublishEdit["platformParams"]) {
  return structuredClone({ [platform]: params[platform] });
}

function ownedRecord({ userId, role }: MockActor, id: string) {
  return publishRecords.find(
    (record) =>
      record.id === id &&
      (role === userRoleSchema.enum.admin || record.userId === userId),
  );
}

function isEditable(record: Publication) {
  return (
    record.status === statuses.draft ||
    canReschedulePublication(record.status, publicationJob(record.id))
  );
}

export function editPublication(
  actor: MockActor,
  id: string,
  input: PublishEdit,
) {
  const record = ownedRecord(actor, id);
  if (!record) return notFound();
  if (!isEditable(record)) return invalidState();
  const now = new Date().toISOString();
  const scheduledAt = input.scheduledAt ?? record.scheduledAt;
  const changed = Date.parse(scheduledAt) !== Date.parse(record.scheduledAt);
  if (changed && record.status !== statuses.draft) return invalidState();
  if (
    changed &&
    Date.parse(scheduledAt) < Date.parse(now) + minimumScheduleLeadMs
  )
    return failure(
      ERROR_CODES.INVALID_SCHEDULE_TIME,
      "Publication time cannot be in the past",
    );
  if (!input.platformParams[record.platform]) return invalidPublication();
  const { title, description, tags } = input;
  Object.assign(record, {
    title,
    description,
    tags: [...tags],
    platformParams: paramsFor(record.platform, input.platformParams),
    updatedAt: now,
    ...(changed ? { scheduledAt } : {}),
  });
  const details = mockTarget(record);
  details.version++;
  if (changed) {
    details.scheduledAt = scheduledAt;
    details.scheduleTimeZone = "UTC";
  }
  details.copy =
    record.platform === platformSchema.enum.tiktok
      ? {
          caption: record.description,
          hashtags: record.tags,
        }
      : {
          title: record.title,
          description: record.description,
          tags: record.tags,
        };
  details.platformParams = record.platformParams;
  rememberMockTarget(record, details);
  return ok(record);
}

export function cancelPublication(actor: MockActor, id: string) {
  const record = ownedRecord(actor, id);
  if (!record) return notFound();
  if (record.status === statuses.cancelled) return ok(record);
  if (
    record.status !== statuses.draft &&
    (record.status !== statuses.queued ||
      publicationJob(id)?.status === jobStatuses.running)
  )
    return invalidState();
  record.status = statuses.cancelled;
  record.quotaDate ??= utcDay(new Date(record.scheduledAt));
  const details = mockTarget(record);
  rememberMockTarget(record, {
    ...details,
    version: details.version + 1,
  });
  record.updatedAt = new Date().toISOString();
  const job = publicationJob(id);
  if (job?.status === jobStatuses.queued) job.status = jobStatuses.cancelled;
  return ok(record);
}
