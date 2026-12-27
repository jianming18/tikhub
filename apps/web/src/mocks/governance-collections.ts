import { ERROR_CODES, type PaginationMeta } from "@tikhub/shared";
import type { CollectionKind } from "@/server/governance-collections";
import { mediaFiles, socialAccounts, workspace } from "./data";
import { mockPage } from "./pagination";
import { failure, notFound, ok } from "./workspace";

type Entry = {
  id: string;
  userId: string;
  name: string;
  createdAt: string;
  updatedAt: string;
};

export function mockCollectionExists(
  kind: CollectionKind,
  owner: string,
  id: string,
) {
  return workspace.collections[kind].get(id)?.userId === owner;
}

function view(kind: CollectionKind, { userId, ...entry }: Entry) {
  if (kind === "groups") {
    return {
      ...entry,
      accountCount: socialAccounts.filter(
        (account) =>
          account.userId === userId && account.profile.groupId === entry.id,
      ).length,
    };
  }
  return {
    ...entry,
    mediaCount: mediaFiles.filter((file) => {
      const organization = workspace.mediaOrganization.get(file.id);
      return (
        file.userId === userId &&
        (kind === "folders"
          ? organization?.folderId === entry.id
          : organization?.tagIds.includes(entry.id))
      );
    }).length,
  };
}

export function mockListCollections(
  kind: CollectionKind,
  owner: string,
  page: Pick<PaginationMeta, "page" | "pageSize">,
) {
  const rows = [...workspace.collections[kind].values()]
    .filter((row) => row.userId === owner)
    .sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id));
  return ok(
    mockPage(
      rows.map((row) => view(kind, row)),
      page,
    ),
  );
}

export function mockGetCollection(
  kind: CollectionKind,
  owner: string,
  id: string,
) {
  const row = workspace.collections[kind].get(id);
  return row?.userId === owner ? ok(view(kind, row)) : notFound();
}

export function mockWriteCollection(
  kind: CollectionKind,
  owner: string,
  name: string,
  id?: string,
) {
  const entries = workspace.collections[kind];
  const row = id ? entries.get(id) : undefined;
  if (id && row?.userId !== owner) return notFound();
  if (
    [...entries.values()].some(
      (entry) =>
        entry.userId === owner &&
        entry.id !== id &&
        entry.name.toLowerCase() === name.toLowerCase(),
    )
  )
    return failure(ERROR_CODES.NAME_ALREADY_EXISTS, "Name already exists", {
      field: "name",
    });
  const now = new Date().toISOString();
  const updated = {
    id: id ?? crypto.randomUUID(),
    userId: owner,
    name,
    createdAt: row?.createdAt ?? now,
    updatedAt: now,
  };
  entries.set(updated.id, updated);
  return ok(view(kind, updated));
}

export function mockDeleteCollection(
  kind: CollectionKind,
  owner: string,
  id: string,
) {
  if (!mockCollectionExists(kind, owner, id)) return notFound();
  workspace.collections[kind].delete(id);
  if (kind === "groups") {
    for (const account of socialAccounts) {
      if (account.userId === owner && account.profile.groupId === id)
        account.profile.groupId = null;
    }
  } else {
    for (const file of mediaFiles) {
      if (file.userId !== owner) continue;
      const metadata = workspace.mediaOrganization.get(file.id);
      if (!metadata) continue;
      if (kind === "folders" && metadata.folderId === id)
        metadata.folderId = null;
      if (kind === "tags")
        metadata.tagIds = metadata.tagIds.filter((tagId) => tagId !== id);
    }
  }
  return ok({ deletedId: id });
}
