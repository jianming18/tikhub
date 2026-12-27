import {
  CompleteMultipartUploadCommand,
  CreateMultipartUploadCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListMultipartUploadsCommand,
  ListPartsCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  type Db,
  jobs,
  mediaFiles,
  quotaTiers,
  r2UploadHolds,
  storageNodes,
  users,
} from "@tikhub/db";
import { ERROR_CODES, multipartThreshold } from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import * as database from "./database";
import * as env from "./env";
import { completeMedia, deleteMedia, reserveMedia } from "./media";
import { multipartStep } from "./multipart";

const size = multipartThreshold;
const master = "ab".repeat(32);
const input = {
  originalFilename: "movie.mp4",
  sizeBytes: size,
  mimeType: "video/mp4" as const,
  uploadFingerprint: "d".repeat(64),
};
async function fixture(
  db: Db,
  run: (owner: string, id: string) => Promise<void>,
) {
  const owner = crypto.randomUUID();
  vi.spyOn(database, "webDb").mockReturnValue(db);
  vi.spyOn(env, "getWebEnv").mockReturnValue({
    ENCRYPTION_MASTER_KEY: master,
  } as ReturnType<typeof env.getWebEnv>);
  try {
    await db.insert(quotaTiers).values({
      id: owner,
      name: owner,
      maxAccounts: 1,
      maxDailyPublishes: 1,
      maxStorageBytes: BigInt(size * 2),
      maxFileSizeBytes: BigInt(size),
    });
    await db.insert(users).values({
      id: `${owner}other`,
      tierId: owner,
      name: "Other",
      email: `${owner}other@example.test`,
    });
    await db.insert(users).values({
      id: owner,
      tierId: owner,
      name: "Fixture",
      email: `${owner}@example.test`,
    });
    await db
      .update(storageNodes)
      .set({
        capacityLimitBytes: BigInt(size * 2),
        accessKeyEncrypted: encryptSecret("fake", master),
        secretKeyEncrypted: encryptSecret("fake", master),
      })
      .where(eq(storageNodes.id, "A"));
    const { mediaFileId: id } = await reserveMedia(owner, input);
    await run(owner, id);
  } finally {
    vi.restoreAllMocks();
    await db.delete(users).where(eq(users.id, `${owner}other`));
    await db.delete(users).where(eq(users.id, owner));
    await db.delete(quotaTiers).where(eq(quotaTiers.id, owner));
  }
}
const sender: {
  send: (command: Parameters<S3Client["send"]>[0]) => Promise<unknown>;
} = S3Client.prototype;
const parts = [1, 2].map((PartNumber) => ({
  PartNumber,
  Size: size / 2,
  ETag: `part-${PartNumber}`,
}));
function objectResponse(cmd: Parameters<S3Client["send"]>[0]) {
  if (cmd instanceof HeadObjectCommand)
    return { ContentLength: size, ContentType: input.mimeType };
  if (cmd instanceof GetObjectCommand) {
    const prefix = Buffer.alloc(4096);
    prefix.writeUInt32BE(16);
    prefix.write("ftypisom", 4);
    return {
      ContentLength: prefix.length,
      ContentRange: `bytes 0-${prefix.length - 1}/${size}`,
      Body: { transformToWebStream: () => new Blob([prefix]).stream() },
    };
  }
  throw new Error("Unexpected S3 call");
}
export function multipartCases(db: Db) {
  it("resumes the original upload and confirms exactly once after a lost multipart acknowledgement", () =>
    fixture(db, async (owner, id) => {
      let completed = false;
      const send = vi.spyOn(sender, "send").mockImplementation(async (cmd) => {
        if (cmd instanceof CreateMultipartUploadCommand)
          return { UploadId: "upload" };
        if (cmd instanceof ListPartsCommand) {
          if (completed)
            throw Object.assign(new Error(), { name: "NoSuchUpload" });
          return { Parts: parts, IsTruncated: false };
        }
        if (cmd instanceof CompleteMultipartUploadCommand) {
          completed = true;
          throw new Error("lost acknowledgement");
        }
        return objectResponse(cmd);
      });
      await expect(multipartStep(`${owner}other`, id)).rejects.toMatchObject({
        code: ERROR_CODES.NOT_FOUND,
      });
      expect(await multipartStep(owner, id)).toEqual({ uploaded: [] });
      expect((await reserveMedia(owner, input)).mediaFileId).toBe(id);
      expect(await multipartStep(owner, id)).toEqual({ uploaded: [1, 2] });
      await expect(multipartStep(owner, id, 3)).rejects.toThrow();
      for (const part of [1, 2])
        expect((await multipartStep(owner, id, part)).url).toContain(
          `partNumber=${part}`,
        );
      await expect(completeMedia(owner, id)).rejects.toMatchObject({
        code: ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
      });
      const ready = await completeMedia(owner, id);
      const count = send.mock.calls.length;
      expect((await completeMedia(owner, id)).id).toBe(ready.id);
      expect(send).toHaveBeenCalledTimes(count);
      expect(await db.select().from(r2UploadHolds)).toHaveLength(0);
      expect(
        await db
          .select({ used: storageNodes.usedBytes })
          .from(storageNodes)
          .where(eq(storageNodes.id, "A")),
      ).toEqual([{ used: BigInt(size) }]);
      expect(
        await db
          .select()
          .from(jobs)
          .where(eq(jobs.dedupeKey, `inspect:${id}`)),
      ).toHaveLength(1);
    }));
  it("rejects inconsistent remote part lengths and preserves the reservation", () =>
    fixture(db, async (owner, id) => {
      const send = vi
        .spyOn(sender, "send")
        .mockResolvedValueOnce({ UploadId: "upload" })
        .mockResolvedValueOnce({
          Parts: [{ ...parts[0], Size: 1 }],
          IsTruncated: false,
        });
      await multipartStep(owner, id);
      await expect(completeMedia(owner, id)).rejects.toThrow();
      expect(send).toHaveBeenCalledTimes(2);
      expect((await db.select().from(mediaFiles))[0]).toMatchObject({
        status: "pending_upload",
        multipartId: "upload",
      });
    }));

  it("recovers a lost create response from the unique exact key without a second create", () =>
    fixture(db, async (owner, id) => {
      const send = vi.spyOn(sender, "send").mockImplementation(async (cmd) => {
        if (cmd instanceof CreateMultipartUploadCommand)
          throw new Error("offline");
        if (cmd instanceof ListMultipartUploadsCommand)
          return {
            IsTruncated: false,
            Uploads: [{ Key: cmd.input.Prefix, UploadId: "matched" }],
          };
        if (cmd instanceof ListPartsCommand)
          return { IsTruncated: false, Parts: [parts[0]] };
        throw new Error("unexpected command");
      });
      await expect(multipartStep(owner, id)).rejects.toThrow();
      expect(await multipartStep(owner, id)).toEqual({ uploaded: [1] });
      expect(send).toHaveBeenCalledTimes(3);
      expect((await db.select().from(mediaFiles))[0]).toMatchObject({
        multipartId: "matched",
        uploadLease: null,
      });
    }));
  it("allows cancellation during a remote create and defers cleanup past the live lease", () =>
    fixture(db, async (owner, id) => {
      const start = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<void>();
      vi.spyOn(sender, "send").mockImplementation(async () => {
        start.resolve();
        await finish.promise;
        return { UploadId: "late" };
      });
      const first = multipartStep(owner, id);
      await start.promise;
      try {
        await expect(multipartStep(owner, id)).rejects.toMatchObject({
          code: ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
        });
        await deleteMedia(owner, id, { pendingOnly: true });
      } finally {
        finish.resolve();
      }
      await expect(first).rejects.toThrow();
      const [file] = await db.select().from(mediaFiles);
      expect(file).toMatchObject({
        status: "deleting",
        multipartStarted: true,
      });
      const [cleanup] = await db
        .select()
        .from(jobs)
        .where(eq(jobs.dedupeKey, `cleanup:${id}`));
      expect(cleanup.runAt.getTime()).toBeGreaterThanOrEqual(
        file.uploadLeaseUntil?.getTime() ?? Infinity,
      );
    }));
  it("takes over an expired lease but refuses ambiguous multipart ownership", () =>
    fixture(db, async (owner, id) => {
      await db
        .update(mediaFiles)
        .set({
          uploadLease: "interrupted",
          uploadLeaseUntil: new Date(0),
          multipartStarted: true,
        })
        .where(eq(mediaFiles.id, id));
      const send = vi.spyOn(sender, "send").mockImplementation(async (cmd) =>
        cmd instanceof ListMultipartUploadsCommand
          ? {
              IsTruncated: false,
              Uploads: ["a", "b"].map((UploadId) => ({
                Key: cmd.input.Prefix,
                UploadId,
              })),
            }
          : {},
      );
      await expect(multipartStep(owner, id)).rejects.toMatchObject({
        code: ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
      });
      expect(send).toHaveBeenCalledOnce();
      expect((await db.select().from(mediaFiles))[0].multipartId).toBeNull();
    }));
}
