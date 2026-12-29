import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { NestFactory } from "@nestjs/core";
import {
  adminAuditLogs,
  createDb,
  jobState,
  jobs,
  jobType,
  mediaFiles,
  platformRequests,
  publishBatches,
  publishKey,
  publishRecords,
  publishUsage,
  quotaTiers,
  socialAccounts,
  storageNodes,
  users,
  webErrors,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  ERROR_CODES,
  jobStatusSchema,
  legalVersions,
  mediaFileStatusSchema,
  type PublishSubmit,
  platformSchema,
  publishBatchResultsSchema,
  publishCalendarSchema,
  publishRescheduleResultSchema,
  publishStatusSchema,
  uploadScopes,
  utcDay,
} from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm";
import express from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { AppModule } from "../../app.module.js";
import { securityHeadersMiddleware } from "../../common/security-headers.middleware.js";
import { historyCases } from "./history-cases.js";
import { creatorCases } from "./publish-creator-cases.js";
import { PublishSchedulingService } from "./publish-scheduling.service.js";

const databaseUrl = process.env.TIKHUB_PUBLISH_TEST_DATABASE_URL;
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
const password = "Publish-integration-password!2026";
const consent = {
  acceptedPolicies: true,
  termsVersion: legalVersions.terms,
  privacyVersion: legalVersions.privacy,
  confirmPassword: password,
};
const state = publishStatusSchema.enum;
const platform = platformSchema.enum.youtube;
const year = new Date().getUTCFullYear() + 1;
const firstDay = `${year}-02-01`;
const secondDay = `${year}-02-02`;
const firstTime = `${firstDay}T18:55:00-05:00`;
const secondTime = `${firstDay}T19:00:00-05:00`;
const copy = { title: "Video" };
const platformParams = {
  youtube: {
    visibility: "private" as const,
    categoryId: "22" as const,
    madeForKids: false,
  },
};
const edit = {
  copy,
  platformParams,
  scheduledAt: secondTime,
  scheduleTimeZone: "America/New_York",
};
const retryInput = { ...edit, expectedVersion: 1 };

type PlatformFetch = (
  url: URL,
  init?: RequestInit,
) => Response | undefined | Promise<Response | undefined>;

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

describe.runIf(run)("PublishModule API with PostgreSQL", () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
  const prefix = randomUUID();
  const id = (name: string) => `${prefix}-${name}`;
  const media = [id("one")];
  const accounts = [id("account"), ...["two", "three", "four", "five"].map(id)];
  const batch = id("batch");
  let suffix = "";
  let tier = "";
  let node = "";
  const owner = { id: "", email: "", cookie: "" };
  const other = { id: "", email: "", cookie: "" };
  const admin = { id: "", email: "", cookie: "" };
  const visitor = { id: "", email: "", cookie: "" };
  const historyMedia = id("history-media");
  const historyAccount = id("history-account");
  const historyPublished = id("history-published");
  const historyIds = {
    ownerId: "",
    ownerCookie: "",
    visitorId: "",
    visitorCookie: "",
    node: "",
    account: historyAccount,
    media: historyMedia,
  };
  const realFetch = globalThis.fetch;
  let platformFetch: PlatformFetch | undefined;

  async function cleanup() {
    if (!db) return;
    await db.delete(adminAuditLogs);
    await db.delete(jobs);
    await db.delete(publishRecords);
    await db.delete(publishBatches);
    await db.delete(mediaFiles);
    await db.delete(socialAccounts);
    await db.delete(platformRequests);
    await db.delete(webErrors);
    await db.delete(users);
    await db.delete(storageNodes);
    await db.delete(quotaTiers).where(eq(quotaTiers.isDefault, false));
  }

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
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return { id: user.id, email, cookie };
  }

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
    process.env.REDIS_KEY_PREFIX = "tikhub_it_publish";
    process.env.API_DISABLE_BACKGROUND_JOBS = "true";
    delete process.env.TRUST_CADDY_CLIENT_IP;
    delete process.env.CADDY_ADMIN_URL;
    delete process.env.SETUP_TOKEN_FILE;

    vi.stubGlobal(
      "fetch",
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(
          typeof input === "string"
            ? input
            : input instanceof URL
              ? input.href
              : input.url,
        );
        const handled = await platformFetch?.(url, init);
        return handled ?? realFetch(input, init);
      },
    );

    app = await NestFactory.create(AppModule, { bodyParser: false });
    app.setGlobalPrefix("api");
    app.use(securityHeadersMiddleware);
    app.use(express.raw({ type: "*/*", limit: "1mb" }));
    await app.listen(0, "127.0.0.1");
    const address = app.getHttpServer().address();
    if (!address || typeof address === "string")
      throw new Error("API test port unavailable");
    apiOrigin = `http://127.0.0.1:${address.port}`;
    await cleanup();

    suffix = randomUUID().slice(0, 8);
    const setup = await api("/api/setup/admin", {
      method: "POST",
      body: {
        name: `Admin ${suffix}`,
        email: `admin-${suffix}@example.test`,
        password,
        confirmPassword: password,
      },
      headers: { "x-setup-token": setupToken },
    });
    expect(setup.status, await setup.clone().text()).toBe(201);
    const adminCookie = sessionCookie(setup);
    const [adminUser] = await db
      .select()
      .from(users)
      .where(eq(users.email, `admin-${suffix}@example.test`));
    Object.assign(admin, {
      id: adminUser.id,
      email: adminUser.email,
      cookie: adminCookie,
    });

    Object.assign(
      owner,
      await signUp(`Owner ${suffix}`, `owner-${suffix}@example.test`),
    );
    Object.assign(
      other,
      await signUp(`Other ${suffix}`, `other-${suffix}@example.test`),
    );
    Object.assign(
      visitor,
      await signUp(`Visitor ${suffix}`, `visitor-${suffix}@example.test`),
    );

    tier = id("tier");
    await db.insert(quotaTiers).values({
      id: tier,
      name: tier,
      maxAccounts: 8,
      maxDailyPublishes: 1,
      maxStorageBytes: 100n,
      maxFileSizeBytes: 20n,
    });
    await db.update(users).set({ tierId: tier }).where(eq(users.id, owner.id));

    node = id("node");
    await db.insert(storageNodes).values({
      id: node,
      name: node,
      ...r2Fixture("http://127.0.0.1:1", "test"),
      accessKeyEncrypted: encryptSecret("fixture", master),
      secretKeyEncrypted: encryptSecret("fixture-secret", master),
    });
    await db.insert(mediaFiles).values({
      id: media[0],
      userId: owner.id,
      storageNodeId: node,
      objectKey: media[0],
      originalFilename: "test.mp4",
      sizeBytes: 1n,
      mimeType: "video/mp4",
      status: mediaFileStatusSchema.enum.ready,
    });
    await db.insert(socialAccounts).values(
      accounts.map((account) => ({
        id: account,
        userId: owner.id,
        platform,
        platformAccountId: account,
        username: "test",
        displayName: "Test",
        grantedScopes: [uploadScopes.youtube],
        accessTokenEncrypted: "fixture",
      })),
    );
    await db.insert(mediaFiles).values({
      id: historyMedia,
      userId: owner.id,
      storageNodeId: node,
      objectKey: historyMedia,
      originalFilename: "history.mp4",
      sizeBytes: 1n,
      mimeType: "video/mp4",
      status: mediaFileStatusSchema.enum.ready,
    });
    await db.insert(socialAccounts).values({
      id: historyAccount,
      userId: owner.id,
      platform,
      platformAccountId: historyAccount,
      username: "history",
      displayName: "History",
      grantedScopes: [uploadScopes.youtube],
      accessTokenEncrypted: "fixture",
    });
    await db.insert(publishRecords).values({
      id: historyPublished,
      userId: owner.id,
      socialAccountId: historyAccount,
      mediaFileId: historyMedia,
      platform,
      status: state.published,
      title: "Published fixture",
      scheduledAt: new Date(),
      quotaDate: utcDay(),
      publishedAt: new Date(),
    });
    historyIds.ownerId = owner.id;
    historyIds.ownerCookie = owner.cookie;
    historyIds.visitorId = visitor.id;
    historyIds.visitorCookie = visitor.cookie;
    historyIds.node = node;
  });

  afterEach(() => {
    platformFetch = undefined;
  });

  afterAll(async () => {
    platformFetch = undefined;
    await app?.close();
    if (db) {
      await cleanup();
      await db.$client.end();
    }
    vi.unstubAllGlobals();
  });

  function target(
    index: number,
    scheduledAt: string,
    params = edit.platformParams,
  ): PublishSubmit["targets"][number] {
    return {
      ...edit,
      id: id(`target-${index}`),
      mediaFileId: media[0],
      socialAccountId: accounts[index],
      scheduledAt,
      platformParams: params,
    };
  }

  function calendarRequest(query: Record<string, string>, cookie?: string) {
    return api(`/api/publish/calendar?${new URLSearchParams(query)}`, {
      cookie,
    });
  }

  function scheduleRequest(
    recordId: string,
    scheduledAt: string,
    version: number,
    cookie?: string,
  ) {
    return api(`/api/publish/${recordId}`, {
      method: "PATCH",
      cookie,
      body: {
        expectedVersion: version,
        scheduledAt,
        scheduleTimeZone: "America/New_York",
      },
    });
  }

  function retryRequest(recordId: string, cookie?: string, input = retryInput) {
    return api(`/api/publish/${recordId}/retry`, {
      method: "POST",
      cookie,
      body: input,
    });
  }

  function cancelRequest(recordId: string, cookie?: string) {
    return api(`/api/publish/${recordId}/cancel`, {
      method: "POST",
      cookie,
    });
  }

  async function claimJob(jobId: string, worker = "calendar-test-worker") {
    return db.transaction(async (tx) => {
      const [row] = await tx
        .select({ id: jobs.id })
        .from(jobs)
        .where(
          and(
            eq(jobs.id, jobId),
            eq(jobs.status, jobState.queued),
            sql`${jobs.runAt} <= now()`,
          ),
        )
        .for("update", { skipLocked: true });
      if (!row) return false;
      await tx
        .update(jobs)
        .set({
          status: jobState.running,
          lockedBy: worker,
          lockedAt: sql`now()`,
          lockedUntil: sql`now() + interval '120 seconds'`,
          attempts: sql`${jobs.attempts}+1`,
          updatedAt: sql`now()`,
        })
        .where(eq(jobs.id, jobId));
      return true;
    });
  }

  async function calendarRecord(
    name: string,
    date: string,
    status: (typeof publishStatusSchema.options)[number] = state.queued,
  ) {
    const row = id(name);
    const scheduledAt = new Date(date);
    await db.insert(publishRecords).values({
      id: row,
      userId: owner.id,
      mediaFileId: media[0],
      socialAccountId: accounts[0],
      platform,
      status,
      title: name,
      scheduledAt,
      scheduleTimeZone: "America/New_York",
      quotaDate:
        status === state.draft ? null : scheduledAt.toISOString().slice(0, 10),
    });
    if (status === state.queued)
      await db.insert(jobs).values({
        id: row,
        type: jobType.publish_video,
        dedupeKey: publishKey(row),
        payload: { userId: owner.id, publishRecordId: row },
        runAt: scheduledAt,
      });
    return row;
  }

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
    accountIds: string[],
    scheduledAt: string | null,
  ) {
    const { platformParams, ...copy } = draftCopy;
    return {
      batchId: randomUUID(),
      targets: accountIds.map((socialAccountId) => ({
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
    mediaFileId: string,
    accountId: string,
    scheduledAt: string | null,
  ) {
    const input = submission(mediaFileId, [accountId], scheduledAt);
    const response = await api("/api/publish", {
      method: "POST",
      cookie,
      body: input,
    });
    const data = await expectOk(response);
    return publishBatchResultsSchema.parse(data).results[0];
  }

  async function create(
    cookie: string,
    mediaFileId: string,
    accountId: string,
    scheduledAt: string | null,
  ) {
    const result = await submit(cookie, mediaFileId, accountId, scheduledAt);
    if ("error" in result) throw new Error(result.error.code);
    return expectOk(await api(`/api/publish/${result.id}`, { cookie }));
  }

  it("returns 401 before accessing publish data without a session", async () => {
    const responses = await Promise.all([
      api("/api/publish"),
      api("/api/publish", { method: "POST", body: {} }),
      api("/api/publish/missing"),
      api("/api/publish/missing", { method: "PATCH", body: {} }),
      cancelRequest("missing"),
      retryRequest("missing"),
      calendarRequest({ from: firstTime, to: secondTime }),
      api("/api/publish/export"),
    ]);
    for (const response of responses) {
      expect(response.status).toBe(401);
      expect(await response.json()).toMatchObject({
        error: { code: ERROR_CODES.UNAUTHORIZED },
      });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    }
  });

  it("rejects resource owner overrides and validates query and body input", async () => {
    for (const query of [
      "scope=all",
      `ownerId=${owner.id}`,
      `userId=${owner.id}`,
    ]) {
      await expectError(
        await api(`/api/publish?${query}`, { cookie: other.cookie }),
        403,
        ERROR_CODES.FORBIDDEN,
        "Administrator access required",
      );
    }
    await expectError(
      await calendarRequest(
        { from: firstTime, to: secondTime, scope: "all" },
        other.cookie,
      ),
      403,
      ERROR_CODES.FORBIDDEN,
      "Administrator access required",
    );
    for (const body of [{ userId: owner.id }, { scope: "all" }]) {
      await expectError(
        await api("/api/publish", {
          method: "POST",
          cookie: owner.cookie,
          body,
        }),
        403,
        ERROR_CODES.FORBIDDEN,
        "Use the resource owner",
      );
    }
    const invalidJson = await fetch(new URL("/api/publish", apiOrigin), {
      method: "POST",
      headers: {
        cookie: owner.cookie,
        origin: webOrigin,
        "content-type": "application/json",
      },
      body: "{",
    });
    await expectError(
      invalidJson,
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    await expectError(
      await api("/api/publish?page=0", { cookie: owner.cookie }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid request parameters",
    );
    await expectError(
      await calendarRequest({ from: firstTime }, owner.cookie),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid request parameters",
    );
    await expectError(
      await api(`/api/publish/${id("missing")}`, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { expectedVersion: 1 },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    const list = await api("/api/publish", { cookie: owner.cookie });
    expect(list.status).toBe(200);
    expect(list.headers.get("x-frame-options")).toBe("DENY");
    expect(list.headers.get("x-content-type-options")).toBe("nosniff");
    expect(list.headers.get("content-security-policy")).toBe(
      "frame-ancestors 'none'; object-src 'none'; base-uri 'self'",
    );
    const body = await list.json();
    expect(body).toMatchObject({
      ok: true,
      data: { items: expect.any(Array), pagination: expect.any(Object) },
    });
  });

  it("delegates only same-owner work and records the administrator", async () => {
    const file = id("delegated");
    const foreign = id("foreign");
    const task = randomUUID();
    const start = `${year}-11-10T12:00:00Z`;
    const end = `${year}-11-11T12:00:00Z`;
    await db.insert(mediaFiles).values(
      [file, foreign].map((key) => ({
        id: key,
        userId: key === file ? owner.id : other.id,
        storageNodeId: node,
        objectKey: key,
        originalFilename: `${key}.mp4`,
        sizeBytes: 1n,
        mimeType: "video/mp4",
        status: mediaFileStatusSchema.enum.ready,
      })),
    );
    try {
      const page = { page: "1", pageSize: "100" };
      await expectError(
        await calendarRequest(
          { from: start, to: end, scope: "all" },
          other.cookie,
        ),
        403,
        ERROR_CODES.FORBIDDEN,
      );
      const entry = {
        ...target(0, start),
        scheduleTimeZone: "UTC",
        id: task,
        mediaFileId: file,
      };
      await expectError(
        await api("/api/publish", {
          method: "POST",
          cookie: admin.cookie,
          body: {
            batchId: randomUUID(),
            targets: [
              entry,
              { ...entry, id: randomUUID(), mediaFileId: foreign },
            ],
          },
        }),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
      const batchId = randomUUID();
      const submitted = await expectOk(
        await api("/api/publish", {
          method: "POST",
          cookie: admin.cookie,
          body: { batchId, targets: [entry] },
        }),
      );
      expect(submitted).toMatchObject({
        results: [{ target: { id: task, status: state.queued } }],
      });
      expect(await publishUsage(db, owner.id, start.slice(0, 10))).toBe(1);
      const result = await expectOk(
        await calendarRequest(
          {
            ...page,
            from: start,
            to: end,
            socialAccountId: accounts[0],
            scope: "all",
          },
          admin.cookie,
        ),
      );
      expect(result.items).toMatchObject([
        { id: task, owner: { id: owner.id } },
      ]);
      await expectError(
        await cancelRequest(task, other.cookie),
        404,
        ERROR_CODES.NOT_FOUND,
      );
      await expectOk(
        await api(`/api/publish/${task}`, {
          method: "PATCH",
          cookie: admin.cookie,
          body: {
            expectedVersion: result.items[0].version,
            scheduledAt: end,
            scheduleTimeZone: "UTC",
          },
        }),
      );
      await expectOk(await cancelRequest(task, admin.cookie));
      const logs = await db
        .select()
        .from(adminAuditLogs)
        .where(eq(adminAuditLogs.actorUserId, admin.id));
      expect(logs.map((r) => r.actionType).sort()).toEqual([
        "cancel_publication",
        "create_publication",
        "reschedule_publication",
      ]);
      for (const log of logs)
        expect(log).toMatchObject({
          targetId: task,
          changeSummary: { ownerId: owner.id },
        });
    } finally {
      await db
        .delete(adminAuditLogs)
        .where(eq(adminAuditLogs.actorUserId, admin.id));
      await db
        .delete(jobs)
        .where(
          sql`${jobs.payload}->>'mediaFileId' = ${file} or ${jobs.dedupeKey} = ${publishKey(task)}`,
        );
      await db.delete(publishRecords).where(eq(publishRecords.id, task));
      await db
        .delete(mediaFiles)
        .where(inArray(mediaFiles.id, [file, foreign]));
    }
  });

  creatorCases({
    db,
    master: master ?? "",
    owner,
    other,
    mediaFileId: media[0],
    youtubeAccount: accounts[0],
    api,
    setPlatformFetch: (fn) => {
      platformFetch = fn;
    },
  });

  it("exports only history targets from mixed batches and keeps drafts out of history", async () => {
    const mixedBatch = id("mixed-batch");
    const mixedIds = [
      id("mixed-queued"),
      id("mixed-cancelled"),
      id("mixed-draft"),
    ];
    const statuses = [state.queued, state.cancelled, state.draft];
    await db
      .insert(publishBatches)
      .values({ id: mixedBatch, userId: owner.id });
    await db.insert(publishRecords).values(
      mixedIds.map((recordId, index) => ({
        id: recordId,
        userId: owner.id,
        batchId: mixedBatch,
        socialAccountId: accounts[index],
        mediaFileId: media[0],
        platform,
        status: statuses[index],
        title: recordId,
        scheduledAt:
          statuses[index] === state.draft
            ? null
            : new Date(`${year}-12-01T12:00:00Z`),
        quotaDate: statuses[index] === state.draft ? null : `${year}-12-01`,
      })),
    );
    try {
      const history = await expectOk(
        await api("/api/publish?groupBy=batch&page=1&pageSize=100", {
          cookie: owner.cookie,
        }),
      );
      expect(
        history.items.filter(
          (row: { batchId: string }) => row.batchId === mixedBatch,
        ),
      ).toHaveLength(2);
      expect(
        history.items.every(
          (row: { status: string }) => row.status !== state.draft,
        ),
      ).toBe(true);
      const response = await api("/api/publish/export", {
        cookie: owner.cookie,
      });
      expect(response.status).toBe(200);
      const lines = (await response.text()).trimEnd().split("\r\n");
      const exported = lines.slice(1).map((line) => line.split(",")[0]);
      expect(exported).toEqual(
        expect.arrayContaining([mixedIds[0], mixedIds[1]]),
      );
      expect(exported).not.toContain(mixedIds[2]);
      expect(exported.sort()).toEqual(
        history.items.map((row: { id: string }) => row.id).sort(),
      );
      const drafts = await expectOk(
        await api(`/api/publish?status=${state.draft}`, {
          cookie: owner.cookie,
        }),
      );
      expect(drafts.items).toContainEqual(
        expect.objectContaining({ id: mixedIds[2] }),
      );
      await expectError(
        await api(`/api/publish/export?status=${state.draft}`, {
          cookie: owner.cookie,
        }),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
    } finally {
      await db
        .delete(publishRecords)
        .where(inArray(publishRecords.id, mixedIds));
      await db.delete(publishBatches).where(eq(publishBatches.id, mixedBatch));
    }
  });

  it("rejects duplicate platforms on submission and concurrent append", async () => {
    const batchId = randomUUID();
    const targets = [0, 1].map((i) => ({
      ...target(i, `${year}-06-01T14:00:00-04:00`),
      id: randomUUID(),
    }));
    const conflict = {
      code: ERROR_CODES.VALIDATION_ERROR,
      details: {
        field: "socialAccountId",
        reason: "duplicate_platform",
        platform: "youtube",
      },
    };
    await expectError(
      await api("/api/publish", {
        method: "POST",
        cookie: owner.cookie,
        body: { batchId, targets },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
    );
    const responses = await Promise.all(
      targets.map((t) =>
        api("/api/publish", {
          method: "POST",
          cookie: owner.cookie,
          body: { batchId, targets: [t] },
        }),
      ),
    );
    expect(responses.map(({ status }) => status).sort()).toEqual([200, 400]);
    const failed = responses.find((response) => response.status === 400);
    expect(await failed?.json()).toMatchObject({
      ok: false,
      error: conflict,
    });
  });

  it("reserves slots by UTC day only for valid targets", async () => {
    const targets = [
      {
        ...target(0, firstTime),
        platformParams: {
          youtube: {
            visibility: "private" as const,
            categoryId: "22" as const,
          },
        },
      },
      target(1, firstTime),
      target(2, secondTime),
    ];
    const submitted = {
      results: await Promise.all(
        targets.map(async (t, i) => {
          const data = await expectOk(
            await api("/api/publish", {
              method: "POST",
              cookie: owner.cookie,
              body: {
                batchId: i === 1 ? batch : randomUUID(),
                targets: [t],
              },
            }),
          );
          return publishBatchResultsSchema.parse(data).results[0];
        }),
      ),
    };
    const history = await expectOk(
      await api("/api/publish?groupBy=batch&page=1&pageSize=20", {
        cookie: owner.cookie,
      }),
    );
    expect(
      history.items.filter((row: { batchId: string }) => row.batchId === batch),
    ).toHaveLength(1);
    expect(
      history.items.every(
        (row: { status: string }) => row.status !== state.draft,
      ),
    ).toBe(true);
    expect(submitted.results[0]).toMatchObject({
      error: { code: ERROR_CODES.VALIDATION_ERROR },
    });
    expect(submitted.results[1]).toMatchObject({
      target: { status: state.queued, quotaUtcDate: firstDay, version: 1 },
    });
    expect(submitted.results[2]).toMatchObject({
      target: { status: state.queued, quotaUtcDate: secondDay, version: 1 },
    });
    await db
      .update(publishRecords)
      .set({ status: state.failed })
      .where(eq(publishRecords.id, targets[1].id));
  });

  it("retries a confirmed failed target once and preserves ambiguous results", async () => {
    const failed = id("target-1");
    const unclear = id("target-2");
    await db
      .update(publishRecords)
      .set({ status: state.manual_review })
      .where(eq(publishRecords.id, unclear));

    await expectError(
      await retryRequest(failed, other.cookie),
      404,
      ERROR_CODES.NOT_FOUND,
    );
    await expectError(
      await retryRequest(unclear, owner.cookie, {
        ...retryInput,
        expectedVersion: 2,
      }),
      409,
      ERROR_CODES.PUBLISH_TARGET_CONFLICT,
    );
    const ambiguous = await retryRequest(unclear, owner.cookie, {
      ...retryInput,
      expectedVersion: 2,
    });
    expect(await ambiguous.json()).toMatchObject({
      error: { details: { status: state.manual_review, version: 2 } },
    });

    const input = {
      ...retryInput,
      expectedVersion: 2,
      copy: { title: "Corrected" },
      scheduledAt: `${secondDay}T19:00:00-05:00`,
    };
    const repeated = await Promise.all([
      retryRequest(failed, owner.cookie, input),
      retryRequest(failed, owner.cookie, input),
    ]);
    expect(repeated.map(({ status }) => status).sort()).toEqual([200, 409]);
    const success = await repeated.find((response) => response.ok)?.json();
    expect(success).toMatchObject({
      data: {
        target: {
          batchId: batch,
          retryOfId: failed,
          status: state.queued,
          quotaUtcDate: `${year}-02-03`,
          copy: { title: "Corrected" },
        },
      },
    });
    const conflict = await repeated
      .find((response) => response.status === 409)
      ?.json();
    expect(conflict).toMatchObject({
      error: {
        code: ERROR_CODES.PUBLISH_TARGET_CONFLICT,
        details: { retryTargetId: success.data.target.id },
      },
    });
    expect(await publishUsage(db, owner.id, `${year}-02-03`)).toBe(1);
    const [prior] = await db
      .select()
      .from(publishRecords)
      .where(eq(publishRecords.id, failed));
    expect(prior).toMatchObject({ status: state.failed, title: "Video" });
  });

  it("lists published and queued together and releases quota only on owned cancellation", async () => {
    const day = `${year}-04-12`;
    const from = `${day}T00:00:00Z`;
    const to = `${year}-04-13T00:00:00Z`;
    const queued = await calendarRecord("to-cancel", from);
    const published = await calendarRecord(
      "already-published",
      from,
      state.published,
    );
    const { items } = publishCalendarSchema.parse(
      await expectOk(await calendarRequest({ from, to }, owner.cookie)),
    );
    expect(items.map((item) => item.id).sort()).toEqual(
      [published, queued].sort(),
    );
    await expectError(
      await cancelRequest(queued, other.cookie),
      404,
      ERROR_CODES.NOT_FOUND,
    );
    await expectError(
      await cancelRequest(published, owner.cookie),
      400,
      ERROR_CODES.INVALID_STATE_TRANSITION,
    );
    expect(await publishUsage(db, owner.id, day)).toBe(2);
    for (let attempt = 0; attempt < 2; attempt++) {
      const result = await expectOk(await cancelRequest(queued, owner.cookie));
      expect(result).toMatchObject({ status: state.cancelled });
      expect(await publishUsage(db, owner.id, day)).toBe(1);
    }
    expect(
      await db.select().from(jobs).where(eq(jobs.id, queued)),
    ).toMatchObject([{ status: jobState.cancelled }]);
  });

  it("lists only owned non-drafts in an end-exclusive range with account, media and filters", async () => {
    const from = `${year}-03-01T00:00:00Z`;
    const to = `${year}-03-05T00:00:00Z`;
    const queued = await calendarRecord("calendar-queued", from);
    await calendarRecord("calendar-draft", from, state.draft);
    await calendarRecord("calendar-failed", from, state.failed);
    await calendarRecord("calendar-end", to);
    const query = {
      from,
      to,
      platform,
      socialAccountId: accounts[0],
      status: state.queued,
    };
    const response = await calendarRequest(query, owner.cookie);
    expect(response.status).toBe(200);
    const { data } = await response.json();
    expect(publishCalendarSchema.parse(data)).toMatchObject({
      items: [
        {
          id: queued,
          scheduledAt: new Date(from).toISOString(),
          canReschedule: true,
          account: { displayName: "Test" },
          media: { originalFilename: "test.mp4" },
        },
      ],
      pagination: { total: 1 },
    });
    await expectError(
      await calendarRequest(query, other.cookie),
      404,
      ERROR_CODES.NOT_FOUND,
    );
  });

  it("moves schedule and job atomically, retaining same-day quota and rejecting a full destination", async () => {
    const before = `${year}-03-01`;
    const after = `${year}-03-02`;
    const scheduled = id("calendar-queued");
    const same = `${before}T18:55:00-05:00`;
    const crosses = `${before}T19:00:00-05:00`;
    const occupied = await calendarRecord(
      "calendar-occupied",
      `${after}T15:00:00Z`,
      state.published,
    );
    await expectError(
      await scheduleRequest(scheduled, same, 1, other.cookie),
      404,
      ERROR_CODES.NOT_FOUND,
    );

    const movedSame = await scheduleRequest(scheduled, same, 1, owner.cookie);
    expect(movedSame.status).toBe(200);
    expect(await movedSame.json()).toMatchObject({
      data: { target: { quotaUtcDate: before, version: 2 } },
    });
    expect(await publishUsage(db, owner.id, before)).toBe(1);

    await expectError(
      await scheduleRequest(scheduled, crosses, 1, owner.cookie),
      409,
      ERROR_CODES.PUBLISH_TARGET_CONFLICT,
    );
    const stale = await scheduleRequest(scheduled, crosses, 1, owner.cookie);
    expect(await stale.json()).toMatchObject({
      error: {
        details: { version: 2, status: state.queued },
      },
    });
    const blocked = await scheduleRequest(scheduled, crosses, 2, owner.cookie);
    expect(blocked.status).toBe(409);
    expect(await blocked.json()).toMatchObject({
      error: {
        code: ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED,
        details: { quotaUtcDate: after, used: 1, limit: 1 },
      },
    });
    const [unchanged] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.id, scheduled));
    expect(unchanged.runAt.toISOString()).toBe(new Date(same).toISOString());

    await db
      .update(publishRecords)
      .set({ status: state.failed })
      .where(eq(publishRecords.id, occupied));
    const moved = await scheduleRequest(scheduled, crosses, 2, owner.cookie);
    expect(moved.status).toBe(200);
    expect(await moved.json()).toMatchObject({
      data: { target: { quotaUtcDate: after, version: 3 } },
    });
    const [updated] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.id, scheduled));
    expect(updated.runAt.toISOString()).toBe(new Date(crosses).toISOString());
    expect(await publishUsage(db, owner.id, before)).toBe(0);
    expect(await publishUsage(db, owner.id, after)).toBe(1);
  });

  it("reports the worker claim and terminal state without mutating either schedule", async () => {
    const past = new Date(Date.now() - 10_000);
    const scheduled = await calendarRecord(
      "calendar-claim",
      past.toISOString(),
    );
    expect(await claimJob(scheduled)).toBe(true);

    const time = `${year}-03-08T18:00:00-05:00`;
    const denied = await scheduleRequest(scheduled, time, 1, owner.cookie);
    expect(denied.status).toBe(409);
    expect(await denied.json()).toMatchObject({
      error: {
        code: ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
        details: {
          status: state.queued,
          jobStatus: jobState.running,
          version: 1,
          scheduledAt: past.toISOString(),
        },
      },
    });
    const [unchanged] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.id, scheduled));
    expect(unchanged.runAt.toISOString()).toBe(past.toISOString());
    await db
      .update(jobs)
      .set({ status: jobState.succeeded })
      .where(eq(jobs.id, scheduled));
    await db
      .update(publishRecords)
      .set({ status: state.published })
      .where(eq(publishRecords.id, scheduled));
    const terminal = await scheduleRequest(scheduled, time, 2, owner.cookie);
    expect(terminal.status).toBe(409);
    expect(await terminal.json()).toMatchObject({
      error: {
        code: ERROR_CODES.PUBLISH_TARGET_CONFLICT,
        details: {
          status: state.published,
          jobStatus: jobState.succeeded,
          version: 2,
        },
      },
    });
  });

  it("rejects cancellation after the worker claims the job", async () => {
    const past = new Date(Date.now() - 10_000);
    const scheduled = await calendarRecord(
      "calendar-cancel-claim",
      past.toISOString(),
    );
    try {
      expect(await claimJob(scheduled)).toBe(true);
      await expectError(
        await cancelRequest(scheduled, owner.cookie),
        400,
        ERROR_CODES.INVALID_STATE_TRANSITION,
      );
      const [job] = await db.select().from(jobs).where(eq(jobs.id, scheduled));
      expect(job.status).toBe(jobState.running);
      const [record] = await db
        .select()
        .from(publishRecords)
        .where(eq(publishRecords.id, scheduled));
      expect(record.status).toBe(state.queued);
    } finally {
      await db.delete(jobs).where(eq(jobs.id, scheduled));
      await db.delete(publishRecords).where(eq(publishRecords.id, scheduled));
    }
  });

  it("serializes reschedule against a concurrent worker claim", async () => {
    const past = new Date(Date.now() - 10_000);
    const scheduled = await calendarRecord(
      "calendar-reschedule-race",
      past.toISOString(),
    );
    const time = `${year}-03-09T18:00:00-05:00`;
    try {
      const [claimed, response] = await Promise.all([
        claimJob(scheduled, "calendar-race-worker"),
        scheduleRequest(scheduled, time, 1, owner.cookie),
      ]);
      if (claimed) {
        expect(response.status).toBe(409);
        expect(await response.json()).toMatchObject({
          error: { code: ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS },
        });
      } else {
        expect(response.status).toBe(200);
        const [job] = await db
          .select()
          .from(jobs)
          .where(eq(jobs.id, scheduled));
        expect(job.status).toBe(jobState.queued);
        expect(job.runAt.toISOString()).toBe(new Date(time).toISOString());
      }
    } finally {
      await db.delete(jobs).where(eq(jobs.id, scheduled));
      await db.delete(publishRecords).where(eq(publishRecords.id, scheduled));
    }
  });

  it("serializes cancellation against a concurrent worker claim", async () => {
    const past = new Date(Date.now() - 10_000);
    const scheduled = await calendarRecord(
      "calendar-cancel-race",
      past.toISOString(),
    );
    try {
      const [claimed, response] = await Promise.all([
        claimJob(scheduled, "calendar-race-worker"),
        cancelRequest(scheduled, owner.cookie),
      ]);
      if (claimed) {
        expect(response.status).toBe(400);
        expect(await response.json()).toMatchObject({
          error: { code: ERROR_CODES.INVALID_STATE_TRANSITION },
        });
      } else {
        expect(response.status).toBe(200);
        const [job] = await db
          .select()
          .from(jobs)
          .where(eq(jobs.id, scheduled));
        expect(job.status).toBe(jobState.cancelled);
        const [record] = await db
          .select()
          .from(publishRecords)
          .where(eq(publishRecords.id, scheduled));
        expect(record.status).toBe(state.cancelled);
      }
    } finally {
      await db.delete(jobs).where(eq(jobs.id, scheduled));
      await db.delete(publishRecords).where(eq(publishRecords.id, scheduled));
    }
  });

  it("publishes without drafts and serializes duplicate and competing submissions", async () => {
    const send = (input: PublishSubmit) =>
      api("/api/publish", {
        method: "POST",
        cookie: owner.cookie,
        body: input,
      });
    const build = (index: number) => ({
      batchId: randomUUID(),
      targets: [
        {
          ...target(index, `${year}-05-05T16:00:00-04:00`),
          id: randomUUID(),
        },
      ],
    });
    const left = build(0),
      right = build(1);
    expect(
      (
        await send({
          ...left,
          targets: [...left.targets, ...right.targets],
        })
      ).status,
    ).toBe(400);
    const run = async (input: PublishSubmit) => {
      const data = await expectOk(await send(input));
      return publishBatchResultsSchema.parse(data).results[0];
    };
    const [a, b, c] = await Promise.all([run(left), run(left), run(right)]);
    expect(a).toEqual(b);
    expect([a, c]).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          target: expect.objectContaining({
            status: state.queued,
            scheduledAt: `${year}-05-05T20:00:00.000Z`,
          }),
        }),
        expect.objectContaining({
          error: expect.objectContaining({
            code: ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED,
          }),
        }),
      ]),
    );
    const ids = [a.id, c.id];
    expect(
      await db
        .select()
        .from(publishRecords)
        .where(inArray(publishRecords.id, ids)),
    ).toHaveLength(1);
    expect(
      await db
        .select()
        .from(jobs)
        .where(
          inArray(
            jobs.dedupeKey,
            ids.map((x) => publishKey(x)),
          ),
        ),
    ).toHaveLength(1);
    const accepted = "target" in a ? left : right;
    await db
      .update(publishRecords)
      .set({ status: state.manual_review })
      .where(eq(publishRecords.id, accepted.targets[0].id));
    expect(await run(accepted)).toMatchObject({
      target: { status: state.manual_review },
    });
    await db
      .update(quotaTiers)
      .set({ maxDailyPublishes: 3 })
      .where(eq(quotaTiers.id, tier));
    const immediate = {
      batchId: randomUUID(),
      targets: [
        { ...build(0).targets[0], scheduledAt: null, scheduleTimeZone: null },
      ],
    };
    const first = await run(immediate);
    expect(first).toMatchObject({ target: { status: state.queued } });
    expect(await run(immediate)).toEqual(first);
    expect(
      await run({
        ...immediate,
        targets: [{ ...immediate.targets[0], copy: { title: "changed" } }],
      }),
    ).toMatchObject({
      error: { code: ERROR_CODES.PUBLISH_TARGET_CONFLICT },
    });
  });

  it("serializes concurrent batch publication and reports active accounts", async () => {
    const concurrent = await signUp(
      `Concurrent ${suffix}`,
      `concurrent-${suffix}@example.test`,
    );
    const concurrentTier = id("concurrent-tier");
    const concurrentMedia = id("concurrent-media");
    const concurrentAccounts = [id("concurrent-a"), id("concurrent-b")];
    await db.insert(quotaTiers).values({
      id: concurrentTier,
      name: concurrentTier,
      maxAccounts: 3,
      maxDailyPublishes: 2,
      maxStorageBytes: 100n,
      maxFileSizeBytes: 20n,
    });
    await db
      .update(users)
      .set({ tierId: concurrentTier })
      .where(eq(users.id, concurrent.id));
    await db.insert(mediaFiles).values({
      id: concurrentMedia,
      userId: concurrent.id,
      storageNodeId: node,
      objectKey: concurrentMedia,
      originalFilename: "concurrent.mp4",
      sizeBytes: 1n,
      mimeType: "video/mp4",
      status: mediaFileStatusSchema.enum.ready,
    });
    await db.insert(socialAccounts).values(
      concurrentAccounts.map((account) => ({
        id: account,
        userId: concurrent.id,
        platform,
        platformAccountId: account,
        username: "test",
        displayName: "Test",
        grantedScopes: [uploadScopes.youtube],
        accessTokenEncrypted: "fixture",
      })),
    );
    try {
      await expectError(
        await api("/api/publish", {
          method: "POST",
          cookie: concurrent.cookie,
          body: submission(concurrentMedia, concurrentAccounts, null),
        }),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
      await create(
        concurrent.cookie,
        concurrentMedia,
        concurrentAccounts[0],
        null,
      );
      const results = await Promise.all([
        submit(concurrent.cookie, concurrentMedia, concurrentAccounts[1], null),
        submit(concurrent.cookie, concurrentMedia, concurrentAccounts[1], null),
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
      await expectError(
        await api("/api/publish", {
          method: "POST",
          cookie: concurrent.cookie,
          body: {},
        }),
        400,
        ERROR_CODES.VALIDATION_ERROR,
      );
      expect(
        (await api("/api/publish", { cookie: concurrent.cookie })).status,
      ).toBe(200);
    } finally {
      await db
        .delete(jobs)
        .where(sql`${jobs.payload}->>'userId' = ${concurrent.id}`);
      await db
        .delete(publishRecords)
        .where(eq(publishRecords.userId, concurrent.id));
      await db.delete(mediaFiles).where(eq(mediaFiles.id, concurrentMedia));
      await db
        .delete(socialAccounts)
        .where(inArray(socialAccounts.id, concurrentAccounts));
      await db.delete(users).where(eq(users.id, concurrent.id));
      await db.delete(quotaTiers).where(eq(quotaTiers.id, concurrentTier));
    }
  });

  it("scopes publication history by media, account and owner", async () => {
    const scoper = await signUp(
      `Scoper ${suffix}`,
      `scoper-${suffix}@example.test`,
    );
    const scopedMedia = id("scoped-media");
    const scopedAccounts = [id("scoped-a"), id("scoped-b")];
    const targets = scopedAccounts.map((socialAccountId) => ({
      id: id(`draft-${socialAccountId}`),
      mediaFileId: scopedMedia,
      socialAccountId,
      userId: scoper.id,
      platform,
      status: state.draft,
    }));
    await db.insert(mediaFiles).values({
      id: scopedMedia,
      userId: scoper.id,
      storageNodeId: node,
      objectKey: scopedMedia,
      originalFilename: "scoped.mp4",
      sizeBytes: 1n,
      mimeType: "video/mp4",
      status: mediaFileStatusSchema.enum.ready,
    });
    await db.insert(socialAccounts).values(
      scopedAccounts.map((account) => ({
        id: account,
        userId: scoper.id,
        platform,
        platformAccountId: account,
        username: "scoped",
        displayName: "Scoped",
        grantedScopes: [uploadScopes.youtube],
        accessTokenEncrypted: "fixture",
      })),
    );
    await db.insert(publishRecords).values(targets);
    try {
      const history = await expectOk(
        await api(
          `/api/publish?mediaFileId=${scopedMedia}&socialAccountId=${scopedAccounts[1]}`,
          { cookie: scoper.cookie },
        ),
      );
      expect(history.items.map(({ id }: { id: string }) => id)).toEqual([
        targets[1].id,
      ]);
      await expectError(
        await api(`/api/publish?mediaFileId=${scopedMedia}`, {
          cookie: other.cookie,
        }),
        404,
        ERROR_CODES.NOT_FOUND,
      );
    } finally {
      await db.delete(publishRecords).where(
        inArray(
          publishRecords.id,
          targets.map(({ id }) => id),
        ),
      );
      await db.delete(mediaFiles).where(eq(mediaFiles.id, scopedMedia));
      await db
        .delete(socialAccounts)
        .where(inArray(socialAccounts.id, scopedAccounts));
      await db.delete(users).where(eq(users.id, scoper.id));
    }
  });

  it("rechecks quota and run_at across UTC dates and frees quota on cancel while retaining unknown results", async () => {
    await db
      .update(quotaTiers)
      .set({ maxDailyPublishes: 2 })
      .where(eq(quotaTiers.id, tier));
    const from = atDay(2);
    const to = atDay(3);
    const targets = [accounts[0], accounts[1]];
    const record = await create(owner.cookie, media[0], targets[0], from);
    const [cancelled, reviewed] = await Promise.all(
      targets.map((account) => create(owner.cookie, media[0], account, to)),
    );
    const path = `/api/publish/${record.id}`;
    const editRecord = () =>
      api(path, {
        method: "PATCH",
        cookie: owner.cookie,
        body: {
          expectedVersion: record.version,
          scheduleTimeZone: "UTC",
          scheduledAt: to,
        },
      });
    await expectError(
      await editRecord(),
      409,
      ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED,
    );
    await expectOk(await cancelRequest(cancelled.id, owner.cookie));
    const { target: moved } = publishRescheduleResultSchema.parse(
      await expectOk(await editRecord()),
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
    for (const [timestamp, used] of [
      [from, 0],
      [to, 2],
    ] as const) {
      expect(
        await publishUsage(db, owner.id, utcDay(new Date(timestamp))),
      ).toBe(used);
    }
  });

  it("reschedules only an owned unclaimed job and preserves its publishing copy", async () => {
    const post = await create(owner.cookie, media[0], accounts[0], atDay(1));
    const path = `/api/publish/${post.id}`;
    const scheduledAt = atDay(2);
    const input = {
      expectedVersion: post.version,
      scheduleTimeZone: "UTC",
      scheduledAt,
    };
    await expectError(
      await api(path, {
        method: "PATCH",
        cookie: other.cookie,
        body: input,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
    );
    await expectError(
      await api(path, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { ...input, scheduledAt: atDay(-1) },
      }),
      400,
      ERROR_CODES.INVALID_SCHEDULE_TIME,
    );
    const { target: moved } = publishRescheduleResultSchema.parse(
      await expectOk(
        await api(path, {
          method: "PATCH",
          cookie: owner.cookie,
          body: input,
        }),
      ),
    );
    expect(moved).toMatchObject({
      scheduledAt,
      version: post.version + 1,
      scheduleTimeZone: "UTC",
      copy: post.copy,
    });
    const next = { ...input, scheduledAt: atDay(3) };
    await expectError(
      await api(path, {
        method: "PATCH",
        cookie: owner.cookie,
        body: next,
      }),
      409,
      ERROR_CODES.PUBLISH_TARGET_CONFLICT,
    );
    await expectError(
      await api(path, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { scheduledAt: next.scheduledAt },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
    );
    await expectError(
      await api(path, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { ...draftCopy, scheduledAt: next.scheduledAt },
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
      await api(path, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { ...next, expectedVersion: moved.version },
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
      await api(path, {
        method: "PATCH",
        cookie: owner.cookie,
        body: { ...next, expectedVersion: moved.version },
      }),
      409,
      ERROR_CODES.PUBLISH_TARGET_CONFLICT,
    );
  });

  it("exports publish CSV with BOM, CRLF, rate limit and admin scope handling", async () => {
    const exporter = await signUp(
      `Exporter ${suffix}`,
      `exporter-${suffix}@example.test`,
    );
    const responses: Response[] = [];
    for (let i = 0; i < 6; i++)
      responses.push(
        await api("/api/publish/export", { cookie: exporter.cookie }),
      );
    expect(responses.slice(0, 5).map(({ status }) => status)).toEqual([
      200, 200, 200, 200, 200,
    ]);
    const csv = responses[0];
    expect(csv.headers.get("content-type")).toBe("text/csv; charset=utf-8");
    expect(csv.headers.get("content-disposition")).toBe(
      'attachment; filename="publish-records.csv"',
    );
    expect(csv.headers.get("cache-control")).toBe("private, no-store");
    const bytes = Buffer.from(await csv.arrayBuffer());
    expect(bytes.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(bytes.toString("utf8")).toBe(
      "\uFEFFid,media_file_id,social_account_id,platform,status,scheduled_at,published_at\r\n",
    );
    const refused = responses[5];
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(refused.headers.get("cache-control")).toBe("private, no-store");
    expect(await refused.json()).toEqual({
      ok: false,
      error: {
        code: ERROR_CODES.RATE_LIMITED,
        message: "Too many report exports",
      },
    });
    await expectError(
      await api("/api/publish/export?scope=all", { cookie: exporter.cookie }),
      403,
      ERROR_CODES.FORBIDDEN,
      "Administrator access required",
    );
    await expectError(
      await api(`/api/publish/export?ownerId=${owner.id}`, {
        cookie: exporter.cookie,
      }),
      403,
      ERROR_CODES.FORBIDDEN,
      "Administrator access required",
    );
    const publishedIds = async (mediaFileId?: string) =>
      (
        await db
          .select({ id: publishRecords.id })
          .from(publishRecords)
          .where(
            and(
              ne(publishRecords.status, state.draft),
              mediaFileId
                ? eq(publishRecords.mediaFileId, mediaFileId)
                : undefined,
            ),
          )
          .orderBy(desc(publishRecords.createdAt), desc(publishRecords.id))
      ).map(({ id }) => id);
    const csvIds = (text: string) =>
      text
        .trimEnd()
        .split("\r\n")
        .slice(1)
        .map((line) => line.split(",")[0]);
    await expectError(
      await api("/api/publish/export?scope=owner", { cookie: admin.cookie }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
    );
    const expectedAll = await publishedIds();
    expect(expectedAll).toContain(historyPublished);
    const adminAll = await api("/api/publish/export?scope=all", {
      cookie: admin.cookie,
    });
    expect(adminAll.status).toBe(200);
    expect(adminAll.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8",
    );
    expect(adminAll.headers.get("cache-control")).toBe("private, no-store");
    const adminAllBytes = Buffer.from(await adminAll.arrayBuffer());
    expect(adminAllBytes.subarray(0, 3)).toEqual(
      Buffer.from([0xef, 0xbb, 0xbf]),
    );
    expect(csvIds(adminAllBytes.toString("utf8"))).toEqual(expectedAll);
    const adminExport = await api("/api/publish/export", {
      cookie: admin.cookie,
    });
    expect(adminExport.status).toBe(200);
    expect(adminExport.headers.get("content-type")).toBe(
      "text/csv; charset=utf-8",
    );
    const adminBytes = Buffer.from(await adminExport.arrayBuffer());
    expect(adminBytes.subarray(0, 3)).toEqual(Buffer.from([0xef, 0xbb, 0xbf]));
    expect(adminBytes.toString("utf8")).toBe(
      "\uFEFFid,media_file_id,social_account_id,platform,status,scheduled_at,published_at\r\n",
    );
    await expectError(
      await api(`/api/publish/export?mediaFileId=${media[0]}`, {
        cookie: admin.cookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
    );
    const filteredHistory = await api(
      `/api/publish/export?scope=all&mediaFileId=${historyMedia}`,
      { cookie: admin.cookie },
    );
    expect(filteredHistory.status).toBe(200);
    expect(csvIds(await filteredHistory.text())).toEqual([historyPublished]);
    const expectedMedia = await publishedIds(media[0]);
    expect(expectedMedia.length).toBeGreaterThan(0);
    const filteredMedia = await api(
      `/api/publish/export?scope=all&mediaFileId=${media[0]}`,
      { cookie: admin.cookie },
    );
    expect(filteredMedia.status).toBe(200);
    expect(csvIds(await filteredMedia.text())).toEqual(expectedMedia);
  });

  it("keeps admin usage without applying personal daily limits", async () => {
    const day = `${year}-08-15`;
    const adminMedia = id("admin-media");
    const adminAccounts = [0, 1, 2].map((index) =>
      id(`admin-account-${index}`),
    );
    await db.insert(mediaFiles).values({
      id: adminMedia,
      userId: admin.id,
      storageNodeId: node,
      objectKey: adminMedia,
      originalFilename: "admin.mp4",
      sizeBytes: 1n,
      mimeType: "video/mp4",
      status: mediaFileStatusSchema.enum.ready,
    });
    await db.insert(socialAccounts).values(
      adminAccounts.map((account) => ({
        id: account,
        userId: admin.id,
        platform,
        platformAccountId: account,
        username: "admin",
        displayName: "Admin",
        grantedScopes: [uploadScopes.youtube],
        accessTokenEncrypted: "fixture",
      })),
    );
    try {
      for (const [index, socialAccountId] of adminAccounts.entries()) {
        const entry = {
          ...target(index, `${day}T14:00:00-04:00`),
          id: randomUUID(),
          mediaFileId: adminMedia,
          socialAccountId,
        };
        const data = await expectOk(
          await api("/api/publish", {
            method: "POST",
            cookie: admin.cookie,
            body: { batchId: randomUUID(), targets: [entry] },
          }),
        );
        expect(publishBatchResultsSchema.parse(data).results[0]).toMatchObject({
          target: { status: state.queued },
        });
      }
      expect(await publishUsage(db, admin.id, day)).toBe(3);
      await db.transaction(async (tx) => {
        expect(
          await new PublishSchedulingService().checkScheduleQuota(
            tx,
            admin.id,
            null,
            null,
            new Date(day),
          ),
        ).toBe(day);
      });
    } finally {
      await db
        .delete(jobs)
        .where(sql`${jobs.payload}->>'mediaFileId' = ${adminMedia}`);
      await db
        .delete(publishRecords)
        .where(eq(publishRecords.mediaFileId, adminMedia));
      await db.delete(mediaFiles).where(eq(mediaFiles.id, adminMedia));
      await db
        .delete(socialAccounts)
        .where(inArray(socialAccounts.id, adminAccounts));
    }
  });

  historyCases(db, historyIds, (path, cookie) => api(path, { cookie }));
});
