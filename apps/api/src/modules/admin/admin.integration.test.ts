import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import type { INestApplication } from "@nestjs/common";
import { NestFactory } from "@nestjs/core";
import { currentPolicyRecord, hashPassword } from "@tikhub/auth";
import {
  adminAlertEvents,
  adminAlertSubscriptions,
  adminAuditLogs,
  adminMetricEvents,
  adminStorageMetricsDaily,
  authAccounts,
  createDb,
  type Db,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  platformRecorder,
  platformRequests,
  publishRecords,
  quotaTiers,
  readSiteAvailability,
  recordMetricEvents,
  sessions,
  socialAccounts,
  storageNodes,
  systemSettings,
  tourAssets,
  users,
  youtubeRevocations,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  activeSiteStatus,
  adminAlertTypeSchema,
  adminHealthSchema,
  adminLogsResultSchema,
  adminOverviewSchema,
  adminSettingsSchema,
  auditActionSchema,
  DEFAULT_ALERT_COOLDOWN_SECONDS,
  defaultAlertThresholds,
  ERROR_CODES,
  emptyTour,
  mediaFileStatusSchema,
  type PlatformSample,
  platformEndpointSchema,
  platformMetricsSchema,
  platformOutcomeSchema,
  platformSchema,
  publishStatusSchema,
  shiftDay,
  storageMetricsResultSchema,
  userRoleSchema,
  utcDay,
  webhookOutcomeSchema,
} from "@tikhub/shared";
import { decryptJson, encryptSecret } from "@tikhub/shared/server";
import { and, eq, gte, inArray, sql } from "drizzle-orm";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AppModule } from "../../app.module.js";
import { RequestSamplesService } from "../../common/request-samples.service.js";
import { securityHeadersMiddleware } from "../../common/security-headers.middleware.js";
import { AiService } from "../ai/ai.service.js";
import { MailerService } from "../auth/mailer.service.js";
import { StorageService } from "../media/storage.service.js";
import { AdminAuditService } from "./admin-audit.service.js";
import * as adminCases from "./admin-list-cases.js";
import { AdminLogsService } from "./admin-logs.service.js";
import { AdminMetricsService } from "./admin-metrics.service.js";
import { AdminSettingsService } from "./admin-settings.service.js";
import { AdminStorageService } from "./admin-storage.service.js";
import { AdminUsersService } from "./admin-users.service.js";
import { dispatchAdminAlerts } from "./alert-delivery.js";
import { AlertDetectorService } from "./alert-detector.service.js";
import { publicMetadataCases, publicSiteCases } from "./public-site-cases.js";
import { queueCases } from "./queue-cases.js";
import { R2PreflightService } from "./r2-preflight.service.js";

const envOverride = vi.hoisted(() => ({
  current: undefined as object | undefined,
}));
vi.mock("../../config/env.js", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../../config/env.js")>();
  return {
    ...actual,
    getApiEnv: () =>
      (envOverride.current ?? actual.getApiEnv()) as ReturnType<
        typeof actual.getApiEnv
      >,
  };
});

const databaseUrl = process.env.TIKHUB_ADMIN_TEST_DATABASE_URL;
const webOrigin = process.env.TIKHUB_ADMIN_TEST_ORIGIN;
const master = process.env.ENCRYPTION_MASTER_KEY;
const authSecret = process.env.BETTER_AUTH_SECRET;
const setupToken = process.env.SETUP_TOKEN;
const redisCore = process.env.REDIS_CORE_URL;
const redisCache = process.env.REDIS_CACHE_URL;
const password = "Admin-suite-fixture-only!2026";
const publication = publishStatusSchema.enum;
const media = mediaFileStatusSchema.enum;
const run = Boolean(
  databaseUrl &&
    webOrigin &&
    master &&
    authSecret &&
    setupToken &&
    redisCore &&
    redisCache,
);
const adminTestLockKey = 0x61646d38;

async function lockTestDatabase(db: Db, key: number) {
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

describe.runIf(run)("administrator APIs with PostgreSQL", () => {
  let db: Db;
  let app: INestApplication;
  let apiOrigin = "";
  let adminCookie = "";
  let userCookie = "";
  let ordinaryCookie = "";
  let releaseLock: (() => Promise<void>) | undefined;
  const id = randomUUID();
  const admin = `admin-${id}`;
  const user = `user-${id}`;
  const ordinary = `ordinary-${id}`;
  const record = `record-${id}`;
  const file = `file-${id}`;
  const node = `node-${id}`;
  const account = `account-${id}`;
  const deletions: string[] = [];
  const objects = new Map<string, { bytes: Buffer; type: string }>();
  const storage = createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://localhost").pathname;
    if (request.method === "DELETE") {
      deletions.push(path);
      response.writeHead(204).end();
      return;
    }
    const object = objects.get(path);
    if (!object || (request.method !== "GET" && request.method !== "HEAD")) {
      response.writeHead(404).end();
      return;
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
    if (range) {
      const start = Number(range[1]);
      const end = range[2] ? Number(range[2]) : object.bytes.length - 1;
      response.writeHead(206, {
        "content-length": end - start + 1,
        "content-type": object.type,
        "content-range": `bytes ${start}-${end}/${object.bytes.length}`,
        "accept-ranges": "bytes",
      });
      response.end(
        request.method === "GET"
          ? object.bytes.subarray(start, end + 1)
          : undefined,
      );
      return;
    }
    response.writeHead(200, {
      "content-length": object.bytes.length,
      "content-type": object.type,
      "accept-ranges": "bytes",
    });
    response.end(request.method === "GET" ? object.bytes : undefined);
  });

  function api(
    path: string,
    method = "GET",
    cookie = adminCookie,
    body?: object,
    headers: Record<string, string> = {},
  ) {
    return fetch(new URL(path, apiOrigin), {
      method,
      redirect: "manual",
      headers: {
        origin: webOrigin ?? "",
        cookie,
        "content-type": "application/json",
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    });
  }
  function page(path: string, cookie = "") {
    return fetch(new URL(path, webOrigin ?? ""), {
      headers: { cookie },
      redirect: "manual",
    });
  }
  async function login(owner: string) {
    const response = await fetch(
      new URL("/api/auth/sign-in/email", apiOrigin),
      {
        method: "POST",
        headers: {
          origin: webOrigin ?? "",
          "content-type": "application/json",
        },
        body: JSON.stringify({ email: `${owner}@example.test`, password }),
      },
    );
    expect(response.status, await response.text()).toBe(200);
    const cookie = response.headers
      .getSetCookie()
      .find((part) => part.includes("session_token="));
    expect(cookie).toBeDefined();
    return cookie?.split(";")[0] ?? "";
  }

  beforeAll(async () => {
    if (!run) throw new Error("Missing isolated test environment");
    vi.stubEnv("DATABASE_URL", databaseUrl ?? "");
    vi.stubEnv("BETTER_AUTH_URL", webOrigin ?? "");
    vi.stubEnv("SETUP_TOKEN", setupToken ?? "");
    vi.stubEnv("ENCRYPTION_MASTER_KEY", master ?? "");
    vi.stubEnv("BETTER_AUTH_SECRET", authSecret ?? "");
    vi.stubEnv("REDIS_CORE_URL", redisCore ?? "");
    vi.stubEnv("REDIS_CACHE_URL", redisCache ?? "");
    vi.stubEnv("REDIS_KEY_PREFIX", "tikhub_it_admin_api");
    vi.stubEnv("API_DISABLE_BACKGROUND_JOBS", "true");
    vi.stubEnv("YOUTUBE_WEBHOOK_MODE", "off");
    delete process.env.CADDY_ADMIN_URL;
    delete process.env.TRUST_CADDY_CLIENT_IP;
    delete process.env.SETUP_TOKEN_FILE;
    db = createDb(databaseUrl ?? "");
    releaseLock = await lockTestDatabase(db, adminTestLockKey);
    await db.delete(adminMetricEvents);
    await db.delete(platformRequests);
    storage.listen(0, "127.0.0.1");
    await once(storage, "listening");
    const address = storage.address();
    if (!address || typeof address === "string")
      throw new Error("Missing S3 test endpoint");
    const [tier] = await db
      .select()
      .from(quotaTiers)
      .where(eq(quotaTiers.isDefault, true));
    if (!tier) throw new Error("Missing default quota tier");
    const hash = await hashPassword(password);
    for (const owner of [admin, user, ordinary]) {
      await db.insert(users).values({
        id: owner,
        name: owner,
        email: `${owner}@example.test`,
        tierId: owner === admin ? null : tier.id,
        ...(owner === admin
          ? { role: userRoleSchema.enum.admin }
          : currentPolicyRecord()),
      });
      await db.insert(authAccounts).values({
        id: owner,
        userId: owner,
        accountId: owner,
        providerId: "credential",
        password: hash,
      });
    }
    await db.insert(storageNodes).values({
      id: node,
      name: node,
      ...r2Fixture(`http://127.0.0.1:${address.port}`, "integration"),
      analyticsEncrypted: encryptSecret("fixture-stats", master ?? ""),
      accessKeyEncrypted: encryptSecret("fixture-access", master ?? ""),
      secretKeyEncrypted: encryptSecret("fixture-secret", master ?? ""),
    });
    await db.insert(mediaFiles).values({
      id: file,
      userId: user,
      storageNodeId: node,
      objectKey: file,
      originalFilename: "fixture.mp4",
      mimeType: "video/mp4",
      sizeBytes: 30n,
      status: media.ready,
    });
    await db.insert(socialAccounts).values({
      id: account,
      userId: user,
      platform: platformSchema.enum.tiktok,
      platformAccountId: account,
      username: "fixture",
      displayName: "Fixture",
      accessTokenEncrypted: encryptSecret("fixture-oauth", master ?? ""),
    });
    await db.insert(publishRecords).values({
      id: record,
      userId: user,
      mediaFileId: file,
      socialAccountId: account,
      platform: platformSchema.enum.tiktok,
      title: "Fixture",
      scheduledAt: new Date(),
      quotaDate: new Date().toISOString().slice(0, 10),
      status: publication.queued,
    });
    await db.insert(jobs).values({
      id: record,
      type: jobType.publish_video,
      payload: { publishRecordId: record },
    });
    app = await NestFactory.create(AppModule, { bodyParser: false });
    app.setGlobalPrefix("api");
    app.use(securityHeadersMiddleware);
    app.use(express.raw({ type: "*/*", limit: "1mb" }));
    await app.listen(0, "127.0.0.1");
    const apiAddress = app.getHttpServer().address();
    if (!apiAddress || typeof apiAddress === "string")
      throw new Error("API test port unavailable");
    apiOrigin = `http://127.0.0.1:${apiAddress.port}`;
    adminCookie = await login(admin);
    userCookie = await login(user);
    ordinaryCookie = await login(ordinary);
  }, 30_000);

  afterAll(async () => {
    try {
      storage.close();
      await app?.close();
      await db
        .delete(adminAuditLogs)
        .where(eq(adminAuditLogs.actorUserId, admin));
      await db
        .delete(adminAlertSubscriptions)
        .where(inArray(adminAlertSubscriptions.adminUserId, [admin, ordinary]));
      await db.delete(adminMetricEvents);
      await db.delete(platformRequests);
      await db
        .delete(adminStorageMetricsDaily)
        .where(eq(adminStorageMetricsDaily.storageNodeId, node));
      await db
        .delete(systemSettings)
        .where(
          inArray(systemSettings.key, [
            "ai",
            "smtp",
            "platform_tiktok",
            "platform_youtube",
            "site",
            "public_contact",
            "auth",
            "storage_policy",
            "scheduler",
            "site_availability",
            "public_tour",
          ]),
        );
      await db.delete(tourAssets).where(eq(tourAssets.storageNodeId, node));
      await db
        .delete(jobs)
        .where(
          sql`${jobs.id} = ${record} or ${jobs.dedupeKey} = ${`cleanup:${file}`} or ${jobs.payload} ? 'nodeId' or ${jobs.payload}->>'mediaFileId' = ${file} or ${jobs.type} = ${jobType.revoke_youtube}`,
        );
      await db.delete(publishRecords).where(eq(publishRecords.id, record));
      await db.delete(mediaFiles).where(eq(mediaFiles.id, file));
      await db.delete(socialAccounts).where(eq(socialAccounts.id, account));
      await db.delete(storageNodes).where(eq(storageNodes.id, node));
      await db.delete(users).where(inArray(users.id, [admin, user, ordinary]));
    } finally {
      await releaseLock?.();
      await db?.$client.end();
      vi.unstubAllEnvs();
    }
  });

  it("serves seven UTC days of user statistics only", async () => {
    const response = await api("/api/admin/overview");
    expect(response.status).toBe(200);
    const { data: raw } = await response.json();
    const data = adminOverviewSchema.parse(raw);
    expect(raw).toEqual(data);
    expect(data.daily.at(-1)?.date).toBe(utcDay());
    expect(data.daily).toHaveLength(7);
  });

  it("reports recent members and samples the web process", async () => {
    await db
      .update(users)
      .set({ lastActiveAt: new Date() })
      .where(eq(users.id, user));
    await db
      .update(users)
      .set({ lastActiveAt: new Date(Date.now() - 16 * 60000) })
      .where(eq(users.id, ordinary));
    const health = adminHealthSchema.parse(
      (await (await api("/api/admin/health")).json()).data,
    );
    expect(health.recentActiveUsers).toBe(1);
    expect(health.web.process?.rssBytes).toBeGreaterThan(0);
    expect(health.web.process?.averageCpuCores).toBeGreaterThanOrEqual(0);
  });

  it("reports authorized accounts by platform", async () => {
    const path = "/api/admin/ops/metrics/platforms";
    const response = await api(path);
    const { data } = await response.json();
    expect(data).not.toHaveProperty("daily");
    const result = platformMetricsSchema.parse(data);
    const { tiktok, youtube } = platformSchema.enum;
    expect((await (await api(path)).json()).data).toEqual(result);
    expect((await api(path, "GET", ordinaryCookie)).status).toBe(403);
    expect(data).not.toHaveProperty("tiktokWebhook");
    expect(result.authorized).toEqual({ [tiktok]: 1, [youtube]: 0 });
  });

  it("filters run dates before pagination", async () => {
    const [job] = await db
      .select({ runAt: jobs.runAt })
      .from(jobs)
      .where(eq(jobs.id, record));
    const date = utcDay(job.runAt);
    const list = async (day: string) =>
      api(
        `/api/admin/ops/jobs?userId=${user}&platform=${platformSchema.enum.tiktok}&email=EXAMPLE.TEST&type=${jobType.publish_video}&status=${jobState.queued}&runDate=${day}&pageSize=1`,
      );
    expect(await (await list(date)).json()).toMatchObject({
      data: { items: [{ id: record }], pagination: { total: 1 } },
    });
    expect(await (await list(shiftDay(date, 1))).json()).toMatchObject({
      data: { items: [], pagination: { total: 0 } },
    });
    expect((await list("invalid")).status).toBe(400);
  });

  it("protects the default quota tier and audits only successful edits", async () => {
    await adminCases.defaultTierCases(db, api, ordinaryCookie);
  });

  it("keeps per-user quota aggregates separate and includes empty users", async () => {
    const response = await api("/api/admin/users?pageSize=8");
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(data.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: user,
          usage: {
            connectedAccounts: 1,
            dailyPublishes: 1,
            storageBytes: 30,
            largestFileBytes: 30,
          },
        }),
        expect.objectContaining({
          id: ordinary,
          usage: {
            connectedAccounts: 0,
            dailyPublishes: 0,
            storageBytes: 0,
            largestFileBytes: 0,
          },
        }),
      ]),
    );
    await adminCases.adminListCases(api, user);
    const filtered = await api("/api/admin/users?tierId=missing&pageSize=1");
    expect(await filtered.json()).toMatchObject({
      data: { items: [], pagination: { total: 0 } },
    });
    const tiers = await api("/api/admin/quota-tiers");
    expect((await tiers.json()).data).toEqual(
      expect.arrayContaining([expect.objectContaining({ assignedUsers: 2 })]),
    );
  });

  it("audits manual R2 syncs and rolls back rejected requests", async () => {
    await adminCases.storageSyncCases(
      api,
      user,
      ordinaryCookie,
      db,
      admin,
      adminCookie,
      app.get(AdminStorageService),
      app.get(R2PreflightService),
    );
  });

  it("validates storage preflight through the route handler", async () => {
    await adminCases.preflightRouteCases(
      api,
      app.get(R2PreflightService),
      adminCookie,
      ordinaryCookie,
    );
  });

  it("serves administrator tour previews with range support and admin-only access", async () => {
    const tourId = randomUUID();
    const bytes = Buffer.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
    ]);
    const path = `/integration/tour/${tourId}`;
    objects.set(path, { bytes, type: "image/png" });
    await db.insert(tourAssets).values({
      id: tourId,
      storageNodeId: node,
      mime: "image/png",
      sizeBytes: BigInt(bytes.length),
    });
    const tour = async (cookie?: string, range?: string) =>
      api(
        `/api/admin/tour/${tourId}`,
        "GET",
        cookie ?? "",
        undefined,
        range ? { range } : {},
      );
    try {
      expect((await tour()).status).toBe(401);
      expect((await tour(ordinaryCookie)).status).toBe(403);
      const full = await tour(adminCookie);
      expect(full.status).toBe(200);
      expect(full.headers.get("Content-Type")).toBe("image/png");
      expect(full.headers.get("Accept-Ranges")).toBe("bytes");
      expect(Buffer.from(await full.arrayBuffer())).toEqual(bytes);
      const ranged = await tour(adminCookie, "bytes=2-5");
      expect(ranged.status).toBe(206);
      expect(ranged.headers.get("Content-Range")).toBe(
        `bytes 2-5/${bytes.length}`,
      );
      expect(Buffer.from(await ranged.arrayBuffer())).toEqual(
        bytes.subarray(2, 6),
      );
    } finally {
      objects.delete(path);
      await db.delete(tourAssets).where(eq(tourAssets.id, tourId));
    }
  });

  it("reserves and saves tour assets through the API", async () => {
    const storageService = app.get(StorageService);
    const [nodeRow] = await db
      .select()
      .from(storageNodes)
      .where(eq(storageNodes.id, node));
    const select = vi
      .spyOn(storageService, "selectStorageNodeForUpload")
      .mockResolvedValue(nodeRow);
    const presign = vi
      .spyOn(storageService, "createPresignedPutUrl")
      .mockResolvedValue("https://upload.example.test/tour");
    const head = vi.spyOn(storageService, "headObject").mockResolvedValue({
      ContentLength: 12,
      ContentType: "image/png",
    } as never);
    const read = vi
      .spyOn(storageService, "readSmallObject")
      .mockResolvedValue(
        Buffer.from([
          0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
        ]),
      );
    let assetId = "";
    try {
      const reserved = await api("/api/admin/tour", "POST", adminCookie, {
        mime: "image/png",
        size: 12,
      });
      expect(reserved.status).toBe(200);
      const ticket = (await reserved.json()).data;
      assetId = ticket.id;
      expect(ticket.url).toBe("https://upload.example.test/tour");
      const saved = await api("/api/admin/tour", "PUT", adminCookie, {
        ...emptyTour(),
        screens: [{ id: assetId, title: "首页" }],
      });
      const savedText = await saved.text();
      expect(saved.status, savedText).toBe(200);
      expect(JSON.parse(savedText).data).toMatchObject({
        version: 1,
        screens: [{ id: assetId, title: "首页" }],
      });
      const current = await api("/api/admin/tour");
      expect((await current.json()).data).toMatchObject({
        version: 1,
        screens: [{ id: assetId, title: "首页" }],
      });
      expect(select).toHaveBeenCalledWith(12, expect.anything());
      expect(presign).toHaveBeenCalledWith(
        nodeRow,
        `tour/${assetId}`,
        12,
        "image/png",
      );
      expect(head).toHaveBeenCalledWith(
        expect.objectContaining({ id: node }),
        `tour/${assetId}`,
      );
      expect(read).toHaveBeenCalledWith(
        expect.objectContaining({ id: node }),
        `tour/${assetId}`,
        12,
        undefined,
        12,
      );
    } finally {
      select.mockRestore();
      presign.mockRestore();
      head.mockRestore();
      read.mockRestore();
      if (assetId) {
        await db.delete(tourAssets).where(eq(tourAssets.id, assetId));
        await db
          .delete(systemSettings)
          .where(eq(systemSettings.key, "public_tour"));
      }
    }
  });

  it("checks worker heartbeats and monitor alerts", async () => {
    await queueCases(db, api, admin);
  });

  it("denies ordinary sessions across admin domains and protects the administrator", async () => {
    expect((await page("/admin", ordinaryCookie)).status).toBe(403);
    for (const path of [
      "health",
      "overview",
      "users",
      "quota-tiers",
      "storage-nodes",
      "ops/metrics/storage",
      "ops/metrics/platforms",
      "settings",
      "ops/jobs",
    ]) {
      const result = await api(`/api/admin/${path}`, "GET", ordinaryCookie);
      expect(result.status, path).toBe(403);
      expect(await result.json()).toMatchObject({
        error: { code: ERROR_CODES.FORBIDDEN },
      });
    }
    for (const method of ["PATCH", "DELETE"]) {
      const result = await api(
        `/api/admin/users/${admin}`,
        method,
        adminCookie,
        method === "PATCH" ? { status: "disabled" } : undefined,
      );
      expect(result.status).toBe(403);
      expect(await result.json()).toMatchObject({
        error: { code: ERROR_CODES.CANNOT_MODIFY_ADMIN },
      });
    }
  });

  it("returns only storage chart fields and checks the requested node", async () => {
    const date = utcDay();
    await db
      .insert(adminStorageMetricsDaily)
      .values({
        metricDate: date,
        storageNodeId: node,
        usedBytes: 30n,
        collectedAt: new Date(),
      })
      .onConflictDoUpdate({
        target: [
          adminStorageMetricsDaily.metricDate,
          adminStorageMetricsDaily.storageNodeId,
        ],
        set: { usedBytes: 30n, collectedAt: new Date() },
      });
    const path = "/api/admin/ops/metrics/storage";
    for (const suffix of ["", `?storageNodeId=${node}`]) {
      const response = await api(path + suffix);
      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(data).toEqual(storageMetricsResultSchema.parse(data));
      expect(data.daily).toContainEqual({
        date,
        storageNodeId: node,
        usedBytes: 30,
      });
    }
    expect((await api(`${path}?storageNodeId=missing-${node}`)).status).toBe(
      404,
    );
  });

  it("returns measured zero after upload coverage starts and scopes video bytes to the node", async () => {
    await recordMetricEvents(db, [
      {
        metric: "upload_coverage",
        eventKey: "start",
        dimensionKey: "web",
        value: 1n,
      },
      {
        metric: "video_upload",
        eventKey: "another",
        dimensionKey: "other-node",
        value: 12n,
      },
    ]);
    const uploads = async (suffix: string) =>
      storageMetricsResultSchema.parse(
        (await (await api(`/api/admin/ops/metrics/storage${suffix}`)).json())
          .data,
      ).uploadsToday;
    expect(await uploads("")).toMatchObject({ videos: 1, bytes: 12 });
    expect(await uploads(`?storageNodeId=${node}`)).toMatchObject({
      videos: 0,
      bytes: 0,
    });
  });

  it("recalibrates storage from ready media for administrators only", async () => {
    const metrics = await api(
      `/api/admin/ops/metrics/storage?storageNodeId=${node}`,
    );
    const { data } = await metrics.json();
    expect(data).toEqual(storageMetricsResultSchema.parse(data));
    const path = "/api/admin/storage-nodes/recalibrate";
    expect((await api(path, "POST", ordinaryCookie)).status).toBe(403);
    await db
      .update(storageNodes)
      .set({ usedBytes: 123n })
      .where(eq(storageNodes.id, node));
    expect((await api(path, "POST")).status).toBe(200);
    const result = await api("/api/admin/storage-nodes");
    expect(await result.json()).toMatchObject({
      data: [{ id: node, usedBytes: 30, capacityLimitBytes: 0 }],
    });
  });

  it("publishes only configured contact details and current policy dates", async () => {
    await publicSiteCases(api, page, adminCookie, ordinaryCookie);
  });

  it("revokes sessions and queued publications on disable and offboards media on deletion", async () => {
    const result = await api(`/api/admin/users/${user}`, "PATCH", adminCookie, {
      status: "disabled",
    });
    expect(result.status, await result.text()).toBe(200);
    expect(
      await db.select().from(sessions).where(eq(sessions.userId, user)),
    ).toHaveLength(0);
    expect((await api("/api/auth/get-session", "GET", userCookie)).status).toBe(
      401,
    );
    expect(
      (await db.select().from(jobs).where(eq(jobs.id, record)))[0].status,
    ).toBe(jobState.cancelled);
    expect(
      (
        await db
          .select()
          .from(publishRecords)
          .where(eq(publishRecords.id, record))
      )[0].status,
    ).toBe(publication.cancelled);
    await adminCases.deleteAndCheckUserCounts(api, user);
    expect(
      await db
        .select()
        .from(socialAccounts)
        .where(eq(socialAccounts.id, account)),
    ).toHaveLength(0);
    expect(
      (await db.select().from(mediaFiles).where(eq(mediaFiles.id, file)))[0],
    ).toMatchObject({ userId: null, status: media.deleting });
    expect(
      (
        await db
          .select()
          .from(jobs)
          .where(eq(jobs.dedupeKey, `cleanup:${file}`))
      )[0].type,
    ).toBe(jobType.cleanup_object);
    expect(deletions).toEqual([]);
  });

  it("encrypts credentials, preserves blank edits and exposes presence flags", async () => {
    const check = (cookie: string) =>
      api("/api/admin/settings/platform/check", "POST", cookie, {
        platform: platformSchema.enum.tiktok,
      });
    expect((await check(ordinaryCookie)).status).toBe(403);
    expect((await (await check(adminCookie)).json()).error.code).toBe(
      ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
    );
    const update = await api(
      "/api/admin/settings/platform_tiktok",
      "PUT",
      adminCookie,
      { clientId: "fixture-client", clientSecret: "fixture-platform-secret" },
    );
    expect(update.status).toBe(200);
    expect(await update.text()).not.toContain("fixture-platform-secret");
    expect(await (await check(adminCookie)).json()).toEqual({
      ok: true,
      data: null,
    });
    const [saved] = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, "platform_tiktok"));
    expect(decryptJson(saved.secretsEncrypted ?? "", master ?? "")).toEqual({
      clientSecret: "fixture-platform-secret",
    });
    await db
      .update(systemSettings)
      .set({ secretsEncrypted: "not-encrypted" })
      .where(eq(systemSettings.key, "platform_tiktok"));
    try {
      const corrupt = await check(adminCookie);
      expect(corrupt.status).toBe(500);
      expect((await corrupt.json()).error).toMatchObject({
        code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
        message: "Platform OAuth credentials could not be decrypted",
      });
    } finally {
      await db
        .update(systemSettings)
        .set({ secretsEncrypted: saved.secretsEncrypted })
        .where(eq(systemSettings.key, "platform_tiktok"));
    }
    expect(
      (
        await api("/api/admin/settings/platform_tiktok", "PUT", adminCookie, {
          clientId: "fixture-edited",
          clientSecret: "",
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await db
          .select()
          .from(systemSettings)
          .where(eq(systemSettings.key, "platform_tiktok"))
      )[0].secretsEncrypted,
    ).toBe(saved.secretsEncrypted);
    const preflight = app.get(R2PreflightService);
    const report = {
      storage: true,
      analytics: true,
      cors: "compatible" as const,
      period: {
        periodStart: new Date(Date.now() - 60000).toISOString(),
        periodEnd: new Date(Date.now() + 86400000).toISOString(),
      },
    };
    const spy = vi.spyOn(preflight, "inspectR2").mockResolvedValue(report);
    try {
      const tested = await api(`/api/admin/storage-nodes/${node}/test`, "POST");
      expect(tested.status).toBe(200);
      expect((await tested.json()).data).toEqual(report);
      expect(spy).toHaveBeenCalledWith({
        accountId: expect.any(String),
        bucket: "integration",
        accessKeyId: "fixture-access",
        secretAccessKey: "fixture-secret",
        analyticsToken: "fixture-stats",
      });
    } finally {
      spy.mockRestore();
    }
    await adminCases.rotateNodeCase(
      api,
      preflight,
      node,
      adminCookie,
      db,
      master ?? "",
    );
  });

  it("commits runtime groups and audits together, including stale second writes", async () => {
    const path = "/api/admin/settings";
    const read = async () =>
      adminSettingsSchema.parse((await (await api(path)).json()).data);
    const put = (body: object, cookie = adminCookie) =>
      api(`${path}/runtime`, "PUT", cookie, body);
    const audits = () =>
      db
        .select({ target: adminAuditLogs.targetId })
        .from(adminAuditLogs)
        .where(eq(adminAuditLogs.actorUserId, admin));
    const before = await read();
    expect(before.alertSubscriptions).toEqual(
      (await (await api("/api/admin/ops/alerts/subscriptions")).json()).data,
    );
    expect(before.tour).toEqual(
      (await (await api("/api/admin/tour")).json()).data,
    );
    const initial = (await audits()).length;
    const storage_policy = {
      retentionDays: 8,
      unpublishedRetentionDays: 4,
      expectedUpdatedAt: before.versions?.storage_policy,
    };
    const scheduler = {
      ...before.scheduler,
      syncIntervalHours: 17,
      expectedUpdatedAt: before.versions?.scheduler,
    };
    const both = { storage_policy, scheduler };
    expect((await put(both, "")).status).toBe(401);
    expect((await put(both, ordinaryCookie)).status).toBe(403);
    for (const key of ["scheduler", "storage_policy"] as const)
      expect(
        (await api(`${path}/${key}`, "PUT", adminCookie, both[key])).status,
      ).toBe(404);
    const result = await put(both);
    expect(result.status).toBe(200);
    const saved = adminSettingsSchema.parse((await result.json()).data);
    expect(saved.storage_policy).toEqual({
      retentionDays: 8,
      unpublishedRetentionDays: 4,
    });
    expect(saved.scheduler.syncIntervalHours).toBe(17);
    expect(await audits()).toHaveLength(initial + 2);
    for (const key of ["scheduler", "storage_policy"] as const) {
      expect(saved.versions?.[key]).not.toBe(before.versions?.[key]);
      const stale = await put({
        storage_policy: {
          retentionDays: 9,
          unpublishedRetentionDays: 5,
          expectedUpdatedAt: (key === "storage_policy" ? before : saved)
            .versions?.storage_policy,
        },
        scheduler: {
          ...before.scheduler,
          expectedUpdatedAt: (key === "scheduler" ? before : saved).versions
            ?.scheduler,
        },
      });
      expect(stale.status).toBe(409);
      expect((await stale.json()).error.code).toBe(
        ERROR_CODES.SITE_SETTINGS_CONFLICT,
      );
      expect(await read()).toEqual(saved);
      expect(await audits()).toHaveLength(initial + 2);
    }
    expect(
      (
        await put({
          storage_policy: {
            retentionDays: 9,
            unpublishedRetentionDays: 5,
            expectedUpdatedAt: saved.versions?.storage_policy,
          },
          scheduler: { ...scheduler, syncIntervalHours: 0 },
        })
      ).status,
    ).toBe(400);
    expect(await read()).toEqual(saved);
    for (const key of ["scheduler", "storage_policy"] as const) {
      const response = await put({
        [key]: { ...before[key], expectedUpdatedAt: saved.versions?.[key] },
      });
      expect(response.status).toBe(200);
      expect((await read())[key]).toEqual(before[key]);
    }
    expect(await audits()).toHaveLength(initial + 4);
  });

  it("isolates malformed groups and serializes edits against the same version", async () => {
    const path = "/api/admin/settings";
    const [scheduler] = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, "scheduler"));
    const broken = { activeWindowDays: "private-invalid-value" };
    await db
      .update(systemSettings)
      .set({ valueJson: broken })
      .where(eq(systemSettings.key, "scheduler"));
    try {
      const response = await api(path);
      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(data.invalidGroups).toEqual(["scheduler"]);
      expect(JSON.stringify(data)).not.toContain("private-invalid-value");
      expect(data.public_contact.operatorName).toBe("Review Operator");
      const edits = await Promise.all(
        [true, false].map((registrationEnabled) =>
          api(`${path}/auth`, "PUT", adminCookie, {
            registrationEnabled,
            expectedUpdatedAt: data.versions.auth,
          }),
        ),
      );
      expect(edits.map((r) => r.status).sort()).toEqual([200, 409]);
      for (const edit of edits) {
        const body = await edit.json();
        if (edit.ok)
          expect(body.data.versions.auth).not.toBe(data.versions.auth);
        else expect(body.error.code).toBe(ERROR_CODES.SITE_SETTINGS_CONFLICT);
      }
      const [current] = await db
        .select()
        .from(systemSettings)
        .where(eq(systemSettings.key, "scheduler"));
      expect(current.valueJson).toEqual(broken);
    } finally {
      await db
        .update(systemSettings)
        .set({ valueJson: scheduler.valueJson })
        .where(eq(systemSettings.key, "scheduler"));
      await api(`${path}/auth`, "PUT", adminCookie, {
        registrationEnabled: true,
      });
    }
  });

  it("blocks reusing secrets through either test or save after destination changes", async () => {
    for (const [group, config, change] of [
      [
        "ai",
        {
          enabled: false,
          baseUrl: "https://ai.example.test/v1",
          model: "test",
          protocol: "chat_completions",
          apiKey: "fixture-key",
        },
        { baseUrl: "https://new.example.test/v1", apiKey: "" },
      ],
      [
        "smtp",
        {
          enabled: false,
          host: "mail.example.test",
          port: 587,
          from: "me@example.test",
          username: "test",
          password: "fixture-pass",
        },
        { host: "new.example.test", password: "" },
      ],
    ] as const) {
      const path = `/api/admin/settings/${group}`;
      const create = () =>
        api(path, "PUT", adminCookie, { ...config, expectedUpdatedAt: null });
      expect((await create()).status).toBe(200);
      expect((await create()).status).toBe(409);
      const test =
        group === "smtp" ? { ...change, to: "me@example.test" } : change;
      for (const response of [
        await api(path, "PUT", adminCookie, { ...config, ...change }),
        await api(`${path}/test`, "POST", adminCookie, test),
      ]) {
        expect(response.status).toBe(400);
        expect((await response.json()).error.code).toBe(
          ERROR_CODES.VALIDATION_ERROR,
        );
      }
      const { data } = await (await api("/api/admin/settings")).json();
      expect(data[group]).toMatchObject(
        group === "ai" ? { baseUrl: config.baseUrl } : { host: config.host },
      );
    }
  });

  it("lists AI models and tests AI and SMTP connections through the API", async () => {
    const ai = app.get(AiService);
    const fetchModels = vi
      .spyOn(ai, "fetchAiModels")
      .mockResolvedValue({ models: ["fixture-model"] });
    const testAi = vi
      .spyOn(ai, "testAiConnection")
      .mockResolvedValue(undefined);
    const mailer = app.get(MailerService);
    const send = vi.fn().mockResolvedValue(undefined);
    const createMailer = vi
      .spyOn(mailer, "createMailer")
      .mockReturnValue({ send } as never);
    try {
      const models = await api(
        "/api/admin/settings/ai/models",
        "POST",
        adminCookie,
        {
          baseUrl: "https://ai.example.test/v1",
          apiKey: "fixture-key",
          protocol: "chat_completions",
        },
      );
      expect(models.status).toBe(200);
      expect((await models.json()).data).toEqual({ models: ["fixture-model"] });
      expect(fetchModels).toHaveBeenCalledWith(
        expect.objectContaining({
          baseUrl: "https://ai.example.test/v1",
          apiKey: "fixture-key",
          protocol: "chat_completions",
        }),
      );
      const tested = await api(
        "/api/admin/settings/ai/test",
        "POST",
        adminCookie,
        {
          baseUrl: "https://ai.example.test/v1",
          apiKey: "fixture-key",
          model: "fixture-model",
          protocol: "chat_completions",
        },
      );
      expect(tested.status).toBe(200);
      expect((await tested.json()).data).toEqual({
        protocol: "chat_completions",
        path: "/chat/completions",
      });
      expect(testAi).toHaveBeenCalledWith(
        expect.objectContaining({ model: "fixture-model" }),
      );
      const smtp = await api(
        "/api/admin/settings/smtp/test",
        "POST",
        adminCookie,
        {
          host: "mail.example.test",
          port: 587,
          from: "me@example.test",
          username: "test",
          password: "fixture-pass",
          to: "me@example.test",
        },
      );
      expect(smtp.status).toBe(200);
      expect((await smtp.json()).data).toEqual({ to: "me@example.test" });
      expect(createMailer).toHaveBeenCalledWith(
        expect.objectContaining({
          host: "mail.example.test",
          port: 587,
          enabled: true,
        }),
      );
      expect(send).toHaveBeenCalledWith(
        "me@example.test",
        expect.objectContaining({ subject: expect.any(String) }),
      );
      const [savedSmtp] = await db
        .select()
        .from(systemSettings)
        .where(eq(systemSettings.key, "smtp"));
      await db
        .update(systemSettings)
        .set({ secretsEncrypted: "not-encrypted" })
        .where(eq(systemSettings.key, "smtp"));
      try {
        const corrupt = await api(
          "/api/admin/settings/smtp/test",
          "POST",
          adminCookie,
          { to: "me@example.test" },
        );
        expect(corrupt.status).toBe(500);
        expect((await corrupt.json()).error).toMatchObject({
          code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
          message: "SMTP credentials could not be decrypted",
        });
      } finally {
        if (savedSmtp)
          await db
            .update(systemSettings)
            .set({ secretsEncrypted: savedSmtp.secretsEncrypted })
            .where(eq(systemSettings.key, "smtp"));
        else
          await db.delete(systemSettings).where(eq(systemSettings.key, "smtp"));
      }
    } finally {
      fetchModels.mockRestore();
      testAi.mockRestore();
      createMailer.mockRestore();
    }
  });

  it("keeps alerts pending instead of suppressing them when SMTP credentials cannot be decrypted", async () => {
    const alertId = `alert-${id}`;
    const alertType = adminAlertTypeSchema.enum.worker_offline;
    const subscriptionWhere = and(
      eq(adminAlertSubscriptions.adminUserId, admin),
      eq(adminAlertSubscriptions.alertType, alertType),
    );
    const [previousSmtp] = await db
      .select()
      .from(systemSettings)
      .where(eq(systemSettings.key, "smtp"));
    const [previousSubscription] = await db
      .select()
      .from(adminAlertSubscriptions)
      .where(subscriptionWhere);
    const [previousAdmin] = await db
      .select({ emailVerified: users.emailVerified })
      .from(users)
      .where(eq(users.id, admin));
    try {
      await db
        .update(users)
        .set({ emailVerified: true })
        .where(eq(users.id, admin));
      await db
        .insert(adminAlertSubscriptions)
        .values({
          adminUserId: admin,
          alertType,
          enabled: true,
          threshold: { seconds: 180 },
          cooldownSeconds: 300,
        })
        .onConflictDoUpdate({
          target: [
            adminAlertSubscriptions.adminUserId,
            adminAlertSubscriptions.alertType,
          ],
          set: {
            enabled: true,
            threshold: { seconds: 180 },
            cooldownSeconds: 300,
          },
        });
      await db.insert(adminAlertEvents).values({
        id: alertId,
        adminUserId: admin,
        alertType,
        subjectKey: `subject-${id}`,
        observedValue: 200n,
        thresholdSnapshot: { seconds: 180 },
        triggeredAt: new Date(0),
        deliveryUpdatedAt: new Date(0),
        deliveryStatus: "pending",
      });
      const smtp = {
        valueJson: {
          enabled: true,
          host: "mail.example.test",
          port: 587,
          from: "me@example.test",
          username: "test",
        },
        secretsEncrypted: "not-encrypted",
      };
      if (previousSmtp)
        await db
          .update(systemSettings)
          .set(smtp)
          .where(eq(systemSettings.key, "smtp"));
      else await db.insert(systemSettings).values({ key: "smtp", ...smtp });
      await expect(
        dispatchAdminAlerts(db, master ?? "", async () => webOrigin ?? ""),
      ).rejects.toMatchObject({
        code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
        message: "SMTP credentials could not be decrypted",
      });
      const [row] = await db
        .select()
        .from(adminAlertEvents)
        .where(eq(adminAlertEvents.id, alertId));
      expect(row).toMatchObject({
        deliveryStatus: "pending",
        lastErrorCode: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
      });
      expect(row?.lastErrorCode).not.toBe("SMTP_UNAVAILABLE");
    } finally {
      await db.delete(adminAlertEvents).where(eq(adminAlertEvents.id, alertId));
      if (previousSubscription)
        await db
          .insert(adminAlertSubscriptions)
          .values(previousSubscription)
          .onConflictDoUpdate({
            target: [
              adminAlertSubscriptions.adminUserId,
              adminAlertSubscriptions.alertType,
            ],
            set: {
              enabled: previousSubscription.enabled,
              threshold: previousSubscription.threshold,
              cooldownSeconds: previousSubscription.cooldownSeconds,
              updatedAt: previousSubscription.updatedAt,
            },
          });
      else await db.delete(adminAlertSubscriptions).where(subscriptionWhere);
      if (previousSmtp)
        await db
          .update(systemSettings)
          .set({
            valueJson: previousSmtp.valueJson,
            secretsEncrypted: previousSmtp.secretsEncrypted,
          })
          .where(eq(systemSettings.key, "smtp"));
      else
        await db.delete(systemSettings).where(eq(systemSettings.key, "smtp"));
      if (previousAdmin)
        await db
          .update(users)
          .set({ emailVerified: previousAdmin.emailVerified })
          .where(eq(users.id, admin));
    }
  });

  it("returns 401/403 at the admin auth boundary", async () => {
    for (const path of [
      "/api/admin/ops/logs",
      "/api/admin/ops/logs/export",
      "/api/admin/ops/metrics/platforms",
      "/api/admin/ops/metrics/storage",
      "/api/admin/ops/alerts/subscriptions",
    ]) {
      expect((await api(path, "GET", "")).status).toBe(401);
      const denied = await api(path, "GET", ordinaryCookie);
      expect(denied.status).toBe(403);
      expect((await denied.json()).error.code).toBe(ERROR_CODES.FORBIDDEN);
    }
  });

  it("writes audit summaries transactionally without persisting secret input to the log", async () => {
    await db
      .delete(adminAuditLogs)
      .where(eq(adminAuditLogs.actorUserId, admin));
    const fixtures = [
      [
        "ai",
        {
          enabled: false,
          baseUrl: "",
          model: "fixture",
          protocol: "chat_completions",
          apiKey: "audit-api-key-sensitive",
        },
      ],
      [
        "smtp",
        {
          enabled: false,
          host: "",
          port: 587,
          from: "",
          username: "",
          password: "audit-password-sensitive",
        },
      ],
      [
        "platform_youtube",
        { clientId: "fixture", clientSecret: "audit-oauth-sensitive" },
      ],
    ] as const;
    try {
      for (const [domain, body] of fixtures) {
        const response = await api(
          `/api/admin/settings/${domain}`,
          "PUT",
          adminCookie,
          body,
        );
        expect(response.status, await response.text()).toBe(200);
      }
      const rows = await db
        .select()
        .from(adminAuditLogs)
        .where(
          and(
            eq(adminAuditLogs.actorUserId, admin),
            eq(
              adminAuditLogs.actionType,
              auditActionSchema.enum.update_site_settings,
            ),
          ),
        );
      expect(rows).toHaveLength(3);
      expect(rows.every((row) => row.changeSummary.credentialsUpdated)).toBe(
        true,
      );
      expect(JSON.stringify(rows)).not.toMatch(
        /audit-(api-key|password|oauth)-sensitive|v1:/,
      );
      const result = await api(
        "/api/admin/ops/logs?level=info&q=update_site_settings&pageSize=2",
      );
      expect((await result.json()).data.pagination).toMatchObject({
        total: 3,
        totalPages: 2,
      });
      const path = "/api/admin/ops/logs/export";
      const query = new URLSearchParams({
        level: "info",
        q: "update_site_settings",
      });
      const csv = await api(`${path}?${query}`);
      expect(csv.status).toBe(200);
      expect(csv.headers.get("content-type")).toContain("text/csv");
      const body = await csv.text();
      expect(body.trim().split("\r\n")).toHaveLength(4);
      expect(body).toContain("credentialsUpdated");
      expect(body).not.toMatch(/audit-(api-key|password|oauth)-sensitive|v1:/);
      expect((await api(`${path}?from=${utcDay()}`)).status).toBe(400);
    } finally {
      await db
        .delete(systemSettings)
        .where(inArray(systemSettings.key, ["ai", "smtp", "platform_youtube"]));
    }
  });

  it("serializes concurrent alerts and suppresses recurrences within the cooldown", async () => {
    const alertType = adminAlertTypeSchema.enum.queue_backlog;
    const key = { adminUserId: admin, alertType };
    const invalid = await api(
      `/api/admin/ops/alerts/subscriptions/${alertType}`,
      "PUT",
      adminCookie,
      { enabled: true, threshold: { seconds: 4 }, cooldownSeconds: 60 },
    );
    expect(invalid.status).toBe(400);
    const saved = await api(
      `/api/admin/ops/alerts/subscriptions/${alertType}`,
      "PUT",
      adminCookie,
      { enabled: true, threshold: { readyJobs: 5 }, cooldownSeconds: 120 },
    );
    expect(saved.status).toBe(200);
    const sample = [{ key: "fixture-queue", value: 7n }];
    const start = new Date(Date.now() - 3_600_000);
    const at = (seconds: number) => new Date(start.getTime() + seconds * 1000);
    const rows = () =>
      db
        .select()
        .from(adminAlertEvents)
        .where(
          and(
            eq(adminAlertEvents.adminUserId, admin),
            eq(adminAlertEvents.subjectKey, "fixture-queue"),
          ),
        );
    const detector = app.get(AlertDetectorService);
    await Promise.all([
      detector.reconcileAlerts(db, key, sample, at(0)),
      detector.reconcileAlerts(db, key, sample, at(0)),
    ]);
    expect(await rows()).toHaveLength(1);
    await detector.reconcileAlerts(db, key, [], at(15));
    await detector.reconcileAlerts(db, key, sample, at(30));
    expect(await rows()).toHaveLength(1);
    await detector.reconcileAlerts(db, key, sample, at(121));
    expect(await rows()).toHaveLength(2);
    const events = await rows();
    expect(events.filter((row) => !row.resolvedAt)).toHaveLength(1);
  });

  it("deduplicates minute samples and preserves open auth alerts across missing windows", async () => {
    const type = adminAlertTypeSchema.enum.auth_rate_limited;
    const path = `/api/admin/ops/alerts/subscriptions/${type}`;
    const settings = {
      enabled: true,
      threshold: { blockedAttempts: 2 },
      cooldownSeconds: 60,
    };
    expect((await api(path, "PUT", ordinaryCookie, settings)).status).toBe(403);
    expect((await api(path, "PUT", adminCookie, settings)).status).toBe(200);
    const start = Math.floor(Date.now() / 60000) * 60000 - 3600000;
    const at = (m: number) => new Date(start + m * 60000);
    const samples = app.get(RequestSamplesService);
    const detector = app.get(AlertDetectorService);
    samples.startRequestSampling(start);
    samples.recordAuthLimit(start + 100);
    samples.recordAuthLimit(start + 500);
    const scan = (m: number) => detector.scanAdminAlerts(db, at(m));
    const rows = () =>
      db
        .select()
        .from(adminAlertEvents)
        .where(eq(adminAlertEvents.alertType, type));
    await scan(5);
    expect(await samples.authLimitCount(db, at(5))).toBeNull();
    await scan(6);
    await scan(6);
    expect(await samples.authLimitCount(db, at(6))).toBe(2);
    expect(await rows()).toMatchObject([
      { observedValue: 2n, resolvedAt: null },
    ]);
    expect(await samples.authLimitCount(db, at(8))).toBeNull();
    await scan(5);
    expect(await rows()).toMatchObject([{ resolvedAt: null }]);
    await scan(7);
    expect(await samples.authLimitCount(db, at(7))).toBe(0);
    expect(await rows()).toMatchObject([{ resolvedAt: at(7) }]);
  });

  it("isolates signature alerts by platform and excludes skipped POSTs from success rates", async () => {
    const type = adminAlertTypeSchema.enum.webhook_signature_failed;
    const path = `/api/admin/ops/alerts/subscriptions/${type}`;
    const settings = {
      enabled: true,
      threshold: { invalidSignatures: 2 },
      cooldownSeconds: 60,
    };
    expect((await api(path, "PUT", ordinaryCookie, settings)).status).toBe(403);
    expect((await api(path, "PUT", adminCookie, settings)).status).toBe(200);
    const start = Math.floor(Date.now() / 60000) * 60000 - 1800000;
    const at = (m: number) => new Date(start + m * 60000);
    const samples = app.get(RequestSamplesService);
    const detector = app.get(AlertDetectorService);
    samples.startRequestSampling(start);
    const { tiktok, youtube } = platformSchema.enum;
    const o = webhookOutcomeSchema.enum;
    for (const outcome of [
      ...webhookOutcomeSchema.options,
      o.processed,
      o.invalidSignature,
    ])
      samples.recordWebhook(tiktok, outcome, start + 100);
    samples.recordWebhook(youtube, o.invalidSignature, start + 100);
    const scan = (m: number) => detector.scanAdminAlerts(db, at(m));
    const rows = () =>
      db
        .select()
        .from(adminAlertEvents)
        .where(eq(adminAlertEvents.alertType, type));
    expect(await samples.webhookProcessing(db, at(6))).toBeNull();
    await scan(6);
    await scan(6);
    expect(
      (await samples.webhookProcessing(db, at(6)))?.platforms,
    ).toMatchObject({
      [tiktok]: {
        successRate: 2 / 3,
        counts: {
          processed: 2,
          failed: 1,
          duplicate: 1,
          ignored: 1,
          rejected: 1,
          invalidSignature: 2,
        },
      },
      [youtube]: { successRate: null, counts: { invalidSignature: 1 } },
    });
    expect(await rows()).toMatchObject([
      { subjectKey: tiktok, observedValue: 2n, resolvedAt: null },
    ]);
    await scan(-60);
    expect(await rows()).toMatchObject([{ resolvedAt: null }]);
    await scan(7);
    expect(await rows()).toMatchObject([{ resolvedAt: at(7) }]);
  });

  it("restricts the read-only log feed to administrators", async () => {
    const path = "/api/admin/ops/logs";
    expect((await api(path, "GET", "")).status).toBe(401);
    expect((await api(path, "GET", ordinaryCookie)).status).toBe(403);
    expect((await api(path, "DELETE")).status).toBe(404);
    for (const q of ["page=0", "pageSize=101", "kind=unknown"])
      expect((await api(`${path}?${q}`)).status).toBe(400);
  });

  it("pages mixed logs with stable ties, scoped counts and sanitized summaries", async ({
    onTestFinished,
  }) => {
    async function read(q = "") {
      const response = await api(`/api/admin/ops/logs?${q}`);
      expect(response.status).toBe(200);
      const data = (await response.json()).data;
      expect(JSON.stringify(data)).not.toContain("private-marker");
      return adminLogsResultSchema.parse(data);
    }
    const at = new Date("2099-01-01T00:00:00Z");
    const subscription = {
      alertType: "worker_offline" as const,
      threshold: { seconds: 180 },
      cooldownSeconds: 300,
    };
    await db
      .insert(adminAlertSubscriptions)
      .values(
        [admin, ordinary].map((adminUserId) => ({
          ...subscription,
          adminUserId,
        })),
      )
      .onConflictDoNothing();
    const event = {
      adminUserId: admin,
      alertType: subscription.alertType,
      subjectKey: id,
      observedValue: 200n,
      thresholdSnapshot: subscription.threshold,
      deliveryStatus: "suppressed" as const,
      triggeredAt: at,
    };
    await db.insert(adminAlertEvents).values([
      { ...event, id },
      {
        ...event,
        id: `closed-${id}`,
        triggeredAt: new Date(at.getTime() - 1000),
        resolvedAt: at,
      },
      { ...event, id: `hidden-${id}`, adminUserId: ordinary },
    ]);
    await db.insert(adminAuditLogs).values({
      id,
      actorUserId: admin,
      actionType: "update_site_settings",
      targetType: "setting",
      targetId: "ai",
      createdAt: at,
      changeSummary: {
        changedFields: ["model", "private-marker"],
        credentialsUpdated: true,
        apiKey: "private-marker",
        password: "private-marker",
        token: "private-marker",
      },
    });
    onTestFinished(async () => {
      await db.delete(adminAuditLogs).where(eq(adminAuditLogs.id, id));
      await db
        .delete(adminAlertSubscriptions)
        .where(
          and(
            eq(adminAlertSubscriptions.alertType, "worker_offline"),
            inArray(adminAlertSubscriptions.adminUserId, [admin, ordinary]),
          ),
        );
    });
    const window = "from=2098-12-31&to=2099-01-02";
    const first = await read(`${window}&pageSize=1`);
    expect(first.counts).toEqual({ all: 3, info: 1, warn: 1, error: 1 });
    expect(first.items).toMatchObject([
      {
        id,
        kind: "audit",
        timestamp: at.toISOString(),
        summary: {
          changeSummary: {
            changedFields: ["model"],
            credentialsUpdated: true,
          },
        },
      },
    ]);
    expect((await read(`${window}&pageSize=1&page=2`)).items).toMatchObject([
      { id, kind: "alert", status: "unresolved" },
    ]);
    expect((await read(`${window}&pageSize=1&page=3`)).items).toMatchObject([
      { id: `closed-${id}`, status: "resolved" },
    ]);
    for (const level of ["info", "warn", "error"] as const) {
      const data = await read(`${window}&level=${level}`);
      expect(data.counts).toEqual(first.counts);
      expect(data.pagination.total).toBe(first.counts[level]);
      expect(data.items.every((row) => row.level === level)).toBe(true);
    }
    expect(
      (await read(`${window}&pageSize=1&page=${first.counts.all + 1}`)).items,
    ).toEqual([]);
  });

  it("serializes domain deployments and replays uncommitted Caddy successes", async () => {
    const baseEnv = (await import("../../config/env.js")).getApiEnv();
    const settings = app.get(AdminSettingsService);
    const audit = app.get(AdminAuditService);
    const original = audit.write.bind(audit);
    const apply = vi.fn(
      async (_url: unknown, _init: RequestInit) =>
        new Response(null, { status: 200 }),
    );
    const read = async () =>
      (
        await db
          .select()
          .from(systemSettings)
          .where(eq(systemSettings.key, "site"))
      )[0].valueJson;
    const deploy = (domain: string) =>
      settings.saveSettings("site", { domain }, admin);
    try {
      envOverride.current = {
        ...baseEnv,
        CADDY_ADMIN_URL: "http://127.0.0.1:2019",
      };
      vi.stubGlobal("fetch", apply);
      apply.mockResolvedValueOnce(new Response(null, { status: 503 }));
      await expect(deploy("first.example.test")).rejects.toMatchObject({
        code: ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
      });
      expect(await read()).toMatchObject({
        deployment: { domain: "first.example.test", status: "failed" },
      });
      await deploy("second.example.test");
      const config = JSON.parse(String(apply.mock.calls[1][1].body));
      expect(config.admin.origins).toEqual(["http://127.0.0.1:2019"]);
      expect(apply.mock.calls[1][1].headers).toMatchObject({
        origin: config.admin.origins[0],
      });
      expect(config.apps.http.metrics).toEqual({});
      for (const server of ["bootstrap", "site"]) {
        const handlers = config.apps.http.servers[server].routes[0].handle;
        if (server === "site")
          expect(handlers[0].response.set["Strict-Transport-Security"]).toEqual(
            ["max-age=86400"],
          );
        expect(handlers.slice(server === "site" ? 1 : 0)).toMatchObject([
          { handler: "encode", prefer: ["zstd", "gzip"] },
          {
            handler: "subroute",
            routes: [
              {
                match: [{ path: ["/api", "/api/*"] }],
                handle: [
                  {
                    handler: "reverse_proxy",
                    headers: {
                      request: {
                        delete: ["Accept-Encoding"],
                        set: {
                          "X-Tikhub-Client-IP": ["{http.request.remote.host}"],
                        },
                      },
                    },
                    transport: { compression: false },
                    upstreams: [{ dial: "api:3001" }],
                  },
                ],
              },
              {
                handle: [
                  {
                    handler: "reverse_proxy",
                    headers: {
                      request: {
                        delete: ["Accept-Encoding"],
                        set: {
                          "X-Tikhub-Client-IP": ["{http.request.remote.host}"],
                        },
                      },
                    },
                    transport: { compression: false },
                    upstreams: [{ dial: "web:3000" }],
                  },
                ],
              },
            ],
          },
        ]);
      }
      expect(await read()).toMatchObject({ domain: "second.example.test" });
      const write = vi
        .spyOn(audit, "write")
        .mockImplementationOnce(original)
        .mockRejectedValueOnce(new Error("commit failure"));
      await expect(deploy("third.example.test")).rejects.toThrow(
        "commit failure",
      );
      write.mockRestore();
      const pending = await read();
      expect(pending).toMatchObject({
        domain: "second.example.test",
        deployment: { status: "pending" },
      });
      const stale = (pending.deployment as { id: string }).id;
      await Promise.all([
        settings.reconcileDomain(),
        settings.reconcileDomain(),
      ]);
      expect(await read()).toMatchObject({ domain: "third.example.test" });
      expect(apply).toHaveBeenCalledTimes(4);
      await deploy("fourth.example.test");
      await expect(settings.reconcileDomain(stale)).rejects.toMatchObject({
        code: ERROR_CODES.SITE_SETTINGS_CONFLICT,
      });
      expect(apply).toHaveBeenCalledTimes(5);
      const domain = "fourth.example.test";
      expect(await read()).toMatchObject({ domain, ipAccessClosedAt: null });
      apply.mockClear();
      apply
        .mockRejectedValueOnce(new Error("TLS"))
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(new Response("parking page"));
      for (let i = 0; i < 3; i++) {
        await settings.reconcileDomain();
        expect((await read()).ipAccessClosedAt).toBeNull();
      }
      expect(apply).toHaveBeenCalledTimes(3);
      expect(apply).toHaveBeenCalledWith(
        `https://${domain}/api/setup/status`,
        expect.objectContaining({
          redirect: "error",
          signal: expect.any(AbortSignal),
        }),
      );
      const ready = () =>
        Response.json({ ok: true, data: { initialized: true } });
      apply
        .mockResolvedValueOnce(ready())
        .mockResolvedValueOnce(new Response(null, { status: 500 }));
      await expect(settings.reconcileDomain()).rejects.toMatchObject({
        code: ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
      });
      expect((await read()).ipAccessClosedAt).toBeNull();
      apply.mockClear();
      apply.mockImplementation(async (_url, init) =>
        init.method === "POST" ? new Response(null) : ready(),
      );
      await Promise.all([
        settings.reconcileDomain(),
        settings.reconcileDomain(),
      ]);
      const loads = () =>
        apply.mock.calls.filter(([, init]) => init.method === "POST");
      expect(loads()).toHaveLength(1);
      expect(String(loads()[0][0])).toBe("http://127.0.0.1:2019/load");
      expect(
        JSON.parse(String(loads()[0][1].body)).apps.http.servers,
      ).not.toHaveProperty("bootstrap");
      expect((await read()).ipAccessClosedAt).toEqual(expect.any(String));
      const logs = await db
        .select()
        .from(adminAuditLogs)
        .where(eq(adminAuditLogs.actorUserId, admin));
      expect(
        logs.filter((log) => log.changeSummary.ipAccessClosed),
      ).toMatchObject([{ changeSummary: { domain, ipAccessClosed: true } }]);
      apply.mockClear();
      await settings.reconcileDomain();
      expect(apply).not.toHaveBeenCalled();
      await deploy("fifth.example.test");
      expect((await read()).ipAccessClosedAt).toBeNull();
      expect(
        JSON.parse(String(loads()[0][1].body)).apps.http.servers,
      ).toHaveProperty("bootstrap");
      envOverride.current = {
        ...baseEnv,
        CADDY_ADMIN_URL: "http://127.0.0.1:2019",
        BETTER_AUTH_URL: "https://FIFTH.example.test",
      };
      apply.mockClear();
      await settings.reconcileDomain();
      expect(apply).not.toHaveBeenCalled();
    } finally {
      envOverride.current = undefined;
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    }
  }, 20000);

  it("uses the applied site domain for canonical and localized preview URLs", async () => {
    const valueJson = {
      domain: "applied.example.test",
      caddySyncedAt: new Date().toISOString(),
      deployment: {
        id: randomUUID(),
        domain: "failed.example.test",
        status: "failed",
      },
    };
    await db
      .insert(systemSettings)
      .values({ key: "site", valueJson, updatedBy: admin })
      .onConflictDoUpdate({ target: systemSettings.key, set: { valueJson } });
    await publicMetadataCases(page);
  });

  it("enforces site availability roles, windows and audits", async () => {
    const settingsPath = "/api/admin/settings/site_availability";
    const message = { zh: "数据库升级" };
    const announcement = { enabled: true, level: "notice", message };
    const payload = {
      announcement,
      expectedUpdatedAt: null as string | null,
    };
    expect(activeSiteStatus(await readSiteAvailability(db))).toEqual({
      announcement: null,
    });
    expect((await api(settingsPath, "PUT", "", payload)).status).toBe(401);
    expect(
      (await api(settingsPath, "PUT", ordinaryCookie, payload)).status,
    ).toBe(403);
    expect(
      (
        await api(settingsPath, "PUT", adminCookie, {
          ...payload,
          announcement: { ...announcement, message: { zh: " " } },
        })
      ).status,
    ).toBe(400);
    const future = new Date(Date.now() + 60_000).toISOString();
    const firstResponse = await api(settingsPath, "PUT", adminCookie, {
      ...payload,
      announcement: { ...announcement, startsAt: future },
    });
    expect(firstResponse.status).toBe(200);
    const first = (await firstResponse.json()).data;
    expect(first.site_availability.announcement.version).toBe(1);
    expect(
      activeSiteStatus(await readSiteAvailability(db)).announcement,
    ).toBeNull();
    expect((await api(settingsPath, "PUT", adminCookie, payload)).status).toBe(
      409,
    );
    payload.expectedUpdatedAt = first.site_availability.updatedAt;
    const secondResponse = await api(settingsPath, "PUT", adminCookie, payload);
    expect(secondResponse.status).toBe(200);
    const second = (await secondResponse.json()).data;
    expect(
      activeSiteStatus(await readSiteAvailability(db)).announcement,
    ).toMatchObject({ version: 2, message });
    payload.expectedUpdatedAt = second.site_availability.updatedAt;
    const repeatResponse = await api(settingsPath, "PUT", adminCookie, payload);
    expect(repeatResponse.status).toBe(200);
    const repeat = (await repeatResponse.json()).data;
    expect(repeat.site_availability).toEqual(second.site_availability);
    const audits = await db
      .select()
      .from(adminAuditLogs)
      .where(eq(adminAuditLogs.targetId, "site_availability"));
    expect(audits).toHaveLength(2);
    expect(audits).toContainEqual(
      expect.objectContaining({
        actionType: "update_site_settings",
        targetType: "setting",
        actorUserId: admin,
        changeSummary: {
          changedFields: ["announcement.startsAt"],
          announcementEnabled: true,
          level: "notice",
          version: 2,
        },
      }),
    );
    expect(JSON.stringify(audits)).not.toContain(message.zh);
    expect(JSON.stringify(audits)).not.toContain(future);
  });

  it("reads public tour and isolates administrator subscriptions without changing group versions", async () => {
    const rollback = new Error("rollback fixture");
    const settings = app.get(AdminSettingsService);
    try {
      await expect(
        db.transaction(async (tx) => {
          const key = "public_tour";
          await tx.delete(systemSettings).where(eq(systemSettings.key, key));
          const adminId = randomUUID();
          const initial = await settings.getSettings(adminId, tx);
          expect(initial.tour).toEqual(emptyTour());
          for (const item of initial.alertSubscriptions.items) {
            expect(item).toMatchObject({
              enabled: false,
              threshold: defaultAlertThresholds[item.alertType],
              cooldownSeconds: DEFAULT_ALERT_COOLDOWN_SECONDS,
              updatedAt: null,
            });
          }
          const tour = { ...emptyTour(), version: 3, showVideo: false };
          await tx.insert(systemSettings).values({ key, valueJson: tour });
          const configured = await settings.getSettings(adminId, tx);
          expect(configured.tour).toEqual(tour);
          expect(configured.versions).toEqual(initial.versions);
          await tx
            .update(systemSettings)
            .set({ valueJson: { version: -1 } })
            .where(eq(systemSettings.key, key));
          expect(await settings.getSettings(adminId, tx)).toEqual(initial);
          const subscription = {
            alertType: "cleanup_consecutive_failures" as const,
            enabled: true,
            threshold: { consecutiveFailures: 3 },
            cooldownSeconds: 300,
          };
          await tx
            .insert(adminAlertSubscriptions)
            .values({ ...subscription, adminUserId: admin });
          expect(
            (await settings.getSettings(admin, tx)).alertSubscriptions.items,
          ).toContainEqual(expect.objectContaining(subscription));
          expect(
            (await settings.getSettings(randomUUID(), tx)).alertSubscriptions,
          ).toEqual(initial.alertSubscriptions);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      await db
        .delete(systemSettings)
        .where(eq(systemSettings.key, "public_tour"));
    }
  });

  it("sends YouTube revocation only after admin deletion commits", async () => {
    const userId = randomUUID();
    const accountId = randomUUID();
    const [tier] = await db
      .select()
      .from(quotaTiers)
      .where(eq(quotaTiers.isDefault, true));
    await db.insert(users).values({
      id: userId,
      email: `${userId}@example.test`,
      name: "Test",
      tierId: tier.id,
    });
    await db.insert(socialAccounts).values({
      id: accountId,
      userId,
      platform: platformSchema.enum.youtube,
      platformAccountId: randomUUID(),
      displayName: "User",
      username: "test",
      accessTokenEncrypted: encryptSecret("local-fixture", master ?? ""),
    });
    const fetchMock = vi.fn(async (_url: URL, init: RequestInit) => {
      const rows = await db
        .select({ id: socialAccounts.id })
        .from(socialAccounts)
        .where(eq(socialAccounts.id, accountId));
      expect(rows).toHaveLength(0);
      expect(String(init.body)).toBe("token=local-fixture");
      return new Response("");
    });
    const before = new Date();
    vi.stubGlobal("fetch", fetchMock);
    try {
      await app.get(AdminUsersService).deleteUser(userId);
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(await db.select().from(youtubeRevocations)).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
      await db
        .delete(platformRequests)
        .where(gte(platformRequests.occurredAt, before));
    }
  });

  describe("governance metrics and logs", () => {
    const prefix = randomUUID();
    const gid = (name: string) => `${prefix}-${name}`;
    const owner = gid("owner");
    const other = gid("other");
    const tier = gid("tier");
    const gNode = gid("node");
    const gAccount = gid("account");
    const secondAccount = gid("second-account");
    const otherAccount = gid("other-account");
    const blocked = gid("blocked");
    const published = gid("published");
    const failed = gid("failed");
    const offered = gid("offered");
    const claimed = gid("claimed");
    const now = new Date();
    const schedule = new Date(now.getTime() + 3_600_000);
    let initial: Awaited<ReturnType<AdminMetricsService["adminOverview"]>>;

    beforeAll(async () => {
      const metrics = app.get(AdminMetricsService);
      initial = await metrics.adminOverview();
      await db.insert(quotaTiers).values({
        id: tier,
        name: tier,
        maxAccounts: 3,
        maxDailyPublishes: 10,
        maxStorageBytes: 100n,
        maxFileSizeBytes: 20n,
      });
      await db.insert(users).values(
        [owner, other].map((userId) => ({
          id: userId,
          name: userId,
          email: `${userId}@example.test`,
          tierId: tier,
        })),
      );
      await db.insert(socialAccounts).values(
        [gAccount, secondAccount, otherAccount].map((accountId) => ({
          id: accountId,
          userId: accountId === otherAccount ? other : owner,
          platform: platformSchema.enum.youtube,
          platformAccountId: accountId,
          username: accountId,
          displayName: "Same Name",
          accessTokenEncrypted: "fixture",
          ...(accountId === gAccount
            ? {
                status: "reauth_required" as const,
                grantedScopes: ["youtube.upload"],
                lastSyncedAt: now,
              }
            : {}),
        })),
      );
      await db.insert(storageNodes).values({
        id: gNode,
        name: gNode,
        ...r2Fixture("http://localhost", "test"),
        accessKeyEncrypted: "fixture",
        secretKeyEncrypted: "fixture",
        usedBytes: 15n,
      });
      await db.insert(mediaFiles).values({
        id: blocked,
        userId: owner,
        storageNodeId: gNode,
        objectKey: blocked,
        originalFilename: `${blocked}.mp4`,
        sizeBytes: 5n,
        mimeType: "video/mp4",
        status: "ready" as const,
      });
      await db.insert(publishRecords).values(
        [
          {
            id: published,
            status: publication.published,
            socialAccountId: gAccount,
            createdAt: new Date(now.getTime() - 3_000),
          },
          {
            id: failed,
            status: publication.failed,
            socialAccountId: gAccount,
            createdAt: new Date(now.getTime() - 2_000),
          },
          {
            id: offered,
            status: publication.queued,
            socialAccountId: gAccount,
            createdAt: new Date(now.getTime() - 1_000),
          },
          {
            id: claimed,
            status: publication.queued,
            socialAccountId: gAccount,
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
        [offered, claimed].map((publishId, index) => ({
          id: gid(`${publishId}-job`),
          dedupeKey: `publish:${publishId}`,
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
      await db.delete(mediaFiles).where(inArray(mediaFiles.id, [blocked]));
      await db
        .delete(socialAccounts)
        .where(
          inArray(socialAccounts.id, [gAccount, secondAccount, otherAccount]),
        );
      await db.delete(users).where(inArray(users.id, [owner, other]));
      await db.delete(storageNodes).where(eq(storageNodes.id, gNode));
      await db.delete(quotaTiers).where(eq(quotaTiers.id, tier));
    });

    it("counts new users in the total and current UTC day", async () => {
      const result = await app.get(AdminMetricsService).adminOverview();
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
      const save = platformRecorder(db, youtube, gAccount);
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
      const site = await app.get(AdminMetricsService).platformMetrics();
      expect(site.traffic[youtube]).toEqual({ requests: 5 });
      expect(site.traffic[tiktok]).toEqual({ requests: null });
      expect(site).not.toHaveProperty("webhookProcessing");
      const chunks = Array.from({ length: 501 }, () => ({
        ...sample(1, success),
        endpoint: endpoint.video_chunk,
      }));
      await save(chunks);
      await save(chunks);
      expect(
        (await app.get(AdminMetricsService).platformMetrics()).traffic[youtube],
      ).toEqual({ requests: 5 });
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
      const logs = app.get(AdminLogsService);
      const before = await logs.listAdminLogs(owner, query);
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
      const first = await logs.listAdminLogs(owner, query);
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
      const second = await logs.listAdminLogs(owner, { ...query, page: 2 });
      expect(second.items).toMatchObject([
        { endpoint: "oauth_token", label: "auth_error" },
        { endpoint: "video_list", label: "auth_error" },
      ]);
      expect(
        (await logs.listAdminLogs(owner, { ...query, pageSize: 4 })).items,
      ).toEqual([...first.items, ...second.items]);
    });
  });
});
