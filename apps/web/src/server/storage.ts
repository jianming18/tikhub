import {
  GetObjectCommand,
  HeadObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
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
  r2PutSeconds,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import {
  decryptSecret,
  r2ClientDefaults,
  r2Endpoint,
} from "@tikhub/shared/server";
import { and, eq, sql } from "drizzle-orm";
import { webDb } from "./database";
import { getWebEnv } from "./env";
import { ApiFailure, attachmentDisposition } from "./http";
import { invalidUpload } from "./media-thumbnail";

type Node = typeof storageNodes.$inferSelect;
export const uploadUrlSeconds = r2PutSeconds;
export const uploadCleanupBufferSeconds = 300;
export const downloadUrlSeconds = 5 * 60;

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
  if (node.status === storageNodeStatusSchema.enum.disabled) {
    throw new ApiFailure(
      ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
      "Storage node is disabled",
    );
  }
  const master = getWebEnv().ENCRYPTION_MASTER_KEY;
  return new S3Client({
    endpoint: r2Endpoint(node.accountId),
    ...r2ClientDefaults,
    requestChecksumCalculation: "WHEN_REQUIRED",
    credentials: {
      accessKeyId: decryptSecret(node.accessKeyEncrypted, master),
      secretAccessKey: decryptSecret(node.secretKeyEncrypted, master),
    },
  });
}

export async function createPresignedPutUrl(
  node: Node,
  key: string,
  length: number,
  mimeType: string,
  expiresIn = uploadUrlSeconds,
) {
  const client = storageClient(node);
  try {
    return await getSignedUrl(
      client,
      new PutObjectCommand({
        Bucket: node.bucket,
        Key: key,
        ContentLength: length,
        ContentType: mimeType,
        IfNoneMatch: "*",
      }),
      {
        expiresIn,
        signableHeaders: new Set([
          "content-type",
          "content-length",
          "if-none-match",
        ]),
      },
    );
  } finally {
    client.destroy();
  }
}

export async function headObject(node: Node, key: string, fileId?: string) {
  await budget(node, 0, 1, "finish", fileId, `head:${key}`);
  const client = storageClient(node);
  try {
    return await client.send(
      new HeadObjectCommand({ Bucket: node.bucket, Key: key }),
      { abortSignal: AbortSignal.timeout(10_000) },
    );
  } catch (error) {
    const status = (error as { $metadata?: { httpStatusCode?: number } })
      .$metadata?.httpStatusCode;
    if (status === 404) throw invalidUpload();
    throw new ApiFailure(
      ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
      "Storage node could not verify the object",
    );
  } finally {
    client.destroy();
  }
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
  const client = storageClient(node);
  try {
    return await Promise.all(
      keys.map((key) =>
        getSignedUrl(
          client,
          new GetObjectCommand({
            Bucket: node.bucket,
            Key: key,
            ResponseContentDisposition: downloadName
              ? attachmentDisposition(downloadName)
              : undefined,
          }),
          { expiresIn: downloadUrlSeconds },
        ),
      ),
    );
  } finally {
    client.destroy();
  }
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
  const client = storageClient(node);
  try {
    const { Body, ContentLength, ContentRange, $metadata } = await client.send(
      new GetObjectCommand({
        Bucket: node.bucket,
        Key: key,
        Range: `bytes=0-${size - 1}`,
      }),
      { abortSignal: AbortSignal.timeout(10_000) },
    );
    if (!Body) throw invalidUpload();
    const reader = Body.transformToWebStream().getReader();
    try {
      // A prefix must belong to the same complete object we inspected with HEAD.
      if (
        ContentLength !== size ||
        ((objectSize !== size ||
          ContentRange !== undefined ||
          $metadata?.httpStatusCode === 206) &&
          ContentRange !== `bytes 0-${size - 1}/${objectSize}`)
      )
        throw invalidUpload();
      const bytes = new Uint8Array(size);
      let offset = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) {
          if (offset !== size) throw invalidUpload();
          return bytes;
        }
        if (offset + value.length > size) throw invalidUpload();
        bytes.set(value, offset);
        offset += value.length;
      }
    } finally {
      await reader.cancel().catch(() => undefined);
    }
  } catch (error) {
    if (error instanceof ApiFailure) throw error;
    if (
      (error as { $metadata?: { httpStatusCode?: number } }).$metadata
        ?.httpStatusCode === 404
    )
      throw invalidUpload();
    throw new ApiFailure(
      ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
      "Storage node could not read the object",
    );
  } finally {
    client.destroy();
  }
}

export async function tourStream(
  node: Node,
  key: string,
  start: number,
  end: number,
  signal: AbortSignal,
) {
  await budget(node, 0, 1);
  const client = storageClient(node);
  try {
    const result = await client.send(
      new GetObjectCommand({
        Bucket: node.bucket,
        Key: key,
        Range: `bytes=${start}-${end}`,
      }),
      { abortSignal: signal },
    );
    if (
      !result.Body ||
      result.ContentLength !== end - start + 1 ||
      !result.ContentRange?.startsWith(`bytes ${start}-${end}/`)
    )
      throw invalidUpload();
    const reader = result.Body.transformToWebStream().getReader();
    return new ReadableStream<Uint8Array>({
      async pull(controller) {
        try {
          const next = await reader.read();
          if (next.done) {
            controller.close();
            client.destroy();
          } else controller.enqueue(next.value);
        } catch {
          client.destroy();
          controller.error(new Error("Asset read failed"));
        }
      },
      async cancel() {
        client.destroy();
        await reader.cancel().catch(() => undefined);
      },
    });
  } catch {
    client.destroy();
    throw new ApiFailure(
      ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
      "Asset unavailable",
    );
  }
}
