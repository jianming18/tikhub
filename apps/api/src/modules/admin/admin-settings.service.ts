import { Injectable } from "@nestjs/common";
import { type Db, siteAvailabilityFromRow, systemSettings } from "@tikhub/db";
import {
  type adminSettingInputs,
  adminSettingsSchema,
  emptyTour,
  oauthCallbackPath,
  type Platform,
  runtimeSettingsInputSchema,
  siteAvailabilityWriteSchema,
  storedPublicContactSchema,
} from "@tikhub/shared";
import { z } from "zod";
import { DatabaseService } from "../../common/database.service.js";
import { getApiEnv } from "../../config/env.js";
import { SiteAvailabilityService } from "../settings/site-availability.service.js";
import { AdminAlertsService } from "./alerts.service.js";
import {
  defaults,
  SettingsCredentialsService,
} from "./settings-credentials.service.js";
import { SettingsDomainService } from "./settings-domain.service.js";
import { SettingsRuntimeService } from "./settings-runtime.service.js";
import {
  type Group,
  type Row,
  SettingsStoreService,
} from "./settings-store.service.js";

@Injectable()
export class AdminSettingsService {
  constructor(
    private readonly database: DatabaseService,
    private readonly alerts: AdminAlertsService,
    private readonly credentials: SettingsCredentialsService,
    private readonly domain: SettingsDomainService,
    private readonly runtime: SettingsRuntimeService,
    private readonly store: SettingsStoreService,
    private readonly siteAvailability: SiteAvailabilityService,
  ) {}

  async getSettings(
    adminId: string,
    db: Pick<Db, "select"> = this.database.getDb(),
  ) {
    const [settings, alertSubscriptions] = await Promise.all([
      db.select().from(systemSettings),
      this.alerts.listAlertSubscriptions(adminId, db),
    ]);
    const rows = new Map(settings.map((row) => [row.key, row]));
    const invalidGroups: Group[] = [];
    const versions: Partial<Record<Group, string | null>> = {};
    const shape = adminSettingsSchema.shape;
    const env = getApiEnv();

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
    const callback = (platform: Platform) =>
      new URL(oauthCallbackPath(platform), origin).href;
    const tour = shape.tour.safeParse(rows.get("public_tour")?.valueJson);
    const scheduler = read("scheduler", (row) =>
      this.runtime.readScheduler(row?.valueJson),
    );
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

  async saveSettings(
    domain: keyof typeof adminSettingInputs,
    input: object,
    adminId: string,
  ) {
    if (domain === "runtime") {
      const groups = runtimeSettingsInputSchema.parse(input);
      return this.database.getDb().transaction(async (tx) => {
        await this.runtime.writeRuntime(tx, groups, adminId);
        return this.getSettings(adminId, tx);
      });
    }
    if (domain === "site_availability") {
      const saved = await this.siteAvailability.write(
        siteAvailabilityWriteSchema.parse(input),
        adminId,
      );
      // Pair the editor's draft with its own committed version even if another tab saves immediately.
      const settings = await this.getSettings(adminId);
      return {
        ...settings,
        site_availability: saved,
        versions: { ...settings.versions, site_availability: saved.updatedAt },
      };
    }
    const { expectedUpdatedAt, encrypted, publicFields } =
      this.credentials.prepareCredentials(input);
    if (domain === "site") {
      await this.domain.saveDomain(publicFields, expectedUpdatedAt, adminId);
      return this.getSettings(adminId);
    }
    return this.database.getDb().transaction(async (tx) => {
      await this.store.writeGroup(
        tx,
        domain,
        publicFields,
        expectedUpdatedAt,
        adminId,
        encrypted,
        input as Record<string, unknown>,
      );
      return this.getSettings(adminId, tx);
    });
  }

  listAiModels(
    input: Parameters<SettingsCredentialsService["listAiModels"]>[0],
  ) {
    return this.credentials.listAiModels(input);
  }

  testAi(input: Parameters<SettingsCredentialsService["testAi"]>[0]) {
    return this.credentials.testAi(input);
  }

  testSmtp(input: Parameters<SettingsCredentialsService["testSmtp"]>[0]) {
    return this.credentials.testSmtp(input);
  }

  checkPlatform(
    platform: Parameters<SettingsCredentialsService["checkPlatform"]>[0],
  ) {
    return this.credentials.checkPlatform(platform);
  }

  reconcileDomain(expectedId?: string) {
    return this.domain.reconcileDomain(expectedId);
  }
}
