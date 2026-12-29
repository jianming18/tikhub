"use client";

import { calendarDate } from "@tikhub/shared";
import { format } from "date-fns";
import { useTranslations } from "next-intl";
import { useId } from "react";
import { Calendar } from "@/components/shadcn/calendar";
import {
  DatePickerField,
  parseDateOnly,
  TimeSelect,
} from "@/components/shadcn/date-time-picker";
import { Label } from "@/components/shadcn/label";
import type { ScheduleValue } from "./schedule-value";

function formatZoneLabel(zone: string, date?: Date): string {
  if (zone === "UTC") return "UTC";
  try {
    const part = new Intl.DateTimeFormat("en", {
      timeZone: zone,
      timeZoneName: "shortOffset",
    })
      .formatToParts(date ?? new Date())
      .find((item) => item.type === "timeZoneName")?.value;
    if (!part || part === "GMT" || part === "UTC") return zone;
    return `${part.replace(/^GMT/, "UTC")} · ${zone}`;
  } catch {
    return zone;
  }
}

export function ScheduleField({
  inline = false,
  value,
  onChange,
  invalid,
  disabled,
  timeZone,
  resolvedInstant,
}: {
  inline?: boolean;
  value: ScheduleValue;
  onChange: (value: ScheduleValue) => void;
  invalid?: boolean;
  disabled?: boolean;
  timeZone?: string;
  resolvedInstant?: Date;
}) {
  const t = useTranslations("Publish");
  const calendar = useTranslations("PublishCalendar");
  const hourId = useId();
  const selected = parseDateOnly(value.date);
  const today = timeZone
    ? parseDateOnly(calendarDate(new Date(), timeZone))
    : (() => {
        const now = new Date();
        return new Date(now.getFullYear(), now.getMonth(), now.getDate());
      })();
  const dateLabel = timeZone ? calendar("localDate") : t("scheduleDate");
  const timeLabel = timeZone
    ? t("scheduleTimeWithZone", {
        zone: formatZoneLabel(timeZone, resolvedInstant ?? selected),
      })
    : t("scheduleTime");
  if (inline) {
    return (
      <div className="flex min-w-0 flex-col gap-3">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          disabled={disabled ? true : today ? { before: today } : undefined}
          className="w-full"
          classNames={{
            months: "relative flex w-full flex-col",
            month: "flex w-full flex-col gap-3",
            month_grid: "w-full border-collapse",
            weekdays: "grid grid-cols-7",
            weekday:
              "pb-1 text-center text-xs font-medium text-muted-foreground",
            week: "mt-1 grid w-full grid-cols-7",
            day: "relative flex items-center justify-center p-0 text-center text-sm",
            day_button:
              "inline-flex size-9 cursor-pointer items-center justify-center rounded-control text-sm tabular-nums hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus disabled:pointer-events-none disabled:opacity-40",
          }}
          onSelect={(day) =>
            onChange({
              ...value,
              date: day ? format(day, "yyyy-MM-dd") : "",
            })
          }
        />
        {invalid && (
          <div role="alert" className="text-xs font-semibold wrap-anywhere">
            {t("scheduleError")}
          </div>
        )}
        <div className="flex min-w-0 items-center justify-between gap-3 border-t border-solid border-border pt-3">
          <Label
            htmlFor={hourId}
            className="shrink-0 text-sm font-medium text-foreground"
          >
            {timeLabel}
          </Label>
          <TimeSelect
            id={hourId}
            value={value.time}
            disabled={disabled}
            hourLabel={t("scheduleHour")}
            minuteLabel={t("scheduleMinute")}
            onChange={(time) => onChange({ ...value, time })}
          />
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-wrap items-end gap-3">
      <div className="min-w-[11rem] flex-1">
        <DatePickerField
          label={dateLabel}
          disabled={disabled}
          minDate={today}
          value={value.date}
          onChange={(date) => onChange({ ...value, date })}
          placeholder={t("schedulePlaceholder")}
          error={invalid ? t("scheduleError") : undefined}
        />
      </div>
      <div className="grid min-w-[11rem] flex-1 gap-1">
        <Label htmlFor={hourId}>{timeLabel}</Label>
        <TimeSelect
          id={hourId}
          value={value.time}
          disabled={disabled}
          hourLabel={t("scheduleHour")}
          minuteLabel={t("scheduleMinute")}
          className="w-full min-w-0"
          triggerClassName="min-w-16 flex-1"
          onChange={(time) => onChange({ ...value, time })}
        />
      </div>
    </div>
  );
}
