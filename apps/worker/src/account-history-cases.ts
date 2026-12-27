import {
  type Db,
  jobState,
  jobs,
  jobType,
  publishRecords,
  socialAccountMetricsDaily,
  socialAccounts,
  videoPerformanceSnapshots,
} from "@tikhub/db";
import {
  platformSchema,
  publishStatusSchema,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { syncAccount } from "./accounts.js";
import { maintain, readScheduler } from "./maintenance.js";
import { claim } from "./queue.js";
import {
  collectAccountVideos,
  persistAccountVideos,
  persistFailedVideos,
} from "./video-insights.js";

export function accountHistoryTests(
  db: Db,
  id: (name: string) => string,
  master: string,
  env: Parameters<typeof readScheduler>[1],
) {
  const publication = publishStatusSchema.enum;
  it("rechecks local and external works, preserves data on transient failure and purges revoked data", async () => {
    const socialAccountId = id("visibility");
    const owner = id("user");
    const platform = platformSchema.enum.tiktok;
    const [account] = await db
      .insert(socialAccounts)
      .values({
        id: socialAccountId,
        userId: owner,
        platform,
        platformAccountId: "visible",
        username: "local",
        displayName: "local",
        alias: "mine",
        grantedScopes: ["user.info.basic", "video.list"],
        accessTokenEncrypted: encryptSecret("local-fixture", master),
      })
      .returning();
    const at = new Date();
    await db.insert(publishRecords).values({
      id: id("owned"),
      userId: owner,
      mediaFileId: id("file"),
      socialAccountId,
      platform,
      status: publication.published,
      platformPostId: "local",
      scheduledAt: at,
      publishedAt: at,
      quotaDate: at.toISOString().slice(0, 10),
    });
    const read = () =>
      db
        .select()
        .from(videoPerformanceSnapshots)
        .where(eq(videoPerformanceSnapshots.socialAccountId, socialAccountId));
    const record = () =>
      db
        .select()
        .from(publishRecords)
        .where(eq(publishRecords.id, id("owned")));
    let available = true;
    let malformed = false;
    const fetch = vi.fn(async (_url: URL | string, init: RequestInit) => {
      const ids: string[] = JSON.parse(String(init.body)).filters
        ?.video_ids ?? ["external", "local"];
      if (malformed) return Response.json({ data: {} });
      return Response.json({
        error: { code: "ok" },
        data: {
          has_more: false,
          videos: available
            ? ids.map((id) => ({
                id,
                view_count: 0,
                is_aigc: false,
                width: 720,
                height: 1280,
                video_description: "detail",
                duration: 20,
                share_url: "https://www.tiktok.com/video/1",
              }))
            : [],
        },
      });
    });
    async function refresh() {
      for await (const page of collectAccountVideos(
        db,
        account,
        "fixture",
        new AbortController().signal,
      ))
        await db.transaction((tx) => persistAccountVideos(tx, account, page));
    }
    vi.stubGlobal("fetch", fetch);
    try {
      await refresh();
      expect(await read()).toHaveLength(2);
      expect(
        (await read()).find((row) => row.platformVideoId === "local"),
      ).toMatchObject({
        publishRecordId: id("owned"),
        platformDetails: {
          isAigc: false,
          width: 720,
          height: 1280,
          durationSeconds: 20,
          description: "detail",
        },
      });
      malformed = true;
      await expect(refresh()).rejects.toThrow();
      expect(await read()).toHaveLength(2);
      malformed = false;
      available = false;
      await refresh();
      await db.transaction((tx) =>
        persistFailedVideos(tx, account, new Date()),
      );
      expect(await read()).toHaveLength(0);
      expect((await record())[0]).toMatchObject({
        platformUnavailable: true,
        status: publication.published,
      });
      available = true;
      await refresh();
      expect((await record())[0].platformUnavailable).toBe(false);
      expect(await read()).toHaveLength(2);
      await db.insert(jobs).values({
        id: id("revoke"),
        type: jobType.sync_account,
        payload: { socialAccountId },
      });
      const [job] = await claim(
        db,
        id("revoke-worker"),
        [jobType.sync_account],
        1,
      );
      vi.stubGlobal(
        "fetch",
        vi.fn(async () =>
          Response.json(
            { error: { code: "access_token_invalid" } },
            { status: 401 },
          ),
        ),
      );
      await syncAccount(db, job, master, new AbortController().signal);
      expect(await read()).toHaveLength(0);
      const [changed] = await db
        .select()
        .from(socialAccounts)
        .where(eq(socialAccounts.id, socialAccountId));
      expect(changed).toMatchObject({
        status: socialAccountStatusSchema.enum.reauth_required,
        alias: "mine",
        videoCursor: null,
        grantedScopes: null,
        nextSyncAt: null,
      });
      expect(changed.accessTokenEncrypted).not.toBe(
        account.accessTokenEncrypted,
      );
      expect(await record()).toHaveLength(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  async function setup(name: string) {
    const socialAccountId = id(name);
    await db.insert(socialAccounts).values({
      id: socialAccountId,
      userId: id("user"),
      platform: platformSchema.enum.tiktok,
      platformAccountId: name,
      username: "before",
      displayName: "before",
      grantedScopes: ["user.info.basic", "video.list"],
      videoCursor: "400",
      accessTokenEncrypted: encryptSecret("local-fixture", master),
    });
    const read = async () =>
      (
        await db
          .select()
          .from(socialAccounts)
          .where(eq(socialAccounts.id, socialAccountId))
      )[0];
    const identity = () =>
      Response.json({
        error: { code: "ok" },
        data: { user: { open_id: name, display_name: "after" } },
      });
    const run = async (fetch: typeof globalThis.fetch, scheduled = false) => {
      if (!scheduled)
        await db.insert(jobs).values({
          id: id(`${name}-job`),
          type: jobType.sync_account,
          payload: { socialAccountId },
        });
      const [job] = await claim(db, id(name), [jobType.sync_account], 1);
      expect(job.payload.socialAccountId).toBe(socialAccountId);
      vi.stubGlobal("fetch", fetch);
      try {
        await syncAccount(db, job, master, new AbortController().signal);
      } finally {
        vi.unstubAllGlobals();
      }
    };
    return { read, identity, run, socialAccountId };
  }

  it("checks inactive authorization once without starting history or writing metrics", async () => {
    const { read, identity, run, socialAccountId } = await setup("inactive");
    await db
      .update(socialAccounts)
      .set({ nextAuthorizationCheckAt: new Date(0) })
      .where(eq(socialAccounts.id, socialAccountId));
    const settings = await readScheduler(db, env);
    await Promise.all([maintain(db, settings), maintain(db, settings)]);
    const get = vi.fn(async () => identity());
    await run(get, true);
    expect(get).toHaveBeenCalledTimes(1);
    expect(await read()).toMatchObject({
      lastSyncedAt: null,
      displayName: "before",
      videoCursor: "400",
    });
    expect(
      await db
        .select()
        .from(socialAccountMetricsDaily)
        .where(eq(socialAccountMetricsDaily.socialAccountId, socialAccountId)),
    ).toHaveLength(0);
  });

  it("expires only the cached bearer on the first unauthorized read when a refresh token exists", async () => {
    const { read, run, socialAccountId } = await setup("early-expiry");
    await db
      .update(socialAccounts)
      .set({ refreshTokenEncrypted: encryptSecret("rotate", master) })
      .where(eq(socialAccounts.id, socialAccountId));
    await expect(
      run(
        vi.fn(async () =>
          Response.json(
            { error: { code: "access_token_invalid" } },
            { status: 401 },
          ),
        ),
      ),
    ).rejects.toThrow();
    expect(await read()).toMatchObject({
      status: socialAccountStatusSchema.enum.active,
      tokenExpiresAt: new Date(0),
      videoCursor: "400",
    });
    await db
      .update(jobs)
      .set({ status: jobState.failed })
      .where(eq(jobs.id, id("early-expiry-job")));
  });

  it("keeps the profile active when TikTok withdraws only video access", async () => {
    const { read, identity, run } = await setup("partial");
    await run(
      vi
        .fn()
        .mockResolvedValueOnce(identity())
        .mockResolvedValueOnce(
          Response.json(
            { error: { code: "scope_not_authorized" } },
            { status: 401 },
          ),
        ),
    );
    expect(await read()).toMatchObject({
      status: socialAccountStatusSchema.enum.active,
      grantedScopes: ["user.info.basic"],
      videoCursor: null,
      displayName: "after",
    });
  });

  it.each(["invalid_params", "cycle", "rate_limit_exceeded"])(
    "recovers from %s without losing a valid continuation",
    async (reason) => {
      const { read, identity, run } = await setup(reason);
      const page = (cursor: number) =>
        Response.json({
          data: { videos: [], has_more: true, cursor },
          error: { code: "ok" },
        });
      const get = vi
        .fn()
        .mockResolvedValueOnce(identity())
        .mockResolvedValueOnce(page(500))
        .mockResolvedValueOnce(
          reason === "cycle"
            ? page(400)
            : Response.json({ error: { code: reason } }),
        );
      await expect(run(get)).rejects.toThrow();
      expect((await read()).videoCursor).toBe(
        reason === "rate_limit_exceeded" ? "400" : null,
      );
      expect((await read()).lastSyncedAt).toBeNull();
      await db
        .update(jobs)
        .set({ status: jobState.failed })
        .where(eq(jobs.id, id(`${reason}-job`)));
    },
  );
}
