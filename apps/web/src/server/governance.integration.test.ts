import { randomUUID } from "node:crypto";
import {
  createDb,
  finishMediaCleanup,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  mediaFileTags,
  platformRecorder,
  platformRequests,
  publishRecords,
  quotaTiers,
  socialAccounts,
  storageNodes,
  users,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  accountDetailsSchema,
  accountListSchema,
  ERROR_CODES,
  mediaFileStatusSchema,
  mediaQuerySchema,
  type PlatformSample,
  platformEndpointSchema,
  platformOutcomeSchema,
  platformSchema,
  publishQuerySchema,
  publishStatusSchema,
  shiftDay,
  socialAccountStatusSchema,
  utcDay,
} from "@tikhub/shared";
import { eq, inArray, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { GET as details } from "@/app/api/accounts/[id]/details/route";
import { PATCH as profile } from "@/app/api/accounts/[id]/profile/route";
import { PATCH as pause } from "@/app/api/accounts/[id]/route";
import {
  DELETE as deleteGroup,
  GET as getGroup,
  PATCH as renameGroup,
} from "@/app/api/accounts/groups/[id]/route";
import {
  POST as createGroup,
  GET as listGroups,
} from "@/app/api/accounts/groups/route";
import { GET as listAccounts } from "@/app/api/accounts/route";
import { PATCH as organizeRoute } from "@/app/api/media/[id]/organization/route";
import { listAdminLogs } from "./admin/logs";
import { adminOverview, platformMetrics } from "./admin/metrics";
import { webDb } from "./database";
import { deleteCollection, writeCollection } from "./governance-collections";
import { listMedia } from "./media-list";
import {
  deleteMediaBatch,
  moveMedia,
  organizeMedia,
  tagMedia,
} from "./media-organization";
import { listPublications } from "./publishing";
import { subscriptionCases } from "./youtube/subscription-cases";

vi.mock("./database", () => ({ webDb: vi.fn() }));
vi.mock("./auth-guard", () => import("./test-user"));
const databaseUrl = process.env.TIKHUB_GOVERNANCE_TEST_DATABASE_URL;
const publication = publishStatusSchema.enum;
const mediaState = mediaFileStatusSchema.enum;

function request(method: string, owner?: string, input?: unknown, search = "") {
  return new Request(`http://localhost/api/test${search}`, {
    method,
    headers: owner ? { "x-test-user": owner } : undefined,
    body: input ? JSON.stringify(input) : undefined,
  });
}
function params(id: string) {
  return { params: Promise.resolve({ id }) };
}
async function expectError(response: Response, status: number, code: string) {
  expect(response.status).toBe(status);
  expect(await response.json()).toMatchObject({ error: { code } });
}

it("rejects anonymous governance reads and writes before resource access", async () => {
  for (const response of await Promise.all([
    listGroups(request("GET")),
    pause(request("PATCH", undefined, { paused: true }), params("account")),
    profile(request("PATCH", undefined, { alias: "A" }), params("account")),
    details(request("GET"), params("account")),
  ]))
    await expectError(response, 401, ERROR_CODES.UNAUTHORIZED);
  expect(webDb).not.toHaveBeenCalled();
});

describe.runIf(Boolean(databaseUrl))("P1 governance with PostgreSQL", () => {
  const prefix = randomUUID();
  const id = (name: string) => `${prefix}-${name}`;
  const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
  const owner = id("owner");
  const other = id("other");
  const tier = id("tier");
  const node = id("node");
  const account = id("account");
  const secondAccount = id("second-account");
  const otherAccount = id("other-account");
  const blocked = id("blocked");
  const cleanable = id("cleanable");
  const foreign = id("foreign");
  const published = id("published");
  const failed = id("failed");
  const offered = id("offered");
  const claimed = id("claimed");
  const now = new Date();
  const schedule = new Date(now.getTime() + 3_600_000);
  const media = [blocked, cleanable, foreign];

  let initial: Awaited<ReturnType<typeof adminOverview>>;
  beforeAll(async () => {
    vi.mocked(webDb).mockReturnValue(db);
    initial = await adminOverview();
    await db.insert(quotaTiers).values({
      id: tier,
      name: tier,
      maxAccounts: 3,
      maxDailyPublishes: 10,
      maxStorageBytes: 100n,
      maxFileSizeBytes: 20n,
    });
    await db.insert(users).values(
      [owner, other].map((id) => ({
        id,
        name: id,
        email: `${id}@example.test`,
        tierId: tier,
      })),
    );
    await db.insert(socialAccounts).values(
      [account, secondAccount, otherAccount].map((id) => ({
        id,
        userId: id === otherAccount ? other : owner,
        platform: platformSchema.enum.youtube,
        platformAccountId: id,
        username: id,
        displayName: "Same Name",
        accessTokenEncrypted: "fixture",
        ...(id === account
          ? {
              status: socialAccountStatusSchema.enum.reauth_required,
              grantedScopes: ["youtube.upload"],
              lastSyncedAt: now,
            }
          : {}),
      })),
    );
    await db.insert(storageNodes).values({
      id: node,
      name: node,
      ...r2Fixture("http://localhost", "test"),
      accessKeyEncrypted: "fixture",
      secretKeyEncrypted: "fixture",
      usedBytes: 15n,
    });
    await db.insert(mediaFiles).values(
      media.map((id) => ({
        id,
        userId: id === foreign ? other : owner,
        storageNodeId: node,
        objectKey: id,
        originalFilename: `${id}.mp4`,
        sizeBytes: 5n,
        mimeType: "video/mp4",
        status: mediaState.ready,
        ...(id === cleanable
          ? {
              durationSeconds: 2.125,
              width: 720,
              height: 1280,
              thumbnailKey: `${id}-thumbnail`,
              deleteAfterAt: schedule,
            }
          : {}),
      })),
    );
    await db.insert(publishRecords).values(
      [
        {
          id: published,
          status: publication.published,
          socialAccountId: account,
          createdAt: new Date(now.getTime() - 3_000),
        },
        {
          id: failed,
          status: publication.failed,
          socialAccountId: account,
          createdAt: new Date(now.getTime() - 2_000),
        },
        {
          id: offered,
          status: publication.queued,
          socialAccountId: account,
          createdAt: new Date(now.getTime() - 1_000),
        },
        {
          id: claimed,
          status: publication.queued,
          socialAccountId: account,
          createdAt: now,
        },
      ].map((row) => ({
        ...row,
        userId: owner,
        platform: platformSchema.enum.youtube,
        mediaFileId: blocked,
        scheduledAt: schedule,
        quotaDate: schedule.toISOString().slice(0, 10),
      })),
    );
    await db.insert(jobs).values(
      [offered, claimed].map((record, index) => ({
        id: id(`${record}-job`),
        dedupeKey: `publish:${record}`,
        type: jobType.publish_video,
        status: index === 0 ? jobState.queued : jobState.running,
        payload: { userId: owner },
        runAt: schedule,
      })),
    );
  });

  afterAll(async () => {
    await db.delete(jobs).where(sql`${jobs.payload}->>'userId' = ${owner}`);
    await db.delete(publishRecords).where(eq(publishRecords.userId, owner));
    await db.delete(mediaFiles).where(inArray(mediaFiles.id, media));
    await db.delete(users).where(inArray(users.id, [owner, other]));
    await db.delete(storageNodes).where(eq(storageNodes.id, node));
    await db.delete(quotaTiers).where(eq(quotaTiers.id, tier));
    await db.$client.end();
  });

  it("isolates pause changes, protects queued posts and restores sync only on enable", async () => {
    const set = (id: string, paused: boolean) =>
      pause(request("PATCH", owner, { paused }), params(id));
    await expectError(
      await set(otherAccount, true),
      404,
      ERROR_CODES.NOT_FOUND,
    );
    await expectError(
      await set(account, true),
      409,
      ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
    );
    for (const paused of [true, true, false]) {
      expect((await set(secondAccount, paused)).status).toBe(200);
      const response = await listAccounts(request("GET", owner));
      const rows = accountListSchema.parse((await response.json()).data);
      const row = rows.find((a) => a.id === secondAccount);
      expect(row?.paused).toBe(paused);
      expect(row?.nextSyncAt === null).toBe(paused);
    }
  });

  it("returns public platforms for owned published videos", async () => {
    const videos = await listMedia(
      owner,
      mediaQuerySchema.parse({
        quick: "published",
        sort: "oldest",
      }),
    );
    expect(videos.items).toMatchObject([
      {
        id: blocked,
        publishedCount: 1,
        publishedPlatforms: [platformSchema.enum.youtube],
      },
    ]);
    expect(
      (
        await listMedia(
          other,
          mediaQuerySchema.parse({
            quick: "published",
          }),
        )
      ).items,
    ).toEqual([]);
  });

  it("creates, lists, renames and unlinks owned groups and rejects cross-owner access", async () => {
    const created = await createGroup(
      request("POST", owner, { name: "  Main  " }),
    );
    expect(created.status).toBe(201);
    const group = (await created.json()).data.id;
    await expectError(
      await getGroup(request("GET", other), params(group)),
      404,
      ERROR_CODES.NOT_FOUND,
    );
    await expectError(
      await createGroup(request("POST", owner, { name: "mAiN" })),
      409,
      ERROR_CODES.NAME_ALREADY_EXISTS,
    );
    expect(
      await (
        await renameGroup(
          request("PATCH", owner, { name: "Team" }),
          params(group),
        )
      ).json(),
    ).toMatchObject({ data: { name: "Team" } });
    await expectError(
      await profile(
        request("PATCH", owner, { timezone: "Asia/Shanghai" }),
        params(account),
      ),
      400,
      ERROR_CODES.VALIDATION_ERROR,
    );
    await expectError(
      await profile(
        request("PATCH", other, { groupId: group }),
        params(account),
      ),
      404,
      ERROR_CODES.NOT_FOUND,
    );
    await expectError(
      await profile(
        request("PATCH", other, { groupId: group }),
        params(otherAccount),
      ),
      404,
      ERROR_CODES.NOT_FOUND,
    );
    const saved = { groupId: group, alias: "Team A", notes: "Local notes" };
    expect(
      (
        await (
          await profile(request("PATCH", owner, saved), params(account))
        ).json()
      ).data,
    ).toStrictEqual({ id: account, profile: saved });
    expect(
      await (await listGroups(request("GET", owner))).json(),
    ).toMatchObject({ data: { items: [{ id: group, accountCount: 1 }] } });
    expect(
      (await deleteGroup(request("DELETE", owner), params(group))).status,
    ).toBe(200);
    expect(
      await db
        .select({
          groupId: socialAccounts.groupId,
          userId: socialAccounts.userId,
        })
        .from(socialAccounts)
        .where(eq(socialAccounts.id, account)),
    ).toEqual([{ groupId: null, userId: owner }]);
  });

  it("counts new users in the total and current UTC day", async () => {
    const result = await adminOverview();
    expect(result.daily).toHaveLength(7);
    expect(result.daily.slice(0, -1)).toEqual(initial.daily.slice(0, -1));
    expect(result.totalUsers).toBe(initial.totalUsers + 2);
    expect(result.daily.at(-1)).toEqual({
      ...initial.daily.at(-1),
      registrations: (initial.daily.at(-1)?.registrations ?? 0) + 2,
    });
  });

  it("deduplicates request IDs and scopes HTTP samples to the account, platform and UTC day", async () => {
    const { youtube, tiktok } = platformSchema.enum;
    const endpoint = platformEndpointSchema.enum;
    const { success, limited, network } = platformOutcomeSchema.enum;
    const sample = (
      elapsedMs: number,
      outcome: PlatformSample["outcome"],
    ): PlatformSample => ({
      id: randomUUID(),
      occurredAt: now,
      endpoint: endpoint.identity,
      outcome,
      elapsedMs,
    });
    const save = platformRecorder(db, youtube, account);
    const rows = [
      sample(0, success),
      sample(10, limited),
      sample(80, network),
      { ...sample(900, success), endpoint: endpoint.video_chunk },
      {
        ...sample(100, limited),
        occurredAt: new Date(shiftDay(utcDay(now), -1)),
      },
    ];
    await save(rows);
    await save(rows);
    await platformRecorder(db, youtube, otherAccount)([sample(110, success)]);
    await platformRecorder(db, youtube, null)([sample(300, success)]);
    const items = accountListSchema.parse(
      (await (await listAccounts(request("GET", owner))).json()).data,
    );
    expect(items.find((a) => a.id === account)?.traffic).toEqual({
      requests: 3,
      averageMs: 30,
      chunks: 1,
      limited: 1,
      lastSuccessAt: now.toISOString(),
    });
    expect(
      items.find((a) => a.id === secondAccount)?.traffic.requests,
    ).toBeNull();
    const site = await platformMetrics();
    expect(site.traffic[youtube]).toEqual({
      requests: 5,
    });
    expect(site.traffic[tiktok]).toEqual({ requests: null });
    expect(site).not.toHaveProperty("webhookProcessing");
    const chunks = Array.from({ length: 501 }, () => ({
      ...sample(1, success),
      endpoint: endpoint.video_chunk,
    }));
    await save(chunks);
    await save(chunks);
    expect((await platformMetrics()).traffic[youtube]).toEqual({
      requests: 5,
    });
  });

  it("includes only limits and authorization failures in both log feeds", async ({
    onTestFinished,
  }) => {
    const query = {
      kind: "all" as const,
      level: "all" as const,
      page: 1,
      pageSize: 2,
    };
    const before = await listAdminLogs(owner, query);
    const samples: PlatformSample[] = (
      [
        { endpoint: "oauth_callback", outcome: "auth_error" },
        { endpoint: "identity", outcome: "limited" },
        { endpoint: "oauth_token", outcome: "rejected" },
        { endpoint: "video_list", outcome: "auth_error" },
        { endpoint: "video_list", outcome: "rejected" },
        { endpoint: "oauth_token", outcome: "success" },
      ] as const
    ).map((row, i) => ({
      ...row,
      id: randomUUID(),
      occurredAt: new Date(Date.UTC(2099, 0, 1) - i * 1000),
      elapsedMs: 0,
    }));
    onTestFinished(async () => {
      await db.delete(platformRequests).where(
        inArray(
          platformRequests.id,
          samples.map((s) => s.id),
        ),
      );
    });
    await platformRecorder(db, "youtube", null)(samples);
    const first = await listAdminLogs(owner, query);
    expect(first.counts.warn).toBe(before.counts.warn + 1);
    expect(first.counts.error).toBe(before.counts.error + 3);
    expect(first.counts.all).toBe(before.counts.all + 4);
    expect(first.items).toMatchObject([
      {
        kind: "platform",
        endpoint: "oauth_callback",
        label: "auth_error",
        target: "oauth_callback",
      },
      { label: "rate_limited", platform: "youtube" },
    ]);
    const second = await listAdminLogs(owner, { ...query, page: 2 });
    expect(second.items).toMatchObject([
      { endpoint: "oauth_token", label: "auth_error" },
      { endpoint: "video_list", label: "auth_error" },
    ]);
    expect(
      (await listAdminLogs(owner, { ...query, pageSize: 4 })).items,
    ).toEqual([...first.items, ...second.items]);
  });

  it("aggregates account authorization and separates unclaimed schedules from recent results", async () => {
    await expectError(
      await details(request("GET", other), params(account)),
      404,
      ERROR_CODES.NOT_FOUND,
    );
    const response = await details(request("GET", owner), params(account));
    expect(response.status).toBe(200);
    const data = accountDetailsSchema.parse((await response.json()).data);
    const listing = (await (await listAccounts(request("GET", owner))).json())
      .data;
    const items = accountListSchema.parse(listing);
    expect(items.find((item) => item.id === account)).toMatchObject({
      grantedScopes: data.authorization.grantedScopes,
      tokenExpiresAt: data.authorization.expiresAt,
    });
    expect(items.some((item) => item.id === otherAccount)).toBe(false);
    for (const row of listing) {
      expect(row).not.toHaveProperty("accessTokenEncrypted");
      expect(row).not.toHaveProperty("refreshTokenEncrypted");
    }
    expect(data.sync.lastSyncedAt).toBe(now.toISOString());
    expect(data.authorization).toMatchObject({
      status: socialAccountStatusSchema.enum.reauth_required,
      grantedScopes: ["youtube.upload"],
    });
    expect(data.upcomingPublishes.map(({ id }) => id)).toEqual([offered]);
    expect(data.recentPublishes.map(({ id }) => id)).toEqual(
      expect.arrayContaining([published, failed, claimed]),
    );
    expect(data.account).not.toHaveProperty("accessTokenEncrypted");
  });

  it("moves and tags owned files, filters their metadata, and detaches deleted collections", async () => {
    const folder = await writeCollection("folders", owner, "Library");
    const tag = await writeCollection("tags", owner, "Shorts");
    const forbiddenTag = await writeCollection("tags", other, "Other");
    await expect(
      tagMedia(owner, {
        mediaFileIds: [cleanable],
        addTagIds: [forbiddenTag.id],
        removeTagIds: [],
      }),
    ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
    expect(
      (
        await moveMedia(owner, {
          mediaFileIds: [cleanable, foreign],
          folderId: folder.id,
        })
      ).results,
    ).toMatchObject([
      { id: cleanable, folderId: folder.id },
      { id: foreign, error: { code: ERROR_CODES.NOT_FOUND } },
    ]);
    for (let attempt = 0; attempt < 2; attempt++) {
      expect(
        (
          await tagMedia(owner, {
            mediaFileIds: [cleanable],
            addTagIds: [tag.id],
            removeTagIds: [],
          })
        ).results,
      ).toEqual([{ id: cleanable, tagIds: [tag.id] }]);
    }
    const list = await listMedia(
      owner,
      mediaQuerySchema.parse({
        folderId: folder.id,
        tagId: tag.id,
      }),
    );
    expect(list.items).toMatchObject([
      {
        id: cleanable,
        durationSeconds: 2.125,
        width: 720,
        height: 1280,
        hasThumbnail: true,
        publishedCount: 0,
      },
    ]);
    await deleteCollection("folders", owner, folder.id);
    await deleteCollection("tags", owner, tag.id);
    expect(
      (await listMedia(owner, mediaQuerySchema.parse({ folderId: "root" })))
        .items,
    ).toContainEqual(
      expect.objectContaining({ id: cleanable, folderId: null, tagIds: [] }),
    );
  });

  it("scopes publication history by media, account and owner", async () => {
    const targets = [account, secondAccount].map((socialAccountId) => ({
      id: id(`draft-${socialAccountId}`),
      mediaFileId: blocked,
      socialAccountId,
      userId: owner,
      platform: platformSchema.enum.youtube,
      status: publication.draft,
    }));
    await db.insert(publishRecords).values(targets);
    const history = await listPublications(
      owner,
      publishQuerySchema.parse({
        mediaFileId: blocked,
        socialAccountId: secondAccount,
      }),
    );
    expect(history.items.map(({ id }) => id)).toEqual([targets[1].id]);
    await expect(
      listPublications(
        other,
        publishQuerySchema.parse({ mediaFileId: blocked }),
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
  });

  it("organizes media through the route handler with ownership checks", async () => {
    const folder = await writeCollection("folders", owner, "Route folder");
    const tag = await writeCollection("tags", owner, "Route tag");
    const organize = (actor: string | undefined, input: object) =>
      organizeRoute(request("PATCH", actor, input), params(cleanable));
    try {
      await expectError(
        await organize(undefined, { folderId: folder.id, tagIds: [tag.id] }),
        401,
        ERROR_CODES.UNAUTHORIZED,
      );
      await expectError(
        await organize(other, { folderId: folder.id, tagIds: [tag.id] }),
        404,
        ERROR_CODES.NOT_FOUND,
      );
      const response = await organize(owner, {
        folderId: folder.id,
        tagIds: [tag.id],
      });
      expect(response.status).toBe(200);
      expect((await response.json()).data).toEqual({
        id: cleanable,
        folderId: folder.id,
        tagIds: [tag.id],
      });
    } finally {
      await deleteCollection("folders", owner, folder.id);
      await deleteCollection("tags", owner, tag.id);
    }
  });

  it("reports blocked media, deduplicates cleanup and accounts for completion once", async () => {
    const folder = await writeCollection("folders", owner, "Cleanup");
    const tag = await writeCollection("tags", owner, "Cleanup");
    await organizeMedia(owner, cleanable, {
      folderId: folder.id,
      tagIds: [tag.id],
    });
    const first = await deleteMediaBatch(owner, {
      mediaFileIds: [blocked, cleanable, foreign],
      confirmed: true,
    });
    expect(first.results).toMatchObject([
      { id: blocked, error: { code: ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS } },
      { id: cleanable, cleanupStatus: mediaState.deleting },
      { id: foreign, error: { code: ERROR_CODES.NOT_FOUND } },
    ]);
    const again = await deleteMediaBatch(owner, {
      mediaFileIds: [cleanable],
      confirmed: true,
    });
    expect(again.results).toEqual([
      { id: cleanable, cleanupStatus: mediaState.deleting },
    ]);
    expect(
      await db
        .select()
        .from(jobs)
        .where(eq(jobs.dedupeKey, `cleanup:${cleanable}`)),
    ).toHaveLength(1);
    expect(
      await db.transaction((tx) => finishMediaCleanup(tx, cleanable)),
    ).toBe(true);
    expect(
      await db.transaction((tx) => finishMediaCleanup(tx, cleanable)),
    ).toBe(false);
    expect(
      await db
        .select({ bytes: storageNodes.usedBytes })
        .from(storageNodes)
        .where(eq(storageNodes.id, node)),
    ).toEqual([{ bytes: 10n }]);
    expect(
      await db
        .select()
        .from(mediaFileTags)
        .where(eq(mediaFileTags.mediaFileId, cleanable)),
    ).toEqual([]);
    expect(
      await db.select().from(mediaFiles).where(eq(mediaFiles.id, cleanable)),
    ).toMatchObject([
      {
        folderId: null,
        thumbnailKey: null,
        durationSeconds: 2.125,
      },
    ]);
  });
  it("renews YouTube subscriptions and verifies notifications before queueing account sync", async () => {
    await subscriptionCases(db, other);
  });

  it("deletes a user's classifications while preserving detached media for asynchronous cleanup", async () => {
    const folder = await writeCollection("folders", other, "Detach");
    const tag = await writeCollection("tags", other, "Detach");
    await organizeMedia(other, foreign, {
      folderId: folder.id,
      tagIds: [tag.id],
    });
    await db.delete(users).where(eq(users.id, other));
    expect(
      await db
        .select()
        .from(mediaFileTags)
        .where(eq(mediaFileTags.mediaFileId, foreign)),
    ).toEqual([]);
    expect(
      await db
        .select({
          userId: mediaFiles.userId,
          folderId: mediaFiles.folderId,
        })
        .from(mediaFiles)
        .where(eq(mediaFiles.id, foreign)),
    ).toEqual([{ userId: null, folderId: null }]);
  });
});
