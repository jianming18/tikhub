import {
  defaultSupportEmail,
  ERROR_CODES,
  storedPublicContactSchema,
} from "@tikhub/shared";
import { createLogger } from "@tikhub/shared/server";
import { getSessionCookie } from "better-auth/cookies";
import { headers } from "next/headers";
import { connection } from "next/server";
import { getSessionUser } from "./auth-guard";
import { isInitialized, readSetting, registrationEnabled } from "./database";
import { ApiFailure } from "./http";

const logger = createLogger({ service: "web-public" });

export async function getPublicContact() {
  await connection();
  try {
    const row = await readSetting("public_contact");
    const contact = storedPublicContactSchema.parse(row?.valueJson ?? {});
    if (contact.supportEmail.toLowerCase() !== defaultSupportEmail)
      return contact;
    logger.warn("Public support email is unconfigured");
    return { ...contact, supportEmail: null };
  } catch {
    logger.warn("Public support settings unavailable");
    return null;
  }
}

export async function hasPublicSession() {
  const requestHeaders = await headers();
  if (!getSessionCookie(requestHeaders)) return false;
  try {
    return Boolean(await getSessionUser(requestHeaders));
  } catch (error) {
    if (
      !(error instanceof ApiFailure && error.code === ERROR_CODES.USER_DISABLED)
    )
      logger.warn("Public session lookup failed");
    return false;
  }
}

export async function publicRegistration() {
  await connection();
  try {
    const flags = {
      initialized: await isInitialized(),
      registrationEnabled: await registrationEnabled(),
    };
    if (!flags.initialized) return "unavailable";
    return flags.registrationEnabled ? "open" : "closed";
  } catch {
    logger.warn("Public registration settings unavailable");
    return "failed";
  }
}
