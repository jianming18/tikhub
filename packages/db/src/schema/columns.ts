import { sql } from "drizzle-orm";
import { type AnyPgColumn, bigint, timestamp } from "drizzle-orm/pg-core";

export const instant = (name: string) =>
  timestamp(name, { withTimezone: true, mode: "date" });

export const auditTimestamps = () => ({
  createdAt: instant("created_at").defaultNow().notNull(),
  updatedAt: instant("updated_at").defaultNow().notNull(),
});

export const exactBigint = (name: string) => bigint(name, { mode: "bigint" });

export function enumValues(column: AnyPgColumn, values: readonly string[]) {
  return sql`${column} in (${sql.join(
    values.map((value) => sql`${value}`),
    sql`, `,
  )})`.inlineParams();
}
