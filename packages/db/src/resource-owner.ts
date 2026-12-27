import {
  ApiFailure,
  type auditActionSchema,
  ERROR_CODES,
  userRoleSchema,
} from "@tikhub/shared";
import { and, eq, inArray } from "drizzle-orm";
import { writeAdminAudit } from "./admin-audit.js";
import { type Db, getDb } from "./client.js";
import type { Transaction } from "./queue.js";
import type { Reader } from "./quota.js";
import {
  type mediaFiles,
  type publishRecords,
  type socialAccounts,
  users,
} from "./schema/index.js";

export async function isWorkspaceAdmin(actor: string, db: Reader = getDb()) {
  const [admin] = await db
    .select({ id: users.id })
    .from(users)
    .where(and(eq(users.id, actor), eq(users.role, userRoleSchema.enum.admin)));
  return Boolean(admin);
}
export async function resourceOwner(
  actor: string,
  table: typeof mediaFiles | typeof publishRecords | typeof socialAccounts,
  id: string,
  db: Reader = getDb(),
) {
  if (!(await isWorkspaceAdmin(actor, db))) return actor;
  const [row] = await db
    .select({ owner: table.userId })
    .from(table)
    .where(eq(table.id, id));
  if (!row?.owner)
    throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Resource not found");
  return row.owner;
}
export async function withOwners<T extends { userId: string | null }>(
  rows: T[],
  siteWide: boolean,
  db: Pick<Db, "select"> = getDb(),
) {
  if (!siteWide || !rows.length) return rows;
  const owners = await db
    .select({ id: users.id, name: users.name, email: users.email })
    .from(users)
    .where(
      inArray(users.id, [
        ...new Set(rows.flatMap((r) => (r.userId ? [r.userId] : []))),
      ]),
    );
  const byId = new Map(owners.map((u) => [u.id, u]));
  return rows.map((r) => ({ ...r, owner: byId.get(r.userId ?? "") }));
}
export function auditDelegation(
  tx: Transaction,
  actor: string,
  owner: string,
  action: (typeof auditActionSchema.options)[number],
  type: "media" | "publication",
  id: string,
) {
  if (actor !== owner)
    return writeAdminAudit(tx, actor, action, type, id, { ownerId: owner });
}
