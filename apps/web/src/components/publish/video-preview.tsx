"use client";
import { IconLoader } from "@tabler/icons-react";
import { mediaPreviewSchema } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button } from "@/components/shadcn/button";
import {
  OverlayPanel,
  RemoteImage,
} from "@/components/shadcn/workspace-elements";
import { reportClientError } from "@/lib/client-errors";
import { workspaceRequest } from "@/lib/workspace-api";

export function VideoPreview({
  file,
  mediaId,
  autoPlay = false,
  unavailableMessage,
  poster,
  overlay,
  action,
  hideEmpty = false,
}: {
  file: File | null;
  mediaId?: string;
  autoPlay?: boolean;
  unavailableMessage?: string;
  poster?: string;
  overlay?: ReactNode;
  action?: ReactNode;
  hideEmpty?: boolean;
}) {
  const t = useTranslations("Publish");
  const common = useTranslations("Business");
  const player = useRef<HTMLVideoElement>(null);
  const dismissFailed = useRef<HTMLButtonElement>(null);
  const [local, setLocal] = useState<{ file: File; url: string }>();
  const [remote, setRemote] = useState<{ mediaId: string; url?: string }>();
  const [failedUrl, setFailedUrl] = useState<string>();
  const [dismissedFailedKey, setDismissedFailedKey] = useState<string>();
  const [landscapeUrl, setLandscapeUrl] = useState<string>();

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    setLocal({ file, url });
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (file || !mediaId) return;
    const controller = new AbortController();
    const { signal } = controller;
    workspaceRequest(
      `/api/media/${encodeURIComponent(mediaId)}/presign-download`,
      mediaPreviewSchema,
      { method: "POST", signal },
    ).then(
      ({ url }) => {
        if (!signal.aborted) setRemote({ mediaId, url });
      },
      () => {
        if (!signal.aborted) setRemote({ mediaId });
      },
    );
    return () => controller.abort();
  }, [file, mediaId]);

  const result = !file && remote?.mediaId === mediaId ? remote : undefined;
  const url = file
    ? local?.file === file
      ? local.url
      : undefined
    : result?.url;
  useEffect(() => {
    const video = player.current;
    if (!video || !url) return;
    const observer = new ResizeObserver(() => {
      if (!video.getClientRects().length) video.pause();
    });
    observer.observe(video);
    return () => observer.disconnect();
  }, [url]);

  const failed = (result && !result.url) || (url && failedUrl === url);
  if (failed && !overlay)
    return (
      <div className="text-sm text-muted-foreground" role="status">
        {unavailableMessage ?? t("previewUnavailable")}
      </div>
    );
  const isPhone = !!overlay;
  const landscape = !isPhone && url && landscapeUrl === url;
  const failedKey = failed ? (url ?? mediaId ?? "failed") : undefined;
  const closeFailed = () => setDismissedFailedKey(failedKey);
  return (
    <div className="flex w-full min-w-0 flex-col items-center gap-2">
      <div
        className="group/preview @container/phone relative mx-auto grid aspect-[71.9/150] w-full max-w-[min(100%,var(--portrait-max-width,20.375rem))] place-items-center overflow-hidden rounded-panel bg-black has-[[data-video]:focus-visible]:outline-2 has-[[data-video]:focus-visible]:outline-offset-[5px] has-[[data-video]:focus-visible]:outline-focus data-[landscape]:aspect-video data-[landscape]:w-[calc(100%-1rem)] data-[landscape]:max-w-full data-[phone]:w-[min(var(--portrait-max-width),28vw)] data-[phone]:max-w-full min-[75em]:data-[phone]:max-w-none data-[phone]:rounded-[2.5rem] data-[phone]:border-[0.3125rem] data-[phone]:border-solid data-[phone]:border-neutral-900 data-[phone]:bg-black data-[phone]:ring-1 data-[phone]:ring-black/20 motion-safe:transition-[aspect-ratio,max-width] motion-safe:duration-200 motion-safe:ease-out"
        data-phone={isPhone || undefined}
        data-landscape={landscape || undefined}
      >
        {!file && !mediaId ? (
          !hideEmpty && (
            <div className="m-0 px-2 text-center text-xs">
              {t("mediaRequired")}
            </div>
          )
        ) : failed ? (
          poster ? (
            <RemoteImage
              className="absolute inset-0 block size-full object-contain group-data-[phone]/preview:h-[calc(100%-17cqw)]"
              src={poster}
              alt={t("localCover")}
            />
          ) : null
        ) : url ? (
          <>
            {/* biome-ignore lint/a11y/useMediaCaption: User-provided videos do not have a caption track supplied by this application. */}
            <video
              ref={player}
              key={url}
              src={url}
              poster={poster}
              autoPlay={autoPlay}
              controls
              playsInline
              preload="metadata"
              aria-label={t("videoPreview")}
              onLoadedMetadata={({
                currentTarget: { videoWidth, videoHeight },
              }) => {
                if (!isPhone) {
                  setLandscapeUrl(videoWidth > videoHeight ? url : undefined);
                }
              }}
              onError={() => {
                setFailedUrl(url);
                reportClientError("CLIENT_ERROR");
              }}
              data-video=""
              className="absolute inset-0 block size-full object-contain group-data-[phone]/preview:h-[calc(100%-17cqw)]"
            />
            {!landscape && (
              <div
                className="pointer-events-none absolute inset-0 z-[2]"
                aria-hidden="true"
              >
                <div className="absolute top-[42%] right-2 bottom-[22%] w-[17%] rounded-control border border-dashed border-[color-mix(in_srgb,var(--color-panel)_72%,transparent)] bg-[color-mix(in_srgb,var(--color-foreground)_32%,transparent)]" />
                <div className="absolute right-2 bottom-[2.75rem] left-2 h-[17%] rounded-control border border-dashed border-[color-mix(in_srgb,var(--color-panel)_72%,transparent)] bg-[color-mix(in_srgb,var(--color-foreground)_32%,transparent)]" />
              </div>
            )}
          </>
        ) : (
          <div
            className="flex items-center justify-center"
            role="status"
            aria-label={t("previewLoading")}
          >
            <IconLoader className="motion-safe:animate-spin" />
          </div>
        )}
        {!landscape && overlay}
        {action}
      </div>
      {isPhone ? (
        <OverlayPanel
          open={Boolean(failedKey && dismissedFailedKey !== failedKey)}
          size="md"
          title={t("videoPreview")}
          closeLabel={common("close")}
          initialFocusRef={dismissFailed}
          onClose={closeFailed}
        >
          <div className="flex min-w-0 flex-col gap-4">
            <p className="m-0 text-sm" role="alert">
              {unavailableMessage ?? t("previewUnavailable")}
            </p>
            <div className="flex justify-end">
              <Button ref={dismissFailed} onClick={closeFailed}>
                {common("close")}
              </Button>
            </div>
          </div>
        </OverlayPanel>
      ) : (
        failed && (
          <div className="text-sm text-muted-foreground" role="status">
            {unavailableMessage ?? t("previewUnavailable")}
          </div>
        )
      )}
    </div>
  );
}
