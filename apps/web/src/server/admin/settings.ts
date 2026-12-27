import { systemSettings } from "@tikhub/db";
import {
  type adminSettingInputs,
  adminSettingsSchema,
  emptyTour,
  runtimeSettingsInputSchema,
  siteAvailabilityWriteSchema,
  storedPublicContactSchema,
} from "@tikhub/shared";
import { z } from "zod";
import { webDb } from "../database";
import { getWebEnv } from "../env";
import {
  siteAvailabilityFromRow,
  writeSiteAvailability,
} from "../site-availability";
import { listAlertSubscriptions } from "./alerts";
import { defaults, prepareCredentials } from "./settings-credentials";
import { saveDomain } from "./settings-domain";
import { readScheduler, writeRuntime } from "./settings-runtime";
import { type Group, type Row, writeGroup } from "./settings-store";

export { listAiModels, testAi, testSmtp } from "./settings-credentials";
export { caddyOnline, reconcileDomain } from "./settings-domain";

export async function getSettings(
  adminId: string,
  db: Pick<ReturnType<typeof webDb>, "select"> = webDb(),
) {
  const [settings, alertSubscriptions] = await Promise.all([
    db.select().from(systemSettings),
    listAlertSubscriptions(adminId, db),
  ]);
  const rows = new Map(settings.map((row) => [row.key, row]));
  const invalidGroups: Group[] = [];
  const versions: Partial<Record<Group, string | null>> = {};
  const shape = adminSettingsSchema.shape;
  const env = getWebEnv();

  // Placeholders are for the existing response shape only. Never persist them on read.
  function read<T>(key: Group, decode: (row?: Row) => T): T {
    const row = rows.get(key);
    versions[key] = row?.updatedAt.toISOString() ?? null;
    try {
      if (row) z.looseObject({}).parse(row.valueJson);
      return decode(row);
    } catch (error) {
      if (!(error instanceof z.ZodError)) throw error;
      invalidGroups.push(key);
      return decode();
    }
  }
  function view(key: Group, row: Row | undefined, fallback: object) {
    return {
      ...fallback,
      ...row?.valueJson,
      hasSecret: Boolean(rows.get(key)?.secretsEncrypted),
    };
  }
  const site = read("site", (row) =>
    shape.site.parse({
      domain: "",
      caddySyncedAt: null,
      ipAccessClosedAt: null,
      ...row?.valueJson,
    }),
  );
  const origin = site.domain ? `https://${site.domain}` : env.BETTER_AUTH_URL;
  const callback = (platform: string) =>
    new URL(`/api/accounts/oauth/${platform}/callback`, origin).href;
  const tour = shape.tour.safeParse(rows.get("public_tour")?.valueJson);
  const scheduler = read("scheduler", (row) => readScheduler(row?.valueJson));
  const platform = (key: "platform_tiktok" | "platform_youtube") =>
    read(key, (row) =>
      shape.platforms.valueType.parse(view(key, row, defaults.platform)),
    );
  return adminSettingsSchema.parse({
    alertSubscriptions,
    tour: tour.success ? tour.data : emptyTour(),
    site,
    scheduler,
    site_availability: read("site_availability", siteAvailabilityFromRow),
    public_contact: read("public_contact", (row) =>
      storedPublicContactSchema.parse(row?.valueJson ?? {}),
    ),
    oauthCallbacks: {
      tiktok: callback("tiktok"),
      youtube: callback("youtube"),
    },
    platforms: {
      tiktok: platform("platform_tiktok"),
      youtube: platform("platform_youtube"),
    },
    ai: read("ai", (row) => shape.ai.parse(view("ai", row, defaults.ai))),
    smtp: read("smtp", (row) =>
      shape.smtp.parse(view("smtp", row, defaults.smtp)),
    ),
    auth: read("auth", (row) =>
      shape.auth.parse(row?.valueJson ?? { registrationEnabled: true }),
    ),
    storage_policy: read("storage_policy", (row) =>
      shape.storage_policy.parse({
        retentionDays: row?.valueJson.cleanupAfterDays,
        unpublishedRetentionDays: row?.valueJson.unpublishedCleanupAfterDays,
      }),
    ),
    versions,
    invalidGroups,
  });
}

export async function saveSettings(
  domain: keyof typeof adminSettingInputs,
  input: object,
  adminId: string,
) {
  if (domain === "runtime") {
    const groups = runtimeSettingsInputSchema.parse(input);
    return webDb().transaction(async (tx) => {
      await writeRuntime(tx, groups, adminId);
      return getSettings(adminId, tx);
    });
  }
  if (domain === "site_availability") {
    const saved = await writeSiteAvailability(
      siteAvailabilityWriteSchema.parse(input),
      adminId,
    );
    // Pair the editor's draft with its own committed version even if another tab saves immediately.
    const settings = await getSettings(adminId);
    return {
      ...settings,
      site_availability: saved,
      versions: { ...settings.versions, site_availability: saved.updatedAt },
    };
  }
  const { expectedUpdatedAt, encrypted, publicFields } =
    prepareCredentials(input);
  if (domain === "site") {
    await saveDomain(publicFields, expectedUpdatedAt, adminId);
    return getSettings(adminId);
  }
  return webDb().transaction(async (tx) => {
    await writeGroup(
      tx,
      domain,
      publicFields,
      expectedUpdatedAt,
      adminId,
      encrypted,
      input as Record<string, unknown>,
    );
    return getSettings(adminId, tx);
  });
}
