import { checkSavedPlatform } from "@tikhub/accounts";
import {
  ApiFailure,
  ERROR_CODES,
  type Platform,
  platformSchema,
  type SocialAccount,
  socialAccountStatusSchema,
} from "@tikhub/shared";

export function platformService(
  accounts: Pick<SocialAccount, "platform" | "status" | "paused">[],
  platform: Platform,
  configured: boolean,
) {
  const active = accounts.filter(
    (a) =>
      a.platform === platform &&
      a.status === socialAccountStatusSchema.enum.active &&
      !a.paused,
  );
  return {
    configured,
    active: active.length,
  };
}

export async function platformServices(
  deps: Parameters<typeof checkSavedPlatform>[1],
  accounts: Parameters<typeof platformService>[0],
) {
  async function service(platform: Platform) {
    try {
      await checkSavedPlatform(platform, deps);
      return platformService(accounts, platform, true);
    } catch (error) {
      if (
        !(error instanceof ApiFailure) ||
        error.code !== ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE
      )
        throw error;
      return platformService(accounts, platform, false);
    }
  }
  const { tiktok, youtube } = platformSchema.enum;
  const [tik, yt] = await Promise.all([service(tiktok), service(youtube)]);
  return { [tiktok]: tik, [youtube]: yt };
}
