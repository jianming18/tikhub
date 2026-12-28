import {
  ApiFailure,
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
  } catch (err) {
    logger.error({ err }, "Public support settings unavailable");
    throw err;
  }
}

export async function hasPublicSession() {
  const requestHeaders = await headers();
  if (!getSessionCookie(requestHeaders)) return false;
  try {
    return Boolean(await getSessionUser(requestHeaders));
  } catch (err) {
    if (err instanceof ApiFailure && err.code === ERROR_CODES.USER_DISABLED)
      return false;
    logger.error({ err }, "Public session lookup failed");
    throw err;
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
  } catch (err) {
    logger.warn({ err }, "Public registration settings unavailable");
    return "failed";
  }
}
