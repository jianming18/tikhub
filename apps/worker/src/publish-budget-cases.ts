import {
  type Db,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  publishRecords,
  queuedR2Reads,
  socialAccounts,
  storageNodes,
} from "@tikhub/db";
import { PlatformBudgetExceeded } from "@tikhub/redis";
import {
  mediaFileStatusSchema,
  platformEndpointSchema,
  platformSchema,
  publishStatusSchema,
  uploadScopes,
  utcDay,
} from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { failJob } from "./job-registry.js";
import { publishVideo } from "./publishing.js";
import { claim, withLease } from "./queue.js";
import * as redis from "./redis.js";

export function publishBudgetCases(
  db: Db,
  id: (name: string) => string,
  master: string,
) {
  it("requeues a local publish-init refusal without crossing the submission boundary", async () => {
    const userId = id("user"),
      mediaFileId = id("budget-video"),
      socialAccountId = id("budget-channel"),
      publishRecordId = id("budget-record");
    const platform = platformSchema.enum.youtube;
    await db.insert(socialAccounts).values({
      id: socialAccountId,
      userId,
      platform,
      platformAccountId: socialAccountId,
      username: "budget",
      displayName: "Budget",
      grantedScopes: [uploadScopes.youtube],
      accessTokenEncrypted: encryptSecret("local-fixture", master),
    });
    await db.insert(mediaFiles).values({
      id: mediaFileId,
      userId,
      storageNodeId: id("node"),
      objectKey: mediaFileId,
      originalFilename: "budget.mp4",
      mimeType: "video/mp4",
      sizeBytes: 4n,
      status: mediaFileStatusSchema.enum.ready,
    });
    await db.insert(publishRecords).values({
      id: publishRecordId,
      userId,
      socialAccountId,
      mediaFileId,
      platform,
      title: "Local budget",
      status: publishStatusSchema.enum.queued,
      scheduledAt: new Date(),
      quotaDate: utcDay(),
      platformParams: {
        youtube: {
          categoryId: "22",
          visibility: "unlisted",
          madeForKids: false,
          containsSyntheticMedia: true,
        },
      },
    });
    const demand = async () =>
      (
        await db
          .select({ reads: queuedR2Reads() })
          .from(storageNodes)
          .where(eq(storageNodes.id, id("node")))
      )[0].reads;
    const queued = await demand();
    expect(queued).toBeGreaterThanOrEqual(1);
    const later = new Date(Date.now() + 60 * 86400000);
    await db
      .update(publishRecords)
      .set({ scheduledAt: later, quotaDate: utcDay(later) })
      .where(eq(publishRecords.id, publishRecordId));
    expect(await demand()).toBe(queued - 1);
    await db
      .update(publishRecords)
      .set({ scheduledAt: new Date(), quotaDate: utcDay() })
      .where(eq(publishRecords.id, publishRecordId));
    expect(await demand()).toBe(queued);
    const type = jobType.publish_video;
    const [row] = await db
      .insert(jobs)
      .values({
        id: id("budget-job"),
        type,
        payload: { userId, publishRecordId },
      })
      .returning();
    const [job] = await claim(db, id("budget-worker"), [type], 1, row);
    const gate = vi.fn().mockRejectedValue(new PlatformBudgetExceeded());
    const mock = vi.spyOn(redis, "workerPlatformGate").mockReturnValue(gate);
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    try {
      await expect(
        publishVideo(db, job, master, new AbortController().signal),
      ).rejects.toBeInstanceOf(PlatformBudgetExceeded);
      expect(gate).toHaveBeenCalledWith(
        platformEndpointSchema.enum.publish_init,
        expect.any(AbortSignal),
      );
      expect(send).not.toHaveBeenCalled();
      await withLease(db, job, (tx) => failJob(tx, job, "budget"));
      const [retry] = await db.select().from(jobs).where(eq(jobs.id, row.id));
      expect(retry.status).toBe(jobState.queued);
      expect(retry.deliveryId).not.toBe(row.deliveryId);
      const [record] = await db
        .select()
        .from(publishRecords)
        .where(eq(publishRecords.id, publishRecordId));
      expect(record.status).toBe(publishStatusSchema.enum.queued);
    } finally {
      mock.mockRestore();
      vi.unstubAllGlobals();
      await db.delete(jobs).where(eq(jobs.id, row.id));
      await db
        .delete(publishRecords)
        .where(eq(publishRecords.id, publishRecordId));
      await db.delete(mediaFiles).where(eq(mediaFiles.id, mediaFileId));
      await db
        .delete(socialAccounts)
        .where(eq(socialAccounts.id, socialAccountId));
    }
  });
}
