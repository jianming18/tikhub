import { randomUUID } from "node:crypto";
import {
  HeadBucketCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  type S3Client,
} from "@aws-sdk/client-s3";
import {
  type Db,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  storageNodes as nodes,
  r2Fresh,
  r2UploadHolds,
  reserveR2Probe,
  scheduleR2,
} from "@tikhub/db";
import {
  mediaFileStatusSchema,
  r2Limits,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import { collectR2, decryptSecret, fetchR2Period } from "@tikhub/shared/server";
import { and, eq, inArray, ne, notExists, sql } from "drizzle-orm";
import { type Job, payloadId, settle, withLease } from "./queue.js";
import { clientFor } from "./storage.js";

const disabled = storageNodeStatusSchema.enum.disabled;
const refreshMs = 300000;
const staggerMs = 15000;

export function scanR2(db: Db) {
  return db.transaction(async (tx) => {
    const due = await tx
      .select({ id: nodes.id, configVersion: nodes.configVersion })
      .from(nodes)
      .where(
        and(
          ne(nodes.status, disabled),
          sql`${nodes.nextSyncAt}<=now()`,
          notExists(
            tx
              .select({ id: jobs.id })
              .from(jobs)
              .where(
                and(
                  eq(jobs.dedupeKey, sql`'r2:' || ${nodes.id}`),
                  inArray(jobs.status, [jobState.running, jobState.queued]),
                ),
              ),
          ),
        ),
      )
      .orderBy(nodes.nextSyncAt)
      .limit(100)
      .for("update", { skipLocked: true });
    if (due.length)
      await tx
        .insert(jobs)
        .values(
          due.map((n) => ({
            id: randomUUID(),
            type: jobType.r2_usage_sync,
            dedupeKey: `r2:${n.id}`,
            payload: { nodeId: n.id, version: n.configVersion },
          })),
        )
        .onConflictDoNothing();
  });
}

// Uploads are charged at their full file reservation. An unmatched remote upload has no safe size estimate.
async function reservedUploads(
  db: Db,
  nodeId: string,
  uploads: { Key?: string; UploadId?: string }[],
) {
  if (!uploads.length) return true;
  if (uploads.length > 1000) return false;
  const remote = new Map<string, string>();
  for (const { Key, UploadId } of uploads) {
    if (!Key || !UploadId || remote.has(Key)) return false;
    remote.set(Key, UploadId);
  }
  const f = mediaFiles;
  const reservations = await db
    .select({ key: f.objectKey, uploadId: f.multipartId })
    .from(f)
    .innerJoin(
      r2UploadHolds,
      and(
        eq(r2UploadHolds.fileId, f.id),
        eq(r2UploadHolds.nodeId, f.storageNodeId),
      ),
    )
    .where(
      and(
        eq(f.storageNodeId, nodeId),
        eq(f.status, mediaFileStatusSchema.enum.pending_upload),
        eq(f.multipartStarted, true),
        inArray(f.objectKey, [...remote.keys()]),
      ),
    );
  return (
    reservations.length === remote.size &&
    reservations.every((row) => remote.get(row.key) === row.uploadId)
  );
}

// Bound the fallback to one upload listing and eight object pages, including failed attempts.
const inventoryPageLimit = 8;
// Check open uploads first so a completion between the reads remains visible.
async function inventory(
  db: Db,
  client: S3Client,
  node: Node,
  operations: NonNullable<Sample["operations"]>,
  abortSignal: AbortSignal,
) {
  const { id, bucket: Bucket } = node;
  const sampleAt = new Date();
  const uploads = await client.send(
    new ListMultipartUploadsCommand({ Bucket, MaxUploads: 1000 }),
    { abortSignal },
  );
  if (
    uploads.IsTruncated !== false ||
    uploads.NextUploadIdMarker ||
    uploads.NextKeyMarker ||
    uploads.CommonPrefixes?.length ||
    !(await reservedUploads(db, id, uploads.Uploads ?? []))
  )
    return;
  const cursors = new Set<string>();
  const keys = new Set<string>();
  let cursor: string | undefined;
  let objectBytes = 0n;
  // The initial two calls were reserved together. Any continuation needs a fresh locked budget check.
  for (let page = 0; page < inventoryPageLimit; page++) {
    abortSignal.throwIfAborted();
    if (cursor && !(await reserveR2Probe(db, node, operations, 1, 0)))
      return "budget" as const;
    const objects = await client.send(
      new ListObjectsV2Command({
        Bucket,
        MaxKeys: 1000,
        ContinuationToken: cursor,
      }),
      { abortSignal },
    );
    const rows = objects.Contents ?? [];
    const next = objects.NextContinuationToken;
    if (
      typeof objects.IsTruncated !== "boolean" ||
      objects.KeyCount !== rows.length ||
      rows.length > 1000 ||
      objects.CommonPrefixes?.length ||
      (objects.ContinuationToken && objects.ContinuationToken !== cursor)
    )
      return;
    for (const { Key, Size } of rows) {
      if (
        !Key ||
        keys.has(Key) ||
        Size === undefined ||
        !Number.isSafeInteger(Size) ||
        Size < 0
      )
        return;
      keys.add(Key);
      objectBytes += BigInt(Size);
    }
    if (!objects.IsTruncated) {
      if (next) return;
      return {
        objectBytes,
        sampleAt,
      };
    }
    if (!rows.length || !next || cursors.has(next)) return;
    cursors.add(next);
    cursor = next;
  }
}

type Node = typeof nodes.$inferSelect;
type Sample = Awaited<ReturnType<typeof collectR2>>;

async function sample(
  node: Node,
  token: string,
  signal: AbortSignal,
): Promise<Sample> {
  if (node.periodEnd <= new Date()) {
    const result = await fetchR2Period(node.accountId, token, signal);
    if ("error" in result) return result;
    // A gap can mean an expired or substituted subscription. Do not silently skip a period.
    if (result.period.periodStart.getTime() !== node.periodEnd.getTime())
      return { error: "period" };
    Object.assign(node, result.period);
  }
  return collectR2(node, token, signal);
}

async function checkSample(
  db: Db,
  node: Node,
  master: string,
  signal: AbortSignal,
) {
  const result = await sample(
    node,
    decryptSecret(node.analyticsEncrypted, master),
    AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  );
  // Capacity can lag five-minute operation samples. Keep the original timestamp and require
  // enough lifetime for another full scan interval, jitter and one minute of queue delay.
  const reuseInventory = !!(
    result.checkInventory &&
    result.operations &&
    node.sampleAt &&
    r2Fresh(node) &&
    Date.now() - node.sampleAt.getTime() <
      r2Limits.freshnessMs - refreshMs - staggerMs - 60000
  );
  if (reuseInventory) {
    result.error = undefined;
    result.capacity = undefined;
  }
  let probeInventory =
    !reuseInventory &&
    result.checkInventory &&
    result.operations &&
    result.operations.classA + 2 <= r2Limits.a - r2Limits.margin;
  let capacity = result.capacity;
  if (
    !reuseInventory &&
    result.checkInventory &&
    result.operations &&
    !probeInventory
  )
    result.error = "budget";
  const needsHead =
    !probeInventory &&
    !reuseInventory &&
    (!node.operationsAt ||
      node.syncError !== null ||
      Math.floor(node.operationsAt.getTime() / r2Limits.freshnessMs) !==
        Math.floor(Date.now() / r2Limits.freshnessMs));
  if (
    result.operations &&
    (probeInventory || (!result.error && needsHead)) &&
    !(await reserveR2Probe(
      db,
      node,
      result.operations,
      probeInventory ? 2 : 0,
      needsHead ? 1 : 0,
    ))
  ) {
    probeInventory = false;
    result.error = "budget";
  }
  const seed =
    result.emptyOperations && (await reserveR2Probe(db, node, undefined, 0, 1));
  if (seed || probeInventory || (!result.error && needsHead)) {
    const client = clientFor(node, master);
    const abortSignal = AbortSignal.any([signal, AbortSignal.timeout(15000)]);
    try {
      if (seed || needsHead)
        await client.send(new HeadBucketCommand({ Bucket: node.bucket }), {
          abortSignal,
        });
      if (probeInventory && result.operations) {
        const verified = await inventory(
          db,
          client,
          node,
          result.operations,
          abortSignal,
        );
        if (verified === "budget") result.error = "budget";
        else if (verified) {
          capacity = verified;
          result.error = undefined;
        } else result.error = "inventory";
      }
    } catch {
      result.error = "bucket";
    } finally {
      client.destroy();
    }
  }
  return { ...result, capacity };
}

export async function syncR2(
  db: Db,
  job: Job,
  master: string,
  signal: AbortSignal,
) {
  const id = payloadId(job, "nodeId");
  const [node] = await db.select().from(nodes).where(eq(nodes.id, id));
  const valid = (n: typeof node | undefined) =>
    n && n.status !== disabled && n.configVersion === job.payload.version;
  const result = valid(node)
    ? await checkSample(db, node, master, signal)
    : undefined;
  signal.throwIfAborted();
  await withLease(db, job, async (tx) => {
    const [current] = await tx
      .select()
      .from(nodes)
      .where(eq(nodes.id, id))
      .for("update");
    if (!result || !valid(current)) {
      await settle(tx, job, jobState.cancelled);
      if (current) await scheduleR2(tx, current);
      return;
    }
    const error = result.error ?? null;
    const changed =
      current.periodStart.getTime() !== node.periodStart.getTime();
    if (changed) {
      await tx
        .update(r2UploadHolds)
        .set({ period: node.periodStart })
        .where(eq(r2UploadHolds.nodeId, id));
    }
    const counts = result.operations;
    // Late analytics can lag earlier results. Keep the high-water mark within a confirmed period.
    if (counts && !changed) {
      counts.classA = Math.max(counts.classA, current.classA ?? 0);
      counts.classB = Math.max(counts.classB, current.classB ?? 0);
    }

    const delay = error
      ? Math.max(
          result.retryMs ?? 0,
          [1, 3, 10, 30][Math.min(3, current.failures)] * 60000,
        )
      : refreshMs + Math.floor(Math.random() * staggerMs);
    const nextSyncAt = new Date(
      !error
        ? Math.min(node.periodEnd.getTime(), Date.now() + delay)
        : Date.now() +
            (error === "permission" ? Math.max(delay, 1800000) : delay),
    );
    await tx
      .update(nodes)
      .set({
        ...(changed
          ? {
              periodStart: node.periodStart,
              periodEnd: node.periodEnd,
              classA: null,
              classB: null,
              operationsAt: null,
              configVersion: current.configVersion + 1,
            }
          : {}),
        ...result.capacity,
        ...counts,
        ...(error === "missing" && !counts ? { operationsAt: null } : {}),
        lastSuccessAt: error ? undefined : new Date(),
        syncError: error,
        failures: error ? current.failures + 1 : 0,
        nextSyncAt,
      })
      .where(eq(nodes.id, id));
    await settle(tx, job, error ? jobState.failed : jobState.succeeded, error);
  });
}
