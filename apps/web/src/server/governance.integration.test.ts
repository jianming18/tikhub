import { randomUUID } from "node:crypto";
import {
  createDb,
  jobState,
  jobs,
  jobType,
  mediaFiles,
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
  ERROR_CODES,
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
import { listAdminLogs } from "./admin/logs";
import { adminOverview, platformMetrics } from "./admin/metrics";
import { webDb } from "./database";
import { listPublications } from "./publishing";
import { subscriptionCases } from "./youtube/subscription-cases";

vi.mock("./database", () => ({ webDb: vi.fn() }));
vi.mock("./auth-guard", () => import("./test-user"));
const databaseUrl = process.env.TIKHUB_GOVERNANCE_TEST_DATABASE_URL;
const publication = publishStatusSchema.enum;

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
  const published = id("published");
  const failed = id("failed");
  const offered = id("offered");
  const claimed = id("claimed");
  const now = new Date();
  const schedule = new Date(now.getTime() + 3_600_000);
  const media = [blocked];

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
        userId: owner,
        storageNodeId: node,
        objectKey: id,
        originalFilename: `${id}.mp4`,
        sizeBytes: 5n,
        mimeType: "video/mp4",
        status: "ready" as const,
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

  it("renews YouTube subscriptions and verifies notifications before queueing account sync", async () => {
    await subscriptionCases(db, other);
  });
});
