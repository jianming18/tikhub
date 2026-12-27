import { randomUUID } from "node:crypto";
import { systemSettings } from "@tikhub/db";
import {
  apiResponseSchema,
  domainDeploymentSchema,
  ERROR_CODES,
  siteSettingsSchema,
} from "@tikhub/shared";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { caddyRequest, domainConfig } from "../caddy";
import { readLockedSetting, readSetting, webDb } from "../database";
import { getWebEnv } from "../env";
import { ApiFailure, readBoundedBody } from "../http";
import { writeAdminAudit } from "./audit";
import { checkVersion, nextVersion } from "./settings-store";

const siteStatusSchema = apiResponseSchema(
  z.object({ initialized: z.literal(true) }),
);

function caddyUrl(path: string) {
  const base = getWebEnv().CADDY_ADMIN_URL;
  return base ? new URL(path, base) : undefined;
}

export async function caddyOnline() {
  const url = caddyUrl("/config/");
  if (!url) return false;
  return fetch(url, caddyRequest(url, 2500))
    .then(async (response) => {
      await response.body?.cancel();
      return response.ok;
    })
    .catch(() => false);
}

async function applyDomain(domain: string, closeBootstrap = false) {
  const url = caddyUrl("/load");
  if (!url)
    throw new ApiFailure(
      ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
      "Caddy Admin API is unavailable",
    );
  const config = domainConfig(
    domain,
    new URL(getWebEnv().BETTER_AUTH_URL).hostname,
    url.origin,
    closeBootstrap,
  );
  const ok = await fetch(url, {
    method: "POST",
    ...caddyRequest(url, 10000, { "content-type": "application/json" }),
    body: JSON.stringify(config),
  })
    .then(async (response) => {
      await response.body?.cancel();
      return response.ok;
    })
    .catch(() => false);
  if (!ok)
    throw new ApiFailure(
      ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
      "Caddy did not apply the site configuration",
    );
}

// Commit the intent before contacting Caddy. A crash after /load replays the same full configuration.
export async function reconcileDomain(expectedId?: string) {
  const states = domainDeploymentSchema.shape.status.enum;
  let verified: { domain: string; version: number } | undefined;
  if (!expectedId) {
    const current = await readSetting("site");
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
      const env = getWebEnv();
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
          return;
        }
        const body = await readBoundedBody(
          response,
          4096,
          () => new Error("Invalid site status"),
        );
        const status = siteStatusSchema.safeParse(JSON.parse(body.toString()));
        if (!status.success || !status.data.ok) return;
      } catch {
        return;
      }
      verified = { domain: domain.data, version: current.updatedAt.getTime() };
    }
  }
  const success = await webDb().transaction(async (tx) => {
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
      await writeAdminAudit(
        tx,
        row.updatedBy,
        "update_site_settings",
        "setting",
        "site",
        { domain, ipAccessClosed: true },
      );
      await applyDomain(domain, true);
      const now = nextVersion(row);
      await tx
        .update(systemSettings)
        .set({
          valueJson: { ...row.valueJson, ipAccessClosedAt: now.toISOString() },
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
      await applyDomain(domain);
    } catch (error) {
      if (!(error instanceof ApiFailure)) throw error;
      await tx
        .update(systemSettings)
        .set({
          valueJson: {
            ...row.valueJson,
            deployment: { id, domain, status: states.failed },
          },
          updatedAt: nextVersion(row),
        })
        .where(eq(systemSettings.key, "site"));
      return false;
    }
    const now = nextVersion(row);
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
    await writeAdminAudit(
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

export async function saveDomain(
  publicFields: Record<string, unknown>,
  expectedUpdatedAt: unknown,
  adminId: string,
) {
  const deployment = domainDeploymentSchema.parse({
    id: randomUUID(),
    domain: siteSettingsSchema.parse(publicFields).domain,
    status: domainDeploymentSchema.shape.status.enum.pending,
  });
  await webDb().transaction(async (tx) => {
    const row = await readLockedSetting(tx, "site");
    checkVersion(row, expectedUpdatedAt);
    const changes = {
      updatedBy: adminId,
      updatedAt: nextVersion(row),
      valueJson: { ...row?.valueJson, deployment },
    };
    await tx
      .insert(systemSettings)
      .values({ key: "site", ...changes })
      .onConflictDoUpdate({ target: systemSettings.key, set: changes });
    await writeAdminAudit(
      tx,
      adminId,
      "update_site_settings",
      "setting",
      "site",
      { domain: deployment.domain },
    );
  });
  await reconcileDomain(deployment.id);
}
