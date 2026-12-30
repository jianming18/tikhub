import { randomUUID } from "node:crypto";
import {
  coverStatusSchema,
  jobStatusSchema,
  jobTypeSchema,
  mediaFileStatusSchema,
  publishStatusSchema,
  RECOMMENDED_RUNTIME_SETTINGS,
} from "@tikhub/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import type { Db } from "./client.js";
import {
  jobs,
  mediaFiles,
  publishRecords,
  storageNodes,
  systemSettings,
} from "./schema/index.js";

export type Transaction = Parameters<Parameters<Db["transaction"]>[0]>[0];
export const jobState = jobStatusSchema.enum;
export const jobType = jobTypeSchema.enum;
export const syncKey = (id: string) => `sync:account:${id}`;
export const hourlyViewsKey = (accountId: string, hour: string) =>
  `hourly_views:${accountId}:${hour}`;
export const publishKey = (id: string) => `publish:${id}`;
export const queuedPublishJob = and(
  eq(jobs.dedupeKey, sql`'publish:' || ${publishRecords.id}`),
  eq(jobs.type, jobType.publish_video),
  eq(jobs.status, jobState.queued),
);
const media = mediaFileStatusSchema.enum;
const publication = publishStatusSchema.enum;
const openMediaReferences = [
  publication.draft,
  publication.queued,
  publication.running,
];

export function enqueue(
  tx: Transaction,
  data: Omit<typeof jobs.$inferInsert, "id">,
) {
  return tx
    .insert(jobs)
    .values({ ...data, id: randomUUID() })
    .onConflictDoNothing()
    .returning({ id: jobs.id });
}

export function noOpenPublications(
  tx: Transaction,
  mode: "manual" | "retention" = "manual",
) {
  const unused = sql`not exists (${tx
    .select({ id: publishRecords.id })
    .from(publishRecords)
    .where(
      and(
        sql`(${publishRecords.mediaFileId} = ${mediaFiles.id} or (${mediaFiles.coverForId}=${publishRecords.mediaFileId} and ${publishRecords.platformParams} #>> '{youtube,coverFileId}' = ${mediaFiles.id}))`,
        sql`(${inArray(publishRecords.status, openMediaReferences)} or ${publishRecords.coverStatus}=${coverStatusSchema.enum.pending} or (
      ${publishRecords.status} = ${publication.platform_accepted} and exists (
        ${tx
          .select({ id: jobs.id })
          .from(jobs)
          .where(
            and(
              eq(jobs.dedupeKey, sql`'poll:' || ${publishRecords.id}`),
              inArray(jobs.status, [jobState.running, jobState.queued]),
            ),
          )}
      )
    ))`,
      ),
    )})`;
  if (mode === "manual") return unused;
  // Temporary covers keep their own expiry and reference protection.
  const sameFile = eq(publishRecords.mediaFileId, mediaFiles.id);
  return sql`case when ${mediaFiles.coverForId} is not null then ${unused} else exists (${tx
    .select({ id: publishRecords.id })
    .from(publishRecords)
    .where(
      and(
        sameFile,
        inArray(publishRecords.status, [
          publication.published,
          publication.failed,
          publication.platform_accepted,
          publication.cancelled,
        ]),
      ),
    )})
    and not exists (${tx
      .select({ id: publishRecords.id })
      .from(publishRecords)
      .where(
        and(
          sameFile,
          inArray(publishRecords.status, [
            publication.queued,
            publication.running,
          ]),
        ),
      )}) end`;
}

export async function scheduleMediaRetention(tx: Transaction, id: string) {
  // Serialize simultaneous completions before reading the other targets' states.
  await tx
    .select({ id: mediaFiles.id })
    .from(mediaFiles)
    .where(eq(mediaFiles.id, id))
    .for("no key update");
  const [settings] = await tx
    .select({ value: systemSettings.valueJson })
    .from(systemSettings)
    .where(eq(systemSettings.key, "storage_policy"));
  const days = settings?.value.cleanupAfterDays;
  const retention =
    typeof days === "number" &&
    Number.isInteger(days) &&
    days >= 0 &&
    days <= 365
      ? days
      : RECOMMENDED_RUNTIME_SETTINGS.retentionDays;
  await tx
    .update(mediaFiles)
    .set({
      deleteAfterAt:
        retention === 0
          ? sql`now() + make_interval(mins => 5)`
          : sql`now() + make_interval(days => ${retention})`,
    })
    .where(
      and(
        eq(mediaFiles.id, id),
        eq(mediaFiles.status, media.ready),
        noOpenPublications(tx, "retention"),
      ),
    );
}

export async function queueMediaCleanup(
  tx: Transaction,
  row: typeof mediaFiles.$inferSelect,
) {
  if (row.status === media.deleted) return;
  const now = new Date();
  // Wait out any in-flight create/complete as well as still valid single PUTs.
  const runAt = new Date(
    Math.max(
      now.getTime(),
      row.uploadLeaseUntil?.getTime() ?? 0,
      row.uploadFingerprint ? 0 : (row.expiresAt?.getTime() ?? 0),
    ),
  );
  let generation = row.cleanupAccountingGeneration;
  if (row.status === media.ready && row.storageNodeId) {
    // Calibration excludes deleting files. Record which ledger still includes this file.
    const [node] = await tx
      .select({ generation: storageNodes.accountingGeneration })
      .from(storageNodes)
      .where(eq(storageNodes.id, row.storageNodeId))
      .for("no key update");
    generation = node?.generation ?? null;
  }
  await tx
    .update(mediaFiles)
    .set({
      status: media.deleting,
      updatedAt: now,
      cleanupAccountingGeneration: generation,
    })
    .where(eq(mediaFiles.id, row.id));
  await enqueue(tx, {
    type: jobType.cleanup_object,
    payload: { mediaFileId: row.id, userId: row.userId },
    dedupeKey: `cleanup:${row.id}`,
    runAt,
  });
}

// A delayed message can outlive a change of schedule or a previous attempt.
export function nextDelivery() {
  return {
    deliveryId: randomUUID(),
    dispatchAfter: sql`now()`,
    dispatchedAt: null,
    dispatchOwner: null,
    dispatchAttempts: 0,
  };
}
