import { Injectable } from "@nestjs/common";
import {
  auditDelegation,
  mediaFiles,
  resourceOwner,
  type storageNodes,
} from "@tikhub/db";
import {
  ApiFailure,
  ERROR_CODES,
  multipartPartSize,
  unfinishedMultipart,
} from "@tikhub/shared";
import {
  invalidUpload,
  type StorageClient,
  uploadUrlSeconds,
} from "@tikhub/storage";
import { eq } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";
import { StorageService } from "./storage.service.js";
import { UploadLeaseService } from "./upload-lease.service.js";

type FileRow = typeof mediaFiles.$inferSelect;
type Node = typeof storageNodes.$inferSelect;
const unavailable = () =>
  new ApiFailure(
    ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
    "Multipart storage is unavailable",
  );

@Injectable()
export class MultipartService {
  constructor(
    private readonly database: DatabaseService,
    private readonly storage: StorageService,
    private readonly leases: UploadLeaseService,
  ) {}

  private async withClient<T>(
    node: Node,
    run: (client: StorageClient) => Promise<T>,
  ) {
    try {
      return await this.storage.withClient(node, run);
    } catch (error) {
      if (error instanceof ApiFailure) throw error;
      throw unavailable();
    }
  }

  private length(bytes: number, part: number) {
    const size = multipartPartSize(bytes);
    if (!Number.isInteger(part) || part < 1 || part > Math.ceil(bytes / size))
      throw invalidUpload();
    return Math.min(size, bytes - (part - 1) * size);
  }

  // The bucket is authoritative for both resume and completion. Never trust browser ETags.
  private async list(
    client: StorageClient,
    node: Node,
    file: FileRow,
    UploadId: string,
    final = false,
  ) {
    const parts: { PartNumber: number; ETag: string }[] = [];
    const bytes = Number(file.sizeBytes);
    let marker: string | undefined;
    do {
      await this.storage.budget(
        node,
        1,
        0,
        final ? "finish" : "normal",
        file.id,
        final ? `list:${marker ?? "0"}` : undefined,
      );
      const page = await this.storage.listParts(
        client,
        node,
        file.objectKey,
        UploadId,
        marker,
      );
      for (const { PartNumber, ETag, Size } of page.Parts ?? []) {
        if (
          !PartNumber ||
          !ETag ||
          PartNumber <= (parts.at(-1)?.PartNumber ?? 0) ||
          Size !== this.length(bytes, PartNumber)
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

  async multipartStep(actor: string, id: string, part?: number) {
    const owner = await resourceOwner(
      actor,
      mediaFiles,
      id,
      this.database.getDb(),
    );
    const { lease } = await this.leases.beginUpload(
      owner,
      id,
      "multipart",
      (row) => {
        if (part !== undefined) this.length(Number(row.sizeBytes), part);
      },
    );
    if (!lease) throw invalidUpload();
    const { file, node } = lease;
    try {
      const bytes = Number(file.sizeBytes);
      const ContentLength =
        part === undefined ? undefined : this.length(bytes, part);
      let UploadId = file.multipartId;
      const result = await this.withClient(node, async (client) => {
        if (!UploadId && file.multipartStarted) {
          await this.storage.budget(node, 1, 0, "normal", id);
          const page = await this.storage.listMultipartUploads(
            client,
            node,
            file.objectKey,
          );
          UploadId = unfinishedMultipart(file.objectKey, page) ?? null;
        }
        if (!UploadId) {
          await this.storage.budget(node, 1, 0, "normal", file.id, "create");
          const created = await this.storage.createMultipartUpload(
            client,
            node,
            file.objectKey,
            file.mimeType,
          );
          if (!created.UploadId) throw unavailable();
          UploadId = created.UploadId;
          if (part === undefined) return { uploaded: [] };
        }
        if (part !== undefined) {
          await this.storage.budget(
            node,
            1,
            0,
            "link",
            file.id,
            `part:${part}`,
          );
          const url = await this.storage.signUploadPart(
            client,
            node,
            file.objectKey,
            UploadId,
            part,
            ContentLength,
            uploadUrlSeconds,
          );
          return { url };
        }
        try {
          return {
            uploaded: (await this.list(client, node, file, UploadId)).map(
              (p) => p.PartNumber,
            ),
          };
        } catch (error) {
          if ((error as Error).name !== "NoSuchUpload") throw error;
          // An earlier CompleteMultipartUpload may have succeeded before the database commit.
          await this.storage.headObject(node, file.objectKey, file.id);
          return {
            uploaded: Array.from(
              { length: Math.ceil(bytes / multipartPartSize(bytes)) },
              (_, i) => i + 1,
            ),
          };
        }
      });
      return await this.leases.commitUpload(owner, lease, async (tx) => {
        await auditDelegation(tx, actor, owner, "upload_media", "media", id);
        if (!file.multipartId && UploadId)
          await tx
            .update(mediaFiles)
            .set({ multipartId: UploadId })
            .where(eq(mediaFiles.id, id));
        return result;
      });
    } catch (error) {
      await this.leases.releaseUpload(lease);
      throw error;
    }
  }

  assembleVideo(node: Node, file: FileRow) {
    return this.withClient(node, async (client) => {
      const UploadId = file.multipartId;
      if (!UploadId) throw invalidUpload();
      try {
        const Parts = await this.list(client, node, file, UploadId, true);
        const bytes = Number(file.sizeBytes);
        if (Parts.length !== Math.ceil(bytes / multipartPartSize(bytes)))
          throw invalidUpload();
        await this.storage.budget(node, 1, 0, "finish", file.id, "complete");
        await this.storage.completeMultipartUpload(
          client,
          node,
          file.objectKey,
          UploadId,
          Parts,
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
}
