import {
  type AccountListItem,
  socialAccountStatusSchema,
} from "@tikhub/shared";

const states = socialAccountStatusSchema.enum;
export const filters = [
  "channelTotal",
  "activeCount",
  "reauthCount",
  "syncIssues",
] as const;
export type AccountFilter = (typeof filters)[number];

export function matchesStatus(
  account: Pick<AccountListItem, "status" | "lastSyncError">,
  filter: AccountFilter,
) {
  switch (filter) {
    case "channelTotal":
      return true;
    case "activeCount":
      return account.status === states.active;
    case "reauthCount":
      return account.status === states.reauth_required;
    case "syncIssues":
      return (
        account.status !== states.reauth_required && !!account.lastSyncError
      );
  }
}
