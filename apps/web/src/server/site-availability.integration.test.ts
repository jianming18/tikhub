import { randomUUID } from "node:crypto";
import {
  adminAuditLogs,
  authAccounts,
  createDb,
  jobs,
  quotaTiers,
  socialAccounts,
  syncKey,
  systemSettings,
  users,
} from "@tikhub/db";
import { ERROR_CODES, platformSchema, userRoleSchema } from "@tikhub/shared";
import { hashPassword } from "better-auth/crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentPolicyRecord } from "./policy-record";
import { data, error } from "./test-responses";

const origin = process.env.TIKHUB_SITE_TEST_ORIGIN;
const databaseUrl = process.env.TIKHUB_SITE_TEST_DATABASE_URL;
const settingsPath = "/api/admin/settings/site_availability";
const publicPath = "/api/site/status";
const message = { zh: "数据库升级" };
const announcement = { enabled: true, level: "notice", message };

describe.runIf(Boolean(origin && databaseUrl))(
  "site availability and Better Auth sessions against PostgreSQL",
  () => {
    const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
    const password = "Local-integration-site-test!";
    const ids = {
      admin: randomUUID(),
      member: randomUUID(),
      other: randomUUID(),
    };
    const accountIds = { admin: randomUUID(), member: randomUUID() };
    const cookie = { admin: "", member: "", other: "" };

    function request(
      path: string,
      method = "GET",
      session = "",
      payload?: unknown,
      agent?: string,
    ) {
      return fetch(new URL(path, origin), {
        method,
        redirect: "manual",
        headers: {
          origin: origin ?? "",
          cookie: session,
          ...(agent ? { "user-agent": agent } : {}),
          ...(payload === undefined
            ? {}
            : { "content-type": "application/json" }),
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
      });
    }

    async function signIn(id: string, agent?: string) {
      const response = await request(
        "/api/auth/sign-in/email",
        "POST",
        "",
        {
          email: `${id}@example.test`,
          password,
        },
        agent,
      );
      await data(response);
      return response.headers
        .getSetCookie()
        .map((entry) => entry.split(";")[0])
        .join("; ");
    }

    beforeAll(async () => {
      const [tier] = await db
        .select()
        .from(quotaTiers)
        .where(eq(quotaTiers.isDefault, true));
      const hash = await hashPassword(password);
      for (const key of ["admin", "member", "other"] as const) {
        const id = ids[key];
        await db.insert(users).values({
          ...currentPolicyRecord(),
          id,
          email: `${id}@example.test`,
          name: key,
          emailVerified: true,
          tierId: key === "admin" ? null : tier.id,
          role:
            key === "admin"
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
        cookie[key] = await signIn(
          id,
          "Mozilla/5.0 (Windows NT 10.0) Chrome/130.0 Edg/130.0",
        );
      }
    }, 30_000);

    afterAll(async () => {
      await db
        .delete(jobs)
        .where(inArray(jobs.dedupeKey, Object.values(accountIds).map(syncKey)));
      await db
        .delete(systemSettings)
        .where(eq(systemSettings.key, "site_availability"));
      await db
        .delete(adminAuditLogs)
        .where(eq(adminAuditLogs.actorUserId, ids.admin));
      await db.delete(users).where(inArray(users.id, Object.values(ids)));
      await db.$client.end();
    });

    it("enforces roles, calculates announcement windows and audits only actual changes", async () => {
      const payload = {
        announcement,
        expectedUpdatedAt: null as string | null,
      };
      const status = await request(publicPath);
      expect(status.headers.get("cache-control")).toBe("no-store");
      expect(await data(status)).toEqual({
        announcement: null,
      });
      await error(
        await request(settingsPath, "PUT", "", payload),
        401,
        ERROR_CODES.UNAUTHORIZED,
      );
      await error(
        await request(settingsPath, "PUT", cookie.member, payload),
        403,
        ERROR_CODES.FORBIDDEN,
      );
      await error(
        await request(settingsPath, "PUT", cookie.admin, {
          ...payload,
          announcement: { ...announcement, message: { zh: " " } },
        }),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
      const future = new Date(Date.now() + 60_000).toISOString();
      const first = await data(
        await request(settingsPath, "PUT", cookie.admin, {
          ...payload,
          announcement: { ...announcement, startsAt: future },
        }),
      );
      expect(first.site_availability.announcement.version).toBe(1);
      expect((await data(await request(publicPath))).announcement).toBeNull();
      await error(
        await request(settingsPath, "PUT", cookie.admin, payload),
        409,
        ERROR_CODES.SITE_SETTINGS_CONFLICT,
      );
      payload.expectedUpdatedAt = first.site_availability.updatedAt;
      const second = await data(
        await request(settingsPath, "PUT", cookie.admin, payload),
      );
      expect(
        (await data(await request(publicPath))).announcement,
      ).toMatchObject({ version: 2, message });
      payload.expectedUpdatedAt = second.site_availability.updatedAt;
      const repeat = await data(
        await request(settingsPath, "PUT", cookie.admin, payload),
      );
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
          actorUserId: ids.admin,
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

    it("allows member writes and schedules sync for both roles with an active announcement", async () => {
      const ordinary = await signIn(ids.member);
      expect(
        await data(
          await request("/api/media/thumbnails", "POST", ordinary, {
            mediaFileIds: ["missing"],
          }),
        ),
      ).toMatchObject({ items: [] });
      await error(
        await request("/api/media/missing/presign-download", "POST", ordinary),
        404,
        ERROR_CODES.NOT_FOUND,
      );
      await data(
        await request("/api/settings/profile", "PATCH", ordinary, {
          name: "Updated member",
        }),
      );
      await data(await request("/api/admin/health", "GET", cookie.admin));
      await data(await request("/api/setup/status"));
      for (const role of ["admin", "member"] as const) {
        const id = accountIds[role];
        await db.insert(socialAccounts).values({
          id,
          userId: ids[role],
          platform: platformSchema.enum.tiktok,
          platformAccountId: id,
          username: role,
          displayName: role,
          accessTokenEncrypted: "fixture",
        });
      }
      await data(await request("/api/overview", "GET", ordinary));
      await data(await request("/api/overview", "GET", cookie.admin));
      const overviewJobs = await db
        .select({ key: jobs.dedupeKey })
        .from(jobs)
        .where(inArray(jobs.dedupeKey, Object.values(accountIds).map(syncKey)));
      expect(overviewJobs.map((row) => row.key).sort()).toEqual(
        Object.values(accountIds).map(syncKey).sort(),
      );
      await data(await request("/api/auth/get-session", "GET", ordinary));
      await data(await request("/api/auth/sign-out", "POST", ordinary, {}));
      await error(
        await request("/api/settings/profile", "GET", ordinary),
        401,
        ERROR_CODES.UNAUTHORIZED,
      );
    });
  },
);
