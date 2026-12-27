import {
  assertCollection,
  type CollectionKind,
  missingResource,
  getCollection as readCollection,
  listCollections as readCollections,
  deleteCollection as removeCollection,
  writeCollection as saveCollection,
} from "@tikhub/db";
import { webDb } from "./database";

export { assertCollection, type CollectionKind, missingResource };

type Page = { page: number; pageSize: number };
type Reader = Pick<ReturnType<typeof webDb>, "select">;

export async function listCollections(
  kind: CollectionKind,
  owner: string,
  page: Page,
) {
  return readCollections(kind, owner, page, webDb());
}

export async function getCollection(
  kind: CollectionKind,
  owner: string,
  id: string,
  db: Reader = webDb(),
) {
  return readCollection(kind, owner, id, db);
}

export function writeCollection(
  kind: CollectionKind,
  owner: string,
  name: string,
  id?: string,
) {
  return saveCollection(kind, owner, name, id, webDb());
}

export function deleteCollection(
  kind: CollectionKind,
  owner: string,
  id: string,
) {
  return removeCollection(kind, owner, id, webDb());
}
