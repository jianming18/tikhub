import {
  ERROR_CODES,
  mediaFileSchema,
  mediaFileStatusSchema,
  mediaPresignSchema,
  mediaReservationSchema,
  multipartThreshold,
  putSignatureSchema,
} from "@tikhub/shared";
import { z } from "zod";
import {
  leaveUpload,
  sendParts,
  TransferControl,
  uploadFingerprint,
} from "./multipart-upload";
import { extractVideoMetadata } from "./video-metadata";
import { uploadVideo } from "./video-upload";
import {
  jsonMutation,
  requestError,
  WorkspaceRequestError,
  workspaceRequest,
} from "./workspace-api";

export async function uploadPublishVideo(
  file: File,
  options: {
    mock: boolean;
    control?: TransferControl;
    simulateFailure?: boolean;
    maxFileSize?: number;
    ownerId?: string;
    signal: AbortSignal;
    progress: (value: number) => void;
  },
) {
  const { mock, maxFileSize, ownerId, signal, progress, simulateFailure } =
    options;
  const control = options.control ?? new TransferControl();
  const input = mediaPresignSchema.safeParse({
    originalFilename: file.name,
    mimeType: file.type,
    sizeBytes: file.size,
    ...(ownerId && { ownerId }),
  });
  if (!input.success) return { error: ERROR_CODES.VALIDATION_ERROR } as const;
  if (maxFileSize !== undefined && file.size > maxFileSize)
    return { error: ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED } as const;

  signal.throwIfAborted();
  const { cover, ...metadata } = await extractVideoMetadata(file, signal);
  signal.throwIfAborted();
  const fingerprint =
    !mock && file.size >= multipartThreshold
      ? await uploadFingerprint(file, signal, control)
      : undefined;
  await control.wait(signal);
  const reservation = await workspaceRequest(
    "/api/media/presign",
    mediaReservationSchema,
    {
      ...jsonMutation("POST", {
        ...input.data,
        ...metadata,
        uploadFingerprint: fingerprint,
        ...(cover &&
          !fingerprint && {
            thumbnail: {
              mimeType: cover.mimeType,
              sizeBytes: cover.blob.size,
              width: cover.width,
              height: cover.height,
            },
          }),
      }),
      signal,
    },
  );
  const path = `/api/media/${encodeURIComponent(reservation.mediaFileId)}`;
  const directPut = (initial: string, thumbnail: boolean) => {
    let attempted = false;
    return async (active: AbortSignal) => {
      if (!attempted || mock) {
        attempted = true;
        return initial;
      }
      const { url } = await workspaceRequest(
        `${path}/retry-upload`,
        putSignatureSchema,
        {
          ...jsonMutation("POST", { thumbnail }),
          signal: active,
        },
      );
      return url;
    };
  };
  try {
    signal.throwIfAborted();
    if (mock) {
      const { simulateVideoUpload } = await import("@/mocks/browser-upload");
      await simulateVideoUpload(
        progress,
        signal,
        simulateFailure ?? false,
        control,
      );
    } else if (reservation.partSize) {
      await sendParts(
        path,
        file,
        reservation.partSize,
        control,
        signal,
        progress,
      );
    } else {
      const url = reservation.uploadUrl;
      if (!url) throw new Error("Missing upload URL");
      const nextUrl = directPut(url, false);
      await control.transfer(signal, async (active) =>
        uploadVideo(await nextUrl(active), file, progress, active),
      );
    }
    await control.wait(signal);
    if (cover && reservation.thumbnailUpload) {
      const { url, headers } = reservation.thumbnailUpload;
      const nextUrl = directPut(url, true);
      await control.transfer(signal, async (active) => {
        const response = await fetch(
          mock ? `${path}/thumbnail` : await nextUrl(active),
          {
            method: "PUT",
            headers,
            body: cover.blob,
            signal: AbortSignal.any([active, AbortSignal.timeout(60000)]),
          },
        );
        if (!response.ok && response.status !== 412)
          throw new WorkspaceRequestError(ERROR_CODES.UPLOAD_REJECTED);
      });
    }
    signal.throwIfAborted();
    progress(100);
  } catch (error) {
    if (
      !reservation.partSize ||
      (signal.aborted && signal.reason !== leaveUpload) ||
      requestError(error) === ERROR_CODES.VALIDATION_ERROR
    )
      await cancelUpload(path);
    throw error;
  }
  return { file: await confirmUpload(path) } as const;
}

async function cancelUpload(path: string) {
  // Unreachable reservations expire automatically.
  await workspaceRequest(`${path}/cancel`, z.null(), {
    method: "POST",
    keepalive: true,
  }).catch(() => undefined);
}

async function confirmUpload(path: string) {
  for (let attempt = 0; ; attempt++) {
    try {
      return await workspaceRequest(`${path}/complete`, mediaFileSchema, {
        method: "POST",
      });
    } catch (error) {
      const code = requestError(error);
      if (code === ERROR_CODES.STORAGE_NODE_UNAVAILABLE && attempt) throw error;
      if (
        code !== "NETWORK" &&
        code !== ERROR_CODES.INTERNAL_ERROR &&
        code !== ERROR_CODES.STORAGE_NODE_UNAVAILABLE
      ) {
        await cancelUpload(path);
        throw error;
      }
      // A lost response can follow a committed confirmation. Never delete on uncertainty.
      const current = await workspaceRequest(path, mediaFileSchema);
      if (current.status === mediaFileStatusSchema.enum.ready) return current;
      if (
        attempt ||
        current.status !== mediaFileStatusSchema.enum.pending_upload
      )
        throw error;
    }
  }
}
