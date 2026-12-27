import {
  chargeR2,
  estimatedR2,
  r2Fresh,
  r2SampleFields,
  reservedNodeBytes,
  storageNodes,
  type Transaction,
} from "@tikhub/db";
import {
  ERROR_CODES,
  multipartWriteCost,
  r2Allocation,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import {
  createStorageRuntime,
  downloadUrlSeconds,
  invalidUpload,
  uploadCleanupBufferSeconds,
  uploadUrlSeconds,
} from "@tikhub/storage";
import { and, eq, sql } from "drizzle-orm";
import { webDb } from "./database";
import { getWebEnv } from "./env";
import { ApiFailure } from "./http";

type Node = typeof storageNodes.$inferSelect;

export { downloadUrlSeconds, uploadCleanupBufferSeconds, uploadUrlSeconds };

export const storageRuntime = createStorageRuntime({
  env: () => getWebEnv(),
});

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

export async function budget(
  node: Node,
  a: number,
  b: number,
  mode: "link" | "normal" | "finish" = "normal",
  fileId?: string,
  step?: string,
) {
  if (
    !(await webDb().transaction((tx) =>
      chargeR2(tx, node, a, b, mode, fileId, step),
    ))
  )
    throw new ApiFailure(
      ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
      "R2 operation budget unavailable",
    );
}

export function storageClient(node: Node) {
  return storageRuntime.storageClient(node);
}

export async function createPresignedPutUrl(
  node: Node,
  key: string,
  length: number,
  mimeType: string,
  expiresIn = uploadUrlSeconds,
) {
  return storageRuntime.createPresignedPutUrl(
    node,
    key,
    length,
    mimeType,
    expiresIn,
  );
}

export async function headObject(node: Node, key: string, fileId?: string) {
  await budget(node, 0, 1, "finish", fileId, `head:${key}`);
  return storageRuntime.headObject(node, key);
}

export async function createPresignedGetUrl(
  node: Node,
  key: string,
  downloadName?: string,
) {
  return (await createPresignedGetUrls(node, [key], downloadName))[0];
}

export async function createPresignedGetUrls(
  node: Node,
  keys: string[],
  downloadName?: string,
) {
  await budget(node, 0, keys.length, "link");
  return storageRuntime.createPresignedGetUrls(node, keys, downloadName);
}

export async function readSmallObject(
  node: Node,
  key: string,
  size: number,
  fileId?: string,
  objectSize = size,
) {
  if (!Number.isSafeInteger(size) || size <= 0 || size > objectSize)
    throw invalidUpload();
  await budget(node, 0, 1, "finish", fileId, `read:${key}`);
  return storageRuntime.readSmallObject(node, key, size, objectSize);
}

export async function tourStream(
  node: Node,
  key: string,
  start: number,
  end: number,
  signal: AbortSignal,
) {
  await budget(node, 0, 1);
  return storageRuntime.tourStream(node, key, start, end, signal);
}
