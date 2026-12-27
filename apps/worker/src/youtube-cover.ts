import {
  type Db,
  jobState,
  mediaFiles,
  publishRecords,
  socialAccounts,
  storageNodes,
  users,
} from "@tikhub/db";
import { setYoutubeThumbnail } from "@tikhub/platforms";
import {
  canUpload,
  coverStatusSchema,
  mediaFileStatusSchema,
  platformParamsSchema,
  platformSchema,
  publishCoverBytes,
  publishStatusSchema,
  socialAccountStatusSchema,
  storageNodeStatusSchema,
  userStatusSchema,
} from "@tikhub/shared";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { withAccountToken } from "./accounts.js";
import { type Job, payloadId, settle, withLease } from "./queue.js";
import { videoSource } from "./storage.js";
import { extractPublishFrame } from "./video-tools.js";

const t = publishRecords;
const status = coverStatusSchema.enum;
export async function setYoutubeCover(
  db: Db,
  job: Job,
  master: string,
  signal: AbortSignal,
) {
  const owner = payloadId(job, "userId");
  const postId = payloadId(job, "postId");
  const match = and(
    eq(t.id, payloadId(job, "publishRecordId")),
    eq(t.userId, owner),
    eq(t.platform, platformSchema.enum.youtube),
    eq(t.platformPostId, postId),
    eq(t.coverStatus, status.pending),
  );
  const [row] = await db
    .select({ record: t, account: socialAccounts })
    .from(t)
    .innerJoin(
      socialAccounts,
      and(
        eq(socialAccounts.id, t.socialAccountId),
        eq(socialAccounts.userId, owner),
      ),
    )
    .innerJoin(users, eq(users.id, t.userId))
    .where(
      and(
        match,
        inArray(t.status, [
          publishStatusSchema.enum.platform_accepted,
          publishStatusSchema.enum.published,
        ]),
        eq(users.status, userStatusSchema.enum.active),
        eq(socialAccounts.status, socialAccountStatusSchema.enum.active),
      ),
    );
  if (!row) {
    await withLease(db, job, async (tx) => {
      await tx.update(t).set({ coverStatus: status.failed }).where(match);
      await settle(tx, job, jobState.cancelled);
    });
    return;
  }
  const { record, account } = row;
  const params = platformParamsSchema.parse(record.platformParams).youtube;
  const coverId = params?.coverFileId;
  const [asset] = await db
    .select({ file: mediaFiles, node: storageNodes })
    .from(mediaFiles)
    .innerJoin(storageNodes, eq(storageNodes.id, mediaFiles.storageNodeId))
    .where(
      and(
        eq(mediaFiles.userId, owner),
        eq(mediaFiles.id, coverId ?? record.mediaFileId),
        eq(mediaFiles.status, mediaFileStatusSchema.enum.ready),
        coverId
          ? eq(mediaFiles.coverForId, record.mediaFileId)
          : isNull(mediaFiles.coverForId),
      ),
    );
  if (!asset || asset.node.status === storageNodeStatusSchema.enum.disabled)
    throw new Error("Cover source unavailable");
  const source = videoSource(db, asset.node, asset.file, master, signal);
  try {
    let bytes: Uint8Array;
    if (coverId) {
      if (source.size > publishCoverBytes) throw new Error("Oversized cover");
      const body = await source.read(0, source.size - 1, signal);
      const reader = body.getReader();
      bytes = new Uint8Array(source.size);
      let offset = 0;
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) break;
          bytes.set(value, offset);
          offset += value.byteLength;
        }
      } finally {
        await reader.cancel().catch(() => undefined);
      }
      if (offset !== source.size) throw new Error("Truncated cover");
    } else {
      if (params?.coverTimestampMs == null) throw new Error("Missing frame");
      bytes = await extractPublishFrame(
        source,
        params.coverTimestampMs,
        signal,
      );
    }
    await withAccountToken(
      db,
      job,
      account,
      master,
      async (token, snapshot, scopes) => {
        if (!canUpload(account.platform, scopes))
          throw new Error("Missing upload permission");
        const valid = await withLease(
          db,
          job,
          async (tx) =>
            (
              await tx
                .select({ id: t.id })
                .from(t)
                .innerJoin(
                  socialAccounts,
                  eq(socialAccounts.id, t.socialAccountId),
                )
                .where(
                  and(
                    match,
                    snapshot,
                    eq(
                      socialAccounts.status,
                      socialAccountStatusSchema.enum.active,
                    ),
                  ),
                )
            ).length,
        );
        if (!valid) throw new Error("Stale thumbnail job");
        await setYoutubeThumbnail(
          token,
          postId,
          bytes,
          coverId ? source.mimeType : "image/jpeg",
          signal,
        );
        await withLease(db, job, async (tx) => {
          await tx.update(t).set({ coverStatus: status.applied }).where(match);
          await settle(tx, job, jobState.succeeded);
        });
      },
    );
  } finally {
    source.close();
  }
}
