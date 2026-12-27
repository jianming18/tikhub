import { once } from "node:events";
import { createServer } from "node:http";
import {
  closeDb,
  finishMediaCleanup,
  mediaFiles,
  r2Budgets,
  storageNodes,
  users,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  ERROR_CODES,
  mediaFileStatusSchema,
  mediaMetadataStatusSchema,
  multipartChunkBytes,
  multipartThreshold,
  thumbnailMaxBytes,
  userRoleSchema,
} from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { storageMetrics } from "./admin/metrics";
import { webDb } from "./database";
import {
  completeMedia,
  deleteMedia,
  reserveMedia,
  retryMediaPut,
} from "./media";
import { getMediaFile } from "./media-list";
import { thumbnailMedia } from "./media-organization";
import { multipartStep } from "./multipart";
import { completeCover, lockCover, reserveCover } from "./publish-cover";
import { storageUsage } from "./quota";

const databaseUrl = process.env.TIKHUB_UPLOAD_TEST_DATABASE_URL;
const master = "b2".repeat(32);
const owner = "cover-member";
const other = "cover-second";
const admin = "cover-admin";
const nodeId = "cover-node";
const jpeg = Buffer.from(
  "ffd8ffc0000b080001000201011100ffda0008010100003f0001ffd9",
  "hex",
);

describe.runIf(Boolean(databaseUrl))(
  "cover uploads with PostgreSQL and S3 fixture",
  () => {
    const objects = new Map<string, { bytes: Buffer; type: string }>();
    const deleted: string[] = [];
    const parts = new Map<number, number>();
    let assembled = false;
    let rejectHead = true;
    const endpoint = createServer(async (request, response) => {
      const url = new URL(request.url ?? "/", "http://localhost");
      const path = url.pathname;
      if (url.searchParams.has("uploads")) {
        response.end(
          "<InitiateMultipartUploadResult><UploadId>fixture</UploadId></InitiateMultipartUploadResult>",
        );
        return;
      }
      if (url.searchParams.get("uploadId") === "fixture") {
        if (request.method === "PUT") {
          let size = 0;
          for await (const chunk of request) size += chunk.length;
          parts.set(Number(url.searchParams.get("partNumber")), size);
          response.end();
        } else if (request.method === "GET") {
          if (assembled)
            response
              .writeHead(404)
              .end("<Error><Code>NoSuchUpload</Code></Error>");
          else
            response.end(
              `<ListPartsResult>${[...parts].map(([n, size]) => `<Part><PartNumber>${n}</PartNumber><Size>${size}</Size><ETag>etag${n}</ETag></Part>`).join("")}</ListPartsResult>`,
            );
        } else {
          let body = "";
          for await (const chunk of request) body += chunk;
          if (
            !body.includes("etag1") ||
            !body.includes("etag2") ||
            request.headers["if-none-match"] !== "*"
          ) {
            response.writeHead(400).end();
            return;
          }
          assembled = true;
          objects.set(path, {
            type: "video/mp4",
            bytes: Buffer.alloc(
              multipartThreshold,
              "000000146674797069736f6d",
              "hex",
            ),
          });
          response.end(
            "<CompleteMultipartUploadResult><ETag>assembled</ETag></CompleteMultipartUploadResult>",
          );
        }
        return;
      }
      if (request.method === "DELETE") {
        objects.delete(path);
        deleted.push(path);
        response.writeHead(204).end();
        return;
      }
      if (assembled && rejectHead && request.method === "HEAD") {
        response.writeHead(403).end();
        return;
      }
      const object = objects.get(path);
      if (!object) {
        response.writeHead(404).end();
        return;
      }
      const bytes = request.headers.range
        ? object.bytes.subarray(
            0,
            Number(request.headers.range.split("-")[1]) + 1,
          )
        : object.bytes;
      if (request.headers.range)
        response.setHeader(
          "Content-Range",
          `bytes 0-${bytes.length - 1}/${object.bytes.length}`,
        );
      response
        .writeHead(request.headers.range ? 206 : 200, {
          "Content-Length": bytes.length,
          "Content-Type": object.type,
        })
        .end(request.method === "HEAD" ? undefined : bytes);
    });

    beforeAll(async () => {
      vi.stubEnv("DATABASE_URL", databaseUrl);
      vi.stubEnv("ENCRYPTION_MASTER_KEY", master);
      vi.stubEnv("SETUP_TOKEN", "a".repeat(48));
      vi.stubEnv("BETTER_AUTH_URL", "http://127.0.0.1:3000");
      vi.stubEnv("BETTER_AUTH_SECRET", "c".repeat(64));
      endpoint.listen(0, "127.0.0.1");
      await once(endpoint, "listening");
      const address = endpoint.address();
      if (!address || typeof address === "string")
        throw new Error("Missing S3 fixture");
      const db = webDb();
      await db.execute(
        "insert into quota_tiers (id,name,max_accounts,max_daily_publishes,max_storage_bytes,max_file_size_bytes) values ('cover-tier','Cover tier',2,5,120,40) on conflict do nothing",
      );
      await db.insert(users).values([
        {
          id: owner,
          email: "cover-member@example.test",
          name: owner,
          tierId: "cover-tier",
        },
        {
          id: other,
          email: "other@example.test",
          name: other,
          tierId: "cover-tier",
        },
        {
          id: admin,
          email: "cover-admin@example.test",
          name: admin,
          tierId: null,
          role: userRoleSchema.enum.admin,
        },
      ]);
      await db.insert(storageNodes).values({
        id: nodeId,
        name: nodeId,
        ...r2Fixture(`http://127.0.0.1:${address.port}`, "test"),
        accessKeyEncrypted: encryptSecret("fixture", master),
        secretKeyEncrypted: encryptSecret("fixture-secret", master),
        capacityLimitBytes: 120n,
      });
    });
    afterAll(async () => {
      endpoint.close();
      await closeDb();
      vi.unstubAllEnvs();
    });

    const input = {
      originalFilename: "file.mp4",
      mimeType: "video/mp4",
      sizeBytes: 30,
      durationSeconds: 1.125,
      width: 1920,
      height: 1080,
      thumbnail: {
        mimeType: "image/jpeg",
        width: 2,
        height: 1,
        sizeBytes: jpeg.length,
      },
    } as const;

    const uploads = async () =>
      (await storageMetrics({ storageNodeId: nodeId })).uploadsToday;

    async function ledger() {
      const [node] = await webDb()
        .select()
        .from(storageNodes)
        .where(eq(storageNodes.id, nodeId));
      return node.usedBytes;
    }

    it("verifies both objects, accounts once, and preserves both keys across a partial deletion", async () => {
      const reserved = await reserveMedia(admin, { ...input, ownerId: owner });
      if (!reserved.thumbnailUpload)
        throw new Error("Missing thumbnail upload URL");
      const video = new URL(reserved.uploadUrl ?? "").pathname;
      const cover = new URL(reserved.thumbnailUpload.url);
      expect(cover.searchParams.get("X-Amz-SignedHeaders")).toContain(
        "content-length;content-type;host;if-none-match",
      );
      expect(reserved.thumbnailUpload.expiresIn).toBe(900);
      const key = eq(mediaFiles.id, reserved.mediaFileId);
      const [row] = await webDb().select().from(mediaFiles).where(key);
      const retry = (thumbnail: boolean) =>
        retryMediaPut(owner, row.id, { thumbnail });
      const original = row.expiresAt;
      await webDb()
        .update(mediaFiles)
        .set({ expiresAt: new Date(Date.now() + 340000) })
        .where(key);
      const resigned = new URL((await retry(true)).url);
      expect(resigned.pathname).toBe(cover.pathname);
      expect(
        Number(resigned.searchParams.get("X-Amz-Expires")),
      ).toBeLessThanOrEqual(40);
      await webDb()
        .update(mediaFiles)
        .set({ expiresAt: new Date(Date.now() + 299000) })
        .where(key);
      await expect(retry(false)).rejects.toMatchObject({
        code: ERROR_CODES.UPLOAD_REJECTED,
      });
      await webDb().update(mediaFiles).set({ expiresAt: original }).where(key);
      const next = new URL((await retry(false)).url);
      expect(next.pathname).toBe(video);
      expect(next.searchParams.get("X-Amz-SignedHeaders")).toContain(
        "if-none-match",
      );
      expect(
        (await webDb().select().from(mediaFiles).where(key))[0].expiresAt,
      ).toEqual(original);
      const [source] = await webDb()
        .select()
        .from(storageNodes)
        .where(eq(storageNodes.id, nodeId));
      const costs = await webDb()
        .select()
        .from(r2Budgets)
        .where(eq(r2Budgets.accountId, source.accountId));
      expect(costs).toMatchObject([{ kind: "a", reserved: 4 }]);
      expect(await storageUsage(webDb(), owner)).toEqual({
        total: BigInt(input.sizeBytes + jpeg.length),
        largest: BigInt(input.sizeBytes),
      });
      const extra = {
        ...input,
        thumbnail: { ...input.thumbnail, sizeBytes: 40 },
      };
      await expect(reserveMedia(owner, extra)).rejects.toMatchObject({
        code: ERROR_CODES.STORAGE_QUOTA_EXCEEDED,
      });
      await expect(reserveMedia(admin, extra)).rejects.toMatchObject({
        code: ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
      });
      objects.set(video, {
        bytes: Buffer.alloc(
          input.sizeBytes,
          "000000146674797069736f6d0000000069736f6d",
          "hex",
        ),
        type: input.mimeType,
      });
      await expect(
        completeMedia(other, reserved.mediaFileId),
      ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
      await expect(
        completeMedia(owner, reserved.mediaFileId),
      ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR });
      objects.set(cover.pathname, {
        bytes: Buffer.alloc(jpeg.length),
        type: "image/jpeg",
      });
      await expect(
        completeMedia(owner, reserved.mediaFileId),
      ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR });
      objects.set(cover.pathname, {
        bytes: Buffer.alloc(thumbnailMaxBytes + 1),
        type: "image/jpeg",
      });
      await expect(
        completeMedia(owner, reserved.mediaFileId),
      ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR });
      expect(await ledger()).toBe(0n);
      objects.set(cover.pathname, { bytes: jpeg, type: "image/jpeg" });
      expect(
        (await thumbnailMedia(owner, [reserved.mediaFileId])).items,
      ).toEqual([]);
      expect(await uploads()).toBeNull();
      const [first, duplicate] = await Promise.all([
        completeMedia(owner, reserved.mediaFileId),
        completeMedia(owner, reserved.mediaFileId),
      ]);
      expect(duplicate).toEqual(first);
      await expect(
        deleteMedia(owner, reserved.mediaFileId, { pendingOnly: true }),
      ).rejects.toMatchObject({ code: ERROR_CODES.INVALID_STATE_TRANSITION });
      expect((await getMediaFile(owner, reserved.mediaFileId)).status).toBe(
        mediaFileStatusSchema.enum.ready,
      );
      expect(await uploads()).toEqual({
        videos: 1,
        bytes: input.sizeBytes,
        partial: true,
      });
      const signed = await thumbnailMedia(owner, [
        "missing",
        reserved.mediaFileId,
      ]);
      expect(signed.items).toHaveLength(1);
      expect(signed.items[0].id).toBe(reserved.mediaFileId);
      expect(new URL(signed.items[0].url).pathname).toBe(cover.pathname);
      expect(
        (await thumbnailMedia(other, [reserved.mediaFileId])).items,
      ).toEqual([]);
      expect(
        (await thumbnailMedia(admin, [reserved.mediaFileId])).items,
      ).toHaveLength(1);
      expect(first).toMatchObject({
        durationSeconds: 1.125,
        width: 1920,
        height: 1080,
        metadataStatus: mediaMetadataStatusSchema.enum.ready,
        thumbnailSizeBytes: jpeg.length,
      });
      expect(await completeMedia(owner, reserved.mediaFileId)).toEqual(first);
      expect(await ledger()).toBe(BigInt(input.sizeBytes + jpeg.length));
      await expect(retry(true)).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_STATE_TRANSITION,
      });
      const query = eq(mediaFiles.id, reserved.mediaFileId);
      await webDb()
        .update(mediaFiles)
        .set({ expiresAt: new Date(Date.now() - 10_000) })
        .where(query);
      expect(await deleteMedia(owner, reserved.mediaFileId)).toBe(false);
      expect(deleted).toEqual([]);
      expect(await ledger()).toBe(BigInt(input.sizeBytes + jpeg.length));
      expect(
        await webDb().select().from(mediaFiles).where(query),
      ).toMatchObject([
        {
          status: mediaFileStatusSchema.enum.deleting,
          thumbnailKey: first.thumbnailKey,
          thumbnailSizeBytes: BigInt(jpeg.length),
        },
      ]);
      expect(await deleteMedia(owner, reserved.mediaFileId)).toBe(false);
      expect(deleted).toEqual([]);
      await webDb().transaction((tx) =>
        finishMediaCleanup(tx, reserved.mediaFileId),
      );
      expect(await uploads()).toEqual({
        videos: 1,
        bytes: input.sizeBytes,
        partial: true,
      });
      expect(await ledger()).toBe(0n);
      expect(
        await deleteMedia(owner, reserved.mediaFileId, {
          allowAlreadyDeleted: true,
        }),
      ).toBe(true);
      expect(await ledger()).toBe(0n);
    });
    it("binds a custom cover to its owner and video and counts it once", async () => {
      const video = await reserveMedia(owner, {
        ...input,
        thumbnail: undefined,
      });
      objects.set(new URL(video.uploadUrl ?? "").pathname, {
        bytes: Buffer.alloc(
          input.sizeBytes,
          "000000146674797069736f6d0000000069736f6d",
          "hex",
        ),
        type: input.mimeType,
      });
      await completeMedia(owner, video.mediaFileId);
      const beforeCover = await uploads();
      const { uploadUrl, coverFileId } = await reserveCover(admin, {
        mediaFileId: video.mediaFileId,
        mimeType: "image/jpeg",
        sizeBytes: jpeg.length,
      });
      const path = new URL(uploadUrl ?? "").pathname;
      objects.set(path, {
        bytes: Buffer.alloc(jpeg.length),
        type: "image/jpeg",
      });
      await expect(completeCover(other, coverFileId)).rejects.toMatchObject({
        code: ERROR_CODES.NOT_FOUND,
      });
      await expect(completeCover(owner, coverFileId)).rejects.toMatchObject({
        code: ERROR_CODES.VALIDATION_ERROR,
      });
      objects.set(path, { bytes: jpeg, type: "image/jpeg" });
      await Promise.all([
        completeCover(admin, coverFileId),
        completeCover(owner, coverFileId),
      ]);
      expect(await ledger()).toBe(BigInt(input.sizeBytes + jpeg.length));
      expect(await uploads()).toEqual(beforeCover);
      expect(
        await webDb()
          .select()
          .from(mediaFiles)
          .where(eq(mediaFiles.id, coverFileId)),
      ).toContainEqual(
        expect.objectContaining({
          id: coverFileId,
          userId: owner,
          mimeType: "image/jpeg",
          coverForId: video.mediaFileId,
        }),
      );
      await expect(getMediaFile(owner, coverFileId)).rejects.toMatchObject({
        code: ERROR_CODES.NOT_FOUND,
      });
      await expect(
        webDb().transaction((tx) =>
          lockCover(tx, owner, "different", coverFileId),
        ),
      ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
      await webDb().transaction((tx) =>
        lockCover(tx, owner, video.mediaFileId, coverFileId),
      );
    });
    it("resumes a single reservation, verifies part sizes and commits a lost completion once", async () => {
      await webDb().execute(
        "update quota_tiers set max_storage_bytes=20000000,max_file_size_bytes=20000000 where id='cover-tier'",
      );
      await webDb()
        .update(storageNodes)
        .set({ capacityLimitBytes: 20000000n })
        .where(eq(storageNodes.id, nodeId));
      const data = {
        ...input,
        thumbnail: undefined,
        sizeBytes: multipartThreshold,
        uploadFingerprint: "f".repeat(64),
      };
      const [a, b] = await Promise.all([
        reserveMedia(owner, data),
        reserveMedia(owner, data),
      ]);
      expect(a.mediaFileId).toBe(b.mediaFileId);
      expect(a.partSize).toBe(multipartChunkBytes);
      const id = a.mediaFileId;
      const usage = await storageUsage(webDb(), owner);
      await expect(
        deleteMedia(other, id, { pendingOnly: true }),
      ).rejects.toMatchObject({
        code: ERROR_CODES.NOT_FOUND,
      });
      expect(await storageUsage(webDb(), owner)).toEqual(usage);
      await expect(multipartStep(other, id)).rejects.toMatchObject({
        code: ERROR_CODES.NOT_FOUND,
      });
      await expect(multipartStep(owner, id, 3)).rejects.toMatchObject({
        code: ERROR_CODES.VALIDATION_ERROR,
      });
      expect(await multipartStep(owner, id)).toEqual({ uploaded: [] });
      async function send(part: number) {
        const { url } = await multipartStep(owner, id, part);
        if (!url) throw new Error("Missing signature");
        expect(new URL(url).searchParams.get("X-Amz-SignedHeaders")).toContain(
          "content-length",
        );
        expect(
          (
            await fetch(url, {
              method: "PUT",
              body: Buffer.alloc(multipartChunkBytes),
            })
          ).ok,
        ).toBe(true);
      }
      await send(1);
      expect(await multipartStep(owner, id)).toEqual({ uploaded: [1] });
      await expect(completeMedia(owner, id)).rejects.toMatchObject({
        code: ERROR_CODES.VALIDATION_ERROR,
      });
      parts.set(2, 1);
      await expect(completeMedia(owner, id)).rejects.toMatchObject({
        code: ERROR_CODES.VALIDATION_ERROR,
      });
      await send(2);
      const before = await ledger();
      await expect(completeMedia(owner, id)).rejects.toMatchObject({
        code: ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
      });
      expect(await ledger()).toBe(before);
      rejectHead = false;
      expect(await multipartStep(owner, id)).toEqual({ uploaded: [1, 2] });
      const saved = await completeMedia(owner, id);
      expect(saved.status).toBe(mediaFileStatusSchema.enum.ready);
      expect(await completeMedia(owner, id)).toEqual(saved);
      expect(await ledger()).toBe(before + BigInt(multipartThreshold));
      await expect(multipartStep(owner, id, 1)).rejects.toMatchObject({
        code: ERROR_CODES.INVALID_STATE_TRANSITION,
      });
    });
  },
);
