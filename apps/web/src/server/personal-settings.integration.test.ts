import { randomUUID } from "node:crypto";
import { authAccounts, createDb, quotaTiers, users } from "@tikhub/db";
import { ERROR_CODES, userRoleSchema } from "@tikhub/shared";
import { hashPassword } from "better-auth/crypto";
import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { currentPolicyRecord } from "./policy-record";
import { createTestAuth } from "./test-auth";
import { lockTestDatabase, personalTestLockKey } from "./test-db-lock";
import { data, error } from "./test-responses";

const origin = process.env.TIKHUB_PERSONAL_TEST_ORIGIN;
const databaseUrl = process.env.TIKHUB_PERSONAL_TEST_DATABASE_URL;

describe.runIf(Boolean(origin && databaseUrl))(
  "personal settings against Web and PostgreSQL",
  () => {
    const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
    let testAuth: ReturnType<typeof createTestAuth>;
    const password = "Local-integration-test-password!";
    const ids = [randomUUID(), randomUUID()];
    const cookies: string[] = [];
    let createdAdmin: string | undefined;
    let releaseLock: (() => Promise<void>) | undefined;

    async function request(
      path: string,
      method = "GET",
      cookie = "",
      payload?: unknown,
    ) {
      return fetch(new URL(path, origin), {
        method,
        redirect: "manual",
        headers: {
          cookie,
          origin: origin ?? "",
          ...(payload === undefined
            ? {}
            : { "content-type": "application/json" }),
        },
        body: payload === undefined ? undefined : JSON.stringify(payload),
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
      const hash = await hashPassword(password);
      for (const id of ids) {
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
          password: hash,
        });
        cookies.push(await testAuth.signIn(email, password));
      }
    }, 20_000);

    afterAll(async () => {
      try {
        await testAuth?.close();
        if (databaseUrl) {
          await db
            .delete(users)
            .where(
              inArray(users.id, createdAdmin ? [...ids, createdAdmin] : ids),
            );
        }
      } finally {
        try {
          await releaseLock?.();
        } finally {
          if (databaseUrl) await db.$client.end();
        }
      }
    });

    it("returns the caller's quota snapshot when saving profile", async () => {
      const path = "/api/settings/profile";
      const before = await data(await request(path, "GET", cookies[0]));
      const other = await data(await request(path, "GET", cookies[1]));
      const patch = {
        name: "Updated member",
      };
      await error(
        await request(path, "PATCH", cookies[0], {
          ...patch,
          image: "https://example.test/avatar",
        }),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
      const saved = await data(await request(path, "PATCH", cookies[0], patch));
      expect(saved.user).not.toHaveProperty("image");
      expect(saved).toMatchObject({
        user: { id: ids[0], name: patch.name },
        quotaTier: before.quotaTier,
        usage: before.usage,
      });
      expect(await data(await request(path, "GET", cookies[0]))).toEqual(saved);
      expect(await data(await request(path, "GET", cookies[1]))).toEqual(other);
    });

    it("takes signed-in users to the allowed notification destination", async () => {
      const target = "/publish?record=test-p13";
      const path = `/login?${new URLSearchParams({ next: target })}`;
      const authenticated = await request(path, "GET", cookies[0]);
      expect(authenticated.status).toBe(307);
      expect(authenticated.headers.get("location")).toBe(target);
      expect((await request(path)).status).toBe(200);
      expect(
        (
          await request(
            "/login?next=https%3A%2F%2Fexample.test",
            "GET",
            cookies[0],
          )
        ).status,
      ).toBe(200);
    });
  },
);
