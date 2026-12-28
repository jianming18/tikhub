import { PutObjectCommand } from "@aws-sdk/client-s3";
import {
  chargeR2,
  checkStorageQuota,
  type Db,
  mediaFiles as files,
  jobState,
  storageNodes as nodes,
  r2Space,
  type Transaction,
  users,
} from "@tikhub/db";
import {
  mediaFileStatusSchema,
  mediaMetadataStatusSchema,
  storageNodeStatusSchema,
  userStatusSchema,
} from "@tikhub/shared";
import { createLogger } from "@tikhub/shared/server";
import { and, eq, sql } from "drizzle-orm";
import { type Job, payloadId, settle, withLease } from "./queue.js";
import { clientFor, videoSource } from "./storage.js";
import { inspectVideo } from "./video-tools.js";

const logger = createLogger({ service: "worker-media" });
const ready = mediaFileStatusSchema.enum.ready;
const active = storageNodeStatusSchema.enum.active;
type CoverSkipReason = "owner" | "quota" | "node" | "r2";
type CoverReservation =
  | { kind: "reserved"; key: string }
  | { kind: "existing" }
  | { kind: "skipped"; reason: CoverSkipReason };
function owned(job: Job) {
  return and(
    eq(files.id, payloadId(job, "mediaFileId")),
    eq(files.userId, payloadId(job, "userId")),
    eq(files.status, ready),
  );
}

// Commit the key and both ledgers before PUT. Cleanup can then find the object even after a crash.
async function reserveCover(
  tx: Transaction,
  file: typeof files.$inferSelect,
  bytes: bigint,
  tier: string | null,
): Promise<CoverReservation> {
  if (!file.userId) return { kind: "skipped", reason: "owner" };
  if (!file.storageNodeId) return { kind: "skipped", reason: "node" };
  if (file.thumbnailKey) {
    if (file.thumbnailPending) {
      if (bytes !== file.thumbnailSizeBytes)
        throw new Error("Cover reservation changed");
      return { kind: "reserved", key: file.thumbnailKey };
    }
    return { kind: "existing" };
  }
  if (await checkStorageQuota(tx, file.userId, tier, bytes, 0n))
    return { kind: "skipped", reason: "quota" };
  const [node] = await tx
    .select()
    .from(nodes)
    .where(and(eq(nodes.id, file.storageNodeId), eq(nodes.status, active)))
    .for("no key update");
  if (!node) return { kind: "skipped", reason: "node" };
  const [available] = await tx
    .select({ id: nodes.id })
    .from(nodes)
    .where(and(eq(nodes.id, node.id), r2Space(tx, bytes)));
  if (!available) return { kind: "skipped", reason: "r2" };
  const key = `${file.objectKey}.generated.jpg`;
  await tx
    .update(nodes)
    .set({ usedBytes: sql`${nodes.usedBytes}+${bytes}` })
    .where(eq(nodes.id, node.id));
  await tx
    .update(files)
    .set({
      thumbnailKey: key,
      thumbnailPending: true,
      thumbnailSizeBytes: bytes,
    })
    .where(eq(files.id, file.id));
  return { kind: "reserved", key };
}

export async function inspectMedia(
  db: Db,
  job: Job,
  master: string,
  signal: AbortSignal,
) {
  const [source] = await db
    .select({ file: files, node: nodes })
    .from(files)
    .innerJoin(nodes, eq(nodes.id, files.storageNodeId))
    .where(owned(job));
  if (!source) {
    await withLease(db, job, async (tx) => {
      await settle(tx, job, jobState.cancelled);
    });
    return;
  }
  const { file, node } = source;
  if (node.status === storageNodeStatusSchema.enum.disabled)
    throw new Error("Storage unavailable");
  const input = videoSource(db, node, file, master, signal);
  const { metadata, cover } = await inspectVideo(
    input,
    signal,
    node.status === active && (!file.thumbnailKey || file.thumbnailPending),
  ).finally(() => input.close());
  signal.throwIfAborted();
  const key = await withLease(db, job, async (tx) => {
    const [user] = await tx
      .select()
      .from(users)
      .where(
        and(
          eq(users.id, payloadId(job, "userId")),
          eq(users.status, userStatusSchema.enum.active),
        ),
      )
      .for("update");
    if (!user) {
      await settle(tx, job, jobState.cancelled);
      return;
    }
    const [current] = await tx
      .update(files)
      .set({
        ...metadata,
        metadataStatus: mediaMetadataStatusSchema.enum.ready,
        updatedAt: new Date(),
      })
      .where(
        and(
          owned(job),
          eq(files.storageNodeId, node.id),
          eq(files.objectKey, file.objectKey),
        ),
      )
      .returning();
    if (!current) {
      await settle(tx, job, jobState.cancelled);
      return;
    }
    if (!cover) {
      if (current.thumbnailPending) throw new Error("Cover unavailable");
      await settle(tx, job, jobState.succeeded);
      return undefined;
    }
    const reservation = await reserveCover(
      tx,
      current,
      BigInt(cover.length),
      user.tierId,
    );
    if (reservation.kind === "skipped") {
      logger.warn(
        { mediaFileId: current.id, reason: reservation.reason },
        "Cover generation skipped",
      );
    }
    if (reservation.kind !== "reserved") {
      await settle(tx, job, jobState.succeeded);
      return undefined;
    }
    return reservation.key;
  });
  if (!key || !cover) return;

  // Serialize the short, bounded upload against deletion of the file and its thumbnail.
  await withLease(db, job, async (tx) => {
    const [current] = await tx
      .select({ id: files.id })
      .from(files)
      .innerJoin(nodes, eq(nodes.id, files.storageNodeId))
      .where(
        and(
          owned(job),
          eq(files.thumbnailKey, key),
          eq(files.thumbnailPending, true),
          eq(nodes.id, node.id),
          eq(nodes.status, active),
        ),
      )
      .for("update", { of: files });
    if (!current) {
      await settle(tx, job, jobState.cancelled);
      return;
    }
    if (!(await db.transaction((inner) => chargeR2(inner, node, 1, 0))))
      throw new Error("R2 write budget unavailable");
    const client = clientFor(node, master);
    try {
      await client.send(
        new PutObjectCommand({
          Bucket: node.bucket,
          Key: key,
          Body: cover,
          ContentType: "image/jpeg",
        }),
        { abortSignal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]) },
      );
    } finally {
      client.destroy();
    }
    await tx
      .update(files)
      .set({ thumbnailPending: false, updatedAt: new Date() })
      .where(owned(job));
    await settle(tx, job, jobState.succeeded);
  });
}
