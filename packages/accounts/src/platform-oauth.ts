import { type Db, readSetting } from "@tikhub/db";
import {
  ApiFailure,
  ERROR_CODES,
  oauthCallbackPath,
  type Platform,
  platformSettingsInputSchema,
} from "@tikhub/shared";
import { decryptJson } from "@tikhub/shared/server";

export type PlatformOAuthClient = {
  clientId: string;
  clientSecret: string;
  redirectUri: string;
};

export type PlatformOAuthDeps = {
  db: Db;
  master: string;
  siteOrigin: () => Promise<string>;
};

export async function platformClientFor(
  platform: Platform,
  { db, master, siteOrigin }: PlatformOAuthDeps,
): Promise<PlatformOAuthClient> {
  const setting = await readSetting(`platform_${platform}`, db);
  const parsed = platformSettingsInputSchema
    .omit({ clientSecret: true })
    .safeParse(setting?.valueJson);
  if (parsed.success && parsed.data.clientId && setting?.secretsEncrypted) {
    try {
      const { clientSecret } = decryptJson(setting.secretsEncrypted, master);
      if (typeof clientSecret === "string" && clientSecret.trim()) {
        return {
          clientId: parsed.data.clientId,
          clientSecret,
          redirectUri: new URL(oauthCallbackPath(platform), await siteOrigin())
            .href,
        };
      }
    } catch {
      // Invalid stored credentials are treated as incomplete configuration.
    }
  }
  throw new ApiFailure(
    ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
    "Platform OAuth credentials are missing",
  );
}

export async function checkSavedPlatform(
  platform: Platform,
  deps: PlatformOAuthDeps,
) {
  await platformClientFor(platform, deps);
  return null;
}
