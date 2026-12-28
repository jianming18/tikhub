import { randomUUID } from "node:crypto";
import {
  adminAuditLogs,
  authAccounts,
  createDb,
  isInitialized,
  quotaTiers,
  readSiteAvailability,
  systemSettings,
  users,
  writeSiteAvailability,
} from "@tikhub/db";
import { activeSiteStatus, ERROR_CODES, userRoleSchema } from "@tikhub/shared";
import { hashPassword } from "better-auth/crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentPolicyRecord } from "./policy-record";
import { createTestAuth } from "./test-auth";
import { data, error } from "./test-responses";

const origin = process.env.TIKHUB_SITE_TEST_ORIGIN;
const databaseUrl = process.env.TIKHUB_SITE_TEST_DATABASE_URL;
const message = { zh: "数据库升级" };
const announcement = { enabled: true, level: "notice" as const, message };

describe.runIf(Boolean(origin && databaseUrl))(
  "site availability and Better Auth sessions against PostgreSQL",
  () => {
    const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
    let testAuth: ReturnType<typeof createTestAuth>;
    const password = "Local-integration-site-test!";
    const ids = {
      admin: randomUUID(),
      member: randomUUID(),
    };
    const cookie = { admin: "", member: "" };

    async function signIn(id: string, agent?: string) {
      return testAuth.signIn(`${id}@example.test`, password, agent);
    }

    beforeAll(async () => {
      testAuth = createTestAuth({
        db,
        origin: origin ?? "",
        keyPrefix: "tikhub_it_site",
      });
      const [tier] = await db
        .select()
        .from(quotaTiers)
        .where(eq(quotaTiers.isDefault, true));
      if (!tier) throw new Error("Missing default quota tier");
      const hash = await hashPassword(password);
      for (const key of ["admin", "member"] as const) {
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
      await testAuth?.close();
      await db
        .delete(systemSettings)
        .where(eq(systemSettings.key, "site_availability"));
      await db
        .delete(adminAuditLogs)
        .where(eq(adminAuditLogs.actorUserId, ids.admin));
      await db.delete(users).where(inArray(users.id, Object.values(ids)));
      await db.$client.end();
    });

    it("allows session lifecycle with an active announcement", async () => {
      await writeSiteAvailability(
        {
          announcement: { ...announcement, startsAt: null, endsAt: null },
          expectedUpdatedAt: null,
        },
        ids.admin,
        db,
      );
      expect(
        activeSiteStatus(await readSiteAvailability(db)).announcement,
      ).toMatchObject({ version: 1, message });
      const ordinary = await signIn(ids.member);
      expect(await isInitialized(db)).toBe(true);
      await data(await testAuth.getSession(ordinary));
      await data(await testAuth.signOut(ordinary));
      await error(
        await testAuth.getSession(ordinary),
        401,
        ERROR_CODES.UNAUTHORIZED,
      );
    });
  },
);
