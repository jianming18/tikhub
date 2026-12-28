import { ERROR_CODES, type Platform, platformSchema } from "@tikhub/shared";
import { platformService } from "@/lib/overview-metrics";
import { ApiFailure } from "../http";
import { checkSavedPlatform } from "../platform-oauth";

export async function platformServices(
  accounts: Parameters<typeof platformService>[0],
) {
  async function service(platform: Platform) {
    try {
      await checkSavedPlatform(platform);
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
