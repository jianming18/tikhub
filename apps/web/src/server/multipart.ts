import {
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  ListMultipartUploadsCommand,
  ListPartsCommand,
  type S3Client,
  UploadPartCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { mediaFiles, type storageNodes } from "@tikhub/db";
import {
  ERROR_CODES,
  multipartPartSize,
  unfinishedMultipart,
} from "@tikhub/shared";
import { eq } from "drizzle-orm";
import { ApiFailure } from "./http";
import { invalidUpload } from "./media-thumbnail";
import { auditDelegation, resourceOwner } from "./resource-owner";
import { budget, headObject, storageClient, uploadUrlSeconds } from "./storage";
import { beginUpload, commitUpload, releaseUpload } from "./upload-lease";

type FileRow = typeof mediaFiles.$inferSelect;
type Node = typeof storageNodes.$inferSelect;
const unavailable = () =>
  new ApiFailure(
    ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
    "Multipart storage is unavailable",
  );

async function withClient<T>(
  node: Node,
  run: (client: S3Client) => Promise<T>,
) {
  const client = storageClient(node);
  try {
    return await run(client);
  } catch (error) {
    if (error instanceof ApiFailure) throw error;
    throw unavailable();
  } finally {
    client.destroy();
  }
}

function length(bytes: number, part: number) {
  const size = multipartPartSize(bytes);
  if (!Number.isInteger(part) || part < 1 || part > Math.ceil(bytes / size))
    throw invalidUpload();
  return Math.min(size, bytes - (part - 1) * size);
}

// The bucket is authoritative for both resume and completion. Never trust browser ETags.
async function list(
  client: S3Client,
  node: Node,
  file: FileRow,
  UploadId: string,
  final = false,
) {
  const parts: { PartNumber: number; ETag: string }[] = [];
  const bytes = Number(file.sizeBytes);
  let marker: string | undefined;
  do {
    await budget(
      node,
      1,
      0,
      final ? "finish" : "normal",
      file.id,
      final ? `list:${marker ?? "0"}` : undefined,
    );
    const page = await client.send(
      new ListPartsCommand({
        Bucket: node.bucket,
        Key: file.objectKey,
        UploadId,
        PartNumberMarker: marker,
      }),
      { abortSignal: AbortSignal.timeout(10000) },
    );
    for (const { PartNumber, ETag, Size } of page.Parts ?? []) {
      if (
        !PartNumber ||
        !ETag ||
        PartNumber <= (parts.at(-1)?.PartNumber ?? 0) ||
        Size !== length(bytes, PartNumber)
      )
        throw invalidUpload();
      parts.push({ PartNumber, ETag });
    }
    if (!page.IsTruncated) break;
    if (
      !page.NextPartNumberMarker ||
      Number(page.NextPartNumberMarker) <= Number(marker ?? 0) ||
      !page.Parts?.length
    )
      throw unavailable();
    marker = page.NextPartNumberMarker;
  } while (marker);
  return parts;
}

export async function multipartStep(actor: string, id: string, part?: number) {
  const owner = await resourceOwner(actor, mediaFiles, id);
  const { lease } = await beginUpload(owner, id, "multipart", (row) => {
    if (part !== undefined) length(Number(row.sizeBytes), part);
  });
  if (!lease) throw invalidUpload();
  const { file, node } = lease;
  try {
    const bytes = Number(file.sizeBytes);
    const ContentLength = part === undefined ? undefined : length(bytes, part);
    let UploadId = file.multipartId;
    const result = await withClient(node, async (client) => {
      const object = { Bucket: node.bucket, Key: file.objectKey };
      if (!UploadId && file.multipartStarted) {
        await budget(node, 1, 0, "normal", id);
        const page = await client.send(
          new ListMultipartUploadsCommand({
            Bucket: node.bucket,
            Prefix: file.objectKey,
            MaxUploads: 2,
          }),
          { abortSignal: AbortSignal.timeout(10000) },
        );
        UploadId = unfinishedMultipart(file.objectKey, page) ?? null;
      }
      if (!UploadId) {
        await budget(node, 1, 0, "normal", file.id, "create");
        const created = await client.send(
          new CreateMultipartUploadCommand({
            ...object,
            ContentType: file.mimeType,
          }),
          { abortSignal: AbortSignal.timeout(10000) },
        );
        if (!created.UploadId) throw unavailable();
        UploadId = created.UploadId;
        if (part === undefined) return { uploaded: [] };
      }
      if (part !== undefined) {
        await budget(node, 1, 0, "link", file.id, `part:${part}`);
        const url = await getSignedUrl(
          client,
          new UploadPartCommand({
            ...object,
            UploadId,
            PartNumber: part,
            ContentLength,
          }),
          {
            expiresIn: uploadUrlSeconds,
            signableHeaders: new Set(["content-length"]),
          },
        );
        return { url };
      }
      try {
        return {
          uploaded: (await list(client, node, file, UploadId)).map(
            (p) => p.PartNumber,
          ),
        };
      } catch (error) {
        if ((error as Error).name !== "NoSuchUpload") throw error;
        // An earlier CompleteMultipartUpload may have succeeded before the database commit.
        await headObject(node, file.objectKey, file.id);
        return {
          uploaded: Array.from(
            { length: Math.ceil(bytes / multipartPartSize(bytes)) },
            (_, i) => i + 1,
          ),
        };
      }
    });
    return await commitUpload(owner, lease, async (tx) => {
      await auditDelegation(tx, actor, owner, "upload_media", "media", id);
      if (!file.multipartId && UploadId)
        await tx
          .update(mediaFiles)
          .set({ multipartId: UploadId })
          .where(eq(mediaFiles.id, id));
      return result;
    });
  } catch (error) {
    await releaseUpload(lease);
    throw error;
  }
}

export function assembleVideo(node: Node, file: FileRow) {
  return withClient(node, async (client) => {
    const UploadId = file.multipartId;
    if (!UploadId) throw invalidUpload();
    try {
      const Parts = await list(client, node, file, UploadId, true);
      const bytes = Number(file.sizeBytes);
      if (Parts.length !== Math.ceil(bytes / multipartPartSize(bytes)))
        throw invalidUpload();
      await budget(node, 1, 0, "finish", file.id, "complete");
      await client.send(
        new CompleteMultipartUploadCommand({
          Bucket: node.bucket,
          Key: file.objectKey,
          UploadId,
          MultipartUpload: { Parts },
          IfNoneMatch: "*",
        }),
        { abortSignal: AbortSignal.timeout(60000) },
      );
    } catch (error) {
      // The caller verifies the final object even if the storage acknowledgement was lost.
      if (
        (error as Error).name !== "NoSuchUpload" &&
        (error as Error).name !== "PreconditionFailed"
      )
        throw error;
    }
  });
}
