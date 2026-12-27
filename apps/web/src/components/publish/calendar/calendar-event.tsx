"use client";

import { IconBrandTiktok, IconBrandYoutube } from "@tabler/icons-react";
import {
  calendarClock,
  calendarQuotaDiffers,
  type PublishCalendarItem,
  platformSchema,
} from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { Badge } from "@/components/shadcn/badge";
import { PublishStatusBadge } from "@/components/workspace/workspace-ui";
import { cn } from "@/lib/cn";

export type CalendarSlot = { date: string; time: string; timeZone: string };

const statusHeader: Record<PublishCalendarItem["status"], string> = {
  queued: "bg-primary text-primary-foreground",
  running: "bg-primary text-primary-foreground",
  platform_accepted: "bg-primary text-primary-foreground",
  published: "bg-positive text-primary-foreground",
  manual_review: "bg-negative text-primary-foreground",
  failed: "bg-negative text-primary-foreground",
  cancelled: "bg-muted text-muted-foreground",
};

function eventSummary(item: PublishCalendarItem) {
  const copy = item.copy;
  return (
    (copy && "caption" in copy
      ? copy.caption
      : copy && "title" in copy
        ? copy.title
        : undefined) || item.media.originalFilename
  );
}

export function CalendarStatus({
  status,
  count,
}: {
  status: PublishCalendarItem["status"];
  count?: number;
}) {
  const overview = useTranslations("Overview");
  return (
    <PublishStatusBadge status={status} size="xs">
      {overview(`statuses.${status}`)}
      {count === undefined ? "" : ` · ${count}`}
    </PublishStatusBadge>
  );
}

export function CalendarEventCard({
  item,
  zone,
  onOpen,
}: {
  item: PublishCalendarItem;
  zone: string;
  onOpen: (item: PublishCalendarItem) => void;
}) {
  const t = useTranslations("PublishCalendar");
  const overview = useTranslations("Overview");
  const time = new Date(item.scheduledAt);
  const clock = calendarClock(time, zone);
  const text = eventSummary(item);
  const statusLabel = overview(`statuses.${item.status}`);
  const Icon =
    item.platform === platformSchema.enum.youtube
      ? IconBrandYoutube
      : IconBrandTiktok;
  const ownerSuffix = item.owner ? ` · ${item.owner.name}` : "";
  const label = `${clock} · ${item.account.displayName}${ownerSuffix} · ${statusLabel} · ${text}`;
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      className="flex w-full min-w-0 shrink-0 cursor-pointer flex-col overflow-hidden rounded-[8px] border border-solid border-border bg-panel p-0 text-left text-inherit transition-colors hover:border-primary/50 focus-visible:outline-2 focus-visible:outline-offset-[-1px] focus-visible:outline-focus"
      onClick={() => onOpen(item)}
    >
      <div
        className={cn(
          "flex h-6 w-full min-w-0 items-center justify-between gap-1.5 px-2 text-[11px] font-medium",
          statusHeader[item.status],
        )}
      >
        <span className="flex min-w-0 items-center gap-1">
          <Icon size={12} className="shrink-0" aria-hidden />
          <span className="tabular-nums">{clock}</span>
        </span>
        <span className="truncate opacity-90">{statusLabel}</span>
      </div>
      <div className="flex min-h-[40px] w-full min-w-0 flex-col gap-1 px-2 py-1.5">
        <div className="m-0 line-clamp-2 text-xs leading-snug font-medium [overflow-wrap:anywhere]">
          {text}
        </div>
        <div className="flex min-w-0 items-center justify-between gap-1.5">
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">
            {item.account.displayName}
            {ownerSuffix}
          </span>
          {calendarQuotaDiffers(time, zone, item.quotaUtcDate) && (
            <Badge className="shrink-0 px-1 py-0 text-[10px]">
              {t("quotaBadge", { date: item.quotaUtcDate?.slice(5) ?? "" })}
            </Badge>
          )}
        </div>
      </div>
    </button>
  );
}
