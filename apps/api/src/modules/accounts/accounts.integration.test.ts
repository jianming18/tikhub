import "reflect-metadata";
import { createHash, createHmac, randomUUID } from "node:crypto";
import { NestFactory } from "@nestjs/core";
import {
  accountGroups,
  adminAuditLogs,
  createDb,
  jobs,
  mediaFiles,
  platformRecorder,
  platformRequests,
  publishRecords,
  quotaTiers,
  socialAccounts,
  storageNodes,
  systemSettings,
  users,
  webErrors,
  youtubeRevocations,
} from "@tikhub/db";
import {
  accountDetailsSchema,
  accountGroupsPageSchema,
  accountListSchema,
  accountProfileResultSchema,
  creatorInfoSchema,
  deletedResourceSchema,
  disconnectResultSchema,
  ERROR_CODES,
  jobStatusSchema,
  jobTypeSchema,
  legalVersions,
  mediaFileStatusSchema,
  mediaMetadataStatusSchema,
  platformSchema,
  publishStatusSchema,
  socialAccountSchema,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import {
  decryptSecret,
  encryptJson,
  encryptSecret,
} from "@tikhub/shared/server";
import { and, eq, inArray, isNull } from "drizzle-orm";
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

const databaseUrl = process.env.TIKHUB_OAUTH_TEST_DATABASE_URL;
const setupToken = process.env.SETUP_TOKEN;
const master = process.env.ENCRYPTION_MASTER_KEY;
const authSecret = process.env.BETTER_AUTH_SECRET;
const redisCore = process.env.REDIS_CORE_URL;
const redisCache = process.env.REDIS_CACHE_URL;
const webOrigin =
  process.env.TIKHUB_AUTH_TEST_ORIGIN ?? "http://127.0.0.1:3102";
const run = Boolean(
  databaseUrl && setupToken && master && authSecret && redisCore && redisCache,
);
const password = "Integration-password!2026";
const consent = {
  acceptedPolicies: true,
  termsVersion: legalVersions.terms,
  privacyVersion: legalVersions.privacy,
  confirmPassword: password,
};
const { youtube, tiktok } = platformSchema.enum;
const accountStatus = socialAccountStatusSchema.enum;
const publishStatus = publishStatusSchema.enum;
const jobType = jobTypeSchema.enum;
const jobStatus = jobStatusSchema.enum;
const mediaStatus = mediaFileStatusSchema.enum;
const metadataStatus = mediaMetadataStatusSchema.enum;

let apiOrigin = "";

function api(
  path: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
    headers?: Record<string, string>;
  } = {},
) {
  const { method = "GET", cookie, body, headers = {} } = options;
  return fetch(new URL(path, apiOrigin), {
    method,
    redirect: "manual",
    headers: {
      ...(cookie ? { cookie } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function apiWithOrigin(
  path: string,
  options: {
    method?: string;
    cookie?: string;
    body?: unknown;
    origin?: string | null;
    headers?: Record<string, string>;
  } = {},
) {
  const { origin = webOrigin, ...rest } = options;
  return api(path, {
    ...rest,
    headers: {
      ...(origin === null ? {} : { origin }),
      ...rest.headers,
    },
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

function oauthCookie(response: Response, platform: string) {
  const cookie = response.headers
    .getSetCookie()
    .find((part) => part.startsWith(`tikhub_oauth_${platform}=`));
  expect(cookie).toBeDefined();
  return cookie ?? "";
}

function cookieValue(cookie: string) {
  return cookie.split(";")[0]?.split("=")[1] ?? "";
}

describe.runIf(run)("AccountsModule API with PostgreSQL", () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  let db: ReturnType<typeof createDb>;
  let suffix = "";
  let adminId = "";
  let adminCookie = "";
  let ownerId = "";
  let ownerEmail = "";
  let ownerName = "";
  let ownerCookie = "";
  let otherId = "";
  let otherEmail = "";
  let otherName = "";
  let otherCookie = "";
  let limitedId = "";
  let limitedCookie = "";
  let pendingId = "";
  let pendingCookie = "";
  let limitedTierId = "";
  let nodeId = "";
  const realFetch = globalThis.fetch;
  let platformFetch:
    | ((
        url: URL,
        init?: RequestInit,
      ) => Response | undefined | Promise<Response | undefined>)
    | undefined;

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
    process.env.REDIS_KEY_PREFIX = "tikhub_it_accounts";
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
    db = createDb(databaseUrl);

    await cleanup();
    await db
      .update(quotaTiers)
      .set({ maxAccounts: 100, maxDailyPublishes: 1000 })
      .where(eq(quotaTiers.isDefault, true));
    suffix = randomUUID().slice(0, 8);
    ownerName = `Owner ${suffix}`;
    ownerEmail = `owner-${suffix}@example.test`;
    otherName = `Other ${suffix}`;
    otherEmail = `other-${suffix}@example.test`;

    const setup = await apiWithOrigin("/api/setup/admin", {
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
    adminCookie = sessionCookie(setup);
    const [admin] = await db
      .select()
      .from(users)
      .where(eq(users.email, `admin-${suffix}@example.test`));
    adminId = admin.id;

    const owner = await signUp(ownerName, ownerEmail);
    ownerId = owner.id;
    ownerCookie = owner.cookie;
    const other = await signUp(otherName, otherEmail);
    otherId = other.id;
    otherCookie = other.cookie;
    const limited = await signUp(
      `Limited ${suffix}`,
      `limited-${suffix}@example.test`,
    );
    limitedId = limited.id;
    limitedCookie = limited.cookie;
    const pending = await signUp(
      `Pending ${suffix}`,
      `pending-${suffix}@example.test`,
    );
    pendingId = pending.id;
    pendingCookie = pending.cookie;

    limitedTierId = randomUUID();
    await db.insert(quotaTiers).values({
      id: limitedTierId,
      name: `Limited ${suffix}`,
      isDefault: false,
      maxAccounts: 1,
      maxDailyPublishes: 10,
      maxStorageBytes: 5n * 1024n * 1024n * 1024n,
      maxFileSizeBytes: 1024n * 1024n * 1024n,
    });
    await db
      .update(users)
      .set({ tierId: limitedTierId })
      .where(eq(users.id, limitedId));
    await db
      .update(users)
      .set({ policiesAcceptedAt: null })
      .where(eq(users.id, pendingId));

    nodeId = randomUUID();
    await db.insert(storageNodes).values({
      id: nodeId,
      name: `node-${suffix}`,
      accountId: `account-${suffix}`,
      analyticsEncrypted: encryptSecret("{}", master),
      bucket: "test-bucket",
      accessKeyEncrypted: encryptSecret("access-key", master),
      secretKeyEncrypted: encryptSecret("secret-key", master),
      periodStart: new Date(Date.now() - 86_400_000),
      periodEnd: new Date(Date.now() + 86_400_000),
    });
    await db.insert(systemSettings).values([
      {
        key: "platform_youtube",
        valueJson: { clientId: "youtube-client-id" },
        secretsEncrypted: encryptJson(
          { clientSecret: "youtube-client-secret" },
          master,
        ),
      },
      {
        key: "platform_tiktok",
        valueJson: { clientId: "tiktok-client-key" },
        secretsEncrypted: encryptJson(
          { clientSecret: "tiktok-client-secret" },
          master,
        ),
      },
    ]);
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

  async function cleanup() {
    if (!db) return;
    await db.delete(adminAuditLogs);
    await db.delete(jobs);
    await db.delete(publishRecords);
    await db.delete(mediaFiles);
    await db.delete(socialAccounts);
    await db.delete(users);
    await db.delete(platformRequests);
    await db.delete(webErrors);
    await db
      .delete(systemSettings)
      .where(
        inArray(systemSettings.key, ["platform_youtube", "platform_tiktok"]),
      );
    await db.delete(storageNodes);
    await db.delete(quotaTiers).where(eq(quotaTiers.isDefault, false));
  }

  async function signUp(name: string, email: string) {
    const response = await apiWithOrigin("/api/auth/sign-up/email", {
      method: "POST",
      body: { ...consent, name, email, password },
    });
    expect(response.status, await response.clone().text()).toBe(201);
    const login = await apiWithOrigin("/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password },
    });
    expect(login.status, await login.clone().text()).toBe(200);
    const cookie = sessionCookie(login);
    const [user] = await db.select().from(users).where(eq(users.email, email));
    return { id: user.id, cookie };
  }

  async function newAccount(
    owner: string,
    overrides: Partial<typeof socialAccounts.$inferInsert> = {},
  ) {
    const id = randomUUID();
    const now = new Date();
    await db.insert(socialAccounts).values({
      id,
      userId: owner,
      platform: youtube,
      platformAccountId: `yt-${id}`,
      username: `user-${id.slice(0, 8)}`,
      displayName: `Display ${id.slice(0, 8)}`,
      avatarUrl: "https://example.test/avatar.png",
      status: accountStatus.active,
      accessTokenEncrypted: encryptSecret("access-token", master ?? ""),
      refreshTokenEncrypted: encryptSecret("refresh-token", master ?? ""),
      grantedScopes: [
        "https://www.googleapis.com/auth/youtube.readonly",
        "https://www.googleapis.com/auth/youtube.upload",
      ],
      tokenExpiresAt: new Date(now.getTime() + 3_600_000),
      nextAuthorizationCheckAt: new Date(now.getTime() + 86_400_000),
      nextSyncAt: new Date(now.getTime() + 3_600_000),
      ...overrides,
    });
    return id;
  }

  async function newMedia(
    owner: string,
    overrides: Partial<typeof mediaFiles.$inferInsert> = {},
  ) {
    const id = randomUUID();
    await db.insert(mediaFiles).values({
      id,
      userId: owner,
      storageNodeId: nodeId,
      objectKey: `objects/${id}.mp4`,
      originalFilename: "video.mp4",
      mimeType: "video/mp4",
      sizeBytes: 1024n,
      status: mediaStatus.ready,
      metadataStatus: metadataStatus.ready,
      ...overrides,
    });
    return id;
  }

  async function newPublish(
    owner: string,
    accountId: string,
    mediaId: string,
    platform: typeof youtube | typeof tiktok,
    status: (typeof publishStatus)[keyof typeof publishStatus],
    overrides: Partial<typeof publishRecords.$inferInsert> = {},
  ) {
    const id = randomUUID();
    const scheduledAt =
      status === publishStatus.draft
        ? null
        : (overrides.scheduledAt ?? new Date(Date.now() + 3_600_000));
    await db.insert(publishRecords).values({
      id,
      userId: owner,
      socialAccountId: accountId,
      mediaFileId: mediaId,
      platform,
      status,
      scheduledAt,
      quotaDate: scheduledAt ? scheduledAt.toISOString().slice(0, 10) : null,
      ...overrides,
    });
    return id;
  }

  async function newJob(
    type: (typeof jobType)[keyof typeof jobType],
    payload: Record<string, unknown>,
    dedupeKey?: string,
    status: (typeof jobStatus)[keyof typeof jobStatus] = jobStatus.queued,
  ) {
    const id = randomUUID();
    await db.insert(jobs).values({
      id,
      type,
      payload,
      dedupeKey,
      status,
      runAt: new Date(),
    });
    return id;
  }

  function youtubeTokenReply() {
    return Response.json({
      access_token: "youtube-access",
      refresh_token: "youtube-refresh",
      expires_in: 3600,
      scope:
        "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload",
    });
  }

  function youtubeIdentityReply(channelId: string) {
    return Response.json({
      items: [
        {
          id: channelId,
          snippet: {
            title: "YouTube Channel",
            customUrl: "@youtubechannel",
            description: "Channel description",
            thumbnails: { default: { url: "https://example.test/yt.png" } },
          },
          statistics: {
            subscriberCount: "10",
            viewCount: "20",
            videoCount: "3",
          },
          contentDetails: { relatedPlaylists: { uploads: "UU123" } },
        },
      ],
    });
  }

  function tiktokTokenReply() {
    return Response.json({
      access_token: "tiktok-access",
      refresh_token: "tiktok-refresh",
      expires_in: 3600,
      scope:
        "user.info.basic,user.info.profile,user.info.stats,video.publish,video.list",
    });
  }

  function tiktokIdentityReply(openId: string) {
    return Response.json({
      error: { code: "ok" },
      data: {
        user: {
          open_id: openId,
          display_name: "TikTok User",
          username: "tiktokuser",
          avatar_url: "https://example.test/tt.png",
          bio_description: "TikTok bio",
          profile_deep_link: "https://www.tiktok.com/@tiktokuser",
          is_verified: true,
          follower_count: 5,
          following_count: 2,
          likes_count: 7,
          video_count: 4,
        },
      },
    });
  }

  function creatorInfoReply() {
    return Response.json({
      error: { code: "ok" },
      data: {
        creator_nickname: "Creator",
        privacy_level_options: ["PUBLIC_TO_EVERYONE", "SELF_ONLY"],
        comment_disabled: false,
        duet_disabled: true,
        stitch_disabled: true,
        max_video_post_duration_sec: 20,
      },
    });
  }

  async function startOAuth(
    cookie: string,
    platform: string,
    options: {
      accountId?: string;
      accept?: string;
      origin?: string | null;
    } = {},
  ) {
    const query = options.accountId
      ? `?accountId=${encodeURIComponent(options.accountId)}`
      : "";
    return apiWithOrigin(`/api/accounts/oauth/${platform}/start${query}`, {
      cookie,
      origin: options.origin,
      headers: options.accept ? { accept: options.accept } : {},
    });
  }

  async function callbackOAuth(
    cookie: string,
    platform: string,
    state: string,
    code = "test-code",
    extra = "",
  ) {
    return api(
      `/api/accounts/oauth/${platform}/callback?state=${encodeURIComponent(state)}&code=${encodeURIComponent(code)}${extra}`,
      { cookie: `${cookie}; tikhub_oauth_${platform}=${state}` },
    );
  }

  it("enforces authentication, admin scope, consent and origin boundaries", async () => {
    const anonymous = await api("/api/accounts");
    await expectError(
      anonymous,
      401,
      ERROR_CODES.UNAUTHORIZED,
      "A session is required",
    );
    expect(anonymous.headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(anonymous.headers.get("x-frame-options")).toBe("DENY");
    expect(anonymous.headers.get("x-content-type-options")).toBe("nosniff");
    await expectError(
      await apiWithOrigin("/api/accounts/groups", {
        method: "POST",
        body: { name: "x" },
      }),
      401,
      ERROR_CODES.UNAUTHORIZED,
      "A session is required",
    );
    await expectError(
      await api("/api/accounts?scope=all", { cookie: ownerCookie }),
      403,
      ERROR_CODES.FORBIDDEN,
      "Administrator access required",
    );
    await expectError(
      await apiWithOrigin("/api/accounts/groups", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "x" },
        origin: null,
        headers: { "sec-fetch-site": "cross-site" },
      }),
      403,
      ERROR_CODES.FORBIDDEN,
      "Request origin is not allowed",
    );
    await expectError(
      await apiWithOrigin("/api/accounts/groups", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "x" },
        origin: "https://evil.test",
      }),
      403,
      ERROR_CODES.FORBIDDEN,
      "Request origin is not allowed",
    );
    await expectError(
      await api("/api/accounts", { cookie: pendingCookie }),
      403,
      ERROR_CODES.POLICY_CONSENT_REQUIRED,
      "Review the current policies",
    );
    await expectError(
      await apiWithOrigin("/api/accounts/groups", {
        method: "POST",
        cookie: pendingCookie,
        body: { name: "x" },
      }),
      403,
      ERROR_CODES.POLICY_CONSENT_REQUIRED,
      "Review the current policies",
    );
    await expectError(
      await api("/api/accounts/oauth/youtube/callback?state=x&code=y", {
        cookie: pendingCookie,
      }),
      403,
      ERROR_CODES.POLICY_CONSENT_REQUIRED,
      "Review the current policies",
    );
    await expectError(
      await apiWithOrigin("/api/accounts/missing", {
        method: "DELETE",
        cookie: pendingCookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Platform account was not found",
    );
    await expectError(
      await api("/api/accounts?groupId=", { cookie: ownerCookie }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid request parameters",
    );
    await expectError(
      await api("/api/accounts/oauth/unknown/start", { cookie: ownerCookie }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid request parameters",
    );
    await expectError(
      await apiWithOrigin("/api/accounts/oauth/tiktok/start", {
        method: "POST",
        cookie: ownerCookie,
        body: {},
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource not found",
    );
    await expectError(
      await startOAuth(ownerCookie, "youtube", { origin: "https://evil.test" }),
      403,
      ERROR_CODES.FORBIDDEN,
      "Request origin is not allowed",
    );
    const adminAll = await api("/api/accounts?scope=all", {
      cookie: adminCookie,
    });
    expect(adminAll.status).toBe(200);
    expect(adminAll.headers.get("cache-control")).toBe("private, no-store");
    const adminDefault = await api("/api/accounts", { cookie: adminCookie });
    expect(adminDefault.status).toBe(200);
  });

  it("lists owned and site-wide accounts with traffic, search and group filters", async () => {
    const base = Date.now() - 10_000;
    const acc1 = await newAccount(ownerId, {
      alias: "Alpha",
      displayName: "Owner Channel",
      username: "ownerchan",
      createdAt: new Date(base),
      updatedAt: new Date(base),
    });
    const acc2 = await newAccount(ownerId, {
      platform: tiktok,
      platformAccountId: `tt-${randomUUID()}`,
      status: accountStatus.reauth_required,
      grantedScopes: null,
      tokenExpiresAt: null,
      createdAt: new Date(base + 1000),
      updatedAt: new Date(base + 1000),
    });
    const acc3 = await newAccount(ownerId, {
      status: accountStatus.disconnected,
      createdAt: new Date(base + 2000),
      updatedAt: new Date(base + 2000),
    });
    const otherAcc = await newAccount(otherId, {
      alias: "Other Alias",
      displayName: "Other Channel",
      username: "otherchan",
      createdAt: new Date(base + 3000),
      updatedAt: new Date(base + 3000),
    });

    const now = new Date();
    const yesterday = new Date(now.getTime() - 86_400_000);
    const samples = [
      {
        id: randomUUID(),
        occurredAt: now,
        endpoint: "video_list" as const,
        outcome: "success" as const,
        elapsedMs: 10,
      },
      {
        id: randomUUID(),
        occurredAt: now,
        endpoint: "video_list" as const,
        outcome: "limited" as const,
        elapsedMs: 20,
      },
      {
        id: randomUUID(),
        occurredAt: now,
        endpoint: "video_list" as const,
        outcome: "network" as const,
        elapsedMs: 30,
      },
      {
        id: randomUUID(),
        occurredAt: now,
        endpoint: "video_chunk" as const,
        outcome: "success" as const,
        elapsedMs: 40,
      },
      {
        id: randomUUID(),
        occurredAt: yesterday,
        endpoint: "video_list" as const,
        outcome: "success" as const,
        elapsedMs: 50,
      },
    ];
    const record = platformRecorder(db, youtube, acc1);
    await record(samples);
    await record(samples);
    await platformRecorder(
      db,
      youtube,
      otherAcc,
    )([
      {
        id: randomUUID(),
        occurredAt: now,
        endpoint: "video_list" as const,
        outcome: "success" as const,
        elapsedMs: 99,
      },
    ]);

    const own = await api("/api/accounts", { cookie: ownerCookie });
    const ownData = await expectOk(own);
    const ownList = accountListSchema.parse(ownData);
    expect(ownList.map((item) => item.id)).toEqual([acc1, acc2]);
    expect(ownList.some((item) => item.id === acc3)).toBe(false);
    expect(ownList.some((item) => item.id === otherAcc)).toBe(false);
    expect(ownList[0]).toMatchObject({
      id: acc1,
      profile: { groupId: null, alias: "Alpha", notes: null },
      displayName: "Owner Channel",
      username: "ownerchan",
      grantedScopes: [
        "https://www.googleapis.com/auth/youtube.readonly",
        "https://www.googleapis.com/auth/youtube.upload",
      ],
      tokenExpiresAt: expect.any(String),
      traffic: {
        requests: 3,
        averageMs: 20,
        limited: 1,
        chunks: 1,
        lastSuccessAt: now.toISOString(),
      },
    });
    expect(ownList[0]?.owner).toBeUndefined();
    expect(ownList[1]).toMatchObject({
      id: acc2,
      traffic: {
        requests: null,
        averageMs: null,
        limited: null,
        chunks: null,
        lastSuccessAt: null,
      },
    });
    const ownText = JSON.stringify(ownData);
    expect(ownText).not.toContain("accessTokenEncrypted");
    expect(ownText).not.toContain("refreshTokenEncrypted");
    expect(own.headers.get("referrer-policy")).toBe(
      "strict-origin-when-cross-origin",
    );

    const ignoredSearch = await api("/api/accounts?search=does-not-exist", {
      cookie: ownerCookie,
    });
    expect(
      accountListSchema.parse(await expectOk(ignoredSearch)).map((a) => a.id),
    ).toEqual([acc1, acc2]);

    const adminList = await api("/api/accounts", { cookie: adminCookie });
    const adminData = accountListSchema.parse(await expectOk(adminList));
    expect(adminData.map((item) => item.id)).toEqual([acc1, acc2, otherAcc]);
    expect(adminData.find((item) => item.id === acc1)?.owner).toEqual({
      id: ownerId,
      name: ownerName,
      email: ownerEmail,
    });
    expect(adminData.find((item) => item.id === otherAcc)?.owner).toEqual({
      id: otherId,
      name: otherName,
      email: otherEmail,
    });

    for (const [term, expected] of [
      [ownerEmail, [acc1, acc2]],
      [ownerName, [acc1, acc2]],
      ["Alpha", [acc1]],
      ["ownerchan", [acc1]],
      ["Owner Channel", [acc1]],
      ["youtube", [acc1, otherAcc]],
      [otherName, [otherAcc]],
      ["  Alpha  ", [acc1]],
      ["%", []],
    ] as const) {
      const response = await api(
        `/api/accounts?search=${encodeURIComponent(term)}`,
        { cookie: adminCookie },
      );
      const data = accountListSchema.parse(await expectOk(response));
      expect(
        data.map((item) => item.id),
        term,
      ).toEqual([...expected]);
    }

    const group = await expectOk(
      await apiWithOrigin("/api/accounts/groups", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Filter Group" },
      }),
      201,
    );
    await expectOk(
      await apiWithOrigin(`/api/accounts/${acc1}/profile`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: { groupId: group.id },
      }),
    );
    const filtered = await api(
      `/api/accounts?groupId=${encodeURIComponent(group.id)}`,
      { cookie: ownerCookie },
    );
    expect(
      accountListSchema.parse(await expectOk(filtered)).map((a) => a.id),
    ).toEqual([acc1]);
    const adminFiltered = await api(
      `/api/accounts?groupId=${encodeURIComponent(group.id)}`,
      { cookie: adminCookie },
    );
    const adminFilteredData = accountListSchema.parse(
      await expectOk(adminFiltered),
    );
    expect(adminFilteredData.map((a) => a.id)).toEqual([acc1]);
    expect(adminFilteredData[0]?.owner?.id).toBe(ownerId);
    const otherGroup = await expectOk(
      await apiWithOrigin("/api/accounts/groups", {
        method: "POST",
        cookie: otherCookie,
        body: { name: "Other Group" },
      }),
      201,
    );
    await expectError(
      await api(`/api/accounts?groupId=${encodeURIComponent(otherGroup.id)}`, {
        cookie: ownerCookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    const adminMissingGroup = await api(
      `/api/accounts?groupId=${encodeURIComponent(randomUUID())}`,
      { cookie: adminCookie },
    );
    expect(accountListSchema.parse(await expectOk(adminMissingGroup))).toEqual(
      [],
    );
  });

  it("manages account groups with pagination, duplicate names and ownership", async () => {
    await db.delete(accountGroups).where(eq(accountGroups.userId, ownerId));
    const created = await apiWithOrigin("/api/accounts/groups", {
      method: "POST",
      cookie: ownerCookie,
      body: { name: "  Main  " },
    });
    const main = await expectOk(created, 201);
    expect(main).toMatchObject({ name: "Main", accountCount: 0 });
    expect(main.createdAt).toEqual(expect.any(String));
    expect(main.updatedAt).toEqual(expect.any(String));
    await expectError(
      await apiWithOrigin("/api/accounts/groups", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "mAiN" },
      }),
      409,
      ERROR_CODES.NAME_ALREADY_EXISTS,
      "Name already exists",
    );
    const duplicate = await apiWithOrigin("/api/accounts/groups", {
      method: "POST",
      cookie: ownerCookie,
      body: { name: "main" },
    });
    expect((await duplicate.json()).error.details).toEqual({ field: "name" });
    await expectError(
      await apiWithOrigin("/api/accounts/groups", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "   " },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    await expectError(
      await apiWithOrigin("/api/accounts/groups", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Extra", extra: true },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    const team = await expectOk(
      await apiWithOrigin("/api/accounts/groups", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Team" },
      }),
      201,
    );

    const list = await api("/api/accounts/groups", { cookie: ownerCookie });
    const page = accountGroupsPageSchema.parse(await expectOk(list));
    expect(page.items.map((item) => item.name)).toEqual(["Main", "Team"]);
    expect(page.pagination).toEqual({
      page: 1,
      pageSize: 20,
      total: 2,
      totalPages: 1,
    });
    const first = accountGroupsPageSchema.parse(
      await expectOk(
        await api("/api/accounts/groups?page=1&pageSize=1", {
          cookie: ownerCookie,
        }),
      ),
    );
    expect(first.items.map((item) => item.name)).toEqual(["Main"]);
    expect(first.pagination).toEqual({
      page: 1,
      pageSize: 1,
      total: 2,
      totalPages: 2,
    });
    const second = accountGroupsPageSchema.parse(
      await expectOk(
        await api("/api/accounts/groups?page=2&pageSize=1", {
          cookie: ownerCookie,
        }),
      ),
    );
    expect(second.items.map((item) => item.name)).toEqual(["Team"]);
    await expectError(
      await api("/api/accounts/groups?page=0", { cookie: ownerCookie }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid request parameters",
    );

    const got = await expectOk(
      await api(`/api/accounts/groups/${main.id}`, { cookie: ownerCookie }),
    );
    expect(got).toMatchObject({ id: main.id, name: "Main", accountCount: 0 });
    await expectError(
      await api(`/api/accounts/groups/${main.id}`, { cookie: otherCookie }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    await expectError(
      await api(`/api/accounts/groups/${main.id}`, { cookie: adminCookie }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    const renamed = await expectOk(
      await apiWithOrigin(`/api/accounts/groups/${team.id}`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: { name: "Team Renamed" },
      }),
    );
    expect(renamed).toMatchObject({ id: team.id, name: "Team Renamed" });
    await expectError(
      await apiWithOrigin(`/api/accounts/groups/${team.id}`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: { name: "main" },
      }),
      409,
      ERROR_CODES.NAME_ALREADY_EXISTS,
      "Name already exists",
    );
    await expectError(
      await apiWithOrigin(`/api/accounts/groups/${team.id}`, {
        method: "PATCH",
        cookie: otherCookie,
        body: { name: "Other Rename" },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );

    const account = await newAccount(ownerId);
    await expectOk(
      await apiWithOrigin(`/api/accounts/${account}/profile`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: { groupId: main.id },
      }),
    );
    const withMember = await expectOk(
      await api(`/api/accounts/groups/${main.id}`, { cookie: ownerCookie }),
    );
    expect(withMember.accountCount).toBe(1);
    const deleted = await expectOk(
      await apiWithOrigin(`/api/accounts/groups/${main.id}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
    );
    expect(deletedResourceSchema.parse(deleted)).toEqual({
      deletedId: main.id,
    });
    const [accountRow] = await db
      .select({ groupId: socialAccounts.groupId })
      .from(socialAccounts)
      .where(eq(socialAccounts.id, account));
    expect(accountRow?.groupId).toBeNull();
    await expectError(
      await api(`/api/accounts/groups/${main.id}`, { cookie: ownerCookie }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    await expectError(
      await apiWithOrigin(`/api/accounts/groups/${team.id}`, {
        method: "DELETE",
        cookie: otherCookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    const adminGroups = accountGroupsPageSchema.parse(
      await expectOk(
        await api("/api/accounts/groups", { cookie: adminCookie }),
      ),
    );
    expect(adminGroups.items).toEqual([]);
    const adminCreated = await expectOk(
      await apiWithOrigin("/api/accounts/groups", {
        method: "POST",
        cookie: adminCookie,
        body: { name: "Admin Group" },
      }),
      201,
    );
    expect(adminCreated.name).toBe("Admin Group");
    const ownerGroups = accountGroupsPageSchema.parse(
      await expectOk(
        await api("/api/accounts/groups", { cookie: ownerCookie }),
      ),
    );
    expect(ownerGroups.items.map((item) => item.name)).toEqual([
      "Team Renamed",
    ]);
  });

  it("updates profiles, pauses and resumes accounts with admin audit", async () => {
    const group = await expectOk(
      await apiWithOrigin("/api/accounts/groups", {
        method: "POST",
        cookie: ownerCookie,
        body: { name: "Profile Group" },
      }),
      201,
    );
    const foreignGroup = await expectOk(
      await apiWithOrigin("/api/accounts/groups", {
        method: "POST",
        cookie: otherCookie,
        body: { name: "Foreign Group" },
      }),
      201,
    );
    const account = await newAccount(ownerId);
    const updated = await expectOk(
      await apiWithOrigin(`/api/accounts/${account}/profile`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: {
          groupId: group.id,
          alias: "  Team A  ",
          notes: "  Local notes  ",
        },
      }),
    );
    expect(accountProfileResultSchema.parse(updated)).toEqual({
      id: account,
      profile: {
        groupId: group.id,
        alias: "Team A",
        notes: "Local notes",
      },
    });
    const [row] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, account));
    expect(row).toMatchObject({
      groupId: group.id,
      alias: "Team A",
      notes: "Local notes",
    });
    await expectError(
      await apiWithOrigin(`/api/accounts/${account}/profile`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: { alias: "   " },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    await expectError(
      await apiWithOrigin(`/api/accounts/${account}/profile`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: { timezone: "Asia/Shanghai" },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    await expectError(
      await apiWithOrigin(`/api/accounts/${account}/profile`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: { groupId: foreignGroup.id },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    await expectError(
      await apiWithOrigin(`/api/accounts/${account}/profile`, {
        method: "PATCH",
        cookie: otherCookie,
        body: { alias: "Stolen" },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    const cleared = await expectOk(
      await apiWithOrigin(`/api/accounts/${account}/profile`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: { groupId: null },
      }),
    );
    expect(cleared.profile.groupId).toBeNull();
    const adminUpdated = await expectOk(
      await apiWithOrigin(`/api/accounts/${account}/profile`, {
        method: "PATCH",
        cookie: adminCookie,
        body: { alias: "Admin alias" },
      }),
    );
    expect(adminUpdated.profile.alias).toBe("Admin alias");
    const audit = await db
      .select()
      .from(adminAuditLogs)
      .where(eq(adminAuditLogs.targetId, account));
    expect(audit).toContainEqual(
      expect.objectContaining({
        actorUserId: adminId,
        actionType: "update_account",
        targetType: "social_account",
        targetId: account,
        changeSummary: { ownerId },
      }),
    );

    const blocked = await newAccount(ownerId);
    const media = await newMedia(ownerId);
    await newPublish(ownerId, blocked, media, youtube, publishStatus.queued);
    await expectError(
      await apiWithOrigin(`/api/accounts/${blocked}`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: { paused: true },
      }),
      409,
      ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
      "Publication queued or running",
    );
    const [stillActive] = await db
      .select({ paused: socialAccounts.paused })
      .from(socialAccounts)
      .where(eq(socialAccounts.id, blocked));
    expect(stillActive?.paused).toBe(false);

    const pausable = await newAccount(ownerId);
    const paused = await apiWithOrigin(`/api/accounts/${pausable}`, {
      method: "PATCH",
      cookie: ownerCookie,
      body: { paused: true },
    });
    expect(await expectOk(paused)).toBeNull();
    const [pausedRow] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, pausable));
    expect(pausedRow?.paused).toBe(true);
    expect(pausedRow?.nextSyncAt).toBeNull();
    expect(
      await expectOk(
        await apiWithOrigin(`/api/accounts/${pausable}`, {
          method: "PATCH",
          cookie: ownerCookie,
          body: { paused: true },
        }),
      ),
    ).toBeNull();
    expect(
      await expectOk(
        await apiWithOrigin(`/api/accounts/${pausable}`, {
          method: "PATCH",
          cookie: ownerCookie,
          body: { paused: false },
        }),
      ),
    ).toBeNull();
    const [resumedRow] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, pausable));
    expect(resumedRow?.paused).toBe(false);
    expect(resumedRow?.nextSyncAt).toBeInstanceOf(Date);
    const firstNextSync = resumedRow?.nextSyncAt?.getTime();
    expect(
      await expectOk(
        await apiWithOrigin(`/api/accounts/${pausable}`, {
          method: "PATCH",
          cookie: ownerCookie,
          body: { paused: false },
        }),
      ),
    ).toBeNull();
    const [resumedAgain] = await db
      .select({ nextSyncAt: socialAccounts.nextSyncAt })
      .from(socialAccounts)
      .where(eq(socialAccounts.id, pausable));
    expect(resumedAgain?.nextSyncAt?.getTime()).toBe(firstNextSync);

    const inactive = await newAccount(ownerId, {
      status: accountStatus.reauth_required,
    });
    await expectOk(
      await apiWithOrigin(`/api/accounts/${inactive}`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: { paused: true },
      }),
    );
    await expectOk(
      await apiWithOrigin(`/api/accounts/${inactive}`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: { paused: false },
      }),
    );
    const [inactiveRow] = await db
      .select({ nextSyncAt: socialAccounts.nextSyncAt })
      .from(socialAccounts)
      .where(eq(socialAccounts.id, inactive));
    expect(inactiveRow?.nextSyncAt).toBeNull();

    await expectOk(
      await apiWithOrigin(`/api/accounts/${pausable}`, {
        method: "PATCH",
        cookie: adminCookie,
        body: { paused: true },
      }),
    );
    await expectOk(
      await apiWithOrigin(`/api/accounts/${pausable}`, {
        method: "PATCH",
        cookie: adminCookie,
        body: { paused: false },
      }),
    );
    const pauseAudit = await db
      .select()
      .from(adminAuditLogs)
      .where(eq(adminAuditLogs.targetId, pausable));
    expect(pauseAudit.map((entry) => entry.actionType)).toEqual(
      expect.arrayContaining(["pause_account", "resume_account"]),
    );
    expect(pauseAudit.every((entry) => entry.actorUserId === adminId)).toBe(
      true,
    );
    expect(pauseAudit[0]?.changeSummary).toEqual({ ownerId });

    await expectError(
      await apiWithOrigin(`/api/accounts/${pausable}`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: { paused: "yes" },
      }),
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    await expectError(
      await apiWithOrigin(`/api/accounts/${pausable}`, {
        method: "PATCH",
        cookie: otherCookie,
        body: { paused: true },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    await expectError(
      await apiWithOrigin(`/api/accounts/${randomUUID()}`, {
        method: "PATCH",
        cookie: ownerCookie,
        body: { paused: true },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
  });

  it("returns account details with sync, authorization and publish summaries", async () => {
    const now = Date.now();
    const account = await newAccount(ownerId, {
      status: accountStatus.reauth_required,
      videoCursor: "cursor-1",
      lastSyncFailedAt: new Date(now - 7_200_000),
      lastSyncedAt: new Date(now - 3_600_000),
      nextSyncAt: new Date(now + 3_600_000),
      grantedScopes: ["scope-a", "scope-b"],
      tokenExpiresAt: new Date(now + 7_200_000),
      avatarUrl: "https://example.test/avatar.png",
    });
    const media = await newMedia(ownerId);
    const draft = await newPublish(
      ownerId,
      account,
      media,
      youtube,
      publishStatus.draft,
      { updatedAt: new Date(now - 60_000) },
    );
    const published = await newPublish(
      ownerId,
      account,
      media,
      youtube,
      publishStatus.published,
      {
        scheduledAt: new Date(now - 7_200_000),
        updatedAt: new Date(now - 3_600_000),
      },
    );
    const failed = await newPublish(
      ownerId,
      account,
      media,
      youtube,
      publishStatus.failed,
      {
        scheduledAt: new Date(now - 10_800_000),
        updatedAt: new Date(now - 7_200_000),
      },
    );
    const queuedWithJob = await newPublish(
      ownerId,
      account,
      media,
      youtube,
      publishStatus.queued,
      {
        scheduledAt: new Date(now + 3_600_000),
        updatedAt: new Date(now - 1_800_000),
      },
    );
    await newJob(
      jobType.publish_video,
      { publishRecordId: queuedWithJob, userId: ownerId },
      `publish:${queuedWithJob}`,
    );
    const queuedWithoutJob = await newPublish(
      ownerId,
      account,
      media,
      youtube,
      publishStatus.queued,
      {
        scheduledAt: new Date(now + 7_200_000),
        updatedAt: new Date(now - 600_000),
      },
    );

    const response = await api(`/api/accounts/${account}/details`, {
      cookie: ownerCookie,
    });
    const data = accountDetailsSchema.parse(await expectOk(response));
    expect(data.account).toEqual({
      id: account,
      platform: youtube,
      username: expect.any(String),
      displayName: expect.any(String),
      avatarUrl: "https://example.test/avatar.png",
      status: accountStatus.reauth_required,
    });
    expect(data.profile).toEqual({ groupId: null, alias: null, notes: null });
    expect(data.sync).toEqual({
      historyPending: true,
      lastSyncFailedAt: new Date(now - 7_200_000).toISOString(),
      lastSyncedAt: new Date(now - 3_600_000).toISOString(),
      nextSyncAt: new Date(now + 3_600_000).toISOString(),
    });
    expect(data.authorization).toEqual({
      status: accountStatus.reauth_required,
      grantedScopes: ["scope-a", "scope-b"],
      expiresAt: new Date(now + 7_200_000).toISOString(),
      canReauthorize: true,
    });
    expect(data.recentPublishes.map((item) => item.id)).toEqual([
      queuedWithoutJob,
      queuedWithJob,
      published,
      failed,
    ]);
    expect(data.recentPublishes.some((item) => item.id === draft)).toBe(false);
    expect(data.upcomingPublishes.map((item) => item.id)).toEqual([
      queuedWithJob,
    ]);
    expect(data.upcomingPublishes[0]?.scheduledAt).toBe(
      new Date(now + 3_600_000).toISOString(),
    );
    expect(JSON.stringify(data)).not.toContain("accessTokenEncrypted");
    expect(JSON.stringify(data)).not.toContain("refreshTokenEncrypted");

    const adminDetails = await api(`/api/accounts/${account}/details`, {
      cookie: adminCookie,
    });
    expect(
      accountDetailsSchema.parse(await expectOk(adminDetails)).account.id,
    ).toBe(account);
    await expectError(
      await api(`/api/accounts/${account}/details`, { cookie: otherCookie }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    await expectError(
      await api(`/api/accounts/${randomUUID()}/details`, {
        cookie: ownerCookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
    await expectError(
      await api(`/api/accounts/${randomUUID()}/details`, {
        cookie: adminCookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource was not found",
    );
  });

  it("syncs accounts with cooldown, state checks and admin audit", async () => {
    const account = await newAccount(ownerId);
    const response = await apiWithOrigin(`/api/accounts/${account}/sync`, {
      method: "POST",
      cookie: ownerCookie,
    });
    const synced = socialAccountSchema.parse(await expectOk(response));
    expect(synced.id).toBe(account);
    const [job] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.dedupeKey, `sync:account:${account}`));
    expect(job).toMatchObject({
      type: jobType.sync_account,
      status: jobStatus.queued,
      payload: { socialAccountId: account, userId: ownerId },
    });
    await expectError(
      await apiWithOrigin(`/api/accounts/${account}/sync`, {
        method: "POST",
        cookie: ownerCookie,
      }),
      429,
      ERROR_CODES.SYNC_COOLDOWN_ACTIVE,
      "Account sync cooldown is active",
    );

    const overdue = await newAccount(ownerId, {
      lastSyncedAt: new Date(Date.now() - 10_800_000),
    });
    await expectOk(
      await apiWithOrigin(`/api/accounts/${overdue}/sync`, {
        method: "POST",
        cookie: ownerCookie,
      }),
    );
    const [overdueJob] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.dedupeKey, `sync:account:${overdue}`));
    expect(overdueJob?.type).toBe(jobType.sync_account);

    for (const status of [
      accountStatus.reauth_required,
      accountStatus.disconnected,
    ]) {
      const blocked = await newAccount(ownerId, { status });
      await expectError(
        await apiWithOrigin(`/api/accounts/${blocked}/sync`, {
          method: "POST",
          cookie: ownerCookie,
        }),
        400,
        ERROR_CODES.INVALID_STATE_TRANSITION,
        "Account needs authorization",
      );
    }
    const paused = await newAccount(ownerId, { paused: true });
    await expectError(
      await apiWithOrigin(`/api/accounts/${paused}/sync`, {
        method: "POST",
        cookie: ownerCookie,
      }),
      400,
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "Account needs authorization",
    );
    await expectError(
      await apiWithOrigin(`/api/accounts/${account}/sync`, {
        method: "POST",
        cookie: otherCookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Platform account was not found",
    );
    await expectError(
      await apiWithOrigin(`/api/accounts/${randomUUID()}/sync`, {
        method: "POST",
        cookie: ownerCookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Platform account was not found",
    );

    const adminTarget = await newAccount(ownerId);
    await expectOk(
      await apiWithOrigin(`/api/accounts/${adminTarget}/sync`, {
        method: "POST",
        cookie: adminCookie,
      }),
    );
    const [adminJob] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.dedupeKey, `sync:account:${adminTarget}`));
    expect(adminJob?.payload).toEqual({
      socialAccountId: adminTarget,
      userId: ownerId,
    });
    const audit = await db
      .select()
      .from(adminAuditLogs)
      .where(eq(adminAuditLogs.targetId, adminTarget));
    expect(audit).toContainEqual(
      expect.objectContaining({
        actorUserId: adminId,
        actionType: "sync_account",
        targetType: "social_account",
        targetId: adminTarget,
        changeSummary: { ownerId },
      }),
    );
    await expectError(
      await apiWithOrigin(`/api/accounts/${randomUUID()}/sync`, {
        method: "POST",
        cookie: adminCookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Platform account was not found",
    );
    const ownerAudit = await db
      .select()
      .from(adminAuditLogs)
      .where(eq(adminAuditLogs.actorUserId, ownerId));
    expect(ownerAudit).toEqual([]);
  });

  it("unlinks accounts with cleanup, revocation and admin audit", async () => {
    const account = await newAccount(ownerId, {
      platformAccountId: "yt-unlink",
      refreshTokenEncrypted: encryptSecret("unlink-refresh", master ?? ""),
    });
    const media = await newMedia(ownerId);
    await newPublish(
      ownerId,
      account,
      media,
      youtube,
      publishStatus.published,
      {
        scheduledAt: new Date(Date.now() - 3_600_000),
      },
    );
    const syncJob = await newJob(
      jobType.sync_account,
      { socialAccountId: account, userId: ownerId },
      `sync:account:${account}`,
    );
    const revokeCalls: string[] = [];
    platformFetch = async (url, init) => {
      if (url.href === "https://oauth2.googleapis.com/revoke") {
        revokeCalls.push(String(init?.body));
        return new Response("");
      }
      return undefined;
    };
    const response = await apiWithOrigin(`/api/accounts/${account}`, {
      method: "DELETE",
      cookie: ownerCookie,
    });
    expect(disconnectResultSchema.parse(await expectOk(response))).toEqual({
      googleRevocationPending: false,
    });
    expect(revokeCalls).toEqual(["token=unlink-refresh"]);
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
        .where(eq(publishRecords.socialAccountId, account)),
    ).toEqual([]);
    const [mediaRow] = await db
      .select()
      .from(mediaFiles)
      .where(eq(mediaFiles.id, media));
    expect(mediaRow?.status).toBe(mediaStatus.deleting);
    const [cleanupJob] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.dedupeKey, `cleanup:${media}`));
    expect(cleanupJob).toMatchObject({
      type: jobType.cleanup_object,
      status: jobStatus.queued,
      payload: { mediaFileId: media, userId: ownerId },
    });
    const [cancelled] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.id, syncJob));
    expect(cancelled?.status).toBe(jobStatus.cancelled);
    const pending = await db.select().from(youtubeRevocations);
    expect(pending).toEqual([]);
    const requests = await db
      .select()
      .from(platformRequests)
      .where(eq(platformRequests.socialAccountId, account));
    expect(requests).toEqual([]);

    const tiktokAccount = await newAccount(ownerId, {
      platform: tiktok,
      platformAccountId: `tt-unlink-${randomUUID()}`,
    });
    const tiktokMedia = await newMedia(ownerId);
    await newPublish(
      ownerId,
      tiktokAccount,
      tiktokMedia,
      tiktok,
      publishStatus.published,
      { scheduledAt: new Date(Date.now() - 3_600_000) },
    );
    const tiktokResponse = await apiWithOrigin(
      `/api/accounts/${tiktokAccount}`,
      { method: "DELETE", cookie: ownerCookie },
    );
    expect(
      disconnectResultSchema.parse(await expectOk(tiktokResponse)),
    ).toEqual({ googleRevocationPending: false });
    expect(revokeCalls).toHaveLength(1);
    expect(
      await db
        .select()
        .from(socialAccounts)
        .where(eq(socialAccounts.id, tiktokAccount)),
    ).toEqual([]);

    const pendingAccount = await newAccount(ownerId, {
      platformAccountId: "yt-revoke-fail",
    });
    const pendingMedia = await newMedia(ownerId);
    await newPublish(
      ownerId,
      pendingAccount,
      pendingMedia,
      youtube,
      publishStatus.published,
      { scheduledAt: new Date(Date.now() - 3_600_000) },
    );
    platformFetch = async (url) => {
      if (url.href === "https://oauth2.googleapis.com/revoke")
        return new Response("upstream failure", { status: 500 });
      return undefined;
    };
    const failedRevoke = await apiWithOrigin(
      `/api/accounts/${pendingAccount}`,
      { method: "DELETE", cookie: ownerCookie },
    );
    expect(disconnectResultSchema.parse(await expectOk(failedRevoke))).toEqual({
      googleRevocationPending: true,
    });
    const pendingRows = await db.select().from(youtubeRevocations);
    expect(pendingRows).toHaveLength(1);
    expect(pendingRows[0]?.channelKey).toBe(
      createHash("sha256").update("yt-revoke-fail").digest("hex"),
    );

    const running = await newAccount(ownerId);
    const runningMedia = await newMedia(ownerId);
    await newPublish(
      ownerId,
      running,
      runningMedia,
      youtube,
      publishStatus.running,
      {
        scheduledAt: new Date(Date.now() - 3_600_000),
      },
    );
    await expectError(
      await apiWithOrigin(`/api/accounts/${running}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      409,
      ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
      "A publication is running",
    );
    expect(
      await db
        .select()
        .from(socialAccounts)
        .where(eq(socialAccounts.id, running)),
    ).toHaveLength(1);

    const queued = await newAccount(ownerId);
    const queuedMedia = await newMedia(ownerId);
    const queuedPublish = await newPublish(
      ownerId,
      queued,
      queuedMedia,
      youtube,
      publishStatus.queued,
      { scheduledAt: new Date(Date.now() + 3_600_000) },
    );
    await newJob(
      jobType.publish_video,
      { publishRecordId: queuedPublish, userId: ownerId },
      `publish:${queuedPublish}`,
      jobStatus.running,
    );
    await expectError(
      await apiWithOrigin(`/api/accounts/${queued}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      409,
      ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
      "A publication is running",
    );

    await expectError(
      await apiWithOrigin(`/api/accounts/${randomUUID()}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Platform account was not found",
    );
    const otherAccount = await newAccount(otherId);
    await expectError(
      await apiWithOrigin(`/api/accounts/${otherAccount}`, {
        method: "DELETE",
        cookie: ownerCookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Platform account was not found",
    );

    platformFetch = async (url) =>
      url.href === "https://oauth2.googleapis.com/revoke"
        ? new Response("")
        : undefined;
    const adminAccount = await newAccount(ownerId);
    const adminResponse = await apiWithOrigin(`/api/accounts/${adminAccount}`, {
      method: "DELETE",
      cookie: adminCookie,
    });
    expect(disconnectResultSchema.parse(await expectOk(adminResponse))).toEqual(
      { googleRevocationPending: false },
    );
    const audit = await db
      .select()
      .from(adminAuditLogs)
      .where(eq(adminAuditLogs.targetId, adminAccount));
    expect(audit).toContainEqual(
      expect.objectContaining({
        actorUserId: adminId,
        actionType: "unlink_account",
        targetType: "social_account",
        targetId: adminAccount,
        changeSummary: { ownerId },
      }),
    );

    const pendingUserAccount = await newAccount(pendingId);
    const pendingUserResponse = await apiWithOrigin(
      `/api/accounts/${pendingUserAccount}`,
      { method: "DELETE", cookie: pendingCookie },
    );
    expect(
      disconnectResultSchema.parse(await expectOk(pendingUserResponse)),
    ).toEqual({ googleRevocationPending: false });
    expect(
      await db
        .select()
        .from(socialAccounts)
        .where(eq(socialAccounts.id, pendingUserAccount)),
    ).toEqual([]);
  });

  it("returns creator info and maps platform failures", async () => {
    const scopes = [
      "user.info.basic",
      "user.info.profile",
      "user.info.stats",
      "video.publish",
      "video.list",
    ];
    const account = await newAccount(ownerId, {
      platform: tiktok,
      platformAccountId: `tt-creator-${randomUUID()}`,
      grantedScopes: scopes,
      accessTokenEncrypted: encryptSecret("creator-access", master ?? ""),
      refreshTokenEncrypted: encryptSecret("creator-refresh", master ?? ""),
    });
    const calls: string[] = [];
    platformFetch = async (url, init) => {
      if (
        url.href ===
        "https://open.tiktokapis.com/v2/post/publish/creator_info/query/"
      ) {
        calls.push(url.href);
        expect(init?.method).toBe("POST");
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer creator-access",
        );
        return creatorInfoReply();
      }
      return undefined;
    };
    const response = await api(`/api/accounts/${account}/creator-info`, {
      cookie: ownerCookie,
    });
    const info = creatorInfoSchema.parse(await expectOk(response));
    expect(info).toEqual({
      nickname: "Creator",
      visibility: ["private", "public"],
      commentDisabled: false,
      duetDisabled: true,
      stitchDisabled: true,
      maxDurationSeconds: 20,
    });
    expect(calls).toEqual([
      "https://open.tiktokapis.com/v2/post/publish/creator_info/query/",
    ]);
    const recorded = await db
      .select()
      .from(platformRequests)
      .where(eq(platformRequests.socialAccountId, account));
    expect(recorded).toContainEqual(
      expect.objectContaining({
        platform: tiktok,
        endpoint: "creator_info",
        outcome: "success",
      }),
    );

    await expectError(
      await api(`/api/accounts/${account}/creator-info`, {
        cookie: otherCookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Account not found",
    );
    await expectError(
      await api(`/api/accounts/${randomUUID()}/creator-info`, {
        cookie: adminCookie,
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Resource not found",
    );

    const paused = await newAccount(ownerId, {
      platform: tiktok,
      platformAccountId: `tt-paused-${randomUUID()}`,
      grantedScopes: scopes,
      paused: true,
    });
    await expectError(
      await api(`/api/accounts/${paused}/creator-info`, {
        cookie: ownerCookie,
      }),
      400,
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "TikTok publishing permission required",
    );
    const noScope = await newAccount(ownerId, {
      platform: tiktok,
      platformAccountId: `tt-scope-${randomUUID()}`,
      grantedScopes: ["user.info.basic"],
    });
    await expectError(
      await api(`/api/accounts/${noScope}/creator-info`, {
        cookie: ownerCookie,
      }),
      400,
      ERROR_CODES.INVALID_STATE_TRANSITION,
      "TikTok publishing permission required",
    );

    const expired = await newAccount(ownerId, {
      platform: tiktok,
      platformAccountId: `tt-expired-${randomUUID()}`,
      grantedScopes: scopes,
      accessTokenEncrypted: encryptSecret("old-access", master ?? ""),
      refreshTokenEncrypted: encryptSecret("old-refresh", master ?? ""),
      tokenExpiresAt: new Date(Date.now() - 60_000),
    });
    const refreshCalls: string[] = [];
    platformFetch = async (url, init) => {
      if (url.href === "https://open.tiktokapis.com/v2/oauth/token/") {
        refreshCalls.push(String(init?.body));
        return tiktokTokenReply();
      }
      if (
        url.href ===
        "https://open.tiktokapis.com/v2/post/publish/creator_info/query/"
      ) {
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer tiktok-access",
        );
        return creatorInfoReply();
      }
      return undefined;
    };
    const refreshed = await api(`/api/accounts/${expired}/creator-info`, {
      cookie: ownerCookie,
    });
    expect(creatorInfoSchema.parse(await expectOk(refreshed)).nickname).toBe(
      "Creator",
    );
    expect(refreshCalls).toHaveLength(1);
    expect(new URLSearchParams(refreshCalls[0]).get("grant_type")).toBe(
      "refresh_token",
    );
    expect(new URLSearchParams(refreshCalls[0]).get("refresh_token")).toBe(
      "old-refresh",
    );
    const [refreshedRow] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, expired));
    expect(
      decryptSecret(refreshedRow?.accessTokenEncrypted ?? "", master ?? ""),
    ).toBe("tiktok-access");
    expect(refreshedRow?.tokenExpiresAt?.getTime()).toBeGreaterThan(Date.now());

    const noRefresh = await newAccount(ownerId, {
      platform: tiktok,
      platformAccountId: `tt-norefresh-${randomUUID()}`,
      grantedScopes: scopes,
      refreshTokenEncrypted: null,
      tokenExpiresAt: new Date(Date.now() - 60_000),
    });
    await expectError(
      await api(`/api/accounts/${noRefresh}/creator-info`, {
        cookie: ownerCookie,
      }),
      400,
      ERROR_CODES.OAUTH_FAILED,
      "Reauthorization required",
    );

    const limited = await newAccount(ownerId, {
      platform: tiktok,
      platformAccountId: `tt-limited-${randomUUID()}`,
      grantedScopes: scopes,
    });
    platformFetch = async (url) => {
      if (
        url.href ===
        "https://open.tiktokapis.com/v2/post/publish/creator_info/query/"
      )
        return new Response("rate limited", { status: 429 });
      return undefined;
    };
    await expectError(
      await api(`/api/accounts/${limited}/creator-info`, {
        cookie: ownerCookie,
      }),
      429,
      ERROR_CODES.RATE_LIMITED,
      "Creator query rate limit",
    );

    const upstream = await newAccount(ownerId, {
      platform: tiktok,
      platformAccountId: `tt-upstream-${randomUUID()}`,
      grantedScopes: scopes,
    });
    platformFetch = async (url) => {
      if (
        url.href ===
        "https://open.tiktokapis.com/v2/post/publish/creator_info/query/"
      )
        return new Response("upstream failure", { status: 500 });
      return undefined;
    };
    await expectError(
      await api(`/api/accounts/${upstream}/creator-info`, {
        cookie: ownerCookie,
      }),
      400,
      ERROR_CODES.OAUTH_FAILED,
      "Creator permissions unavailable",
    );

    const corruptedAccess = await newAccount(ownerId, {
      platform: tiktok,
      platformAccountId: `tt-corrupted-access-${randomUUID()}`,
      grantedScopes: scopes,
      accessTokenEncrypted: "not-encrypted",
    });
    await expectError(
      await api(`/api/accounts/${corruptedAccess}/creator-info`, {
        cookie: ownerCookie,
      }),
      500,
      ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
      "Platform account credentials could not be decrypted",
    );
    const corruptedRefresh = await newAccount(ownerId, {
      platform: tiktok,
      platformAccountId: `tt-corrupted-refresh-${randomUUID()}`,
      grantedScopes: scopes,
      refreshTokenEncrypted: "not-encrypted",
      tokenExpiresAt: new Date(Date.now() - 60_000),
    });
    await expectError(
      await api(`/api/accounts/${corruptedRefresh}/creator-info`, {
        cookie: ownerCookie,
      }),
      500,
      ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
      "Platform account credentials could not be decrypted",
    );
  });

  it("starts OAuth with redirect or JSON, validates slots and configuration", async () => {
    const html = await startOAuth(ownerCookie, "youtube");
    expect(html.status).toBe(303);
    expect(html.headers.get("cache-control")).toBe("private, no-store");
    expect(html.headers.get("referrer-policy")).toBe("no-referrer");
    const location = new URL(html.headers.get("location") ?? "");
    expect(location.origin).toBe("https://accounts.google.com");
    expect(location.pathname).toBe("/o/oauth2/v2/auth");
    expect(location.searchParams.get("client_id")).toBe("youtube-client-id");
    expect(location.searchParams.get("response_type")).toBe("code");
    expect(location.searchParams.get("redirect_uri")).toBe(
      `${webOrigin}/api/accounts/oauth/youtube/callback`,
    );
    expect(location.searchParams.get("scope")).toBe(
      "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/yt-analytics.readonly",
    );
    expect(location.searchParams.get("access_type")).toBe("offline");
    expect(location.searchParams.get("prompt")).toBe("consent");
    expect(location.searchParams.get("code_challenge_method")).toBe("S256");
    expect(location.searchParams.get("code_challenge")).toMatch(/^[\w-]+$/);
    const state = location.searchParams.get("state") ?? "";
    expect(state.split(".")).toHaveLength(2);
    const cookie = oauthCookie(html, "youtube");
    expect(cookie).toContain(
      `tikhub_oauth_youtube=${state}; Path=/api/accounts/oauth/youtube/callback; Expires=`,
    );
    expect(cookie).toContain("Max-Age=600; HttpOnly; SameSite=lax");
    expect(cookie).not.toContain("Secure");

    const json = await startOAuth(ownerCookie, "tiktok", {
      accept: "application/json",
    });
    expect(json.status).toBe(200);
    expect(json.headers.get("cache-control")).toBe("private, no-store");
    expect(json.headers.get("vary")).toBe("Accept");
    expect(json.headers.get("referrer-policy")).toBe("no-referrer");
    const jsonBody = await json.json();
    expect(jsonBody.ok).toBe(true);
    expect(jsonBody.data.authorizeUrl).toMatch(
      /^https:\/\/www\.tiktok\.com\/v2\/auth\/authorize\//,
    );
    const tiktokUrl = new URL(jsonBody.data.authorizeUrl);
    expect(tiktokUrl.searchParams.get("client_key")).toBe("tiktok-client-key");
    expect(tiktokUrl.searchParams.get("redirect_uri")).toBe(
      `${webOrigin}/api/accounts/oauth/tiktok/callback`,
    );
    expect(tiktokUrl.searchParams.get("scope")).toBe(
      "user.info.basic,user.info.profile,user.info.stats,video.publish,video.list",
    );
    expect(oauthCookie(json, "tiktok")).toContain(
      `tikhub_oauth_tiktok=${tiktokUrl.searchParams.get("state")}; Path=/api/accounts/oauth/tiktok/callback;`,
    );

    const existing = await newAccount(ownerId);
    const reconnect = await startOAuth(ownerCookie, "youtube", {
      accountId: existing,
    });
    expect(reconnect.status).toBe(303);
    const reconnectState = new URL(
      reconnect.headers.get("location") ?? "",
    ).searchParams.get("state");
    const payload = JSON.parse(
      Buffer.from(
        (reconnectState ?? "").split(".")[0] ?? "",
        "base64url",
      ).toString("utf8"),
    );
    expect(payload).toMatchObject({
      owner: ownerId,
      platform: youtube,
      accountId: existing,
    });
    await expectError(
      await startOAuth(ownerCookie, "youtube", { accountId: randomUUID() }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Platform account was not found",
    );
    const otherAccount = await newAccount(otherId);
    await expectError(
      await startOAuth(ownerCookie, "youtube", { accountId: otherAccount }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Platform account was not found",
    );

    const limitedAccount = await newAccount(limitedId);
    await expectError(
      await startOAuth(limitedCookie, "youtube"),
      409,
      ERROR_CODES.ACCOUNT_LIMIT_EXCEEDED,
      "Connected account limit exceeded",
    );
    const reconnectLimited = await startOAuth(limitedCookie, "youtube", {
      accountId: limitedAccount,
    });
    expect(reconnectLimited.status).toBe(303);

    await db
      .delete(systemSettings)
      .where(eq(systemSettings.key, "platform_tiktok"));
    await expectError(
      await startOAuth(ownerCookie, "tiktok"),
      400,
      ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
      "Platform OAuth credentials are missing",
    );
    await db.insert(systemSettings).values({
      key: "platform_tiktok",
      valueJson: { clientId: "tiktok-client-key" },
      secretsEncrypted: "not-encrypted",
    });
    await expectError(
      await startOAuth(ownerCookie, "tiktok"),
      500,
      ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
      "Platform OAuth credentials could not be decrypted",
    );
    await db
      .update(systemSettings)
      .set({
        secretsEncrypted: encryptJson(
          { clientSecret: "tiktok-client-secret" },
          master ?? "",
        ),
      })
      .where(eq(systemSettings.key, "platform_tiktok"));
  });

  it("completes YouTube and TikTok OAuth callbacks and handles failures", async () => {
    const channelId = `yt-channel-${randomUUID()}`;
    const youtubeStart = await startOAuth(ownerCookie, "youtube");
    const youtubeState = cookieValue(oauthCookie(youtubeStart, "youtube"));
    const youtubeCalls: string[] = [];
    platformFetch = async (url, init) => {
      if (url.href === "https://oauth2.googleapis.com/token") {
        youtubeCalls.push(url.href);
        expect(new URLSearchParams(String(init?.body)).get("code")).toBe(
          "youtube-code",
        );
        expect(
          new URLSearchParams(String(init?.body)).get("code_verifier"),
        ).toMatch(/^[\w-]+$/);
        return youtubeTokenReply();
      }
      if (url.pathname === "/youtube/v3/channels") {
        youtubeCalls.push(url.href);
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer youtube-access",
        );
        return youtubeIdentityReply(channelId);
      }
      return undefined;
    };
    const callback = await callbackOAuth(
      ownerCookie,
      "youtube",
      youtubeState,
      "youtube-code",
    );
    expect(callback.status).toBe(303);
    expect(callback.headers.get("cache-control")).toBe("private, no-store");
    expect(callback.headers.get("referrer-policy")).toBe("no-referrer");
    const redirect = new URL(callback.headers.get("location") ?? "");
    expect(redirect.origin).toBe(webOrigin);
    expect(redirect.pathname).toBe("/accounts");
    const connectedId = redirect.searchParams.get("account");
    expect(connectedId).toBeTruthy();
    const clearCookie = oauthCookie(callback, "youtube");
    expect(clearCookie).toBe(
      "tikhub_oauth_youtube=; Path=/api/accounts/oauth/youtube/callback; Max-Age=0; HttpOnly; SameSite=lax",
    );
    const [account] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, connectedId ?? ""));
    expect(account).toMatchObject({
      userId: ownerId,
      platform: youtube,
      platformAccountId: channelId,
      username: "@youtubechannel",
      displayName: "YouTube Channel",
      avatarUrl: "https://example.test/yt.png",
      status: accountStatus.active,
      grantedScopes: [
        "https://www.googleapis.com/auth/youtube.readonly",
        "https://www.googleapis.com/auth/youtube.upload",
      ],
      followerCount: 10n,
      totalViews: 20n,
      videoCount: 3n,
      lastSyncedAt: null,
      lastSyncFailedAt: null,
      lastSyncError: null,
    });
    expect(account?.nextSyncAt).toBeInstanceOf(Date);
    expect(account?.nextAuthorizationCheckAt).toBeInstanceOf(Date);
    expect(
      decryptSecret(account?.accessTokenEncrypted ?? "", master ?? ""),
    ).toBe("youtube-access");
    expect(
      decryptSecret(account?.refreshTokenEncrypted ?? "", master ?? ""),
    ).toBe("youtube-refresh");
    const [syncJob] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.dedupeKey, `sync:account:${connectedId}`));
    expect(syncJob).toMatchObject({
      type: jobType.sync_account,
      status: jobStatus.queued,
      payload: { socialAccountId: connectedId, userId: ownerId },
    });
    expect(youtubeCalls).toEqual([
      "https://oauth2.googleapis.com/token",
      expect.stringContaining(
        "https://youtube.googleapis.com/youtube/v3/channels",
      ),
    ]);
    const recorded = await db
      .select()
      .from(platformRequests)
      .where(
        and(
          eq(platformRequests.platform, youtube),
          isNull(platformRequests.socialAccountId),
          inArray(platformRequests.endpoint, ["oauth_token", "identity"]),
        ),
      );
    expect(recorded.map((sample) => sample.endpoint)).toEqual(
      expect.arrayContaining(["oauth_token", "identity"]),
    );

    const tiktokOpenId = `tt-open-${randomUUID()}`;
    const tiktokStart = await startOAuth(ownerCookie, "tiktok");
    const tiktokState = cookieValue(oauthCookie(tiktokStart, "tiktok"));
    platformFetch = async (url, init) => {
      if (url.href === "https://open.tiktokapis.com/v2/oauth/token/") {
        expect(new URLSearchParams(String(init?.body)).get("code")).toBe(
          "tiktok-code",
        );
        return tiktokTokenReply();
      }
      if (url.href.startsWith("https://open.tiktokapis.com/v2/user/info/")) {
        expect(new Headers(init?.headers).get("authorization")).toBe(
          "Bearer tiktok-access",
        );
        return tiktokIdentityReply(tiktokOpenId);
      }
      return undefined;
    };
    const tiktokCallback = await callbackOAuth(
      ownerCookie,
      "tiktok",
      tiktokState,
      "tiktok-code",
    );
    expect(tiktokCallback.status).toBe(303);
    const tiktokRedirect = new URL(
      tiktokCallback.headers.get("location") ?? "",
    );
    const tiktokId = tiktokRedirect.searchParams.get("account");
    expect(tiktokId).toBeTruthy();
    const [tiktokAccount] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, tiktokId ?? ""));
    expect(tiktokAccount).toMatchObject({
      userId: ownerId,
      platform: tiktok,
      platformAccountId: tiktokOpenId,
      username: "tiktokuser",
      displayName: "TikTok User",
      avatarUrl: "https://example.test/tt.png",
      status: accountStatus.active,
      grantedScopes: [
        "user.info.basic",
        "user.info.profile",
        "user.info.stats",
        "video.publish",
        "video.list",
      ],
      followerCount: 5n,
      totalLikes: 7n,
      videoCount: 4n,
    });
    expect(tiktokAccount?.nextAuthorizationCheckAt?.getTime()).toBeGreaterThan(
      Date.now() + 24 * 86_400_000,
    );

    const missingCookie = await api(
      `/api/accounts/oauth/youtube/callback?state=abc&code=def`,
      { cookie: ownerCookie },
    );
    expect(missingCookie.status).toBe(303);
    expect(
      new URL(missingCookie.headers.get("location") ?? "").searchParams.get(
        "oauthError",
      ),
    ).toBe(ERROR_CODES.OAUTH_FAILED);
    expect(oauthCookie(missingCookie, "youtube")).toContain("Max-Age=0");
    const callbackErrors = await db
      .select()
      .from(platformRequests)
      .where(eq(platformRequests.endpoint, "oauth_callback"));
    expect(callbackErrors).toContainEqual(
      expect.objectContaining({
        platform: youtube,
        outcome: "auth_error",
      }),
    );

    const mismatchStart = await startOAuth(ownerCookie, "youtube");
    const mismatchState = cookieValue(oauthCookie(mismatchStart, "youtube"));
    const mismatch = await api(
      `/api/accounts/oauth/youtube/callback?state=${encodeURIComponent(mismatchState)}&code=code`,
      { cookie: `${ownerCookie}; tikhub_oauth_youtube=other` },
    );
    expect(mismatch.status).toBe(303);
    expect(
      new URL(mismatch.headers.get("location") ?? "").searchParams.get(
        "oauthError",
      ),
    ).toBe(ERROR_CODES.OAUTH_FAILED);

    const deniedStart = await startOAuth(ownerCookie, "youtube");
    const deniedState = cookieValue(oauthCookie(deniedStart, "youtube"));
    const denied = await callbackOAuth(
      ownerCookie,
      "youtube",
      deniedState,
      "code",
      "&error=access_denied",
    );
    expect(denied.status).toBe(303);
    expect(
      new URL(denied.headers.get("location") ?? "").searchParams.get(
        "oauthError",
      ),
    ).toBe(ERROR_CODES.OAUTH_FAILED);

    const expiredPayload = Buffer.from(
      JSON.stringify({
        owner: ownerId,
        platform: youtube,
        expires: Date.now() - 1000,
        nonce: "expired",
      }),
    ).toString("base64url");
    const expiredSignature = createHmac("sha256", authSecret ?? "")
      .update("state")
      .update(":")
      .update(expiredPayload)
      .digest("base64url");
    const expiredState = `${expiredPayload}.${expiredSignature}`;
    const expired = await api(
      `/api/accounts/oauth/youtube/callback?state=${encodeURIComponent(expiredState)}&code=code`,
      { cookie: `${ownerCookie}; tikhub_oauth_youtube=${expiredState}` },
    );
    expect(expired.status).toBe(303);
    expect(
      new URL(expired.headers.get("location") ?? "").searchParams.get(
        "oauthError",
      ),
    ).toBe(ERROR_CODES.OAUTH_FAILED);

    const exchangeStart = await startOAuth(ownerCookie, "youtube");
    const exchangeState = cookieValue(oauthCookie(exchangeStart, "youtube"));
    platformFetch = async (url) => {
      if (url.href === "https://oauth2.googleapis.com/token")
        return Response.json(
          { error: "invalid_grant", error_description: "bad code" },
          { status: 400 },
        );
      return undefined;
    };
    const exchangeFailed = await callbackOAuth(
      ownerCookie,
      "youtube",
      exchangeState,
      "bad-code",
    );
    expect(exchangeFailed.status).toBe(303);
    expect(
      new URL(exchangeFailed.headers.get("location") ?? "").searchParams.get(
        "oauthError",
      ),
    ).toBe(ERROR_CODES.OAUTH_FAILED);

    const identityStart = await startOAuth(ownerCookie, "youtube");
    const identityState = cookieValue(oauthCookie(identityStart, "youtube"));
    platformFetch = async (url) => {
      if (url.href === "https://oauth2.googleapis.com/token")
        return youtubeTokenReply();
      if (url.pathname === "/youtube/v3/channels")
        return new Response("upstream failure", { status: 500 });
      return undefined;
    };
    const identityFailed = await callbackOAuth(
      ownerCookie,
      "youtube",
      identityState,
      "code",
    );
    expect(identityFailed.status).toBe(303);
    expect(
      new URL(identityFailed.headers.get("location") ?? "").searchParams.get(
        "oauthError",
      ),
    ).toBe(ERROR_CODES.OAUTH_FAILED);

    const reconnectStart = await startOAuth(ownerCookie, "youtube", {
      accountId: connectedId ?? "",
    });
    const reconnectState = cookieValue(oauthCookie(reconnectStart, "youtube"));
    platformFetch = async (url) => {
      if (url.href === "https://oauth2.googleapis.com/token")
        return Response.json({
          access_token: "youtube-access-2",
          expires_in: 3600,
          scope:
            "https://www.googleapis.com/auth/youtube.readonly https://www.googleapis.com/auth/youtube.upload",
        });
      if (url.pathname === "/youtube/v3/channels")
        return youtubeIdentityReply(channelId);
      return undefined;
    };
    const reconnected = await callbackOAuth(
      ownerCookie,
      "youtube",
      reconnectState,
      "reconnect-code",
    );
    expect(reconnected.status).toBe(303);
    expect(
      new URL(reconnected.headers.get("location") ?? "").searchParams.get(
        "account",
      ),
    ).toBe(connectedId);
    const [reconnectedRow] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, connectedId ?? ""));
    expect(
      decryptSecret(reconnectedRow?.accessTokenEncrypted ?? "", master ?? ""),
    ).toBe("youtube-access-2");
    expect(
      decryptSecret(reconnectedRow?.refreshTokenEncrypted ?? "", master ?? ""),
    ).toBe("youtube-refresh");

    const mismatchAccountStart = await startOAuth(ownerCookie, "youtube", {
      accountId: connectedId ?? "",
    });
    const mismatchAccountState = cookieValue(
      oauthCookie(mismatchAccountStart, "youtube"),
    );
    platformFetch = async (url) => {
      if (url.href === "https://oauth2.googleapis.com/token")
        return youtubeTokenReply();
      if (url.pathname === "/youtube/v3/channels")
        return youtubeIdentityReply(`different-${randomUUID()}`);
      return undefined;
    };
    const accountMismatch = await callbackOAuth(
      ownerCookie,
      "youtube",
      mismatchAccountState,
      "code",
    );
    expect(accountMismatch.status).toBe(303);
    expect(
      new URL(accountMismatch.headers.get("location") ?? "").searchParams.get(
        "oauthError",
      ),
    ).toBe(ERROR_CODES.OAUTH_FAILED);

    const revocationChannel = `yt-revoked-${randomUUID()}`;
    const revocationJob = await newJob(jobType.revoke_youtube, {});
    await db.insert(youtubeRevocations).values({
      jobId: revocationJob,
      channelKey: createHash("sha256").update(revocationChannel).digest("hex"),
      tokenEncrypted: encryptSecret("revoked-token", master ?? ""),
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    const revocationStart = await startOAuth(ownerCookie, "youtube");
    const revocationState = cookieValue(
      oauthCookie(revocationStart, "youtube"),
    );
    platformFetch = async (url) => {
      if (url.href === "https://oauth2.googleapis.com/token")
        return youtubeTokenReply();
      if (url.pathname === "/youtube/v3/channels")
        return youtubeIdentityReply(revocationChannel);
      return undefined;
    };
    const revocationBlocked = await callbackOAuth(
      ownerCookie,
      "youtube",
      revocationState,
      "code",
    );
    expect(revocationBlocked.status).toBe(303);
    expect(
      new URL(revocationBlocked.headers.get("location") ?? "").searchParams.get(
        "oauthError",
      ),
    ).toBe(ERROR_CODES.OAUTH_REVOCATION_PENDING);

    await db.delete(socialAccounts).where(eq(socialAccounts.userId, limitedId));
    const limitedStart = await startOAuth(limitedCookie, "youtube");
    expect(limitedStart.status).toBe(303);
    const limitedState = cookieValue(oauthCookie(limitedStart, "youtube"));
    await newAccount(limitedId, {
      platformAccountId: `limited-existing-${randomUUID()}`,
    });
    platformFetch = async (url) => {
      if (url.href === "https://oauth2.googleapis.com/token")
        return youtubeTokenReply();
      if (url.pathname === "/youtube/v3/channels")
        return youtubeIdentityReply(`yt-limited-${randomUUID()}`);
      return undefined;
    };
    const limitedCallback = await callbackOAuth(
      limitedCookie,
      "youtube",
      limitedState,
      "code",
    );
    expect(limitedCallback.status).toBe(303);
    expect(
      new URL(limitedCallback.headers.get("location") ?? "").searchParams.get(
        "oauthError",
      ),
    ).toBe(ERROR_CODES.ACCOUNT_LIMIT_EXCEEDED);

    const reauthChannel = `yt-reauth-${randomUUID()}`;
    const reconnectInactive = await newAccount(ownerId, {
      platformAccountId: reauthChannel,
      status: accountStatus.reauth_required,
      lastSyncedAt: new Date(Date.now() - 86_400_000),
    });
    const inactiveStart = await startOAuth(ownerCookie, "youtube", {
      accountId: reconnectInactive,
    });
    const inactiveState = cookieValue(oauthCookie(inactiveStart, "youtube"));
    platformFetch = async (url) => {
      if (url.href === "https://oauth2.googleapis.com/token")
        return youtubeTokenReply();
      if (url.pathname === "/youtube/v3/channels")
        return youtubeIdentityReply(reauthChannel);
      return undefined;
    };
    const inactiveCallback = await callbackOAuth(
      ownerCookie,
      "youtube",
      inactiveState,
      "code",
    );
    expect(inactiveCallback.status).toBe(303);
    expect(
      new URL(inactiveCallback.headers.get("location") ?? "").searchParams.get(
        "account",
      ),
    ).toBe(reconnectInactive);
    const [inactiveRow] = await db
      .select()
      .from(socialAccounts)
      .where(eq(socialAccounts.id, reconnectInactive));
    expect(inactiveRow?.status).toBe(accountStatus.active);
    expect(inactiveRow?.lastSyncedAt).toBeNull();
    expect(inactiveRow?.nextSyncAt).toBeInstanceOf(Date);
    const [inactiveSync] = await db
      .select()
      .from(jobs)
      .where(eq(jobs.dedupeKey, `sync:account:${reconnectInactive}`));
    expect(inactiveSync?.type).toBe(jobType.sync_account);
  });
});
