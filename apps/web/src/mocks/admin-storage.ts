import { randomUUID } from "node:crypto";
import {
  ERROR_CODES,
  jobStatusSchema,
  jobTypeSchema,
  type MediaFile,
  mediaFileStatusSchema,
  type StorageNodeInput,
  storageNodeInputSchema,
  storageNodeStatusSchema,
  type storagePreflightSchema,
} from "@tikhub/shared";
import type { z } from "zod";
import { recordMockSync } from "./admin-insights";
import type { MockActor } from "./auth";
import { storageWithUsage } from "./client";
import { jobs, mediaFiles, storageNodes } from "./data";
import { mockR2 } from "./r2-fixtures";
import { advanceMockSyncs } from "./r2-sync";
import {
  adminResult,
  failure,
  notFound,
  ok,
  removeMatching,
} from "./workspace";

const media = mediaFileStatusSchema.enum;
const nodes = storageNodeStatusSchema.enum;

export function saveStorageNode(
  actor: MockActor,
  input: Partial<StorageNodeInput>,
  id?: string,
) {
  return adminResult(actor, () => {
    const previous = storageNodes.find((node) => node.id === id);
    if (id && !previous) return notFound();
    const { analyticsToken, accessKeyId, secretAccessKey, ...fields } = input;
    const hasCredentials =
      previous?.hasCredentials === true ||
      Boolean(accessKeyId && secretAccessKey);
    const changed =
      previous &&
      ((fields.accountId !== undefined &&
        previous.accountId !== fields.accountId) ||
        (fields.bucket !== undefined && previous.bucket !== fields.bucket));
    if (
      changed &&
      mediaFiles.some(
        (f) => f.storageNodeId === id && f.status !== media.deleted,
      )
    )
      return failure(ERROR_CODES.STORAGE_NODE_IN_USE, "Node in use");
    if (
      !hasCredentials ||
      ((!previous || changed) &&
        (!analyticsToken || !accessKeyId || !secretAccessKey))
    )
      return failure(
        ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        "Storage credentials are required",
      );
    const {
      id: _id,
      hasCredentials: _hasCredentials,
      ...existing
    } = previous ?? {};
    const values = { ...existing, ...fields };
    const parsed = storageNodeInputSchema.safeParse(
      Object.fromEntries(
        storageNodeInputSchema
          .keyof()
          .options.filter((k) => Object.hasOwn(values, k))
          .map((k) => [k, values[k as keyof typeof values]]),
      ),
    );
    if (!parsed.success)
      return failure(
        ERROR_CODES.VALIDATION_ERROR,
        "Invalid storage node settings",
      );
    if (
      storageNodes.some(
        (n) => n.id !== id && n.accountId === parsed.data.accountId,
      )
    )
      return failure(ERROR_CODES.NAME_ALREADY_EXISTS, "Duplicate R2 account");
    if (
      !previous ||
      changed ||
      accessKeyId ||
      secretAccessKey ||
      analyticsToken
    ) {
      const report = mockReport(parsed.data.bucket, analyticsToken);
      if (report.issue || report.cors === "incomplete")
        return failure(
          ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
          "Check R2 settings",
          report,
        );
    }
    const updated = {
      ...(previous && !changed ? previous : mockR2(parsed.data.accountId)),
      ...parsed.data,
      id: id ?? randomUUID(),
      hasCredentials,
    };
    if (previous) {
      advanceMockSyncs(previous.id);
      Object.assign(previous, updated);
    } else storageNodes.push(updated);
    return ok(
      storageWithUsage().find((node) => node.id === updated.id) ?? {
        ...updated,
        usedBytes: 0,
      },
    );
  });
}

export function deleteStorageNode(actor: MockActor, id: string) {
  return adminResult(actor, () => {
    if (!storageNodes.some((node) => node.id === id)) return notFound();
    if (
      mediaFiles.some(
        (file) => file.storageNodeId === id && file.status !== media.deleted,
      )
    ) {
      return failure(
        ERROR_CODES.STORAGE_NODE_IN_USE,
        "The storage node contains files pending cleanup",
      );
    }
    advanceMockSyncs(id);
    removeMatching(storageNodes, (node) => node.id === id);
    return ok(null);
  });
}

export function testStorageNode(actor: MockActor, id: string) {
  return adminResult(actor, () => {
    const node = storageNodes.find((entry) => entry.id === id);
    if (!node) return notFound();
    if (!node.hasCredentials)
      return failure(
        ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        "Storage credentials are required",
      );
    return ok({
      storage: true,
      analytics: node.hasAnalyticsToken,
      cors: "compatible",
      period: {
        periodStart: new Date(Date.now() - 86400000).toISOString(),
        periodEnd: new Date(Date.now() + 27 * 86400000).toISOString(),
      },
    });
  });
}

export function syncStorageNode(actor: MockActor, id: string) {
  return adminResult(actor, () => {
    const node = storageNodes.find((n) => n.id === id);
    if (!node) return notFound();
    advanceMockSyncs();
    const unavailable = () =>
      failure(ERROR_CODES.STORAGE_NODE_UNAVAILABLE, "Check R2 settings");
    if (node.status === nodes.disabled) return unavailable();
    const type = jobTypeSchema.enum.r2_usage_sync;
    const pending = jobs.find(
      (job) =>
        job.type === type &&
        job.payload.nodeId === id &&
        (job.status === jobStatusSchema.enum.queued ||
          job.status === jobStatusSchema.enum.running),
    );
    const taskId = pending?.id ?? randomUUID();
    if (!pending) {
      if (!node.nextSyncAt) return unavailable();
      if (Date.parse(node.nextSyncAt) > Date.now())
        return failure(ERROR_CODES.SYNC_COOLDOWN_ACTIVE, "Retry later", {
          retryAt: node.nextSyncAt,
        });
      const now = new Date().toISOString();
      jobs.unshift({
        id: taskId,
        type,
        status: jobStatusSchema.enum.queued,
        payload: { nodeId: id },
        dedupeKey: `r2:${id}`,
        attempts: 0,
        maxAttempts: 3,
        runAt: now,
        createdAt: now,
        lockedAt: null,
        lockedUntil: null,
        lockedBy: null,
        lastError: null,
      });
    }
    recordMockSync(actor.userId, id, taskId, !!pending);
    return ok({ taskId });
  });
}

export function queueCleanup(file: MediaFile) {
  const now = new Date().toISOString();
  const existing = jobs.find(
    ({ type, payload, status }) =>
      type === jobTypeSchema.enum.cleanup_object &&
      payload.mediaFileId === file.id &&
      (status === jobStatusSchema.enum.queued ||
        status === jobStatusSchema.enum.running ||
        status === jobStatusSchema.enum.failed),
  );
  file.status = media.deleting;
  file.expiresAt = null;
  file.deleteAfterAt = now;
  if (
    existing?.status === jobStatusSchema.enum.queued ||
    existing?.status === jobStatusSchema.enum.running
  )
    return;
  const queued = {
    type: jobTypeSchema.enum.cleanup_object,
    status: jobStatusSchema.enum.queued,
    payload: { mediaFileId: file.id },
    dedupeKey: `cleanup:file:${file.id}`,
    attempts: 0,
    maxAttempts: 3,
    runAt: now,
    lockedAt: null,
    lockedUntil: null,
    lockedBy: null,
    lastError: null,
  };
  if (existing) Object.assign(existing, queued);
  else jobs.unshift({ ...queued, id: randomUUID(), createdAt: now });
}

function mockIssue(bucket: string) {
  if (bucket === "denied") return "permission";
  if (bucket === "unavailable") return "bucket";
  if (bucket === "manual-period") return "billing";
  if (bucket === "cors-error") return "cors";
}

function mockReport(bucket: string, token?: string) {
  const issue = token === "denied" ? "permission" : mockIssue(bucket);
  const storage = !issue || issue === "cors";
  return {
    storage,
    analytics: issue !== "permission",
    cors: !storage ? "unknown" : issue === "cors" ? "incomplete" : "compatible",
    period:
      issue === "billing"
        ? null
        : {
            periodStart: new Date(Date.now() - 86400000).toISOString(),
            periodEnd: new Date(Date.now() + 27 * 86400000).toISOString(),
          },
    issue: issue === "cors" ? undefined : issue,
  };
}

export function mockStoragePreflight(
  actor: MockActor,
  input: z.infer<typeof storagePreflightSchema>,
) {
  return adminResult(actor, () =>
    ok(mockReport(input.bucket, input.analyticsToken)),
  );
}
