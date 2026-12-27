import type { Platform, SocialAccount } from "@tikhub/shared";

export function accountAfterPlatformChange(
  accounts: Pick<SocialAccount, "id" | "platform">[] | undefined,
  id: string | undefined,
  platform: Platform | undefined,
) {
  const account = accounts?.find((item) => item.id === id);
  return platform && account && account.platform !== platform ? undefined : id;
}
