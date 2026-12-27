import { sql } from "drizzle-orm";
import { check, jsonb, pgTable, text } from "drizzle-orm/pg-core";
import { users } from "./auth.js";
import { instant } from "./columns.js";

export const systemSettings = pgTable(
  "system_settings",
  {
    key: text("key").primaryKey(),
    valueJson: jsonb("value_json").$type<Record<string, unknown>>().notNull(),
    secretsEncrypted: text("secrets_encrypted"),
    updatedBy: text("updated_by").references(() => users.id, {
      onDelete: "set null",
    }),
    updatedAt: instant("updated_at").defaultNow().notNull(),
  },
  (table) => [
    check(
      "system_settings_site_availability_no_secrets",
      sql`${table.key} <> 'site_availability' OR ${table.secretsEncrypted} IS NULL`,
    ),
  ],
);
