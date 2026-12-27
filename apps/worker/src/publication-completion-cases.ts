import { type Db, jobs, jobType, publishRecords } from "@tikhub/db";
import { platformSchema, publishStatusSchema, utcDay } from "@tikhub/shared";
import { eq, sql } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { failJob } from "./job-registry.js";
import { pollPublication } from "./publishing.js";
import { claim, withLease } from "./queue.js";

export function publicationCompletionCases(
  db: Db,
  id: (name: string) => string,
  master: string,
) {
  it("stops polling on the fifth consecutive error without resubmitting", async () => {
    const recordId = id("uncertain"),
      userId = id("user"),
      type = jobType.poll_publish_status;
    await db.insert(publishRecords).values({
      id: recordId,
      userId,
      mediaFileId: id("file"),
      socialAccountId: id("account"),
      platform: platformSchema.enum.tiktok,
      platformPostId: "publish-id",
      status: publishStatusSchema.enum.platform_accepted,
      title: "Unknown",
      scheduledAt: new Date(),
      quotaDate: utcDay(),
      platformParams: {},
    });
    const [row] = await db
      .insert(jobs)
      .values({
        id: id("uncertain-poll"),
        type,
        maxAttempts: 90,
        payload: { publishRecordId: recordId, userId },
      })
      .returning();
    try {
      for (let n = 1; n <= 5; n++) {
        const [delivery] = await db
          .update(jobs)
          .set({ runAt: sql`now()` })
          .where(eq(jobs.id, row.id))
          .returning();
        const [job] = await claim(db, id("poll"), [type], 1, delivery);
        await withLease(db, job, (tx) => failJob(tx, job, "timeout"));
        const [result] = await db
          .select()
          .from(jobs)
          .where(eq(jobs.id, row.id));
        expect(result.status).toBe(n === 5 ? "failed" : "queued");
        const [post] = await db
          .select()
          .from(publishRecords)
          .where(eq(publishRecords.id, recordId));
        expect(post.status).toBe(
          n === 5 ? "manual_review" : "platform_accepted",
        );
      }
    } finally {
      await db.delete(jobs).where(eq(jobs.id, row.id));
      await db.delete(publishRecords).where(eq(publishRecords.id, recordId));
    }
  });
  it.each([true, false])(
    "keeps the original TikTok completion when a later public ID is available: %s",
    async (visible) => {
      const recordId = id("post-result"),
        jobId = id("post-poll"),
        status = publishStatusSchema.enum;
      const userId = id("user"),
        type = jobType.poll_publish_status;
      await db.insert(publishRecords).values({
        id: recordId,
        userId,
        mediaFileId: id("file"),
        socialAccountId: id("account"),
        platform: platformSchema.enum.tiktok,
        platformPostId: "publish-id",
        status: status.platform_accepted,
        title: "Confirm",
        scheduledAt: new Date(),
        quotaDate: utcDay(),
        platformParams: {
          tiktok: {
            visibility: "public",
            disableComments: true,
            disableDuet: true,
            disableStitch: true,
          },
        },
      });
      const [row] = await db
        .insert(jobs)
        .values({
          id: jobId,
          type,
          maxAttempts: 2,
          payload: { userId, publishRecordId: recordId, pollFailures: 4 },
        })
        .returning();
      const send = vi
        .fn()
        .mockResolvedValueOnce(
          Response.json({
            error: { code: "ok" },
            data: { status: "PUBLISH_COMPLETE" },
          }),
        )
        .mockResolvedValueOnce(
          Response.json({
            error: { code: "ok" },
            data: {
              status: "PUBLISH_COMPLETE",
              publicaly_available_post_id: ["998877"],
            },
          }),
        );
      vi.stubGlobal("fetch", send);
      async function read() {
        const [r] = await db
          .select()
          .from(publishRecords)
          .where(eq(publishRecords.id, recordId));
        return r;
      }
      try {
        const [first] = await claim(db, id("poll"), [type], 1, row);
        await pollPublication(db, first, master, new AbortController().signal);
        const completed = await read();
        expect(completed.submissionCompletedAt).toBeInstanceOf(Date);
        expect(completed).toMatchObject({
          status: status.platform_accepted,
          platformPostId: "publish-id",
          publishedAt: null,
        });
        const [next] = await db
          .update(jobs)
          .set({ runAt: sql`now()` })
          .where(eq(jobs.id, jobId))
          .returning();
        expect(next.payload.pollFailures).toBe(0);
        const [last] = await claim(db, id("poll"), [type], 1, next);
        if (visible)
          await pollPublication(db, last, master, new AbortController().signal);
        else await withLease(db, last, (tx) => failJob(tx, last, "timeout"));
        const final = await read();
        expect(final.submissionCompletedAt).toEqual(
          completed.submissionCompletedAt,
        );
        expect(final.status).toBe(
          visible ? status.published : status.platform_accepted,
        );
        expect(final.platformPostId).toBe(visible ? "998877" : "publish-id");
        expect(Boolean(final.publishedAt)).toBe(visible);
      } finally {
        vi.unstubAllGlobals();
        await db.delete(jobs).where(eq(jobs.id, jobId));
        await db.delete(publishRecords).where(eq(publishRecords.id, recordId));
      }
    },
  );
}
