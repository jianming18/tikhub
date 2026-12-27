"use client";

import { IconMaximize, IconPlayerPlay } from "@tabler/icons-react";
import { type TourContent, tourUrl } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Button } from "@/components/shadcn/button";
import { Card } from "@/components/shadcn/card";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from "@/components/shadcn/dialog";
import {
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from "@/components/shadcn/tabs";
import { formatDuration } from "../media/media-duration";

function TourImage({
  alt,
  onFail,
  ...props
}: React.ComponentProps<"img"> & { alt: string; onFail?: () => void }) {
  return (
    // biome-ignore lint/performance/noImgElement: 直接加载演示资源，保留原图尺寸、加载失败检测与重试。
    <img
      alt={alt}
      ref={
        onFail
          ? (el) => {
              if (el?.complete && el.currentSrc && el.naturalWidth === 0) {
                onFail();
              }
            }
          : undefined
      }
      onError={onFail}
      {...props}
    />
  );
}
export function ProductTour({
  content: { video, screens },
}: {
  content: TourContent;
}) {
  const t = useTranslations("Home.tour");
  const [screen, setScreen] = useState(screens[0]?.id);
  const opener = useRef<HTMLButtonElement>(null);
  const [mode, setMode] = useState<"image" | "video">();
  const [previewFailed, setPreviewFailed] = useState(false);
  const [modalFailed, setModalFailed] = useState(false);
  const image = screens.find((item) => item.id === screen) ?? screens[0];
  const label = (index: number) =>
    screens[index]?.title || t("screen", { index: index + 1 });
  const watch = t("watch", { duration: formatDuration(video?.duration ?? 0) });
  const openPreview = (
    next: "image" | "video",
    event: React.MouseEvent<HTMLButtonElement>,
  ) => {
    opener.current = event.currentTarget;
    setMode(next);
  };

  const loadError = () => (
    <p role="status" className="m-0 p-4 text-center">
      {t("error")}
    </p>
  );
  return (
    <Card id="tour" className="w-full p-4 text-start">
      <div className="flex min-w-0 flex-col gap-3">
        <div className="flex min-w-0 items-center flex-wrap gap-2 justify-between">
          <p className="m-0 text-muted-foreground text-sm">{t("sample")}</p>
          {video && (
            <Button
              onClick={(event) => openPreview("video", event)}
              variant="outline"
              className="whitespace-normal"
            >
              <IconPlayerPlay size={16} aria-hidden />
              {watch}
            </Button>
          )}
        </div>
        {video?.poster &&
          !image &&
          (previewFailed ? (
            loadError()
          ) : (
            <button
              aria-label={watch}
              onClick={(event) => openPreview("video", event)}
              type="button"
              className="relative block w-full cursor-zoom-in overflow-hidden rounded-control border border-solid border-border bg-panel p-0 [&_img]:max-h-[70dvh] [&_img]:object-contain"
            >
              <TourImage
                src={tourUrl(video.poster)}
                alt={watch}
                onFail={() => setPreviewFailed(true)}
                className="block h-auto w-full"
              />
              <IconPlayerPlay
                size={34}
                aria-hidden
                className="absolute right-2 bottom-2 rounded-control border border-solid border-border bg-panel p-1 text-foreground"
              />
            </button>
          ))}
        {image && (
          <Tabs
            value={image.id}
            onValueChange={(value) => {
              if (value) {
                setScreen(value);
                setPreviewFailed(false);
              }
            }}
          >
            <TabsList
              aria-label={t("title")}
              className="flex flex-wrap [&_button]:wrap-anywhere"
            >
              {screens.map((item, index) => (
                <TabsTrigger value={item.id} key={item.id}>
                  {label(index)}
                </TabsTrigger>
              ))}
            </TabsList>
            {screens.map((item, index) => (
              <TabsContent key={item.id} value={item.id} className="pt-3">
                {image.id === item.id &&
                  (previewFailed ? (
                    loadError()
                  ) : (
                    <button
                      aria-label={t("zoom", { name: label(index) })}
                      onClick={(event) => openPreview("image", event)}
                      type="button"
                      className="relative block w-full cursor-zoom-in overflow-hidden rounded-control border border-solid border-border bg-panel p-0 [&_img]:max-h-[70dvh] [&_img]:object-contain"
                    >
                      <TourImage
                        src={tourUrl(item.id)}
                        alt={label(index)}
                        onFail={() => setPreviewFailed(true)}
                        className="block h-auto w-full"
                      />
                      <IconMaximize
                        aria-hidden
                        size={32}
                        className="absolute right-2 bottom-2 rounded-control border border-solid border-border bg-panel p-1 text-foreground"
                      />
                    </button>
                  ))}
              </TabsContent>
            ))}
          </Tabs>
        )}
      </div>
      <Dialog
        open={!!mode}
        onOpenChange={(open) => {
          if (!open) {
            setModalFailed(false);
            setMode(undefined);
          }
        }}
      >
        <DialogContent
          className="w-[min(90rem,90vw)]"
          showCloseButton={false}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
        >
          <div className="flex items-center justify-between">
            <DialogTitle>
              {mode === "video" ? watch : label(screens.indexOf(image))}
            </DialogTitle>
            <DialogClose asChild>
              <Button variant="ghost">{t("close")}</Button>
            </DialogClose>
          </div>
          <DialogDescription>{t("sample")}</DialogDescription>
          {modalFailed ? (
            loadError()
          ) : mode === "video" && video ? (
            // biome-ignore lint/a11y/useMediaCaption: Product tour videos do not use external caption tracks.
            <video
              controls
              playsInline
              preload="metadata"
              aria-label={watch}
              src={tourUrl(video.id)}
              poster={video.poster ? tourUrl(video.poster) : undefined}
              onError={() => setModalFailed(true)}
              className="block h-auto max-h-[65dvh] w-full"
            />
          ) : (
            mode === "image" &&
            image && (
              <section
                // biome-ignore lint/a11y/noNoninteractiveTabindex: 放大截图需要支持键盘双向滚动。
                tabIndex={0}
                aria-label={t("title")}
                className="max-h-[65dvh] overflow-auto [&_img]:min-w-[64rem]"
              >
                <TourImage
                  src={tourUrl(image.id)}
                  alt={label(screens.indexOf(image))}
                  onFail={() => setModalFailed(true)}
                  className="block h-auto w-full"
                />
              </section>
            )
          )}
        </DialogContent>
      </Dialog>
    </Card>
  );
}
