import {
  aiProtocolSchema,
  aiSettingsInputSchema,
  type aiSettingsTestSchema,
  ERROR_CODES,
  smtpSettingsInputSchema,
  type smtpTestInputSchema,
} from "@tikhub/shared";
import home from "@tikhub/shared/messages/zh.home.json";
import { decryptJson, encryptJson, renderEmail } from "@tikhub/shared/server";
import type { z } from "zod";
import { fetchAiModels, testAiConnection } from "../ai";
import { readSetting } from "../database";
import { getWebEnv } from "../env";
import { ApiFailure } from "../http";
import { createMailer } from "../mailer";
import type { Group, Row } from "./settings-store";
export const defaults = {
  ai: {
    enabled: false,
    baseUrl: "",
    model: "",
    protocol: aiProtocolSchema.enum.chat_completions,
  },
  smtp: { enabled: false, host: "", port: 587, from: "", username: "" },
  platform: { clientId: "" },
};

export function prepareCredentials(input: object) {
  const { expectedUpdatedAt, clientSecret, apiKey, password, ...publicFields } =
    input as Record<string, unknown>;
  const secret = clientSecret
    ? { clientSecret }
    : apiKey
      ? { apiKey }
      : password
        ? { password }
        : undefined;
  const encrypted = secret
    ? encryptJson(secret, getWebEnv().ENCRYPTION_MASTER_KEY)
    : undefined;
  return { expectedUpdatedAt, publicFields, encrypted };
}

// Apply the same rule to tests and updates, before decrypting or retaining a secret.
export function checkDestination(
  group: Group,
  row: Row | undefined,
  fields: Record<string, unknown>,
) {
  if (!row?.secretsEncrypted) return;
  const saved = row.valueJson ?? {};
  if (
    (group === "ai" &&
      fields.baseUrl !== undefined &&
      fields.baseUrl !== saved.baseUrl) ||
    (group === "smtp" &&
      ((fields.host !== undefined && fields.host !== saved.host) ||
        (fields.port !== undefined && fields.port !== saved.port)))
  )
    throw new ApiFailure(
      ERROR_CODES.VALIDATION_ERROR,
      "Provide credentials for the new destination",
      { field: group === "ai" ? "apiKey" : "password" },
    );
}

async function resolveAiConfig(input: z.infer<typeof aiSettingsTestSchema>) {
  const setting = await readSetting("ai");
  if (!input.apiKey) checkDestination("ai", setting, input);
  const saved =
    !input.apiKey && setting?.secretsEncrypted
      ? decryptJson(setting.secretsEncrypted, getWebEnv().ENCRYPTION_MASTER_KEY)
      : {};
  const config = aiSettingsInputSchema.parse({
    ...defaults.ai,
    ...setting?.valueJson,
    ...saved,
    ...input,
    apiKey: input.apiKey ?? saved.apiKey,
  });
  if (!config.baseUrl || !config.apiKey)
    throw new ApiFailure(
      ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
      "AI settings are incomplete",
    );
  return { ...config, apiKey: config.apiKey };
}

export async function listAiModels(
  input: z.infer<typeof aiSettingsTestSchema>,
) {
  return fetchAiModels(await resolveAiConfig(input));
}

export async function testAi(input: z.infer<typeof aiSettingsTestSchema>) {
  const config = await resolveAiConfig(input);
  if (!config.model)
    throw new ApiFailure(
      ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
      "AI settings are incomplete",
    );
  await testAiConnection(config);
  return {
    protocol: config.protocol,
    path:
      config.protocol === aiProtocolSchema.enum.chat_completions
        ? "/chat/completions"
        : "/responses",
  };
}

export async function testSmtp({
  to,
  ...input
}: z.infer<typeof smtpTestInputSchema>) {
  const setting = await readSetting("smtp");
  if (!input.password) checkDestination("smtp", setting, input);
  const saved =
    !input.password && setting?.secretsEncrypted
      ? decryptJson(setting.secretsEncrypted, getWebEnv().ENCRYPTION_MASTER_KEY)
      : {};
  const config = smtpSettingsInputSchema.parse({
    ...defaults.smtp,
    ...setting?.valueJson,
    ...saved,
    ...input,
    password: input.password ?? saved.password,
  });
  const mailer = createMailer({ ...config, enabled: true });
  if (!mailer)
    throw new ApiFailure(
      ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
      "SMTP settings are incomplete",
    );
  await mailer.send(to, renderEmail({ kind: "test" }, home.title));
  return { to };
}
