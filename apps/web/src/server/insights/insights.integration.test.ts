import { randomUUID } from "node:crypto";
import {
  adminAlertEvents,
  adminAuditLogs,
  authAccounts,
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
  socialAccounts,
  storageNodes,
  users,
  videoPerformanceSnapshots,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  adminAlertTypeSchema,
  auditActionSchema,
  ERROR_CODES,
  kpiStatusSchema,
  mediaFileStatusSchema,
  platformSchema,
  publicationTimeSourceSchema,
  publishStatusSchema,
  shiftDay,
  userRoleSchema,
  utcDay,
  videoDetailSchema,
  videoMetricSchema,
  videosResultSchema,
  webhookOutcomeSchema,
  weeklyResultSchema,
} from "@tikhub/shared";
import { hashPassword } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { reconcileAlerts, scanAdminAlerts } from "../admin/alert-detector";
import {
  authLimitCount,
  recordAuthLimit,
  recordWebhook,
  startRequestSampling,
  webhookProcessing,
} from "../admin/request-samples";
import { currentPolicyRecord } from "../policy-record";
import { historyCases } from "./history-cases";
import { overviewCases } from "./overview-cases";

const databaseUrl = process.env.TIKHUB_INSIGHTS_TEST_DATABASE_URL;
const origin = process.env.TIKHUB_INSIGHTS_TEST_ORIGIN;
const fixturePassword = "Insights-fixture-only!2026";
const platform = platformSchema.enum.youtube;
const status = kpiStatusSchema.enum;
const alertType = adminAlertTypeSchema.enum.queue_backlog;

describe.runIf(Boolean(databaseUrl && origin))(
  "P1-4 HTTP and PostgreSQL",
  () => {
    const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
    const stamp = randomUUID();
    const ids = {
      owner: `owner-${stamp}`,
      visitor: `visitor-${stamp}`,
      admin: `admin-${stamp}`,
      node: `node-${stamp}`,
      account: `account-${stamp}`,
      media: `media-${stamp}`,
      record: `record-${stamp}`,
    };
    const cookies = new Map<string, string>();
    const to = utcDay();
    const from = shiftDay(to, -7);
    const recent = shiftDay(to, -1);
    function api(path: string, actor?: string, method = "GET", data?: object) {
      return fetch(new URL(path, origin), {
        method,
        headers: {
          origin: origin ?? "",
          cookie: cookies.get(actor ?? "") ?? "",
          "content-type": "application/json",
        },
        body: data ? JSON.stringify(data) : undefined,
      });
    }

    beforeAll(async () => {
      const [tier] = await db
        .select()
        .from(quotaTiers)
        .where(eq(quotaTiers.isDefault, true));
      const hash = await hashPassword(fixturePassword);
      for (const id of [ids.owner, ids.visitor, ids.admin]) {
        const email = `${id}@example.test`;
        await db.insert(users).values({
          ...currentPolicyRecord(),
          id,
          email,
          name: id,
          tierId: id === ids.admin ? null : tier.id,
          emailVerified: true,
          role:
            id === ids.admin
              ? userRoleSchema.enum.admin
              : userRoleSchema.enum.user,
        });
        await db.insert(authAccounts).values({
          id,
          userId: id,
          accountId: id,
          providerId: "credential",
          password: hash,
        });
        const response = await api(
          "/api/auth/sign-in/email",
          undefined,
          "POST",
          { email, password: fixturePassword },
        );
        expect(response.status, await response.text()).toBe(200);
        const cookie = response.headers
          .getSetCookie()
          .find((value) => value.includes("session_token="));
        expect(cookie).toBeDefined();
        cookies.set(id, cookie?.split(";")[0] ?? "");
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
    afterAll(() => db.$client.end());
    overviewCases(db, ids, api);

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
            ...snapshotStates(
              { views: 42n, likes: null, comments: null },
              false,
            ),
          },
        ]);
        const monday = shiftDay(
          recent,
          -((new Date(recent).getUTCDay() + 6) % 7),
        );
        for (const path of [
          "/api/accounts?scope=all",
          "/api/overview?scope=all",
          "/api/overview/videos?scope=all&scope=other",
        ]) {
          expect((await api(path, ids.owner)).status).toBe(403);
        }
        expect(
          (
            await api(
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
          const denied = await api(base + path, ids.owner);
          expect(denied.status, path).toBe(403);
          expect((await denied.json()).error.code).toBe(ERROR_CODES.FORBIDDEN);
          const response = await api(base + path, ids.admin);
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
                  name: ids.visitor,
                  email: `${ids.visitor}@example.test`,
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
        expect((await api(`${base}videos/${id}/other`, ids.owner)).status).toBe(
          404,
        );
        for (const path of ["videos", "trends?accounts=end"]) {
          const personal = await api(base + path, ids.owner);
          expect(personal.status).toBe(200);
          expect(await personal.text()).not.toContain(id);
        }
        const listing = await (
          await api(
            "/api/accounts?search=" +
              encodeURIComponent(`${ids.visitor}@example.test`),
            ids.admin,
          )
        ).json();
        expect(listing.data).toMatchObject([
          { id, owner: { id: ids.visitor } },
        ]);
        const overview = await (await api("/api/overview", ids.admin)).json();
        expect(overview.data.dashboard.services[platform].active).toBe(1);
        expect(overview.data.dashboard.services[tt].active).toBe(1);
        expect(overview.data).not.toHaveProperty("summary");
        const personal = await (await api("/api/overview", ids.owner)).json();
        expect(personal.data.dashboard.services[tt].active).toBe(0);
        expect(overview.data).not.toHaveProperty("recentPublications");
        const path = `/api/accounts/${id}`;
        expect((await api(`${path}/details`, ids.admin)).status).toBe(200);
        expect((await api(`${path}/details`, ids.owner)).status).toBe(404);
        for (const [suffix, method, body] of [
          ["/profile", "PATCH", { alias: "New alias" }],
          ["", "PATCH", { paused: true }],
          ["", "PATCH", { paused: false }],
          ["/sync", "POST", undefined],
          ["", "DELETE", undefined],
        ] as const) {
          expect(
            (await api(path + suffix, ids.owner, method, body)).status,
          ).toBe(404);
          const response = await api(path + suffix, ids.admin, method, body);
          expect(response.status, await response.text()).toBe(200);
        }
        const audits = await db
          .select()
          .from(adminAuditLogs)
          .where(eq(adminAuditLogs.targetId, id));
        expect(audits.map((a) => a.actionType).sort()).toEqual([
          "pause_account",
          "resume_account",
          "sync_account",
          "unlink_account",
          "update_account",
        ]);
        for (const a of audits)
          expect(a).toMatchObject({
            actorUserId: ids.admin,
            changeSummary: { ownerId: ids.visitor },
          });
      } finally {
        await db.delete(socialAccounts).where(eq(socialAccounts.id, id));
      }
    }, 60000);
    it("returns 401/403/404 at the corresponding auth and ownership boundaries", async () => {
      for (const path of [
        "/api/overview/trends",
        "/api/overview/videos",
        "/api/overview/weekly-report",
      ])
        expect((await api(path)).status).toBe(401);
      for (const path of [
        "/api/admin/ops/logs",
        "/api/admin/ops/logs/export",

        "/api/admin/ops/metrics/platforms",
        "/api/admin/ops/metrics/storage",
        "/api/admin/ops/alerts/subscriptions",
      ]) {
        expect((await api(path)).status).toBe(401);
        const denied = await api(path, ids.owner);
        expect(denied.status).toBe(403);
        expect((await denied.json()).error.code).toBe(ERROR_CODES.FORBIDDEN);
      }
      for (const path of [
        `/api/overview/videos/${ids.account}/video-a`,
        `/api/overview/trends?socialAccountId=${ids.account}`,
      ])
        expect((await api(path, ids.visitor)).status).toBe(404);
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
        (await (await api(base, ids.owner)).json()).data,
      ).not.toHaveProperty("analytics");
      expect((await api(`${base}&activity=invalid`, ids.owner)).status).toBe(
        400,
      );
      const read = async (actor: string, start: string, zone = "") => {
        const response = await api(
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
          api(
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
        const result = await api(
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
        const response = await api(path, ids.owner);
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
        const response = await api(`${path}&page=${page}`, ids.owner);
        const data = videosResultSchema.parse((await response.json()).data);
        expect(data.pagination.total).toBe(3);
        expect(data.items.map((item) => item.platformVideoId)).toEqual(
          expected,
        );
      }
      const dated = await api(
        `${path}&from=${shiftDay(from, -2)}&to=${from}`,
        ids.owner,
      );
      const snapshot = videosResultSchema.parse((await dated.json()).data);
      expect(snapshot.pagination.total).toBe(1);
      expect(snapshot.items[0].metrics.views.value).toBe(7);
      const foreign = await api(
        `${path}&socialAccountId=${ids.account}`,
        ids.visitor,
      );
      expect(foreign.status).toBe(404);
      expect(
        (await api("/api/overview/videos?rankBy=unknown", ids.owner)).status,
      ).toBe(400);
    });

    it("ranks only paired samples and scopes end snapshots to the owner", async () => {
      const path = `/api/overview/videos?rankBy=growth&from=${from}&to=${to}`;
      const read = async (url: string, actor = ids.owner) =>
        (await (await api(url, actor)).json()).data;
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

    it("preserves a real zero change and keeps unavailable data null through JSON", async () => {
      const read = async (id: string) => {
        const response = await api(
          `/api/overview/videos/${ids.account}/${id}?from=${from}&to=${to}`,
          ids.owner,
        );
        expect(response.status).toBe(200);
        return videoDetailSchema.parse((await response.json()).data);
      };
      const historical = await api(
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
      const monday = shiftDay(
        recent,
        -((new Date(recent).getUTCDay() + 6) % 7),
      );
      const weekly = await api(
        `/api/overview/weekly-report?weekStart=${monday}&socialAccountId=${ids.account}`,
        ids.owner,
      );
      expect(weekly.status).toBe(200);
      expect(
        weeklyResultSchema.parse((await weekly.json()).data).groups[0]
          .videoDeltas.comments.value,
      ).toBeNull();
    });

    it("writes audit summaries transactionally without persisting secret input to the log", async () => {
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
      for (const [domain, body] of fixtures) {
        const response = await api(
          `/api/admin/settings/${domain}`,
          ids.admin,
          "PUT",
          body,
        );
        expect(response.status, await response.text()).toBe(200);
      }
      const rows = await db
        .select()
        .from(adminAuditLogs)
        .where(
          and(
            eq(adminAuditLogs.actorUserId, ids.admin),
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
        ids.admin,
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
      const csv = await api(`${path}?${query}`, ids.admin);
      expect(csv.status).toBe(200);
      expect(csv.headers.get("content-type")).toContain("text/csv");
      const body = await csv.text();
      expect(body.trim().split("\r\n")).toHaveLength(4);
      expect(body).toContain("credentialsUpdated");
      expect(body).not.toMatch(/audit-(api-key|password|oauth)-sensitive|v1:/);
      expect((await api(`${path}?from=${utcDay()}`, ids.admin)).status).toBe(
        400,
      );
    });

    it("serializes concurrent alerts and suppresses recurrences within the cooldown", async () => {
      const key = { adminUserId: ids.admin, alertType };
      const invalid = await api(
        `/api/admin/ops/alerts/subscriptions/${alertType}`,
        ids.admin,
        "PUT",
        { enabled: true, threshold: { seconds: 4 }, cooldownSeconds: 60 },
      );
      expect(invalid.status).toBe(400);
      const saved = await api(
        `/api/admin/ops/alerts/subscriptions/${alertType}`,
        ids.admin,
        "PUT",
        { enabled: true, threshold: { readyJobs: 5 }, cooldownSeconds: 120 },
      );
      expect(saved.status).toBe(200);
      const sample = [{ key: "fixture-queue", value: 7n }];
      const start = new Date(Date.now() - 3_600_000);
      const at = (seconds: number) =>
        new Date(start.getTime() + seconds * 1000);
      const rows = () =>
        db
          .select()
          .from(adminAlertEvents)
          .where(
            and(
              eq(adminAlertEvents.adminUserId, ids.admin),
              eq(adminAlertEvents.subjectKey, "fixture-queue"),
            ),
          );
      await Promise.all([
        reconcileAlerts(db, key, sample, at(0)),
        reconcileAlerts(db, key, sample, at(0)),
      ]);
      expect(await rows()).toHaveLength(1);
      await reconcileAlerts(db, key, [], at(15));
      await reconcileAlerts(db, key, sample, at(30));
      expect(await rows()).toHaveLength(1);
      await reconcileAlerts(db, key, sample, at(121));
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
      expect((await api(path, ids.owner, "PUT", settings)).status).toBe(403);
      expect((await api(path, ids.admin, "PUT", settings)).status).toBe(200);
      const start = Math.floor(Date.now() / 60000) * 60000 - 3600000;
      const at = (m: number) => new Date(start + m * 60000);
      startRequestSampling(start);
      recordAuthLimit(start + 100);
      recordAuthLimit(start + 500);
      const scan = (m: number) => scanAdminAlerts(db, at(m));
      const rows = () =>
        db
          .select()
          .from(adminAlertEvents)
          .where(eq(adminAlertEvents.alertType, type));
      await scan(5);
      expect(await authLimitCount(db, at(5))).toBeNull();
      await scan(6);
      await scan(6);
      expect(await authLimitCount(db, at(6))).toBe(2);
      expect(await rows()).toMatchObject([
        { observedValue: 2n, resolvedAt: null },
      ]);
      expect(await authLimitCount(db, at(8))).toBeNull();
      await scan(5);
      expect(await rows()).toMatchObject([{ resolvedAt: null }]);
      await scan(7);
      expect(await authLimitCount(db, at(7))).toBe(0);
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
      expect((await api(path, ids.owner, "PUT", settings)).status).toBe(403);
      expect((await api(path, ids.admin, "PUT", settings)).status).toBe(200);
      const start = Math.floor(Date.now() / 60000) * 60000 - 1800000;
      const at = (m: number) => new Date(start + m * 60000);
      startRequestSampling(start);
      const { tiktok, youtube } = platformSchema.enum;
      const o = webhookOutcomeSchema.enum;
      for (const outcome of [
        ...webhookOutcomeSchema.options,
        o.processed,
        o.invalidSignature,
      ])
        recordWebhook(tiktok, outcome, start + 100);
      recordWebhook(youtube, o.invalidSignature, start + 100);
      const scan = (m: number) => scanAdminAlerts(db, at(m));
      const rows = () =>
        db
          .select()
          .from(adminAlertEvents)
          .where(eq(adminAlertEvents.alertType, type));
      expect(await webhookProcessing(db, at(6))).toBeNull();
      await scan(6);
      await scan(6);
      expect((await webhookProcessing(db, at(6)))?.platforms).toMatchObject({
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

    it("exports all three reports with one atomic budget and restricts account and media filters", async () => {
      const weekStart = shiftDay(to, -((new Date(to).getUTCDay() + 6) % 7));
      const paths = [
        `/api/publish/export?mediaFileId=${ids.media}`,
        `/api/overview/videos/export?socialAccountId=${ids.account}&from=${from}&to=${to}`,
        `/api/overview/weekly-report/export?socialAccountId=${ids.account}&weekStart=${weekStart}`,
      ];
      for (const path of paths) {
        expect((await api(path)).status).toBe(401);
        expect((await api(path, ids.visitor)).status).toBe(404);
        expect((await api(path, ids.admin)).status).toBe(404);
      }

      const responses = await Promise.all(
        [...paths, ...paths].map((path) => api(path, ids.owner)),
      );
      expect(responses.filter((response) => response.ok)).toHaveLength(5);
      const refused = responses.find(({ status }) => status === 429);
      if (!refused) throw new Error("Missing shared rate-limit response");
      expect(Number(refused.headers.get("Retry-After"))).toBeGreaterThan(0);
      expect((await refused.json()).error.code).toBe(ERROR_CODES.RATE_LIMITED);
      const filenames = [
        "publish-records.csv",
        "video-performance.csv",
        "weekly-report.csv",
      ];
      for (const [index, response] of responses.entries()) {
        if (!response.ok) continue;
        expect(response.headers.get("Content-Type")).toBe(
          "text/csv; charset=utf-8",
        );
        expect(response.headers.get("Content-Disposition")).toContain(
          filenames[index % paths.length],
        );
        const csv = Buffer.from(await response.arrayBuffer());
        expect(csv.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
        if (index % paths.length === 2) {
          const [header, row] = csv.toString().slice(1).split("\r\n");
          expect(header).toMatch(/^平台,账号编号,周开始日期/);
          expect(header).toContain("账号公开作品数变化采集时间 (UTC)");
          expect(row?.split(",")).toHaveLength(46);
        }
        if (index % paths.length === 1) {
          expect(csv.toString()).toMatch(/video-b.*,,sync_failed,/);
          expect(csv.toString()).toMatch(
            /video-d.*?,0,available,.*?,,platform_unavailable,/,
          );
        }
      }
      await new Promise((resolve) => setTimeout(resolve, 61000));
      expect((await api(paths[0], ids.owner)).status).toBe(200);
      const ranked = await api(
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

    historyCases(db, ids, api);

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
        const list = await api("/api/overview/videos", ids.owner);
        expect(
          videosResultSchema.parse((await list.json()).data).pagination.total,
        ).toBe(4);
        expect(
          (await api(`/api/overview/videos/${ids.account}/hidden`, ids.owner))
            .status,
        ).toBe(404);
      } finally {
        await db.delete(publishRecords).where(eq(publishRecords.id, recordId));
      }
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
  },
);
