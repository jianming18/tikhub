import { notificationStatusSchema } from "@tikhub/shared";
import { sql } from "drizzle-orm";
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  unique,
} from "drizzle-orm/pg-core";
import { users } from "./auth.js";
import { auditTimestamps, enumValues, instant } from "./columns.js";
import { publishBatches } from "./publishing.js";

export const userNotificationDeliveries = pgTable(
  "user_notification_deliveries",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    batchId: text("batch_id"),
    mergeKey: text("merge_key").notNull(),
    windowStart: instant("window_start").notNull(),
    sendAfter: instant("send_after").notNull(),
    status: text("status")
      .$type<(typeof notificationStatusSchema.options)[number]>()
      .default(notificationStatusSchema.enum.pending)
      .notNull(),
    attempts: integer("attempts").default(0).notNull(),
    sentAt: instant("sent_at"),
    lastErrorCode: text("last_error_code"),
    ...auditTimestamps(),
  },
  (table) => [
    foreignKey({
      name: "notification_delivery_batch_fk",
      columns: [table.userId, table.batchId],
      foreignColumns: [publishBatches.userId, publishBatches.id],
    }).onDelete("set null"),
    unique("notification_delivery_owner_id").on(table.userId, table.id),
    unique("notification_delivery_window").on(
      table.userId,
      table.mergeKey,
      table.windowStart,
    ),
    check(
      "notification_delivery_status_check",
      enumValues(table.status, notificationStatusSchema.options),
    ),
    check("notification_delivery_attempts_check", sql`${table.attempts} >= 0`),
    check(
      "notification_delivery_window_check",
      sql`${table.sendAfter} >= ${table.windowStart}`,
    ),
    index("notification_delivery_pending_idx")
      .on(table.sendAfter, table.id)
      .where(sql`${table.status} = 'pending'`),
  ],
);
