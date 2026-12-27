import { sql } from "drizzle-orm";
import { pgTable, text, unique, uniqueIndex } from "drizzle-orm/pg-core";
import { users } from "./auth.js";
import { auditTimestamps } from "./columns.js";

function ownedCollection<Name extends string>(name: Name) {
  return pgTable(
    name,
    {
      id: text("id").primaryKey(),
      userId: text("user_id")
        .notNull()
        .references(() => users.id, { onDelete: "cascade" }),
      name: text("name").notNull(),
      ...auditTimestamps(),
    },
    (table) => [
      unique(`${name}_user_id_key`).on(table.userId, table.id),
      uniqueIndex(`${name}_user_name_idx`).on(
        table.userId,
        sql`lower(${table.name})`,
      ),
    ],
  );
}

export const accountGroups = ownedCollection("account_groups");
export const mediaFolders = ownedCollection("media_folders");
export const mediaTags = ownedCollection("media_tags");
