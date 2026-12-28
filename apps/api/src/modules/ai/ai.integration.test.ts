import "reflect-metadata";
import { randomUUID } from "node:crypto";
import { NestFactory } from "@nestjs/core";
import { currentPolicyRecord, hashPassword } from "@tikhub/auth";
import {
  adminMetricEvents,
  authAccounts,
  createDb,
  mediaFiles,
  publishBatches,
  publishRecords,
  quotaTiers,
  socialAccounts,
  storageNodes,
  systemSettings,
  users,
  webErrors,
} from "@tikhub/db";
import { r2Fixture } from "@tikhub/db/r2-fixture";
import {
  aiActionSchema,
  aiCandidatesSchema,
  aiDraftCandidatesSchema,
  aiProtocolSchema,
  ERROR_CODES,
  mediaFileStatusSchema,
  platformSchema,
  publishStatusSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { encryptJson } from "@tikhub/shared/server";
import { and, eq, gte, inArray } from "drizzle-orm";
import express from "express";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { AppModule } from "../../app.module.js";
import { RedisService } from "../../common/redis.service.js";
import { securityHeadersMiddleware } from "../../common/security-headers.middleware.js";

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
const password = "AI-integration-password!2026";
const personalTestLockKey = 0x70657273;
const { chat_completions, responses } = aiProtocolSchema.enum;
const { translate, expand } = aiActionSchema.enum;
const { tiktok, youtube } = platformSchema.enum;

let apiOrigin = "";
let redisPrefix = "";
const realFetch = globalThis.fetch;

type Provider = ReturnType<typeof vi.fn<typeof fetch>>;
let provider: Provider | undefined;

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
  return realFetch(new URL(path, apiOrigin), {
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

describe.runIf(run)("AiModule API with PostgreSQL", () => {
  let app: Awaited<ReturnType<typeof NestFactory.create>>;
  const db = createDb(databaseUrl ?? "postgres://localhost/tikhub_unused");
  let releaseLock: (() => Promise<void>) | undefined;
  let defaultTierId = "";
  let startedAt = new Date();
  const createdIds = new Set<string>();
  const createdNodeIds = new Set<string>();
  let member: { id: string; email: string; name: string; cookie: string };
  let pending: { id: string; email: string; cookie: string };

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

  async function clearRateLimits() {
    const core = app.get(RedisService).getCoreRedis().core;
    const keys = await core.keys(`${redisPrefix}:v1:limit:*`);
    if (keys.length) await core.del(...keys);
  }

  async function signIn(email: string, secret = password) {
    const response = await api("/api/auth/sign-in/email", {
      method: "POST",
      body: { email, password: secret },
    });
    expect(response.status, await response.clone().text()).toBe(200);
    return sessionCookie(response);
  }

  async function createUser(options: { policy?: boolean } = {}) {
    const { policy = true } = options;
    const id = randomUUID();
    const email = `${id}@example.test`;
    await db.insert(users).values({
      ...(policy ? currentPolicyRecord() : {}),
      id,
      email,
      name: "Member",
      emailVerified: true,
      role: userRoleSchema.enum.user,
      tierId: defaultTierId,
    });
    await db.insert(authAccounts).values({
      id,
      userId: id,
      accountId: id,
      providerId: "credential",
      password: await hashPassword(password),
    });
    createdIds.add(id);
    return { id, email };
  }

  async function setAiSetting(
    value: {
      enabled: boolean;
      baseUrl: string;
      model: string;
      protocol: typeof chat_completions | typeof responses;
    } | null,
    apiKey = "test-key",
  ) {
    if (!value) {
      await db.delete(systemSettings).where(eq(systemSettings.key, "ai"));
      return;
    }
    const secretsEncrypted = encryptJson({ apiKey }, master ?? "");
    await db
      .insert(systemSettings)
      .values({
        key: "ai",
        valueJson: value,
        secretsEncrypted,
        updatedBy: member.id,
      })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: { valueJson: value, secretsEncrypted },
      });
  }

  async function enableAi(
    protocol: typeof chat_completions | typeof responses = responses,
  ) {
    await setAiSetting({
      enabled: true,
      baseUrl: "https://api.example.test/v1///",
      model: "test",
      protocol,
    });
  }

  function stubReply(
    protocol: typeof chat_completions | typeof responses,
    output: string,
  ) {
    const text = ` \n${output}\t `;
    const reply =
      protocol === chat_completions
        ? { choices: [{ message: { content: text } }] }
        : {
            output: [
              { type: "reasoning" },
              {
                type: "message",
                content: [
                  { type: "output_text", text: text.slice(0, 5) },
                  { type: "output_text", text: text.slice(5) },
                ],
              },
            ],
          };
    provider = vi
      .fn<typeof fetch>()
      .mockImplementation(async () => Response.json(reply));
    return provider;
  }

  async function configure(
    protocol: typeof chat_completions | typeof responses,
    output: string,
    savedProtocol = protocol,
  ) {
    await enableAi(savedProtocol);
    return stubReply(protocol, output);
  }

  async function cleanup() {
    const ids = [...createdIds];
    await db
      .delete(adminMetricEvents)
      .where(eq(adminMetricEvents.dimensionKey, "test"));
    await db.delete(systemSettings).where(eq(systemSettings.key, "ai"));
    if (ids.length) {
      await db
        .delete(publishRecords)
        .where(inArray(publishRecords.userId, ids));
      await db
        .delete(publishBatches)
        .where(inArray(publishBatches.userId, ids));
      await db.delete(mediaFiles).where(inArray(mediaFiles.userId, ids));
      await db
        .delete(socialAccounts)
        .where(inArray(socialAccounts.userId, ids));
      await db.delete(users).where(inArray(users.id, ids));
    }
    if (createdNodeIds.size)
      await db
        .delete(storageNodes)
        .where(inArray(storageNodes.id, [...createdNodeIds]));
    await db.delete(webErrors).where(gte(webErrors.occurredAt, startedAt));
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
    redisPrefix = `tikhub_it_ai_${randomUUID().slice(0, 8)}`;
    process.env.DATABASE_URL = databaseUrl;
    process.env.BETTER_AUTH_URL = webOrigin;
    process.env.SETUP_TOKEN = setupToken;
    process.env.ENCRYPTION_MASTER_KEY = master;
    process.env.BETTER_AUTH_SECRET = authSecret;
    process.env.REDIS_CORE_URL = redisCore;
    process.env.REDIS_CACHE_URL = redisCache;
    process.env.REDIS_KEY_PREFIX = redisPrefix;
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
        if (url.hostname === "api.example.test") {
          if (!provider) throw new Error("Unexpected AI provider request");
          return provider(url, init);
        }
        return realFetch(input, init);
      },
    );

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
    const memberUser = await createUser();
    member = {
      ...memberUser,
      name: "Member",
      cookie: await signIn(memberUser.email),
    };
    const pendingUser = await createUser({ policy: false });
    pending = {
      ...pendingUser,
      cookie: await signIn(pendingUser.email),
    };
  }, 30_000);

  beforeEach(async () => {
    provider = undefined;
    await clearRateLimits();
    await db
      .delete(adminMetricEvents)
      .where(eq(adminMetricEvents.dimensionKey, "test"));
    await db.delete(systemSettings).where(eq(systemSettings.key, "ai"));
  });

  afterEach(() => {
    provider = undefined;
    vi.clearAllMocks();
  });

  afterAll(async () => {
    try {
      await clearRateLimits();
      await cleanup();
    } finally {
      try {
        await app?.close();
      } finally {
        try {
          await releaseLock?.();
        } finally {
          await db.$client.end();
          vi.unstubAllGlobals();
        }
      }
    }
  });

  it("enforces authentication, origin and pending-consent boundaries", async () => {
    const generateBody = {
      field: "title",
      action: translate,
      content: "清晨的市场",
    };
    const candidatesBody = {
      action: "translate",
      source: { title: "Morning walk" },
      platforms: [tiktok],
      candidateCount: 1,
      targetLanguage: "ja",
    };
    const draftBody = {
      action: "rewrite",
      batchId: randomUUID(),
      candidateCount: 1,
      targets: [{ id: randomUUID(), expectedVersion: 1 }],
    };
    for (const [path, method, body] of [
      ["/api/ai/availability", "GET", undefined],
      ["/api/ai/generate", "POST", generateBody],
      ["/api/ai/candidates", "POST", candidatesBody],
      ["/api/ai/drafts/candidates", "POST", draftBody],
    ] as const) {
      await expectError(
        await api(path, { method, body }),
        401,
        ERROR_CODES.UNAUTHORIZED,
        "A session is required",
      );
    }

    for (const [path, body] of [
      ["/api/ai/generate", generateBody],
      ["/api/ai/candidates", candidatesBody],
      ["/api/ai/drafts/candidates", draftBody],
    ] as const) {
      await expectError(
        await api(path, {
          method: "POST",
          cookie: member.cookie,
          body,
          origin: "https://evil.example.test",
        }),
        403,
        ERROR_CODES.FORBIDDEN,
        "Request origin is not allowed",
      );
      await expectError(
        await api(path, {
          method: "POST",
          cookie: member.cookie,
          body,
          origin: null,
          headers: { "sec-fetch-site": "cross-site" },
        }),
        403,
        ERROR_CODES.FORBIDDEN,
        "Request origin is not allowed",
      );
    }

    await expectError(
      await api("/api/ai/availability", { cookie: pending.cookie }),
      403,
      ERROR_CODES.POLICY_CONSENT_REQUIRED,
      "Review the current policies",
    );
    await expectError(
      await api("/api/ai/generate", {
        method: "POST",
        cookie: pending.cookie,
        body: generateBody,
      }),
      403,
      ERROR_CODES.POLICY_CONSENT_REQUIRED,
      "Review the current policies",
    );
  });

  it("reports AI availability from stored settings", async () => {
    const disabled = await expectOk(
      await api("/api/ai/availability", { cookie: member.cookie }),
    );
    expect(disabled).toEqual({ aiEnabled: false });

    await enableAi();
    const enabled = await expectOk(
      await api("/api/ai/availability", { cookie: member.cookie }),
    );
    expect(enabled).toEqual({ aiEnabled: true });

    await setAiSetting({
      enabled: false,
      baseUrl: "https://api.example.test/v1",
      model: "test",
      protocol: responses,
    });
    expect(
      await expectOk(
        await api("/api/ai/availability", { cookie: member.cookie }),
      ),
    ).toEqual({ aiEnabled: false });

    await db
      .insert(systemSettings)
      .values({
        key: "ai",
        valueJson: {
          enabled: true,
          baseUrl: "https://api.example.test/v1",
          model: "test",
          protocol: responses,
        },
        secretsEncrypted: null,
      })
      .onConflictDoUpdate({
        target: systemSettings.key,
        set: {
          valueJson: {
            enabled: true,
            baseUrl: "https://api.example.test/v1",
            model: "test",
            protocol: responses,
          },
          secretsEncrypted: null,
        },
      });
    expect(
      await expectOk(
        await api("/api/ai/availability", { cookie: member.cookie }),
      ),
    ).toEqual({ aiEnabled: false });
  });

  it("generates copy through both protocols and records metrics", async () => {
    const chatProvider = await configure(
      chat_completions,
      "A Morning at the Market",
    );
    chatProvider.mockImplementation(async () =>
      Response.json({
        choices: [{ message: { content: " A Morning at the Market " } }],
        usage: { prompt_tokens: 12, completion_tokens: 5 },
      }),
    );
    const chatResponse = await api("/api/ai/generate", {
      method: "POST",
      cookie: member.cookie,
      body: { field: "title", action: translate, content: "清晨的市场" },
    });
    expect(chatResponse.headers.get("x-frame-options")).toBe("DENY");
    expect(chatResponse.headers.get("x-content-type-options")).toBe("nosniff");
    expect(await expectOk(chatResponse)).toEqual({
      text: "A Morning at the Market",
    });
    expect(chatProvider).toHaveBeenCalledTimes(1);
    const [chatUrl, chatInit] = chatProvider.mock.calls[0];
    expect(String(chatUrl)).toBe(
      "https://api.example.test/v1/chat/completions",
    );
    expect(new Headers(chatInit?.headers).get("authorization")).toBe(
      "Bearer test-key",
    );
    expect(new Headers(chatInit?.headers).get("x-opencode-client")).toBe(
      "opencode",
    );
    const chatPayload = JSON.parse(String(chatInit?.body));
    expect(chatPayload).toEqual({
      model: "test",
      messages: [
        { role: "system", content: expect.any(String) },
        { role: "user", content: "清晨的市场" },
      ],
      temperature: 0.3,
    });

    const responseProvider = await configure(
      responses,
      "清晨逛市场，感受最早醒来的人间烟火",
    );
    responseProvider.mockImplementation(async () =>
      Response.json({
        output_text: "清晨逛市场，感受最早醒来的人间烟火",
        usage: { input_tokens: 7, output_tokens: 9 },
      }),
    );
    const response = await api("/api/ai/generate", {
      method: "POST",
      cookie: member.cookie,
      body: { field: "title", action: expand, content: "清晨的市场" },
    });
    expect(await expectOk(response)).toEqual({
      text: "清晨逛市场，感受最早醒来的人间烟火",
    });
    expect(responseProvider).toHaveBeenCalledTimes(1);
    const [responseUrl, responseInit] = responseProvider.mock.calls[0];
    expect(String(responseUrl)).toBe("https://api.example.test/v1/responses");
    const responsePayload = JSON.parse(String(responseInit?.body));
    expect(responsePayload).toEqual({
      model: "test",
      instructions: expect.any(String),
      input: "清晨的市场",
      store: false,
    });

    const metrics = await db
      .select({
        metric: adminMetricEvents.metric,
        value: adminMetricEvents.value,
      })
      .from(adminMetricEvents)
      .where(
        and(
          eq(adminMetricEvents.dimensionKey, "test"),
          gte(adminMetricEvents.occurredAt, startedAt),
        ),
      );
    expect(
      metrics.map((row) => [row.metric, Number(row.value)]).sort(),
    ).toEqual(
      [
        ["ai_input_tokens", 12],
        ["ai_input_tokens", 7],
        ["ai_output_tokens", 5],
        ["ai_output_tokens", 9],
        ["ai_succeeded", 1],
        ["ai_succeeded", 1],
      ].sort(),
    );
  });

  it("maps validation, disabled and upstream failures without leaking credentials", async () => {
    const blank = await api("/api/ai/generate", {
      method: "POST",
      cookie: member.cookie,
      body: { field: "title", action: translate, content: "   " },
    });
    await expectError(
      blank,
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );
    const invalidJson = await api("/api/ai/generate", {
      method: "POST",
      cookie: member.cookie,
      rawBody: "{",
    });
    await expectError(
      invalidJson,
      400,
      ERROR_CODES.VALIDATION_ERROR,
      "Invalid form submission",
    );

    const disabledProvider = vi.fn<typeof fetch>();
    provider = disabledProvider;
    await expectError(
      await api("/api/ai/generate", {
        method: "POST",
        cookie: member.cookie,
        body: { field: "title", action: translate, content: "清晨的市场" },
      }),
      503,
      ERROR_CODES.AI_SERVICE_DISABLED,
      "AI service is disabled",
    );
    expect(disabledProvider).not.toHaveBeenCalled();

    const rejected = await configure(chat_completions, "Unused response");
    rejected.mockImplementation(async () =>
      Response.json(
        { error: { message: "Invalid Bearer test-key", type: "test-key" } },
        { status: 401 },
      ),
    );
    const rejectedResponse = await api("/api/ai/generate", {
      method: "POST",
      cookie: member.cookie,
      body: { field: "title", action: translate, content: "清晨的市场" },
    });
    const rejectedBody = await expectError(
      rejectedResponse,
      502,
      ERROR_CODES.AI_UPSTREAM_FAILED,
      "AI provider did not return valid publication copy",
    );
    expect(JSON.stringify(rejectedBody)).not.toContain("test-key");
    expect(rejected).toHaveBeenCalledTimes(1);

    const network = await configure(responses, "Unused response");
    network.mockRejectedValue(
      Object.assign(new Error("test-key"), { name: "TypeError" }),
    );
    const networkResponse = await api("/api/ai/generate", {
      method: "POST",
      cookie: member.cookie,
      body: { field: "title", action: translate, content: "清晨的市场" },
    });
    await expectError(
      networkResponse,
      502,
      ERROR_CODES.AI_UPSTREAM_FAILED,
      "AI provider did not return valid publication copy",
    );
    expect(network).toHaveBeenCalledTimes(2);

    const oversized = await configure(responses, "x".repeat(101));
    const oversizedResponse = await api("/api/ai/generate", {
      method: "POST",
      cookie: member.cookie,
      body: { field: "title", action: translate, content: "清晨的市场" },
    });
    await expectError(
      oversizedResponse,
      502,
      ERROR_CODES.AI_UPSTREAM_FAILED,
      "AI provider did not return valid publication copy",
    );
    expect(oversized).toHaveBeenCalledTimes(1);

    const failedMetrics = await db
      .select({
        metric: adminMetricEvents.metric,
        value: adminMetricEvents.value,
      })
      .from(adminMetricEvents)
      .where(
        and(
          eq(adminMetricEvents.dimensionKey, "test"),
          gte(adminMetricEvents.occurredAt, startedAt),
        ),
      );
    expect(
      failedMetrics.filter((row) => row.metric === "ai_failed").length,
    ).toBe(2);
  });

  it("enforces AI rate limits and reports unavailable Redis", async () => {
    const provider = await configure(responses, "清晨逛市场");
    const body = { field: "title", action: expand, content: "清晨的市场" };
    for (let index = 0; index < 6; index++) {
      const response = await api("/api/ai/generate", {
        method: "POST",
        cookie: member.cookie,
        body,
      });
      expect(await expectOk(response)).toEqual({ text: "清晨逛市场" });
    }
    expect(provider).toHaveBeenCalledTimes(6);
    const limited = await api("/api/ai/generate", {
      method: "POST",
      cookie: member.cookie,
      body,
    });
    await expectError(
      limited,
      429,
      ERROR_CODES.RATE_LIMITED,
      "Too many requests",
    );
    expect(provider).toHaveBeenCalledTimes(6);
    const limitedCandidates = await api("/api/ai/candidates", {
      method: "POST",
      cookie: member.cookie,
      body: {
        action: "translate",
        source: { title: "Morning walk" },
        platforms: [tiktok],
        candidateCount: 1,
        targetLanguage: "ja",
      },
    });
    await expectError(
      limitedCandidates,
      429,
      ERROR_CODES.RATE_LIMITED,
      "Too many requests",
    );

    await clearRateLimits();
    const redis = app.get(RedisService);
    const spy = vi.spyOn(redis, "getAppRedis").mockReturnValueOnce({
      core: {
        eval: async () => {
          throw new Error("offline");
        },
      },
      limitKey: () => "limit",
      trustClientIp: false,
    } as never);
    try {
      const unavailable = await api("/api/ai/generate", {
        method: "POST",
        cookie: member.cookie,
        body,
      });
      await expectError(
        unavailable,
        503,
        ERROR_CODES.RATE_LIMIT_UNAVAILABLE,
        "Rate limit service unavailable",
      );
    } finally {
      spy.mockRestore();
    }
  });

  it("returns validated candidates and rejects invalid copy", async () => {
    const output = {
      outputs: [
        {
          platform: tiktok,
          candidates: [
            { copy: { caption: "朝の散歩" } },
            { copy: { caption: "市場の朝" } },
          ],
        },
        {
          platform: youtube,
          candidates: [
            { copy: { title: "朝の散歩" } },
            { copy: { title: "市場の朝" } },
          ],
        },
      ],
    };
    const singleInput = {
      action: "translate",
      source: { title: "Morning walk" },
      platforms: [tiktok, youtube],
      candidateCount: 2,
      targetLanguage: "ja",
    };
    const provider = await configure(responses, JSON.stringify(output));
    const result = await api("/api/ai/candidates", {
      method: "POST",
      cookie: member.cookie,
      body: singleInput,
    });
    expect(aiCandidatesSchema.parse(await expectOk(result))).toEqual(output);
    expect(provider).toHaveBeenCalledTimes(1);
    const payload = JSON.parse(String(provider.mock.calls[0][1]?.body));
    expect(payload.store).toBe(false);
    expect(JSON.parse(payload.input)).toEqual(singleInput);

    await clearRateLimits();
    const invalid = await configure(responses, JSON.stringify(output));
    await expectError(
      await api("/api/ai/candidates", {
        method: "POST",
        cookie: member.cookie,
        body: { ...singleInput, action: "tag_candidates" },
      }),
      502,
      ERROR_CODES.AI_UPSTREAM_FAILED,
      "AI provider did not return valid publication copy",
    );
    expect(invalid).toHaveBeenCalledTimes(1);
  });

  it("handles draft candidates with real draft records and isolates failures", async () => {
    const nodeId = randomUUID();
    createdNodeIds.add(nodeId);
    await db.insert(storageNodes).values({
      ...r2Fixture("http://127.0.0.1:1", "ai"),
      id: nodeId,
      name: nodeId,
      accessKeyEncrypted: "unused",
      secretKeyEncrypted: "unused",
    });
    const media = Array.from({ length: 5 }, () => randomUUID());
    await db.insert(mediaFiles).values(
      media.map((id) => ({
        id,
        userId: member.id,
        storageNodeId: nodeId,
        objectKey: id,
        originalFilename: `${id}.mp4`,
        sizeBytes: 1n,
        mimeType: "video/mp4",
        status: mediaFileStatusSchema.enum.ready,
      })),
    );
    const youtubeAccount = randomUUID();
    const tiktokAccount = randomUUID();
    await db.insert(socialAccounts).values([
      {
        id: youtubeAccount,
        userId: member.id,
        platform: youtube,
        platformAccountId: youtubeAccount,
        username: "youtube",
        displayName: "YouTube",
        accessTokenEncrypted: "fixture",
      },
      {
        id: tiktokAccount,
        userId: member.id,
        platform: tiktok,
        platformAccountId: tiktokAccount,
        username: "tiktok",
        displayName: "TikTok",
        accessTokenEncrypted: "fixture",
      },
    ]);
    const batchId = randomUUID();
    const otherBatchId = randomUUID();
    await db.insert(publishBatches).values([
      { id: batchId, userId: member.id },
      { id: otherBatchId, userId: member.id },
    ]);
    const ids = {
      youtube: randomUUID(),
      tiktok: randomUUID(),
      empty: randomUUID(),
      changed: randomUUID(),
      foreign: randomUUID(),
    };
    await db.insert(publishRecords).values([
      {
        id: ids.youtube,
        userId: member.id,
        batchId,
        socialAccountId: youtubeAccount,
        mediaFileId: media[0],
        platform: youtube,
        status: publishStatusSchema.enum.draft,
        title: "Morning walk",
        description: "",
        tags: [],
        version: 1,
      },
      {
        id: ids.tiktok,
        userId: member.id,
        batchId,
        socialAccountId: tiktokAccount,
        mediaFileId: media[1],
        platform: tiktok,
        status: publishStatusSchema.enum.draft,
        caption: "朝の散歩",
        hashtags: [],
        version: 1,
      },
      {
        id: ids.empty,
        userId: member.id,
        batchId,
        socialAccountId: youtubeAccount,
        mediaFileId: media[2],
        platform: youtube,
        status: publishStatusSchema.enum.draft,
        title: null,
        description: null,
        tags: null,
        version: 1,
      },
      {
        id: ids.changed,
        userId: member.id,
        batchId,
        socialAccountId: youtubeAccount,
        mediaFileId: media[3],
        platform: youtube,
        status: publishStatusSchema.enum.draft,
        title: "Changed",
        description: "",
        tags: [],
        version: 2,
      },
      {
        id: ids.foreign,
        userId: member.id,
        batchId: otherBatchId,
        socialAccountId: youtubeAccount,
        mediaFileId: media[4],
        platform: youtube,
        status: publishStatusSchema.enum.draft,
        title: "Foreign",
        description: "",
        tags: [],
        version: 1,
      },
    ]);

    await enableAi(responses);
    provider = vi.fn<typeof fetch>().mockImplementation(async (_url, init) => {
      const payload = JSON.parse(String(init?.body));
      const input = JSON.parse(payload.input);
      const platform = input.platforms[0];
      const outputs =
        platform === tiktok
          ? [
              {
                platform: tiktok,
                candidates: [
                  { copy: { caption: "朝の散歩" } },
                  { copy: { caption: "市場の朝" } },
                ],
              },
            ]
          : [
              {
                platform: youtube,
                candidates: [
                  { copy: { title: "朝の散歩" } },
                  { copy: { title: "市場の朝" } },
                ],
              },
            ];
      return Response.json({
        output_text: JSON.stringify({ outputs }),
      });
    });
    const targets = [
      { id: ids.youtube, expectedVersion: 1 },
      { id: ids.empty, expectedVersion: 1 },
      { id: ids.tiktok, expectedVersion: 1 },
      { id: ids.changed, expectedVersion: 1 },
      { id: ids.foreign, expectedVersion: 1 },
    ];
    const result = await api("/api/ai/drafts/candidates", {
      method: "POST",
      cookie: member.cookie,
      body: {
        action: "rewrite",
        batchId,
        candidateCount: 2,
        targets,
      },
    });
    const data = aiDraftCandidatesSchema.parse(await expectOk(result));
    expect(
      data.results.map((entry) => [
        entry.id,
        "error" in entry ? entry.error.code : entry.outputs[0].platform,
      ]),
    ).toEqual([
      [ids.youtube, youtube],
      [ids.empty, ERROR_CODES.VALIDATION_ERROR],
      [ids.tiktok, tiktok],
      [ids.changed, ERROR_CODES.PUBLISH_TARGET_CONFLICT],
      [ids.foreign, ERROR_CODES.NOT_FOUND],
    ]);
    expect(provider).toHaveBeenCalledTimes(2);

    await clearRateLimits();
    const foreignBatchProvider = vi.fn<typeof fetch>();
    provider = foreignBatchProvider;
    await expectError(
      await api("/api/ai/drafts/candidates", {
        method: "POST",
        cookie: member.cookie,
        body: {
          action: "rewrite",
          batchId: randomUUID(),
          candidateCount: 2,
          targets: [{ id: ids.youtube, expectedVersion: 1 }],
        },
      }),
      404,
      ERROR_CODES.NOT_FOUND,
      "Publication target was not found",
    );
    expect(foreignBatchProvider).not.toHaveBeenCalled();
  });
});
