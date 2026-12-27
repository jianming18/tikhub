import { DeleteObjectCommand } from "@aws-sdk/client-s3";
import { type Db, storageNodes, tourAssets } from "@tikhub/db";
import type { createLogger } from "@tikhub/shared/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import { clientFor } from "./storage.js";

export async function sweepTourAssets(
  db: Db,
  master: string,
  logger: ReturnType<typeof createLogger>,
) {
  // Claim expired uploads before S3 I/O. A retired asset cannot be attached to a later revision.
  const due = await db.transaction(async (tx) => {
    const rows = await tx
      .select({ asset: tourAssets, node: storageNodes })
      .from(tourAssets)
      .innerJoin(storageNodes, eq(tourAssets.storageNodeId, storageNodes.id))
      .where(sql`${tourAssets.expiresAt} <= now()`)
      .orderBy(tourAssets.expiresAt)
      .limit(5)
      .for("update", { of: tourAssets, skipLocked: true });
    if (rows.length)
      await tx
        .update(tourAssets)
        .set({ retired: true, expiresAt: sql`now()+interval '10 minutes'` })
        .where(
          inArray(
            tourAssets.id,
            rows.map((r) => r.asset.id),
          ),
        );
    return rows;
  });
  for (const { asset, node } of due) {
    try {
      const client = clientFor(node, master);
      try {
        await client.send(
          new DeleteObjectCommand({
            Bucket: node.bucket,
            Key: `tour/${asset.id}`,
          }),
          { abortSignal: AbortSignal.timeout(10000) },
        );
      } finally {
        client.destroy();
      }
      await db.transaction(async (tx) => {
        // Serialize with recalibration. A duplicate deletion must never release space twice.
        await tx
          .select({ id: storageNodes.id })
          .from(storageNodes)
          .where(eq(storageNodes.id, node.id))
          .for("no key update");
        const removed = await tx
          .delete(tourAssets)
          .where(and(eq(tourAssets.id, asset.id), eq(tourAssets.retired, true)))
          .returning({ id: tourAssets.id });
        if (removed.length)
          await tx
            .update(storageNodes)
            .set({
              usedBytes: sql`greatest(0,${storageNodes.usedBytes}-${asset.sizeBytes})`,
            })
            .where(eq(storageNodes.id, node.id));
      });
    } catch {
      logger.warn({ assetId: asset.id }, "Public tour cleanup will retry");
    }
  }
}
