import "reflect-metadata";
import { Global, Module } from "@nestjs/common";
import {
  APP_FILTER,
  APP_GUARD,
  APP_INTERCEPTOR,
  NestFactory,
} from "@nestjs/core";
import {
  ApiFailure,
  aiActionSchema,
  aiCandidatesSchema,
  aiDraftCandidatesSchema,
  aiProtocolSchema,
  ERROR_CODES,
  type ProfileUser,
  platformSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import { encryptJson } from "@tikhub/shared/server";
import express from "express";
import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { AccessGuard } from "../../common/access.guard.js";
import { ApiExceptionFilter } from "../../common/api-exception.filter.js";
import { ApiResponseInterceptor } from "../../common/api-response.interceptor.js";
import { DatabaseService } from "../../common/database.service.js";
import { LoggerService } from "../../common/logger.service.js";
import { RateLimitService } from "../../common/rate-limit.service.js";
import { securityHeadersMiddleware } from "../../common/security-headers.middleware.js";
import { WebErrorsService } from "../../common/web-errors.service.js";
import { WebResponseAdapter } from "../../common/web-response.adapter.js";
import { SessionService } from "../auth/session.service.js";
import { AiModule } from "./ai.module.js";
import { AiService } from "./ai.service.js";

const { readSetting, recordMetricEvents, requireOwnedBatch, readTarget } =
  vi.hoisted(() => ({
    readSetting: vi.fn(),
    recordMetricEvents: vi.fn().mockResolvedValue(undefined),
    requireOwnedBatch: vi.fn(),
    readTarget: vi.fn(),
  }));
vi.mock("@tikhub/db", async (load) => ({
  ...(await load<typeof import("@tikhub/db")>()),
  readSetting,
  recordMetricEvents,
  requireOwnedBatch,
  readTarget,
}));
vi.mock("../../config/env.js", () => ({
  getApiEnv: () => ({ ENCRYPTION_MASTER_KEY: "ab".repeat(32) }),
}));

const realFetch = globalThis.fetch;
const viewer: ProfileUser = {
  id: "viewer",
  email: "viewer@example.test",
  name: "Viewer",
  role: "user",
  status: "active",
};
const sessions = {
  requireUser: vi.fn(
    async (
      _headers: Headers,
      options?: {
        authorize?: (
          user: ProfileUser,
          consentRequired: boolean,
        ) => Promise<void>;
      },
    ) => {
      await options?.authorize?.(viewer, false);
      return viewer;
    },
  ),
  requireAdmin: vi.fn(),
  assertAuthOriginHeaders: vi.fn(async () => undefined),
};
const limitAiRequest = vi.fn();
const logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() };
const webErrors = { recordApiError: vi.fn() };

@Global()
@Module({
  providers: [
    { provide: DatabaseService, useValue: { getDb: () => ({}) } },
    { provide: LoggerService, useValue: logger },
    { provide: RateLimitService, useValue: { limitAiRequest } },
    { provide: WebErrorsService, useValue: webErrors },
    { provide: SessionService, useValue: sessions },
    WebResponseAdapter,
  ],
  exports: [
    DatabaseService,
    LoggerService,
    RateLimitService,
    WebErrorsService,
    SessionService,
    WebResponseAdapter,
  ],
})
class TestCommonModule {}

@Module({
  imports: [TestCommonModule, AiModule],
  providers: [
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
    { provide: APP_GUARD, useClass: AccessGuard },
  ],
})
class TestModule {}

let app: Awaited<ReturnType<typeof NestFactory.create>>;
let apiOrigin = "";
let ai: AiService;

beforeAll(async () => {
  app = await NestFactory.create(TestModule, { bodyParser: false });
  app.setGlobalPrefix("api");
  app.use(securityHeadersMiddleware);
  app.use(express.raw({ type: "*/*", limit: "1mb" }));
  await app.listen(0, "127.0.0.1");
  const address = app.getHttpServer().address();
  if (!address || typeof address === "string")
    throw new Error("API test port unavailable");
  apiOrigin = `http://127.0.0.1:${address.port}`;
  ai = app.get(AiService);
});

afterAll(async () => {
  await app?.close();
});

afterEach(() => {
  readSetting.mockReset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const { chat_completions, responses } = aiProtocolSchema.enum;
const { translate, expand } = aiActionSchema.enum;
const scenarios = [
  {
    input: { field: "title", action: translate, content: "清晨的市场" },
    output: "A Morning at the Market",
    prompt:
      /brand names, proper nouns, existing #hashtags, and emoji.*title concise and on a single line.*100 characters/,
  },
  {
    input: {
      field: "description",
      action: translate,
      content: "Morning at the market.\n\nCome walk with us! #Market 🌞",
    },
    output: "清晨的市场。\n\n和我们一起逛逛吧！#Market 🌞",
    prompt:
      /brand names, proper nouns, existing #hashtags, and emoji.*natural, fluent description.*original paragraph breaks.*2200 characters/,
  },
  {
    input: { field: "title", action: expand, content: "清晨的市场" },
    output: "清晨逛市场，感受最早醒来的人间烟火",
    prompt:
      /same language.*proper nouns and existing #hashtags.*single-line title.*40 Chinese characters or 90 English characters.*unrelated hashtags.*100 characters/,
  },
  {
    input: {
      field: "description",
      action: expand,
      content: "A morning market",
    },
    output:
      "Explore a morning at the market. Which stall would you visit first?",
    prompt:
      /same language.*proper nouns and existing #hashtags.*scene or key highlights.*readable structure.*like, comment, or follow.*Avoid generic filler.*2200 characters/,
  },
  {
    input: { field: "tags", action: translate, content: "旅行,摄影" },
    output: "travel,photography",
    prompt:
      /Preserve brand names and proper nouns.*plain tags separated by commas, without #.*500 characters/,
  },
  {
    input: { field: "tags", action: expand, content: "travel" },
    output: "travel,road trip,adventure",
    prompt:
      /Keep all original tags.*same language.*plain tags separated by commas, without #.*500 characters/,
  },
] as const;

function configure(
  protocol: typeof chat_completions | typeof responses,
  output: string,
  savedProtocol = protocol,
) {
  readSetting.mockResolvedValue({
    valueJson: {
      enabled: true,
      baseUrl: "https://api.example.test/v1///",
      model: "test",
      protocol: savedProtocol,
    },
    secretsEncrypted: encryptJson({ apiKey: "test-key" }, "ab".repeat(32)),
  });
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
  const provider = vi
    .fn<typeof fetch>()
    .mockImplementation(async () => Response.json(reply));
  vi.stubGlobal("fetch", provider);
  return provider;
}

function expectOpenCodeHeaders(init?: RequestInit) {
  const headers = new Headers(init?.headers);
  const id = headers.get("x-opencode-session-id");
  expect(id).toMatch(/^ses_[a-f0-9]{32}$/);
  expect(headers.get("x-session-id")).toBe(id);
  expect(headers.get("x-session-affinity")).toBe(id);
  expect(headers.get("x-opencode-session")).toBe(id);
  expect(headers.get("x-opencode-client")).toBe("opencode");
  expect(headers.get("x-opencode-project")).toBe("opencode");
  expect(headers.get("user-agent")).toBe("opencode/latest/2.6.7/opencode");
  expect(
    [...headers.keys()].filter((key) => key.startsWith("x-stainless-")),
  ).toEqual([]);
  expect(headers.get("content-type")).toBe(
    init?.method === "GET" ? null : "application/json",
  );
}

function request(body: unknown, path = "/api/ai/generate") {
  return realFetch(new URL(path, apiOrigin), {
    method: "POST",
    headers: { "content-type": "application/json", origin: "http://localhost" },
    body: JSON.stringify(body),
  });
}

it.each(
  [chat_completions, responses].flatMap((protocol) =>
    scenarios.map((scenario) => ({ protocol, ...scenario })),
  ),
)(
  "handles $input.action for $input.field with one stateless $protocol call per request",
  async ({ protocol, input, output, prompt }) => {
    const provider = configure(protocol, output);
    await expect(ai.generateCopy(input)).resolves.toEqual({ text: output });
    expect(provider).toHaveBeenCalledTimes(1);

    const response = await request(input);
    expect(response.status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    await expect(response.json()).resolves.toEqual({
      ok: true,
      data: { text: output },
    });
    expect(limitAiRequest.mock.calls).toEqual([["viewer"]]);
    expect(provider).toHaveBeenCalledTimes(2);

    for (const [url, init] of provider.mock.calls) {
      const chat = protocol === chat_completions;
      expect(String(url)).toBe(
        `https://api.example.test/v1/${chat ? "chat/completions" : "responses"}`,
      );
      expectOpenCodeHeaders(init);
      expect(new Headers(init?.headers).get("authorization")).toBe(
        "Bearer test-key",
      );
      expect(init?.redirect).toBe("error");
      const payload = JSON.parse(String(init?.body));
      const systemPrompt = chat
        ? payload.messages[0].content
        : payload.instructions;
      expect(systemPrompt).toMatch(
        /Output only the final text itself.*explanations, prefixes, enclosing quotation marks, list numbering, or Markdown code blocks/,
      );
      if (input.action === translate) {
        expect(systemPrompt).toMatch(
          /predominantly Chinese text into idiomatic English and all other text into natural Simplified Chinese/,
        );
      }
      if (chat) {
        expect(payload).toEqual({
          model: "test",
          messages: [
            { role: "system", content: expect.stringMatching(prompt) },
            { role: "user", content: input.content },
          ],
          temperature: 0.3,
        });
      } else {
        expect(payload).toEqual({
          model: "test",
          instructions: expect.stringMatching(prompt),
          input: input.content,
          store: false,
        });
      }
    }
  },
);

it("prefers Responses output_text over individual output fragments", async () => {
  const provider = configure(responses, "Unused response");
  provider.mockResolvedValueOnce(
    Response.json({
      output_text: " \nPreferred\t ",
      output: [
        {
          type: "message",
          content: [{ type: "output_text", text: "Fallback" }],
        },
      ],
    }),
  );
  await expect(ai.generateCopy(scenarios[0].input)).resolves.toEqual({
    text: "Preferred",
  });
});

it("maps an upstream rejection to a sanitized error", async () => {
  const provider = configure(chat_completions, "Unused response");
  provider.mockImplementation(async () =>
    Response.json(
      { error: { message: "Invalid Bearer test-key", type: "test-key" } },
      { status: 401 },
    ),
  );

  const response = await request(scenarios[0].input);
  expect(response.status).toBe(502);
  await expect(response.json()).resolves.toEqual({
    ok: false,
    error: {
      code: ERROR_CODES.AI_UPSTREAM_FAILED,
      message: "AI provider did not return valid publication copy",
    },
  });
  expect(provider).toHaveBeenCalledTimes(1);
  expect(vi.mocked(logger.warn).mock.calls).toEqual([
    [
      { protocol: chat_completions, status: 401, kind: "http" },
      "AI provider request failed",
    ],
  ]);
});

it.each([
  { name: "TypeError", kind: "network" },
  { name: "AbortError", kind: "timeout" },
])("retries a $kind failure once and returns 502", async ({ name, kind }) => {
  const provider = configure(responses, "Unused response");
  provider.mockRejectedValue(Object.assign(new Error("test-key"), { name }));

  const response = await request(scenarios[0].input);
  expect(response.status).toBe(502);
  await expect(response.json()).resolves.toMatchObject({
    error: { code: ERROR_CODES.AI_UPSTREAM_FAILED },
  });
  expect(provider).toHaveBeenCalledTimes(2);
  expect(logger.warn).toHaveBeenCalledExactlyOnceWith(
    { protocol: responses, status: undefined, kind },
    "AI provider request failed",
  );
});

it("rejects blank content before contacting the provider", async () => {
  const provider = configure(chat_completions, "Unused response");
  const response = await request({
    ...scenarios[0].input,
    content: "   ",
  });
  expect(response.status).toBe(400);
  await expect(response.json()).resolves.toMatchObject({
    error: { code: ERROR_CODES.VALIDATION_ERROR },
  });
  expect(provider).not.toHaveBeenCalled();
  expect(limitAiRequest).not.toHaveBeenCalled();
});

it.each([translate, expand])(
  "rejects oversized tags before and after %s",
  async (action) => {
    const input = { field: "tags", action, content: "旅行" };
    const oversized = "x".repeat(501);
    const provider = configure(responses, oversized);
    expect((await request({ ...input, content: oversized })).status).toBe(400);
    expect(provider).not.toHaveBeenCalled();
    const response = await request(input);
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: { code: ERROR_CODES.AI_UPSTREAM_FAILED },
    });
  },
);

it("rejects a provider result exceeding the selected field limit", async () => {
  configure(responses, "x".repeat(101));
  const response = await request(scenarios[0].input);
  expect(response.status).toBe(502);
  await expect(response.json()).resolves.toMatchObject({
    error: { code: ERROR_CODES.AI_UPSTREAM_FAILED },
  });
});

it.each([chat_completions, responses])(
  "rejects a whitespace-only %s response",
  async (protocol) => {
    configure(protocol, "   ");
    const response = await request(scenarios[0].input);
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: ERROR_CODES.AI_UPSTREAM_FAILED },
    });
  },
);

it.each([undefined, { valueJson: { enabled: false } }])(
  "returns 503 without calling a provider when unavailable",
  async (setting) => {
    readSetting.mockResolvedValue(setting);
    const provider = vi.fn();
    vi.stubGlobal("fetch", provider);
    await expect(ai.generateCopy(scenarios[0].input)).rejects.toMatchObject({
      code: ERROR_CODES.AI_SERVICE_DISABLED,
    });
    const response = await request(scenarios[0].input);
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: ERROR_CODES.AI_SERVICE_DISABLED },
    });
    expect(provider).not.toHaveBeenCalled();
  },
);

it("reports corrupted AI credentials as a configuration error instead of disabled", async () => {
  readSetting.mockResolvedValue({
    valueJson: {
      enabled: true,
      baseUrl: "https://api.example.test/v1",
      model: "test",
      protocol: responses,
    },
    secretsEncrypted: "not-encrypted",
  });
  const provider = vi.fn();
  vi.stubGlobal("fetch", provider);
  const availability = await realFetch(
    new URL("/api/ai/availability", apiOrigin),
    { headers: { origin: "http://localhost" } },
  );
  expect(availability.status).toBe(400);
  await expect(availability.json()).resolves.toMatchObject({
    ok: false,
    error: { code: ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE },
  });
  const generate = await request(scenarios[0].input);
  expect(generate.status).toBe(400);
  await expect(generate.json()).resolves.toMatchObject({
    error: { code: ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE },
  });
  expect(provider).not.toHaveBeenCalled();
  expect(logger.error).toHaveBeenCalledWith(
    { err: expect.any(Error) },
    "AI credentials could not be decrypted",
  );
});

it("reports decrypted AI credentials without an API key as incomplete", async () => {
  readSetting.mockResolvedValue({
    valueJson: {
      enabled: true,
      baseUrl: "https://api.example.test/v1",
      model: "test",
      protocol: responses,
    },
    secretsEncrypted: encryptJson({}, "ab".repeat(32)),
  });
  const provider = vi.fn();
  vi.stubGlobal("fetch", provider);
  const availability = await realFetch(
    new URL("/api/ai/availability", apiOrigin),
    { headers: { origin: "http://localhost" } },
  );
  expect(availability.status).toBe(400);
  await expect(availability.json()).resolves.toMatchObject({
    ok: false,
    error: { code: ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE },
  });
  expect(provider).not.toHaveBeenCalled();
  expect(logger.error).toHaveBeenCalledWith(
    {},
    "AI credentials are incomplete",
  );
});

it("reports AI availability from the stored setting", async () => {
  readSetting.mockResolvedValue(undefined);
  const disabled = await realFetch(new URL("/api/ai/availability", apiOrigin), {
    headers: { origin: "http://localhost" },
  });
  expect(disabled.status).toBe(200);
  await expect(disabled.json()).resolves.toEqual({
    ok: true,
    data: { aiEnabled: false },
  });

  configure(responses, "Unused response");
  const enabled = await realFetch(new URL("/api/ai/availability", apiOrigin), {
    headers: { origin: "http://localhost" },
  });
  expect(enabled.status).toBe(200);
  await expect(enabled.json()).resolves.toEqual({
    ok: true,
    data: { aiEnabled: true },
  });
});

const { tiktok, youtube } = platformSchema.enum;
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
const batchInput = {
  action: "rewrite",
  batchId: "batch",
  candidateCount: 2,
  targets: ["first", "upstream", "foreign", "changed", "last"].map((id) => ({
    id,
    expectedVersion: 1,
  })),
};

it("returns validated candidates for both platforms with the requested language and counts the work", async () => {
  const provider = configure(responses, JSON.stringify(output));
  const result = await request(singleInput, "/api/ai/candidates");
  expect(result.status).toBe(200);
  expect(aiCandidatesSchema.parse((await result.json()).data)).toEqual(output);
  expect(limitAiRequest.mock.calls).toEqual([["viewer"]]);
  const payload = JSON.parse(String(provider.mock.calls[0][1]?.body));
  expect(payload.store).toBe(false);
  expect(JSON.parse(payload.input)).toEqual(singleInput);
});

it("rejects copy fields outside the requested platform or writing task", async () => {
  configure(responses, JSON.stringify(output));
  const result = await request(
    { ...singleInput, action: "tag_candidates" },
    "/api/ai/candidates",
  );
  expect(result.status).toBe(502);
});

it("isolates selected-draft failures and preserves their input order", async () => {
  const response = { outputs: [output.outputs[1]] };
  const provider = configure(responses, JSON.stringify(response));
  provider.mockImplementation(async (_, init) => {
    const { input } = JSON.parse(String(init?.body));
    return Response.json({
      output_text:
        JSON.parse(input).source.title === "upstream"
          ? "invalid JSON"
          : JSON.stringify(response),
    });
  });
  requireOwnedBatch.mockResolvedValueOnce(undefined);
  readTarget.mockImplementation(async (_db, _owner, id) =>
    id === "foreign"
      ? []
      : [
          {
            id,
            batchId: batchInput.batchId,
            platform: youtube,
            status: publishStatusSchema.enum.draft,
            version: id === "changed" ? 2 : 1,
            title: id,
            description: "",
            tags: [],
            scheduledAt: null,
            updatedAt: new Date(),
          },
        ],
  );
  const result = await request(batchInput, "/api/ai/drafts/candidates");
  expect(result.status).toBe(200);
  const { results } = aiDraftCandidatesSchema.parse((await result.json()).data);
  expect(
    results.map((entry) => [
      entry.id,
      "error" in entry ? entry.error.code : entry.outputs[0].platform,
    ]),
  ).toEqual([
    ["first", youtube],
    ["upstream", ERROR_CODES.AI_UPSTREAM_FAILED],
    ["foreign", ERROR_CODES.NOT_FOUND],
    ["changed", ERROR_CODES.PUBLISH_TARGET_CONFLICT],
    ["last", youtube],
  ]);
  expect(readTarget.mock.calls.map(([, owner, id]) => [owner, id])).toEqual(
    batchInput.targets.map(({ id }) => ["viewer", id]),
  );
  expect(provider).toHaveBeenCalledTimes(3);
  expect(limitAiRequest.mock.calls).toEqual([["viewer"]]);
});

it("rejects missing sessions and foreign batches before reading copy or calling AI", async () => {
  sessions.requireUser.mockRejectedValueOnce(
    new ApiFailure(ERROR_CODES.UNAUTHORIZED, "Missing session"),
  );
  expect((await request(singleInput, "/api/ai/candidates")).status).toBe(401);
  sessions.requireUser.mockRejectedValueOnce(
    new ApiFailure(ERROR_CODES.UNAUTHORIZED, "Missing session"),
  );
  expect((await request(batchInput, "/api/ai/drafts/candidates")).status).toBe(
    401,
  );
  requireOwnedBatch.mockRejectedValueOnce(
    new ApiFailure(ERROR_CODES.NOT_FOUND, "Missing batch"),
  );
  expect((await request(batchInput, "/api/ai/drafts/candidates")).status).toBe(
    404,
  );
  expect(readTarget).not.toHaveBeenCalled();
  expect(readSetting).not.toHaveBeenCalled();
});
