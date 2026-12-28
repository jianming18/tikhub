import {
  type Db,
  jobs,
  jobType,
  mediaFiles,
  publishRecords,
  scheduleMediaRetention,
  storageNodes,
  systemSettings,
} from "@tikhub/db";
import {
  mediaFileStatusSchema,
  platformSchema,
  publishStatusSchema,
  utcDay,
} from "@tikhub/shared";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";
import { failJob } from "./job-registry.js";
import { maintain, readScheduler } from "./maintenance.js";
import { claim, type Job, withLease } from "./queue.js";
import { cleanupObject } from "./storage.js";

export function retentionCleanupCase(
  db: Db,
  id: (name: string) => string,
  master: string,
  env: Parameters<typeof readScheduler>[1],
  deletes: string[],
) {
  const media = mediaFileStatusSchema.enum;
  const source = (key: string) => ({
    id: id(key),
    userId: id("user"),
    storageNodeId: id("node"),
    objectKey: id(`${key}.mp4`),
    originalFilename: "retention.mp4",
    mimeType: "video/mp4",
    sizeBytes: 4n,
    status: media.ready,
  });
  it("waits five minutes for zero-day retention and debits capacity once after retry", async ({
    onTestFinished,
  }) => {
    const policy = eq(systemSettings.key, "storage_policy");
    const [original] = await db.select().from(systemSettings).where(policy);
    await db
      .update(systemSettings)
      .set({ valueJson: { cleanupAfterDays: 0 } })
      .where(policy);
    onTestFinished(async () => {
      await db
        .update(systemSettings)
        .set({ valueJson: original.valueJson })
        .where(policy);
    });
    await db
      .update(storageNodes)
      .set({ usedBytes: 12n })
      .where(eq(storageNodes.id, id("node")));
    await db.insert(mediaFiles).values({
      ...source("retention-file"),
      objectKey: id("retention.mp4"),
      thumbnailKey: id("retention.jpg"),
      thumbnailSizeBytes: 3n,
      createdAt: new Date(Date.now() - 3 * 86400000),
      deleteAfterAt: new Date(Date.now() - 1000),
    });
    const settings = await readScheduler(db, env);
    const status = publishStatusSchema.enum;
    const file = eq(mediaFiles.id, id("retention-file"));
    const scheduledAt = new Date(Date.now() + 86400000);
    const target = {
      userId: id("user"),
      socialAccountId: id("account"),
      mediaFileId: id("retention-file"),
      platform: platformSchema.enum.tiktok,
      scheduledAt,
      quotaDate: utcDay(scheduledAt),
    };
    const deadline = async () =>
      (await db.select().from(mediaFiles).where(file))[0].deleteAfterAt;
    const expired = await deadline();
    await db
      .insert(publishRecords)
      .values({ ...target, id: id("first"), status: status.published });
    await db.insert(publishRecords).values({
      ...target,
      id: id("second"),
      platform: platformSchema.enum.youtube,
      status: status.queued,
    });
    for (const result of [status.queued, status.running]) {
      await db
        .update(publishRecords)
        .set({ status: result })
        .where(eq(publishRecords.id, id("second")));
      await db.transaction((tx) =>
        scheduleMediaRetention(tx, target.mediaFileId),
      );
      expect(await deadline()).toEqual(expired);
      await maintain(db, settings);
      expect((await db.select().from(mediaFiles).where(file))[0].status).toBe(
        media.ready,
      );
    }
    await db
      .update(publishRecords)
      .set({ status: status.cancelled })
      .where(eq(publishRecords.id, id("second")));
    const start = Date.now();
    await db.transaction((tx) =>
      scheduleMediaRetention(tx, target.mediaFileId),
    );
    const expiresAt = (await deadline())?.getTime();
    expect(expiresAt).toBeGreaterThanOrEqual(start + 300_000 - 1000);
    expect(expiresAt).toBeLessThanOrEqual(Date.now() + 300_000 + 1000);
    await maintain(db, settings);
    expect((await db.select().from(mediaFiles).where(file))[0].status).toBe(
      media.ready,
    );
    await db.update(mediaFiles).set({ deleteAfterAt: expired }).where(file);
    await maintain(db, settings);
    const [job] = await claim(db, id("retention"), [jobType.cleanup_object], 1);
    const clean = (task: Job) =>
      cleanupObject(db, task, master, new AbortController().signal);
    await expect(clean(job)).rejects.toMatchObject({
      $metadata: { httpStatusCode: 403 },
    });
    const [pending] = await db
      .select({ status: mediaFiles.status, used: storageNodes.usedBytes })
      .from(mediaFiles)
      .innerJoin(storageNodes, eq(storageNodes.id, mediaFiles.storageNodeId))
      .where(eq(mediaFiles.id, id("retention-file")));
    expect(pending).toEqual({ status: media.deleting, used: 12n });
    await withLease(db, job, (tx) => failJob(tx, job, "DELETE_REJECTED"));
    await db
      .update(jobs)
      .set({ runAt: new Date(0) })
      .where(eq(jobs.id, job.id));
    const [retry] = await claim(db, id("retry"), [jobType.cleanup_object], 1);
    expect(retry.id).toBe(job.id);
    await clean(retry);
    const count = deletes.length;
    await clean(retry);
    expect(deletes).toHaveLength(count);
    const [node] = await db
      .select()
      .from(storageNodes)
      .where(eq(storageNodes.id, id("node")));
    expect(node.usedBytes).toBe(5n);
    expect(deletes.at(-2)).toBe(`/video-fixture/${id("retention.jpg")}`);
    expect(deletes.at(-1)).toBe(`/video-fixture/${id("retention.mp4")}`);
  });

  it("applies zero-day retention to failed, cancelled and accepted records and ages unreferenced uploads separately", async ({
    onTestFinished,
  }) => {
    const policy = eq(systemSettings.key, "storage_policy");
    const [original] = await db.select().from(systemSettings).where(policy);
    onTestFinished(async () => {
      await db
        .update(systemSettings)
        .set({ valueJson: original.valueJson })
        .where(policy);
    });
    await db
      .update(systemSettings)
      .set({
        valueJson: { cleanupAfterDays: 0, unpublishedCleanupAfterDays: 2 },
      })
      .where(policy);
    const settings = await readScheduler(db, env);
    const status = publishStatusSchema.enum;
    const age = new Date(Date.now() - 36 * 3600000);
    const read = async (key: string) =>
      (
        await db
          .select()
          .from(mediaFiles)
          .where(eq(mediaFiles.id, id(key)))
      )[0];
    await db.insert(mediaFiles).values({ ...source("unused"), createdAt: age });
    const results = [status.failed, status.cancelled, status.platform_accepted];
    const start = Date.now();
    for (const result of results) {
      const file = source(result);
      await db
        .insert(mediaFiles)
        .values({ ...file, createdAt: new Date(Date.now() - 3 * 86400000) });
      const scheduledAt = new Date();
      await db.insert(publishRecords).values({
        id: id(`only-${result}`),
        mediaFileId: file.id,
        userId: file.userId,
        socialAccountId: id("account"),
        platform: platformSchema.enum.tiktok,
        scheduledAt,
        quotaDate: utcDay(scheduledAt),
        status: result,
      });
      await db.transaction((tx) => scheduleMediaRetention(tx, file.id));
      const deadline = (await read(result)).deleteAfterAt?.getTime();
      expect(deadline).toBeGreaterThanOrEqual(start + 299000);
      expect(deadline).toBeLessThanOrEqual(Date.now() + 301000);
    }
    await maintain(db, settings);
    expect((await read("unused")).status).toBe(media.ready);
    for (const result of results) {
      expect((await read(result)).status).toBe(media.ready);
      await db
        .update(mediaFiles)
        .set({ deleteAfterAt: new Date(0) })
        .where(eq(mediaFiles.id, id(result)));
    }
    await db
      .update(mediaFiles)
      .set({ createdAt: new Date(Date.now() - 49 * 3600000) })
      .where(eq(mediaFiles.id, id("unused")));
    await maintain(db, settings);
    for (const key of [...results, "unused"])
      expect((await read(key)).status).toBe(media.deleting);
    await db
      .update(systemSettings)
      .set({ valueJson: { unpublishedCleanupAfterDays: 0 } })
      .where(policy);
    await db
      .insert(mediaFiles)
      .values([{ ...source("fallback"), createdAt: age }, source("fresh")]);
    await maintain(db, settings);
    expect((await read("fallback")).status).toBe(media.deleting);
    expect((await read("fresh")).status).toBe(media.ready);
  });
}
