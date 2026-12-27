"use client";

import { IconPlus } from "@tabler/icons-react";
import {
  calendarClock,
  calendarDate,
  minimumScheduleLeadMs,
  nextCalendarDate,
  type PublishCalendarItem,
  resolveCalendarTime,
} from "@tikhub/shared";
import { useLocale, useTranslations } from "next-intl";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { OverlayPanel } from "@/components/shadcn/workspace-elements";
import { cn } from "@/lib/cn";
import { CalendarEventCard, type CalendarSlot } from "./calendar-event";

const MAX_VISIBLE_EVENTS = 1;

const defaultHours = [
  ...Array.from(
    { length: 16 },
    (_, i) => `${String(i + 8).padStart(2, "0")}:00`,
  ),
  ...Array.from({ length: 8 }, (_, i) => `${String(i).padStart(2, "0")}:00`),
];

function roundedSoonTime(date: string, zone: string, now: Date) {
  const stepMs = 5 * 60_000;
  const minMs =
    Math.ceil((now.getTime() + minimumScheduleLeadMs) / 60_000) * 60_000;
  const targetMs = Math.max(
    minMs,
    Math.ceil((now.getTime() + 10 * 60_000) / stepMs) * stepMs,
  );
  for (const ms of [targetMs, minMs]) {
    const candidate = new Date(ms);
    if (calendarDate(candidate, zone) !== date) continue;
    const time = calendarClock(candidate, zone);
    const resolved = resolveCalendarTime(date, time, zone);
    if (
      resolved.kind === "valid" &&
      resolved.instant.getTime() >= now.getTime() + minimumScheduleLeadMs
    ) {
      return time;
    }
  }
  return undefined;
}

function nextAvailableTime(
  date: string,
  entries: PublishCalendarItem[],
  zone: string,
  now: Date,
) {
  const occupied = new Set(
    entries.map(({ scheduledAt }) =>
      calendarClock(new Date(scheduledAt), zone).slice(0, 2),
    ),
  );
  const valid = (time: string) => {
    const resolved = resolveCalendarTime(date, time, zone);
    return (
      resolved.kind === "valid" &&
      resolved.instant.getTime() >= now.getTime() + minimumScheduleLeadMs
    );
  };
  const freeHour = defaultHours.find(
    (time) => !occupied.has(time.slice(0, 2)) && valid(time),
  );
  if (freeHour) return freeHour;
  if (date === calendarDate(now, zone)) {
    return roundedSoonTime(date, zone, now);
  }
  return defaultHours.find(valid);
}

export function nextCalendarSlot(
  date: string,
  buckets: Map<string, PublishCalendarItem[]>,
  zone: string,
  now: Date,
): CalendarSlot | undefined {
  const today = calendarDate(now, zone);
  if (date < today) return undefined;
  const time = nextAvailableTime(date, buckets.get(date) ?? [], zone, now);
  if (time) return { date, time, timeZone: zone };
  if (date !== today) return undefined;
  const tomorrow = nextCalendarDate(now, zone);
  return {
    date: tomorrow,
    time:
      nextAvailableTime(tomorrow, buckets.get(tomorrow) ?? [], zone, now) ??
      "09:00",
    timeZone: zone,
  };
}

export function CalendarMonth({
  header,
  notice,
  month,
  days,
  buckets,
  now,
  zone,
  todayPulse = 0,
  onOpen,
  onCreate,
}: {
  header?: ReactNode;
  notice?: ReactNode;
  month: string;
  days: string[];
  buckets: Map<string, PublishCalendarItem[]>;
  now: Date;
  zone: string;
  todayPulse?: number;
  onOpen: (item: PublishCalendarItem) => void;
  onCreate: (slot: CalendarSlot) => void;
}) {
  const t = useTranslations("PublishCalendar");
  const locale = useLocale();
  const today = calendarDate(now, zone);
  const todayRef = useRef<HTMLDivElement>(null);
  const [flashing, setFlashing] = useState(false);
  const [selectedDay, setSelectedDay] = useState<string | null>(null);
  useEffect(() => {
    if (todayPulse === 0 || !todayRef.current) return;
    const reduced = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    todayRef.current.scrollIntoView({
      behavior: reduced ? "auto" : "smooth",
      block: "center",
    });
    setFlashing(true);
    const timer = window.setTimeout(() => setFlashing(false), 1200);
    return () => window.clearTimeout(timer);
  }, [todayPulse]);
  const weekday = new Intl.DateTimeFormat(locale, {
    weekday: "short",
    timeZone: "UTC",
  });
  const weeks: string[][] = [];
  for (let i = 0; i < days.length; i += 7) {
    weeks.push(days.slice(i, i + 7));
  }
  const selectedEntries = selectedDay ? (buckets.get(selectedDay) ?? []) : [];
  return (
    <section
      className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden rounded-panel border border-solid border-border bg-panel"
      aria-label={t("month")}
    >
      {header}
      {notice}
      <div className="grid shrink-0 grid-cols-7 gap-1.5 bg-canvas/60 px-2 pt-2 pb-1.5">
        {days.slice(0, 7).map((date) => (
          <div
            className="m-0 flex h-[44px] items-center justify-center rounded-control border border-solid border-border/70 bg-muted/95 text-sm font-semibold text-muted-foreground"
            key={date}
          >
            {weekday.format(new Date(`${date}T12:00:00Z`))}
          </div>
        ))}
      </div>
      <div className="relative flex min-h-0 flex-1 bg-canvas/60">
        <div className="scrollbar-none flex w-full flex-col gap-1.5 overflow-y-auto overscroll-contain px-2 pb-2 lg:absolute lg:inset-0 lg:h-full">
          {weeks.map((week) => (
            <div
              key={week[0]}
              className="grid min-h-[160px] flex-1 grid-cols-7 gap-1.5 overflow-hidden"
            >
              {week.map((date) => {
                const entries = buckets.get(date) ?? [];
                const visibleEntries = entries.slice(0, MAX_VISIBLE_EVENTS);
                const hiddenCount = entries.length - MAX_VISIBLE_EVENTS;
                const isToday = date === today;
                const isOutside = !date.startsWith(month);
                const createSlot = nextCalendarSlot(date, buckets, zone, now);
                return (
                  <div
                    ref={isToday ? todayRef : undefined}
                    key={date}
                    className="group flex min-h-0 min-w-0 flex-col gap-1.5 overflow-hidden rounded-control border border-solid border-border bg-panel p-1.5 transition-colors duration-300 data-[outside]:bg-muted/35 data-[outside]:text-muted-foreground data-[today]:border-primary/60 data-[today-flash]:bg-primary/10 data-[today-flash]:ring-2 data-[today-flash]:ring-primary motion-safe:data-[today-flash]:animate-pulse"
                    data-outside={isOutside || undefined}
                    data-today={isToday || undefined}
                    data-today-flash={isToday && flashing ? "" : undefined}
                  >
                    <div className="flex shrink-0 min-w-0 items-center justify-between gap-1 px-0.5">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <span
                          className={cn(
                            "grid h-6 min-w-6 place-items-center rounded-full px-1 text-xs font-semibold tabular-nums",
                            isToday && "bg-primary text-primary-foreground",
                          )}
                          aria-current={isToday ? "date" : undefined}
                        >
                          {Number(date.slice(8))}
                        </span>
                        {entries.length > 1 && (
                          <button
                            type="button"
                            className="cursor-pointer rounded-full border-0 bg-muted px-1.5 py-0.5 text-[11px] leading-none font-medium text-muted-foreground tabular-nums transition-colors hover:bg-primary/15 hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
                            onClick={() => setSelectedDay(date)}
                          >
                            {entries.length}
                          </button>
                        )}
                      </div>
                      {createSlot && (
                        <button
                          type="button"
                          className="grid h-6 w-6 shrink-0 cursor-pointer place-items-center rounded-control border-0 bg-transparent p-0 text-primary-foreground opacity-0 transition-opacity hover:bg-primary focus-visible:bg-primary focus-visible:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus group-hover:bg-primary group-hover:opacity-100"
                          aria-label={t("createSlot", {
                            date: createSlot.date,
                            time: createSlot.time,
                          })}
                          onClick={() =>
                            onCreate(
                              nextCalendarSlot(
                                date,
                                buckets,
                                zone,
                                new Date(),
                              ) ?? createSlot,
                            )
                          }
                        >
                          <IconPlus size={14} aria-hidden />
                        </button>
                      )}
                    </div>
                    {visibleEntries.length > 0 && (
                      <div className="flex min-h-0 flex-1 flex-col gap-1.5 overflow-hidden">
                        {visibleEntries.map((item) => (
                          <CalendarEventCard
                            key={item.id}
                            item={item}
                            zone={zone}
                            onOpen={onOpen}
                          />
                        ))}
                        {hiddenCount > 0 && (
                          <button
                            type="button"
                            className="flex h-7 w-full shrink-0 cursor-pointer items-center justify-center rounded-control border border-solid border-border bg-muted/60 px-2 text-xs font-medium text-foreground transition-colors hover:border-primary/40 hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus"
                            onClick={() => setSelectedDay(date)}
                          >
                            {t("moreCount", { count: hiddenCount })}
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <OverlayPanel
        open={selectedDay !== null}
        onClose={() => setSelectedDay(null)}
        title={
          selectedDay
            ? t("daySummary", {
                date: selectedDay,
                count: selectedEntries.length,
              })
            : ""
        }
        size="md"
      >
        <div className="scrollbar-none flex max-h-[60vh] flex-col gap-2 overflow-y-auto overscroll-contain pr-1">
          {selectedEntries.map((item) => (
            <CalendarEventCard
              key={item.id}
              item={item}
              zone={zone}
              onOpen={(entry) => {
                setSelectedDay(null);
                onOpen(entry);
              }}
            />
          ))}
        </div>
      </OverlayPanel>
    </section>
  );
}
