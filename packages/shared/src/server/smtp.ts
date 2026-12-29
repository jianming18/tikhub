import nodemailer from "nodemailer";
import { smtpSettingsInputSchema, smtpTransportOptions } from "../admin.js";
import { ApiFailure, ERROR_CODES } from "../errors.js";
import { decryptJson } from "./crypto.js";
import type { renderEmail } from "./email-templates.js";
import { createLogger } from "./logger.js";

const logger = createLogger({ service: "smtp" });
const smtpPublicSchema = smtpSettingsInputSchema.omit({ password: true });

export function mailerFromSettings(
  setting: { valueJson: unknown; secretsEncrypted: string | null } | undefined,
  master: string | (() => string),
) {
  const parsed = smtpPublicSchema.safeParse(setting?.valueJson);
  if (!parsed.success || !parsed.data.enabled) return null;
  let password: unknown;
  if (setting?.secretsEncrypted) {
    try {
      password = decryptJson(
        setting.secretsEncrypted,
        typeof master === "string" ? master : master(),
      ).password;
    } catch (err) {
      logger.error({ err }, "Stored SMTP credentials could not be decrypted");
      throw new ApiFailure(
        ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
        "SMTP credentials could not be decrypted",
      );
    }
  }
  return createSmtpMailer({ ...parsed.data, password });
}

export function createSmtpMailer({
  enabled,
  host,
  port,
  from,
  username,
  password,
}: ReturnType<typeof smtpPublicSchema.parse> & { password?: unknown }) {
  if (!enabled || !host || !from) return null;
  if (username && (typeof password !== "string" || !password)) return null;
  return {
    async send(
      to: string,
      { subject, text, html }: ReturnType<typeof renderEmail>,
    ) {
      const transport = nodemailer.createTransport({
        host,
        port,
        // Require an encrypted connection when sending passwords over SMTP.
        ...smtpTransportOptions(port, username),
        auth:
          username && typeof password === "string"
            ? { user: username, pass: password }
            : undefined,
        connectionTimeout: 5000,
        greetingTimeout: 5000,
        socketTimeout: 10000,
      });
      try {
        await transport.sendMail({ from, to, subject, text, html });
      } finally {
        transport.close();
      }
    },
  };
}

export function smtpFailure(error: unknown) {
  if (typeof error !== "object" || error === null) return "unknown";
  const code = "responseCode" in error ? error.responseCode : undefined;
  if (typeof code === "number") {
    if (code >= 400 && code < 500) return "retry";
    if (code >= 500 && code < 600) return "failed";
  }
  // A socket error can be reported as CONN even after the message body was transmitted.
  return "unknown";
}
