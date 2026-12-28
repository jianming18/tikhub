import {
  chargeR2,
  createDb,
  type Db,
  estimatedR2,
  finishMediaCleanup,
  jobs,
  mediaFiles,
  queueMediaCleanup,
  quotaTiers,
  r2Budgets,
  r2UploadHolds,
  recalibrateStorageUsage,
  reserveR2Probe,
  scheduleR2,
  selectStorageNodeForUpload,
  storageNodes,
  tourAssets,
  users,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  ERROR_CODES,
  mediaFileStatusSchema,
  multipartThreshold,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import type { StorageClient } from "@tikhub/storage";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DatabaseService } from "../../common/database.service.js";
import { R2Service } from "../../common/r2.service.js";
import { MediaService } from "./media.service.js";
import { MediaThumbnailService } from "./media-thumbnail.service.js";
import { MediaUploadService } from "./media-upload.service.js";
import { MultipartService } from "./multipart.service.js";
import { StorageService } from "./storage.service.js";
import { UploadLeaseService } from "./upload-lease.service.js";

const databaseUrl = process.env.TIKHUB_STORAGE_TEST_DATABASE_URL;
const state = mediaFileStatusSchema.enum;
const master = "ab".repeat(32);

function services(db: Db) {
  const database = { getDb: () => db } as DatabaseService;
  const r2 = new R2Service(database);
  const storage = new StorageService(database, r2);
  const leases = new UploadLeaseService(database);
  const thumbnails = new MediaThumbnailService();
  const media = new MediaService(database);
  const multipart = new MultipartService(database, storage, leases);
  const upload = new MediaUploadService(
    database,
    media,
    storage,
    leases,
    multipart,
    thumbnails,
  );
  return {
    database,
    r2,
    storage,
    leases,
    thumbnails,
    media,
    multipart,
    upload,
  };
}

const size = multipartThreshold;
const input = {
  originalFilename: "movie.mp4",
  sizeBytes: size,
  mimeType: "video/mp4" as const,
  uploadFingerprint: "d".repeat(64),
};
const parts = [1, 2].map((PartNumber) => ({
  PartNumber,
  Size: size / 2,
  ETag: `part-${PartNumber}`,
}));
const prefix = Buffer.alloc(4096);
prefix.writeUInt32BE(16);
prefix.write("ftypisom", 4);
function stubStorage(svc: ReturnType<typeof services>) {
  const client = {} as StorageClient;
  const withClient = vi
    .spyOn(svc.storage, "withClient")
    .mockImplementation(async (_node, run) => run(client));
  const headObject = vi.spyOn(svc.storage, "headObject").mockResolvedValue({
    $metadata: {},
    ContentLength: size,
    ContentType: input.mimeType,
  });
  const readSmallObject = vi
    .spyOn(svc.storage, "readSmallObject")
    .mockResolvedValue(prefix);
  const signUploadPart = vi
    .spyOn(svc.storage, "signUploadPart")
    .mockImplementation(async (_client, _node, key, _uploadId, partNumber) => {
      return `https://s3.example.test/${key}?partNumber=${partNumber}`;
    });
  return { withClient, headObject, readSmallObject, signUploadPart };
}

describe.runIf(Boolean(databaseUrl))("storage pool with PostgreSQL", () => {
  const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
  const allocate = (size: number) =>
    db.transaction((tx) => selectStorageNodeForUpload(size, tx));

  beforeEach(async () => {
    vi.stubEnv("ENCRYPTION_MASTER_KEY", master);
    await db.delete(r2Budgets);
    await db.delete(tourAssets);
    await db.delete(mediaFiles);
    await db.delete(storageNodes);
    await db.insert(storageNodes).values(
      ["A", "B", "C"].map((id) => ({
        id,
        name: id,
        ...r2Fixture("https://s3.example.test", "test"),
        nextSyncAt: new Date(),
        accessKeyEncrypted: "unused",
        secretKeyEncrypted: "unused",
        capacityLimitBytes: 100n,
      })),
    );
  });

  afterAll(() => db.$client.end());

  async function fixture(
    run: (
      owner: string,
      id: string,
      svc: ReturnType<typeof services>,
    ) => Promise<void>,
  ) {
    const owner = crypto.randomUUID();
    const svc = services(db);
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
    try {
      const { mediaFileId: id } = await svc.upload.reserveMedia(owner, input);
      await run(owner, id, svc);
    } finally {
      vi.restoreAllMocks();
      await db.delete(users).where(eq(users.id, `${owner}other`));
      await db.delete(users).where(eq(users.id, owner));
      await db.delete(quotaTiers).where(eq(quotaTiers.id, owner));
    }
  }

  it("resumes the original upload and confirms exactly once after a lost multipart acknowledgement", () =>
    fixture(async (owner, id, svc) => {
      const storage = stubStorage(svc);
      let completed = false;
      let calls = 0;
      const create = vi
        .spyOn(svc.storage, "createMultipartUpload")
        .mockImplementation(async () => {
          calls++;
          return { $metadata: {}, UploadId: "upload" };
        });
      const list = vi
        .spyOn(svc.storage, "listParts")
        .mockImplementation(async () => {
          calls++;
          if (completed)
            throw Object.assign(new Error(), { name: "NoSuchUpload" });
          return { $metadata: {}, Parts: parts, IsTruncated: false };
        });
      const complete = vi
        .spyOn(svc.storage, "completeMultipartUpload")
        .mockImplementation(async () => {
          calls++;
          completed = true;
          throw new Error("lost acknowledgement");
        });
      await expect(
        svc.multipart.multipartStep(`${owner}other`, id),
      ).rejects.toMatchObject({
        code: ERROR_CODES.NOT_FOUND,
      });
      expect(await svc.multipart.multipartStep(owner, id)).toEqual({
        uploaded: [],
      });
      expect((await svc.upload.reserveMedia(owner, input)).mediaFileId).toBe(
        id,
      );
      expect(await svc.multipart.multipartStep(owner, id)).toEqual({
        uploaded: [1, 2],
      });
      await expect(svc.multipart.multipartStep(owner, id, 3)).rejects.toThrow();
      for (const part of [1, 2])
        expect(
          (await svc.multipart.multipartStep(owner, id, part)).url,
        ).toContain(`partNumber=${part}`);
      await expect(svc.upload.completeMedia(owner, id)).rejects.toMatchObject({
        code: ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
      });
      const ready = await svc.upload.completeMedia(owner, id);
      const count = calls;
      expect((await svc.upload.completeMedia(owner, id)).id).toBe(ready.id);
      expect(calls).toBe(count);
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
      expect(storage.withClient).toHaveBeenCalled();
      expect(storage.headObject).toHaveBeenCalled();
      expect(storage.readSmallObject).toHaveBeenCalled();
      expect(storage.signUploadPart).toHaveBeenCalled();
      expect(create).toHaveBeenCalled();
      expect(list).toHaveBeenCalled();
      expect(complete).toHaveBeenCalled();
    }));

  it("rejects inconsistent remote part lengths and preserves the reservation", () =>
    fixture(async (owner, id, svc) => {
      stubStorage(svc);
      let calls = 0;
      vi.spyOn(svc.storage, "createMultipartUpload").mockImplementation(
        async () => {
          calls++;
          return { $metadata: {}, UploadId: "upload" };
        },
      );
      vi.spyOn(svc.storage, "listParts").mockImplementation(async () => {
        calls++;
        return {
          $metadata: {},
          Parts: [{ ...parts[0], Size: 1 }],
          IsTruncated: false,
        };
      });
      await svc.multipart.multipartStep(owner, id);
      await expect(svc.upload.completeMedia(owner, id)).rejects.toThrow();
      expect(calls).toBe(2);
      expect((await db.select().from(mediaFiles))[0]).toMatchObject({
        status: "pending_upload",
        multipartId: "upload",
      });
    }));

  it("recovers a lost create response from the unique exact key without a second create", () =>
    fixture(async (owner, id, svc) => {
      stubStorage(svc);
      let calls = 0;
      vi.spyOn(svc.storage, "createMultipartUpload").mockImplementation(
        async () => {
          calls++;
          throw new Error("offline");
        },
      );
      vi.spyOn(svc.storage, "listMultipartUploads").mockImplementation(
        async (_client, _node, key) => {
          calls++;
          return {
            $metadata: {},
            IsTruncated: false,
            Uploads: [{ Key: key, UploadId: "matched" }],
          };
        },
      );
      vi.spyOn(svc.storage, "listParts").mockImplementation(async () => {
        calls++;
        return { $metadata: {}, IsTruncated: false, Parts: [parts[0]] };
      });
      await expect(svc.multipart.multipartStep(owner, id)).rejects.toThrow();
      expect(await svc.multipart.multipartStep(owner, id)).toEqual({
        uploaded: [1],
      });
      expect(calls).toBe(3);
      expect((await db.select().from(mediaFiles))[0]).toMatchObject({
        multipartId: "matched",
        uploadLease: null,
      });
    }));

  it("allows cancellation during a remote create and defers cleanup past the live lease", () =>
    fixture(async (owner, id, svc) => {
      stubStorage(svc);
      const start = Promise.withResolvers<void>();
      const finish = Promise.withResolvers<void>();
      vi.spyOn(svc.storage, "createMultipartUpload").mockImplementation(
        async () => {
          start.resolve();
          await finish.promise;
          return { $metadata: {}, UploadId: "late" };
        },
      );
      const first = svc.multipart.multipartStep(owner, id);
      await start.promise;
      try {
        await expect(
          svc.multipart.multipartStep(owner, id),
        ).rejects.toMatchObject({
          code: ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
        });
        await svc.media.deleteMedia(owner, id, { pendingOnly: true });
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
    fixture(async (owner, id, svc) => {
      stubStorage(svc);
      await db
        .update(mediaFiles)
        .set({
          uploadLease: "interrupted",
          uploadLeaseUntil: new Date(0),
          multipartStarted: true,
        })
        .where(eq(mediaFiles.id, id));
      const list = vi
        .spyOn(svc.storage, "listMultipartUploads")
        .mockImplementation(async (_client, _node, key) => ({
          $metadata: {},
          IsTruncated: false,
          Uploads: ["a", "b"].map((UploadId) => ({ Key: key, UploadId })),
        }));
      await expect(
        svc.multipart.multipartStep(owner, id),
      ).rejects.toMatchObject({
        code: ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
      });
      expect(list).toHaveBeenCalledOnce();
      expect((await db.select().from(mediaFiles))[0].multipartId).toBeNull();
    }));

  it("rotates by last selection instead of preferring the emptiest bucket", async () => {
    await db
      .update(storageNodes)
      .set({ usedBytes: 80n })
      .where(eq(storageNodes.id, "A"));
    for (const id of ["A", "B", "C", "A"])
      expect((await allocate(1)).id).toBe(id);
  });

  it("retains staged, published and retired site assets in the node ledger", async () => {
    await db.insert(tourAssets).values(
      [null, new Date(), new Date()].map((expiresAt, index) => ({
        id: String(index),
        storageNodeId: "A",
        sizeBytes: 31n,
        mime: "image/jpeg",
        expiresAt,
        retired: index === 2,
      })),
    );
    await db.transaction(recalibrateStorageUsage);
    const [node] = await db
      .select()
      .from(storageNodes)
      .where(eq(storageNodes.id, "A"));
    expect(node.usedBytes).toBe(93n);
    expect((await allocate(8)).id).toBe("B");
  });

  it("blocks stale samples, missing values and cloud usage over a custom cap", async () => {
    await db
      .update(storageNodes)
      .set({ classB: null })
      .where(eq(storageNodes.id, "A"));
    await db
      .update(storageNodes)
      .set({ sampleAt: new Date(0) })
      .where(eq(storageNodes.id, "B"));
    await db
      .update(storageNodes)
      .set({ objectBytes: 98n })
      .where(eq(storageNodes.id, "C"));
    await expect(allocate(3)).rejects.toMatchObject({
      code: ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
    });
    expect((await allocate(2)).id).toBe("C");
  });

  it("serializes the last operation, keeps completion headroom and deduplicates sync", async () => {
    const [node] = await db
      .update(storageNodes)
      .set({ classA: 899899 })
      .where(eq(storageNodes.id, "A"))
      .returning();
    const run = () => db.transaction((tx) => chargeR2(tx, node, 1, 0, "link"));
    expect((await Promise.all([run(), run()])).filter(Boolean)).toHaveLength(1);
    expect(
      await db.transaction((tx) => chargeR2(tx, node, 1, 0, "finish")),
    ).toBe(true);
    const [row] = await db.select().from(r2Budgets);
    expect(row).toMatchObject({ baseline: 899899, reserved: 1, consumed: 1 });
    const enqueue = () => db.transaction((tx) => scheduleR2(tx, node));
    const [a, b] = await Promise.all([enqueue(), enqueue()]);
    expect.assert(a && "taskId" in a);
    expect([a, b]).toEqual(
      expect.arrayContaining([
        { taskId: a.taskId, reused: true },
        { taskId: a.taskId, reused: false },
      ]),
    );
    await db.delete(jobs).where(eq(jobs.dedupeKey, "r2:A"));
  });

  it("blocks reads at the limit and requires new operation data after rollover", async () => {
    const update = async (patch: Partial<typeof storageNodes.$inferInsert>) =>
      (
        await db
          .update(storageNodes)
          .set(patch)
          .where(eq(storageNodes.id, "A"))
          .returning()
      )[0];
    const read = (node: typeof storageNodes.$inferSelect) =>
      db.transaction((tx) => chargeR2(tx, node, 0, 1, "link"));
    const old = await update({
      classB: 8999899,
      operationsAt: new Date(Date.now() - 50000),
    });
    expect(await read(old)).toBe(true);
    expect(await read(old)).toBe(false);
    const pending = await update({
      periodStart: new Date(Date.now() - 2000),
      configVersion: 2,
      classB: 0,
    });
    expect(await read(pending)).toBe(false);
    const fresh = await update({ operationsAt: new Date() });
    expect(await read(old)).toBe(false);
    expect(await read(fresh)).toBe(true);
    expect(await db.select().from(r2Budgets)).toHaveLength(2);
    const ending = await update({ periodEnd: new Date(Date.now() + 60000) });
    expect(await read(ending)).toBe(false);
    expect(
      await db.transaction((tx) => chargeR2(tx, ending, 0, 1, "finish")),
    ).toBe(true);
  });

  it("charges conservative totals once and rejects revoked permissions", async () => {
    const [node] = await db
      .update(storageNodes)
      .set({
        classA: 899899,
        classB: 17,
      })
      .where(eq(storageNodes.id, "A"))
      .returning();
    expect(await db.transaction((tx) => chargeR2(tx, node, 1, 1))).toBe(true);
    expect(await db.transaction((tx) => chargeR2(tx, node, 1, 1))).toBe(false);
    const [totals] = await db
      .select({ a: estimatedR2("a"), b: estimatedR2("b") })
      .from(storageNodes)
      .where(eq(storageNodes.id, node.id));
    expect(totals).toEqual({ a: 899900, b: 18 });
    await db
      .update(storageNodes)
      .set({ sampleAt: null, syncError: "permission" })
      .where(eq(storageNodes.id, "A"));
    expect(await db.transaction((tx) => chargeR2(tx, node, 0, 1))).toBe(false);
  });

  it("only charges the last available attempt once after the cloud overtakes the local account ledger", async () => {
    const [source] = await db
      .select()
      .from(storageNodes)
      .where(eq(storageNodes.id, "A"));
    const charge = () =>
      db.transaction((tx) => chargeR2(tx, source, 1, 1, "link"));
    expect(await charge()).toBe(true);
    await db
      .update(storageNodes)
      .set({ classA: 899899, classB: 8999899 })
      .where(eq(storageNodes.id, "A"));
    const last = await Promise.all([charge(), charge(), charge()]);
    expect(last.filter(Boolean)).toHaveLength(1);
    const usage = await db
      .select({ a: estimatedR2("a"), b: estimatedR2("b") })
      .from(storageNodes)
      .where(eq(storageNodes.id, "A"));
    expect(usage).toEqual([{ a: 899900, b: 8999900 }]);
  });

  it("serializes unprovisioned account checks, limiting the blank period probe and advancing the cloud baseline", async () => {
    const source = {
      accountId: "b".repeat(32),
      periodStart: new Date(Date.now() - 60000),
      periodEnd: new Date(Date.now() + 3600000),
    };
    const request = () => reserveR2Probe(db, source, undefined, 0, 1);
    expect(
      (await Promise.all([request(), request(), request()])).filter(Boolean),
    ).toHaveLength(1);
    const ops = { classA: 0, classB: 8999898 };
    expect(await reserveR2Probe(db, source, ops, 0, 2)).toBe(true);
    expect(await reserveR2Probe(db, source, ops, 0, 2)).toBe(false);
  });

  it("rotates past a request-limited node without scoring free space and holds multipart completion across attempts", async () => {
    await db
      .update(storageNodes)
      .set({ classA: 899897 })
      .where(eq(storageNodes.id, "A"));
    await db
      .update(storageNodes)
      .set({ usedBytes: 70n })
      .where(eq(storageNodes.id, "B"));
    const node = await db.transaction(async (tx) => {
      const n = await selectStorageNodeForUpload(10, tx, 1, 2);
      await tx.insert(mediaFiles).values({
        id: "hold",
        originalFilename: "f",
        objectKey: "hold",
        mimeType: "video/mp4",
        sizeBytes: 10n,
        storageNodeId: n.id,
      });
      await tx.insert(r2UploadHolds).values({
        fileId: "hold",
        nodeId: n.id,
        period: n.periodStart,
        remainingA: 5,
        remainingB: 2,
      });
      return n;
    });
    expect(node.id).toBe("B");
    const usage = async () =>
      (
        await db
          .select({ a: estimatedR2("a"), b: estimatedR2("b") })
          .from(storageNodes)
          .where(eq(storageNodes.id, node.id))
      )[0];
    expect(await usage()).toEqual({ a: 5, b: 2 });
    expect(
      await db.transaction((tx) =>
        chargeR2(tx, node, 1, 0, "link", "hold", "part:1"),
      ),
    ).toBe(true);
    expect(await usage()).toEqual({ a: 5, b: 2 });
    await db
      .update(storageNodes)
      .set({ syncError: "missing", sampleAt: new Date(0) })
      .where(eq(storageNodes.id, node.id));
    expect(
      await db.transaction((tx) =>
        chargeR2(tx, node, 0, 1, "finish", "hold", "head"),
      ),
    ).toBe(true);
    expect(await usage()).toEqual({ a: 5, b: 2 });
    expect(await db.transaction((tx) => chargeR2(tx, node, 1, 0))).toBe(false);
    expect(
      await db.transaction((tx) =>
        chargeR2(tx, node, 1, 0, "link", "hold", "part:1"),
      ),
    ).toBe(true);
    expect(
      await db.transaction((tx) =>
        chargeR2(tx, node, 1, 0, "link", "hold", "part:2"),
      ),
    ).toBe(true);
    expect(await usage()).toEqual({ a: 6, b: 2 });
    const [remaining] = await db.select().from(r2UploadHolds);
    expect(remaining).toMatchObject({ remainingA: 3, remainingB: 1 });
  });

  it("keeps the account ledger when the same bucket reconnects under a new node ID", async () => {
    const node = await allocate(1);
    await db.delete(storageNodes).where(eq(storageNodes.id, node.id));
    await db.insert(storageNodes).values({ ...node, id: "reconnected" });
    const [usage] = await db
      .select({ a: estimatedR2("a") })
      .from(storageNodes)
      .where(eq(storageNodes.id, "reconnected"));
    expect(usage.a).toBe(1);
  });

  it("does not hold unrelated node locks and uses the next eligible node when one is busy", async () => {
    await db.transaction(async (tx) => {
      const first = await selectStorageNodeForUpload(10, tx);
      expect(first.id).toBe("A");
      await db.transaction(async (other) => {
        await other.execute("set local lock_timeout = '500ms'");
        expect((await selectStorageNodeForUpload(10, other)).id).toBe("B");
        const [last] = await other
          .select({ id: storageNodes.id })
          .from(storageNodes)
          .where(eq(storageNodes.id, "C"))
          .for("no key update", { noWait: true });
        expect(last.id).toBe("C");
      });
    });
  });

  it("keeps all three nodes within the cap under simultaneous reservations", async () => {
    const attempts = await Promise.allSettled(
      Array.from({ length: 9 }, (_, i) =>
        db.transaction(async (tx) => {
          const selected = await selectStorageNodeForUpload(40, tx);
          await tx.insert(mediaFiles).values({
            id: `parallel-${i}`,
            objectKey: `parallel-${i}`,
            storageNodeId: selected.id,
            originalFilename: "video.mp4",
            mimeType: "video/mp4",
            sizeBytes: 40n,
          });
          return selected.id;
        }),
      ),
    );
    expect(
      attempts
        .flatMap((item) => (item.status === "fulfilled" ? [item.value] : []))
        .sort(),
    ).toEqual(["A", "A", "B", "B", "C", "C"]);
    for (const result of attempts)
      if (result.status === "rejected")
        expect(result.reason).toMatchObject({
          code: ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
        });
  });

  it("skips a node with insufficient space, including outstanding reservations", async () => {
    await db
      .update(storageNodes)
      .set({ usedBytes: 91n })
      .where(eq(storageNodes.id, "B"));
    expect((await allocate(10)).id).toBe("A");
    expect((await allocate(10)).id).toBe("C");
    await db.update(storageNodes).set({ usedBytes: 100n });
    await expect(allocate(10)).rejects.toMatchObject({
      code: ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
    });
    await db
      .update(storageNodes)
      .set({ usedBytes: 0n, status: storageNodeStatusSchema.enum.readonly });
    await db
      .update(storageNodes)
      .set({ status: storageNodeStatusSchema.enum.active })
      .where(eq(storageNodes.id, "A"));

    const reserve = (id: string) =>
      db.transaction(async (tx) => {
        const node = await selectStorageNodeForUpload(60, tx);
        await tx.insert(mediaFiles).values({
          id,
          objectKey: id,
          storageNodeId: node.id,
          originalFilename: "file.mp4",
          mimeType: "video/mp4",
          sizeBytes: 60n,
        });
      });
    const results = await Promise.allSettled([
      reserve("upload-1"),
      reserve("upload-2"),
    ]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(
      1,
    );
    expect(results).toContainEqual({
      status: "rejected",
      reason: expect.objectContaining({
        code: ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
      }),
    });
  });

  it("reconciles ready files and avoids subtracting already excluded cleanup", async () => {
    const insert = (id: string, sizeBytes: bigint) =>
      db
        .insert(mediaFiles)
        .values({
          id,
          objectKey: id,
          storageNodeId: "A",
          originalFilename: "file.mp4",
          mimeType: "video/mp4",
          sizeBytes,
          thumbnailKey: `${id}.jpg`,
          thumbnailSizeBytes: 5n,
          status: state.ready,
        })
        .returning();
    const [exiting] = await insert("exiting", 30n);
    const [remaining] = await insert("remaining", 40n);
    await db.update(storageNodes).set({ usedBytes: 80n });
    await db.transaction((tx) => queueMediaCleanup(tx, exiting));
    await db.transaction(recalibrateStorageUsage);
    const ledger = async () =>
      (
        await db
          .select({ id: storageNodes.id, bytes: storageNodes.usedBytes })
          .from(storageNodes)
          .orderBy(storageNodes.id)
      ).map(({ bytes }) => bytes);
    expect(await ledger()).toEqual([45n, 0n, 0n]);
    await db.transaction((tx) => finishMediaCleanup(tx, exiting.id));
    expect(await ledger()).toEqual([45n, 0n, 0n]);

    await db.transaction((tx) => queueMediaCleanup(tx, remaining));
    const [other] = await insert("other", 10n);
    await db
      .update(storageNodes)
      .set({ usedBytes: 60n })
      .where(eq(storageNodes.id, "A"));
    expect(
      await db.transaction((tx) => finishMediaCleanup(tx, remaining.id)),
    ).toBe(true);
    expect(
      await db.transaction((tx) => finishMediaCleanup(tx, remaining.id)),
    ).toBe(false);
    expect(await ledger()).toEqual([15n, 0n, 0n]);
    expect(other.thumbnailSizeBytes).toBe(5n);
  });
});
