import {
  aiActionSchema,
  aiCandidatesSchema,
  aiDraftCandidatesSchema,
  aiProtocolSchema,
  ERROR_CODES,
  platformSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import { encryptJson } from "@tikhub/shared/server";
import { afterEach, expect, it, vi } from "vitest";
import { POST as models } from "../app/api/admin/settings/ai/models/route";
import { POST as testAiSettings } from "../app/api/admin/settings/ai/test/route";
import { POST as candidates } from "../app/api/ai/candidates/route";
import { POST as draftCandidates } from "../app/api/ai/drafts/candidates/route";
import { POST } from "../app/api/ai/generate/route";
import { generateCopy } from "./ai";
import { ApiFailure, handleApiError } from "./http";
import { webLogger } from "./log";

const { readSetting, requireUser, requireAdmin, limitAiRequest } = vi.hoisted(
  () => ({
    readSetting: vi.fn(),
    requireUser: vi.fn(() => ({ id: "viewer" })),
    requireAdmin: vi.fn(() => ({ id: "admin" })),
    limitAiRequest: vi.fn(),
  }),
);
const { requireOwnedBatch, readTarget } = vi.hoisted(() => ({
  requireOwnedBatch: vi.fn(),
  readTarget: vi.fn(),
}));
vi.mock("@/mocks/ai-candidates", () => ({
  mockCandidates: vi.fn(),
  mockDraftCandidates: vi.fn(),
}));
vi.mock("./publish-submit", () => ({ requireOwnedBatch }));
vi.mock("./publish-target-data", async (load) => ({
  ...(await load<typeof import("./publish-target-data")>()),
  readTarget,
}));
vi.mock("@/lib/config", () => ({ mockEnabled: false }));
vi.mock("@/mocks/admin-settings", () => ({
  testAiSettings: vi.fn(),
  mockAiModels: vi.fn(),
}));
vi.mock("@/mocks/ai-actions", () => ({ generateCopy: vi.fn() }));
vi.mock("@/mocks/route", () => ({
  mockAdminMutation: vi.fn(),
  mockMutation: vi.fn(),
}));
vi.mock("./database", () => ({ readSetting, webDb: vi.fn() }));
vi.mock("./env", () => ({
  getWebEnv: () => ({ ENCRYPTION_MASTER_KEY: "ab".repeat(32) }),
}));
vi.mock("./auth-guard", () => ({ requireUser, requireAdmin }));
vi.mock("./auth-response", () => ({ assertAuthOrigin: vi.fn() }));
vi.mock("./log", () => ({ webLogger: { warn: vi.fn(), error: vi.fn() } }));
vi.mock("./rate-limit", () => ({ limitAiRequest }));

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
  return new Request(`http://localhost${path}`, {
    method: "POST",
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
    await expect(generateCopy(input)).resolves.toEqual({ text: output });
    expect(provider).toHaveBeenCalledTimes(1);

    const response = await POST(request(input));
    expect(response.status).toBe(200);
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
  await expect(generateCopy(scenarios[0].input)).resolves.toEqual({
    text: "Preferred",
  });
});

it.each([
  { protocol: chat_completions, path: "/chat/completions" },
  { protocol: responses, path: "/responses" },
])("tests admin connectivity via $protocol", async ({ protocol, path }) => {
  const provider = configure(protocol, "OK", chat_completions);
  const override =
    protocol === responses
      ? {
          protocol,
          baseUrl: "https://override.example.test/v1///",
          model: "override",
          apiKey: "override-key",
        }
      : {};
  const response = await testAiSettings(
    request(override, "/api/admin/settings/ai/test"),
  );

  expect(response.status).toBe(200);
  await expect(response.json()).resolves.toEqual({
    ok: true,
    data: { protocol, path },
  });
  expect(requireAdmin).toHaveBeenCalledOnce();
  expect(provider).toHaveBeenCalledOnce();
  const [url, init] = provider.mock.calls[0];
  const host = override.baseUrl ? "override" : "api";
  expect(String(url)).toBe(`https://${host}.example.test/v1${path}`);
  expectOpenCodeHeaders(init);
  expect(new Headers(init?.headers).get("authorization")).toBe(
    `Bearer ${override.apiKey ?? "test-key"}`,
  );
  const payload = JSON.parse(String(init?.body));
  expect(payload.model).toBe(override.model ?? "test");
  if (protocol === responses) {
    expect(payload).toEqual({
      model: "override",
      instructions: "Reply with only OK.",
      input: "Connection test.",
      store: false,
    });
  } else {
    expect(payload).toEqual({
      model: "test",
      messages: [
        { role: "system", content: "Reply with only OK." },
        { role: "user", content: "Connection test." },
      ],
      temperature: 0.3,
    });
  }
});

it("maps an upstream rejection to the same sanitized error on both routes", async () => {
  const provider = configure(chat_completions, "Unused response");
  provider.mockImplementation(async () =>
    Response.json(
      { error: { message: "Invalid Bearer test-key", type: "test-key" } },
      { status: 401 },
    ),
  );

  for (const response of [
    await POST(request(scenarios[0].input)),
    await testAiSettings(request({}, "/api/admin/settings/ai/test")),
  ]) {
    expect(response.status).toBe(502);
    await expect(response.json()).resolves.toEqual({
      ok: false,
      error: {
        code: ERROR_CODES.AI_UPSTREAM_FAILED,
        message: "AI provider did not return valid publication copy",
      },
    });
  }
  expect(provider).toHaveBeenCalledTimes(2);
  expect(vi.mocked(webLogger.warn).mock.calls).toEqual(
    Array.from({ length: 2 }, () => [
      { protocol: chat_completions, status: 401, kind: "http" },
      "AI provider request failed",
    ]),
  );
});

it.each([
  { name: "TypeError", kind: "network" },
  { name: "AbortError", kind: "timeout" },
])("retries a $kind failure once and returns 502", async ({ name, kind }) => {
  const provider = configure(responses, "Unused response");
  provider.mockRejectedValue(Object.assign(new Error("test-key"), { name }));

  const response = await POST(request(scenarios[0].input));
  expect(response.status).toBe(502);
  await expect(response.json()).resolves.toMatchObject({
    error: { code: ERROR_CODES.AI_UPSTREAM_FAILED },
  });
  expect(provider).toHaveBeenCalledTimes(2);
  expect(webLogger.warn).toHaveBeenCalledExactlyOnceWith(
    { protocol: responses, status: undefined, kind },
    "AI provider request failed",
  );
});

it("rejects blank content before contacting the provider", async () => {
  const provider = configure(chat_completions, "Unused response");
  const response = await POST(
    request({ ...scenarios[0].input, content: "   " }),
  );
  expect(response.status).toBe(400);
  await expect(response.json()).resolves.toMatchObject({
    error: { code: ERROR_CODES.VALIDATION_ERROR },
  });
  expect(provider).not.toHaveBeenCalled();
});

it.each([translate, expand])(
  "rejects oversized tags before and after %s",
  async (action) => {
    const input = { field: "tags", action, content: "旅行" };
    const oversized = "x".repeat(501);
    const provider = configure(responses, oversized);
    expect((await POST(request({ ...input, content: oversized }))).status).toBe(
      400,
    );
    expect(provider).not.toHaveBeenCalled();
    const response = await POST(request(input));
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({
      error: { code: ERROR_CODES.AI_UPSTREAM_FAILED },
    });
  },
);

it("rejects a provider result exceeding the selected field limit", async () => {
  configure(responses, "x".repeat(101));
  const response = await POST(request(scenarios[0].input));
  expect(response.status).toBe(502);
  await expect(response.json()).resolves.toMatchObject({
    error: { code: ERROR_CODES.AI_UPSTREAM_FAILED },
  });
});

it.each([chat_completions, responses])(
  "rejects a whitespace-only %s response",
  async (protocol) => {
    configure(protocol, "   ");
    const response = await POST(request(scenarios[0].input));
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
    const error = await generateCopy(scenarios[0].input).catch(
      (failure) => failure,
    );
    const response = handleApiError(error, { error: vi.fn() });
    expect(response.status).toBe(503);
    await expect(response.json()).resolves.toMatchObject({
      error: { code: ERROR_CODES.AI_SERVICE_DISABLED },
    });
    expect(provider).not.toHaveBeenCalled();
  },
);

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
  const result = await candidates(request(singleInput, "/api/ai/candidates"));
  expect(result.status).toBe(200);
  expect(aiCandidatesSchema.parse((await result.json()).data)).toEqual(output);
  expect(limitAiRequest.mock.calls).toEqual([["viewer"]]);
  const payload = JSON.parse(String(provider.mock.calls[0][1]?.body));
  expect(payload.store).toBe(false);
  expect(JSON.parse(payload.input)).toEqual(singleInput);
});

it("rejects copy fields outside the requested platform or writing task", async () => {
  configure(responses, JSON.stringify(output));
  const result = await candidates(
    request({ ...singleInput, action: "tag_candidates" }),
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
  const result = await draftCandidates(request(batchInput));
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
  requireUser.mockImplementationOnce(() => {
    throw new ApiFailure(ERROR_CODES.UNAUTHORIZED, "Missing session");
  });
  expect((await candidates(request(singleInput))).status).toBe(401);
  requireUser.mockImplementationOnce(() => {
    throw new ApiFailure(ERROR_CODES.UNAUTHORIZED, "Missing session");
  });
  expect((await draftCandidates(request(batchInput))).status).toBe(401);
  requireOwnedBatch.mockRejectedValueOnce(
    new ApiFailure(ERROR_CODES.NOT_FOUND, "Missing batch"),
  );
  expect((await draftCandidates(request(batchInput))).status).toBe(404);
  expect(readTarget).not.toHaveBeenCalled();
  expect(readSetting).not.toHaveBeenCalled();
});

const modelsPath = "/api/admin/settings/ai/models";
it("lists sorted unique models with the saved key and no selected model", async () => {
  const provider = configure(responses, "");
  provider.mockResolvedValue(
    Response.json({ data: ["z", " a ", "", " ", "a"].map((id) => ({ id })) }),
  );
  const response = await models(request({ apiKey: "", model: "" }, modelsPath));
  expect(await response.json()).toEqual({
    ok: true,
    data: { models: ["a", "z"] },
  });
  expect(requireAdmin).toHaveBeenCalledOnce();
  const [url, init] = provider.mock.calls[0];
  expect(String(url)).toBe("https://api.example.test/v1/models");
  expect(init).toMatchObject({ method: "GET", redirect: "error" });
  expectOpenCodeHeaders(init);
  expect(new Headers(init?.headers).get("authorization")).toBe(
    "Bearer test-key",
  );
});

it("requires a fresh key for a new endpoint and accepts empty lists", async () => {
  const provider = configure(responses, "");
  const baseUrl = "https://other.example.test/api";
  expect((await models(request({ baseUrl }, modelsPath))).status).toBe(400);
  expect(provider).not.toHaveBeenCalled();
  provider.mockResolvedValue(Response.json({ data: [] }));
  const result = await models(
    request({ baseUrl, apiKey: "new-key" }, modelsPath),
  );
  expect(await result.json()).toEqual({ ok: true, data: { models: [] } });
  expect(
    new Headers(provider.mock.calls[0][1]?.headers).get("authorization"),
  ).toBe("Bearer new-key");
});

it.each([
  [401, "authentication"],
  [403, "authentication"],
  [404, "unsupported"],
  [0, "timeout"],
  [200, "invalid_response"],
  [201, "invalid_response"],
  [202, "invalid_response"],
] as const)("handles model provider failure %i", async (status, reason) => {
  const provider = configure(responses, "");
  if (!status)
    provider.mockRejectedValue(
      Object.assign(new Error("test-key"), { name: "AbortError" }),
    );
  else
    provider.mockImplementation(async () =>
      status === 201
        ? new Response("bad json", {
            headers: { "Content-Type": "application/json" },
          })
        : Response.json(
            status === 202 ? { data: [{ id: 12 }] } : { error: "test-key" },
            { status },
          ),
    );
  const response = await models(request({}, modelsPath));
  expect(response.status).toBe(502);
  const body = await response.json();
  expect(body).toMatchObject({
    error: { code: ERROR_CODES.AI_UPSTREAM_FAILED, details: { reason } },
  });
  expect(JSON.stringify(body)).not.toContain("test-key");
});
