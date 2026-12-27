import { randomUUID } from "node:crypto";
import { mediaFileStatusSchema } from "@tikhub/shared";
import { mediaFiles } from "./data";
import { mockAdmin, notFound, ok } from "./workspace";

const state = globalThis as typeof globalThis & {
  mockCoverOwners?: Map<string, string>;
};
state.mockCoverOwners ??= new Map<string, string>();
const owners = state.mockCoverOwners;
export function mockReserveCover(
  owner: string,
  input: { mediaFileId: string },
) {
  if (mockAdmin(owner))
    owner = mediaFiles.find((r) => r.id === input.mediaFileId)?.userId ?? owner;
  if (
    !mediaFiles.some(
      (row) =>
        row.id === input.mediaFileId &&
        row.userId === owner &&
        row.status === mediaFileStatusSchema.enum.ready,
    )
  )
    return notFound();
  const coverFileId = randomUUID();
  owners.set(coverFileId, owner);
  return ok({ coverFileId, uploadUrl: null });
}
export function mockConfirmCover(
  owner: string,
  input: { coverFileId: string },
) {
  return (mockAdmin(owner) && owners.has(input.coverFileId)) ||
    owners.get(input.coverFileId) === owner
    ? ok(input)
    : notFound();
}
