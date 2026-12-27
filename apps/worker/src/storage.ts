import {
  AbortMultipartUploadCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  ListMultipartUploadsCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  chargeR2,
  type Db,
  finishMediaCleanup,
  jobState,
  mediaFiles,
  recordMetricEvents,
  storageNodes,
} from "@tikhub/db";
import { mediaFileStatusSchema, unfinishedMultipart } from "@tikhub/shared";
import {
  decryptSecret,
  r2ClientDefaults,
  r2Endpoint,
} from "@tikhub/shared/server";
import { and, eq } from "drizzle-orm";
import { type Job, payloadId, settle, withLease } from "./queue.js";

type Node = typeof storageNodes.$inferSelect;
type File = typeof mediaFiles.$inferSelect;

export function clientFor(node: Node, master: string) {
  return new S3Client({
    endpoint: r2Endpoint(node.accountId),
    ...r2ClientDefaults,
    credentials: {
      accessKeyId: decryptSecret(node.accessKeyEncrypted, master),
      secretAccessKey: decryptSecret(node.secretKeyEncrypted, master),
    },
  });
}

export function videoSource(
  db: Db,
  node: Node,
  file: File,
  master: string,
  taskSignal: AbortSignal,
  prepaid = 0,
) {
  const size = Number(file.sizeBytes);
  if (!Number.isSafeInteger(size) || size <= 0)
    throw new Error("Invalid source size");
  const client = clientFor(node, master);
  return {
    size,
    mimeType: file.mimeType,
    async read(start: number, end: number, signal: AbortSignal) {
      if (
        !Number.isSafeInteger(start) ||
        !Number.isSafeInteger(end) ||
        start < 0 ||
        end < start ||
        end >= size
      )
        throw new Error("Invalid source range");
      if (prepaid > 0) prepaid--;
      else if (!(await db.transaction((tx) => chargeR2(tx, node, 0, 1))))
        throw new Error("R2 read budget unavailable");
      const result = await client.send(
        new GetObjectCommand({
          Bucket: node.bucket,
          Key: file.objectKey,
          Range: `bytes=${start}-${end}`,
        }),
        { abortSignal: AbortSignal.any([signal, taskSignal]) },
      );
      if (
        !result.Body ||
        result.ContentLength !== end - start + 1 ||
        result.ContentRange !== `bytes ${start}-${end}/${size}`
      ) {
        result.Body?.transformToWebStream()
          .cancel()
          .catch(() => undefined);
        throw new Error("Storage did not return the requested video range");
      }
      return result.Body.transformToWebStream();
    },
    close: () => client.destroy(),
  };
}

export async function cleanupObject(
  db: Db,
  job: Job,
  master: string,
  signal: AbortSignal,
) {
  const state = mediaFileStatusSchema.enum;
  const [row] = await db
    .select({ file: mediaFiles, node: storageNodes })
    .from(mediaFiles)
    .leftJoin(storageNodes, eq(storageNodes.id, mediaFiles.storageNodeId))
    .where(
      and(
        eq(mediaFiles.id, payloadId(job, "mediaFileId")),
        eq(mediaFiles.status, state.deleting),
      ),
    );
  if (row) {
    if (!row.node) throw new Error("Cleanup requires the original node");
    if (row.file.uploadLeaseUntil && row.file.uploadLeaseUntil > new Date())
      throw new Error("Upload still in progress");
    // Cleanup must remain possible when operators disable a node for normal traffic.
    const client = clientFor(row.node, master);
    try {
      let uploadId = row.file.multipartId;
      if (row.file.multipartStarted && !uploadId) {
        const node = row.node;
        if (
          !(await db.transaction((tx) =>
            chargeR2(tx, node, 1, 0, "finish", row.file.id),
          ))
        )
          throw new Error("Cannot verify unfinished upload");
        const page = await client.send(
          new ListMultipartUploadsCommand({
            Bucket: node.bucket,
            Prefix: row.file.objectKey,
            MaxUploads: 2,
          }),
          {
            abortSignal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
          },
        );
        uploadId = unfinishedMultipart(row.file.objectKey, page) ?? null;
      }
      if (uploadId) {
        try {
          await client.send(
            new AbortMultipartUploadCommand({
              Bucket: row.node.bucket,
              Key: row.file.objectKey,
              UploadId: uploadId,
            }),
            {
              abortSignal: AbortSignal.any([
                signal,
                AbortSignal.timeout(20000),
              ]),
            },
          );
        } catch (error) {
          if ((error as Error).name !== "NoSuchUpload") throw error;
        }
      }
      const keys = [row.file.thumbnailKey, row.file.objectKey];
      for (const key of keys) {
        if (!key) continue;
        try {
          await client.send(
            new DeleteObjectCommand({ Bucket: row.node.bucket, Key: key }),
            {
              abortSignal: AbortSignal.any([
                signal,
                AbortSignal.timeout(20_000),
              ]),
            },
          );
        } catch (error) {
          const s3Error = error as {
            name?: string;
            Code?: string;
            $metadata?: { httpStatusCode?: number };
          };
          if (
            s3Error?.name === "NoSuchKey" ||
            s3Error?.Code === "NoSuchKey" ||
            s3Error?.$metadata?.httpStatusCode === 404
          ) {
            continue;
          }
          throw error;
        }
      }
    } finally {
      client.destroy();
    }
  }
  await withLease(db, job, async (tx) => {
    if (row) {
      await finishMediaCleanup(tx, row.file.id);
      await recordMetricEvents(tx, [
        {
          metric: "cleanup_result",
          eventKey: `${job.id}:${job.attempts}`,
          dimensionKey: row.file.id,
          value: 0n,
        },
      ]);
    }
    await settle(tx, job, jobState.succeeded);
  });
}
