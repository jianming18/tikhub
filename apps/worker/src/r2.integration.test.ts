import {
  AbortMultipartUploadCommand,
  DeleteObjectCommand,
  HeadBucketCommand,
  ListMultipartUploadsCommand,
  ListObjectsV2Command,
  S3Client,
} from "@aws-sdk/client-s3";
import {
  createDb,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  queueMediaCleanup,
  r2Budgets,
  r2Fresh,
  r2ReadFresh,
  r2UploadHolds,
  scheduleR2,
  storageNodes,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import { encryptSecret } from "@tikhub/shared/server";
import { and, eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { failJob } from "./job-registry.js";
import { claim, withLease } from "./queue.js";
import { scanR2, syncR2 } from "./r2.js";
import { cleanupObject } from "./storage.js";

const url = process.env.TIKHUB_R2_TEST_DATABASE_URL;
it.runIf(Boolean(url))(
  "discards a late sample, transfers the pending request to the new configuration and backs off on revocation and verifies the next billing period",
  async () => {
    const db = createDb(url ?? "postgres://localhost/tikhub_unused");
    const id = crypto.randomUUID();
    const master = "ab".repeat(32);
    const signal = new AbortController().signal;
    const node = r2Fixture("http://localhost", "fixture");
    try {
      await db
        .insert(storageNodes)
        .values({
          ...node,
          id,
          name: id,
          accessKeyEncrypted: encryptSecret("fake", master),
          secretKeyEncrypted: encryptSecret("fake", master),
          analyticsEncrypted: encryptSecret("fake", master),
          nextSyncAt: new Date(),
          objectBytes: null,
        })
        .returning();
      await scanR2(db);
      async function take() {
        const [delivery] = await db
          .select({ id: jobs.id, deliveryId: jobs.deliveryId })
          .from(jobs)
          .where(
            and(
              eq(jobs.dedupeKey, `r2:${id}`),
              eq(jobs.status, jobState.queued),
            ),
          );
        expect(delivery).toBeDefined();
        const [job] = await claim(
          db,
          "test",
          [jobType.r2_usage_sync],
          1,
          delivery,
        );
        expect(job.payload.nodeId).toBe(id);
        return job;
      }
      const current = async () =>
        (
          await db.select().from(storageNodes).where(eq(storageNodes.id, id))
        )[0];
      const fetch = vi.fn(async () => {
        const capacity = [
          {
            dimensions: { datetime: new Date(Date.now() - 1000).toISOString() },
            max: { payloadSize: 33, metadataSize: 1 },
          },
        ];
        const requests = [
          {
            dimensions: { actionType: "GetObject", actionStatus: "success" },
            sum: { requests: 3 },
          },
        ];
        return Response.json({
          data: { viewer: { accounts: [{ capacity, requests }] } },
        });
      });
      const sender: {
        send: (command: Parameters<S3Client["send"]>[0]) => Promise<unknown>;
      } = S3Client.prototype;
      const head = vi.spyOn(sender, "send").mockResolvedValue(undefined);
      vi.stubGlobal("fetch", fetch);
      fetch.mockImplementationOnce(async () => {
        await db
          .update(storageNodes)
          .set({ configVersion: 2, operationsAt: null })
          .where(eq(storageNodes.id, id));
        return new Response(null, { status: 403 });
      });
      await syncR2(db, await take(), master, signal);
      expect(await current()).toMatchObject({
        objectBytes: null,
        syncError: null,
      });
      await syncR2(db, await take(), master, signal);
      expect(await current()).toMatchObject({
        objectBytes: 34n,
        usedBytes: 0n,
        classB: 3,
        classA: 0,
      });
      expect(head).toHaveBeenCalledOnce();
      const emptyResponse = () =>
        Response.json({
          data: {
            viewer: {
              accounts: [
                {
                  capacity: [],
                  requests: [
                    {
                      dimensions: {
                        actionType: "GetBucketSippyConfiguration",
                        actionStatus: "success",
                      },
                      sum: { requests: 3 },
                    },
                  ],
                },
              ],
            },
          },
        });
      async function runEmpty(
        uploads: object,
        objects: object,
        retain = false,
      ) {
        const [due] = await db
          .update(storageNodes)
          .set({
            nextSyncAt: new Date(),
            sampleAt: retain ? undefined : new Date(Date.now() - 600000),
          })
          .where(eq(storageNodes.id, id))
          .returning();
        await db.transaction((tx) => scheduleR2(tx, due));
        fetch.mockResolvedValueOnce(emptyResponse());
        head.mockImplementation((command) => {
          if (command instanceof HeadBucketCommand) return Promise.resolve();
          return Promise.resolve(
            command instanceof ListMultipartUploadsCommand ? uploads : objects,
          );
        });
        await syncR2(db, await take(), master, signal);
        return current();
      }
      const none = { IsTruncated: false };
      const empty = { ...none, KeyCount: 0 };
      for (const row of [
        await runEmpty({ ...none, Uploads: [{}] }, empty),
        await runEmpty(none, { ...empty, Contents: [{}] }),
        await runEmpty(none, { ...empty, IsTruncated: true }),
        await runEmpty({}, empty),
      ]) {
        expect(row).toMatchObject({
          syncError: "inventory",
          objectBytes: 34n,
        });
        expect(r2Fresh(row)).toBe(false);
      }
      const nonempty = await runEmpty(none, {
        ...none,
        KeyCount: 2,
        Contents: [
          { Key: "one", Size: 31 },
          { Key: "two", Size: 27 },
        ],
      });
      expect(nonempty).toMatchObject({
        objectBytes: 58n,
      });
      expect(r2Fresh(nonempty)).toBe(true);
      head.mockClear();
      const retained = await runEmpty({}, {}, true);
      expect(retained).toMatchObject({
        sampleAt: nonempty.sampleAt,
        objectBytes: 58n,
        syncError: null,
      });
      expect(head).not.toHaveBeenCalled();
      for (const rows of [
        [{ Key: "one" }],
        [
          { Key: "one", Size: 4 },
          { Key: "one", Size: 5 },
        ],
        [{ Key: "two", Size: -1 }],
      ]) {
        const invalid = await runEmpty(none, {
          ...none,
          KeyCount: rows.length,
          Contents: rows,
        });
        expect(invalid.syncError).toBe("inventory");
        expect(r2Fresh(invalid)).toBe(false);
      }
      const verified = await runEmpty(none, empty);
      expect(verified).toMatchObject({
        objectBytes: 0n,
        syncError: null,
      });
      expect(r2Fresh(verified)).toBe(true);
      const [due] = await db
        .update(storageNodes)
        .set({ nextSyncAt: new Date() })
        .where(eq(storageNodes.id, id))
        .returning();
      await db.transaction((tx) => scheduleR2(tx, due));
      fetch.mockResolvedValueOnce(new Response(null, { status: 403 }));
      await syncR2(db, await take(), master, signal);
      expect(await current()).toMatchObject({
        objectBytes: 0n,
        syncError: "permission",
        nextSyncAt: expect.any(Date),
      });
      const revoked = await current();
      expect(revoked.nextSyncAt?.getTime()).toBeGreaterThan(
        Date.now() + 1700000,
      );
      const boundary = new Date(Date.now() - 60000);
      const [old] = await db
        .update(storageNodes)
        .set({
          periodStart: new Date(Date.now() - 20 * 86400000),
          periodEnd: boundary,
          nextSyncAt: new Date(),
          status: "readonly",
          classA: 899000,
        })
        .where(eq(storageNodes.id, id))
        .returning();
      const subscription = (start: Date) =>
        Response.json({
          success: true,
          result_info: { page: 1, total_count: 1, total_pages: 1 },
          result: [
            {
              id: "r2",
              rate_plan: { id: "r2_paid" },
              state: "Paid",
              frequency: "monthly",
              current_period_start: start.toISOString(),
              current_period_end: new Date(
                Date.now() + 29 * 86400000,
              ).toISOString(),
            },
          ],
        });
      await db.transaction((tx) => scheduleR2(tx, old));
      fetch.mockResolvedValueOnce(
        subscription(new Date(boundary.getTime() + 1000)),
      );
      await syncR2(db, await take(), master, signal);
      expect(await current()).toMatchObject({
        syncError: "period",
        classA: 899000,
        periodStart: old.periodStart,
      });
      await db
        .update(storageNodes)
        .set({ nextSyncAt: new Date() })
        .where(eq(storageNodes.id, id));
      await scanR2(db);
      fetch.mockResolvedValueOnce(subscription(boundary));
      await syncR2(db, await take(), master, signal);
      expect(await current()).toMatchObject({
        periodStart: boundary,
        status: "readonly",
        syncError: null,
        classA: 0,
        classB: 3,
        lastSuccessAt: expect.any(Date),
      });
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      await db.delete(jobs).where(eq(jobs.dedupeKey, `r2:${id}`));
      await db.delete(storageNodes).where(eq(storageNodes.id, id));
      await db.delete(r2Budgets).where(eq(r2Budgets.accountId, node.accountId));
      await db.$client.end();
    }
  },
);

it.runIf(Boolean(url))(
  "keeps the original node and hold on ambiguous lost CreateMultipartUpload, then aborts only its exact upload after redelivery",
  async () => {
    const db = createDb(url ?? "postgres://localhost/tikhub_unused");
    const id = crypto.randomUUID();
    const fileId = crypto.randomUUID();
    const master = "ab".repeat(32);
    const signal = new AbortController().signal;
    const fixture = r2Fixture("http://localhost", "private-test");
    const objectKey = `uploads/${fileId}`;
    const sender: {
      send: (command: Parameters<S3Client["send"]>[0]) => Promise<unknown>;
    } = S3Client.prototype;
    const send = vi.spyOn(sender, "send");
    const target = eq(jobs.dedupeKey, `cleanup:${fileId}`);
    const hold = () =>
      db.select().from(r2UploadHolds).where(eq(r2UploadHolds.fileId, fileId));
    const fileState = async () =>
      (await db.select().from(mediaFiles).where(eq(mediaFiles.id, fileId)))[0];
    const take = async () => {
      const [delivery] = await db
        .update(jobs)
        .set({ runAt: new Date(0) })
        .where(and(target, eq(jobs.status, jobState.queued)))
        .returning({ id: jobs.id, deliveryId: jobs.deliveryId });
      expect(delivery).toBeDefined();
      const [task] = await claim(
        db,
        "test",
        [jobType.cleanup_object],
        1,
        delivery,
      );
      return task;
    };
    try {
      await db.insert(storageNodes).values({
        ...fixture,
        id,
        name: id,
        status: "readonly",
        accessKeyEncrypted: encryptSecret("fake", master),
        secretKeyEncrypted: encryptSecret("fake", master),
        usedBytes: 123n,
      });
      const [file] = await db
        .insert(mediaFiles)
        .values({
          id: fileId,
          storageNodeId: id,
          objectKey,
          uploadFingerprint: "f".repeat(64),
          multipartStarted: true,
          originalFilename: "test.mp4",
          mimeType: "video/mp4",
          sizeBytes: 16777216n,
        })
        .returning();
      await db.insert(r2UploadHolds).values({
        fileId,
        nodeId: id,
        period: fixture.periodStart,
        remainingA: 4,
        remainingB: 2,
      });
      await db.transaction((tx) => queueMediaCleanup(tx, file));
      const first = await take();
      const entry = { Key: objectKey, UploadId: "matched" };
      send.mockResolvedValueOnce({
        IsTruncated: false,
        Uploads: [entry, { Key: objectKey, UploadId: "uncertain" }],
      });
      await expect(cleanupObject(db, first, master, signal)).rejects.toThrow(
        "Ambiguous multipart",
      );
      expect(send).toHaveBeenCalledOnce();
      expect(send.mock.calls[0][0]).toBeInstanceOf(ListMultipartUploadsCommand);
      expect(send.mock.calls[0][0].input).toMatchObject({
        Bucket: fixture.bucket,
        Prefix: objectKey,
        MaxUploads: 2,
      });
      await withLease(db, first, (tx) =>
        failJob(tx, first, "Storage check failed"),
      );
      expect(await fileState()).toMatchObject({
        status: "deleting",
        multipartStarted: true,
      });
      expect(await hold()).toHaveLength(1);
      const next = await take();
      expect(next.deliveryId).not.toBe(first.deliveryId);
      send
        .mockResolvedValueOnce({
          IsTruncated: false,
          Uploads: [entry, { Key: `${objectKey}-other`, UploadId: "other" }],
        })
        .mockRejectedValueOnce(
          Object.assign(new Error(), { name: "NoSuchUpload" }),
        )
        .mockResolvedValueOnce({});
      await cleanupObject(db, next, master, signal);
      expect(send).toHaveBeenCalledTimes(4);
      expect(send.mock.calls[2][0]).toBeInstanceOf(AbortMultipartUploadCommand);
      expect(send.mock.calls[2][0].input).toMatchObject({
        Bucket: fixture.bucket,
        ...entry,
      });
      expect(send.mock.calls[3][0]).toBeInstanceOf(DeleteObjectCommand);
      expect(send.mock.calls[3][0].input).toMatchObject({
        Bucket: fixture.bucket,
        Key: objectKey,
      });
      expect(await hold()).toHaveLength(0);
      expect(await fileState()).toMatchObject({
        status: "deleted",
        multipartStarted: false,
      });
      expect(
        (await db.select().from(storageNodes).where(eq(storageNodes.id, id)))[0]
          .usedBytes,
      ).toBe(123n);
      expect((await db.select().from(jobs).where(target))[0].status).toBe(
        jobState.succeeded,
      );
      expect(
        await db
          .select()
          .from(r2Budgets)
          .where(eq(r2Budgets.accountId, fixture.accountId)),
      ).toMatchObject([{ kind: "a", consumed: 2 }]);
    } finally {
      vi.restoreAllMocks();
      await db.delete(jobs).where(target);
      await db.delete(mediaFiles).where(eq(mediaFiles.id, fileId));
      await db.delete(storageNodes).where(eq(storageNodes.id, id));
      await db
        .delete(r2Budgets)
        .where(eq(r2Budgets.accountId, fixture.accountId));
      await db.$client.end();
    }
  },
);

it.runIf(Boolean(url))(
  "seeds an empty cycle once, accepts only reserved in-flight uploads and protects the last requests",
  async () => {
    const db = createDb(url ?? "postgres://localhost/tikhub_unused");
    const id = crypto.randomUUID();
    const fileId = crypto.randomUUID();
    const node = r2Fixture("http://localhost", "private-test");
    const key = `uploads/${fileId}`;
    const master = "ac".repeat(32);
    const target = eq(storageNodes.id, id);
    const jobKey = eq(jobs.dedupeKey, `r2:${id}`);
    const signal = new AbortController().signal;
    const sender: {
      send: (command: Parameters<S3Client["send"]>[0]) => Promise<unknown>;
    } = S3Client.prototype;
    const send = vi.spyOn(sender, "send");
    const row = async () =>
      (await db.select().from(storageNodes).where(target))[0];
    const fetch = vi.fn();
    vi.stubGlobal("fetch", fetch);
    async function step(requests: object[], age = 0) {
      const [due] = await db
        .update(storageNodes)
        .set({
          nextSyncAt: new Date(0),
          sampleAt: age ? new Date(Date.now() - age) : undefined,
        })
        .where(target)
        .returning();
      await db.transaction((tx) => scheduleR2(tx, due));
      const [delivery] = await db
        .select({ id: jobs.id, deliveryId: jobs.deliveryId })
        .from(jobs)
        .where(and(jobKey, eq(jobs.status, jobState.queued)));
      const [job] = await claim(
        db,
        "test",
        [jobType.r2_usage_sync],
        1,
        delivery,
      );
      expect(job).toBeDefined();
      fetch.mockResolvedValueOnce(
        Response.json({
          data: { viewer: { accounts: [{ capacity: [], requests }] } },
        }),
      );
      await syncR2(db, job, master, signal);
      return row();
    }
    const ops = (requests: number) => [
      {
        dimensions: { actionType: "PutObject", actionStatus: "success" },
        sum: { requests },
      },
    ];
    try {
      await db.insert(storageNodes).values({
        ...node,
        id,
        name: id,
        operationsAt: null,
        sampleAt: null,
        classA: null,
        classB: null,
        objectBytes: null,
        analyticsEncrypted: encryptSecret("fake", master),
        accessKeyEncrypted: encryptSecret("fake", master),
        secretKeyEncrypted: encryptSecret("fake", master),
      });
      send.mockResolvedValueOnce({});
      expect(await step([])).toMatchObject({
        syncError: "missing",
        classB: null,
        operationsAt: null,
      });
      expect(await step([])).toMatchObject({
        syncError: "missing",
        classB: null,
        lastSuccessAt: null,
      });
      expect(send).toHaveBeenCalledOnce();
      expect(send.mock.calls[0][0]).toBeInstanceOf(HeadBucketCommand);
      await db.insert(mediaFiles).values({
        id: fileId,
        storageNodeId: id,
        objectKey: key,
        uploadFingerprint: "e".repeat(64),
        multipartStarted: true,
        multipartId: "known",
        originalFilename: "test.mp4",
        mimeType: "video/mp4",
        sizeBytes: 16777216n,
      });
      await db.insert(r2UploadHolds).values({
        fileId,
        nodeId: id,
        period: node.periodStart,
        remainingA: 3,
        remainingB: 2,
      });
      const page = (UploadId: string) => ({
        IsTruncated: false,
        Uploads: [{ Key: key, UploadId }],
      });
      send.mockResolvedValueOnce(page("unknown"));
      const foreign = await step(ops(2));
      expect(foreign.syncError).toBe("inventory");
      expect(r2Fresh(foreign)).toBe(false);
      expect(r2ReadFresh(foreign)).toBe(true);
      send.mockClear();
      send.mockResolvedValueOnce(page("known")).mockResolvedValueOnce({
        IsTruncated: false,
        KeyCount: 1,
        Contents: [{ Key: "movie", Size: 10 }],
      });
      const verified = await step(ops(3));
      expect(verified).toMatchObject({
        syncError: null,
        objectBytes: 10n,
      });
      expect(r2Fresh(verified)).toBe(true);
      expect(send).toHaveBeenCalledTimes(2);
      const cached = await step(ops(4), 5 * 60000);
      expect(cached).toMatchObject({
        syncError: null,
        classA: 4,
      });
      expect(cached.sampleAt?.getTime()).toBeLessThanOrEqual(
        Date.now() - 5 * 60000,
      );
      expect(send).toHaveBeenCalledTimes(2);
      await checkPages(async (pages, count) => {
        send.mockClear();
        send.mockResolvedValueOnce(page("known"));
        for (const response of pages) send.mockResolvedValueOnce(response);
        const row = await step(ops(count), 10 * 60000);
        const [{ consumed }] = await db
          .select({ consumed: r2Budgets.consumed })
          .from(r2Budgets)
          .where(
            and(
              eq(r2Budgets.accountId, node.accountId),
              eq(r2Budgets.kind, "a"),
            ),
          );
        const cursors = send.mock.calls.flatMap(([command]) =>
          command instanceof ListObjectsV2Command
            ? [command.input.ContinuationToken]
            : [],
        );
        return { row, consumed, cursors };
      });
      send.mockClear();
      const blocked = await step(ops(899896), 10 * 60000);
      expect(blocked.syncError).toBe("budget");
      expect(r2Fresh(blocked)).toBe(false);
      expect(r2ReadFresh(blocked)).toBe(true);
      expect(send).not.toHaveBeenCalled();
    } finally {
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      await db.delete(jobs).where(jobKey);
      await db.delete(mediaFiles).where(eq(mediaFiles.id, fileId));
      await db.delete(storageNodes).where(target);
      await db.delete(r2Budgets).where(eq(r2Budgets.accountId, node.accountId));
      await db.$client.end();
    }
  },
);

async function checkPages(
  run: (
    pages: object[],
    count: number,
  ) => Promise<{
    row: typeof storageNodes.$inferSelect;
    consumed: number;
    cursors: (string | undefined)[];
  }>,
) {
  const page = (start: number, size: number, token?: string) => ({
    IsTruncated: !!token,
    NextContinuationToken: token,
    KeyCount: size,
    Contents: Array.from({ length: size }, (_, i) => ({
      Key: String(start + i).padStart(6, "0"),
      Size: 3,
    })),
  });
  const first = page(0, 1000, "more");
  const result = await run([first, page(1000, 1)], 5);
  expect(result.cursors).toEqual([undefined, "more"]);
  expect(result.row).toMatchObject({
    syncError: null,
    objectBytes: 3003n,
  });
  const repeated = await run([first, page(1000, 2, "more")], 5);
  expect(repeated.consumed - result.consumed).toBe(3);
  expect(repeated.row.syncError).toBe("inventory");
  expect(repeated.cursors).toEqual([undefined, "more"]);
  const duplicate = await run([first, page(999, 1)], 5);
  expect(duplicate.row).toMatchObject({
    syncError: "inventory",
    objectBytes: 3003n,
  });
  const overLimit = await run(
    Array.from({ length: 8 }, (_, i) => page(i, 1, String(i + 1))),
    5,
  );
  expect(overLimit.row.syncError).toBe("inventory");
  expect(overLimit.cursors).toHaveLength(8);
  // Three A are committed to the accepted upload. The two remaining calls cover only uploads and the first page.
  const blocked = await run([first], 899895);
  expect(blocked.cursors).toEqual([undefined]);
  expect(blocked.consumed - overLimit.consumed).toBe(2);
  expect(blocked.row).toMatchObject({
    syncError: "budget",
    objectBytes: 3003n,
  });
  expect(r2ReadFresh(blocked.row)).toBe(true);
}
