import {
  ApiFailure,
  defaultSiteAvailability,
  ERROR_CODES,
  type SiteAvailabilityWrite,
  siteAvailabilitySchema,
  updateSiteAvailability,
} from "@tikhub/shared";
import { writeAdminAudit } from "./admin-audit.js";
import { type Db, getDb } from "./client.js";
import { systemSettings } from "./schema/index.js";
import { readLockedSetting, readSetting } from "./settings.js";

const domain = "site_availability";
type Setting = typeof systemSettings.$inferSelect;

export function siteAvailabilityFromRow(row?: Setting) {
  return row
    ? siteAvailabilitySchema.parse({
        ...row.valueJson,
        updatedAt: row.updatedAt.toISOString(),
      })
    : defaultSiteAvailability;
}

export async function readSiteAvailability(db: Pick<Db, "select"> = getDb()) {
  return siteAvailabilityFromRow(await readSetting(domain, db));
}

export async function writeSiteAvailability(
  input: SiteAvailabilityWrite,
  adminId: string,
  db: Db = getDb(),
) {
  return db.transaction(async (tx) => {
    const row = await readLockedSetting(tx, domain);
    const current = siteAvailabilityFromRow(row);
    if (input.expectedUpdatedAt !== current.updatedAt)
      throw new ApiFailure(
        ERROR_CODES.SITE_SETTINGS_CONFLICT,
        "Site configuration changed",
      );
    const { value, changedFields } = updateSiteAvailability(current, input);
    if (!changedFields.length || !value.updatedAt) return current;
    const { updatedAt, ...valueJson } = value;
    const changes = {
      valueJson,
      updatedBy: adminId,
      updatedAt: new Date(updatedAt),
      secretsEncrypted: null,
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
      {
        changedFields,
        announcementEnabled: value.announcement.enabled,
        level: value.announcement.level,
        version: value.announcement.version,
      },
    );
    return value;
  });
}
