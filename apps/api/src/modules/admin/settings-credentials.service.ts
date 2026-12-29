import { Injectable } from "@nestjs/common";
import { checkSavedPlatform } from "@tikhub/accounts";
import { readSetting } from "@tikhub/db";
import {
  ApiFailure,
  aiProtocolSchema,
  aiSettingsInputSchema,
  type aiSettingsTestSchema,
  ERROR_CODES,
  type Platform,
  smtpSettingsInputSchema,
  type smtpTestInputSchema,
} from "@tikhub/shared";
import home from "@tikhub/shared/messages/zh.home.json" with { type: "json" };
import {
  createLogger,
  decryptJson,
  encryptJson,
  renderEmail,
} from "@tikhub/shared/server";
import type { z } from "zod";
import { DatabaseService } from "../../common/database.service.js";
import { getApiEnv } from "../../config/env.js";
import { AiService } from "../ai/ai.service.js";
import { MailerService } from "../auth/mailer.service.js";
import { SessionService } from "../auth/session.service.js";
import type { Group, Row } from "./settings-store.service.js";

const logger = createLogger({ service: "admin-settings-credentials" });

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

@Injectable()
export class SettingsCredentialsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly ai: AiService,
    private readonly mailer: MailerService,
    private readonly sessions: SessionService,
  ) {}

  prepareCredentials(input: object) {
    const {
      expectedUpdatedAt,
      clientSecret,
      apiKey,
      password,
      ...publicFields
    } = input as Record<string, unknown>;
    const secret = clientSecret
      ? { clientSecret }
      : apiKey
        ? { apiKey }
        : password
          ? { password }
          : undefined;
    const encrypted = secret
      ? encryptJson(secret, getApiEnv().ENCRYPTION_MASTER_KEY)
      : undefined;
    return { expectedUpdatedAt, publicFields, encrypted };
  }

  // Apply the same rule to tests and updates, before decrypting or retaining a secret.
  checkDestination(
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

  private async loadSettingWithSecrets<S extends z.ZodType>({
    key,
    group,
    input,
    secretField,
    schema,
    fallback,
  }: {
    key: "ai" | "smtp";
    group: Group;
    input: Record<string, unknown>;
    secretField: "apiKey" | "password";
    schema: S;
    fallback: object;
  }): Promise<z.output<S>> {
    const setting = await readSetting(key, this.database.getDb());
    const provided = input[secretField];
    if (!provided) this.checkDestination(group, setting, input);
    let saved: Record<string, unknown> = {};
    if (!provided && setting?.secretsEncrypted) {
      try {
        saved = decryptJson(
          setting.secretsEncrypted,
          getApiEnv().ENCRYPTION_MASTER_KEY,
        );
      } catch (err) {
        logger.error(
          { err, group },
          "Stored credentials could not be decrypted",
        );
        throw new ApiFailure(
          ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
          group === "smtp"
            ? "SMTP credentials could not be decrypted"
            : "AI credentials could not be decrypted",
        );
      }
    }
    return schema.parse({
      ...fallback,
      ...setting?.valueJson,
      ...saved,
      ...input,
      [secretField]: provided ?? saved[secretField],
    });
  }

  private async resolveAiConfig(input: z.infer<typeof aiSettingsTestSchema>) {
    const config = await this.loadSettingWithSecrets({
      key: "ai",
      group: "ai",
      input,
      secretField: "apiKey",
      schema: aiSettingsInputSchema,
      fallback: defaults.ai,
    });
    if (!config.baseUrl || !config.apiKey)
      throw new ApiFailure(
        ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        "AI settings are incomplete",
      );
    return { ...config, apiKey: config.apiKey };
  }

  async listAiModels(input: z.infer<typeof aiSettingsTestSchema>) {
    return this.ai.fetchAiModels(await this.resolveAiConfig(input));
  }

  async testAi(input: z.infer<typeof aiSettingsTestSchema>) {
    const config = await this.resolveAiConfig(input);
    if (!config.model)
      throw new ApiFailure(
        ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        "AI settings are incomplete",
      );
    await this.ai.testAiConnection(config);
    return {
      protocol: config.protocol,
      path:
        config.protocol === aiProtocolSchema.enum.chat_completions
          ? "/chat/completions"
          : "/responses",
    };
  }

  async testSmtp({ to, ...input }: z.infer<typeof smtpTestInputSchema>) {
    const config = await this.loadSettingWithSecrets({
      key: "smtp",
      group: "smtp",
      input,
      secretField: "password",
      schema: smtpSettingsInputSchema,
      fallback: defaults.smtp,
    });
    const mailer = this.mailer.createMailer({ ...config, enabled: true });
    if (!mailer)
      throw new ApiFailure(
        ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        "SMTP settings are incomplete",
      );
    await mailer.send(to, renderEmail({ kind: "test" }, home.title));
    return { to };
  }

  checkPlatform(platform: Platform) {
    return checkSavedPlatform(platform, {
      db: this.database.getDb(),
      master: getApiEnv().ENCRYPTION_MASTER_KEY,
      siteOrigin: () => this.sessions.siteOrigin(),
    });
  }
}
