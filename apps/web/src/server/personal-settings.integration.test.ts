import { randomUUID } from "node:crypto";
import { authAccounts, createDb, quotaTiers, users } from "@tikhub/db";
import { userRoleSchema } from "@tikhub/shared";
import { hashPassword } from "better-auth/crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentPolicyRecord } from "./policy-record";
import { createTestAuth } from "./test-auth";
import { lockTestDatabase, personalTestLockKey } from "./test-db-lock";

const origin = process.env.TIKHUB_PERSONAL_TEST_ORIGIN;
const databaseUrl = process.env.TIKHUB_PERSONAL_TEST_DATABASE_URL;

describe.runIf(Boolean(origin && databaseUrl))(
  "personal settings pages against Web and PostgreSQL",
  () => {
    const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
    let testAuth: ReturnType<typeof createTestAuth>;
    const password = "Local-integration-test-password!";
    const id = randomUUID();
    let cookie = "";
    let createdAdmin: string | undefined;
    let releaseLock: (() => Promise<void>) | undefined;

    function request(path: string, method = "GET", session = "") {
      return fetch(new URL(path, origin), {
        method,
        redirect: "manual",
        headers: { cookie: session, origin: origin ?? "" },
      });
    }

    beforeAll(async () => {
      releaseLock = await lockTestDatabase(db, personalTestLockKey);
      testAuth = createTestAuth({
        db,
        origin: origin ?? "",
        keyPrefix: "tikhub_it_personal",
      });
      const [tier] = await db
        .select()
        .from(quotaTiers)
        .where(eq(quotaTiers.isDefault, true));
      const [admin] = await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.role, userRoleSchema.enum.admin));
      if (!admin) {
        createdAdmin = randomUUID();
        await db.insert(users).values({
          id: createdAdmin,
          email: `${createdAdmin}@example.test`,
          name: "Admin fixture",
          role: userRoleSchema.enum.admin,
          tierId: null,
        });
      }
      const email = `${id}@example.test`;
      await db.insert(users).values({
        ...currentPolicyRecord(),
        id,
        email,
        name: "Member",
        tierId: tier.id,
        emailVerified: true,
      });
      await db.insert(authAccounts).values({
        id,
        userId: id,
        accountId: id,
        providerId: "credential",
        password: await hashPassword(password),
      });
      cookie = await testAuth.signIn(email, password);
    }, 20_000);

    afterAll(async () => {
      try {
        await testAuth?.close();
        if (databaseUrl) {
          await db
            .delete(users)
            .where(inArray(users.id, createdAdmin ? [id, createdAdmin] : [id]));
        }
      } finally {
        try {
          await releaseLock?.();
        } finally {
          if (databaseUrl) await db.$client.end();
        }
      }
    });

    it("takes signed-in users to the allowed notification destination", async () => {
      const target = "/publish?record=test-p13";
      const path = `/login?${new URLSearchParams({ next: target })}`;
      const authenticated = await request(path, "GET", cookie);
      expect(authenticated.status).toBe(307);
      expect(authenticated.headers.get("location")).toBe(target);
      expect((await request(path)).status).toBe(200);
      expect(
        (await request("/login?next=https%3A%2F%2Fexample.test", "GET", cookie))
          .status,
      ).toBe(200);
    });
  },
);
