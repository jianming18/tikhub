import type { mediaFiles, publishRecords, socialAccounts } from "@tikhub/db";
import {
  withOwners as attachOwners,
  auditDelegation,
  isWorkspaceAdmin as checkWorkspaceAdmin,
  resourceOwner as resolveResourceOwner,
} from "@tikhub/db";
import { webDb } from "./database";
import type { Reader } from "./quota";

export { auditDelegation };

export async function isWorkspaceAdmin(actor: string, db: Reader = webDb()) {
  return checkWorkspaceAdmin(actor, db);
}

export async function resourceOwner(
  actor: string,
  table: typeof mediaFiles | typeof publishRecords | typeof socialAccounts,
  id: string,
  db: Reader = webDb(),
) {
  return resolveResourceOwner(actor, table, id, db);
}

export async function withOwners<T extends { userId: string | null }>(
  rows: T[],
  siteWide: boolean,
) {
  return attachOwners(rows, siteWide, webDb());
}
