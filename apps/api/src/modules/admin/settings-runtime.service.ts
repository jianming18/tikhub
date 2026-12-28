import { Injectable } from "@nestjs/common";
import type { Transaction } from "@tikhub/db";
import {
  resolveScheduler,
  type runtimeSettingsInputSchema,
  type schedulerSettingsSchema,
} from "@tikhub/shared";
import type { z } from "zod";
import { getApiEnv } from "../../config/env.js";
import { SettingsStoreService } from "./settings-store.service.js";

@Injectable()
export class SettingsRuntimeService {
  constructor(private readonly store: SettingsStoreService) {}

  readScheduler(value: unknown) {
    return resolveScheduler(value, getApiEnv());
  }

  private storedScheduler(fields: z.infer<typeof schedulerSettingsSchema>) {
    const {
      publishConcurrency,
      syncConcurrency,
      cleanupConcurrency,
      ...policy
    } = fields;
    return {
      ...policy,
      workerConcurrency: {
        publishConcurrency,
        syncConcurrency,
        cleanupConcurrency,
      },
    };
  }

  async writeRuntime(
    tx: Transaction,
    groups: z.infer<typeof runtimeSettingsInputSchema>,
    adminId: string,
  ) {
    // Keep lock order stable and audit the public field names.
    if (groups.storage_policy) {
      const { expectedUpdatedAt, ...fields } = groups.storage_policy;
      await this.store.writeGroup(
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
      await this.store.writeGroup(
        tx,
        "scheduler",
        this.storedScheduler(fields),
        expectedUpdatedAt,
        adminId,
        undefined,
        fields,
      );
    }
  }
}
