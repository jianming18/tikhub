import { siteSettingsSchema } from "@tikhub/shared";
import { readSetting } from "./database";
import { getWebEnv } from "./env";

export async function siteOrigin() {
  const site = siteSettingsSchema.safeParse({
    domain: (await readSetting("site"))?.valueJson.domain,
  });
  return site.success
    ? `https://${site.data.domain}`
    : new URL(getWebEnv().BETTER_AUTH_URL).origin;
}

export async function authOrigin(headers: Headers) {
  const configured = await siteOrigin();
  const host = headers.get("host");
  if (host === new URL(configured).host) return configured;
  return new URL(getWebEnv().BETTER_AUTH_URL).origin;
}
