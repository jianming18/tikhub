import { type Db, readSetting } from "@tikhub/db";
import {
  ApiFailure,
  ERROR_CODES,
  oauthCallbackPath,
  type Platform,
  platformSettingsInputSchema,
} from "@tikhub/shared";
import { createLogger, decryptJson } from "@tikhub/shared/server";

const logger = createLogger({ service: "accounts-platform-oauth" });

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
  if (!parsed.success || !parsed.data.clientId || !setting?.secretsEncrypted) {
    throw new ApiFailure(
      ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
      "Platform OAuth credentials are missing",
    );
  }
  let clientSecret: unknown;
  try {
    ({ clientSecret } = decryptJson(setting.secretsEncrypted, master));
  } catch (err) {
    logger.error(
      { err, platform },
      "Platform OAuth credentials could not be decrypted",
    );
    throw new ApiFailure(
      ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
      "Platform OAuth credentials could not be decrypted",
    );
  }
  if (typeof clientSecret !== "string" || !clientSecret.trim()) {
    throw new ApiFailure(
      ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
      "Platform OAuth credentials are missing",
    );
  }
  return {
    clientId: parsed.data.clientId,
    clientSecret,
    redirectUri: new URL(oauthCallbackPath(platform), await siteOrigin()).href,
  };
}

export async function checkSavedPlatform(
  platform: Platform,
  deps: PlatformOAuthDeps,
) {
  await platformClientFor(platform, deps);
  return null;
}
