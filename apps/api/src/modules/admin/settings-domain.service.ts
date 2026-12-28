import { randomUUID } from "node:crypto";
import { Injectable } from "@nestjs/common";
import { readLockedSetting, readSetting, systemSettings } from "@tikhub/db";
import {
  ApiFailure,
  apiResponseSchema,
  domainDeploymentSchema,
  ERROR_CODES,
  siteSettingsSchema,
} from "@tikhub/shared";
import { readBoundedBody } from "@tikhub/shared/server";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { DatabaseService } from "../../common/database.service.js";
import { LoggerService } from "../../common/logger.service.js";
import { getApiEnv } from "../../config/env.js";
import { AdminAuditService } from "./admin-audit.service.js";
import { CaddyService } from "./caddy.service.js";
import { SettingsStoreService } from "./settings-store.service.js";

const siteStatusSchema = apiResponseSchema(
  z.object({ initialized: z.literal(true) }),
);

@Injectable()
export class SettingsDomainService {
  constructor(
    private readonly database: DatabaseService,
    private readonly caddy: CaddyService,
    private readonly audit: AdminAuditService,
    private readonly store: SettingsStoreService,
    private readonly logger: LoggerService,
  ) {}

  // Commit the intent before contacting Caddy. A crash after /load replays the same full configuration.
  async reconcileDomain(expectedId?: string) {
    const states = domainDeploymentSchema.shape.status.enum;
    let verified: { domain: string; version: number } | undefined;
    if (!expectedId) {
      const current = await readSetting("site", this.database.getDb());
      if (!current) return;
      const candidate = domainDeploymentSchema.safeParse(
        current.valueJson.deployment,
      );
      if (candidate.success && candidate.data.status === states.pending) {
        expectedId = candidate.data.id;
      } else {
        const domain = siteSettingsSchema.shape.domain.safeParse(
          current.valueJson.domain,
        );
        if (
          !domain.success ||
          current.valueJson.ipAccessClosedAt ||
          !current.updatedBy
        )
          return;
        const env = getApiEnv();
        if (
          !env.CADDY_ADMIN_URL ||
          new URL(env.BETTER_AUTH_URL).hostname === domain.data
        )
          return;
        // Probe outside the lock. A generic 200 (e.g. a DNS parking page) is insufficient.
        try {
          const response = await fetch(
            `https://${domain.data}/api/setup/status`,
            {
              redirect: "error",
              cache: "no-store",
              signal: AbortSignal.timeout(3000),
            },
          );
          if (!response.ok) {
            await response.body?.cancel();
            this.logger.warn(
              {
                domain: domain.data,
                reason: "http_status",
                status: response.status,
              },
              "Domain verification probe did not confirm the site",
            );
            return;
          }
          const body = await readBoundedBody(
            response,
            4096,
            () => new Error("Invalid site status"),
          );
          const status = siteStatusSchema.safeParse(
            JSON.parse(body.toString()),
          );
          if (!status.success || !status.data.ok) {
            this.logger.warn(
              { domain: domain.data, reason: "invalid_status" },
              "Domain verification probe did not confirm the site",
            );
            return;
          }
        } catch (err) {
          this.logger.warn(
            { err, domain: domain.data, reason: "probe_failed" },
            "Domain verification probe failed",
          );
          return;
        }
        verified = {
          domain: domain.data,
          version: current.updatedAt.getTime(),
        };
      }
    }
    const success = await this.database.getDb().transaction(async (tx) => {
      const row = await readLockedSetting(tx, "site", "update");
      if (verified) {
        const { domain, version } = verified;
        if (
          !row?.updatedBy ||
          row.updatedAt.getTime() !== version ||
          row.valueJson.domain !== domain ||
          row.valueJson.ipAccessClosedAt
        )
          return true;
        await this.audit.write(
          tx,
          row.updatedBy,
          "update_site_settings",
          "setting",
          "site",
          { domain, ipAccessClosed: true },
        );
        await this.caddy.applyDomain(domain, true);
        const now = this.store.nextVersion(row);
        await tx
          .update(systemSettings)
          .set({
            valueJson: {
              ...row.valueJson,
              ipAccessClosedAt: now.toISOString(),
            },
            updatedAt: now,
          })
          .where(eq(systemSettings.key, "site"));
        return true;
      }
      const deployment = domainDeploymentSchema.safeParse(
        row?.valueJson.deployment,
      );
      if (
        !deployment.success ||
        deployment.data.id !== expectedId ||
        !row.updatedBy
      ) {
        if (row?.valueJson.appliedId === expectedId) return true;
        throw new ApiFailure(
          ERROR_CODES.SITE_SETTINGS_CONFLICT,
          "Domain deployment changed",
        );
      }
      if (deployment.data.status !== states.pending) return false;
      const { domain, id } = deployment.data;
      try {
        await this.caddy.applyDomain(domain);
      } catch (error) {
        if (!(error instanceof ApiFailure)) throw error;
        await tx
          .update(systemSettings)
          .set({
            valueJson: {
              ...row.valueJson,
              deployment: { id, domain, status: states.failed },
            },
            updatedAt: this.store.nextVersion(row),
          })
          .where(eq(systemSettings.key, "site"));
        return false;
      }
      const now = this.store.nextVersion(row);
      await tx
        .update(systemSettings)
        .set({
          valueJson: {
            domain,
            appliedId: id,
            ipAccessClosedAt: null,
            caddySyncedAt: now.toISOString(),
          },
          updatedAt: now,
        })
        .where(eq(systemSettings.key, "site"));
      await this.audit.write(
        tx,
        row.updatedBy,
        "update_site_settings",
        "setting",
        "site",
        { domain },
      );
      return true;
    });
    if (!success)
      throw new ApiFailure(
        ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
        "Caddy did not apply the site configuration",
      );
  }

  async saveDomain(
    publicFields: Record<string, unknown>,
    expectedUpdatedAt: unknown,
    adminId: string,
  ) {
    const deployment = domainDeploymentSchema.parse({
      id: randomUUID(),
      domain: siteSettingsSchema.parse(publicFields).domain,
      status: domainDeploymentSchema.shape.status.enum.pending,
    });
    await this.database.getDb().transaction(async (tx) => {
      const row = await readLockedSetting(tx, "site");
      this.store.checkVersion(row, expectedUpdatedAt);
      const changes = {
        updatedBy: adminId,
        updatedAt: this.store.nextVersion(row),
        valueJson: { ...row?.valueJson, deployment },
      };
      await tx
        .insert(systemSettings)
        .values({ key: "site", ...changes })
        .onConflictDoUpdate({ target: systemSettings.key, set: changes });
      await this.audit.write(
        tx,
        adminId,
        "update_site_settings",
        "setting",
        "site",
        { domain: deployment.domain },
      );
    });
    await this.reconcileDomain(deployment.id);
  }
}
