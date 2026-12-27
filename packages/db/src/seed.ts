import { RECOMMENDED_RUNTIME_SETTINGS } from "@tikhub/shared";
import type { Db } from "./client.js";
import { runDatabaseCommand } from "./run-command.js";
import { quotaTiers, systemSettings } from "./schema/index.js";

export const defaultQuotaTier = {
  id: "01900000-0000-7000-8000-000000000001",
  name: "Default",
  isDefault: true,
  maxAccounts: 5,
  maxDailyPublishes: 10,
  maxStorageBytes: 5368709120n,
  maxFileSizeBytes: 1073741824n,
} satisfies typeof quotaTiers.$inferInsert;

export const defaultSystemSettings = [
  { key: "auth", valueJson: { registrationEnabled: true } },
  {
    key: "storage_policy",
    valueJson: {
      cleanupAfterDays: RECOMMENDED_RUNTIME_SETTINGS.retentionDays,
      unpublishedCleanupAfterDays:
        RECOMMENDED_RUNTIME_SETTINGS.unpublishedRetentionDays,
    },
  },
  {
    key: "scheduler",
    valueJson: {
      activeWindowDays: RECOMMENDED_RUNTIME_SETTINGS.activeWindowDays,
    },
  },
] satisfies (typeof systemSettings.$inferInsert)[];

export async function seedDb(db: Db): Promise<void> {
  await db.transaction(async (tx) => {
    await tx.insert(quotaTiers).values(defaultQuotaTier).onConflictDoNothing();
    await tx
      .insert(systemSettings)
      .values(defaultSystemSettings)
      .onConflictDoNothing();
  });
}

if (import.meta.main) {
  await runDatabaseCommand("seed", seedDb);
}
