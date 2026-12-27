import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import {
  adminAlertEvents,
  adminAlertSubscriptions,
  adminAuditLogs,
  adminStorageMetricsDaily,
  authAccounts,
  closeDb,
  createDb,
  type Db,
  getDb,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  publishRecords,
  quotaTiers,
  recordMetricEvents,
  sessions,
  socialAccounts,
  storageNodes,
  systemSettings,
  tourAssets,
  users,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  adminHealthSchema,
  adminLogsResultSchema,
  adminOverviewSchema,
  adminSettingsSchema,
  DEFAULT_ALERT_COOLDOWN_SECONDS,
  defaultAlertThresholds,
  ERROR_CODES,
  emptyTour,
  mediaFileStatusSchema,
  platformMetricsSchema,
  platformSchema,
  publishStatusSchema,
  shiftDay,
  storageMetricsResultSchema,
  userRoleSchema,
  utcDay,
} from "@tikhub/shared";
import { decryptJson, encryptSecret } from "@tikhub/shared/server";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { currentPolicyRecord } from "../policy-record";
import * as adminCases from "./admin-list-cases";
import { publicMetadataCases, publicSiteCases } from "./public-site-cases";
import { queueCases } from "./queue-cases";
import { webhookCases } from "./webhook-cases";

const databaseUrl = process.env.TIKHUB_ADMIN_TEST_DATABASE_URL;
const origin = process.env.TIKHUB_ADMIN_TEST_ORIGIN;
const master = process.env.ENCRYPTION_MASTER_KEY;
const password = "Admin-suite-fixture-only!2026";
const publication = publishStatusSchema.enum;
const media = mediaFileStatusSchema.enum;

describe.runIf(Boolean(databaseUrl && origin && master))(
  "administrator APIs with PostgreSQL",
  () => {
    let db: Db;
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
    let defaultTier: string;
    let adminCookie = "";
    let userCookie = "";
    let ordinaryCookie = "";

    function api(
      path: string,
      method = "GET",
      cookie = adminCookie,
      body?: object,
    ) {
      return fetch(new URL(path, origin), {
        method,
        redirect: "manual",
        headers: {
          origin: origin ?? "",
          cookie,
          "content-type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    }
    async function login(owner: string) {
      const response = await api("/api/auth/sign-in/email", "POST", "", {
        email: `${owner}@example.test`,
        password,
      });
      expect(response.status, await response.text()).toBe(200);
      const cookie = response.headers
        .getSetCookie()
        .find((value) => value.includes("session_token="));
      expect(cookie).toBeDefined();
      return cookie?.split(";")[0] ?? "";
    }

    beforeAll(async () => {
      if (!databaseUrl) throw new Error("Missing admin test database");
      vi.stubEnv("DATABASE_URL", databaseUrl);
      vi.stubEnv("BETTER_AUTH_URL", origin ?? "");
      db = getDb(databaseUrl);
      storage.listen(0, "127.0.0.1");
      await once(storage, "listening");
      const address = storage.address();
      if (!address || typeof address === "string")
        throw new Error("Missing S3 test endpoint");
      const [tier] = await db
        .select()
        .from(quotaTiers)
        .where(eq(quotaTiers.isDefault, true));
      const hash = await hashPassword(password);
      defaultTier = tier.id;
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
      adminCookie = await login(admin);
      userCookie = await login(user);
      ordinaryCookie = await login(ordinary);
    });
    afterAll(async () => {
      storage.close();
      await db
        .update(users)
        .set({ role: userRoleSchema.enum.user, tierId: defaultTier })
        .where(eq(users.id, admin));
      await closeDb();
      vi.unstubAllEnvs();
    });

    it("verifies TikTok callbacks and isolates rechecks from submission", async () => {
      await webhookCases(db, origin ?? "", master ?? "", user, account, file);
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
      );
    });
    it("validates storage preflight through the route handler", async () => {
      await adminCases.preflightRouteCases(adminCookie, ordinaryCookie);
    });
    it("serves administrator tour previews with range support and admin-only access", async () => {
      const id = randomUUID();
      const bytes = Buffer.from([
        0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4,
      ]);
      const path = `/integration/tour/${id}`;
      objects.set(path, { bytes, type: "image/png" });
      await db.insert(tourAssets).values({
        id,
        storageNodeId: node,
        mime: "image/png",
        sizeBytes: BigInt(bytes.length),
      });
      const tour = async (cookie?: string, range?: string) => {
        const { GET } = await import("@/app/api/admin/tour/[id]/route");
        return GET(
          new Request(new URL(`/api/admin/tour/${id}`, origin), {
            headers: {
              ...(cookie ? { cookie } : {}),
              ...(range ? { range } : {}),
            },
          }),
          { params: Promise.resolve({ id }) },
        );
      };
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
        await db.delete(tourAssets).where(eq(tourAssets.id, id));
      }
    });
    it("checks worker heartbeats and monitor alerts", async () => {
      await queueCases(db, api, admin);
    });
    it("denies ordinary sessions across admin domains and protects the administrator", async () => {
      expect((await api("/admin", "GET", ordinaryCookie)).status).toBe(403);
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
      await publicSiteCases(api, adminCookie, ordinaryCookie);
    });

    it("revokes sessions and queued publications on disable and offboards media on deletion", async () => {
      const result = await api(
        `/api/admin/users/${user}`,
        "PATCH",
        adminCookie,
        { status: "disabled" },
      );
      expect(result.status, await result.text()).toBe(200);
      expect(
        await db.select().from(sessions).where(eq(sessions.userId, user)),
      ).toHaveLength(0);
      expect(
        (await api("/api/auth/get-session", "GET", userCookie)).status,
      ).toBe(401);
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
      await adminCases.rotateNodeCase(node, adminCookie, db, master ?? "");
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
    it("restricts the read-only log feed to administrators", async () => {
      const path = "/api/admin/ops/logs";
      expect((await api(path, "GET", "")).status).toBe(401);
      expect((await api(path, "GET", ordinaryCookie)).status).toBe(403);
      expect((await api(path, "DELETE")).status).toBe(405);
      for (const q of ["page=0", "pageSize=101", "kind=unknown"])
        expect((await api(`${path}?${q}`)).status).toBe(400);
    });

    it("pages mixed logs with stable ties, scoped counts and sanitized summaries", async () => {
      async function read(q = "") {
        const response = await api(`/api/admin/ops/logs?${q}`);
        expect(response.status).toBe(200);
        const data = (await response.json()).data;
        expect(JSON.stringify(data)).not.toContain("private-marker");
        return adminLogsResultSchema.parse(data);
      }
      const before = (await read()).counts;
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
      const first = await read("pageSize=1");
      expect(first.counts).toEqual({
        all: before.all + 3,
        info: before.info + 1,
        warn: before.warn + 1,
        error: before.error + 1,
      });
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
      expect((await read("pageSize=1&page=2")).items).toMatchObject([
        { id, kind: "alert", status: "unresolved" },
      ]);
      expect((await read("pageSize=1&page=3")).items).toMatchObject([
        { id: `closed-${id}`, status: "resolved" },
      ]);
      for (const level of ["info", "warn", "error"] as const) {
        const data = await read(`level=${level}`);
        expect(data.counts).toEqual(first.counts);
        expect(data.pagination.total).toBe(first.counts[level]);
        expect(data.items.every((row) => row.level === level)).toBe(true);
      }
      expect(
        (await read(`pageSize=1&page=${first.counts.all + 1}`)).items,
      ).toEqual([]);
    });

    it("serializes domain deployments and replays uncommitted Caddy successes", async () => {
      const env = await import("../env");
      const audit = await import("./audit");
      const { saveSettings, reconcileDomain } = await import("./settings");
      const original = audit.writeAdminAudit;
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
        saveSettings("site", { domain }, admin);
      try {
        vi.spyOn(env, "getWebEnv").mockReturnValue({
          NODE_ENV: "test",
          DATABASE_URL: databaseUrl ?? "",
          BETTER_AUTH_SECRET: "x".repeat(32),
          BETTER_AUTH_URL: origin ?? "",
          ENCRYPTION_MASTER_KEY: master ?? "",
          WORKER_PUBLISH_CONCURRENCY: 1,
          WORKER_SYNC_CONCURRENCY: 1,
          WORKER_CLEANUP_CONCURRENCY: 1,
          CADDY_ADMIN_URL: "http://127.0.0.1:2019",
        });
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
            expect(
              handlers[0].response.set["Strict-Transport-Security"],
            ).toEqual(["max-age=86400"]);
          expect(handlers.slice(server === "site" ? 1 : 0)).toMatchObject([
            { handler: "encode", prefer: ["zstd", "gzip"] },
            {
              handler: "reverse_proxy",
              headers: {
                request: {
                  delete: ["Accept-Encoding"],
                  set: { "X-Tikhub-Client-IP": ["{http.request.remote.host}"] },
                },
              },
              transport: { compression: false },
            },
          ]);
        }
        expect(await read()).toMatchObject({ domain: "second.example.test" });
        const write = vi
          .spyOn(audit, "writeAdminAudit")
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
        await Promise.all([reconcileDomain(), reconcileDomain()]);
        expect(await read()).toMatchObject({ domain: "third.example.test" });
        expect(apply).toHaveBeenCalledTimes(4);
        await deploy("fourth.example.test");
        await expect(reconcileDomain(stale)).rejects.toMatchObject({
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
          await reconcileDomain();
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
        await expect(reconcileDomain()).rejects.toMatchObject({
          code: ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        });
        expect((await read()).ipAccessClosedAt).toBeNull();
        apply.mockClear();
        apply.mockImplementation(async (_url, init) =>
          init.method === "POST" ? new Response(null) : ready(),
        );
        await Promise.all([reconcileDomain(), reconcileDomain()]);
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
        await reconcileDomain();
        expect(apply).not.toHaveBeenCalled();
        await deploy("fifth.example.test");
        expect((await read()).ipAccessClosedAt).toBeNull();
        expect(
          JSON.parse(String(loads()[0][1].body)).apps.http.servers,
        ).toHaveProperty("bootstrap");
        vi.mocked(env.getWebEnv).mockReturnValue({
          ...env.getWebEnv(),
          BETTER_AUTH_URL: "https://FIFTH.example.test",
        });
        apply.mockClear();
        await reconcileDomain();
        expect(apply).not.toHaveBeenCalled();
      } finally {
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
      await publicMetadataCases(api);
    });
  },
);

it.runIf(databaseUrl)(
  "reads public tour and isolates administrator subscriptions without changing group versions",
  async () => {
    const db = createDb(databaseUrl ?? "");
    const rollback = new Error("rollback fixture");
    vi.stubEnv("DATABASE_URL", databaseUrl);
    vi.stubEnv("BETTER_AUTH_URL", "http://localhost:3000");
    vi.stubEnv("BETTER_AUTH_SECRET", randomUUID());
    vi.stubEnv("ENCRYPTION_MASTER_KEY", "a".repeat(64));
    try {
      const { getSettings } = await import("./settings");
      await expect(
        db.transaction(async (tx) => {
          const key = "public_tour";
          await tx.delete(systemSettings).where(eq(systemSettings.key, key));
          const adminId = randomUUID();
          const initial = await getSettings(adminId, tx);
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
          const configured = await getSettings(adminId, tx);
          expect(configured.tour).toEqual(tour);
          expect(configured.versions).toEqual(initial.versions);
          await tx
            .update(systemSettings)
            .set({ valueJson: { version: -1 } })
            .where(eq(systemSettings.key, key));
          expect(await getSettings(adminId, tx)).toEqual(initial);
          await tx.insert(users).values({
            id: adminId,
            name: adminId,
            email: `${adminId}@example.test`,
            tierId: null,
            role: userRoleSchema.enum.admin,
          });
          const subscription = {
            alertType: "worker_offline" as const,
            enabled: true,
            threshold: { seconds: 240 },
            cooldownSeconds: 300,
          };
          await tx
            .insert(adminAlertSubscriptions)
            .values({ ...subscription, adminUserId: adminId });
          expect(
            (await getSettings(adminId, tx)).alertSubscriptions.items,
          ).toContainEqual(expect.objectContaining(subscription));
          expect(
            (await getSettings(randomUUID(), tx)).alertSubscriptions,
          ).toEqual(initial.alertSubscriptions);
          throw rollback;
        }),
      ).rejects.toBe(rollback);
    } finally {
      vi.unstubAllEnvs();
      await db.$client.end();
    }
  },
);
