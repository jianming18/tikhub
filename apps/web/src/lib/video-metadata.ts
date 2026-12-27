import { thumbnailMaxBytes, thumbnailMaxEdge } from "@tikhub/shared";

export function thumbnailDimensions(width: number, height: number) {
  const scale = Math.min(1, thumbnailMaxEdge / Math.max(width, height));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function videoEvent(
  video: HTMLVideoElement,
  name: string,
  signal: AbortSignal,
) {
  return new Promise<void>((resolve, reject) => {
    signal.throwIfAborted();
    const events = new AbortController();
    const options = { once: true, signal: events.signal };
    function finish(error?: unknown) {
      events.abort();
      signal.removeEventListener("abort", aborted);
      if (error) reject(error);
      else resolve();
    }
    const aborted = () => finish(signal.reason);
    signal.addEventListener("abort", aborted, { once: true });
    video.addEventListener(
      "error",
      () => finish(new Error("Video decoding failed")),
      options,
    );
    video.addEventListener(name, () => finish(), options);
  });
}

function encode(
  canvas: HTMLCanvasElement,
  quality: number,
  signal: AbortSignal,
) {
  return new Promise<Blob | null>((resolve, reject) => {
    signal.throwIfAborted();
    const aborted = () => reject(signal.reason);
    signal.addEventListener("abort", aborted, { once: true });
    try {
      canvas.toBlob(
        (blob) => {
          signal.removeEventListener("abort", aborted);
          resolve(blob);
        },
        "image/jpeg",
        quality,
      );
    } catch (error) {
      signal.removeEventListener("abort", aborted);
      reject(error);
    }
  });
}

type VideoMetadata = {
  durationSeconds?: number;
  width?: number;
  height?: number;
  cover?: { blob: Blob; width: number; height: number; mimeType: "image/jpeg" };
};

export async function extractVideoMetadata(
  file: File,
  uploadSignal: AbortSignal,
): Promise<VideoMetadata> {
  const result: VideoMetadata = {};
  const video = document.createElement("video");
  const signal = AbortSignal.any([uploadSignal, AbortSignal.timeout(4500)]);
  let url: string | undefined;
  try {
    signal.throwIfAborted();
    url = URL.createObjectURL(file);
    video.preload = "auto";
    video.muted = true;
    video.playsInline = true;
    const metadata = videoEvent(video, "loadedmetadata", signal);
    video.src = url;
    await metadata;
    const { duration, videoWidth, videoHeight } = video;
    if (
      Number.isFinite(duration) &&
      duration >= 0.001 &&
      duration <= 999999999.999
    )
      result.durationSeconds = duration;
    if (!videoWidth || !videoHeight) return result;
    result.width = videoWidth;
    result.height = videoHeight;

    if (result.durationSeconds) {
      const seeking = videoEvent(video, "seeked", signal);
      video.currentTime = Math.min(1, duration / 4);
      await seeking;
    }
    if (video.readyState < 2) await videoEvent(video, "loadeddata", signal);

    const canvas = document.createElement("canvas");
    const dimensions = thumbnailDimensions(videoWidth, videoHeight);
    canvas.width = dimensions.width;
    canvas.height = dimensions.height;
    const context = canvas.getContext("2d");
    if (!context) return result;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    for (const quality of [0.85, 0.6, 0.35]) {
      const blob = await encode(canvas, quality, signal);
      if (
        blob?.type === "image/jpeg" &&
        blob.size > 0 &&
        blob.size <= thumbnailMaxBytes
      ) {
        result.cover = { blob, ...dimensions, mimeType: "image/jpeg" };
        break;
      }
    }
  } catch {
    // Metadata and cover probing are optional for every supported upload container.
  } finally {
    if (url) {
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(url);
    }
  }
  return result;
}
