import type { Transaction } from "@tikhub/db";
import {
  resolveScheduler,
  type runtimeSettingsInputSchema,
  type schedulerSettingsSchema,
} from "@tikhub/shared";
import type { z } from "zod";
import { getWebEnv } from "../env";
import { writeGroup } from "./settings-store";
export function readScheduler(value: unknown) {
  return resolveScheduler(value, getWebEnv());
}

function storedScheduler(fields: z.infer<typeof schedulerSettingsSchema>) {
  const { publishConcurrency, syncConcurrency, cleanupConcurrency, ...policy } =
    fields;
  return {
    ...policy,
    workerConcurrency: {
      publishConcurrency,
      syncConcurrency,
      cleanupConcurrency,
    },
  };
}

export async function writeRuntime(
  tx: Transaction,
  groups: z.infer<typeof runtimeSettingsInputSchema>,
  adminId: string,
) {
  // Keep lock order stable and audit the public field names.
  if (groups.storage_policy) {
    const { expectedUpdatedAt, ...fields } = groups.storage_policy;
    await writeGroup(
      tx,
      "storage_policy",
      {
        cleanupAfterDays: fields.retentionDays,
        unpublishedCleanupAfterDays: fields.unpublishedRetentionDays,
      },
      expectedUpdatedAt,
      adminId,
      undefined,
      fields,
    );
  }
  if (groups.scheduler) {
    const { expectedUpdatedAt, ...fields } = groups.scheduler;
    await writeGroup(
      tx,
      "scheduler",
      storedScheduler(fields),
      expectedUpdatedAt,
      adminId,
      undefined,
      fields,
    );
  }
}
