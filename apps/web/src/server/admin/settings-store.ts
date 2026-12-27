import { systemSettings, type Transaction } from "@tikhub/db";
import { type adminSettingsSchema, ERROR_CODES } from "@tikhub/shared";
import type { z } from "zod";
import { readLockedSetting } from "../database";
import { ApiFailure } from "../http";
import { writeAdminAudit } from "./audit";
import { checkDestination } from "./settings-credentials";
export type Group = keyof NonNullable<
  z.infer<typeof adminSettingsSchema>["versions"]
>;
export type Row = typeof systemSettings.$inferSelect;

export function checkVersion(row: Row | undefined, expected: unknown) {
  if (
    expected !== undefined &&
    expected !== (row?.updatedAt.toISOString() ?? null)
  )
    throw new ApiFailure(
      ERROR_CODES.SITE_SETTINGS_CONFLICT,
      "Site configuration changed",
    );
}

export function nextVersion(row?: Row) {
  return new Date(Math.max(Date.now(), (row?.updatedAt.getTime() ?? 0) + 1));
}

export async function writeGroup(
  tx: Transaction,
  domain: Group,
  publicFields: Record<string, unknown>,
  expectedUpdatedAt: unknown,
  adminId: string,
  encrypted?: string,
  auditInput = publicFields,
) {
  const row = await readLockedSetting(tx, domain);
  checkVersion(row, expectedUpdatedAt);
  if (!encrypted) checkDestination(domain, row, publicFields);
  const changes = {
    valueJson: publicFields,
    updatedBy: adminId,
    updatedAt: nextVersion(row),
    secretsEncrypted: encrypted,
  };
  await tx
    .insert(systemSettings)
    .values({ key: domain, ...changes })
    .onConflictDoUpdate({ target: systemSettings.key, set: changes });
  await writeAdminAudit(
    tx,
    adminId,
    "update_site_settings",
    "setting",
    domain,
    auditInput,
  );
}
