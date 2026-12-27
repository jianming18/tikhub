import { randomUUID } from "node:crypto";
import { tourAssets as assets, storageNodes, systemSettings } from "@tikhub/db";
import {
  ERROR_CODES,
  emptyTour,
  type Tour,
  type TourUpload,
  tourAssets,
  tourSchema,
  tourVideoType,
  visibleTour,
} from "@tikhub/shared";
import { and, eq, inArray, sql } from "drizzle-orm";
import { cache } from "react";
import { mockEnabled } from "@/lib/config";
import { tourAuditChanges, writeAdminAudit } from "./admin/audit";
import { webDb } from "./database";
import { ApiFailure } from "./http";
import { webLogger } from "./log";
import { invalidUpload } from "./media-thumbnail";
import {
  createPresignedPutUrl,
  headObject,
  readSmallObject,
  selectStorageNodeForUpload,
} from "./storage";

const key = "public_tour";
export async function getTour(): Promise<Tour> {
  if (mockEnabled) return (await import("@/mocks/tour")).getMockTour();
  const [row] = await webDb()
    .select()
    .from(systemSettings)
    .where(eq(systemSettings.key, key));
  return row ? tourSchema.parse(row.valueJson) : emptyTour();
}
export const publicTour = cache(async () => {
  try {
    return visibleTour(await getTour());
  } catch {
    webLogger.warn("Public preview unavailable");
    return { screens: [], video: undefined };
  }
});

export async function reserveTourFile(input: TourUpload) {
  const id = randomUUID();
  return webDb().transaction(async (tx) => {
    const node = await selectStorageNodeForUpload(input.size, tx);
    const url = await createPresignedPutUrl(
      node,
      `tour/${id}`,
      input.size,
      input.mime,
    );
    // Site reservations count against the node until deletion, never against a user's library.
    await tx.insert(assets).values({
      id,
      storageNodeId: node.id,
      mime: input.mime,
      sizeBytes: BigInt(input.size),
      expiresAt: sql`now()+interval '24 hours'`,
    });
    await tx
      .update(storageNodes)
      .set({ usedBytes: sql`${storageNodes.usedBytes}+${input.size}` })
      .where(eq(storageNodes.id, node.id));
    return { id, url };
  });
}

export function checkTourBytes(mime: string, bytes: Uint8Array) {
  const prefix = Buffer.from(bytes.subarray(0, 16)).toString("latin1");
  if (mime === tourVideoType && prefix.slice(4, 8) === "ftyp") return;
  if (mime === "image/jpeg" && prefix.startsWith("\xff\xd8\xff")) return;
  if (mime === "image/png" && prefix.startsWith("\x89PNG\r\n\x1a\n")) return;
  if (
    mime === "image/webp" &&
    prefix.startsWith("RIFF") &&
    prefix.slice(8, 12) === "WEBP"
  )
    return;
  throw invalidUpload();
}
export function tourConflict(): never {
  throw new ApiFailure(
    ERROR_CODES.SITE_SETTINGS_CONFLICT,
    "Site preview changed",
  );
}
export async function saveTour(input: Tour, actor: string) {
  const refs = tourAssets(input);
  const ids = [...refs.keys()];
  const rows = ids.length
    ? await webDb()
        .select({ asset: assets, node: storageNodes })
        .from(assets)
        .innerJoin(storageNodes, eq(assets.storageNodeId, storageNodes.id))
        .where(and(inArray(assets.id, ids), eq(assets.retired, false)))
    : [];
  if (rows.length !== ids.length) throw invalidUpload();
  // Verify new write-once objects before locking the configuration.
  for (const { asset, node } of rows) {
    if (!refs.get(asset.id)?.includes(asset.mime)) throw invalidUpload();
    if (!asset.expiresAt) continue;
    const objectKey = `tour/${asset.id}`;
    const size = Number(asset.sizeBytes);
    const head = await headObject(node, objectKey);
    if (head.ContentLength !== size || head.ContentType !== asset.mime)
      throw invalidUpload();
    const bytes = await readSmallObject(
      node,
      objectKey,
      Math.min(size, 32),
      undefined,
      size,
    );
    checkTourBytes(asset.mime, bytes);
  }
  return webDb().transaction(async (tx) => {
    await tx
      .insert(systemSettings)
      .values({ key, valueJson: emptyTour() })
      .onConflictDoNothing();
    const [row] = await tx
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, key))
      .for("update");
    const previous = tourSchema.parse(row.valueJson);
    if (previous.version !== input.version) tourConflict();
    if (ids.length) {
      const retained = await tx
        .update(assets)
        .set({ expiresAt: null })
        .where(
          and(
            inArray(assets.id, ids),
            eq(assets.retired, false),
            sql`(${assets.expiresAt} is null or ${assets.expiresAt}>now())`,
          ),
        )
        .returning({ id: assets.id });
      if (retained.length !== ids.length) throw invalidUpload();
    }
    const removed = [...tourAssets(previous).keys()].filter(
      (id) => !refs.has(id),
    );
    // Keep retired keys past the presigned PUT lifetime so they cannot be recreated after cleanup.
    if (removed.length)
      await tx
        .update(assets)
        .set({ retired: true, expiresAt: sql`now()+interval '20 minutes'` })
        .where(inArray(assets.id, removed));
    const saved = { ...input, version: previous.version + 1 };
    await tx
      .update(systemSettings)
      .set({ valueJson: saved, updatedBy: actor, updatedAt: new Date() })
      .where(eq(systemSettings.key, key));
    await writeAdminAudit(
      tx,
      actor,
      "update_site_settings",
      "setting",
      key,
      tourAuditChanges(previous, saved),
    );
    return saved;
  });
}
