"use client";

import { IconChevronLeft, IconChevronRight } from "@tabler/icons-react";
import { useLocale, useTranslations } from "next-intl";
import { Button } from "@/components/shadcn/button";

export function CalendarToolbar({
  month,
  count,
  step,
  today,
  onCreate,
}: {
  month: string;
  count?: number;
  step: (shift: number) => void;
  today: () => void;
  onCreate?: () => void;
}) {
  const t = useTranslations("PublishCalendar");
  const publish = useTranslations("Publish");
  const locale = useLocale();
  const heading = new Intl.DateTimeFormat(locale, {
    year: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${month}-01T12:00:00Z`));
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-3 border-b border-solid border-border px-4 py-3">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <div className="flex items-center gap-1">
          <Button
            variant="outline"
            className="h-9 w-9 p-0"
            aria-label={t("previousMonth")}
            onClick={() => step(-1)}
          >
            <IconChevronLeft size={16} aria-hidden />
          </Button>
          <div
            className="m-0 min-w-[7.5rem] px-2 text-center text-base font-semibold tracking-tight tabular-nums"
            aria-live="polite"
          >
            {heading}
          </div>
          <Button
            variant="outline"
            className="h-9 w-9 p-0"
            aria-label={t("nextMonth")}
            onClick={() => step(1)}
          >
            <IconChevronRight size={16} aria-hidden />
          </Button>
        </div>
        <Button variant="outline" className="h-9" onClick={today}>
          {t("today")}
        </Button>
        {count !== undefined && count > 0 && (
          <span
            className="pl-1 text-xs font-medium text-muted-foreground tabular-nums"
            role="status"
          >
            {publish("calendarCount", { count })}
          </span>
        )}
      </div>
      {onCreate && (
        <Button className="h-9" onClick={onCreate}>
          {t("newPost")}
        </Button>
      )}
    </div>
  );
}
