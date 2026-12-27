import { randomUUID } from "node:crypto";
import {
  attemptYoutubeRevocation,
  createDb,
  detachAccounts,
  expireYoutubeRevocations,
  jobState,
  jobs,
  jobType,
  quotaTiers,
  socialAccounts,
  users,
  youtubeDailyReports,
  youtubeRevocationPending,
  youtubeRevocations,
} from "@tikhub/db";
import { PlatformRequestError, platformAdapters } from "@tikhub/platforms";
import {
  platformSchema,
  socialAccountStatusSchema,
  userStatusSchema,
  WORKER_FAILURE_CODES,
} from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { syncAccount } from "./accounts.js";
import { failJob } from "./job-registry.js";
import { maintain, readScheduler } from "./maintenance.js";
import { claim, withLease } from "./queue.js";
import { closeRedis } from "./redis.js";
import { revokeYoutube } from "./youtube-revocation.js";

const url = process.env.TIKHUB_REVOCATION_TEST_DATABASE_URL;
const master = "14".repeat(32);
describe.runIf(!!url)("YouTube disconnect and revocation", () => {
  const db = createDb(url ?? "postgres://localhost/tikhub_unused");
  const owner = randomUUID(),
    other = randomUUID(),
    channel = randomUUID();
  const ids: string[] = [];
  beforeAll(async () => {
    const [tier] = await db
      .select()
      .from(quotaTiers)
      .where(eq(quotaTiers.isDefault, true));
    await db.insert(users).values(
      [owner, other].map((id) => ({
        id,
        email: `${id}@example.test`,
        name: "Test",
        tierId: tier.id,
      })),
    );
  });
  afterAll(async () => {
    await db.delete(users).where(inArray(users.id, [owner, other]));
    if (ids.length) await db.delete(jobs).where(inArray(jobs.id, ids));
    closeRedis();
    await db.$client.end();
  });
  async function bind(userId: string, channelId = channel) {
    const id = randomUUID();
    await db.insert(socialAccounts).values({
      id,
      userId,
      platform: platformSchema.enum.youtube,
      platformAccountId: channelId,
      displayName: "User",
      username: "test",
      accessTokenEncrypted: encryptSecret("access", master),
      refreshTokenEncrypted: encryptSecret("refresh", master),
    });
    return id;
  }
  const pending = () =>
    db.transaction((tx) => youtubeRevocationPending(tx, channel));
  it("rolls back the intent, scopes deletion and suppresses duplicate sends after success", async () => {
    const id = await bind(owner);
    expect(await db.transaction((tx) => detachAccounts(tx, other, id))).toEqual(
      [],
    );
    await expect(
      db.transaction(async (tx) => {
        await detachAccounts(tx, owner, id);
        throw new Error("rollback");
      }),
    ).rejects.toThrow("rollback");
    expect(await pending()).toBe(false);
    const [job] = await db.transaction((tx) => detachAccounts(tx, owner, id));
    ids.push(job);
    expect(await pending()).toBe(true);
    const [entry] = await db.select().from(jobs).where(eq(jobs.id, job));
    expect(entry.payload).toEqual({});
    const send = vi.fn(async () => {});
    await attemptYoutubeRevocation(db, job, master, send);
    await attemptYoutubeRevocation(db, job, master, send);
    expect(send).toHaveBeenCalledExactlyOnceWith("refresh");
    expect(await pending()).toBe(false);
  });
  it("survives deletion of the owner, serializes attempts and lets a worker finish a transient failure", async () => {
    await bind(other);
    const [job] = await db.transaction(async (tx) => {
      const ids = await detachAccounts(tx, other);
      await tx.delete(users).where(eq(users.id, other));
      return ids;
    });
    ids.push(job);
    const fail = vi.fn(async () => {
      throw new Error("timeout");
    });
    await Promise.allSettled([
      attemptYoutubeRevocation(db, job, master, fail),
      attemptYoutubeRevocation(db, job, master, fail),
    ]);
    expect(fail).toHaveBeenCalledTimes(1);
    expect(await pending()).toBe(true);
    await db
      .update(youtubeRevocations)
      .set({ leasedUntil: new Date(0) })
      .where(eq(youtubeRevocations.jobId, job));
    const [task] = await db
      .update(jobs)
      .set({ runAt: sql`now()` })
      .where(eq(jobs.id, job))
      .returning();
    const [claimed] = await claim(
      db,
      randomUUID(),
      [jobType.revoke_youtube],
      1,
      { id: job, deliveryId: task.deliveryId },
    );
    const fetch = vi.fn(async () => new Response(""));
    vi.stubGlobal("fetch", fetch);
    try {
      await revokeYoutube(db, claimed, master, new AbortController().signal);
      expect(fetch).toHaveBeenCalledTimes(1);
      expect(await pending()).toBe(false);
      const [done] = await db.select().from(jobs).where(eq(jobs.id, job));
      expect(done.status).toBe(jobState.succeeded);
    } finally {
      vi.unstubAllGlobals();
    }
  });
  it("erases the credential when retries are exhausted", async () => {
    const account = await bind(owner);
    const [job] = await db.transaction((tx) =>
      detachAccounts(tx, owner, account),
    );
    ids.push(job);
    const [task] = await db
      .update(jobs)
      .set({ runAt: sql`now()`, maxAttempts: 1 })
      .where(eq(jobs.id, job))
      .returning();
    const [claimed] = await claim(
      db,
      randomUUID(),
      [jobType.revoke_youtube],
      1,
      { id: job, deliveryId: task.deliveryId },
    );
    await withLease(db, claimed, (tx) =>
      failJob(tx, claimed, WORKER_FAILURE_CODES.TASK_EXECUTION_FAILED),
    );
    expect(await pending()).toBe(false);
    const [done] = await db.select().from(jobs).where(eq(jobs.id, job));
    expect(done.status).toBe(jobState.failed);
  });

  it("purges expired credentials even when the queue is paused", async () => {
    const account = await bind(owner);
    const [job] = await db.transaction((tx) =>
      detachAccounts(tx, owner, account),
    );
    ids.push(job);
    await db
      .update(youtubeRevocations)
      .set({ expiresAt: new Date(0) })
      .where(eq(youtubeRevocations.jobId, job));
    await expireYoutubeRevocations(db);
    expect(await pending()).toBe(false);
    const [done] = await db.select().from(jobs).where(eq(jobs.id, job));
    expect(done.status).toBe(jobState.failed);
  });

  it("checks a disabled, paused channel without resuming sync and clears reports on confirmed revocation", async () => {
    const account = await bind(owner, randomUUID());
    await db
      .update(users)
      .set({ status: userStatusSchema.enum.disabled })
      .where(eq(users.id, owner));
    await db
      .update(socialAccounts)
      .set({
        paused: true,
        refreshTokenEncrypted: null,
        nextAuthorizationCheckAt: new Date(0),
        lastSyncedAt: new Date(),
      })
      .where(eq(socialAccounts.id, account));
    await db.insert(youtubeDailyReports).values({
      socialAccountId: account,
      reportDate: "2026-01-01",
      views: 2,
      minutes: 1,
      gained: 0,
      lost: 0,
      likes: 1,
      comments: 0,
      shares: 0,
      collectedAt: new Date(),
    });
    const settings = await readScheduler(db, {
      WORKER_PUBLISH_CONCURRENCY: 1,
      WORKER_CLEANUP_CONCURRENCY: 1,
      WORKER_SYNC_CONCURRENCY: 1,
    });
    await Promise.all([maintain(db, settings), maintain(db, settings)]);
    const tasks = await db
      .select()
      .from(jobs)
      .where(sql`${jobs.payload}->>'socialAccountId'=${account}`);
    expect(tasks).toHaveLength(1);
    const [task] = tasks;
    ids.push(task.id);
    expect(task.payload.authorizationOnly).toBe(true);
    const [job] = await claim(db, randomUUID(), [jobType.sync_account], 1, {
      id: task.id,
      deliveryId: task.deliveryId,
    });
    const identity = vi
      .spyOn(platformAdapters.youtube, "identity")
      .mockRejectedValue(new PlatformRequestError(401, "invalid_grant"));
    try {
      await syncAccount(db, job, master, new AbortController().signal);
      expect(identity).toHaveBeenCalledTimes(1);
      expect(
        await db
          .select()
          .from(youtubeDailyReports)
          .where(eq(youtubeDailyReports.socialAccountId, account)),
      ).toHaveLength(0);
      const [row] = await db
        .select()
        .from(socialAccounts)
        .where(eq(socialAccounts.id, account));
      expect(row).toMatchObject({
        paused: true,
        status: socialAccountStatusSchema.enum.reauth_required,
        grantedScopes: null,
        nextSyncAt: null,
        displayName: "",
      });
    } finally {
      identity.mockRestore();
    }
  });
});
