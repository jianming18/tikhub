import { getTableConfig } from "drizzle-orm/pg-core";
import { describe, expect, it } from "vitest";
import { socialAccountMetricsDaily, socialAccounts, users } from "./index.js";
import * as schema from "./schema/index.js";
import { defaultQuotaTier, defaultSystemSettings } from "./seed.js";

describe("database schema", () => {
  it("keeps only deliveries for retired subscription mail", () => {
    expect(schema).not.toHaveProperty("userNotificationSubscriptions");
    expect(schema).not.toHaveProperty("userNotificationEvents");
    expect(getTableConfig(schema.userNotificationDeliveries).name).toBe(
      "user_notification_deliveries",
    );
  });

  it("omits the retired content template table", () => {
    expect(schema).not.toHaveProperty("contentTemplates");
  });

  it("omits retired personal settings from users", () => {
    const { columns, checks } = getTableConfig(users);
    const names = columns.map((column) => column.name);
    for (const name of [
      "display_timezone",
      "date_format",
      "common_tags",
      "ai_output_preferences",
    ]) {
      expect(names).not.toContain(name);
    }
    expect(checks.map((check) => check.name)).not.toContain(
      "users_date_format_check",
    );
  });

  it.each([socialAccounts, socialAccountMetricsDaily])(
    "keeps all four statistics nullable without defaults (%s)",
    (table) => {
      for (const column of [
        table.followerCount,
        table.totalViews,
        table.totalLikes,
        table.videoCount,
      ]) {
        expect(column.notNull).toBe(false);
        expect(column.hasDefault).toBe(false);
        expect(column.getSQLType()).toBe("bigint");
        expect(column.mapFromDriverValue("9007199254740993")).toBe(
          9007199254740993n,
        );
      }
    },
  );
});

describe("database seed defaults", () => {
  it("sets the default signup tier and exact byte limits", () => {
    expect(defaultQuotaTier).toMatchObject({
      name: "Default",
      isDefault: true,
      maxAccounts: 5,
      maxDailyPublishes: 10,
      maxStorageBytes: 5368709120n,
      maxFileSizeBytes: 1073741824n,
    });
  });

  it("defines the three settings domains with their initial values", () => {
    expect(defaultSystemSettings).toEqual([
      { key: "auth", valueJson: { registrationEnabled: true } },
      {
        key: "storage_policy",
        valueJson: { cleanupAfterDays: 3, unpublishedCleanupAfterDays: 1 },
      },
      {
        key: "scheduler",
        valueJson: { activeWindowDays: 14 },
      },
    ]);
  });
});
