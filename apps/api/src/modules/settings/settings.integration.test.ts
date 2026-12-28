import "reflect-metadata";
import { createHash, randomUUID } from "node:crypto";
import { NestFactory } from "@nestjs/core";
import { currentPolicyRecord, hashPassword } from "@tikhub/auth";
import {
  authAccounts,
  createDb,
  jobs,
  mediaFiles,
  platformRequests,
  publishKey,
  publishRecords,
  quotaTiers,
  sessions,
  socialAccounts,
  storageNodes,
  users,
  webErrors,
  youtubeRevocations,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  ERROR_CODES,
  jobStatusSchema,
  jobTypeSchema,
  legalVersions,
  mediaFileStatusSchema,
  platformSchema,
  profileSchema,
  publishStatusSchema,
  r2Limits,
  storageNodeStatusSchema,
  userRoleSchema,
  utcDay,
} from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { eq, gte, inArray, sql } from "drizzle-orm";
import express from "express";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { AppModule } from "../../app.module.js";
import { RedisService } from "../../common/redis.service.js";
import { securityHeadersMiddleware } from "../../common/security-headers.middleware.js";
import { SettingsService } from "./settings.service.js";

const databaseUrl = process.env.TIKHUB_PERSONAL_TEST_DATABASE_URL;
const webOrigin =
  process.env.TIKHUB_PERSONAL_TEST_ORIGIN ?? "http://127.0.0.1:3105";
const master = process.env.ENCRYPTION_MASTER_KEY;
const authSecret = process.env.BETTER_AUTH_SECRET;
const setupToken = process.env.SETUP_TOKEN;
const redisCore = process.env.REDIS_CORE_URL;
const redisCache = process.env.REDIS_CACHE_URL;
const run = Boolean(
  databaseUrl && master && authSecret && setupToken && redisCore && redisCache,
);
const password = "Personal-integration-password!2026";
const personalTestLockKey = 0x70657273;

let apiOrigin = "";

function api(
  path: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
    rawBody?: string;
    origin?: string | null;
    headers?: Record<string, string>;
  } = {},
) {
  const {
    method = "GET",
    cookie,
    body,
    rawBody,
    origin = webOrigin,
    headers = {},
  } = options;
  return fetch(new URL(path, apiOrigin), {
    method,
    redirect: "manual",
    headers: {
      ...(origin === null ? {} : { origin }),
      ...(cookie ? { cookie } : {}),
      ...(body === undefined && rawBody === undefined
        ? {}
        : { "content-type": "application/json" }),
      ...headers,
    },
    body: rawBody ?? (body === undefined ? undefined : JSON.stringify(body)),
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
  return body.error;
}

async function expectOk(response: Response, status = 200) {
  const body = await response.json();
  expect(response.status, JSON.stringify(body)).toBe(status);
  expect(body.ok).toBe(true);
  expect(response.headers.get("cache-control")).toBe("private, no-store");
  return body.data;
}

function sessionCookie(response: Response) {
  const cookie = response.headers
    .getSetCookie()
    .find((part) => part.includes("session_token="));
  expect(cookie).toBeDefined();
  return cookie?.split(";")[0] ?? "";
}

describe.runIf(run)("SettingsModule API with PostgreSQL", () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");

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
  let releaseLock: (() => Promise<void>) | undefined;
  let defaultTierId = "";
  let startedAt = new Date();
  const createdIds = new Set<string>();
  const createdNodeIds = new Set<string>();
  const createdMediaIds = new Set<string>();
  const createdRecordIds = new Set<string>();
  const createdAccountIds = new Set<string>();
  let admin: { id: string; email: string; name: string; secret: string };
  let adminCookie = "";

  async function signIn(email: string, secret = password) {
    const response = await api("/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password: secret },
    });
    expect(response.status, await response.clone().text()).toBe(200);
    return sessionCookie(response);
  }

  async function createUser(
    options: {
      role?: (typeof userRoleSchema.options)[number];
      policy?: boolean;
      name?: string;
      secret?: string;
    } = {},
  ) {
    const {
      role = userRoleSchema.enum.user,
      policy = true,
      name = "Member",
      secret = password,
    } = options;
    const id = randomUUID();
    const email = `${id}@example.test`;
    await db.insert(users).values({
      ...(policy ? currentPolicyRecord() : {}),
      id,
      email,
      name,
      emailVerified: true,
      role,
      tierId: role === userRoleSchema.enum.admin ? null : defaultTierId,
    });
    await db.insert(authAccounts).values({
      id,
      userId: id,
      accountId: id,
      providerId: "credential",
      password: await hashPassword(secret),
    });
    createdIds.add(id);
    return { id, email, name, secret };
  }

  async function cleanup() {
    const ids = [...createdIds];
    const keys = [
      ...[...createdMediaIds].map((id) => `cleanup:${id}`),
      ...[...createdRecordIds].map((id) => `publish:${id}`),
    ];
    if (keys.length) await db.delete(jobs).where(inArray(jobs.dedupeKey, keys));
    if (ids.length)
      await db.delete(jobs).where(
        sql`${jobs.payload}->>'userId' in (${sql.join(
          ids.map((id) => sql`${id}`),
          sql`, `,
        )})`,
      );
    await db
      .delete(jobs)
      .where(
        sql`${jobs.type} = ${jobTypeSchema.enum.revoke_youtube} and ${gte(jobs.createdAt, startedAt)}`,
      );
    if (ids.length)
      await db
        .delete(publishRecords)
        .where(inArray(publishRecords.userId, ids));
    if (createdRecordIds.size)
      await db
        .delete(publishRecords)
        .where(inArray(publishRecords.id, [...createdRecordIds]));
    if (ids.length)
      await db.delete(mediaFiles).where(inArray(mediaFiles.userId, ids));
    if (createdMediaIds.size)
      await db
        .delete(mediaFiles)
        .where(inArray(mediaFiles.id, [...createdMediaIds]));
    if (ids.length)
      await db
        .delete(socialAccounts)
        .where(inArray(socialAccounts.userId, ids));
    if (createdAccountIds.size)
      await db
        .delete(socialAccounts)
        .where(inArray(socialAccounts.id, [...createdAccountIds]));
    if (ids.length) await db.delete(users).where(inArray(users.id, ids));
    if (createdNodeIds.size)
      await db
        .delete(storageNodes)
        .where(inArray(storageNodes.id, [...createdNodeIds]));
    await db.delete(platformRequests);
    await db.delete(webErrors);
  }

  beforeAll(async () => {
    if (
      !databaseUrl ||
      !master ||
      !authSecret ||
      !setupToken ||
      !redisCore ||
      !redisCache
    )
      throw new Error("Missing isolated test environment");
    process.env.DATABASE_URL = databaseUrl;
    process.env.BETTER_AUTH_URL = webOrigin;
    process.env.SETUP_TOKEN = setupToken;
    process.env.ENCRYPTION_MASTER_KEY = master;
    process.env.BETTER_AUTH_SECRET = authSecret;
    process.env.REDIS_CORE_URL = redisCore;
    process.env.REDIS_CACHE_URL = redisCache;
    process.env.REDIS_KEY_PREFIX = "tikhub_it_personal_api";
    process.env.API_DISABLE_BACKGROUND_JOBS = "true";
    delete process.env.TRUST_CADDY_CLIENT_IP;
    delete process.env.CADDY_ADMIN_URL;
    delete process.env.SETUP_TOKEN_FILE;

    releaseLock = await lockTestDatabase(personalTestLockKey);
    startedAt = new Date();
    app = await NestFactory.create(AppModule, { bodyParser: false });
    app.setGlobalPrefix("api");
    app.use(securityHeadersMiddleware);
    app.use(express.raw({ type: "*/*", limit: "1mb" }));
    await app.listen(0, "127.0.0.1");
    const address = app.getHttpServer().address();
    if (!address || typeof address === "string")
      throw new Error("API test port unavailable");
    apiOrigin = `http://127.0.0.1:${address.port}`;
    const [tier] = await db
      .select()
      .from(quotaTiers)
      .where(eq(quotaTiers.isDefault, true));
    if (!tier) throw new Error("Missing default quota tier");
    defaultTierId = tier.id;
    const [existingAdmin] = await db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.role, userRoleSchema.enum.admin));
    if (existingAdmin)
      await db.delete(users).where(eq(users.id, existingAdmin.id));
    admin = await createUser({
      role: userRoleSchema.enum.admin,
      name: "Admin",
    });
    adminCookie = await signIn(admin.email);
  }, 30_000);

  afterAll(async () => {
    try {
      await cleanup();
    } finally {
      try {
        await app?.close();
      } finally {
        try {
          await releaseLock?.();
        } finally {
          await db.$client.end();
        }
      }
    }
  });

  it("enforces authentication, origin and pending-consent boundaries", async () => {
    const current = {
      acceptedPolicies: true,
      termsVersion: legalVersions.terms,
      privacyVersion: legalVersions.privacy,
    };
    const passwordBody = {
      currentPassword: password,
      newPassword: "New-personal-password!2026",
      confirmPassword: "New-personal-password!2026",
    };
    for (const [path, method, body] of [
      ["/api/settings/profile", "GET", undefined],
      ["/api/settings/profile", "PATCH", { name: "x" }],
      ["/api/settings/password", "POST", passwordBody],
      ["/api/settings/account", "DELETE", { email: "x@example.test" }],
      ["/api/settings/policies", "POST", current],
    ] as const) {
      await expectError(
        await api(path, { method, body }),
        401,
        ERROR_CODES.UNAUTHORIZED,
        "A session is required",
      );
    }

    const member = await createUser();
    const cookie = await signIn(member.email);
    for (const [path, method, body] of [
      ["/api/settings/profile", "PATCH", { name: "x" }],
      ["/api/settings/password", "POST", passwordBody],
      ["/api/settings/account", "DELETE", { email: member.email }],
      ["/api/settings/policies", "POST", current],
    ] as const) {
      await expectError(
        await api(path, {
          method,
          cookie,
          body,
          origin: "https://evil.example.test",
        }),
        403,
        ERROR_CODES.FORBIDDEN,
        "Request origin is not allowed",
      );
      await expectError(
        await api(path, {
          method,
          cookie,
          body,
          origin: null,
          headers: { "sec-fetch-site": "cross-site" },
        }),
        403,
        ERROR_CODES.FORBIDDEN,
        "Request origin is not allowed",
      );
    }

    const pending = await createUser({ policy: false });
    const pendingCookie = await signIn(pending.email);
    for (const [path, method, body] of [
      ["/api/settings/profile", "GET", undefined],
      ["/api/settings/profile", "PATCH", { name: "x" }],
      ["/api/settings/password", "POST", passwordBody],
    ] as const) {
      await expectError(
        await api(path, { method, cookie: pendingCookie, body }),
        403,
        ERROR_CODES.POLICY_CONSENT_REQUIRED,
        "Review the current policies",
      );
    }
    await expectError(
      await api("/api/settings/account", {
        method: "DELETE",
        cookie: pendingCookie,
        body: { email: "wrong@example.test" },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Confirmation email is incorrect",
    );
    await expectError(
      await api("/api/settings/policies", {
        method: "POST",
        cookie: pendingCookie,
        body: { ...current, acceptedPolicies: false },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    await expectOk(
      await api("/api/settings/policies", {
        method: "POST",
        cookie: pendingCookie,
        body: current,
      }),
      200,
    );
    await expectOk(
      await api("/api/settings/profile", { cookie: pendingCookie }),
      200,
    );
    await expectOk(
      await api("/api/settings/account", {
        method: "DELETE",
        cookie: pendingCookie,
        body: { email: pending.email },
      }),
      200,
    );
    expect(
      await db.select().from(users).where(eq(users.id, pending.id)),
    ).toEqual([]);

    await expectError(
      await api("/api/settings/account", {
        method: "DELETE",
        cookie: adminCookie,
        body: { email: admin.email },
      }),
      403,
      ERROR_CODES.CANNOT_MODIFY_ADMIN,
      "Administrator cannot be deleted",
    );
    await expectError(
      await api("/api/settings/account", {
        method: "DELETE",
        cookie: adminCookie,
        body: {},
      }),
      403,
      ERROR_CODES.CANNOT_MODIFY_ADMIN,
      "Administrator cannot be deleted",
    );
    await expectError(
      await api("/api/settings/policies", {
        method: "POST",
        cookie: adminCookie,
        body: current,
      }),
      403,
      ERROR_CODES.FORBIDDEN,
      "Member account required",
    );
  });

  it("returns profile with quota, usage and admin-only storage summary and updates profile", async () => {
    const member = await createUser();
    const memberCookie = await signIn(member.email);
    const adminBefore = await expectOk(
      await api("/api/settings/profile", { cookie: adminCookie }),
    );
    profileSchema.parse(adminBefore);
    expect(adminBefore.quotaTier).toBeNull();
    const initial = adminBefore.storageSummary;
    if (!initial) throw new Error("Missing admin storage summary");
    if (!initial.bucketCount)
      expect(initial).toEqual({
        bucketCount: 0,
        usedBytes: 0,
        totalCapacityBytes: 0,
      });

    const nodes = [randomUUID(), randomUUID(), randomUUID()];
    for (const id of nodes) createdNodeIds.add(id);
    await db.insert(storageNodes).values(
      nodes.map((id, index) => ({
        ...r2Fixture("http://localhost", id),
        id,
        name: id,
        accessKeyEncrypted: "unused",
        secretKeyEncrypted: "unused",
        status:
          index === 0
            ? storageNodeStatusSchema.enum.active
            : index === 1
              ? storageNodeStatusSchema.enum.disabled
              : storageNodeStatusSchema.enum.readonly,
        capacityLimitBytes:
          index === 0 ? 100n : index === 1 ? 0n : BigInt(r2Limits.bytes) * 2n,
        usedBytes: index === 0 ? 10n : index === 1 ? 20n : 5n,
        objectBytes: index === 0 ? 30n : index === 1 ? null : 5n,
      })),
    );
    const accountId = randomUUID();
    createdAccountIds.add(accountId);
    await db.insert(socialAccounts).values({
      id: accountId,
      userId: member.id,
      platform: platformSchema.enum.tiktok,
      platformAccountId: accountId,
      username: "member",
      displayName: "Member",
      accessTokenEncrypted: "fixture",
    });
    const mediaId = randomUUID();
    createdMediaIds.add(mediaId);
    await db.insert(mediaFiles).values({
      id: mediaId,
      userId: member.id,
      storageNodeId: nodes[0],
      objectKey: mediaId,
      originalFilename: "fixture.mp4",
      mimeType: "video/mp4",
      sizeBytes: 12n,
      status: mediaFileStatusSchema.enum.ready,
    });
    const recordId = randomUUID();
    createdRecordIds.add(recordId);
    await db.insert(publishRecords).values({
      id: recordId,
      userId: member.id,
      socialAccountId: accountId,
      mediaFileId: mediaId,
      platform: platformSchema.enum.tiktok,
      status: publishStatusSchema.enum.published,
      scheduledAt: new Date(),
      quotaDate: utcDay(),
      publishedAt: new Date(),
    });

    const memberProfile = await expectOk(
      await api("/api/settings/profile", { cookie: memberCookie }),
    );
    profileSchema.parse(memberProfile);
    expect(memberProfile).toMatchObject({
      user: {
        id: member.id,
        email: member.email,
        name: "Member",
        role: "user",
        status: "active",
      },
      quotaTier: {
        id: defaultTierId,
        isDefault: true,
        maxAccounts: 5,
        maxDailyPublishes: 10,
        maxStorageBytes: 5368709120,
        maxFileSizeBytes: 1073741824,
      },
      usage: {
        connectedAccounts: 1,
        dailyPublishes: 1,
        storageBytes: 12,
        largestFileBytes: 12,
      },
    });
    expect(memberProfile).not.toHaveProperty("storageSummary");

    for (const body of [
      { name: "Updated", image: "https://example.test/avatar" },
      { name: "Updated", role: "admin" },
      { name: "" },
      { name: "x".repeat(81) },
    ]) {
      const error = await expectError(
        await api("/api/settings/profile", {
          method: "PATCH",
          cookie: memberCookie,
          body,
        }),
        400,
        ERROR_CODES.VALIDATION_ERROR,
        "Invalid form submission",
      );
      expect(error.details).toMatchObject({
        fieldErrors: expect.any(Object),
        formErrors: expect.any(Array),
      });
    }
    await expectError(
      await api("/api/settings/profile", {
        method: "PATCH",
        cookie: memberCookie,
        rawBody: "{",
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );

    const [beforeUpdate] = await db
      .select({ updatedAt: users.updatedAt })
      .from(users)
      .where(eq(users.id, member.id));
    const saved = await expectOk(
      await api("/api/settings/profile", {
        method: "PATCH",
        cookie: memberCookie,
        body: { name: "  Updated member  " },
      }),
    );
    expect(saved).toMatchObject({
      user: { id: member.id, name: "Updated member" },
      usage: memberProfile.usage,
      quotaTier: memberProfile.quotaTier,
    });
    expect(saved).not.toHaveProperty("storageSummary");
    expect(
      await expectOk(
        await api("/api/settings/profile", { cookie: memberCookie }),
      ),
    ).toEqual(saved);
    const [updated] = await db
      .select({ name: users.name, updatedAt: users.updatedAt })
      .from(users)
      .where(eq(users.id, member.id));
    expect(updated.name).toBe("Updated member");
    expect(updated.updatedAt.getTime()).toBeGreaterThanOrEqual(
      beforeUpdate.updatedAt.getTime(),
    );

    const adminSaved = await expectOk(
      await api("/api/settings/profile", {
        method: "PATCH",
        cookie: adminCookie,
        body: { name: "Updated admin" },
      }),
    );
    expect(adminSaved.quotaTier).toBeNull();
    expect(adminSaved.storageSummary).toEqual({
      bucketCount: initial.bucketCount + 3,
      usedBytes: initial.usedBytes + 55,
      totalCapacityBytes: initial.totalCapacityBytes + 100 + r2Limits.bytes * 2,
    });
    expect(adminSaved.usage).toEqual(adminBefore.usage);
  });

  it("changes password with verification and rate limits repeated attempts", async () => {
    const member = await createUser();
    const cookie = await signIn(member.email);
    const newPassword = "Changed-personal-password!2026";
    const valid = {
      currentPassword: password,
      newPassword,
      confirmPassword: newPassword,
    };
    for (const body of [
      { ...valid, confirmPassword: "Different-password!2026" },
      { ...valid, extra: true },
      { ...valid, newPassword: "short", confirmPassword: "short" },
    ]) {
      const error = await expectError(
        await api("/api/settings/password", {
          method: "POST",
          cookie,
          body,
        }),
        400,
        ERROR_CODES.VALIDATION_ERROR,
        "Invalid form submission",
      );
      expect(error.details).toMatchObject({
        fieldErrors: expect.any(Object),
        formErrors: expect.any(Array),
      });
    }
    await expectError(
      await api("/api/settings/password", {
        method: "POST",
        cookie,
        body: { ...valid, currentPassword: "wrong-password" },
      }),
      401,
      ERROR_CODES.INVALID_PASSWORD,
      "Current password is incorrect",
    );
    expect(await signIn(member.email)).toBeTruthy();
    await expectOk(
      await api("/api/settings/password", {
        method: "POST",
        cookie,
        body: valid,
      }),
      200,
    );
    await expectError(
      await api("/api/auth/sign-in/email", {
        method: "POST",
        body: { email: member.email, password },
      }),
      401,
      ERROR_CODES.INVALID_PASSWORD,
    );
    expect(await signIn(member.email, newPassword)).toBeTruthy();

    const limited = await createUser();
    const limitedCookie = await signIn(limited.email);
    for (let i = 0; i < 6; i++) {
      await expectError(
        await api("/api/settings/password", {
          method: "POST",
          cookie: limitedCookie,
          body: { ...valid, currentPassword: "wrong-password" },
        }),
        401,
        ERROR_CODES.INVALID_PASSWORD,
        "Current password is incorrect",
      );
    }
    await expectError(
      await api("/api/settings/password", {
        method: "POST",
        cookie: limitedCookie,
        body: { ...valid, currentPassword: "wrong-password" },
      }),
      429,
      ERROR_CODES.RATE_LIMITED,
      "Too many requests",
    );
  });

  it("accepts policies for members only and is idempotent", async () => {
    const current = {
      acceptedPolicies: true,
      termsVersion: legalVersions.terms,
      privacyVersion: legalVersions.privacy,
    };
    const member = await createUser({ policy: false });
    const cookie = await signIn(member.email);
    for (const body of [
      { ...current, acceptedPolicies: false },
      { ...current, termsVersion: "previous" },
      { ...current, privacyVersion: "previous" },
      { ...current, userId: member.id },
    ]) {
      const error = await expectError(
        await api("/api/settings/policies", {
          method: "POST",
          cookie,
          body,
        }),
        400,
        ERROR_CODES.VALIDATION_ERROR,
        "Invalid form submission",
      );
      expect(error.details).toMatchObject({
        fieldErrors: expect.any(Object),
        formErrors: expect.any(Array),
      });
    }
    await expectError(
      await api("/api/settings/policies", {
        method: "POST",
        cookie,
        rawBody: "{",
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    const [before] = await db
      .select()
      .from(users)
      .where(eq(users.id, member.id));
    expect(before.policiesAcceptedAt).toBeNull();
    await expectOk(
      await api("/api/settings/policies", {
        method: "POST",
        cookie,
        body: current,
      }),
      200,
    );
    const [accepted] = await db
      .select()
      .from(users)
      .where(eq(users.id, member.id));
    expect(accepted).toMatchObject({
      termsVersion: legalVersions.terms,
      privacyVersion: legalVersions.privacy,
    });
    expect(accepted.policiesAcceptedAt).toBeInstanceOf(Date);
    await expectOk(
      await api("/api/settings/policies", {
        method: "POST",
        cookie,
        body: current,
      }),
      200,
    );
    const [repeated] = await db
      .select()
      .from(users)
      .where(eq(users.id, member.id));
    expect(repeated.policiesAcceptedAt?.getTime()).toBe(
      accepted.policiesAcceptedAt?.getTime(),
    );

    const concurrent = await createUser({ policy: false });
    const concurrentCookie = await signIn(concurrent.email);
    const responses = await Promise.all([
      api("/api/settings/policies", {
        method: "POST",
        cookie: concurrentCookie,
        body: current,
      }),
      api("/api/settings/policies", {
        method: "POST",
        cookie: concurrentCookie,
        body: current,
      }),
    ]);
    for (const response of responses) await expectOk(response, 200);
    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.id, concurrent.id));
    expect(row.policiesAcceptedAt).toBeInstanceOf(Date);

    await expectError(
      await api("/api/settings/policies", {
        method: "POST",
        cookie: adminCookie,
        body: current,
      }),
      403,
      ERROR_CODES.FORBIDDEN,
      "Member account required",
    );
  });

  it("deletes a member account with email confirmation, cleanup, session revocation and cache clearing", async () => {
    const member = await createUser();
    const cookie = await signIn(member.email);
    const other = await createUser();
    const otherCookie = await signIn(other.email);
    const nodeId = randomUUID();
    createdNodeIds.add(nodeId);
    await db.insert(storageNodes).values({
      ...r2Fixture("http://localhost", nodeId),
      id: nodeId,
      name: nodeId,
      accessKeyEncrypted: "unused",
      secretKeyEncrypted: "unused",
    });
    const accountId = randomUUID();
    createdAccountIds.add(accountId);
    await db.insert(socialAccounts).values({
      id: accountId,
      userId: member.id,
      platform: platformSchema.enum.tiktok,
      platformAccountId: accountId,
      username: "member",
      displayName: "Member",
      accessTokenEncrypted: "fixture",
    });
    const youtubeId = randomUUID();
    createdAccountIds.add(youtubeId);
    const youtubeChannel = `yt-${youtubeId}`;
    const channelKey = createHash("sha256")
      .update(youtubeChannel)
      .digest("hex");
    await db.insert(socialAccounts).values({
      id: youtubeId,
      userId: member.id,
      platform: platformSchema.enum.youtube,
      platformAccountId: youtubeChannel,
      username: "member-yt",
      displayName: "Member YouTube",
      accessTokenEncrypted: "fixture",
    });
    const mediaId = randomUUID();
    createdMediaIds.add(mediaId);
    await db.insert(mediaFiles).values({
      id: mediaId,
      userId: member.id,
      storageNodeId: nodeId,
      objectKey: mediaId,
      originalFilename: "fixture.mp4",
      mimeType: "video/mp4",
      sizeBytes: 10n,
      status: mediaFileStatusSchema.enum.ready,
    });
    const recordId = randomUUID();
    createdRecordIds.add(recordId);
    const scheduledAt = new Date(Date.now() + 864e5);
    await db.insert(publishRecords).values({
      id: recordId,
      userId: member.id,
      socialAccountId: accountId,
      mediaFileId: mediaId,
      platform: platformSchema.enum.tiktok,
      status: publishStatusSchema.enum.queued,
      scheduledAt,
      quotaDate: utcDay(scheduledAt),
    });
    await db.insert(jobs).values({
      id: randomUUID(),
      type: jobTypeSchema.enum.publish_video,
      status: jobStatusSchema.enum.queued,
      payload: { publishRecordId: recordId, userId: member.id },
      dedupeKey: publishKey(recordId),
      runAt: scheduledAt,
      maxAttempts: 1,
    });
    const [session] = await db
      .select({ token: sessions.token })
      .from(sessions)
      .where(eq(sessions.userId, member.id));
    expect(session).toBeDefined();
    const storage = app.get(RedisService).getAppRedis().storage;
    expect(await storage.get(session.token)).toBeTruthy();
    expect(await storage.get(`active-sessions-${member.id}`)).toBeTruthy();

    await expectError(
      await api("/api/settings/account", {
        method: "DELETE",
        cookie,
        body: { email: "wrong@example.test" },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Confirmation email is incorrect",
    );
    expect(
      await db.select().from(users).where(eq(users.id, member.id)),
    ).toHaveLength(1);
    await expectOk(
      await api("/api/settings/account", {
        method: "DELETE",
        cookie,
        body: { email: member.email },
      }),
      200,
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
        .where(inArray(socialAccounts.id, [accountId, youtubeId])),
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
      .where(eq(mediaFiles.id, mediaId));
    expect(file).toMatchObject({
      userId: null,
      status: mediaFileStatusSchema.enum.deleting,
    });
    expect(
      await db
        .select()
        .from(jobs)
        .where(eq(jobs.dedupeKey, `cleanup:${mediaId}`)),
    ).toMatchObject([{ payload: { mediaFileId: mediaId } }]);
    expect(
      await db
        .select()
        .from(jobs)
        .where(eq(jobs.dedupeKey, `publish:${recordId}`)),
    ).toMatchObject([{ status: jobStatusSchema.enum.cancelled }]);
    expect(
      await db
        .select()
        .from(youtubeRevocations)
        .where(eq(youtubeRevocations.channelKey, channelKey)),
    ).toHaveLength(1);
    expect(await storage.get(session.token)).toBeNull();
    expect(await storage.get(`active-sessions-${member.id}`)).toBeNull();
    await expectError(
      await api("/api/settings/profile", { cookie }),
      401,
      ERROR_CODES.UNAUTHORIZED,
      "A session is required",
    );
    await expectOk(
      await api("/api/settings/profile", { cookie: otherCookie }),
      200,
    );
  });

  it("sends YouTube revocation only after commit on self deletion", async () => {
    const member = await createUser();
    const accountId = randomUUID();
    createdAccountIds.add(accountId);
    const channel = `yt-${accountId}`;
    await db.insert(socialAccounts).values({
      id: accountId,
      userId: member.id,
      platform: platformSchema.enum.youtube,
      platformAccountId: channel,
      username: "member-yt",
      displayName: "Member YouTube",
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
    vi.stubGlobal("fetch", fetchMock);
    try {
      const service = app.get(SettingsService);
      await expect(
        service.deleteUser(member.id, member.email),
      ).resolves.toBeNull();
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(
        await db
          .select()
          .from(youtubeRevocations)
          .where(
            eq(
              youtubeRevocations.channelKey,
              createHash("sha256").update(channel).digest("hex"),
            ),
          ),
      ).toHaveLength(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
