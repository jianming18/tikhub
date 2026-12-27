"use client";

import { IconCalendarTime, IconMovie, IconSend } from "@tabler/icons-react";
import { type MediaListItem, mediaFileStatusSchema } from "@tikhub/shared";
import Image from "next/image";
import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";
import { type Ref, useEffect, useRef, useState } from "react";
import { Badge } from "@/components/shadcn/badge";
import { Button } from "@/components/shadcn/button";
import { TableCell, TableRow } from "@/components/shadcn/table";
import { Hint } from "@/components/shadcn/workspace-elements";
import { CheckField } from "@/components/shadcn/workspace-fields";
import { cn } from "@/lib/cn";
import { useDisplayDates } from "@/lib/display-preferences";
import { formatBytes } from "@/lib/overview-format";
import { PlatformMark } from "../overview/platform-mark";
import { formatDuration } from "./media-duration";
import { aspectRatio, MediaStatusIcon } from "./media-specs";
import { cachedThumbnail, loadThumbnailUrl } from "./thumbnail-loader";

const status = mediaFileStatusSchema.enum;

export function mediaPublishState(file: MediaListItem) {
  if (file.publishedCount > 0) return "published";
  if (file.scheduledJobs.length > 0) return "scheduled";
  return "unpublished";
}

export function Thumbnail({
  file,
  square = false,
}: {
  file: MediaListItem;
  square?: boolean;
}) {
  const ratio = aspectRatio(file);
  const container = useRef<HTMLSpanElement>(null);
  const [failedUrl, setFailedUrl] = useState<string>();
  const canLoad = file.hasThumbnail && file.status === status.ready;
  const [url, setUrl] = useState<string | null>(() =>
    canLoad ? cachedThumbnail(file.id) : null,
  );

  useEffect(() => {
    if (!canLoad || !container.current) return;
    let active = true;
    function load() {
      void loadThumbnailUrl(file.id).then((resolved) => {
        if (active) setUrl(resolved);
      });
    }
    const observer =
      typeof IntersectionObserver === "undefined"
        ? null
        : new IntersectionObserver(
            (entries) => {
              if (!entries.some((entry) => entry.isIntersecting)) return;
              observer?.disconnect();
              load();
            },
            { rootMargin: "200px" },
          );
    if (observer) observer.observe(container.current);
    else load();
    return () => {
      active = false;
      observer?.disconnect();
    };
  }, [canLoad, file.id]);

  return (
    <span
      ref={container}
      data-media-thumbnail=""
      className={cn(
        "relative grid w-full place-items-center overflow-hidden bg-muted text-muted-foreground [&_img]:col-start-1 [&_img]:row-start-1 [&_img]:m-auto [&_img]:size-full [&_img]:min-h-0",
        square
          ? "aspect-square [&_img]:object-cover"
          : "aspect-video [&_img]:object-contain",
      )}
    >
      {canLoad && url && failedUrl !== url ? (
        <Image
          src={url}
          alt=""
          fill
          loading="eager"
          unoptimized
          sizes="(max-width: 600px) 50vw, 320px"
          referrerPolicy="no-referrer"
          onError={() => setFailedUrl(url)}
        />
      ) : (
        <IconMovie size={36} stroke={1.4} aria-hidden="true" />
      )}
      {ratio && (
        <span className="absolute right-auto bottom-2 left-2 z-[1] rounded-control bg-[color-mix(in_srgb,var(--color-foreground)_72%,transparent)] px-[5px] py-[2px] text-[0.6875rem] leading-[1.35] text-panel tabular-nums">
          {ratio}
        </span>
      )}
      {file.durationSeconds !== null && (
        <span
          className="absolute right-2 bottom-2 z-[1] rounded-control bg-[color-mix(in_srgb,var(--color-foreground)_72%,transparent)] px-[5px] py-[2px] text-[0.6875rem] leading-[1.35] text-panel tabular-nums @max-[175px]:right-1 @max-[175px]:bottom-1 @max-[175px]:px-[3px]"
          aria-hidden="true"
        >
          {formatDuration(file.durationSeconds)}
        </span>
      )}
    </span>
  );
}

type MediaItemProps = {
  file: MediaListItem;
  active: boolean;
  selected: boolean;
  selectable: boolean;
  onSelect: () => void;
  triggerRef?: Ref<HTMLButtonElement>;
  onOpen: () => void;
};

function mediaSelectProps(
  file: MediaListItem,
  selected: boolean,
  selectable: boolean,
  onSelect: () => void,
  governance: ReturnType<typeof useTranslations<"Governance">>,
) {
  return {
    checked: selected,
    disabled: !selectable && !selected,
    "aria-label": governance("selectFile", { name: file.originalFilename }),
    onCheckedChange: onSelect,
  };
}

export function MediaItem({
  file,
  active,
  selected,
  selectable,
  onSelect,
  triggerRef,
  onOpen,
}: MediaItemProps) {
  const t = useTranslations("Media");
  const governance = useTranslations("Governance");

  const publishState = mediaPublishState(file);
  return (
    <article
      className={cn(
        "group/card @container relative min-w-0 self-stretch overflow-hidden rounded-control border border-solid border-border bg-panel shadow-panel focus-within:border-hover hover:border-hover has-[[data-media-item]:focus-visible]:outline-2 has-[[data-media-item]:focus-visible]:outline-offset-2 has-[[data-media-item]:focus-visible]:outline-focus data-[current=true]:border-muted-foreground data-[current=true]:shadow-[0_0_0_1px_var(--color-muted-foreground)] motion-safe:transition-[border-color,box-shadow,color] motion-safe:duration-[160ms]",
      )}
      data-current={active}
      data-selected={selected}
    >
      <div className="pointer-events-none absolute top-[6px] left-[6px] z-[1] flex min-w-0 flex-wrap items-center gap-1 bg-transparent p-0 text-[0.6875rem] leading-[1.35] text-panel tabular-nums @max-[175px]:top-1 @max-[175px]:left-1 @max-[175px]:gap-0.5 [&>*]:pointer-events-auto [&>*]:rounded-control [&>*]:bg-[color-mix(in_srgb,var(--color-foreground)_62%,transparent)] [&>*]:p-1 [&_button[role=checkbox]]:size-4 [&_button[role=checkbox]]:rounded-[4px] [&_button[role=checkbox]]:border-panel">
        <CheckField
          {...mediaSelectProps(
            file,
            selected,
            selectable,
            onSelect,
            governance,
          )}
        />
      </div>
      <button
        type="button"
        data-media-item=""
        className="flex size-full min-w-0 cursor-pointer flex-col border-0 bg-transparent p-0 text-left text-foreground group-data-[selected=true]/card:bg-selected hover:[&_[data-media-thumbnail]]:bg-selected hover:[&_[data-media-thumbnail]]:text-focus focus-visible:outline-offset-[-3px] focus-visible:[&_[data-media-thumbnail]]:bg-selected focus-visible:[&_[data-media-thumbnail]]:text-focus disabled:cursor-not-allowed disabled:opacity-50 [&>span:last-child]:w-full [&>span:last-child]:flex-1"
        aria-current={active || undefined}
        ref={triggerRef}
        onClick={onOpen}
        aria-label={file.originalFilename}
        aria-description={
          file.durationSeconds == null
            ? governance("durationUnknown")
            : governance("duration", { seconds: file.durationSeconds })
        }
      >
        <Thumbnail file={file} square />
        <span className="px-3 py-2.5 min-w-0 gap-[5px] flex flex-col">
          {file.status !== status.ready && (
            <span className="gap-[4px] flex min-w-0 flex-wrap items-center">
              <Badge className="text-[11px]">
                {<MediaStatusIcon value={file.status} />}
                {t(`statuses.${file.status}`)}
              </Badge>
            </span>
          )}
          <span
            className={cn(
              "mt-auto min-h-[20px] gap-[4px] flex min-w-0 flex-wrap items-center",
              file.status === status.ready && "pr-[30px]",
            )}
          >
            <span
              className="text-muted-foreground m-0 inline-flex min-w-0 items-center gap-[4px] text-xs"
              title={
                file.owner
                  ? `${file.owner.name} (${file.owner.email})`
                  : undefined
              }
            >
              {publishState === "scheduled" && (
                <IconCalendarTime size={14} aria-hidden />
              )}
              {t(publishState)}
              {file.owner ? ` · ${file.owner.name}` : ""}
            </span>
            {file.publishedPlatforms.map((platform) => (
              <PlatformMark key={platform} platform={platform} size={16} />
            ))}
          </span>
        </span>
      </button>
      <div className="absolute right-[6px] bottom-[6px] [&_a]:size-7">
        <ComposeLink file={file} />
      </div>
    </article>
  );
}

export function MediaTableRow({
  file,
  active,
  selected,
  selectable,
  onSelect,
  triggerRef,
  onOpen,
}: MediaItemProps) {
  const t = useTranslations("Media");
  const governance = useTranslations("Governance");
  const locale = useLocale();
  const { timestamp } = useDisplayDates();
  const schedule = file.scheduledJobs[0];
  return (
    <TableRow
      className="data-[current=true]:[&_td:first-child]:shadow-[inset_3px_0_var(--color-muted-foreground)] data-[selected=true]:[&_td]:bg-selected"
      data-selected={selected}
      data-current={active}
    >
      <TableCell className="w-[36px]">
        <CheckField
          {...mediaSelectProps(
            file,
            selected,
            selectable,
            onSelect,
            governance,
          )}
        />
      </TableCell>
      <TableCell>
        <Hint label={file.originalFilename}>
          <button
            type="button"
            className="cursor-pointer border-0 bg-transparent p-0 text-left text-foreground disabled:cursor-not-allowed disabled:opacity-50"
            aria-current={active || undefined}
            ref={triggerRef}
            onClick={onOpen}
            style={{ display: "block", width: "100%", minWidth: 0 }}
          >
            <span
              className="max-w-[min(17.5rem,_45vw)] font-semibold line-clamp-2 m-0 text-sm"
              style={{ overflowWrap: "anywhere" }}
            >
              {file.originalFilename}
            </span>

            <span
              className="text-muted-foreground m-0 text-xs"
              style={{ display: "block" }}
              title={
                file.owner
                  ? `${file.owner.name} (${file.owner.email})`
                  : undefined
              }
            >
              {t(mediaPublishState(file))}
              {file.owner ? ` · ${file.owner.name}` : ""}
            </span>
          </button>
        </Hint>
      </TableCell>
      <TableCell>
        <Badge>
          {<MediaStatusIcon value={file.status} />}
          {t(`statuses.${file.status}`)}
        </Badge>
      </TableCell>
      <TableCell className="text-right" style={{ whiteSpace: "nowrap" }}>
        {formatBytes(file.sizeBytes, locale)}
      </TableCell>
      <TableCell className="text-right" style={{ whiteSpace: "nowrap" }}>
        {file.durationSeconds === null
          ? "—"
          : formatDuration(file.durationSeconds)}
      </TableCell>
      <TableCell
        style={{ whiteSpace: "nowrap", fontVariantNumeric: "tabular-nums" }}
      >
        {schedule ? timestamp(schedule.scheduledAt) : t("unscheduled")}
      </TableCell>
      <TableCell>
        <div className="gap-[4px] flex min-w-0 items-center">
          <ComposeLink file={file} />
        </div>
      </TableCell>
    </TableRow>
  );
}

function ComposeLink({ file }: { file: MediaListItem }) {
  const t = useTranslations("Media");
  if (file.status !== status.ready) return null;
  const href = `/publish?${new URLSearchParams({ mediaId: file.id })}`;
  const label = t("composeFile", { name: file.originalFilename });
  const icon = <IconSend size={16} aria-hidden="true" />;
  return (
    <Hint label={t("compose")}>
      <Button
        size="icon"
        variant="ghost"
        asChild
        className="size-8"
        aria-label={label}
      >
        <Link href={href} prefetch={false}>
          {icon}
        </Link>
      </Button>
    </Hint>
  );
}
