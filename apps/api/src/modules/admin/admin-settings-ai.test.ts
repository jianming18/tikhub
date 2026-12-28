import {
  aiProtocolSchema,
  aiSettingsTestSchema,
  ERROR_CODES,
} from "@tikhub/shared";
import { encryptJson } from "@tikhub/shared/server";
import { afterEach, expect, it, vi } from "vitest";
import { AiService } from "../ai/ai.service.js";
import { SettingsCredentialsService } from "./settings-credentials.service.js";

const { readSetting, recordMetricEvents } = vi.hoisted(() => ({
  readSetting: vi.fn(),
  recordMetricEvents: vi.fn(async () => {}),
}));
vi.mock("@tikhub/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tikhub/db")>()),
  readSetting,
  recordMetricEvents,
}));
vi.mock("../../config/env.js", () => ({
  getApiEnv: () => ({ ENCRYPTION_MASTER_KEY: "ab".repeat(32) }),
}));

afterEach(() => {
  readSetting.mockReset();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});

const { chat_completions, responses } = aiProtocolSchema.enum;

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

function service(logger = { warn: vi.fn(), error: vi.fn(), info: vi.fn() }) {
  const database = { getDb: () => ({}) } as never;
  const ai = new AiService(database, logger as never);
  return {
    logger,
    settings: new SettingsCredentialsService(
      database,
      ai,
      { createMailer: vi.fn() } as never,
      { siteOrigin: vi.fn() } as never,
    ),
  };
}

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
  const result = await service().settings.testAi(override);

  expect(result).toEqual({ protocol, path });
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

it("maps an upstream rejection to a sanitized error on admin test", async () => {
  const provider = configure(chat_completions, "Unused response");
  provider.mockImplementation(async () =>
    Response.json(
      { error: { message: "Invalid Bearer test-key", type: "test-key" } },
      { status: 401 },
    ),
  );
  const { settings, logger } = service();
  await expect(settings.testAi({})).rejects.toMatchObject({
    code: ERROR_CODES.AI_UPSTREAM_FAILED,
    message: "AI provider did not return valid publication copy",
  });
  expect(provider).toHaveBeenCalledTimes(1);
  expect(vi.mocked(logger.warn).mock.calls).toEqual([
    [
      { protocol: chat_completions, status: 401, kind: "http" },
      "AI provider request failed",
    ],
  ]);
});

it("lists sorted unique models with the saved key and no selected model", async () => {
  const provider = configure(responses, "");
  provider.mockResolvedValue(
    Response.json({ data: ["z", " a ", "", " ", "a"].map((id) => ({ id })) }),
  );
  const result = await service().settings.listAiModels(
    aiSettingsTestSchema.parse({ apiKey: "", model: "" }),
  );
  expect(result).toEqual({ models: ["a", "z"] });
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
  await expect(
    service().settings.listAiModels({ baseUrl }),
  ).rejects.toMatchObject({ code: ERROR_CODES.VALIDATION_ERROR });
  expect(provider).not.toHaveBeenCalled();
  provider.mockResolvedValue(Response.json({ data: [] }));
  const result = await service().settings.listAiModels({
    baseUrl,
    apiKey: "new-key",
  });
  expect(result).toEqual({ models: [] });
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
  await expect(service().settings.listAiModels({})).rejects.toMatchObject({
    code: ERROR_CODES.AI_UPSTREAM_FAILED,
    details: { reason },
  });
});
