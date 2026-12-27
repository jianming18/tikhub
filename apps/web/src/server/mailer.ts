import { randomUUID } from "node:crypto";
import { recordMailResult } from "@tikhub/db";
import { ERROR_CODES } from "@tikhub/shared";
import {
  createLogger,
  createSmtpMailer,
  mailerFromSettings,
  renderEmail,
  smtpFailure,
} from "@tikhub/shared/server";
import home from "../../messages/zh.home.json";
import { readSetting, webDb } from "./database";
import { getWebEnv } from "./env";
import { ApiFailure } from "./http";
export const authLinkSeconds = 3600;
const logger = createLogger({ service: "web-mail" });

export async function readMailer() {
  return webMailer(
    mailerFromSettings(
      await readSetting("smtp"),
      () => getWebEnv().ENCRYPTION_MASTER_KEY,
    ),
  );
}

export function createMailer(config: Parameters<typeof createSmtpMailer>[0]) {
  return webMailer(createSmtpMailer(config));
}

function webMailer(transport: ReturnType<typeof createSmtpMailer>) {
  if (!transport) return null;
  async function send(to: string, message: ReturnType<typeof renderEmail>) {
    const key = randomUUID();
    try {
      await transport?.send(to, message);
    } catch (error) {
      await recordMailResult(
        webDb(),
        key,
        smtpFailure(error) === "unknown" ? "unknown" : "failed",
        "auth",
      ).catch(() => undefined);
      logger.error("SMTP delivery failed");
      throw new ApiFailure(
        ERROR_CODES.EMAIL_SERVICE_DISABLED,
        "Email delivery is unavailable",
      );
    }
    await recordMailResult(webDb(), key, "accepted", "auth").catch(
      () => undefined,
    );
  }
  return {
    send,
    sendLink(to: string, url: string, purpose: "reset" | "verification") {
      return send(
        to,
        renderEmail(
          { kind: purpose, url, expiresInSeconds: authLinkSeconds },
          home.title,
        ),
      );
    },
  };
}

export async function requireMailer() {
  const mailer = await readMailer();
  if (!mailer)
    throw new ApiFailure(
      ERROR_CODES.EMAIL_SERVICE_DISABLED,
      "Email service is disabled",
    );
  return mailer;
}
