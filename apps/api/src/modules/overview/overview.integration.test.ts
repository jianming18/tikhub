import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import { NestFactory } from "@nestjs/core";
import { currentPolicyRecord } from "@tikhub/auth";
import {
  createDb,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  publishKey,
  publishRecords,
  quotaTiers,
  saveAccountSnapshot,
  saveVideoSnapshots,
  snapshotStates,
  socialAccountMetricsDaily,
  socialAccounts,
  storageNodes,
  syncKey,
  systemSettings,
  users,
  videoPerformanceSnapshots,
  youtubeDailyReports,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  ERROR_CODES,
  engagementRatePercent,
  insightWindow,
  kpiStatusSchema,
  legalVersions,
  mediaFileStatusSchema,
  overviewSchema,
  platformSchema,
  publicationTimeSourceSchema,
  publishStatusSchema,
  shiftDay,
  trendQuerySchema,
  trendResultSchema,
  userRoleSchema,
  utcDay,
  videoDetailSchema,
  videoMetricSchema,
  videoQuerySchema,
  videosResultSchema,
  weeklyResultSchema,
  weekStartOf,
} from "@tikhub/shared";
import { encryptJson } from "@tikhub/shared/server";
import { and, eq, inArray, sql } from "drizzle-orm";
import express from "express";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AppModule } from "../../app.module.js";
import { RedisService } from "../../common/redis.service.js";
import { securityHeadersMiddleware } from "../../common/security-headers.middleware.js";
import { CacheService } from "./cache.service.js";
import { InsightsService } from "./insights.service.js";
import { overviewCases } from "./overview-cases.js";

const databaseUrl = process.env.TIKHUB_INSIGHTS_TEST_DATABASE_URL;
const master = process.env.ENCRYPTION_MASTER_KEY;
const authSecret = process.env.BETTER_AUTH_SECRET;
const setupToken = process.env.SETUP_TOKEN;
const redisCore = process.env.REDIS_CORE_URL;
const redisCache = process.env.REDIS_CACHE_URL;
const webOrigin =
  process.env.TIKHUB_INSIGHTS_TEST_ORIGIN ?? "http://127.0.0.1:3104";
const run = Boolean(
  databaseUrl && master && authSecret && setupToken && redisCore && redisCache,
);
const fixturePassword = "Insights-fixture-only!2026";
const sharedAdminEmail = "insights-admin@example.test";
const insightsTestLockKey = 0x696e7369;
const platformSettingsLockKey = 0x706c6174;
const platform = platformSchema.enum.youtube;
const status = kpiStatusSchema.enum;

let apiOrigin = "";

function api(
  path: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
) {
  const { method = "GET", cookie, body, headers = {} } = options;
  return fetch(new URL(path, apiOrigin), {
    method,
    redirect: "manual",
    headers: {
      origin: webOrigin,
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function expectError(
  response: Response,
  status: number,
  code: string,
  message?: string,
) {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  expect(body).toMatchObject({ ok: false, error: { code } });
  if (message !== undefined) expect(body.error.message).toBe(message);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return body;
}

describe.runIf(run)("OverviewModule API with PostgreSQL", () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
  const stamp = randomUUID();
  const names = {
    owner: `owner-${stamp}`,
    visitor: `visitor-${stamp}`,
  };
  const emails = {
    owner: `${names.owner}@example.test`,
    visitor: `${names.visitor}@example.test`,
  };
  const ids = {
    owner: names.owner,
    visitor: names.visitor,
    admin: "",
    node: `node-${stamp}`,
    account: `account-${stamp}`,
    media: `media-${stamp}`,
    record: `record-${stamp}`,
  };
  const cookies = new Map<string, string>();
  const to = utcDay();
  const from = shiftDay(to, -7);
  const recent = shiftDay(to, -1);

  function request(path: string, actor?: string) {
    return api(path, { cookie: cookies.get(actor ?? "") ?? "" });
  }

  async function signIn(email: string, actor: string) {
    const response = await api("/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password: fixturePassword },
    });
    expect(response.status, await response.clone().text()).toBe(200);
    const cookie = response.headers
      .getSetCookie()
      .map((part) => part.split(";")[0])
      .join("; ");
    expect(cookie).toContain("session_token=");
    cookies.set(actor, cookie);
  }

  async function lockTestDatabase(key: number) {
    const client = await db.$client.connect();
    try {
      await client.query("select pg_advisory_lock($1::bigint)", [key]);
    } catch (error) {
      client.release();
      throw error;
    }
    return async () => {
      try {
        await client.query("select pg_advisory_unlock($1::bigint)", [key]);
      } finally {
        client.release();
      }
    };
  }

  beforeAll(async () => {
    if (!databaseUrl || !master || !authSecret || !setupToken)
      throw new Error("Missing isolated test environment");
    process.env.DATABASE_URL = databaseUrl;
    process.env.BETTER_AUTH_URL = webOrigin;
    process.env.SETUP_TOKEN = setupToken;
    process.env.ENCRYPTION_MASTER_KEY = master;
    process.env.BETTER_AUTH_SECRET = authSecret;
    process.env.REDIS_CORE_URL = redisCore ?? "";
    process.env.REDIS_CACHE_URL = redisCache ?? "";
    process.env.REDIS_KEY_PREFIX = "tikhub_it_overview";
    process.env.API_DISABLE_BACKGROUND_JOBS = "true";
    delete process.env.TRUST_CADDY_CLIENT_IP;
    delete process.env.CADDY_ADMIN_URL;
    delete process.env.SETUP_TOKEN_FILE;

    app = await NestFactory.create(AppModule, { bodyParser: false });
    app.setGlobalPrefix("api");
    app.use(securityHeadersMiddleware);
    app.use(express.raw({ type: "*/*", limit: "1mb" }));
    await app.listen(0, "127.0.0.1");
    const address = app.getHttpServer().address();
    if (!address || typeof address === "string")
      throw new Error("API test port unavailable");
    apiOrigin = `http://127.0.0.1:${address.port}`;

    const releaseAdminLock = await lockTestDatabase(insightsTestLockKey);
    try {
      const [existingAdmin] = await db
        .select({ id: users.id, email: users.email })
        .from(users)
        .where(eq(users.role, userRoleSchema.enum.admin));
      if (existingAdmin) {
        expect(existingAdmin.email).toBe(sharedAdminEmail);
        ids.admin = existingAdmin.id;
      } else {
        const setup = await api("/api/setup/admin", {
          method: "POST",
          headers: { "x-setup-token": setupToken },
          body: {
            name: "Insights admin",
            email: sharedAdminEmail,
            password: fixturePassword,
            confirmPassword: fixturePassword,
          },
        });
        expect(setup.status, await setup.clone().text()).toBe(201);
        const [created] = await db
          .select({ id: users.id })
          .from(users)
          .where(eq(users.email, sharedAdminEmail));
        ids.admin = created.id;
      }
    } finally {
      await releaseAdminLock();
    }
    await signIn(sharedAdminEmail, ids.admin);
    const consent = {
      acceptedPolicies: true,
      termsVersion: legalVersions.terms,
      privacyVersion: legalVersions.privacy,
      confirmPassword: fixturePassword,
    };
    for (const key of ["owner", "visitor"] as const) {
      const signUp = await api("/api/auth/sign-up/email", {
        method: "POST",
        body: {
          ...consent,
          name: names[key],
          email: emails[key],
          password: fixturePassword,
        },
      });
      expect(signUp.status, await signUp.clone().text()).toBe(201);
      const [created] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.email, emails[key]));
      if (!created) throw new Error(`Missing signed-up user ${emails[key]}`);
      ids[key] = created.id;
      await signIn(emails[key], ids[key]);
    }
    await db.insert(storageNodes).values({
      id: ids.node,
      name: ids.node,
      ...r2Fixture("http://127.0.0.1:1", "fixture"),
      accessKeyEncrypted: "fixture",
      secretKeyEncrypted: "fixture",
    });
    await db.insert(socialAccounts).values({
      id: ids.account,
      userId: ids.owner,
      platform,
      platformAccountId: ids.account,
      username: "fixture",
      displayName: "Fixture",
      accessTokenEncrypted: "fixture",
      lastSyncedAt: new Date(recent),
      lastSyncFailedAt: new Date(`${recent}T15:00:00Z`),
    });
    await db.insert(mediaFiles).values({
      id: ids.media,
      userId: ids.owner,
      storageNodeId: ids.node,
      objectKey: ids.media,
      originalFilename: "fixture.mp4",
      sizeBytes: 12n,
      mimeType: "video/mp4",
      status: mediaFileStatusSchema.enum.ready,
    });
    await db.insert(publishRecords).values({
      id: ids.record,
      userId: ids.owner,
      socialAccountId: ids.account,
      mediaFileId: ids.media,
      platform,
      status: publishStatusSchema.enum.published,
      title: "Fixture",
      scheduledAt: new Date(from),
      quotaDate: from,
      publishedAt: new Date(from),
      platformPostId: "video-a",
      platformPostUrl: "https://www.youtube.com/watch?v=video-a",
    });
    await saveAccountSnapshot(db, ids.account, new Date(from), {
      followerCount: 2n,
      totalViews: null,
      totalLikes: null,
      videoCount: 1n,
    });
    for (const [videoId, date, views, failed] of [
      ["video-a", shiftDay(from, -2), 7n, false],
      ["video-a", shiftDay(from, -1), null, true],
      ["video-a", recent, 7n, false],
      ["video-a", recent, null, true],
      ["video-b", recent, null, true],
      ["video-c", recent, 12n, false],
      ["video-d", recent, 0n, false],
    ] as const) {
      await saveVideoSnapshots(db, [
        {
          userId: ids.owner,
          platform,
          socialAccountId: ids.account,
          platformVideoId: videoId,
          platformPublishedAt:
            videoId === "video-c" ? new Date("2020-03-08T11:00:00Z") : null,
          platformDetails:
            videoId === "video-c"
              ? {
                  description: "external",
                  durationSeconds: 61,
                  shareUrl: "https://www.youtube.com/watch?v=video-c",
                  coverUrl: null,
                  width: null,
                  height: null,
                  isAigc: null,
                }
              : null,
          metricDate: date,
          collectedAt: new Date(
            `${date}T${videoId === "video-d" ? "16" : failed ? "14" : "12"}:00:00Z`,
          ),
          mediaFileId: videoId === "video-a" ? ids.media : null,
          publishRecordId: videoId === "video-a" ? ids.record : null,
          viewCount: views,
          ...snapshotStates({ views, likes: null, comments: null }, failed),
        },
      ]);
    }
  }, 35_000);

  afterAll(async () => {
    try {
      const release = await lockTestDatabase(platformSettingsLockKey);
      try {
        await db
          .delete(systemSettings)
          .where(
            inArray(systemSettings.key, [
              "site_availability",
              "platform_youtube",
              "platform_tiktok",
            ]),
          );
      } finally {
        await release();
      }
      await db
        .delete(jobs)
        .where(
          sql`${jobs.payload}->>'userId' in (${ids.owner}, ${ids.visitor})`,
        );
      await db.delete(users).where(inArray(users.id, [ids.owner, ids.visitor]));
      await db.delete(mediaFiles).where(eq(mediaFiles.id, ids.media));
      await db.delete(storageNodes).where(eq(storageNodes.id, ids.node));
    } finally {
      await app?.close();
      await db.$client.end();
    }
  });

  overviewCases(db, ids, (path, actor) => request(path, actor));

  it("limits site-wide analytics and both exports to admins", async () => {
    const id = `tt-${stamp}`;
    const tt = platformSchema.enum.tiktok;
    await db.insert(socialAccounts).values({
      id,
      userId: ids.visitor,
      platform: tt,
      platformAccountId: id,
      username: "second",
      displayName: "Second",
      accessTokenEncrypted: "hidden",
    });
    try {
      await saveVideoSnapshots(db, [
        {
          userId: ids.visitor,
          platform: tt,
          socialAccountId: id,
          platformVideoId: "other",
          platformPublishedAt: new Date(recent),
          platformDetails: null,
          metricDate: recent,
          collectedAt: new Date(recent),
          mediaFileId: null,
          publishRecordId: null,
          viewCount: 42n,
          ...snapshotStates({ views: 42n, likes: null, comments: null }, false),
        },
      ]);
      const monday = weekStartOf(recent);
      for (const path of [
        "/api/overview?scope=all",
        "/api/overview/videos?scope=all&scope=other",
      ]) {
        expect((await request(path, ids.owner)).status).toBe(403);
      }
      expect(
        (
          await request(
            `/api/overview/trends?scope=all&platform=youtube&socialAccountId=${id}`,
            ids.admin,
          )
        ).status,
      ).toBe(400);
      const base = "/api/overview/";
      const paths = [
        "accounts",
        "trends?scope=all&accounts=end&activity=1",
        "videos?scope=all",
        `videos/${id}/other?scope=all`,
        `weekly-report?scope=all&weekStart=${monday}`,
        "videos/export?scope=all",
        `weekly-report/export?scope=all&weekStart=${monday}`,
      ];
      for (const path of paths) {
        const denied = await request(base + path, ids.owner);
        expect(denied.status, path).toBe(403);
        expect((await denied.json()).error.code).toBe(ERROR_CODES.FORBIDDEN);
        const response = await request(base + path, ids.admin);
        const body = await response.text();
        expect(response.status, path + body.slice(0, 120)).toBe(200);
        expect(body, path).toContain(id);
        if (path !== `videos/${id}/other?scope=all`)
          expect(body, path).toContain(ids.account);
        if (path === "accounts") {
          expect(JSON.parse(body).data).toContainEqual(
            expect.objectContaining({
              id,
              owner: {
                id: ids.visitor,
                name: names.visitor,
                email: emails.visitor,
              },
            }),
          );
          expect(body).not.toContain("accessToken");
        }
        if (path.startsWith("trends"))
          expect(JSON.parse(body).data.accountEnds).toContainEqual(
            expect.objectContaining({
              socialAccountId: id,
              summary: expect.objectContaining({ total: 42 }),
            }),
          );
      }
      expect(
        (await request(`${base}videos/${id}/other`, ids.owner)).status,
      ).toBe(404);
      for (const path of ["videos", "trends?accounts=end"]) {
        const personal = await request(base + path, ids.owner);
        expect(personal.status).toBe(200);
        expect(await personal.text()).not.toContain(id);
      }
      const activeCount = async (value: "tiktok" | "youtube") =>
        (
          await db
            .select({ id: socialAccounts.id })
            .from(socialAccounts)
            .where(
              and(
                eq(socialAccounts.platform, value),
                eq(socialAccounts.status, "active"),
                eq(socialAccounts.paused, false),
              ),
            )
        ).length;
      const overview = await (await request("/api/overview", ids.admin)).json();
      expect(overview.data.dashboard.services[platform].active).toBe(
        await activeCount(platform),
      );
      expect(overview.data.dashboard.services[tt].active).toBe(
        await activeCount(tt),
      );
      expect(overview.data).not.toHaveProperty("summary");
      const personal = await (await request("/api/overview", ids.owner)).json();
      expect(personal.data.dashboard.services[tt].active).toBe(0);
      expect(overview.data).not.toHaveProperty("recentPublications");
    } finally {
      await db.delete(socialAccounts).where(eq(socialAccounts.id, id));
    }
  }, 60000);

  it("returns 401/403/404 at the corresponding auth and ownership boundaries", async () => {
    const monday = weekStartOf(recent);
    for (const path of [
      "/api/overview",
      "/api/overview/accounts",
      "/api/overview/trends",
      "/api/overview/videos",
      `/api/overview/videos/${ids.account}/video-a`,
      "/api/overview/weekly-report",
      "/api/overview/videos/export",
      "/api/overview/weekly-report/export",
    ]) {
      const response = await request(path);
      expect(response.status, path).toBe(401);
      expect(await response.json()).toEqual({
        ok: false,
        error: {
          code: ERROR_CODES.UNAUTHORIZED,
          message: "A session is required",
        },
      });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
    for (const path of [
      "/api/overview?scope=all",
      "/api/overview/trends?scope=all",
      "/api/overview/videos?scope=all",
      `/api/overview/videos/${ids.account}/video-a?scope=all`,
      `/api/overview/weekly-report?scope=all&weekStart=${monday}`,
      "/api/overview/videos/export?scope=all",
      `/api/overview/weekly-report/export?scope=all&weekStart=${monday}`,
    ]) {
      const denied = await request(path, ids.owner);
      expect(denied.status, path).toBe(403);
      expect((await denied.json()).error.code).toBe(ERROR_CODES.FORBIDDEN);
    }
    await expectError(
      await request("/api/overview/accounts", ids.owner),
      403,
      ERROR_CODES.FORBIDDEN,
      "Administrator access required",
    );
    for (const path of [
      `/api/overview/videos/${ids.account}/video-a`,
      `/api/overview/trends?socialAccountId=${ids.account}`,
    ])
      expect((await request(path, ids.visitor)).status).toBe(404);
  });

  it("limits the local heatmap to owned submissions inside the UTC window", async ({
    onTestFinished,
  }) => {
    const jobId = randomUUID();
    await db.insert(jobs).values({
      id: jobId,
      dedupeKey: publishKey(ids.record),
      type: jobType.publish_video,
      status: jobState.succeeded,
      payload: { publishRecordId: ids.record, userId: ids.owner },
      createdAt: new Date(from),
    });
    onTestFinished(async () => {
      await db.delete(jobs).where(eq(jobs.id, jobId));
    });
    const base = `/api/overview/trends?from=${from}&to=${to}`;
    expect(
      (await (await request(base, ids.owner)).json()).data,
    ).not.toHaveProperty("analytics");
    expect((await request(`${base}&activity=invalid`, ids.owner)).status).toBe(
      400,
    );
    const read = async (actor: string, start: string, zone = "") => {
      const response = await request(
        `/api/overview/trends?from=${start}&to=${to}&activity=1${zone}`,
        actor,
      );
      expect(response.status).toBe(200);
      return (await response.json()).data.analytics?.activity;
    };
    expect(await read(ids.owner, from)).toMatchObject({
      sampleCount: 1,
      timeZone: "UTC",
    });
    expect(
      await read(ids.owner, from, "&timeZone=Asia/Shanghai"),
    ).toMatchObject({ timeZone: "Asia/Shanghai" });
    expect(
      await read(
        ids.owner,
        from,
        `&timeZone=Asia/Kathmandu&socialAccountId=${ids.account}`,
      ),
    ).toMatchObject({ sampleCount: 1, timeZone: "Asia/Kathmandu" });
    expect(await read(ids.visitor, from)).toBeUndefined();
    expect(await read(ids.owner, shiftDay(from, 1))).toBeUndefined();
  });

  it("reads four scoped video details concurrently", async () => {
    const responses = await Promise.all(
      ["a", "b", "c", "d"].map((id) =>
        request(
          `/api/overview/videos/${ids.account}/video-${id}?from=${from}&to=${to}`,
          ids.owner,
        ),
      ),
    );
    expect(responses.map((r) => r.status)).toEqual([200, 200, 200, 200]);
  });

  it("paginates scoped works before loading metrics and keeps total on empty pages", async () => {
    for (const [page, expected] of [
      [1, ["video-d", "video-b"]],
      [2, ["video-c", "video-a"]],
      [3, []],
    ] as const) {
      const result = await request(
        `/api/overview/videos?page=${page}&pageSize=2`,
        ids.owner,
      );
      expect(result.status).toBe(200);
      const { data } = await result.json();
      expect(data.pagination.total).toBe(4);
      expect(
        data.items.map(
          (row: { platformVideoId: string }) => row.platformVideoId,
        ),
      ).toEqual(expected);
    }
    for (const path of ["/api/overview", "/api/overview/trends"]) {
      const response = await request(path, ids.owner);
      expect(response.status, await response.text()).toBe(200);
    }
  });

  it("ranks the latest available values before pagination, including zero and excluding missing metrics", async () => {
    const path = `/api/overview/videos?rankBy=${videoMetricSchema.enum.views}&pageSize=2`;
    for (const [page, expected] of [
      [1, ["video-c", "video-a"]],
      [2, ["video-d"]],
      [3, []],
    ] as const) {
      const response = await request(`${path}&page=${page}`, ids.owner);
      const data = videosResultSchema.parse((await response.json()).data);
      expect(data.pagination.total).toBe(3);
      expect(data.items.map((item) => item.platformVideoId)).toEqual(expected);
    }
    const dated = await request(
      `${path}&from=${shiftDay(from, -2)}&to=${from}`,
      ids.owner,
    );
    const snapshot = videosResultSchema.parse((await dated.json()).data);
    expect(snapshot.pagination.total).toBe(1);
    expect(snapshot.items[0].metrics.views.value).toBe(7);
    const foreign = await request(
      `${path}&socialAccountId=${ids.account}`,
      ids.visitor,
    );
    expect(foreign.status).toBe(404);
    expect(
      (await request("/api/overview/videos?rankBy=unknown", ids.owner)).status,
    ).toBe(400);
  });

  it("ranks only paired samples and scopes end snapshots to the owner", async () => {
    const path = `/api/overview/videos?rankBy=growth&from=${from}&to=${to}`;
    const read = async (url: string, actor = ids.owner) =>
      (await (await request(url, actor)).json()).data;
    expect((await read(path)).items).toMatchObject([
      { platformVideoId: "video-a", viewChange: 0 },
    ]);
    expect((await read(path, ids.visitor)).items).toEqual([]);
    for (const rankBy of ["shares", "rate"])
      expect(
        (await read(`/api/overview/videos?rankBy=${rankBy}`)).items,
      ).toEqual([]);
    const trends = `/api/overview/trends?accounts=end&metrics=followers&from=${from}&to=${shiftDay(from, 1)}`;
    expect((await read(trends)).accountEnds).toMatchObject([
      { socialAccountId: ids.account, value: { value: 2 } },
    ]);
    expect((await read(trends, ids.visitor)).accountEnds).toEqual([]);
  });

  it("ranks TikTok engagement rate by the shared definition", async () => {
    const id = `tt-rate-${stamp}`;
    const tt = platformSchema.enum.tiktok;
    const counts = [
      { id: "rate-a", views: 100n, likes: 10n, comments: 5n, shares: 5n },
      { id: "rate-b", views: 50n, likes: 1n, comments: 0n, shares: 1n },
      { id: "rate-c", views: 0n, likes: 5n, comments: 5n, shares: 5n },
      { id: "rate-d", views: 200n, likes: 10n, comments: null, shares: 5n },
      { id: "rate-e", views: 100n, likes: 0n, comments: 0n, shares: 0n },
    ];
    const expected = counts
      .map((row) => ({
        id: row.id,
        rate: engagementRatePercent({
          views: Number(row.views),
          likes: Number(row.likes),
          comments: row.comments === null ? null : Number(row.comments),
          shares: Number(row.shares),
        }),
      }))
      .filter((row) => row.rate !== null)
      .sort((a, b) => (b.rate ?? 0) - (a.rate ?? 0))
      .map((row) => row.id);
    await db.insert(socialAccounts).values({
      id,
      userId: ids.owner,
      platform: tt,
      platformAccountId: id,
      username: "rate",
      displayName: "Rate",
      accessTokenEncrypted: "fixture",
    });
    try {
      await saveVideoSnapshots(
        db,
        counts.map((row) => ({
          userId: ids.owner,
          platform: tt,
          socialAccountId: id,
          platformVideoId: row.id,
          platformPublishedAt: new Date(recent),
          platformDetails: null,
          metricDate: recent,
          collectedAt: new Date(`${recent}T12:00:00Z`),
          mediaFileId: null,
          publishRecordId: null,
          viewCount: row.views,
          likeCount: row.likes,
          commentCount: row.comments,
          shareCount: row.shares,
          ...snapshotStates(
            {
              views: row.views,
              likes: row.likes,
              comments: row.comments,
              shares: row.shares,
            },
            false,
          ),
        })),
      );
      const response = await request(
        `/api/overview/videos?rankBy=rate&socialAccountId=${id}`,
        ids.owner,
      );
      expect(response.status).toBe(200);
      const data = videosResultSchema.parse((await response.json()).data);
      expect(data.items.map((item) => item.platformVideoId)).toEqual(expected);
      expect(expected).toEqual(["rate-a", "rate-b", "rate-e"]);
    } finally {
      await db.delete(socialAccounts).where(eq(socialAccounts.id, id));
    }
  });

  it("preserves a real zero change and keeps unavailable data null through JSON", async () => {
    const read = async (id: string) => {
      const response = await request(
        `/api/overview/videos/${ids.account}/${id}?from=${from}&to=${to}`,
        ids.owner,
      );
      expect(response.status).toBe(200);
      return videoDetailSchema.parse((await response.json()).data);
    };
    const historical = await request(
      `/api/overview/videos/${ids.account}/video-a?from=${shiftDay(from, -90)}&to=${shiftDay(from, -80)}`,
      ids.owner,
    );
    expect(historical.status).toBe(200);
    const oldWindow = videoDetailSchema.parse((await historical.json()).data);
    expect(oldWindow.video.publishRecordId).toBe(ids.record);
    expect(oldWindow.video.metrics.views.value).toBeNull();
    const kept = await read("video-a");
    expect(kept.video).toMatchObject({
      publishedAtSource: publicationTimeSourceSchema.enum.site,
      confirmedAt: new Date(from).toISOString(),
      platformPublishedAt: null,
      dataStatus: status.sync_failed,
      mediaFileId: ids.media,
      publishRecordId: ids.record,
    });
    expect(kept.video.metrics.views).toMatchObject({
      value: 7,
      status: status.available,
    });
    expect(kept.deltas.views).toMatchObject({
      value: 0,
      status: status.available,
    });
    expect(kept.deltas.likes).toMatchObject({
      value: null,
      status: status.sync_failed,
    });
    expect((await read("video-b")).video).toMatchObject({
      publishedAt: null,
      publishedAtSource: null,
      confirmedAt: null,
      shares: null,
      sharesStatus: status.sync_failed,
    });
    expect((await read("video-b")).deltas.views).toMatchObject({
      value: null,
      status: status.sync_failed,
    });
    expect((await read("video-c")).video).toMatchObject({
      platformDetails: { description: "external", durationSeconds: 61 },
      publishedAt: "2020-03-08T11:00:00.000Z",
      publishedAtSource: publicationTimeSourceSchema.enum.platform,
      confirmedAt: null,
      platformUrl: "https://www.youtube.com/watch?v=video-c",
    });
    expect((await read("video-c")).deltas.views).toMatchObject({
      value: null,
      status: status.insufficient_snapshots,
    });
    const monday = weekStartOf(recent);
    const weekly = await request(
      `/api/overview/weekly-report?weekStart=${monday}&socialAccountId=${ids.account}`,
      ids.owner,
    );
    expect(weekly.status).toBe(200);
    expect(
      weeklyResultSchema.parse((await weekly.json()).data).groups[0].videoDeltas
        .comments.value,
    ).toBeNull();
  });

  it("exports both reports with one atomic budget and restricts account filters", async () => {
    const weekStart = weekStartOf(to);
    const paths = [
      `/api/overview/videos/export?socialAccountId=${ids.account}&from=${from}&to=${to}`,
      `/api/overview/weekly-report/export?socialAccountId=${ids.account}&weekStart=${weekStart}`,
    ];
    for (const path of paths) {
      expect((await request(path)).status).toBe(401);
      expect((await request(path, ids.visitor)).status).toBe(404);
      expect((await request(path, ids.admin)).status).toBe(404);
    }

    const responses = await Promise.all(
      [...paths, ...paths, ...paths].map((path) => request(path, ids.owner)),
    );
    expect(responses.filter((response) => response.ok)).toHaveLength(5);
    const refused = responses.find(({ status }) => status === 429);
    if (!refused) throw new Error("Missing shared rate-limit response");
    expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
    expect(refused.headers.get("cache-control")).toBe("private, no-store");
    expect(await refused.json()).toEqual({
      ok: false,
      error: {
        code: ERROR_CODES.RATE_LIMITED,
        message: "Too many report exports",
      },
    });
    const filenames = ["video-performance.csv", "weekly-report.csv"];
    for (const [index, response] of responses.entries()) {
      if (!response.ok) continue;
      expect(response.headers.get("Content-Type")).toBe(
        "text/csv; charset=utf-8",
      );
      expect(response.headers.get("Content-Disposition")).toContain(
        filenames[index % paths.length],
      );
      expect(response.headers.get("Cache-Control")).toBe("private, no-store");
      const csv = Buffer.from(await response.arrayBuffer());
      expect(csv.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
      if (index % paths.length === 1) {
        const [header, row] = csv.toString().slice(1).split("\r\n");
        expect(header).toMatch(/^平台,账号编号,周开始日期/);
        expect(header).toContain("账号公开作品数变化采集时间 (UTC)");
        expect(row?.split(",")).toHaveLength(46);
      }
      if (index % paths.length === 0) {
        expect(csv.toString()).toMatch(/video-b.*,,sync_failed,/);
        expect(csv.toString()).toMatch(
          /video-d.*?,0,available,.*?,,platform_unavailable,/,
        );
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 61000));
    expect((await request(paths[0], ids.owner)).status).toBe(200);
    const ranked = await request(
      `/api/overview/videos/export?rankBy=${videoMetricSchema.enum.views}`,
      ids.owner,
    );
    expect(ranked.status).toBe(200);
    const body = await ranked.text();
    expect(body).toMatch(/video-c[\s\S]*video-a[\s\S]*video-d/);
    expect(body).not.toContain("video-b");
    expect(body).toContain(
      "累计分享,累计分享状态,累计分享采集时间 (UTC),平台发布时间 (UTC),本站确认公开时间 (UTC),发布时间来源",
    );
    expect(body).toContain("2020-03-08T11:00:00.000Z,,platform");
    expect(body).toContain(`,,${new Date(from).toISOString()},site`);
  }, 90000);

  it("excludes inaccessible publications from pending works and detail lookup", async () => {
    const recordId = `${stamp}-hidden`;
    await db.insert(publishRecords).values({
      id: recordId,
      userId: ids.owner,
      socialAccountId: ids.account,
      mediaFileId: ids.media,
      platform,
      status: publishStatusSchema.enum.published,
      platformPostId: "hidden",
      platformUnavailable: true,
      scheduledAt: new Date(from),
      publishedAt: new Date(from),
      quotaDate: from,
    });
    try {
      const list = await request("/api/overview/videos", ids.owner);
      expect(
        videosResultSchema.parse((await list.json()).data).pagination.total,
      ).toBe(4);
      expect(
        (await request(`/api/overview/videos/${ids.account}/hidden`, ids.owner))
          .status,
      ).toBe(404);
    } finally {
      await db.delete(publishRecords).where(eq(publishRecords.id, recordId));
    }
  });

  it("caches trends and videos per owner with the existing keys and TTLs, and reloads after invalidation", async () => {
    const trendPath = `/api/overview/trends?from=${from}&to=${shiftDay(from, 1)}&accounts=end&metrics=followers`;
    const readTrend = async () => {
      const response = await request(trendPath, ids.owner);
      expect(response.status).toBe(200);
      return trendResultSchema.parse((await response.json()).data);
    };
    const first = await readTrend();
    expect(first.accountEnds).toMatchObject([
      { socialAccountId: ids.account, value: { value: 2 } },
    ]);
    await db
      .update(socialAccountMetricsDaily)
      .set({ followerCount: 5n })
      .where(
        and(
          eq(socialAccountMetricsDaily.socialAccountId, ids.account),
          eq(socialAccountMetricsDaily.metricDate, from),
        ),
      );
    const cachedTrend = await readTrend();
    expect(cachedTrend.accountEnds).toMatchObject([
      { socialAccountId: ids.account, value: { value: 2 } },
    ]);
    const cache = app.get(CacheService);
    await cache.invalidate(ids.owner);
    const refreshed = await readTrend();
    expect(refreshed.accountEnds).toMatchObject([
      { socialAccountId: ids.account, value: { value: 5 } },
    ]);
    await db
      .update(socialAccountMetricsDaily)
      .set({ followerCount: 2n })
      .where(
        and(
          eq(socialAccountMetricsDaily.socialAccountId, ids.account),
          eq(socialAccountMetricsDaily.metricDate, from),
        ),
      );

    const videoPath = `/api/overview/videos?from=${from}&to=${to}`;
    const readVideos = async () => {
      const response = await request(videoPath, ids.owner);
      expect(response.status).toBe(200);
      return videosResultSchema.parse((await response.json()).data);
    };
    const firstVideos = await readVideos();
    expect(
      firstVideos.items.find((item) => item.platformVideoId === "video-a")
        ?.metrics.views.value,
    ).toBe(7);
    const videoRow = and(
      eq(videoPerformanceSnapshots.socialAccountId, ids.account),
      eq(videoPerformanceSnapshots.platformVideoId, "video-a"),
      eq(videoPerformanceSnapshots.metricDate, recent),
    );
    await db
      .update(videoPerformanceSnapshots)
      .set({ viewCount: 9n })
      .where(videoRow);
    const cachedVideos = await readVideos();
    expect(
      cachedVideos.items.find((item) => item.platformVideoId === "video-a")
        ?.metrics.views.value,
    ).toBe(7);

    const redis = app.get(RedisService).getAppRedis();
    const versionKey = `${redis.prefix}:v1:version:${createHash("sha256").update(ids.owner).digest("hex")}`;
    const generation = await redis.cache.get(versionKey);
    expect(generation).toBeTruthy();
    const insights = app.get(InsightsService);
    const trendQuery = trendQuerySchema.parse({
      from,
      to: shiftDay(from, 1),
      accounts: "end",
      metrics: "followers",
    });
    const accounts = await insights.insightAccounts(ids.owner, trendQuery);
    const window = insightWindow(trendQuery, 7);
    const trendKey = `${versionKey}:${generation}:${createHash("sha256")
      .update(JSON.stringify(["trends-v2", accounts, window, trendQuery]))
      .digest("hex")}`;
    expect(await redis.cache.exists(trendKey)).toBe(1);
    const trendTtl = await redis.cache.ttl(trendKey);
    expect(trendTtl).toBeGreaterThan(150);
    expect(trendTtl).toBeLessThanOrEqual(180);
    const videoQuery = videoQuerySchema.parse({ from, to });
    const videoKey = `${versionKey}:${generation}:${createHash("sha256")
      .update(JSON.stringify(["videos", accounts, videoQuery, utcDay()]))
      .digest("hex")}`;
    expect(await redis.cache.exists(videoKey)).toBe(1);
    const videoTtl = await redis.cache.ttl(videoKey);
    expect(videoTtl).toBeGreaterThan(50);
    expect(videoTtl).toBeLessThanOrEqual(60);

    const visitorVersionKey = `${redis.prefix}:v1:version:${createHash("sha256").update(ids.visitor).digest("hex")}`;
    expect(visitorVersionKey).not.toBe(versionKey);
    const visitorTrend = await request(trendPath, ids.visitor);
    expect(visitorTrend.status).toBe(200);
    expect((await visitorTrend.json()).data.series).toEqual([]);
    expect(await redis.cache.exists(visitorVersionKey)).toBe(1);

    await cache.invalidate(ids.owner);
    const refreshedVideos = await readVideos();
    expect(
      refreshedVideos.items.find((item) => item.platformVideoId === "video-a")
        ?.metrics.views.value,
    ).toBe(9);
    await db
      .update(videoPerformanceSnapshots)
      .set({ viewCount: 7n })
      .where(videoRow);
  }, 60000);

  it("reports saved platform credentials as configured, missing credentials as unconfigured and decryption failures as errors", async () => {
    const release = await lockTestDatabase(platformSettingsLockKey);
    try {
      await db.insert(systemSettings).values({
        key: "platform_youtube",
        valueJson: { clientId: "fixture-client" },
        secretsEncrypted: encryptJson(
          { clientSecret: "fixture-secret" },
          master ?? "",
        ),
      });
      try {
        const response = await request("/api/overview", ids.owner);
        expect(response.status).toBe(200);
        const { data } = await response.json();
        expect(data.dashboard.services.youtube).toEqual({
          configured: true,
          active: 1,
        });
        expect(data.dashboard.services.tiktok).toEqual({
          configured: false,
          active: 0,
        });
      } finally {
        await db
          .delete(systemSettings)
          .where(eq(systemSettings.key, "platform_youtube"));
      }
      const response = await request("/api/overview", ids.owner);
      expect(
        (await response.json()).data.dashboard.services.youtube.configured,
      ).toBe(false);
      await db.insert(systemSettings).values({
        key: "platform_youtube",
        valueJson: { clientId: "fixture-client" },
        secretsEncrypted: "not-encrypted",
      });
      try {
        await expectError(
          await request("/api/overview", ids.owner),
          500,
          ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
          "Platform OAuth credentials could not be decrypted",
        );
      } finally {
        await db
          .delete(systemSettings)
          .where(eq(systemSettings.key, "platform_youtube"));
      }
    } finally {
      await release();
    }
  });

  it("queues due sync for both roles with an active announcement", async () => {
    const adminAccount = randomUUID();
    const memberAccount = randomUUID();
    const keys = [syncKey(adminAccount), syncKey(memberAccount)];
    await db.insert(socialAccounts).values([
      {
        id: adminAccount,
        userId: ids.admin,
        platform: platformSchema.enum.tiktok,
        platformAccountId: adminAccount,
        username: "admin-sync",
        displayName: "Admin sync",
        accessTokenEncrypted: "fixture",
      },
      {
        id: memberAccount,
        userId: ids.visitor,
        platform: platformSchema.enum.tiktok,
        platformAccountId: memberAccount,
        username: "member-sync",
        displayName: "Member sync",
        accessTokenEncrypted: "fixture",
      },
    ]);
    try {
      await db.insert(systemSettings).values({
        key: "site_availability",
        valueJson: {
          announcement: {
            enabled: true,
            level: "notice",
            message: { zh: "数据库升级" },
            startsAt: null,
            endsAt: null,
            version: 1,
          },
        },
      });
      for (const actor of [ids.admin, ids.visitor]) {
        const response = await request("/api/overview", actor);
        expect(response.status).toBe(200);
      }
      const queued = await db
        .select({ key: jobs.dedupeKey })
        .from(jobs)
        .where(inArray(jobs.dedupeKey, keys));
      expect(queued.map((row) => row.key).sort()).toEqual([...keys].sort());
    } finally {
      await db.delete(jobs).where(inArray(jobs.dedupeKey, keys));
      await db
        .delete(socialAccounts)
        .where(inArray(socialAccounts.id, [adminAccount, memberAccount]));
      await db
        .delete(systemSettings)
        .where(eq(systemSettings.key, "site_availability"));
    }
  });

  it("reports active accounts in overview for a member", async () => {
    const accounts = [randomUUID(), randomUUID()];
    await db.insert(socialAccounts).values(
      accounts.map((id) => ({
        id,
        userId: ids.visitor,
        platform: platformSchema.enum.youtube,
        platformAccountId: id,
        username: "member",
        displayName: "Member",
        accessTokenEncrypted: "fixture",
      })),
    );
    try {
      const response = await request("/api/overview", ids.visitor);
      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(overviewSchema.parse(data).dashboard.services.youtube.active).toBe(
        2,
      );
    } finally {
      await db
        .delete(socialAccounts)
        .where(inArray(socialAccounts.id, accounts));
    }
  });

  it("keeps Pacific daily likes separate and counts each synced video once without backfill growth", async () => {
    const owner = randomUUID(),
      tt = randomUUID(),
      yt = randomUUID();
    const [tier] = await db
      .select()
      .from(quotaTiers)
      .where(eq(quotaTiers.isDefault, true));
    try {
      await db.insert(users).values({
        ...currentPolicyRecord(),
        id: owner,
        name: owner,
        email: `${owner}@example.test`,
        tierId: tier.id,
      });
      for (const value of ["youtube", "tiktok"] as const) {
        const id = value === "youtube" ? yt : tt;
        await db.insert(socialAccounts).values({
          id,
          platform: value,
          userId: owner,
          username: id,
          platformAccountId: id,
          displayName: id,
          accessTokenEncrypted: "fixture",
        });
        await saveAccountSnapshot(db, id, new Date("2026-03-31"), {
          followerCount: 2n,
          totalViews: value === "youtube" ? 99n : null,
          totalLikes: value === "tiktok" ? 55n : null,
          videoCount: 3n,
        });
      }
      for (const [reportDate, likes] of [
        ["2026-03-28", 4],
        ["2026-03-29", 0],
        ["2026-03-31", 3],
        ["2026-04-01", 50],
      ] as const)
        await db.insert(youtubeDailyReports).values({
          socialAccountId: yt,
          reportDate,
          likes,
          views: 0,
          minutes: 0,
          gained: 0,
          lost: 0,
          comments: 0,
          shares: 0,
          collectedAt: new Date("2026-04-02"),
        });
      for (const [platformVideoId, metricDate, viewCount] of [
        ["a", "2025-12-30", 70n],
        ["a", "2025-12-31", 100n],
        ["a", "2026-03-29", 115n],
        ["b", "2026-03-30", 500n],
        ["a", "2026-03-31", null],
        ["b", "2026-03-31", 502n],
        ["c", "2026-03-31", 0n],
        ["b", "2026-04-01", 999n],
      ] as const) {
        await db.insert(videoPerformanceSnapshots).values({
          platformVideoId,
          metricDate,
          viewCount,
          platform: "tiktok",
          socialAccountId: tt,
          userId: owner,
          collectedAt: new Date(metricDate),
          platformPublishedAt: new Date("2024-01-01"),
          ...snapshotStates(
            { views: viewCount, likes: null, comments: null },
            viewCount === null,
          ),
        });
      }
      const query = trendQuerySchema.parse({
        from: "2026-01-01",
        to: "2026-04-01",
        accounts: "end",
      });
      const insights = app.get(InsightsService);
      const r = trendResultSchema.parse(await insights.getTrends(owner, query));
      const series = (value: string, metric: string) =>
        r.series.find((s) => s.platform === value && s.metric === metric);
      expect(series("youtube", "likes")?.summary).toMatchObject({
        total: 7,
        days: 3,
        availableFrom: "2026-03-28",
        availableTo: "2026-03-31",
      });
      expect(
        series("youtube", "likes")
          ?.points.slice(-4)
          .map((p) => p.value),
      ).toEqual([4, 0, null, 3]);
      expect(series("tiktok", "views")?.summary).toMatchObject({
        total: 617,
        videoCount: 3,
        lastSyncedAt: "2026-03-31T00:00:00.000Z",
      });
      expect(
        series("tiktok", "views")
          ?.points.slice(-4)
          .map((p) => p.value),
      ).toEqual([100, 115, 615, 617]);
      expect(r.accountEnds).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            socialAccountId: tt,
            metric: "views",
            change: expect.objectContaining({ value: 17 }),
          }),
          expect.objectContaining({
            socialAccountId: yt,
            metric: "likes",
            value: expect.objectContaining({ value: 7 }),
          }),
        ]),
      );
      expect(series("youtube", "views")?.points.at(-1)?.value).toBe(99);
      expect(series("tiktok", "likes")?.points.at(-1)?.value).toBe(55);
      expect((await insights.getTrends(randomUUID(), query)).series).toEqual(
        [],
      );
    } finally {
      await db.delete(users).where(eq(users.id, owner));
    }
  });

  it("keeps response envelopes, headers and strict query validation", async () => {
    const overview = await request("/api/overview", ids.owner);
    expect(overview.status).toBe(200);
    expect(overview.headers.get("cache-control")).toBe("private, no-store");
    expect(overview.headers.get("x-content-type-options")).toBe("nosniff");
    expect(overview.headers.get("x-frame-options")).toBe("DENY");
    expect(overview.headers.get("content-security-policy")).toContain(
      "frame-ancestors 'none'",
    );
    expect(overview.headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    const body = await overview.json();
    expect(body).toMatchObject({ ok: true });
    expect(body.data).toEqual(overviewSchema.parse(body.data));

    for (const path of [
      "/api/overview/trends?from=2026-01-01&range=7d",
      "/api/overview/trends?activity=invalid",
      "/api/overview/videos?rankBy=unknown",
      "/api/overview/videos/export?page=2",
      "/api/overview/weekly-report?weekStart=2026-03-03",
      "/api/overview/weekly-report/export?weekStart=2026-03-03",
      "/api/overview/weekly-report/export?page=2&weekStart=2026-03-02",
    ]) {
      await expectError(
        await request(path, ids.owner),
        400,
        ERROR_CODES.VALIDATION_ERROR,
        "Invalid request parameters",
      );
    }
    await expectError(
      await request(
        `/api/overview/trends?platform=tiktok&socialAccountId=${ids.account}`,
        ids.owner,
      ),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Account and platform do not match",
    );
    await expectError(
      await request("/api/overview/accounts", ids.owner),
      403,
      ERROR_CODES.FORBIDDEN,
      "Administrator access required",
    );
    const accounts = await request("/api/overview/accounts", ids.admin);
    expect(accounts.status).toBe(200);
    expect(accounts.headers.get("cache-control")).toBe("private, no-store");
    const accountData = (await accounts.json()).data;
    expect(Array.isArray(accountData)).toBe(true);
    expect(JSON.stringify(accountData)).not.toContain("accessToken");
    expect(accountData).toContainEqual(
      expect.objectContaining({
        id: ids.account,
        profile: { alias: null },
        owner: {
          id: ids.owner,
          name: names.owner,
          email: emails.owner,
        },
      }),
    );
    const adminOverview = await request("/api/overview?scope=all", ids.admin);
    expect(adminOverview.status).toBe(200);
    const detail = await request(
      `/api/overview/videos/${ids.account}/video-a?from=${from}&to=${to}`,
      ids.owner,
    );
    expect(detail.status).toBe(200);
    expect(detail.headers.get("cache-control")).toBe("private, no-store");
    videoDetailSchema.parse((await detail.json()).data);
    await expectError(
      await request(
        `/api/overview/videos/${ids.account}/video-a?from=${from}&to=${to}`,
        ids.visitor,
      ),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource not found",
    );
  });

  it("preserves owned snapshots when a linked publication is removed and cascades on account removal", async () => {
    const owned = eq(videoPerformanceSnapshots.socialAccountId, ids.account);
    await db.delete(publishRecords).where(eq(publishRecords.id, ids.record));
    const snapshots = await db
      .select()
      .from(videoPerformanceSnapshots)
      .where(owned);
    expect(
      snapshots.some(
        (sample) =>
          sample.mediaFileId === ids.media && sample.publishRecordId === null,
      ),
    ).toBe(true);
    await db.delete(mediaFiles).where(eq(mediaFiles.id, ids.media));
    expect(
      (await db.select().from(videoPerformanceSnapshots).where(owned)).every(
        ({ mediaFileId }) => mediaFileId === null,
      ),
    ).toBe(true);
    await db.delete(socialAccounts).where(eq(socialAccounts.id, ids.account));
    expect(
      await db.select().from(videoPerformanceSnapshots).where(owned),
    ).toHaveLength(0);
  });
});
