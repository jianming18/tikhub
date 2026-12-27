import {
  type Platform,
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
