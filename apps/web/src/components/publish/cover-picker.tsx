import { useEffect, useState } from "react";
import { loadThumbnailUrl } from "@/components/media/thumbnail-loader";
import { videoEvent } from "@/lib/video-metadata";

async function sampleFrames(file: File, signal: AbortSignal) {
  const url = URL.createObjectURL(file);
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  try {
    const loaded = videoEvent(video, "loadedmetadata", signal);
    video.src = url;
    await loaded;
    if (
      !Number.isFinite(video.duration) ||
      !video.duration ||
      !video.videoWidth
    )
      return [];
    const canvas = document.createElement("canvas");
    const scale = 480 / Math.max(video.videoWidth, video.videoHeight);
    canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
    canvas.height = Math.max(1, Math.round(video.videoHeight * scale));
    const ctx = canvas.getContext("2d");
    if (!ctx) return [];
    const ready = videoEvent(video, "seeked", signal);
    video.currentTime = video.duration / 12;
    await ready;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    return [
      {
        src: canvas.toDataURL("image/jpeg", 0.8),
        duration: Math.floor(video.duration * 1000),
        ms: Math.floor(video.currentTime * 1000),
      },
    ];
  } finally {
    video.removeAttribute("src");
    video.load();
    URL.revokeObjectURL(url);
  }
}

function useMediaThumbnail(id?: string) {
  const [thumbnail, setThumbnail] = useState<string>();
  useEffect(() => {
    setThumbnail(undefined);
    if (!id) return;
    let alive = true;
    void loadThumbnailUrl(id).then((url) => {
      if (alive && url) setThumbnail(url);
    });
    return () => {
      alive = false;
    };
  }, [id]);
  return thumbnail;
}

export function useCoverPreview(
  file: File | null,
  media: { id: string } | null,
) {
  const source = file ?? media?.id;
  const [frames, setFrames] = useState<
    { src: string; ms: number; duration: number }[]
  >([]);
  const thumbnail = useMediaThumbnail(media?.id);
  useEffect(() => {
    setFrames([]);
    if (!(source instanceof File)) return;
    const controller = new AbortController();
    void sampleFrames(
      source,
      AbortSignal.any([controller.signal, AbortSignal.timeout(8000)]),
    ).then(
      (items) => {
        if (!controller.signal.aborted) setFrames(items);
      },
      () => {},
    );
    return () => controller.abort();
  }, [source]);
  return {
    frames,
    thumbnail: thumbnail ?? frames[0]?.src,
    poster: frames[0]?.src ?? thumbnail,
  };
}
