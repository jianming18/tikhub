import {
  ApiFailure,
  ERROR_CODES,
  mediaFileStatusSchema,
  multipartWriteCost,
  r2Allocation,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import { and, eq, isNull, sql } from "drizzle-orm";
import { type Db, getDb } from "./client.js";
import { missingResource } from "./governance-collections.js";
import type { Transaction } from "./queue.js";
import { chargeR2, estimatedR2, r2Fresh, r2SampleFields } from "./r2.js";
import { mediaFiles, storageNodes } from "./schema/index.js";
import { reservedNodeBytes } from "./storage-accounting.js";

type Node = typeof storageNodes.$inferSelect;
const state = mediaFileStatusSchema.enum;

export function allocationUsage(
  node: Pick<
    Node,
    keyof typeof r2SampleFields | "status" | "capacityLimitBytes" | "usedBytes"
  >,
  a: number,
  b: number,
  reserved: string,
) {
  return {
    status: node.status,
    fresh: r2Fresh(node),
    periodStart: node.periodStart.toISOString(),
    periodEnd: node.periodEnd.toISOString(),
    classA: a,
    classB: b,
    capacityLimitBytes: Number(node.capacityLimitBytes),
    usedBytes: Number(node.usedBytes),
    objectBytes: node.objectBytes === null ? null : Number(node.objectBytes),
    reservedBytes: Number(reserved),
  };
}

export async function selectStorageNodeForUpload(
  fileSizeBytes: number | bigint,
  tx: Transaction,
  objects = 1,
  multipartParts = 0,
) {
  const bytes = BigInt(fileSizeBytes);
  const active = eq(storageNodes.status, storageNodeStatusSchema.enum.active);
  const requiredA = multipartParts
    ? multipartWriteCost(multipartParts)
    : objects;
  const requiredB = objects * 2;
  const n = storageNodes;
  const usage = (reader: Transaction) => ({
    a: estimatedR2("a"),
    b: estimatedR2("b"),
    pending: sql<string>`(${reservedNodeBytes(reader)})`,
  });
  // Only the chosen row needs credentials. Rotation reads the minimum scheduling fields.
  const snapshot = () =>
    tx
      .select({
        node: {
          id: n.id,
          status: n.status,
          ...r2SampleFields,
          usedBytes: n.usedBytes,
          capacityLimitBytes: n.capacityLimitBytes,
          lastSelectedAt: n.lastSelectedAt,
        },
        ...usage(tx),
      })
      .from(n)
      .where(active);
  const eligible = ({
    node,
    a,
    b,
    pending,
  }: Awaited<ReturnType<typeof snapshot>>[number]) => {
    return r2Allocation(
      allocationUsage(node, a, b, pending),
      Number(bytes),
      requiredA,
      requiredB,
    ).writeAvailable;
  };
  const rows = await snapshot();
  if (!rows.length)
    throw new ApiFailure(
      ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
      "No storage node is available",
    );
  const rotation = rows
    .filter(eligible)
    .sort(
      (l, r) =>
        (l.node.lastSelectedAt?.getTime() ?? 0) -
          (r.node.lastSelectedAt?.getTime() ?? 0) ||
        l.node.id.localeCompare(r.node.id),
    );
  // A rejected candidate rolls back to its savepoint, releasing its lock before trying the next.
  const retry = Symbol("reservation changed");
  // Skip contention before waiting. A second pass handles the all-busy case without reporting a false quota error.
  const attempts = rotation.map(({ node }) => ({
    id: node.id,
    skipLocked: rotation.length > 1,
  }));
  for (const { id, skipLocked } of attempts) {
    try {
      return await tx.transaction(async (inner) => {
        const [locked] = await inner
          .select()
          .from(n)
          .where(and(active, eq(n.id, id)))
          .for("no key update", skipLocked ? { skipLocked: true } : {});
        if (!locked) {
          if (skipLocked) attempts.push({ id, skipLocked: false });
          throw retry;
        }
        // This statement starts after the row lock and sees the previous holder's committed reservations.
        const [totals] = await inner
          .select(usage(inner))
          .from(n)
          .where(eq(n.id, id));
        if (!totals || !eligible({ ...totals, node: locked })) throw retry;
        // Multipart PUTs and confirmation reads are held by file and charged on use.
        if (
          !multipartParts &&
          !(await chargeR2(inner, locked, objects, 0, "link"))
        )
          throw retry;
        await inner
          .update(storageNodes)
          .set({ lastSelectedAt: sql`clock_timestamp()` })
          .where(eq(storageNodes.id, id));
        return locked;
      });
    } catch (error) {
      if (error !== retry) throw error;
    }
  }
  throw new ApiFailure(
    ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
    "All storage nodes lack space or are unavailable",
  );
}

export async function lockCover(
  tx: Transaction,
  owner: string,
  video: string,
  cover?: string,
) {
  if (!cover) return;
  const [row] = await tx
    .select({ id: mediaFiles.id })
    .from(mediaFiles)
    .where(
      and(
        eq(mediaFiles.id, cover),
        eq(mediaFiles.userId, owner),
        eq(mediaFiles.coverForId, video),
        eq(mediaFiles.status, state.ready),
      ),
    )
    .for("share");
  if (!row)
    throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Cover or video not found");
}

export async function ownedMediaForUpdate(
  tx: Transaction,
  owner: string,
  id: string,
) {
  const [row] = await tx
    .select()
    .from(mediaFiles)
    .where(
      and(
        eq(mediaFiles.userId, owner),
        isNull(mediaFiles.coverForId),
        eq(mediaFiles.id, id),
      ),
    )
    .for("update");
  if (!row)
    throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Video file was not found");
  return row;
}

export async function assertMediaOwner(
  owner: string,
  id: string,
  db: Pick<Db, "select"> = getDb(),
) {
  const [file] = await db
    .select({ id: mediaFiles.id })
    .from(mediaFiles)
    .where(
      and(
        eq(mediaFiles.userId, owner),
        isNull(mediaFiles.coverForId),
        eq(mediaFiles.id, id),
      ),
    );
  if (!file) throw missingResource();
}
