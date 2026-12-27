import {
  tourTicketSchema,
  tourUploadSchema,
  tourVideoType,
} from "@tikhub/shared";
import { putPresigned } from "@/lib/presigned-upload";
import { videoEvent } from "@/lib/video-metadata";
import { jsonMutation, workspaceRequest } from "@/lib/workspace-api";

export const tourPath = "/api/admin/tour";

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
  if (!input.success || !accept.includes(mime)) return;
  let seconds = 0;
  try {
    if (mime === tourVideoType) seconds = await duration(file);
    else (await createImageBitmap(file)).close();
  } catch {
    return;
  }
  const { id, url } = await workspaceRequest(
    tourPath,
    tourTicketSchema,
    jsonMutation("POST", input.data),
  );
  if (!(await putPresigned(url, file, AbortSignal.timeout(900000))))
    throw new Error("Upload failed");
  return { id, duration: seconds };
}
