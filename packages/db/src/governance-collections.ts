import {
  ApiFailure,
  ERROR_CODES,
  mediaFileStatusSchema,
  socialAccountStatusSchema,
} from "@tikhub/shared";
import { and, asc, count, eq, getTableName, ne, sql } from "drizzle-orm";
import { type Db, getDb } from "./client.js";
import { lockUser } from "./quota.js";
import {
  accountGroups,
  mediaFiles,
  mediaFileTags,
  mediaFolders,
  mediaTags,
  socialAccounts,
} from "./schema/index.js";
import { paginate } from "./serialization.js";

const collections = {
  groups: accountGroups,
  folders: mediaFolders,
  tags: mediaTags,
};
export type CollectionKind = keyof typeof collections;
type Reader = Pick<Db, "select">;
type Page = { page: number; pageSize: number };

export function missingResource() {
  return new ApiFailure(ERROR_CODES.NOT_FOUND, "Resource was not found");
}

export async function assertCollection(
  db: Reader,
  kind: CollectionKind,
  owner: string,
  id: string,
) {
  const table = collections[kind];
  const [row] = await db
    .select({ id: table.id })
    .from(table)
    .where(and(eq(table.userId, owner), eq(table.id, id)));
  if (!row) throw missingResource();
}

function collectionRows(db: Reader, kind: CollectionKind) {
  const table = collections[kind];
  const owner = sql`${sql.identifier(getTableName(table))}.${sql.identifier(table.userId.name)}`;
  const id = sql`${sql.identifier(getTableName(table))}.${sql.identifier(table.id.name)}`;
  const memberCount = {
    groups: sql<number>`(select count(*) from ${socialAccounts} where ${sql.identifier(socialAccounts.userId.name)} = ${owner} and ${sql.identifier(socialAccounts.groupId.name)} = ${id} and ${sql.identifier(socialAccounts.status.name)} <> ${socialAccountStatusSchema.enum.disconnected})`,
    folders: sql<number>`(select count(*) from ${mediaFiles} where ${sql.identifier(mediaFiles.userId.name)} = ${owner} and ${sql.identifier(mediaFiles.folderId.name)} = ${id} and ${sql.identifier(mediaFiles.status.name)} <> ${mediaFileStatusSchema.enum.deleted})`,
    tags: sql<number>`(select count(*) from ${mediaFileTags} where ${sql.identifier(mediaFileTags.userId.name)} = ${owner} and ${sql.identifier(mediaFileTags.tagId.name)} = ${id})`,
  };
  return db
    .select({
      id: table.id,
      name: table.name,
      createdAt: table.createdAt,
      updatedAt: table.updatedAt,
      memberCount: memberCount[kind].mapWith(Number),
    })
    .from(table);
}

function serialize(
  kind: CollectionKind,
  row: Awaited<ReturnType<typeof collectionRows>>[number],
) {
  const { memberCount, createdAt, updatedAt, ...fields } = row;
  return {
    ...fields,
    createdAt: createdAt.toISOString(),
    updatedAt: updatedAt.toISOString(),
    ...(kind === "groups"
      ? { accountCount: memberCount }
      : { mediaCount: memberCount }),
  };
}

export async function listCollections(
  kind: CollectionKind,
  owner: string,
  page: Page,
  db: Db = getDb(),
) {
  const table = collections[kind];
  const where = eq(table.userId, owner);
  const [rows, [{ total }]] = await Promise.all([
    collectionRows(db, kind)
      .where(where)
      .orderBy(asc(table.name), asc(table.id))
      .limit(page.pageSize)
      .offset((page.page - 1) * page.pageSize),
    db.select({ total: count() }).from(table).where(where),
  ]);
  return paginate(
    rows.map((row) => serialize(kind, row)),
    total,
    page,
  );
}

export async function getCollection(
  kind: CollectionKind,
  owner: string,
  id: string,
  db: Reader = getDb(),
) {
  const table = collections[kind];
  const [row] = await collectionRows(db, kind).where(
    and(eq(table.userId, owner), eq(table.id, id)),
  );
  if (!row) throw missingResource();
  return serialize(kind, row);
}

export function writeCollection(
  kind: CollectionKind,
  owner: string,
  name: string,
  id?: string,
  db: Db = getDb(),
) {
  const table = collections[kind];
  return db.transaction(async (tx) => {
    await lockUser(tx, owner);
    if (id) await assertCollection(tx, kind, owner, id);
    const [duplicate] = await tx
      .select({ id: table.id })
      .from(table)
      .where(
        and(
          eq(table.userId, owner),
          sql`lower(${table.name}) = lower(${name})`,
          id ? ne(table.id, id) : undefined,
        ),
      );
    if (duplicate)
      throw new ApiFailure(
        ERROR_CODES.NAME_ALREADY_EXISTS,
        "Name already exists",
        { field: "name" },
      );
    if (id) {
      await tx
        .update(table)
        .set({ name, updatedAt: new Date() })
        .where(and(eq(table.userId, owner), eq(table.id, id)));
      return getCollection(kind, owner, id, tx);
    }
    const createdId = crypto.randomUUID();
    await tx.insert(table).values({ id: createdId, userId: owner, name });
    return getCollection(kind, owner, createdId, tx);
  });
}

export function deleteCollection(
  kind: CollectionKind,
  owner: string,
  id: string,
  db: Db = getDb(),
) {
  const table = collections[kind];
  return db.transaction(async (tx) => {
    await lockUser(tx, owner);
    const [deleted] = await tx
      .delete(table)
      .where(and(eq(table.userId, owner), eq(table.id, id)))
      .returning({ id: table.id });
    if (!deleted) throw missingResource();
    return { deletedId: deleted.id };
  });
}

export class GovernanceCollectionsService {
  constructor(private readonly getDb: () => Db) {}

  list(kind: CollectionKind, owner: string, page: Page) {
    return listCollections(kind, owner, page, this.getDb());
  }

  get(kind: CollectionKind, owner: string, id: string) {
    return getCollection(kind, owner, id, this.getDb());
  }

  write(kind: CollectionKind, owner: string, name: string, id?: string) {
    return writeCollection(kind, owner, name, id, this.getDb());
  }

  delete(kind: CollectionKind, owner: string, id: string) {
    return deleteCollection(kind, owner, id, this.getDb());
  }
}
