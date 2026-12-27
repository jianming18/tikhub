import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import {
  authAccounts,
  closeDb,
  createDb,
  jobs,
  mediaFiles,
  publishRecords,
  quotaTiers,
  sessions,
  socialAccounts,
  storageNodes,
  systemSettings,
  users,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  type ApiResponse,
  apiResponseSchema,
  disconnectResultSchema,
  ERROR_CODES,
  jobStatusSchema,
  mediaFileSchema,
  mediaFileStatusSchema,
  mediaListItemSchema,
  mediaPreviewSchema,
  mediaReservationSchema,
  overviewSchema,
  paginatedDataSchema,
  platformSchema,
  profileSchema,
  publicationSchema,
  publicationWithTargetSchema,
  publishBatchResultsSchema,
  publishRescheduleResultSchema,
  publishStatusSchema,
  type UserRole,
  uploadScopes,
  userRoleSchema,
  utcDay,
} from "@tikhub/shared";
import { encryptJson, encryptSecret } from "@tikhub/shared/server";
import { hashPassword } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { NextRequest } from "next/server";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { POST as complete } from "@/app/api/media/[id]/complete/route";
import { POST as preview } from "@/app/api/media/[id]/presign-download/route";
import { POST as retry } from "@/app/api/media/[id]/retry-upload/route";
import { checkMediaReferences, checkRetryRoute } from "./media-reference-cases";
import { currentPolicyRecord } from "./policy-record";

import { publishUsage } from "./quota";

const origin = process.env.TIKHUB_BUSINESS_TEST_ORIGIN;
const databaseUrl = process.env.TIKHUB_BUSINESS_TEST_DATABASE_URL;
const key = process.env.ENCRYPTION_MASTER_KEY;
const password = "Business-integration-password!";
const state = publishStatusSchema.enum;
const platform = platformSchema.enum.youtube;
describe.runIf(Boolean(origin && databaseUrl && key))(
  "user routes with PostgreSQL",
  () => {
    const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
    const tier = `tier-${randomUUID()}`;
    const storageNodeId = `node-${randomUUID()}`;
    const objects = new Map<string, { bytes: Buffer; type: string }>();
    const endpoint = createServer(async (request, response) => {
      const key = new URL(request.url ?? "/", "http://127.0.0.1").pathname;
      if (request.method === "PUT") {
        const chunks: Buffer[] = [];
        for await (const chunk of request) chunks.push(chunk);
        objects.set(key, {
          bytes: Buffer.concat(chunks),
          type: request.headers["content-type"] ?? "",
        });
        response.writeHead(200).end();
        return;
      }
      if (request.method === "DELETE") {
        objects.delete(key);
        response.writeHead(204).end();
        return;
      }
      const object = objects.get(key);
      if (!object || (request.method !== "HEAD" && request.method !== "GET")) {
        response.writeHead(404).end();
        return;
      }
      response
        .writeHead(200, {
          "content-length": object.bytes.length,
          "content-type": object.type,
        })
        .end(request.method === "GET" ? object.bytes : undefined);
    });

    beforeAll(async () => {
      vi.stubEnv("DATABASE_URL", databaseUrl);
      vi.stubEnv("BETTER_AUTH_URL", origin);
      endpoint.listen(0, "127.0.0.1");
      await once(endpoint, "listening");
      const address = endpoint.address();
      if (typeof address !== "object" || !address || !key)
        throw new Error("Missing storage test configuration");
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
        ...r2Fixture(`http://127.0.0.1:${address.port}`, "videos"),
        accessKeyEncrypted: encryptSecret("test-key", key),
        secretKeyEncrypted: encryptSecret("test-secret", key),
      });
    });
    afterAll(async () => {
      endpoint.close();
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
          origin: origin ?? "",
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      // Vitest's R2 endpoint map is process-local. Run the signed URL and
      // verification handlers here with real session, ownership and DB checks.
      const match =
        /^\/api\/media\/([^/]+)\/(complete|presign-download|retry-upload)$/.exec(
          path,
        );
      if (method === "POST" && match) {
        const handler =
          match[2] === "complete"
            ? complete
            : match[2] === "retry-upload"
              ? retry
              : preview;
        return handler(request, { params: Promise.resolve({ id: match[1] }) });
      }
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
      const response = await api("/api/auth/sign-in/email", "POST", "", {
        email,
        password,
      });
      const cookie = response.headers
        .getSetCookie()
        .find((item) => item.includes("session_token="))
        ?.split(";")[0];
      expect(response.status, await response.text()).toBe(200);
      if (!cookie) throw new Error("Session cookie was missing");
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
      return id;
    }
    const mediaInput = {
      originalFilename: "test.mp4",
      mimeType: "video/mp4",
      sizeBytes: 80,
    };
    const draftCopy = {
      title: "Test",
      description: "",
      tags: [],
      platformParams: {
        [platform]: {
          visibility: "private",
          categoryId: "22",
          madeForKids: false,
        },
      },
    };
    const atDay = (n: number) => new Date(Date.now() + n * 864e5).toISOString();
    function submission(
      mediaFileId: string,
      accounts: string[],
      scheduledAt: string | null,
    ) {
      const { platformParams, ...copy } = draftCopy;
      return {
        batchId: randomUUID(),
        targets: accounts.map((socialAccountId) => ({
          id: randomUUID(),
          mediaFileId,
          socialAccountId,
          copy,
          platformParams,
          scheduledAt,
          scheduleTimeZone: scheduledAt ? "UTC" : null,
        })),
      };
    }
    async function submit(
      cookie: string,
      media: string,
      account: string,
      scheduledAt: string | null,
    ) {
      const input = submission(media, [account], scheduledAt);
      return (
        await data(
          await api("/api/publish", "POST", cookie, input),
          publishBatchResultsSchema,
        )
      ).results[0];
    }
    async function create(
      cookie: string,
      media: string,
      account: string,
      scheduledAt: string | null,
    ) {
      const result = await submit(cookie, media, account, scheduledAt);
      if ("error" in result) throw new Error(result.error.code);
      return data(
        await api(`/api/publish/${result.id}`, "GET", cookie),
        publicationWithTargetSchema,
      );
    }

    it("serializes concurrent upload reservations and verifies direct PUT before confirmation", async () => {
      const { cookie, id } = await actor();
      const other = await actor();
      const results = await Promise.all([
        api("/api/media/presign", "POST", cookie, mediaInput),
        api("/api/media/presign", "POST", cookie, mediaInput),
      ]);
      results.sort((a, b) => a.status - b.status);
      const reservation = await data(results[0], mediaReservationSchema);
      await expectError(results[1], 409, ERROR_CODES.STORAGE_QUOTA_EXCEEDED);
      await expectError(
        await api("/api/media/presign", "POST", cookie, {
          ...mediaInput,
          sizeBytes: 101,
        }),
        413,
        ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED,
      );
      const previewPath = `/api/media/${reservation.mediaFileId}/presign-download`;
      await expectError(
        await api(previewPath, "POST", ""),
        401,
        ERROR_CODES.UNAUTHORIZED,
      );
      await expectError(
        await api(previewPath, "POST", other.cookie),
        404,
        ERROR_CODES.NOT_FOUND,
      );
      await expectError(
        await api(previewPath, "POST", cookie),
        400,
        ERROR_CODES.INVALID_STATE_TRANSITION,
      );
      const completePath = `/api/media/${reservation.mediaFileId}/complete`;
      await expectError(
        await api(completePath, "POST", other.cookie),
        404,
        ERROR_CODES.NOT_FOUND,
      );
      await expectError(
        await api(completePath, "POST", cookie),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
      const retryUrl = await checkRetryRoute(
        api,
        cookie,
        other.cookie,
        reservation,
      );
      const upload = await fetch(retryUrl, {
        method: "PUT",
        headers: { "content-type": mediaInput.mimeType, "if-none-match": "*" },
        body: Buffer.alloc(
          mediaInput.sizeBytes,
          "000000146674797069736f6d",
          "hex",
        ),
      });
      expect(upload.ok).toBe(true);
      const saved = await data(
        await api(completePath, "POST", cookie),
        mediaFileSchema,
      );
      expect(saved).toMatchObject({
        userId: id,
        status: mediaFileStatusSchema.enum.ready,
        sizeBytes: 80,
      });
      await expect(
        data(await api(completePath, "POST", cookie), mediaFileSchema),
      ).resolves.toEqual(saved);
      const [node] = await db
        .select()
        .from(storageNodes)
        .where(eq(storageNodes.id, storageNodeId));
      expect(node.usedBytes).toBe(80n);
      const preview = await data(
        await api(previewPath, "POST", cookie),
        mediaPreviewSchema,
      );
      const signed = new URL(preview.url);
      expect(preview.expiresIn).toBe(300);
      expect(signed.searchParams.get("X-Amz-Expires")).toBe("300");
      expect(signed.searchParams.has("X-Amz-Signature")).toBe(true);
      const file = await fetch(signed);
      expect(file.status).toBe(200);
      expect((await file.arrayBuffer()).byteLength).toBe(mediaInput.sizeBytes);
      const deletion = await api(`/api/media/${saved.id}`, "DELETE", cookie);
      expect(deletion.status).toBe(202);
      expect((await fetch(signed)).status).toBe(200);
    }, 30_000);
    it("serializes concurrent batch publication and reports active accounts", async () => {
      const { cookie, id } = await actor();
      const media = await ready(id);
      const accounts = [await target(id), await target(id)];
      await expectError(
        await api(
          "/api/publish",
          "POST",
          cookie,
          submission(media, accounts, null),
        ),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
      await create(cookie, media, accounts[0], null);
      const results = await Promise.all([
        submit(cookie, media, accounts[1], null),
        submit(cookie, media, accounts[1], null),
      ]);
      expect(results).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            target: expect.objectContaining({ status: state.queued }),
          }),
          expect.objectContaining({
            error: expect.objectContaining({
              code: ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED,
            }),
          }),
        ]),
      );
      expect((await api("/api/publish", "POST", cookie, {})).status).toBe(400);
      expect((await api("/api/publish", "GET", cookie)).status).toBe(200);
      const overview = await data(
        await api("/api/overview", "GET", cookie),
        overviewSchema,
      );
      expect(overview.dashboard.services[platform].active).toBe(2);
    }, 30_000);
    it("rechecks quota and run_at across UTC dates and frees quota on cancel while retaining unknown results", async () => {
      const { cookie, id } = await actor();
      const media = await ready(id);
      const targets = [await target(id), await target(id)];
      const from = atDay(2);
      const to = atDay(3);
      const record = await create(cookie, media, targets[0], from);
      const [cancelled, reviewed] = await Promise.all(
        targets.map((account) => create(cookie, media, account, to)),
      );
      const path = `/api/publish/${record.id}`;
      const edit = () =>
        api(path, "PATCH", cookie, {
          expectedVersion: record.version,
          scheduleTimeZone: "UTC",
          scheduledAt: to,
        });
      await expectError(
        await edit(),
        409,
        ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED,
      );
      await data(
        await api(`/api/publish/${cancelled.id}/cancel`, "POST", cookie),
        publicationSchema,
      );
      const { target: moved } = await data(
        await edit(),
        publishRescheduleResultSchema,
      );
      expect(moved.quotaUtcDate).toBe(to.slice(0, 10));
      const [job] = await db
        .select()
        .from(jobs)
        .where(eq(jobs.dedupeKey, `publish:${record.id}`));
      expect(job.runAt.toISOString()).toBe(to);
      await db
        .update(publishRecords)
        .set({ status: state.manual_review })
        .where(eq(publishRecords.id, reviewed.id));
      await db
        .update(jobs)
        .set({ status: jobStatusSchema.enum.failed })
        .where(eq(jobs.dedupeKey, `publish:${reviewed.id}`));
      const profile = await data(
        await api("/api/settings/profile", "GET", cookie),
        profileSchema,
      );
      expect(profile.quotaTier?.maxDailyPublishes).toBe(2);
      for (const [timestamp, used] of [
        [from, 0],
        [to, 2],
      ] as const) {
        expect(await publishUsage(db, id, utcDay(new Date(timestamp)))).toBe(
          used,
        );
      }
    }, 30_000);

    it("limits media search, detail and schedule summaries to the owner", async () => {
      const owner = await actor();
      const other = await actor();
      const id = await ready(owner.id);
      const older = await ready(owner.id);
      const foreign = await ready(other.id);
      await db
        .update(mediaFiles)
        .set({ createdAt: new Date(atDay(-1)) })
        .where(eq(mediaFiles.id, older));
      await db
        .update(mediaFiles)
        .set({ originalFilename: "literal_%_name.mp4" })
        .where(eq(mediaFiles.id, id));
      const account = await target(owner.id);
      const post = await create(owner.cookie, id, account, atDay(1));
      const listSchema = paginatedDataSchema(mediaListItemSchema);
      const all = await data(
        await api("/api/media", "GET", owner.cookie),
        listSchema,
      );
      expect(all.items.map((file) => file.id)).toEqual([id, older]);
      const search = await data(
        await api("/api/media?search=%25&status=ready", "GET", owner.cookie),
        listSchema,
      );
      expect(search.items).toMatchObject([
        {
          id,
          scheduledJobs: [
            {
              id: post.id,
              scheduledAt: post.scheduledAt,
              version: post.version,
              scheduleTimeZone: post.scheduleTimeZone,
              status: state.queued,
              targetAccounts: [{ id: account, displayName: "Test", platform }],
            },
          ],
        },
      ]);
      const pending = await data(
        await api("/api/media?status=pending_upload", "GET", owner.cookie),
        listSchema,
      );
      expect(pending.items).toEqual([]);
      await expectError(
        await api(`/api/media/${foreign}`, "GET", owner.cookie),
        404,
        ERROR_CODES.NOT_FOUND,
      );
    }, 30_000);

    it("checks media ownership and active references before scheduling cleanup and retaining quota", async () => {
      const owner = await actor();
      const other = await actor();
      const id = await ready(owner.id);
      const object = `/videos/${id}`;
      objects.set(object, { bytes: Buffer.alloc(10), type: "video/mp4" });
      const path = `/api/media/${id}`;
      await expectError(
        await api(path, "DELETE", ""),
        401,
        ERROR_CODES.UNAUTHORIZED,
      );
      await expectError(
        await api(path, "DELETE", other.cookie),
        404,
        ERROR_CODES.NOT_FOUND,
      );
      const post = await create(
        owner.cookie,
        id,
        await target(owner.id),
        atDay(1),
      );
      await checkMediaReferences(db, post, () =>
        api(path, "DELETE", owner.cookie),
      );
      await data(
        await api(`/api/publish/${post.id}/cancel`, "POST", owner.cookie),
        publicationSchema,
      );
      expect((await api(path, "DELETE", owner.cookie)).status).toBe(202);
      expect(objects.has(object)).toBe(true);
      const deleting = await data(
        await api(path, "GET", owner.cookie),
        mediaListItemSchema,
      );
      expect(deleting.status).toBe(mediaFileStatusSchema.enum.deleting);
      const profile = await data(
        await api("/api/settings/profile", "GET", owner.cookie),
        profileSchema,
      );
      expect(profile.usage.storageBytes).toBe(10);
      const history = await data(
        await api(`/api/publish/${post.id}`, "GET", owner.cookie),
        publicationWithTargetSchema,
      );
      expect(history.status).toBe(state.cancelled);
    }, 30_000);

    it("reschedules only an owned unclaimed job and preserves its publishing copy", async () => {
      const owner = await actor();
      const other = await actor();
      const id = await ready(owner.id);
      const post = await create(
        owner.cookie,
        id,
        await target(owner.id),
        atDay(1),
      );
      const path = `/api/publish/${post.id}`;
      const scheduledAt = atDay(2);
      const input = {
        expectedVersion: post.version,
        scheduleTimeZone: "UTC",
        scheduledAt,
      };
      await expectError(
        await api(path, "PATCH", other.cookie, input),
        404,
        ERROR_CODES.NOT_FOUND,
      );
      await expectError(
        await api(path, "PATCH", owner.cookie, {
          ...input,
          scheduledAt: atDay(-1),
        }),
        400,
        ERROR_CODES.INVALID_SCHEDULE_TIME,
      );
      const { target: moved } = await data(
        await api(path, "PATCH", owner.cookie, input),
        publishRescheduleResultSchema,
      );
      expect(moved).toMatchObject({
        scheduledAt,
        version: post.version + 1,
        scheduleTimeZone: "UTC",
        copy: post.copy,
      });
      const next = { ...input, scheduledAt: atDay(3) };
      await expectError(
        await api(path, "PATCH", owner.cookie, next),
        409,
        ERROR_CODES.PUBLISH_TARGET_CONFLICT,
      );
      await expectError(
        await api(path, "PATCH", owner.cookie, {
          scheduledAt: next.scheduledAt,
        }),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
      await expectError(
        await api(path, "PATCH", owner.cookie, {
          ...draftCopy,
          scheduledAt: next.scheduledAt,
        }),
        400,
        ERROR_CODES.INVALID_STATE_TRANSITION,
      );
      const jobFilter = eq(jobs.dedupeKey, `publish:${post.id}`);
      const [job] = await db.select().from(jobs).where(jobFilter);
      expect(job.runAt.toISOString()).toBe(scheduledAt);
      await db
        .update(jobs)
        .set({ status: jobStatusSchema.enum.running })
        .where(jobFilter);
      await expectError(
        await api(path, "PATCH", owner.cookie, {
          ...next,
          expectedVersion: moved.version,
        }),
        409,
        ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
      );
      await db
        .update(publishRecords)
        .set({ status: state.published })
        .where(eq(publishRecords.id, post.id));
      await db
        .update(jobs)
        .set({ status: jobStatusSchema.enum.succeeded })
        .where(jobFilter);
      await expectError(
        await api(path, "PATCH", owner.cookie, {
          ...next,
          expectedVersion: moved.version,
        }),
        409,
        ERROR_CODES.PUBLISH_TARGET_CONFLICT,
      );
    }, 30_000);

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
      const login = await api("/api/auth/sign-in/email", "POST", "", {
        email: member.email,
        password: newPassword,
      });
      expect(login.status).toBe(200);
    }, 30_000);

    it("deduplicates manual sync and unlinks only owned accounts and unreferenced media", async () => {
      const member = await actor();
      const other = await actor();
      const media = await ready(member.id);
      const account = await target(member.id);
      const unrelated = await target(other.id);
      const record = await create(member.cookie, media, account, atDay(1));
      const syncPath = `/api/accounts/${account}/sync`;
      const sync = await api(syncPath, "POST", member.cookie);
      expect(sync.status, await sync.text()).toBe(200);
      await expectError(
        await api(syncPath, "POST", member.cookie),
        429,
        ERROR_CODES.SYNC_COOLDOWN_ACTIVE,
      );
      await expectError(
        await api(`/api/accounts/${unrelated}`, "DELETE", member.cookie),
        404,
        ERROR_CODES.NOT_FOUND,
      );
      await data(
        await api(`/api/accounts/${account}`, "DELETE", member.cookie),
        disconnectResultSchema,
      );
      expect(
        await db
          .select()
          .from(socialAccounts)
          .where(eq(socialAccounts.id, unrelated)),
      ).toHaveLength(1);
      expect(
        await db
          .select()
          .from(publishRecords)
          .where(eq(publishRecords.id, record.id)),
      ).toHaveLength(0);
      expect(
        await db
          .select()
          .from(jobs)
          .where(eq(jobs.dedupeKey, `sync:account:${account}`)),
      ).toMatchObject([{ status: jobStatusSchema.enum.cancelled }]);
      expect(
        await db
          .select()
          .from(jobs)
          .where(eq(jobs.dedupeKey, `cleanup:${media}`)),
      ).toHaveLength(1);
    }, 30_000);

    it("binds OAuth state to the signed-in user and callback cookie", async () => {
      if (!key) throw new Error("Missing test encryption key");
      const clientId = "test-client";
      await db.insert(systemSettings).values({
        key: "platform_tiktok",
        valueJson: { clientId },
        secretsEncrypted: encryptJson({ clientSecret: "test-secret" }, key),
      });
      try {
        const member = await actor();
        const other = await actor();
        const start = await api(
          "/api/accounts/oauth/tiktok/start",
          "GET",
          member.cookie,
        );
        expect(start.status, await start.text()).toBe(303);
        const target = new URL(start.headers.get("location") ?? "");
        expect(target.searchParams.get("client_key")).toBe(clientId);
        const csrfCookie = start.headers
          .getSetCookie()
          .find((part) => part.startsWith("tikhub_oauth_tiktok="))
          ?.split(";")[0];
        expect(csrfCookie).toBeDefined();
        const callback = `/api/accounts/oauth/tiktok/callback?${new URLSearchParams({ state: target.searchParams.get("state") ?? "", code: "unused" })}`;
        for (const cookie of [
          member.cookie,
          `${other.cookie}; ${csrfCookie}`,
        ]) {
          const response = await api(callback, "GET", cookie);
          expect(response.status).toBe(303);
          expect(
            new URL(response.headers.get("location") ?? "").searchParams.get(
              "oauthError",
            ),
          ).toBe(ERROR_CODES.OAUTH_FAILED);
        }
      } finally {
        await db
          .delete(systemSettings)
          .where(eq(systemSettings.key, "platform_tiktok"));
      }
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
      const record = await create(member.cookie, media, account, atDay(1));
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
          .where(eq(publishRecords.id, record.id)),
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
          .where(eq(jobs.dedupeKey, `publish:${record.id}`)),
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
