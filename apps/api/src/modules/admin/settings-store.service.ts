import { Injectable } from "@nestjs/common";
import {
  readLockedSetting,
  systemSettings,
  type Transaction,
} from "@tikhub/db";
import {
  ApiFailure,
  type adminSettingsSchema,
  ERROR_CODES,
} from "@tikhub/shared";
import type { z } from "zod";
import { AdminAuditService } from "./admin-audit.service.js";
import { SettingsCredentialsService } from "./settings-credentials.service.js";

export type Group = keyof NonNullable<
  z.infer<typeof adminSettingsSchema>["versions"]
>;
export type Row = typeof systemSettings.$inferSelect;

@Injectable()
export class SettingsStoreService {
  constructor(
    private readonly audit: AdminAuditService,
    private readonly credentials: SettingsCredentialsService,
  ) {}

  checkVersion(row: Row | undefined, expected: unknown) {
    if (
      expected !== undefined &&
      expected !== (row?.updatedAt.toISOString() ?? null)
    )
      throw new ApiFailure(
        ERROR_CODES.SITE_SETTINGS_CONFLICT,
        "Site configuration changed",
      );
  }

  nextVersion(row?: Row) {
    return new Date(Math.max(Date.now(), (row?.updatedAt.getTime() ?? 0) + 1));
  }

  async writeGroup(
    tx: Transaction,
    domain: Group,
    publicFields: Record<string, unknown>,
    expectedUpdatedAt: unknown,
    adminId: string,
    encrypted?: string,
    auditInput = publicFields,
  ) {
    const row = await readLockedSetting(tx, domain);
    this.checkVersion(row, expectedUpdatedAt);
    if (!encrypted)
      this.credentials.checkDestination(domain, row, publicFields);
    const changes = {
      valueJson: publicFields,
      updatedBy: adminId,
      updatedAt: this.nextVersion(row),
      secretsEncrypted: encrypted,
    };
    await tx
      .insert(systemSettings)
      .values({ key: domain, ...changes })
      .onConflictDoUpdate({ target: systemSettings.key, set: changes });
    await this.audit.write(
      tx,
      adminId,
      "update_site_settings",
      "setting",
      domain,
      auditInput,
    );
  }
}
