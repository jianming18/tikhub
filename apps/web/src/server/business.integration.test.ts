import { randomUUID } from "node:crypto";
import {
  authAccounts,
  closeDb,
  createDb,
  jobs,
  jobType,
  mediaFiles,
  publishKey,
  publishRecords,
  quotaTiers,
  sessions,
  socialAccounts,
  storageNodes,
  users,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  type ApiResponse,
  apiResponseSchema,
  ERROR_CODES,
  jobStatusSchema,
  mediaFileStatusSchema,
  platformSchema,
  profileSchema,
  publishStatusSchema,
  type UserRole,
  uploadScopes,
  userRoleSchema,
  utcDay,
} from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { hashPassword } from "better-auth/crypto";
import { eq, inArray } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { currentPolicyRecord } from "./policy-record";

import { createTestAuth } from "./test-auth";

const origin = process.env.TIKHUB_BUSINESS_TEST_ORIGIN;
const apiOrigin = process.env.API_INTERNAL_URL ?? "http://127.0.0.1:3001";
const databaseUrl = process.env.TIKHUB_BUSINESS_TEST_DATABASE_URL;
const key = process.env.ENCRYPTION_MASTER_KEY;
const password = "Business-integration-password!";
const platform = platformSchema.enum.youtube;
describe.runIf(Boolean(origin && databaseUrl && key))(
  "user routes with PostgreSQL",
  () => {
    const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
    let testAuth: ReturnType<typeof createTestAuth>;
    const tier = `tier-${randomUUID()}`;
    const storageNodeId = `node-${randomUUID()}`;
    const createdUserIds: string[] = [];
    const createdAccountIds: string[] = [];
    const createdMediaIds: string[] = [];
    const createdRecordIds: string[] = [];
    beforeAll(async () => {
      vi.stubEnv("DATABASE_URL", databaseUrl);
      vi.stubEnv("BETTER_AUTH_URL", origin);
      testAuth = createTestAuth({
        db,
        origin: origin ?? "",
        keyPrefix: "tikhub_it_business",
      });
      if (!key) throw new Error("Missing storage test configuration");
      await db.insert(quotaTiers).values({
        id: tier,
        name: tier,
        maxAccounts: 3,
        maxDailyPublishes: 2,
        maxStorageBytes: 120n,
        maxFileSizeBytes: 100n,
      });
      await db.insert(storageNodes).values({
        id: storageNodeId,
        name: storageNodeId,
        ...r2Fixture("http://127.0.0.1:1", "videos"),
        accessKeyEncrypted: encryptSecret("test-key", key),
        secretKeyEncrypted: encryptSecret("test-secret", key),
      });
    });
    afterAll(async () => {
      await testAuth?.close();
      if (databaseUrl) {
        const dedupeKeys = [
          ...createdRecordIds.map((id) => publishKey(id)),
          ...createdMediaIds.map((id) => `cleanup:${id}`),
        ];
        if (dedupeKeys.length)
          await db.delete(jobs).where(inArray(jobs.dedupeKey, dedupeKeys));
        if (createdRecordIds.length)
          await db
            .delete(publishRecords)
            .where(inArray(publishRecords.id, createdRecordIds));
        if (createdMediaIds.length)
          await db
            .delete(mediaFiles)
            .where(inArray(mediaFiles.id, createdMediaIds));
        if (createdAccountIds.length)
          await db
            .delete(socialAccounts)
            .where(inArray(socialAccounts.id, createdAccountIds));
        if (createdUserIds.length)
          await db.delete(users).where(inArray(users.id, createdUserIds));
        await db.delete(storageNodes).where(eq(storageNodes.id, storageNodeId));
        await db.delete(quotaTiers).where(eq(quotaTiers.id, tier));
      }
      vi.unstubAllEnvs();
      await closeDb();
      if (databaseUrl) await db.$client.end();
    });

    function api(path: string, method: string, cookie: string, body?: unknown) {
      const request = new NextRequest(new URL(path, origin), {
        method,
        redirect: "manual",
        headers: {
          cookie,
          origin: apiOrigin,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      return fetch(request);
    }

    async function data<T extends z.ZodType>(
      response: Response,
      schema: T,
    ): Promise<z.output<T>> {
      const body = await response.json();
      expect(response.status, JSON.stringify(body)).toBe(200);
      const parsed = apiResponseSchema(schema).parse(body) as ApiResponse<
        z.output<T>
      >;
      if (!parsed.ok) throw new Error(parsed.error.code);
      return parsed.data;
    }

    async function expectError(
      response: Response,
      status: number,
      code: string,
    ) {
      const body = await response.json();
      expect(response.status, JSON.stringify(body)).toBe(status);
      expect(body).toMatchObject({ ok: false, error: { code } });
    }

    async function actor(role: UserRole = userRoleSchema.enum.user) {
      const id = randomUUID(),
        email = `${id}@example.test`;
      await db.insert(users).values({
        ...currentPolicyRecord(),
        id,
        email,
        name: "Member",
        emailVerified: true,
        role,
        tierId: role === userRoleSchema.enum.admin ? null : tier,
      });
      await db.insert(authAccounts).values({
        id,
        userId: id,
        providerId: "credential",
        accountId: id,
        password: await hashPassword(password),
      });
      const cookie = await testAuth.signIn(email, password);
      if (!cookie) throw new Error("Session cookie was missing");
      createdUserIds.push(id);
      return { id, email, cookie };
    }
    async function target(owner: string) {
      const id = randomUUID();
      await db.insert(socialAccounts).values({
        id,
        userId: owner,
        platform,
        platformAccountId: id,
        grantedScopes: [uploadScopes[platform]],
        username: "test",
        displayName: "Test",
        accessTokenEncrypted: "fixture",
      });
      createdAccountIds.push(id);
      return id;
    }
    async function ready(owner: string) {
      const id = randomUUID();
      await db.insert(mediaFiles).values({
        id,
        userId: owner,
        storageNodeId,
        objectKey: id,
        sizeBytes: 10n,
        mimeType: "video/mp4",
        originalFilename: "fixture.mp4",
        status: mediaFileStatusSchema.enum.ready,
      });
      createdMediaIds.push(id);
      return id;
    }
    it("enforces owner isolation, profile field restrictions and password verification", async () => {
      const member = await actor();
      await expectError(
        await api("/api/settings/profile", "PATCH", member.cookie, {
          name: "Changed",
          role: userRoleSchema.enum.admin,
        }),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
      const changed = await data(
        await api("/api/settings/profile", "PATCH", member.cookie, {
          name: "Changed",
        }),
        profileSchema,
      );
      expect(changed).toMatchObject({
        user: { role: userRoleSchema.enum.user, name: "Changed" },
      });
      const newPassword = "Changed-Integration-Password!";
      const passwordPath = "/api/settings/password";
      const update = (currentPassword: string) =>
        api(passwordPath, "POST", member.cookie, {
          currentPassword,
          newPassword,
          confirmPassword: newPassword,
        });
      await expectError(
        await update("incorrect"),
        401,
        ERROR_CODES.INVALID_PASSWORD,
      );
      await data(await update(password), z.null());
      expect(await testAuth.signIn(member.email, newPassword)).toBeTruthy();
    }, 30_000);

    it("protects the admin and deletes a member with observable durable cleanup", async () => {
      const admin = await actor(userRoleSchema.enum.admin);
      await expectError(
        await api("/api/settings/account", "DELETE", admin.cookie, {
          email: admin.email,
        }),
        403,
        ERROR_CODES.CANNOT_MODIFY_ADMIN,
      );
      const member = await actor();
      const media = await ready(member.id);
      const account = await target(member.id);
      const recordId = randomUUID();
      createdRecordIds.push(recordId);
      const scheduledAt = new Date(Date.now() + 864e5);
      await db.insert(publishRecords).values({
        id: recordId,
        userId: member.id,
        socialAccountId: account,
        mediaFileId: media,
        platform,
        status: publishStatusSchema.enum.queued,
        scheduledAt,
        quotaDate: utcDay(scheduledAt),
      });
      await db.insert(jobs).values({
        id: randomUUID(),
        type: jobType.publish_video,
        status: jobStatusSchema.enum.queued,
        payload: { publishRecordId: recordId, userId: member.id },
        dedupeKey: publishKey(recordId),
        runAt: scheduledAt,
        maxAttempts: 1,
      });
      await data(
        await api("/api/settings/account", "DELETE", member.cookie, {
          email: member.email,
        }),
        z.null(),
      );
      expect(
        await db.select().from(users).where(eq(users.id, member.id)),
      ).toEqual([]);
      expect(
        await db.select().from(sessions).where(eq(sessions.userId, member.id)),
      ).toEqual([]);
      expect(
        await db
          .select()
          .from(socialAccounts)
          .where(eq(socialAccounts.id, account)),
      ).toEqual([]);
      expect(
        await db
          .select()
          .from(publishRecords)
          .where(eq(publishRecords.id, recordId)),
      ).toEqual([]);
      const [file] = await db
        .select()
        .from(mediaFiles)
        .where(eq(mediaFiles.id, media));
      expect(file).toMatchObject({
        userId: null,
        status: mediaFileStatusSchema.enum.deleting,
      });
      expect(
        await db
          .select()
          .from(jobs)
          .where(eq(jobs.dedupeKey, `cleanup:${media}`)),
      ).toMatchObject([{ payload: { mediaFileId: media } }]);
      expect(
        await db
          .select()
          .from(jobs)
          .where(eq(jobs.dedupeKey, `publish:${recordId}`)),
      ).toMatchObject([{ status: jobStatusSchema.enum.cancelled }]);
      await expectError(
        await api("/api/settings/profile", "GET", member.cookie),
        401,
        ERROR_CODES.UNAUTHORIZED,
      );
      const adminProfile = await data(
        await api("/api/settings/profile", "GET", admin.cookie),
        profileSchema,
      );
      expect(adminProfile.quotaTier).toBeNull();
    }, 30_000);
  },
);
