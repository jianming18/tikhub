import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { NestFactory } from "@nestjs/core";
import {
  adminAuditLogs,
  adminMetricEvents,
  createDb,
  finishMediaCleanup,
  jobs,
  lockCover,
  mediaFiles,
  mediaFileTags,
  mediaFolders,
  mediaTags,
  publishRecords,
  quotaTiers,
  r2Budgets,
  r2UploadHolds,
  socialAccounts,
  storageNodes,
  storageUsage,
  users,
  webErrors,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  bulkMediaResultSchema,
  deletedResourceSchema,
  ERROR_CODES,
  insightWindow,
  inspectionSchema,
  legalVersions,
  mediaCollectionSchema,
  mediaCollectionsPageSchema,
  mediaFileSchema,
  mediaFileStatusSchema,
  mediaListItemSchema,
  mediaMetadataStatusSchema,
  mediaOrganizationResultSchema,
  mediaPreviewSchema,
  mediaReservationSchema,
  multipartChunkBytes,
  multipartStatusSchema,
  multipartThreshold,
  paginatedDataSchema,
  platformSchema,
  publishCoverConfirmedSchema,
  publishCoverReservationSchema,
  publishStatusSchema,
  putSignatureSchema,
  storageNodeStatusSchema,
  thumbnailMaxBytes,
  thumbnailResponseSchema,
} from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { eq, ne, sql } from "drizzle-orm";
import express from "express";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { AppModule } from "../../app.module.js";
import { securityHeadersMiddleware } from "../../common/security-headers.middleware.js";

const databaseUrl = process.env.TIKHUB_UPLOAD_TEST_DATABASE_URL;
const master = process.env.ENCRYPTION_MASTER_KEY;
const authSecret = process.env.BETTER_AUTH_SECRET;
const setupToken = process.env.SETUP_TOKEN;
const redisCore = process.env.REDIS_CORE_URL;
const redisCache = process.env.REDIS_CACHE_URL;
const webOrigin =
  process.env.TIKHUB_AUTH_TEST_ORIGIN ?? "http://127.0.0.1:3102";
const run = Boolean(
  databaseUrl && master && authSecret && setupToken && redisCore && redisCache,
);
const password = "Media-integration-password!2026";
const consent = {
  acceptedPolicies: true,
  termsVersion: legalVersions.terms,
  privacyVersion: legalVersions.privacy,
  confirmPassword: password,
};
const jpeg = Buffer.from(
  "ffd8ffc0000b080001000201011100ffda0008010100003f0001ffd9",
  "hex",
);
const state = mediaFileStatusSchema.enum;
const publishState = publishStatusSchema.enum;

let apiOrigin = "";

function api(
  path: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
    headers?: Record<string, string>;
    origin?: string | null;
  } = {},
) {
  const {
    method = "GET",
    cookie,
    body,
    headers = {},
    origin = webOrigin,
  } = options;
  return fetch(new URL(path, apiOrigin), {
    method,
    redirect: "manual",
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...(method !== "GET" && method !== "HEAD" && origin !== null
        ? { origin }
        : {}),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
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
  return body;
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

describe.runIf(run)("MediaModule API with PostgreSQL", () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let db: ReturnType<typeof createDb>;
  let nodeId = "";
  let limitedTierId = "";
  let suffix = "";
  let owner: { id: string; email: string; cookie: string };
  let other: { id: string; email: string; cookie: string };
  let admin: { id: string; email: string; cookie: string };
  let pending: { id: string; email: string; cookie: string };
  let limited: { id: string; email: string; cookie: string };

  const objects = new Map<string, { bytes: Buffer; type: string }>();
  const deleted: string[] = [];
  const parts = new Map<number, number>();
  let assembled = false;
  let headForbidden = false;
  const endpoint = createServer(async (request, response) => {
    const url = new URL(request.url ?? "/", "http://localhost");
    const path = url.pathname;
    if (url.searchParams.has("uploads")) {
      response.end(
        "<InitiateMultipartUploadResult><UploadId>fixture</UploadId></InitiateMultipartUploadResult>",
      );
      return;
    }
    if (url.searchParams.get("uploadId") === "fixture") {
      if (request.method === "PUT") {
        let size = 0;
        for await (const chunk of request) size += chunk.length;
        parts.set(Number(url.searchParams.get("partNumber")), size);
        response.end();
      } else if (request.method === "GET") {
        if (assembled)
          response
            .writeHead(404)
            .end("<Error><Code>NoSuchUpload</Code></Error>");
        else
          response.end(
            `<ListPartsResult>${[...parts].map(([n, size]) => `<Part><PartNumber>${n}</PartNumber><Size>${size}</Size><ETag>etag${n}</ETag></Part>`).join("")}</ListPartsResult>`,
          );
      } else if (request.method === "POST") {
        let body = "";
        for await (const chunk of request) body += chunk;
        if (
          !body.includes("etag1") ||
          !body.includes("etag2") ||
          request.headers["if-none-match"] !== "*"
        ) {
          response.writeHead(400).end();
          return;
        }
        assembled = true;
        objects.set(path, {
          type: "video/mp4",
          bytes: Buffer.alloc(
            multipartThreshold,
            "000000146674797069736f6d",
            "hex",
          ),
        });
        response.end(
          "<CompleteMultipartUploadResult><ETag>assembled</ETag></CompleteMultipartUploadResult>",
        );
      } else {
        response.writeHead(204).end();
      }
      return;
    }
    if (request.method === "PUT") {
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk);
      objects.set(path, {
        bytes: Buffer.concat(chunks),
        type: String(request.headers["content-type"] ?? ""),
      });
      response.writeHead(200).end();
      return;
    }
    if (request.method === "DELETE") {
      objects.delete(path);
      deleted.push(path);
      response.writeHead(204).end();
      return;
    }
    if (assembled && headForbidden && request.method === "HEAD") {
      response.writeHead(403).end();
      return;
    }
    const object = objects.get(path);
    if (!object) {
      response.writeHead(404).end();
      return;
    }
    const range = /^bytes=(\d+)-(\d*)$/.exec(request.headers.range ?? "");
    const bytes = range
      ? object.bytes.subarray(
          Number(range[1]),
          range[2] ? Number(range[2]) + 1 : undefined,
        )
      : object.bytes;
    if (range)
      response.setHeader(
        "Content-Range",
        `bytes ${range[1]}-${Number(range[1]) + bytes.length - 1}/${object.bytes.length}`,
      );
    response
      .writeHead(range ? 206 : 200, {
        "Content-Length": bytes.length,
        "Content-Type": object.type,
      })
      .end(request.method === "HEAD" ? undefined : bytes);
  });

  beforeAll(async () => {
    if (!databaseUrl || !master || !authSecret || !setupToken)
      throw new Error("Missing isolated test environment");
    process.env.DATABASE_URL = databaseUrl;
    process.env.BETTER_AUTH_URL = webOrigin;
    process.env.SETUP_TOKEN = setupToken;
    process.env.ENCRYPTION_MASTER_KEY = master;
    process.env.BETTER_AUTH_SECRET = authSecret;
    process.env.REDIS_CORE_URL = redisCore ?? "";
    process.env.REDIS_CACHE_URL = redisCache ?? "";
    process.env.REDIS_KEY_PREFIX = "tikhub_it_media";
    process.env.API_DISABLE_BACKGROUND_JOBS = "true";
    delete process.env.TRUST_CADDY_CLIENT_IP;
    delete process.env.CADDY_ADMIN_URL;
    delete process.env.SETUP_TOKEN_FILE;

    endpoint.listen(0, "127.0.0.1");
    await once(endpoint, "listening");
    const address = endpoint.address();
    if (!address || typeof address === "string")
      throw new Error("Missing S3 fixture");

    app = await NestFactory.create(AppModule, { bodyParser: false });
    app.setGlobalPrefix("api");
    app.use(securityHeadersMiddleware);
    app.use(express.raw({ type: "*/*", limit: "1mb" }));
    await app.listen(0, "127.0.0.1");
    const apiAddress = app.getHttpServer().address();
    if (!apiAddress || typeof apiAddress === "string")
      throw new Error("API test port unavailable");
    apiOrigin = `http://127.0.0.1:${apiAddress.port}`;
    db = createDb(databaseUrl);
    await cleanup();

    suffix = randomUUID().slice(0, 8);
    const setup = await api("/api/setup/admin", {
      method: "POST",
      headers: { "x-setup-token": setupToken },
      body: {
        name: `Admin ${suffix}`,
        email: `admin-${suffix}@example.test`,
        password,
        confirmPassword: password,
      },
    });
    expect(setup.status, await setup.clone().text()).toBe(201);
    const adminCookie = sessionCookie(setup);
    const [adminUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, `admin-${suffix}@example.test`));
    admin = { id: adminUser.id, email: adminUser.email, cookie: adminCookie };

    async function signUp(name: string, email: string) {
      const response = await api("/api/auth/sign-up/email", {
        method: "POST",
        body: { ...consent, name, email, password },
      });
      expect(response.status, await response.clone().text()).toBe(201);
      const login = await api("/api/auth/sign-in/email", {
        method: "POST",
        body: { email, password },
      });
      expect(login.status, await login.clone().text()).toBe(200);
      const cookie = sessionCookie(login);
      const [user] = await db
        .select()
        .from(users)
        .where(eq(users.email, email));
      return { id: user.id, email, cookie };
    }

    owner = await signUp(`Owner ${suffix}`, `owner-${suffix}@example.test`);
    other = await signUp(`Other ${suffix}`, `other-${suffix}@example.test`);
    pending = await signUp(
      `Pending ${suffix}`,
      `pending-${suffix}@example.test`,
    );
    await db
      .update(users)
      .set({ policiesAcceptedAt: null })
      .where(eq(users.id, pending.id));
    limited = await signUp(
      `Limited ${suffix}`,
      `limited-${suffix}@example.test`,
    );
    limitedTierId = randomUUID();
    await db.insert(quotaTiers).values({
      id: limitedTierId,
      name: `Limited ${suffix}`,
      isDefault: false,
      maxAccounts: 2,
      maxDailyPublishes: 5,
      maxStorageBytes: 120n,
      maxFileSizeBytes: 40n,
    });
    await db
      .update(users)
      .set({ tierId: limitedTierId })
      .where(eq(users.id, limited.id));

    nodeId = `node-${suffix}`;
    await db.insert(storageNodes).values({
      id: nodeId,
      name: nodeId,
      ...r2Fixture(`http://127.0.0.1:${address.port}`, "test"),
      accessKeyEncrypted: encryptSecret("fixture", master),
      secretKeyEncrypted: encryptSecret("fixture-secret", master),
      capacityLimitBytes: 10n ** 12n,
    });
  });

  beforeEach(async () => {
    objects.clear();
    deleted.length = 0;
    parts.clear();
    assembled = false;
    headForbidden = false;
    await db.delete(jobs);
    await db.delete(publishRecords);
    await db.delete(mediaFileTags);
    await db.delete(mediaFiles);
    await db.delete(mediaFolders);
    await db.delete(mediaTags);
    await db.delete(r2UploadHolds);
    await db.delete(r2Budgets);
    await db.delete(adminAuditLogs);
    await db.delete(webErrors);
    await db.delete(adminMetricEvents);
    await db.delete(storageNodes).where(ne(storageNodes.id, nodeId));
    await db
      .update(storageNodes)
      .set({
        status: "active",
        capacityLimitBytes: 10n ** 12n,
        usedBytes: 0n,
        lastSelectedAt: null,
        classA: 0,
        classB: 0,
        objectBytes: 0n,
        sampleAt: new Date(),
        operationsAt: new Date(),
        periodStart: new Date(Date.now() - 60_000),
        periodEnd: new Date(Date.now() + 86_400_000),
        configVersion: 1,
        syncError: null,
        nextSyncAt: new Date(Date.now() + 300_000),
      })
      .where(eq(storageNodes.id, nodeId));
  });

  async function cleanup() {
    if (!db) return;
    await db.delete(adminAuditLogs);
    await db.delete(jobs);
    await db.delete(publishRecords);
    await db.delete(mediaFileTags);
    await db.delete(mediaFiles);
    await db.delete(mediaFolders);
    await db.delete(mediaTags);
    await db.delete(r2UploadHolds);
    await db.delete(r2Budgets);
    await db.delete(socialAccounts);
    await db.delete(users);
    await db.delete(storageNodes);
    await db.delete(quotaTiers).where(eq(quotaTiers.isDefault, false));
    await db.delete(webErrors);
    await db.delete(adminMetricEvents);
  }

  afterAll(async () => {
    await app?.close();
    endpoint.close();
    if (db) {
      await cleanup();
      await db.$client.end();
    }
    vi.unstubAllEnvs();
  });

  async function readyMedia(
    userId: string,
    overrides: Partial<typeof mediaFiles.$inferInsert> = {},
  ) {
    const id = randomUUID();
    await db.insert(mediaFiles).values({
      id,
      userId,
      storageNodeId: nodeId,
      objectKey: `objects/${id}.mp4`,
      originalFilename: "fixture.mp4",
      mimeType: "video/mp4",
      sizeBytes: 10n,
      status: state.ready,
      ...overrides,
    });
    return id;
  }

  async function uploadsToday(node: string) {
    const { from, to } = insightWindow({}, 1, true);
    const {
      rows: [row],
    } = await db.execute<{
      first: string | null;
      videos: number;
      bytes: string;
    }>(sql`
      select (least(
        (select min(occurred_at) from admin_metric_events where metric = 'video_upload'),
        (select occurred_at from admin_metric_events where metric = 'upload_coverage' and event_key = 'start')
      ) at time zone 'UTC')::date::text as first,
        count(*)::int as videos, coalesce(sum(value),0)::text as bytes
      from admin_metric_events
      where metric = 'video_upload'
        and occurred_at >= ${new Date(from).toISOString()}::timestamptz
        and occurred_at < ${new Date(to).toISOString()}::timestamptz
        and dimension_key = ${node}
    `);
    return row.first && row.first <= from
      ? {
          videos: row.videos,
          bytes: Number(row.bytes),
          partial: row.first === from,
        }
      : null;
  }

  it("serves the legacy contract envelope, headers and auth checks", async () => {
    const unauth = await api("/api/media");
    await expectError(
      unauth,
      401,
      ERROR_CODES.UNAUTHORIZED,
      "A session is required",
    );
    expect(unauth.headers.get("x-frame-options")).toBe("DENY");
    expect(unauth.headers.get("x-content-type-options")).toBe("nosniff");
    expect(unauth.headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(unauth.headers.get("content-security-policy")).toBe(
      "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
    );
    await expectError(
      await api("/api/media", { cookie: pending.cookie }),
      403,
      ERROR_CODES.POLICY_CONSENT_REQUIRED,
      "Review the current policies",
    );
    await expectError(
      await api("/api/media/presign", {
        method: "POST",
        cookie: owner.cookie,
        origin: null,
        headers: { "sec-fetch-site": "cross-site" },
        body: {
          originalFilename: "a.mp4",
          mimeType: "video/mp4",
          sizeBytes: 10,
        },
      }),
      403,
      ERROR_CODES.FORBIDDEN,
      "Request origin is not allowed",
    );
    await expectError(
      await api("/api/media/presign", {
        method: "POST",
        cookie: owner.cookie,
        origin: "https://evil.test",
        body: {
          originalFilename: "a.mp4",
          mimeType: "video/mp4",
          sizeBytes: 10,
        },
      }),
      403,
      ERROR_CODES.FORBIDDEN,
      "Request origin is not allowed",
    );
    for (const query of [
      "scope=all",
      `ownerId=${owner.id}`,
      `userId=${owner.id}`,
    ])
      await expectError(
        await api(`/api/media?${query}`, { cookie: owner.cookie }),
        403,
        ERROR_CODES.FORBIDDEN,
        "Administrator access required",
      );
    for (const body of [
      {
        userId: owner.id,
        originalFilename: "a.mp4",
        mimeType: "video/mp4",
        sizeBytes: 10,
      },
      {
        scope: "all",
        originalFilename: "a.mp4",
        mimeType: "video/mp4",
        sizeBytes: 10,
      },
    ])
      await expectError(
        await api("/api/media/presign", {
          method: "POST",
          cookie: owner.cookie,
          body,
        }),
        403,
        ERROR_CODES.FORBIDDEN,
        "Use the resource owner",
      );
    await expectError(
      await api(`/api/media/${randomUUID()}/thumbnail`, {
        method: "PUT",
        cookie: owner.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource not found",
    );
    await expectError(
      await api("/api/media?page=0", { cookie: owner.cookie }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid request parameters",
    );
    const invalidJson = await api("/api/media/presign", {
      method: "POST",
      cookie: owner.cookie,
      headers: { "content-type": "application/json" },
      body: undefined,
    });
    expect(invalidJson.status).toBe(400);
    expect((await invalidJson.json()).error).toMatchObject({
      code: ERROR_CODES.VALIDATION_ERROR,
      message: "Invalid form submission",
      details: {
        fieldErrors: expect.any(Object),
        formErrors: expect.any(Array),
      },
    });
    await expectError(
      await api("/api/media/presign", {
        method: "POST",
        cookie: owner.cookie,
        body: {
          originalFilename: "a.mp4",
          mimeType: "video/mp4",
          sizeBytes: 0,
        },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    const adminList = await expectOk(
      await api(`/api/media?ownerId=${owner.id}`, { cookie: admin.cookie }),
    );
    expect(adminList).toMatchObject({
      items: [],
      pagination: { total: 0, page: 1, pageSize: 20, totalPages: 0 },
    });
    await expectOk(await api("/api/media?scope=all", { cookie: admin.cookie }));
  });

  it("lists, filters, searches and scopes media with owner metadata", async () => {
    const id = await readyMedia(owner.id, {
      originalFilename: "literal_%_name.mp4",
      durationSeconds: 2.125,
      width: 720,
      height: 1280,
      thumbnailKey: "thumb-key",
      thumbnailSizeBytes: 5n,
    });
    const older = await readyMedia(owner.id, {
      originalFilename: "older.mp4",
      createdAt: new Date(Date.now() - 86_400_000),
    });
    const foreign = await readyMedia(other.id, {
      originalFilename: "foreign.mp4",
    });
    const folder = await expectOk(
      await api("/api/media/folders", {
        method: "POST",
        cookie: owner.cookie,
        body: { name: "Library" },
      }),
      201,
    );
    const tag = await expectOk(
      await api("/api/media/tags", {
        method: "POST",
        cookie: owner.cookie,
        body: { name: "Shorts" },
      }),
      201,
    );
    await expectOk(
      await api(`/api/media/${id}/organization`, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { folderId: folder.id, tagIds: [tag.id] },
      }),
    );
    const account = randomUUID();
    await db.insert(socialAccounts).values({
      id: account,
      userId: owner.id,
      platform: platformSchema.enum.youtube,
      platformAccountId: account,
      username: "test",
      displayName: "Test",
      accessTokenEncrypted: "fixture",
    });
    const post = randomUUID();
    const scheduledAt = new Date(Date.now() + 3_600_000);
    await db.insert(publishRecords).values({
      id: post,
      userId: owner.id,
      socialAccountId: account,
      mediaFileId: id,
      platform: platformSchema.enum.youtube,
      status: publishState.queued,
      scheduledAt,
      quotaDate: scheduledAt.toISOString().slice(0, 10),
    });
    await db.insert(jobs).values({
      id: randomUUID(),
      dedupeKey: `publish:${post}`,
      type: "publish_video",
      status: "queued",
      payload: { userId: owner.id },
      runAt: new Date(Date.now() + 3_600_000),
    });
    const publishedAt = new Date(Date.now() - 3_600_000);
    await db.insert(publishRecords).values({
      id: randomUUID(),
      userId: owner.id,
      socialAccountId: account,
      mediaFileId: id,
      platform: platformSchema.enum.youtube,
      status: publishState.published,
      scheduledAt: publishedAt,
      quotaDate: publishedAt.toISOString().slice(0, 10),
    });
    const listSchema = paginatedDataSchema(mediaListItemSchema);
    const all = listSchema.parse(
      await expectOk(await api("/api/media", { cookie: owner.cookie })),
    );
    expect(all.items.map((file) => file.id)).toEqual([id, older]);
    const search = listSchema.parse(
      await expectOk(
        await api("/api/media?search=%25&status=ready", {
          cookie: owner.cookie,
        }),
      ),
    );
    expect(search.items).toMatchObject([
      {
        id,
        durationSeconds: 2.125,
        width: 720,
        height: 1280,
        hasThumbnail: true,
        publishedCount: 1,
        publishedPlatforms: [platformSchema.enum.youtube],
        tagIds: [tag.id],
        folderId: folder.id,
        scheduledJobs: [
          {
            id: post,
            version: 1,
            scheduleTimeZone: null,
            status: publishState.queued,
            targetAccounts: [
              {
                id: account,
                displayName: "Test",
                platform: platformSchema.enum.youtube,
              },
            ],
          },
        ],
      },
    ]);
    expect(
      (
        await expectOk(
          await api(`/api/media?folderId=${folder.id}&tagId=${tag.id}`, {
            cookie: owner.cookie,
          }),
        )
      ).items.map((file: { id: string }) => file.id),
    ).toEqual([id]);
    expect(
      (
        await expectOk(
          await api("/api/media?quick=published", { cookie: owner.cookie }),
        )
      ).items.map((file: { id: string }) => file.id),
    ).toEqual([id]);
    expect(
      (
        await expectOk(
          await api("/api/media?folderId=root", { cookie: owner.cookie }),
        )
      ).items.map((file: { id: string }) => file.id),
    ).toEqual([older]);
    expect(
      (
        await expectOk(
          await api("/api/media?sort=oldest", { cookie: owner.cookie }),
        )
      ).items.map((file: { id: string }) => file.id),
    ).toEqual([older, id]);
    expect(
      (
        await expectOk(
          await api("/api/media?status=pending_upload", {
            cookie: owner.cookie,
          }),
        )
      ).items,
    ).toEqual([]);
    await expectError(
      await api(`/api/media/${foreign}`, { cookie: owner.cookie }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Video file was not found",
    );
    const adminView = await expectOk(
      await api(`/api/media/${foreign}`, { cookie: admin.cookie }),
    );
    expect(adminView).toMatchObject({ id: foreign, owner: { id: other.id } });
    const adminList = listSchema.parse(
      await expectOk(
        await api(`/api/media?ownerId=${other.id}`, { cookie: admin.cookie }),
      ),
    );
    expect(adminList.items).toMatchObject([
      { id: foreign, owner: { id: other.id } },
    ]);
    const inspection = inspectionSchema.parse(
      await expectOk(
        await api(`/api/media/${id}/inspection`, { cookie: owner.cookie }),
      ),
    );
    expect(inspection).toEqual({ status: null, hasCover: true });
    expect(
      inspectionSchema.parse(
        await expectOk(
          await api(`/api/media/${older}/inspection`, { cookie: owner.cookie }),
        ),
      ),
    ).toEqual({ status: null, hasCover: false });
    await expectError(
      await api(`/api/media/${randomUUID()}/inspection`, {
        cookie: owner.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Video not found",
    );
    await expectOk(
      await api(`/api/media/${foreign}/inspection`, { cookie: admin.cookie }),
    );
  });

  it("manages folders and tags with 201 creation, pagination, rename and delete", async () => {
    const pageSchema = mediaCollectionsPageSchema;
    expect(
      pageSchema.parse(
        await expectOk(
          await api("/api/media/folders", { cookie: owner.cookie }),
        ),
      ).items,
    ).toEqual([]);
    const folder = mediaCollectionSchema.parse(
      await expectOk(
        await api("/api/media/folders", {
          method: "POST",
          cookie: owner.cookie,
          body: { name: "Library" },
        }),
        201,
      ),
    );
    expect(folder).toMatchObject({ name: "Library", mediaCount: 0 });
    await expectError(
      await api("/api/media/folders", {
        method: "POST",
        cookie: owner.cookie,
        body: { name: "library" },
      }),
      409,
      ERROR_CODES.NAME_ALREADY_EXISTS,
      "Name already exists",
    );
    await expectError(
      await api("/api/media/folders", {
        method: "POST",
        cookie: owner.cookie,
        body: { name: " " },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    expect(
      mediaCollectionSchema.parse(
        await expectOk(
          await api(`/api/media/folders/${folder.id}`, {
            cookie: owner.cookie,
          }),
        ),
      ),
    ).toEqual(folder);
    await expectError(
      await api(`/api/media/folders/${folder.id}`, {
        cookie: other.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    const renamed = mediaCollectionSchema.parse(
      await expectOk(
        await api(`/api/media/folders/${folder.id}`, {
          method: "PATCH",
          cookie: owner.cookie,
          body: { name: "Renamed" },
        }),
      ),
    );
    expect(renamed.name).toBe("Renamed");
    await expectOk(
      await api("/api/media/folders", {
        method: "POST",
        cookie: owner.cookie,
        body: { name: "Second" },
      }),
      201,
    );
    await expectError(
      await api(`/api/media/folders/${folder.id}`, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { name: "second" },
      }),
      409,
      ERROR_CODES.NAME_ALREADY_EXISTS,
    );
    const page = pageSchema.parse(
      await expectOk(
        await api("/api/media/folders?page=1&pageSize=1", {
          cookie: owner.cookie,
        }),
      ),
    );
    expect(page.items).toHaveLength(1);
    expect(page.pagination).toMatchObject({
      total: 2,
      page: 1,
      pageSize: 1,
      totalPages: 2,
    });
    expect(
      deletedResourceSchema.parse(
        await expectOk(
          await api(`/api/media/folders/${folder.id}`, {
            method: "DELETE",
            cookie: owner.cookie,
          }),
        ),
      ),
    ).toEqual({ deletedId: folder.id });
    await expectError(
      await api(`/api/media/folders/${folder.id}`, {
        method: "DELETE",
        cookie: owner.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
    );
    const tag = mediaCollectionSchema.parse(
      await expectOk(
        await api("/api/media/tags", {
          method: "POST",
          cookie: owner.cookie,
          body: { name: "Shorts" },
        }),
        201,
      ),
    );
    expect(tag).toMatchObject({ name: "Shorts", mediaCount: 0 });
    await expectError(
      await api("/api/media/tags", {
        method: "POST",
        cookie: owner.cookie,
        body: { name: "SHORTS" },
      }),
      409,
      ERROR_CODES.NAME_ALREADY_EXISTS,
    );
    expect(
      mediaCollectionSchema.parse(
        await expectOk(
          await api(`/api/media/tags/${tag.id}`, { cookie: owner.cookie }),
        ),
      ),
    ).toEqual(tag);
    await expectError(
      await api(`/api/media/tags/${tag.id}`, { cookie: other.cookie }),
      404,
      ERROR_CODES.NOT_FOUND,
    );
    expect(
      mediaCollectionSchema.parse(
        await expectOk(
          await api(`/api/media/tags/${tag.id}`, {
            method: "PATCH",
            cookie: owner.cookie,
            body: { name: "Clips" },
          }),
        ),
      ).name,
    ).toBe("Clips");
    expect(
      pageSchema.parse(
        await expectOk(await api("/api/media/tags", { cookie: owner.cookie })),
      ).items,
    ).toHaveLength(1);
    expect(
      deletedResourceSchema.parse(
        await expectOk(
          await api(`/api/media/tags/${tag.id}`, {
            method: "DELETE",
            cookie: owner.cookie,
          }),
        ),
      ),
    ).toEqual({ deletedId: tag.id });
    await expectError(
      await api("/api/media/tags?page=0", { cookie: owner.cookie }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid request parameters",
    );
  });

  it("reserves direct PUT uploads, retries signatures, verifies and completes media", async () => {
    const input = {
      originalFilename: "file.mp4",
      mimeType: "video/mp4",
      sizeBytes: 30,
      durationSeconds: 1.125,
      width: 1920,
      height: 1080,
    } as const;
    const valid = Buffer.alloc(
      input.sizeBytes,
      "000000146674797069736f6d0000000069736f6d",
      "hex",
    );
    const reserved = mediaReservationSchema.parse(
      await expectOk(
        await api("/api/media/presign", {
          method: "POST",
          cookie: owner.cookie,
          body: input,
        }),
      ),
    );
    expect(reserved.uploadUrl).toBeDefined();
    expect(reserved.thumbnailUpload).toBeUndefined();
    const video = new URL(reserved.uploadUrl ?? "");
    expect(video.searchParams.get("X-Amz-SignedHeaders")).toContain(
      "content-length;content-type;host;if-none-match",
    );
    const key = eq(mediaFiles.id, reserved.mediaFileId);
    const [row] = await db.select().from(mediaFiles).where(key);
    expect(row).toMatchObject({
      status: state.pending_upload,
      userId: owner.id,
      sizeBytes: 30n,
      metadataStatus: "pending",
    });
    expect(row.expiresAt?.getTime()).toBeGreaterThan(Date.now() + 1_100_000);
    const [hold] = await db
      .select()
      .from(r2UploadHolds)
      .where(eq(r2UploadHolds.fileId, reserved.mediaFileId));
    expect(hold).toMatchObject({ remainingA: 0, remainingB: 2 });
    const originalExpiry = row.expiresAt;
    const retry = putSignatureSchema.parse(
      await expectOk(
        await api(`/api/media/${reserved.mediaFileId}/retry-upload`, {
          method: "POST",
          cookie: owner.cookie,
          body: { thumbnail: false },
        }),
      ),
    );
    expect(new URL(retry.url).pathname).toBe(video.pathname);
    expect(
      new URL(retry.url).searchParams.get("X-Amz-SignedHeaders"),
    ).toContain("if-none-match");
    expect(
      (await db.select().from(mediaFiles).where(key))[0].expiresAt,
    ).toEqual(originalExpiry);
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/retry-upload`, {
        method: "POST",
        cookie: owner.cookie,
        body: { thumbnail: true },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Uploaded object does not match the reservation",
    );
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/retry-upload`, {
        method: "POST",
        cookie: owner.cookie,
        body: { thumbnail: false, objectKey: "foreign" },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/retry-upload`, {
        method: "POST",
        cookie: other.cookie,
        body: { thumbnail: false },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Video file was not found",
    );
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/presign-download`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      400,
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "Video is not ready for preview",
    );
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/complete`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Uploaded object does not match the reservation",
    );
    objects.set(video.pathname, {
      bytes: Buffer.alloc(input.sizeBytes),
      type: input.mimeType,
    });
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/complete`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      400,
      ERROR_CODES.VIDEO_CONTAINER_INVALID,
      "Unsupported or mismatched video container",
    );
    expect(
      (
        await db.select().from(storageNodes).where(eq(storageNodes.id, nodeId))
      )[0].usedBytes,
    ).toBe(0n);
    objects.set(video.pathname, { bytes: valid, type: input.mimeType });
    const completed = mediaFileSchema.parse(
      await expectOk(
        await api(`/api/media/${reserved.mediaFileId}/complete`, {
          method: "POST",
          cookie: owner.cookie,
        }),
      ),
    );
    expect(completed).toMatchObject({
      id: reserved.mediaFileId,
      status: state.ready,
      metadataStatus: mediaMetadataStatusSchema.enum.ready,
      durationSeconds: 1.125,
      width: 1920,
      height: 1080,
      sizeBytes: input.sizeBytes,
      userId: owner.id,
    });
    expect(
      (
        await db.select().from(storageNodes).where(eq(storageNodes.id, nodeId))
      )[0].usedBytes,
    ).toBe(30n);
    expect(
      await db
        .select()
        .from(r2UploadHolds)
        .where(eq(r2UploadHolds.fileId, reserved.mediaFileId)),
    ).toEqual([]);
    const inspectJobs = await db
      .select()
      .from(jobs)
      .where(eq(jobs.dedupeKey, `inspect:${reserved.mediaFileId}`));
    expect(inspectJobs).toMatchObject([
      { type: "inspect_media", status: "queued" },
    ]);
    const metrics = await db
      .select()
      .from(adminMetricEvents)
      .where(eq(adminMetricEvents.metric, "video_upload"));
    expect(metrics).toMatchObject([
      { eventKey: reserved.mediaFileId, dimensionKey: nodeId, value: 30n },
    ]);
    expect(
      mediaFileSchema.parse(
        await expectOk(
          await api(`/api/media/${reserved.mediaFileId}/complete`, {
            method: "POST",
            cookie: owner.cookie,
          }),
        ),
      ),
    ).toEqual(completed);
    expect(
      await db
        .select()
        .from(jobs)
        .where(eq(jobs.dedupeKey, `inspect:${reserved.mediaFileId}`)),
    ).toHaveLength(1);
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/retry-upload`, {
        method: "POST",
        cookie: owner.cookie,
        body: { thumbnail: false },
      }),
      400,
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "Inactive direct upload",
    );
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/cancel`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      400,
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "Upload is no longer pending",
    );
    const preview = mediaPreviewSchema.parse(
      await expectOk(
        await api(`/api/media/${reserved.mediaFileId}/presign-download`, {
          method: "POST",
          cookie: owner.cookie,
        }),
      ),
    );
    expect(preview.expiresIn).toBe(300);
    const downloaded = await fetch(preview.url);
    expect(downloaded.status).toBe(200);
    expect(Buffer.from(await downloaded.arrayBuffer())).toEqual(valid);
    const attachment = mediaPreviewSchema.parse(
      await expectOk(
        await api(
          `/api/media/${reserved.mediaFileId}/presign-download?attachment=true`,
          { method: "POST", cookie: owner.cookie },
        ),
      ),
    );
    expect(
      new URL(attachment.url).searchParams.get("response-content-disposition"),
    ).toContain("attachment");
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/presign-download`, {
        method: "POST",
        cookie: other.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Video file was not found",
    );
    await expectOk(
      await api(`/api/media/${reserved.mediaFileId}/presign-download`, {
        method: "POST",
        cookie: admin.cookie,
      }),
    );
    const account = randomUUID();
    await db.insert(socialAccounts).values({
      id: account,
      userId: owner.id,
      platform: platformSchema.enum.youtube,
      platformAccountId: account,
      username: "test",
      displayName: "Test",
      accessTokenEncrypted: "fixture",
    });
    const post = randomUUID();
    const blockedAt = new Date(Date.now() + 3_600_000);
    await db.insert(publishRecords).values({
      id: post,
      userId: owner.id,
      socialAccountId: account,
      mediaFileId: reserved.mediaFileId,
      platform: platformSchema.enum.youtube,
      status: publishState.queued,
      scheduledAt: blockedAt,
      quotaDate: blockedAt.toISOString().slice(0, 10),
    });
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}`, {
        method: "DELETE",
        cookie: owner.cookie,
      }),
      409,
      ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
      "Cancel the publication or wait for it to finish before deleting this video",
    );
    await db
      .update(publishRecords)
      .set({ status: publishState.cancelled })
      .where(eq(publishRecords.id, post));
    expect(
      await expectOk(
        await api(`/api/media/${reserved.mediaFileId}`, {
          method: "DELETE",
          cookie: owner.cookie,
        }),
        202,
      ),
    ).toBeNull();
    expect((await db.select().from(mediaFiles).where(key))[0].status).toBe(
      state.deleting,
    );
    expect(
      await db
        .select()
        .from(jobs)
        .where(eq(jobs.dedupeKey, `cleanup:${reserved.mediaFileId}`)),
    ).toMatchObject([{ type: "cleanup_object", status: "queued" }]);
    await expectOk(
      await api(`/api/media/${reserved.mediaFileId}`, {
        method: "DELETE",
        cookie: owner.cookie,
      }),
      202,
    );
    await db.transaction((tx) => finishMediaCleanup(tx, reserved.mediaFileId));
    expect(
      (
        await db.select().from(storageNodes).where(eq(storageNodes.id, nodeId))
      )[0].usedBytes,
    ).toBe(0n);
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}`, {
        cookie: owner.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Video file was not found",
    );
    const bulk = bulkMediaResultSchema.parse(
      await expectOk(
        await api("/api/media/bulk/delete", {
          method: "POST",
          cookie: owner.cookie,
          body: { mediaFileIds: [reserved.mediaFileId], confirmed: true },
        }),
      ),
    );
    expect(bulk.results).toEqual([
      { id: reserved.mediaFileId, cleanupStatus: state.deleted },
    ]);
    const pending = mediaReservationSchema.parse(
      await expectOk(
        await api("/api/media/presign", {
          method: "POST",
          cookie: owner.cookie,
          body: input,
        }),
      ),
    );
    await expectOk(
      await api(`/api/media/${pending.mediaFileId}/cancel`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      202,
    );
    expect(
      (
        await db
          .select()
          .from(mediaFiles)
          .where(eq(mediaFiles.id, pending.mediaFileId))
      )[0].status,
    ).toBe(state.deleting);
    await expectError(
      await api(`/api/media/${pending.mediaFileId}/cancel`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      400,
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "Upload is no longer pending",
    );
  });

  it("enforces file size, storage quota and node capacity limits", async () => {
    const base = {
      originalFilename: "file.mp4",
      mimeType: "video/mp4",
      sizeBytes: 40,
    } as const;
    await expectError(
      await api("/api/media/presign", {
        method: "POST",
        cookie: limited.cookie,
        body: { ...base, sizeBytes: 41 },
      }),
      413,
      ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED,
      "Video exceeds the single-file limit",
    );
    for (let i = 0; i < 3; i++)
      await expectOk(
        await api("/api/media/presign", {
          method: "POST",
          cookie: limited.cookie,
          body: base,
        }),
      );
    await expectError(
      await api("/api/media/presign", {
        method: "POST",
        cookie: limited.cookie,
        body: base,
      }),
      409,
      ERROR_CODES.STORAGE_QUOTA_EXCEEDED,
      "Video exceeds the storage limit",
    );
    await db
      .update(storageNodes)
      .set({ capacityLimitBytes: 10n })
      .where(eq(storageNodes.id, nodeId));
    await expectError(
      await api("/api/media/presign", {
        method: "POST",
        cookie: owner.cookie,
        body: { ...base, sizeBytes: 30 },
      }),
      503,
      ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
      "All storage nodes lack space or are unavailable",
    );
    await db
      .update(storageNodes)
      .set({ status: "disabled" })
      .where(eq(storageNodes.id, nodeId));
    await expectError(
      await api("/api/media/presign", {
        method: "POST",
        cookie: owner.cookie,
        body: { ...base, sizeBytes: 30 },
      }),
      503,
      ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
      "No storage node is available",
    );
  });

  it("reserves thumbnails, verifies both objects and signs thumbnail batches", async () => {
    const input = {
      originalFilename: "file.mp4",
      mimeType: "video/mp4",
      sizeBytes: 30,
      durationSeconds: 1.125,
      width: 1920,
      height: 1080,
      thumbnail: {
        mimeType: "image/jpeg",
        width: 2,
        height: 1,
        sizeBytes: jpeg.length,
      },
    } as const;
    const reserved = mediaReservationSchema.parse(
      await expectOk(
        await api("/api/media/presign", {
          method: "POST",
          cookie: owner.cookie,
          body: input,
        }),
      ),
    );
    expect(reserved.thumbnailUpload).toBeDefined();
    const video = new URL(reserved.uploadUrl ?? "");
    const cover = new URL(reserved.thumbnailUpload?.url ?? "");
    expect(reserved.thumbnailUpload?.headers).toEqual({
      "Content-Type": "image/jpeg",
      "If-None-Match": "*",
    });
    expect(reserved.thumbnailUpload?.expiresIn).toBe(900);
    expect(cover.searchParams.get("X-Amz-SignedHeaders")).toContain(
      "content-length;content-type;host;if-none-match",
    );
    const key = eq(mediaFiles.id, reserved.mediaFileId);
    const [row] = await db.select().from(mediaFiles).where(key);
    expect(row.thumbnailKey).toBe(`${row.objectKey}.cover-2x1.jpg`);
    expect(row.thumbnailSizeBytes).toBe(BigInt(jpeg.length));
    const original = row.expiresAt;
    await db
      .update(mediaFiles)
      .set({ expiresAt: new Date(Date.now() + 340_000) })
      .where(key);
    const resigned = putSignatureSchema.parse(
      await expectOk(
        await api(`/api/media/${reserved.mediaFileId}/retry-upload`, {
          method: "POST",
          cookie: owner.cookie,
          body: { thumbnail: true },
        }),
      ),
    );
    expect(new URL(resigned.url).pathname).toBe(cover.pathname);
    expect(
      Number(new URL(resigned.url).searchParams.get("X-Amz-Expires")),
    ).toBeLessThanOrEqual(40);
    await db
      .update(mediaFiles)
      .set({ expiresAt: new Date(Date.now() + 299_000) })
      .where(key);
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/retry-upload`, {
        method: "POST",
        cookie: owner.cookie,
        body: { thumbnail: false },
      }),
      400,
      ERROR_CODES.UPLOAD_REJECTED,
      "Upload link expired",
    );
    await db.update(mediaFiles).set({ expiresAt: original }).where(key);
    const next = putSignatureSchema.parse(
      await expectOk(
        await api(`/api/media/${reserved.mediaFileId}/retry-upload`, {
          method: "POST",
          cookie: owner.cookie,
          body: { thumbnail: false },
        }),
      ),
    );
    expect(new URL(next.url).pathname).toBe(video.pathname);
    expect(
      (await db.select().from(mediaFiles).where(key))[0].expiresAt,
    ).toEqual(original);
    objects.set(video.pathname, {
      bytes: Buffer.alloc(
        input.sizeBytes,
        "000000146674797069736f6d0000000069736f6d",
        "hex",
      ),
      type: input.mimeType,
    });
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/complete`, {
        method: "POST",
        cookie: other.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Upload not found",
    );
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/complete`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Uploaded object does not match the reservation",
    );
    objects.set(cover.pathname, {
      bytes: Buffer.alloc(jpeg.length),
      type: "image/jpeg",
    });
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/complete`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Uploaded object does not match the reservation",
    );
    objects.set(cover.pathname, {
      bytes: Buffer.alloc(thumbnailMaxBytes + 1),
      type: "image/jpeg",
    });
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/complete`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Uploaded object does not match the reservation",
    );
    expect(
      (
        await db.select().from(storageNodes).where(eq(storageNodes.id, nodeId))
      )[0].usedBytes,
    ).toBe(0n);
    objects.set(cover.pathname, { bytes: jpeg, type: "image/jpeg" });
    expect(
      thumbnailResponseSchema.parse(
        await expectOk(
          await api("/api/media/thumbnails", {
            method: "POST",
            cookie: owner.cookie,
            body: { mediaFileIds: [reserved.mediaFileId] },
          }),
        ),
      ).items,
    ).toEqual([]);
    expect(await uploadsToday(nodeId)).toBeNull();
    const [first, duplicate] = await Promise.all([
      api(`/api/media/${reserved.mediaFileId}/complete`, {
        method: "POST",
        cookie: owner.cookie,
      }).then((response) => expectOk(response)),
      api(`/api/media/${reserved.mediaFileId}/complete`, {
        method: "POST",
        cookie: owner.cookie,
      }).then((response) => expectOk(response)),
    ]);
    expect(duplicate).toEqual(first);
    expect(first).toMatchObject({
      status: state.ready,
      metadataStatus: mediaMetadataStatusSchema.enum.ready,
      durationSeconds: 1.125,
      width: 1920,
      height: 1080,
      thumbnailSizeBytes: jpeg.length,
    });
    expect(await uploadsToday(nodeId)).toEqual({
      videos: 1,
      bytes: input.sizeBytes,
      partial: true,
    });
    const signed = thumbnailResponseSchema.parse(
      await expectOk(
        await api("/api/media/thumbnails", {
          method: "POST",
          cookie: owner.cookie,
          body: { mediaFileIds: ["missing", reserved.mediaFileId] },
        }),
      ),
    );
    expect(signed.expiresIn).toBe(300);
    expect(signed.items).toHaveLength(1);
    expect(signed.items[0].id).toBe(reserved.mediaFileId);
    expect(new URL(signed.items[0].url).pathname).toBe(cover.pathname);
    expect((await fetch(signed.items[0].url)).status).toBe(200);
    expect(
      thumbnailResponseSchema.parse(
        await expectOk(
          await api("/api/media/thumbnails", {
            method: "POST",
            cookie: other.cookie,
            body: { mediaFileIds: [reserved.mediaFileId] },
          }),
        ),
      ).items,
    ).toEqual([]);
    expect(
      thumbnailResponseSchema.parse(
        await expectOk(
          await api("/api/media/thumbnails", {
            method: "POST",
            cookie: admin.cookie,
            body: { mediaFileIds: [reserved.mediaFileId] },
          }),
        ),
      ).items,
    ).toHaveLength(1);
    await expectError(
      await api("/api/media/thumbnails", {
        method: "POST",
        cookie: owner.cookie,
        body: { mediaFileIds: Array.from({ length: 25 }, () => randomUUID()) },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    await expectError(
      await api("/api/media/thumbnails", {
        method: "POST",
        cookie: owner.cookie,
        body: { mediaFileIds: [reserved.mediaFileId, reserved.mediaFileId] },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    expect(
      inspectionSchema.parse(
        await expectOk(
          await api(`/api/media/${reserved.mediaFileId}/inspection`, {
            cookie: owner.cookie,
          }),
        ),
      ),
    ).toEqual({ status: "queued", hasCover: true });
    await db
      .update(storageNodes)
      .set({ status: storageNodeStatusSchema.enum.disabled })
      .where(eq(storageNodes.id, nodeId));
    try {
      await expectError(
        await api("/api/media/thumbnails", {
          method: "POST",
          cookie: owner.cookie,
          body: { mediaFileIds: [reserved.mediaFileId] },
        }),
        503,
        ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
        "R2 operation budget unavailable",
      );
    } finally {
      await db
        .update(storageNodes)
        .set({ status: storageNodeStatusSchema.enum.active })
        .where(eq(storageNodes.id, nodeId));
    }
    expect(
      (
        await db.select().from(storageNodes).where(eq(storageNodes.id, nodeId))
      )[0].usedBytes,
    ).toBe(BigInt(input.sizeBytes + jpeg.length));
  });

  it("resumes a single multipart reservation, verifies part sizes and commits a lost completion once", async () => {
    await db
      .update(storageNodes)
      .set({ capacityLimitBytes: 20_000_000n })
      .where(eq(storageNodes.id, nodeId));
    const data = {
      originalFilename: "file.mp4",
      mimeType: "video/mp4",
      sizeBytes: multipartThreshold,
      durationSeconds: 1.125,
      width: 1920,
      height: 1080,
      uploadFingerprint: "f".repeat(64),
    } as const;
    const [a, b] = await Promise.all([
      api("/api/media/presign", {
        method: "POST",
        cookie: owner.cookie,
        body: data,
      }).then((response) => expectOk(response)),
      api("/api/media/presign", {
        method: "POST",
        cookie: owner.cookie,
        body: data,
      }).then((response) => expectOk(response)),
    ]);
    expect(a.mediaFileId).toBe(b.mediaFileId);
    expect(a.partSize).toBe(multipartChunkBytes);
    expect(a.uploadUrl).toBeUndefined();
    const id = a.mediaFileId;
    const usage = await storageUsage(db, owner.id);
    await expectError(
      await api(`/api/media/${id}/cancel`, {
        method: "POST",
        cookie: other.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Video file was not found",
    );
    expect(await storageUsage(db, owner.id)).toEqual(usage);
    await expectError(
      await api(`/api/media/${id}/multipart`, {
        method: "POST",
        cookie: other.cookie,
        body: {},
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Upload not found",
    );
    await expectError(
      await api(`/api/media/${id}/multipart`, {
        method: "POST",
        cookie: owner.cookie,
        body: { part: 3 },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Uploaded object does not match the reservation",
    );
    expect(
      multipartStatusSchema.parse(
        await expectOk(
          await api(`/api/media/${id}/multipart`, {
            method: "POST",
            cookie: owner.cookie,
            body: {},
          }),
        ),
      ),
    ).toEqual({ uploaded: [] });
    const [started] = await db
      .select()
      .from(mediaFiles)
      .where(eq(mediaFiles.id, id));
    expect(started.multipartId).toBe("fixture");
    expect(started.multipartStarted).toBe(true);
    async function send(part: number) {
      const { url } = putSignatureSchema.parse(
        await expectOk(
          await api(`/api/media/${id}/multipart`, {
            method: "POST",
            cookie: owner.cookie,
            body: { part },
          }),
        ),
      );
      expect(new URL(url).searchParams.get("X-Amz-SignedHeaders")).toContain(
        "content-length",
      );
      const response = await fetch(url, {
        method: "PUT",
        body: Buffer.alloc(multipartChunkBytes),
      });
      expect(response.ok).toBe(true);
    }
    await send(1);
    expect(
      multipartStatusSchema.parse(
        await expectOk(
          await api(`/api/media/${id}/multipart`, {
            method: "POST",
            cookie: owner.cookie,
            body: {},
          }),
        ),
      ),
    ).toEqual({ uploaded: [1] });
    await expectError(
      await api(`/api/media/${id}/complete`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Uploaded object does not match the reservation",
    );
    parts.set(2, 1);
    await expectError(
      await api(`/api/media/${id}/complete`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Uploaded object does not match the reservation",
    );
    await send(2);
    const before = (
      await db.select().from(storageNodes).where(eq(storageNodes.id, nodeId))
    )[0].usedBytes;
    headForbidden = true;
    await expectError(
      await api(`/api/media/${id}/complete`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      503,
      ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
      "Storage node could not verify the object",
    );
    expect(
      (
        await db.select().from(storageNodes).where(eq(storageNodes.id, nodeId))
      )[0].usedBytes,
    ).toBe(before);
    headForbidden = false;
    expect(
      multipartStatusSchema.parse(
        await expectOk(
          await api(`/api/media/${id}/multipart`, {
            method: "POST",
            cookie: owner.cookie,
            body: {},
          }),
        ),
      ),
    ).toEqual({ uploaded: [1, 2] });
    const saved = mediaFileSchema.parse(
      await expectOk(
        await api(`/api/media/${id}/complete`, {
          method: "POST",
          cookie: owner.cookie,
        }),
      ),
    );
    expect(saved.status).toBe(state.ready);
    expect(
      mediaFileSchema.parse(
        await expectOk(
          await api(`/api/media/${id}/complete`, {
            method: "POST",
            cookie: owner.cookie,
          }),
        ),
      ),
    ).toEqual(saved);
    expect(
      (
        await db.select().from(storageNodes).where(eq(storageNodes.id, nodeId))
      )[0].usedBytes,
    ).toBe(before + BigInt(multipartThreshold));
    await expectError(
      await api(`/api/media/${id}/multipart`, {
        method: "POST",
        cookie: owner.cookie,
        body: { part: 1 },
      }),
      400,
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "Inactive upload",
    );
  });

  it("organizes media and runs bulk moves, tags and deletes with per-item results and audit", async () => {
    const folder = mediaCollectionSchema.parse(
      await expectOk(
        await api("/api/media/folders", {
          method: "POST",
          cookie: owner.cookie,
          body: { name: "Owner folder" },
        }),
        201,
      ),
    );
    const tag = mediaCollectionSchema.parse(
      await expectOk(
        await api("/api/media/tags", {
          method: "POST",
          cookie: owner.cookie,
          body: { name: "Owner tag" },
        }),
        201,
      ),
    );
    const foreignFolder = mediaCollectionSchema.parse(
      await expectOk(
        await api("/api/media/folders", {
          method: "POST",
          cookie: other.cookie,
          body: { name: "Other folder" },
        }),
        201,
      ),
    );
    const foreignTag = mediaCollectionSchema.parse(
      await expectOk(
        await api("/api/media/tags", {
          method: "POST",
          cookie: other.cookie,
          body: { name: "Other tag" },
        }),
        201,
      ),
    );
    const cleanable = await readyMedia(owner.id);
    const blocked = await readyMedia(owner.id);
    const deleting = await readyMedia(owner.id, { status: state.deleting });
    const foreign = await readyMedia(other.id);
    const organized = mediaOrganizationResultSchema.parse(
      await expectOk(
        await api(`/api/media/${cleanable}/organization`, {
          method: "PATCH",
          cookie: owner.cookie,
          body: { folderId: folder.id, tagIds: [tag.id] },
        }),
      ),
    );
    expect(organized).toEqual({
      id: cleanable,
      folderId: folder.id,
      tagIds: [tag.id],
    });
    await expectError(
      await api(`/api/media/${foreign}/organization`, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { folderId: folder.id },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    await expectError(
      await api(`/api/media/${cleanable}/organization`, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { folderId: foreignFolder.id },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    await expectError(
      await api(`/api/media/${cleanable}/organization`, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { tagIds: [foreignTag.id] },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    await expectError(
      await api(`/api/media/${cleanable}/organization`, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { tagIds: [tag.id, tag.id] },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    await expectError(
      await api(`/api/media/${deleting}/organization`, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { folderId: null },
      }),
      400,
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "Media is being deleted",
    );
    expect(
      mediaOrganizationResultSchema.parse(
        await expectOk(
          await api(`/api/media/${cleanable}/organization`, {
            method: "PATCH",
            cookie: admin.cookie,
            body: { folderId: null, tagIds: [] },
          }),
        ),
      ),
    ).toEqual({ id: cleanable, folderId: null, tagIds: [] });
    expect(
      await db
        .select()
        .from(adminAuditLogs)
        .where(eq(adminAuditLogs.actionType, "organize_media")),
    ).toMatchObject([
      {
        actorUserId: admin.id,
        targetType: "media",
        targetId: cleanable,
        changeSummary: { ownerId: owner.id },
      },
    ]);
    const moved = bulkMediaResultSchema.parse(
      await expectOk(
        await api("/api/media/bulk/move", {
          method: "POST",
          cookie: owner.cookie,
          body: { mediaFileIds: [cleanable, foreign], folderId: folder.id },
        }),
      ),
    );
    expect(moved.results).toEqual([
      { id: cleanable, folderId: folder.id },
      {
        id: foreign,
        error: {
          code: ERROR_CODES.NOT_FOUND,
          message: "Resource was not found",
        },
      },
    ]);
    await expectError(
      await api("/api/media/bulk/move", {
        method: "POST",
        cookie: owner.cookie,
        body: { mediaFileIds: [cleanable], folderId: foreignFolder.id },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    const tagged = bulkMediaResultSchema.parse(
      await expectOk(
        await api("/api/media/bulk/tags", {
          method: "POST",
          cookie: owner.cookie,
          body: { mediaFileIds: [cleanable, foreign], addTagIds: [tag.id] },
        }),
      ),
    );
    expect(tagged.results).toEqual([
      { id: cleanable, tagIds: [tag.id] },
      {
        id: foreign,
        error: {
          code: ERROR_CODES.NOT_FOUND,
          message: "Resource was not found",
        },
      },
    ]);
    expect(
      bulkMediaResultSchema.parse(
        await expectOk(
          await api("/api/media/bulk/tags", {
            method: "POST",
            cookie: owner.cookie,
            body: { mediaFileIds: [cleanable], removeTagIds: [tag.id] },
          }),
        ),
      ).results,
    ).toEqual([{ id: cleanable, tagIds: [] }]);
    await expectError(
      await api("/api/media/bulk/tags", {
        method: "POST",
        cookie: owner.cookie,
        body: { mediaFileIds: [cleanable], addTagIds: [foreignTag.id] },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    const account = randomUUID();
    await db.insert(socialAccounts).values({
      id: account,
      userId: owner.id,
      platform: platformSchema.enum.youtube,
      platformAccountId: account,
      username: "test",
      displayName: "Test",
      accessTokenEncrypted: "fixture",
    });
    const blockedAt = new Date(Date.now() + 3_600_000);
    await db.insert(publishRecords).values({
      id: randomUUID(),
      userId: owner.id,
      socialAccountId: account,
      mediaFileId: blocked,
      platform: platformSchema.enum.youtube,
      status: publishState.queued,
      scheduledAt: blockedAt,
      quotaDate: blockedAt.toISOString().slice(0, 10),
    });
    await expectError(
      await api("/api/media/bulk/delete", {
        method: "POST",
        cookie: owner.cookie,
        body: { mediaFileIds: [cleanable], confirmed: false },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    await expectError(
      await api("/api/media/bulk/delete", {
        method: "POST",
        cookie: owner.cookie,
        body: { mediaFileIds: [], confirmed: true },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    const deletedBatch = bulkMediaResultSchema.parse(
      await expectOk(
        await api("/api/media/bulk/delete", {
          method: "POST",
          cookie: owner.cookie,
          body: {
            mediaFileIds: [blocked, cleanable, foreign],
            confirmed: true,
          },
        }),
      ),
    );
    expect(deletedBatch.results).toEqual([
      {
        id: blocked,
        error: {
          code: ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
          message:
            "Cancel the publication or wait for it to finish before deleting this video",
        },
      },
      { id: cleanable, cleanupStatus: state.deleting },
      {
        id: foreign,
        error: {
          code: ERROR_CODES.NOT_FOUND,
          message: "Video file was not found",
        },
      },
    ]);
    const bulkErrors = await db
      .select()
      .from(webErrors)
      .where(sql`${webErrors.id} like 'bulk-delete:%'`);
    expect(bulkErrors.map((row) => row.label).sort()).toEqual(
      [ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS, ERROR_CODES.NOT_FOUND].sort(),
    );
    expect(bulkErrors).toMatchObject([
      { target: "api", level: "warn" },
      { target: "api", level: "warn" },
    ]);
    expect(
      await db
        .select()
        .from(jobs)
        .where(eq(jobs.dedupeKey, `cleanup:${cleanable}`)),
    ).toHaveLength(1);
    expect(
      bulkMediaResultSchema.parse(
        await expectOk(
          await api("/api/media/bulk/delete", {
            method: "POST",
            cookie: owner.cookie,
            body: { mediaFileIds: [cleanable], confirmed: true },
          }),
        ),
      ).results,
    ).toEqual([{ id: cleanable, cleanupStatus: state.deleting }]);
    expect(
      await db
        .select()
        .from(jobs)
        .where(eq(jobs.dedupeKey, `cleanup:${cleanable}`)),
    ).toHaveLength(1);
    await db.transaction((tx) => finishMediaCleanup(tx, cleanable));
    expect(
      bulkMediaResultSchema.parse(
        await expectOk(
          await api("/api/media/bulk/delete", {
            method: "POST",
            cookie: owner.cookie,
            body: { mediaFileIds: [cleanable], confirmed: true },
          }),
        ),
      ).results,
    ).toEqual([{ id: cleanable, cleanupStatus: state.deleted }]);
    await expectError(
      await api(`/api/media/${cleanable}`, {
        method: "DELETE",
        cookie: owner.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Video file was not found",
    );
    await expectOk(
      await api(`/api/media/${foreign}`, {
        method: "DELETE",
        cookie: admin.cookie,
      }),
      202,
    );
    expect(
      await db
        .select()
        .from(adminAuditLogs)
        .where(eq(adminAuditLogs.actionType, "delete_media")),
    ).toMatchObject([
      {
        actorUserId: admin.id,
        targetType: "media",
        targetId: foreign,
        changeSummary: { ownerId: other.id },
      },
    ]);
    await expectError(
      await api(`/api/media/${blocked}`, {
        method: "DELETE",
        cookie: other.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Video file was not found",
    );
    await expectError(
      await api(`/api/media?folderId=${foreignFolder.id}`, {
        cookie: owner.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    await expectError(
      await api(`/api/media?tagId=${foreignTag.id}`, {
        cookie: owner.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
  });

  it("reserves and completes publish covers with owner isolation, quota and audit", async () => {
    const video = await readyMedia(owner.id, { sizeBytes: 30n });
    const pendingVideo = await readyMedia(owner.id, {
      status: state.pending_upload,
    });
    const input = {
      mediaFileId: video,
      mimeType: "image/jpeg",
      sizeBytes: jpeg.length,
    } as const;
    await expectError(
      await api("/api/publish/covers/presign", {
        method: "POST",
        body: input,
      }),
      401,
      ERROR_CODES.UNAUTHORIZED,
      "A session is required",
    );
    await expectError(
      await api("/api/publish/covers/presign", {
        method: "POST",
        cookie: other.cookie,
        body: input,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Cover or video not found",
    );
    await expectError(
      await api("/api/publish/covers/presign", {
        method: "POST",
        cookie: owner.cookie,
        body: { ...input, mediaFileId: pendingVideo },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Cover or video not found",
    );
    await expectError(
      await api("/api/publish/covers/presign", {
        method: "POST",
        cookie: owner.cookie,
        body: { ...input, sizeBytes: 0 },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    await expectError(
      await api("/api/publish/covers/presign", {
        method: "POST",
        cookie: owner.cookie,
        body: { ...input, sizeBytes: 2 * 1024 * 1024 + 1 },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    const reserved = publishCoverReservationSchema.parse(
      await expectOk(
        await api("/api/publish/covers/presign", {
          method: "POST",
          cookie: owner.cookie,
          body: input,
        }),
      ),
    );
    expect(reserved.uploadUrl).toBeDefined();
    const coverUrl = new URL(reserved.uploadUrl ?? "");
    expect(coverUrl.searchParams.get("X-Amz-SignedHeaders")).toContain(
      "content-length;content-type;host;if-none-match",
    );
    const key = eq(mediaFiles.id, reserved.coverFileId);
    const [row] = await db.select().from(mediaFiles).where(key);
    expect(row).toMatchObject({
      id: reserved.coverFileId,
      userId: owner.id,
      coverForId: video,
      mimeType: "image/jpeg",
      sizeBytes: BigInt(jpeg.length),
      status: state.pending_upload,
    });
    expect(row.expiresAt?.getTime()).toBeGreaterThan(Date.now() + 1_100_000);
    const [hold] = await db
      .select()
      .from(r2UploadHolds)
      .where(eq(r2UploadHolds.fileId, reserved.coverFileId));
    expect(hold).toMatchObject({ remainingA: 0, remainingB: 2 });
    await expectError(
      await api("/api/publish/covers/complete", {
        method: "POST",
        body: { coverFileId: reserved.coverFileId },
      }),
      401,
      ERROR_CODES.UNAUTHORIZED,
      "A session is required",
    );
    await expectError(
      await api("/api/publish/covers/complete", {
        method: "POST",
        cookie: other.cookie,
        body: { coverFileId: reserved.coverFileId },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Upload not found",
    );
    await expectError(
      await api("/api/publish/covers/complete", {
        method: "POST",
        cookie: owner.cookie,
        body: { coverFileId: reserved.coverFileId },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Uploaded object does not match the reservation",
    );
    objects.set(coverUrl.pathname, {
      bytes: Buffer.alloc(jpeg.length),
      type: "image/jpeg",
    });
    await expectError(
      await api("/api/publish/covers/complete", {
        method: "POST",
        cookie: owner.cookie,
        body: { coverFileId: reserved.coverFileId },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Uploaded object does not match the reservation",
    );
    objects.set(coverUrl.pathname, { bytes: jpeg, type: "image/jpeg" });
    const completed = publishCoverConfirmedSchema.parse(
      await expectOk(
        await api("/api/publish/covers/complete", {
          method: "POST",
          cookie: owner.cookie,
          body: { coverFileId: reserved.coverFileId },
        }),
      ),
    );
    expect(completed).toEqual({ coverFileId: reserved.coverFileId });
    const [ready] = await db.select().from(mediaFiles).where(key);
    expect(ready).toMatchObject({
      status: state.ready,
      width: 2,
      height: 1,
      metadataStatus: mediaMetadataStatusSchema.enum.ready,
      coverForId: video,
    });
    expect(ready.deleteAfterAt).toEqual(ready.expiresAt);
    expect(
      (
        await db.select().from(storageNodes).where(eq(storageNodes.id, nodeId))
      )[0].usedBytes,
    ).toBe(BigInt(jpeg.length));
    expect(
      await db
        .select()
        .from(r2UploadHolds)
        .where(eq(r2UploadHolds.fileId, reserved.coverFileId)),
    ).toEqual([]);
    expect(await uploadsToday(nodeId)).toBeNull();
    expect(
      publishCoverConfirmedSchema.parse(
        await expectOk(
          await api("/api/publish/covers/complete", {
            method: "POST",
            cookie: owner.cookie,
            body: { coverFileId: reserved.coverFileId },
          }),
        ),
      ),
    ).toEqual(completed);
    expect(
      (
        await db.select().from(storageNodes).where(eq(storageNodes.id, nodeId))
      )[0].usedBytes,
    ).toBe(BigInt(jpeg.length));
    await expectError(
      await api(`/api/media/${reserved.coverFileId}`, {
        cookie: owner.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Video file was not found",
    );
    await expect(
      db.transaction((tx) =>
        lockCover(tx, owner.id, "different", reserved.coverFileId),
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
    await db.transaction((tx) =>
      lockCover(tx, owner.id, video, reserved.coverFileId),
    );
    const adminVideo = await readyMedia(owner.id, { sizeBytes: 30n });
    const adminReserved = publishCoverReservationSchema.parse(
      await expectOk(
        await api("/api/publish/covers/presign", {
          method: "POST",
          cookie: admin.cookie,
          body: {
            mediaFileId: adminVideo,
            mimeType: "image/jpeg",
            sizeBytes: jpeg.length,
          },
        }),
      ),
    );
    const adminUrl = new URL(adminReserved.uploadUrl ?? "");
    objects.set(adminUrl.pathname, { bytes: jpeg, type: "image/jpeg" });
    expect(
      publishCoverConfirmedSchema.parse(
        await expectOk(
          await api("/api/publish/covers/complete", {
            method: "POST",
            cookie: admin.cookie,
            body: { coverFileId: adminReserved.coverFileId },
          }),
        ),
      ),
    ).toEqual({ coverFileId: adminReserved.coverFileId });
    const audits = await db
      .select()
      .from(adminAuditLogs)
      .where(eq(adminAuditLogs.actionType, "upload_cover"));
    expect(audits).toHaveLength(2);
    expect(audits).toMatchObject([
      {
        actorUserId: admin.id,
        targetType: "media",
        targetId: adminReserved.coverFileId,
        changeSummary: { ownerId: owner.id },
      },
      {
        actorUserId: admin.id,
        targetType: "media",
        targetId: adminReserved.coverFileId,
        changeSummary: { ownerId: owner.id },
      },
    ]);
    const limitedVideo = await readyMedia(limited.id, { sizeBytes: 30n });
    const limitedCover = {
      mediaFileId: limitedVideo,
      mimeType: "image/jpeg",
      sizeBytes: 40,
    } as const;
    await expectError(
      await api("/api/publish/covers/presign", {
        method: "POST",
        cookie: limited.cookie,
        body: { ...limitedCover, sizeBytes: 41 },
      }),
      413,
      ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED,
      "Video exceeds the single-file limit",
    );
    await expectOk(
      await api("/api/publish/covers/presign", {
        method: "POST",
        cookie: limited.cookie,
        body: limitedCover,
      }),
    );
    await expectOk(
      await api("/api/publish/covers/presign", {
        method: "POST",
        cookie: limited.cookie,
        body: limitedCover,
      }),
    );
    await expectError(
      await api("/api/publish/covers/presign", {
        method: "POST",
        cookie: limited.cookie,
        body: limitedCover,
      }),
      409,
      ERROR_CODES.STORAGE_QUOTA_EXCEEDED,
      "Video exceeds the storage limit",
    );
  });

  it("migrates cover upload ledger, thumbnail signing and cleanup accounting", async () => {
    await db
      .update(storageNodes)
      .set({ capacityLimitBytes: 120n })
      .where(eq(storageNodes.id, nodeId));
    const input = {
      originalFilename: "file.mp4",
      mimeType: "video/mp4",
      sizeBytes: 30,
      durationSeconds: 1.125,
      width: 1920,
      height: 1080,
      thumbnail: {
        mimeType: "image/jpeg",
        width: 2,
        height: 1,
        sizeBytes: jpeg.length,
      },
    } as const;
    const reserved = mediaReservationSchema.parse(
      await expectOk(
        await api("/api/media/presign", {
          method: "POST",
          cookie: admin.cookie,
          body: { ...input, ownerId: limited.id },
        }),
      ),
    );
    if (!reserved.thumbnailUpload) throw new Error("Missing thumbnail URL");
    const video = new URL(reserved.uploadUrl ?? "").pathname;
    const cover = new URL(reserved.thumbnailUpload.url);
    expect(cover.searchParams.get("X-Amz-SignedHeaders")).toContain(
      "content-length;content-type;host;if-none-match",
    );
    expect(reserved.thumbnailUpload.expiresIn).toBe(900);
    const key = eq(mediaFiles.id, reserved.mediaFileId);
    const [row] = await db.select().from(mediaFiles).where(key);
    const original = row.expiresAt;
    await db
      .update(mediaFiles)
      .set({ expiresAt: new Date(Date.now() + 340_000) })
      .where(key);
    const resigned = putSignatureSchema.parse(
      await expectOk(
        await api(`/api/media/${reserved.mediaFileId}/retry-upload`, {
          method: "POST",
          cookie: limited.cookie,
          body: { thumbnail: true },
        }),
      ),
    );
    expect(new URL(resigned.url).pathname).toBe(cover.pathname);
    expect(
      Number(new URL(resigned.url).searchParams.get("X-Amz-Expires")),
    ).toBeLessThanOrEqual(40);
    await db
      .update(mediaFiles)
      .set({ expiresAt: new Date(Date.now() + 299_000) })
      .where(key);
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/retry-upload`, {
        method: "POST",
        cookie: limited.cookie,
        body: { thumbnail: false },
      }),
      400,
      ERROR_CODES.UPLOAD_REJECTED,
      "Upload link expired",
    );
    await db.update(mediaFiles).set({ expiresAt: original }).where(key);
    const next = putSignatureSchema.parse(
      await expectOk(
        await api(`/api/media/${reserved.mediaFileId}/retry-upload`, {
          method: "POST",
          cookie: limited.cookie,
          body: { thumbnail: false },
        }),
      ),
    );
    expect(new URL(next.url).pathname).toBe(video);
    expect(
      (await db.select().from(mediaFiles).where(key))[0].expiresAt,
    ).toEqual(original);
    const [source] = await db
      .select()
      .from(storageNodes)
      .where(eq(storageNodes.id, nodeId));
    const costs = await db
      .select()
      .from(r2Budgets)
      .where(eq(r2Budgets.accountId, source.accountId));
    expect(costs).toMatchObject([{ kind: "a", reserved: 4 }]);
    expect(await storageUsage(db, limited.id)).toEqual({
      total: BigInt(input.sizeBytes + jpeg.length),
      largest: BigInt(input.sizeBytes),
    });
    const extra = {
      ...input,
      thumbnail: { ...input.thumbnail, sizeBytes: 40 },
    };
    await expectError(
      await api("/api/media/presign", {
        method: "POST",
        cookie: limited.cookie,
        body: extra,
      }),
      409,
      ERROR_CODES.STORAGE_QUOTA_EXCEEDED,
      "Video exceeds the storage limit",
    );
    await expectError(
      await api("/api/media/presign", {
        method: "POST",
        cookie: admin.cookie,
        body: extra,
      }),
      503,
      ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
      "All storage nodes lack space or are unavailable",
    );
    objects.set(video, {
      bytes: Buffer.alloc(
        input.sizeBytes,
        "000000146674797069736f6d0000000069736f6d",
        "hex",
      ),
      type: input.mimeType,
    });
    objects.set(cover.pathname, { bytes: jpeg, type: "image/jpeg" });
    const completed = mediaFileSchema.parse(
      await expectOk(
        await api(`/api/media/${reserved.mediaFileId}/complete`, {
          method: "POST",
          cookie: limited.cookie,
        }),
      ),
    );
    expect(completed).toMatchObject({
      status: state.ready,
      metadataStatus: mediaMetadataStatusSchema.enum.ready,
      durationSeconds: 1.125,
      width: 1920,
      height: 1080,
      thumbnailSizeBytes: jpeg.length,
    });
    expect(await uploadsToday(nodeId)).toEqual({
      videos: 1,
      bytes: input.sizeBytes,
      partial: true,
    });
    const signed = thumbnailResponseSchema.parse(
      await expectOk(
        await api("/api/media/thumbnails", {
          method: "POST",
          cookie: limited.cookie,
          body: { mediaFileIds: ["missing", reserved.mediaFileId] },
        }),
      ),
    );
    expect(signed.items).toHaveLength(1);
    expect(new URL(signed.items[0].url).pathname).toBe(cover.pathname);
    expect(
      thumbnailResponseSchema.parse(
        await expectOk(
          await api("/api/media/thumbnails", {
            method: "POST",
            cookie: other.cookie,
            body: { mediaFileIds: [reserved.mediaFileId] },
          }),
        ),
      ).items,
    ).toEqual([]);
    expect(
      thumbnailResponseSchema.parse(
        await expectOk(
          await api("/api/media/thumbnails", {
            method: "POST",
            cookie: admin.cookie,
            body: { mediaFileIds: [reserved.mediaFileId] },
          }),
        ),
      ).items,
    ).toHaveLength(1);
    await expectError(
      await api(`/api/media/${reserved.mediaFileId}/retry-upload`, {
        method: "POST",
        cookie: limited.cookie,
        body: { thumbnail: true },
      }),
      400,
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "Inactive direct upload",
    );
    await db
      .update(mediaFiles)
      .set({ expiresAt: new Date(Date.now() - 10_000) })
      .where(key);
    await expectOk(
      await api(`/api/media/${reserved.mediaFileId}`, {
        method: "DELETE",
        cookie: limited.cookie,
      }),
      202,
    );
    expect(deleted).toEqual([]);
    expect(
      (
        await db.select().from(storageNodes).where(eq(storageNodes.id, nodeId))
      )[0].usedBytes,
    ).toBe(BigInt(input.sizeBytes + jpeg.length));
    expect((await db.select().from(mediaFiles).where(key))[0]).toMatchObject({
      status: state.deleting,
      thumbnailKey: completed.thumbnailKey,
      thumbnailSizeBytes: BigInt(jpeg.length),
    });
    await expectOk(
      await api(`/api/media/${reserved.mediaFileId}`, {
        method: "DELETE",
        cookie: limited.cookie,
      }),
      202,
    );
    expect(deleted).toEqual([]);
    await db.transaction((tx) => finishMediaCleanup(tx, reserved.mediaFileId));
    expect(await uploadsToday(nodeId)).toEqual({
      videos: 1,
      bytes: input.sizeBytes,
      partial: true,
    });
    expect(
      (
        await db.select().from(storageNodes).where(eq(storageNodes.id, nodeId))
      )[0].usedBytes,
    ).toBe(0n);
    expect(
      bulkMediaResultSchema.parse(
        await expectOk(
          await api("/api/media/bulk/delete", {
            method: "POST",
            cookie: limited.cookie,
            body: { mediaFileIds: [reserved.mediaFileId], confirmed: true },
          }),
        ),
      ).results,
    ).toEqual([{ id: reserved.mediaFileId, cleanupStatus: state.deleted }]);
    const videoReservation = mediaReservationSchema.parse(
      await expectOk(
        await api("/api/media/presign", {
          method: "POST",
          cookie: limited.cookie,
          body: { ...input, thumbnail: undefined },
        }),
      ),
    );
    const videoPath = new URL(videoReservation.uploadUrl ?? "").pathname;
    objects.set(videoPath, {
      bytes: Buffer.alloc(
        input.sizeBytes,
        "000000146674797069736f6d0000000069736f6d",
        "hex",
      ),
      type: input.mimeType,
    });
    await expectOk(
      await api(`/api/media/${videoReservation.mediaFileId}/complete`, {
        method: "POST",
        cookie: limited.cookie,
      }),
    );
    const beforeCover = await uploadsToday(nodeId);
    const coverReservation = publishCoverReservationSchema.parse(
      await expectOk(
        await api("/api/publish/covers/presign", {
          method: "POST",
          cookie: admin.cookie,
          body: {
            mediaFileId: videoReservation.mediaFileId,
            mimeType: "image/jpeg",
            sizeBytes: jpeg.length,
          },
        }),
      ),
    );
    const coverPath = new URL(coverReservation.uploadUrl ?? "").pathname;
    objects.set(coverPath, { bytes: jpeg, type: "image/jpeg" });
    const [adminComplete, ownerComplete] = await Promise.all([
      api("/api/publish/covers/complete", {
        method: "POST",
        cookie: admin.cookie,
        body: { coverFileId: coverReservation.coverFileId },
      }).then((response) => expectOk(response)),
      api("/api/publish/covers/complete", {
        method: "POST",
        cookie: limited.cookie,
        body: { coverFileId: coverReservation.coverFileId },
      }).then((response) => expectOk(response)),
    ]);
    expect(ownerComplete).toEqual(adminComplete);
    expect(
      (
        await db.select().from(storageNodes).where(eq(storageNodes.id, nodeId))
      )[0].usedBytes,
    ).toBe(BigInt(input.sizeBytes + jpeg.length));
    expect(await uploadsToday(nodeId)).toEqual(beforeCover);
    expect(
      await db
        .select()
        .from(mediaFiles)
        .where(eq(mediaFiles.id, coverReservation.coverFileId)),
    ).toContainEqual(
      expect.objectContaining({
        id: coverReservation.coverFileId,
        userId: limited.id,
        mimeType: "image/jpeg",
        coverForId: videoReservation.mediaFileId,
      }),
    );
    await expectError(
      await api(`/api/media/${coverReservation.coverFileId}`, {
        cookie: limited.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Video file was not found",
    );
    await expect(
      db.transaction((tx) =>
        lockCover(tx, limited.id, "different", coverReservation.coverFileId),
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
    await db.transaction((tx) =>
      lockCover(
        tx,
        limited.id,
        videoReservation.mediaFileId,
        coverReservation.coverFileId,
      ),
    );
  });

  it("preserves the legacy contract and admin delegation audit for media and covers", async () => {
    const media = await readyMedia(owner.id);
    const listSchema = paginatedDataSchema(mediaListItemSchema);
    const adminList = listSchema.parse(
      await expectOk(
        await api(`/api/media?ownerId=${owner.id}`, { cookie: admin.cookie }),
      ),
    );
    expect(adminList.items).toMatchObject([
      { id: media, owner: { id: owner.id, name: `Owner ${suffix}` } },
    ]);
    expect(
      mediaListItemSchema.parse(
        await expectOk(
          await api(`/api/media/${media}`, { cookie: admin.cookie }),
        ),
      ),
    ).toMatchObject({ id: media, owner: { id: owner.id } });
    await expectOk(await api("/api/media?scope=all", { cookie: admin.cookie }));
    await expectOk(
      await api(`/api/media?userId=${owner.id}`, { cookie: admin.cookie }),
    );
    for (const query of [
      "scope=all",
      `ownerId=${owner.id}`,
      `userId=${owner.id}`,
    ])
      await expectError(
        await api(`/api/media?${query}`, { cookie: owner.cookie }),
        403,
        ERROR_CODES.FORBIDDEN,
        "Administrator access required",
      );
    const presign = {
      originalFilename: "file.mp4",
      mimeType: "video/mp4",
      sizeBytes: 30,
    };
    await expectError(
      await api("/api/media/presign", {
        method: "POST",
        cookie: owner.cookie,
        body: { ...presign, ownerId: owner.id },
      }),
      403,
      ERROR_CODES.FORBIDDEN,
      "Administrator access required",
    );
    for (const body of [
      { ...presign, userId: owner.id },
      { ...presign, scope: "all" },
    ])
      await expectError(
        await api("/api/media/presign", {
          method: "POST",
          cookie: owner.cookie,
          body,
        }),
        403,
        ERROR_CODES.FORBIDDEN,
        "Use the resource owner",
      );
    const delegated = mediaReservationSchema.parse(
      await expectOk(
        await api("/api/media/presign", {
          method: "POST",
          cookie: admin.cookie,
          body: { ...presign, ownerId: owner.id },
        }),
      ),
    );
    expect(
      await db
        .select()
        .from(adminAuditLogs)
        .where(eq(adminAuditLogs.actionType, "upload_media")),
    ).toMatchObject([
      {
        actorUserId: admin.id,
        targetType: "media",
        targetId: delegated.mediaFileId,
        changeSummary: { ownerId: owner.id },
      },
    ]);
    await expectOk(
      await api("/api/media/presign", {
        method: "POST",
        cookie: admin.cookie,
        body: presign,
      }),
    );
    const invalidJson = await api("/api/media/presign", {
      method: "POST",
      cookie: owner.cookie,
      headers: { "content-type": "application/json" },
      body: undefined,
    });
    expect(invalidJson.status).toBe(400);
    expect((await invalidJson.json()).error).toEqual({
      code: ERROR_CODES.VALIDATION_ERROR,
      message: "Invalid form submission",
      details: {
        fieldErrors: {},
        formErrors: ["Invalid input: expected object, received undefined"],
      },
    });
    await expectError(
      await api("/api/media/presign", {
        method: "POST",
        cookie: owner.cookie,
        body: { ...presign, sizeBytes: 0 },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    await expectError(
      await api("/api/media/bulk/delete", {
        method: "POST",
        cookie: owner.cookie,
        body: { mediaFileIds: [media], confirmed: false },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    const missing = randomUUID();
    await expectError(
      await api(`/api/media/folders/${missing}`, { cookie: owner.cookie }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    await expectError(
      await api(`/api/media/tags/${missing}`, { cookie: owner.cookie }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    await expectError(
      await api(`/api/media/${missing}/complete`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Upload not found",
    );
    await expectError(
      await api(`/api/media/${missing}/multipart`, {
        method: "POST",
        cookie: owner.cookie,
        body: {},
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Upload not found",
    );
    await expectError(
      await api(`/api/media/${missing}/presign-download`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Video file was not found",
    );
    await expectError(
      await api(`/api/media/${missing}/retry-upload`, {
        method: "POST",
        cookie: owner.cookie,
        body: { thumbnail: false },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Video file was not found",
    );
    await expectError(
      await api(`/api/media/${missing}`, {
        method: "DELETE",
        cookie: owner.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Video file was not found",
    );
    await expectError(
      await api(`/api/media/${missing}/organization`, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { folderId: null },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    await expectError(
      await api(`/api/media/${missing}/thumbnail`, {
        method: "PUT",
        cookie: owner.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource not found",
    );
    await expectError(
      await api(`/api/media/${missing}/thumbnail`, {
        method: "POST",
        cookie: owner.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource not found",
    );
    await expectError(
      await api("/api/publish/covers/presign", { cookie: owner.cookie }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource not found",
    );
    await expectError(
      await api("/api/publish/covers/presign", {
        method: "POST",
        cookie: owner.cookie,
        body: {
          mediaFileId: missing,
          mimeType: "image/jpeg",
          sizeBytes: jpeg.length,
        },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Cover or video not found",
    );
    await expectError(
      await api("/api/publish/covers/complete", {
        method: "POST",
        cookie: owner.cookie,
        body: { coverFileId: missing },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Upload not found",
    );
    const folder = mediaCollectionSchema.parse(
      await expectOk(
        await api("/api/media/folders", {
          method: "POST",
          cookie: owner.cookie,
          body: { name: "Duplicate" },
        }),
        201,
      ),
    );
    const duplicate = await api("/api/media/folders", {
      method: "POST",
      cookie: owner.cookie,
      body: { name: "duplicate" },
    });
    expect(duplicate.status).toBe(409);
    expect((await duplicate.json()).error).toEqual({
      code: ERROR_CODES.NAME_ALREADY_EXISTS,
      message: "Name already exists",
      details: { field: "name" },
    });
    expect(folder.name).toBe("Duplicate");
  });
});
