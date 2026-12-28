import { randomUUID } from "node:crypto";
import {
  adminAlertEvents,
  adminAlertSubscriptions,
  adminAuditLogs,
  adminMetricEvents,
  authAccounts,
  createDb,
  quotaTiers,
  systemSettings,
  users,
} from "@tikhub/db";
import {
  adminAlertTypeSchema,
  auditActionSchema,
  ERROR_CODES,
  platformSchema,
  userRoleSchema,
  utcDay,
  webhookOutcomeSchema,
} from "@tikhub/shared";
import { hashPassword } from "better-auth/crypto";
import { and, eq, gte, inArray } from "drizzle-orm";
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
import { createTestAuth } from "../test-auth";
import {
  insightsTestLockKey,
  lockTestDatabase,
  platformSettingsLockKey,
} from "../test-db-lock";

const databaseUrl = process.env.TIKHUB_INSIGHTS_TEST_DATABASE_URL;
const origin = process.env.TIKHUB_INSIGHTS_TEST_ORIGIN;
const fixturePassword = "Insights-fixture-only!2026";
const sharedAdminEmail = "insights-admin@example.test";
const alertType = adminAlertTypeSchema.enum.queue_backlog;

describe.runIf(Boolean(databaseUrl && origin))(
  "P1-4 HTTP and PostgreSQL",
  () => {
    const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
    let testAuth: ReturnType<typeof createTestAuth>;
    const stamp = randomUUID();
    const ids = {
      owner: `owner-${stamp}`,
      admin: "",
    };
    const cookies = new Map<string, string>();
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
      testAuth = createTestAuth({
        db,
        origin: origin ?? "",
        keyPrefix: "tikhub_it_insights",
      });
      const releaseLock = await lockTestDatabase(db, insightsTestLockKey);
      try {
        const [existingAdmin] = await db
          .select({ id: users.id, email: users.email })
          .from(users)
          .where(eq(users.role, userRoleSchema.enum.admin));
        if (existingAdmin) {
          expect(existingAdmin.email).toBe(sharedAdminEmail);
          ids.admin = existingAdmin.id;
        } else {
          ids.admin = `admin-${stamp}`;
          await db.insert(users).values({
            ...currentPolicyRecord(),
            id: ids.admin,
            email: sharedAdminEmail,
            name: "Insights admin",
            tierId: null,
            emailVerified: true,
            role: userRoleSchema.enum.admin,
          });
          await db.insert(authAccounts).values({
            id: ids.admin,
            userId: ids.admin,
            accountId: ids.admin,
            providerId: "credential",
            password: await hashPassword(fixturePassword),
          });
        }
      } finally {
        await releaseLock();
      }
      const [tier] = await db
        .select()
        .from(quotaTiers)
        .where(eq(quotaTiers.isDefault, true));
      const hash = await hashPassword(fixturePassword);
      const email = `${ids.owner}@example.test`;
      await db.insert(users).values({
        ...currentPolicyRecord(),
        id: ids.owner,
        email,
        name: ids.owner,
        tierId: tier.id,
        emailVerified: true,
        role: userRoleSchema.enum.user,
      });
      await db.insert(authAccounts).values({
        id: ids.owner,
        userId: ids.owner,
        accountId: ids.owner,
        providerId: "credential",
        password: hash,
      });
      const ownerCookie = await testAuth.signIn(email, fixturePassword);
      expect(ownerCookie).toContain("session_token=");
      cookies.set(ids.owner, ownerCookie);
      const adminCookie = await testAuth.signIn(
        sharedAdminEmail,
        fixturePassword,
      );
      expect(adminCookie).toContain("session_token=");
      cookies.set(ids.admin, adminCookie);
    }, 35_000);

    afterAll(async () => {
      try {
        await testAuth?.close();
        await db
          .delete(adminAuditLogs)
          .where(eq(adminAuditLogs.actorUserId, ids.admin));
        await db
          .delete(adminAlertSubscriptions)
          .where(eq(adminAlertSubscriptions.adminUserId, ids.admin));
        await db
          .delete(adminAlertEvents)
          .where(eq(adminAlertEvents.adminUserId, ids.admin));
        await db
          .delete(adminMetricEvents)
          .where(
            gte(adminMetricEvents.occurredAt, new Date(Date.now() - 7_200_000)),
          );
        await db.delete(users).where(inArray(users.id, [ids.owner]));
      } finally {
        await db.$client.end();
      }
    });

    it("returns 401/403/404 at the corresponding auth and ownership boundaries", async () => {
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
    });

    it("writes audit summaries transactionally without persisting secret input to the log", async () => {
      const release = await lockTestDatabase(db, platformSettingsLockKey);
      try {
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
        expect(body).not.toMatch(
          /audit-(api-key|password|oauth)-sensitive|v1:/,
        );
        expect((await api(`${path}?from=${utcDay()}`, ids.admin)).status).toBe(
          400,
        );
      } finally {
        await db
          .delete(systemSettings)
          .where(
            inArray(systemSettings.key, ["ai", "smtp", "platform_youtube"]),
          );
        await release();
      }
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
  },
);
