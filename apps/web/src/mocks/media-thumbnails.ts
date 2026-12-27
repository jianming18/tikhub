import { ERROR_CODES, mediaFileStatusSchema } from "@tikhub/shared";
import {
  thumbnailReservation,
  verifyThumbnailBytes,
} from "@/server/media-thumbnail";
import { uploadUrlSeconds } from "@/server/storage";
import { mediaFiles, workspace } from "./data";
import {
  failure,
  invalidState,
  mockAdmin,
  notFound,
  ok,
  usageFor,
} from "./workspace";

const uploads = workspace.mediaThumbnails;

export function uploadedMockThumbnail(id: string) {
  return uploads.get(id);
}

export function forgetMockThumbnail(id: string) {
  uploads.delete(id);
}

function uploadExpired(createdAt: string) {
  return Date.now() >= Date.parse(createdAt) + uploadUrlSeconds * 1000;
}

export async function uploadMockThumbnail(
  owner: string,
  id: string,
  request: Request,
) {
  usageFor(owner);
  const file = mediaFiles.find(
    (row) => (row.userId === owner || mockAdmin(owner)) && row.id === id,
  );
  if (!file) return notFound();
  if (
    file.status !== mediaFileStatusSchema.enum.pending_upload ||
    uploadExpired(file.createdAt) ||
    uploads.has(id)
  )
    return invalidState();
  const invalid = () =>
    failure(
      ERROR_CODES.VALIDATION_ERROR,
      "Uploaded thumbnail does not match the reservation",
    );
  if (!file.thumbnailKey || !file.thumbnailSizeBytes || !request.body)
    return invalid();
  const reservation = thumbnailReservation(
    file.thumbnailKey,
    BigInt(file.thumbnailSizeBytes),
  );
  if (
    request.headers.get("Content-Type") !== reservation.mimeType ||
    request.headers.get("If-None-Match") !== "*"
  )
    return invalid();
  const reader = request.body.getReader();
  const buffer = Buffer.alloc(reservation.sizeBytes);
  let offset = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (offset + value.length > buffer.length) return invalid();
      buffer.set(value, offset);
      offset += value.length;
    }
    verifyThumbnailBytes(buffer.subarray(0, offset), reservation);
  } catch {
    return invalid();
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  if (
    file.status !== mediaFileStatusSchema.enum.pending_upload ||
    uploadExpired(file.createdAt) ||
    uploads.has(id)
  )
    return invalidState();
  uploads.set(
    id,
    `data:${reservation.mimeType};base64,${buffer.toString("base64")}`,
  );
  return ok(null);
}
