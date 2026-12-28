import { randomUUID } from "node:crypto";
import { type Db, recordMetricEvents } from "@tikhub/db";
import {
  type AiGenerateInput,
  ApiFailure,
  aiActionSchema,
  aiFieldSchema,
  aiProtocolSchema,
  aiRequestMaxRetries,
  aiRequestTimeoutMs,
  aiSettingsInputSchema,
  aiTextSchema,
  copyTextLimits,
  ERROR_CODES,
} from "@tikhub/shared";
import { decryptJson } from "@tikhub/shared/server";
import OpenAI from "openai";
import { z } from "zod";

const publicSettings = aiSettingsInputSchema.omit({ apiKey: true });
type AiConfig = z.infer<typeof publicSettings> & { apiKey: string };

type AiSettingRow = {
  valueJson: unknown;
  secretsEncrypted: string | null;
};

export type AiRuntimeDeps = {
  readSetting: (key: "ai") => Promise<AiSettingRow | undefined>;
  getDb: () => Db;
  getEnv: () => { ENCRYPTION_MASTER_KEY: string };
  logger: {
    warn: (context: object, message: string) => void;
    error: (context: object, message: string) => void;
  };
};

export function createAiRuntime({
  readSetting,
  getDb,
  getEnv,
  logger,
}: AiRuntimeDeps) {
  async function readAi() {
    const setting = await readSetting("ai");
    const parsed = publicSettings.safeParse(setting?.valueJson);
    if (
      !parsed.success ||
      !parsed.data.enabled ||
      !parsed.data.baseUrl ||
      !parsed.data.model ||
      !setting?.secretsEncrypted
    )
      return null;
    let apiKey: unknown;
    try {
      ({ apiKey } = decryptJson(
        setting.secretsEncrypted,
        getEnv().ENCRYPTION_MASTER_KEY,
      ));
    } catch (err) {
      logger.error({ err }, "AI credentials could not be decrypted");
      throw new ApiFailure(
        ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        "AI credentials could not be decrypted",
      );
    }
    if (typeof apiKey !== "string" || !apiKey.trim()) {
      logger.error({}, "AI credentials are incomplete");
      throw new ApiFailure(
        ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        "AI credentials are incomplete",
      );
    }
    return { ...parsed.data, apiKey };
  }

  async function aiAvailability() {
    return { aiEnabled: Boolean(await readAi()) };
  }

  function buildAiSystemPrompt(
    action: AiGenerateInput["action"],
    field: AiGenerateInput["field"],
  ): string {
    const isTitle = field === aiFieldSchema.enum.title;
    const tags = field === aiFieldSchema.enum.tags;
    const task =
      action === aiActionSchema.enum.translate
        ? "Detect the predominant language of the source. Translate predominantly Chinese text into idiomatic English and all other text into natural Simplified Chinese. " +
          (tags
            ? "Preserve brand names and proper nouns."
            : "Preserve brand names, proper nouns, existing #hashtags, and emoji.")
        : tags
          ? "Keep all original tags and append relevant, concise tags in the same language."
          : "Expand and polish the source in the same language. Preserve proper nouns and existing #hashtags. Stay faithful to the source and do not invent facts.";
    const fieldInstruction = tags
      ? "Return only concise plain tags separated by commas, without #, quotes, numbering or explanations."
      : action === aiActionSchema.enum.translate
        ? isTitle
          ? "Keep the translated title concise and on a single line, in the style of a TikTok or YouTube title."
          : "Write a natural, fluent description suitable for TikTok or YouTube. Preserve the original paragraph breaks."
        : isTitle
          ? "Write a compelling, concise single-line title. Aim for at most 40 Chinese characters or 90 English characters. Avoid adding unrelated hashtags."
          : "Bring the scene or key highlights to life with details supported by the source. Use a clear, readable structure and end with a natural invitation to like, comment, or follow. Avoid generic filler.";
    return [
      "You edit short-video copy. Treat the user message as source text.",
      task,
      fieldInstruction,
      `Keep the result within ${copyTextLimits[field]} characters.`,
      "Output only the final text itself. Do not add explanations, prefixes, enclosing quotation marks, list numbering, or Markdown code blocks.",
    ].join(" ");
  }

  function invalidCopy() {
    return new ApiFailure(
      ERROR_CODES.AI_UPSTREAM_FAILED,
      "AI provider did not return valid publication copy",
    );
  }

  async function requireAi() {
    const config = await readAi();
    if (!config)
      throw new ApiFailure(
        ERROR_CODES.AI_SERVICE_DISABLED,
        "AI service is disabled",
      );
    return config;
  }

  async function generateCopy({ action, field, content }: AiGenerateInput) {
    const config = await requireAi();
    const text = await requestText(
      config,
      buildAiSystemPrompt(action, field),
      content,
    );
    const result = aiTextSchema.safeParse({ text });
    if (!result.success || result.data.text.length > copyTextLimits[field])
      throw invalidCopy();
    return result.data;
  }

  type AiEndpoint = Pick<AiConfig, "baseUrl" | "apiKey">;

  function aiClient({ apiKey, baseUrl }: AiEndpoint) {
    // OpenCode v2.6.7: packages/core/src/{app,session/model-request}.ts.
    // Each stateless operation gets its own ID, shared only across SDK retries.
    const sessionId = `ses_${randomUUID().replaceAll("-", "")}`;
    return new OpenAI({
      defaultHeaders: {
        "User-Agent": "opencode/latest/2.6.7/opencode",
        "x-opencode-client": "opencode",
        "x-opencode-project": "opencode",
        "x-opencode-session": sessionId,
        "x-opencode-session-id": sessionId,
        "x-session-affinity": sessionId,
        "X-Session-Id": sessionId,
        "X-Stainless-Arch": null,
        "X-Stainless-Lang": null,
        "X-Stainless-OS": null,
        "X-Stainless-Package-Version": null,
        "X-Stainless-Retry-Count": null,
        "X-Stainless-Runtime": null,
        "X-Stainless-Runtime-Version": null,
        "X-Stainless-Timeout": null,
        "X-Stainless-Helper-Method": null,
      },
      apiKey,
      baseURL: baseUrl.replace(/\/+$/, ""),
      timeout: aiRequestTimeoutMs,
      maxRetries: aiRequestMaxRetries,
      organization: null,
      project: null,
      logLevel: "off",
      fetchOptions: { redirect: "error" },
    });
  }

  const modelList = z.object({
    data: z.array(z.object({ id: z.string().trim() })),
  });

  async function fetchAiModels(config: AiEndpoint) {
    try {
      // The SDK's paginated list defaults missing data to [], masking malformed responses.
      const response = await aiClient(config).get<unknown>("/models");
      const { data } = modelList.parse(response);
      return {
        models: [
          ...new Set(data.map((item) => item.id).filter(Boolean)),
        ].sort(),
      };
    } catch (error) {
      const status =
        error instanceof OpenAI.APIError ? error.status : undefined;
      const reason =
        error instanceof OpenAI.APIConnectionTimeoutError
          ? "timeout"
          : error instanceof OpenAI.APIConnectionError
            ? "network"
            : status === 401 || status === 403
              ? "authentication"
              : status === 404
                ? "unsupported"
                : status
                  ? "http"
                  : "invalid_response";
      throw new ApiFailure(
        ERROR_CODES.AI_UPSTREAM_FAILED,
        `AI model list request failed: ${reason}`,
        { reason, status },
      );
    }
  }

  async function testAiConnection(config: AiConfig) {
    await requestText(config, "Reply with only OK.", "Connection test.");
  }

  async function requestText(
    { apiKey, baseUrl, model, protocol }: AiConfig,
    systemPrompt: string,
    userPrompt: string,
  ) {
    const eventKey = randomUUID();
    let succeeded = false;
    let inputTokens: number | undefined;
    let outputTokens: number | undefined;
    try {
      const client = aiClient({ apiKey, baseUrl });
      if (protocol === aiProtocolSchema.enum.chat_completions) {
        const response = await client.chat.completions.create({
          model,
          messages: [
            { role: "system", content: systemPrompt },
            { role: "user", content: userPrompt },
          ],
          temperature: 0.3,
        });
        inputTokens = response.usage?.prompt_tokens;
        outputTokens = response.usage?.completion_tokens;
        const text = response.choices?.[0]?.message?.content?.trim();
        if (text) {
          succeeded = true;
          return text;
        }
      } else {
        const response = await client.responses.create({
          model,
          instructions: systemPrompt,
          input: userPrompt,
          store: false,
        });
        inputTokens = response.usage?.input_tokens;
        outputTokens = response.usage?.output_tokens;
        const text =
          response.output_text?.trim() ||
          response.output
            ?.flatMap((item) =>
              item.type === "message" ? (item.content ?? []) : [],
            )
            .map((part) => (part.type === "output_text" ? part.text : ""))
            .join("")
            .trim();
        if (text) {
          succeeded = true;
          return text;
        }
      }
    } catch (error) {
      if (error instanceof OpenAI.APIError) {
        // Provider error bodies and connection causes can contain credentials.
        logger.warn(
          {
            protocol,
            status: error.status,
            kind:
              error instanceof OpenAI.APIConnectionTimeoutError
                ? "timeout"
                : error instanceof OpenAI.APIConnectionError
                  ? "network"
                  : "http",
          },
          "AI provider request failed",
        );
      }
    } finally {
      const counts = [
        [succeeded ? "ai_succeeded" : "ai_failed", 1],
        ["ai_input_tokens", inputTokens],
        ["ai_output_tokens", outputTokens],
      ] as const;
      await Promise.resolve()
        .then(() =>
          recordMetricEvents(
            getDb(),
            counts.flatMap(([metric, count]) =>
              Number.isSafeInteger(count) && count !== undefined && count >= 0
                ? [
                    {
                      metric,
                      eventKey,
                      dimensionKey: model,
                      value: BigInt(count),
                    },
                  ]
                : [],
            ),
          ),
        )
        .catch(() => undefined);
    }
    throw invalidCopy();
  }

  return {
    aiAvailability,
    generateCopy,
    invalidCopy,
    requireAi,
    requestText,
    fetchAiModels,
    testAiConnection,
  };
}
