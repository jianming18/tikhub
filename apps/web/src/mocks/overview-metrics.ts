import {
  type OverviewData,
  type Profile,
  platformSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { platformService } from "../lib/overview-metrics";
import { socialAccounts } from "./data";

export function buildMockOverview(profile: Profile): OverviewData {
  const siteWide = profile.user.role === userRoleSchema.enum.admin;
  const accounts = socialAccounts.filter(
    ({ userId }) => siteWide || userId === profile.user.id,
  );
  const { tiktok, youtube } = platformSchema.enum;
  return {
    dashboard: {
      services: {
        [tiktok]: platformService(accounts, tiktok, true),
        [youtube]: platformService(accounts, youtube, true),
      },
    },
  };
}
