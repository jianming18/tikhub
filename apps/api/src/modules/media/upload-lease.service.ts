import { randomUUID } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { Injectable } from "@nestjs/common";
import {
  mediaFiles as files,
  lockUser,
  storageNodes,
  type Transaction,
} from "@tikhub/db";
import {
  ApiFailure,
  ERROR_CODES,
  mediaFileStatusSchema,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import { and, eq, isNotNull, isNull } from "drizzle-orm";
import { DatabaseService } from "../../common/database.service.js";

const state = mediaFileStatusSchema.enum;
type FileRow = typeof files.$inferSelect;
type Node = typeof storageNodes.$inferSelect;
type Lease = { file: FileRow; node: Node; token: string };
const changed = () =>
  new ApiFailure(ERROR_CODES.INVALID_STATE_TRANSITION, "Inactive upload");
const unavailable = () =>
  new ApiFailure(
    ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
    "Upload is busy or storage changed",
  );

@Injectable()
export class UploadLeaseService {
  constructor(private readonly database: DatabaseService) {}

  // Claim before network I/O. Only a live lease on this owner's original file can commit the response.
  async beginUpload(
    owner: string,
    id: string,
    kind: "multipart" | "video" | "cover",
    validate?: (row: FileRow) => void,
  ) {
    // Wait only on a concurrent confirmation. Release the database locks before each bounded wait.
    for (let attempt = 0; ; attempt++) {
      const result = await this.database.getDb().transaction(async (tx) => {
        await lockUser(tx, owner);
        const [file] = await tx
          .select()
          .from(files)
          .where(
            and(
              eq(files.id, id),
              eq(files.userId, owner),
              kind === "cover"
                ? isNotNull(files.coverForId)
                : isNull(files.coverForId),
            ),
          )
          .for("update");
        if (!file)
          throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Upload not found");
        if (kind !== "multipart" && file.status === state.ready)
          return { ready: file } as const;
        if (
          file.status !== state.pending_upload ||
          !file.expiresAt ||
          file.expiresAt <= new Date() ||
          (kind === "multipart" && !file.uploadFingerprint)
        )
          throw changed();
        if (
          file.uploadLease &&
          file.uploadLeaseUntil &&
          file.uploadLeaseUntil > new Date()
        ) {
          if (kind === "multipart" || attempt >= 8) throw unavailable();
          return null;
        }
        const [node] = await tx
          .select()
          .from(storageNodes)
          .where(eq(storageNodes.id, file.storageNodeId ?? ""));
        if (!node || node.status === storageNodeStatusSchema.enum.disabled)
          throw unavailable();
        validate?.(file);
        const token = randomUUID();
        await tx
          .update(files)
          .set({
            uploadLease: token,
            uploadLeaseUntil: new Date(Date.now() + 300000),
            multipartStarted: kind === "multipart" ? true : undefined,
          })
          .where(eq(files.id, id));
        return { lease: { file, node, token } } as const;
      });
      if (result) return result;
      await delay(Math.min(25 * 2 ** attempt, 1000));
    }
  }

  async commitUpload<T>(
    owner: string,
    lease: Lease,
    apply: (tx: Transaction, tierId: string | null) => Promise<T>,
  ) {
    const { file, node, token } = lease;
    return this.database.getDb().transaction(async (tx) => {
      const user = await lockUser(tx, owner);
      const [current] = await tx
        .select()
        .from(files)
        .where(
          and(
            eq(files.id, file.id),
            eq(files.userId, owner),
            eq(files.uploadLease, token),
            eq(files.status, state.pending_upload),
          ),
        )
        .for("update");
      if (
        !current ||
        current.storageNodeId !== node.id ||
        !current.expiresAt ||
        current.expiresAt <= new Date() ||
        !current.uploadLeaseUntil ||
        current.uploadLeaseUntil <= new Date()
      )
        throw changed();
      const [source] = await tx
        .select({ version: storageNodes.configVersion })
        .from(storageNodes)
        .where(eq(storageNodes.id, node.id))
        .for("no key update");
      if (source?.version !== node.configVersion) throw unavailable();
      const value = await apply(tx, user.tierId);
      await tx
        .update(files)
        .set({ uploadLease: null, uploadLeaseUntil: null })
        .where(eq(files.id, file.id));
      return value;
    });
  }

  // Leave a cleanup buffer for a remote create or completion whose acknowledgement was lost.
  async releaseUpload({ file, token }: Lease) {
    await this.database
      .getDb()
      .update(files)
      .set({
        uploadLease: null,
        uploadLeaseUntil: file.uploadFingerprint
          ? new Date(Date.now() + 120000)
          : null,
      })
      .where(
        and(
          eq(files.id, file.id),
          eq(files.uploadLease, token),
          eq(files.status, state.pending_upload),
        ),
      );
  }
}
