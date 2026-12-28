import {
  ERROR_CODES,
  tourTicketSchema,
  tourUploadSchema,
  tourVideoType,
} from "@tikhub/shared";
import { putPresigned } from "@/lib/presigned-upload";
import { videoEvent } from "@/lib/video-metadata";
import {
  jsonMutation,
  WorkspaceRequestError,
  workspaceRequest,
} from "@/lib/workspace-api";

export const tourPath = "/api/admin/tour";

export type TourUploadErrorCode = "INVALID_FILE" | "DECODE_FAILED";

export class TourUploadError extends Error {
  constructor(
    public readonly code: TourUploadErrorCode,
    options?: ErrorOptions,
  ) {
    super(code, options);
    this.name = "TourUploadError";
  }
}

async function duration(file: File) {
  const url = URL.createObjectURL(file);
  const player = document.createElement("video");
  try {
    const loaded = videoEvent(
      player,
      "loadedmetadata",
      AbortSignal.timeout(15000),
    );
    player.preload = "metadata";
    player.src = url;
    await loaded;
    if (Number.isFinite(player.duration) && player.duration > 0)
      return player.duration;
    throw new Error("Invalid duration");
  } finally {
    URL.revokeObjectURL(url);
  }
}

export async function uploadTourFile(file: File, accept: readonly string[]) {
  const mime = file.type;
  const input = tourUploadSchema.safeParse({ size: file.size, mime });
  if (!input.success || !accept.includes(mime))
    throw new TourUploadError("INVALID_FILE");
  let seconds = 0;
  try {
    if (mime === tourVideoType) seconds = await duration(file);
    else (await createImageBitmap(file)).close();
  } catch (cause) {
    throw new TourUploadError("DECODE_FAILED", { cause });
  }
  const { id, url } = await workspaceRequest(
    tourPath,
    tourTicketSchema,
    jsonMutation("POST", input.data),
  );
  if (!(await putPresigned(url, file, AbortSignal.timeout(900000))))
    throw new WorkspaceRequestError(ERROR_CODES.UPLOAD_REJECTED);
  return { id, duration: seconds };
}
