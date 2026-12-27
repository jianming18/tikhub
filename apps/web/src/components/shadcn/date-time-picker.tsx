"use client";

import { IconCalendar } from "@tabler/icons-react";
import {
  calendarClock,
  calendarDate,
  resolveCalendarTime,
  utcDaySchema,
} from "@tikhub/shared";
import { format, parse } from "date-fns";
import { type ReactNode, useId, useRef, useState } from "react";
import type { DateRange } from "react-day-picker";
import { cn } from "@/lib/cn";
import { useDisplayDates } from "@/lib/display-preferences";
import { Button } from "./button";
import { Calendar } from "./calendar";
import { Label } from "./label";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "./select";
import { FieldClearButton } from "./workspace-fields";

const HOURS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MINUTES = Array.from({ length: 60 }, (_, i) =>
  String(i).padStart(2, "0"),
);

function parseTimeParts(value: string): [string, string] {
  const [rawHour = "", rawMinute = ""] = value.split(":");
  const hour = HOURS.includes(rawHour) ? rawHour : "";
  const minute = MINUTES.includes(rawMinute) ? rawMinute : "";
  return [hour, minute];
}

export function TimeSelect({
  id,
  value,
  onChange,
  disabled,
  hourLabel = "小时",
  minuteLabel = "分钟",
  className,
  triggerClassName,
}: {
  id?: string;
  value: string;
  onChange: (value: string) => void;
  disabled?: boolean;
  hourLabel?: string;
  minuteLabel?: string;
  className?: string;
  triggerClassName?: string;
}) {
  const [hour, minute] = parseTimeParts(value);
  return (
    <div className={cn("flex shrink-0 items-center gap-1.5", className)}>
      <Select
        value={hour}
        disabled={disabled}
        onValueChange={(nextHour) => onChange(`${nextHour}:${minute || "00"}`)}
      >
        <SelectTrigger
          id={id}
          aria-label={hourLabel}
          className={cn("w-16 px-2.5 tabular-nums", triggerClassName)}
        >
          <SelectValue placeholder="--" />
        </SelectTrigger>
        <SelectContent className="max-h-60">
          {HOURS.map((item) => (
            <SelectItem key={item} value={item} className="tabular-nums">
              {item}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <span
        className="text-sm font-medium text-muted-foreground"
        aria-hidden="true"
      >
        :
      </span>
      <Select
        value={minute}
        disabled={disabled}
        onValueChange={(nextMinute) =>
          onChange(`${hour || "00"}:${nextMinute}`)
        }
      >
        <SelectTrigger
          aria-label={minuteLabel}
          className={cn("w-16 px-2.5 tabular-nums", triggerClassName)}
        >
          <SelectValue placeholder="--" />
        </SelectTrigger>
        <SelectContent className="max-h-60">
          {MINUTES.map((item) => (
            <SelectItem key={item} value={item} className="tabular-nums">
              {item}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

export function parseDateOnly(
  value: string | null | undefined,
): Date | undefined {
  if (!value || !utcDaySchema.safeParse(value).success) return undefined;
  const date = parse(value, "yyyy-MM-dd", new Date());
  return Number.isFinite(date.valueOf()) ? date : undefined;
}

function parseZoneParts(
  value: string | null | undefined,
  timeZone: string,
): {
  day?: Date;
  time: string;
  display: string;
} {
  if (!value) return { time: "00:00", display: "" };
  const date = new Date(value);
  if (!Number.isFinite(date.valueOf()))
    return { time: "00:00", display: value };
  const dateStr = calendarDate(date, timeZone);
  const time = calendarClock(date, timeZone);
  return {
    day: parseDateOnly(dateStr),
    time,
    display: `${dateStr} ${time}`,
  };
}

function resolveZoneIso(day: Date, time: string, zone: string): string | null {
  const dateStr = format(day, "yyyy-MM-dd");
  const resolved = resolveCalendarTime(dateStr, time, zone);
  return resolved.kind === "valid" ? resolved.instant.toISOString() : null;
}

function PickerFrame({
  id,
  label,
  error,
  ariaLabel,
  displayValue,
  placeholder,
  disabled,
  clearLabel,
  onClear,
  open,
  onOpenChange,
  children,
}: {
  id: string;
  label?: ReactNode;
  error?: ReactNode;
  ariaLabel?: string;
  displayValue: string;
  placeholder: string;
  disabled?: boolean;
  clearLabel: string;
  onClear: () => void;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  children: ReactNode;
}) {
  const hasValue = Boolean(displayValue);
  const triggerRef = useRef<HTMLButtonElement>(null);
  return (
    <div
      data-error={!!error || undefined}
      data-editor-field=""
      className="grid min-w-0 gap-1"
    >
      {label && <Label htmlFor={id}>{label}</Label>}
      <div className="relative min-w-0">
        <Popover open={open} onOpenChange={onOpenChange}>
          <PopoverTrigger asChild>
            <button
              ref={triggerRef}
              id={id}
              type="button"
              disabled={disabled}
              aria-label={ariaLabel}
              aria-invalid={!!error}
              aria-describedby={error ? `${id}-info` : undefined}
              className={cn(
                "flex h-9 w-full min-w-0 cursor-pointer items-center gap-2 rounded-control border border-solid border-border bg-panel px-3 pr-9 text-left text-sm tabular-nums hover:border-hover focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus disabled:cursor-not-allowed disabled:opacity-50",
                error && "border-foreground",
              )}
            >
              <IconCalendar
                size={15}
                className="shrink-0 text-muted-foreground"
                aria-hidden="true"
              />
              <span
                className={cn(
                  "min-w-0 flex-1 truncate",
                  !hasValue && "text-muted-foreground",
                )}
              >
                {hasValue ? displayValue : placeholder}
              </span>
            </button>
          </PopoverTrigger>
          <PopoverContent>{children}</PopoverContent>
        </Popover>
        {hasValue && !disabled && (
          <FieldClearButton
            label={clearLabel}
            onClear={onClear}
            focusRef={triggerRef}
          />
        )}
      </div>
      {error && (
        <div
          id={`${id}-info`}
          role="alert"
          className="text-xs font-semibold wrap-anywhere"
        >
          {error}
        </div>
      )}
    </div>
  );
}

export function DatePickerField({
  label,
  error,
  ariaLabel,
  placeholder = "选择日期",
  clearLabel = "清空",
  disabled,
  minDate,
  value,
  onChange,
}: {
  label?: ReactNode;
  error?: ReactNode;
  ariaLabel?: string;
  placeholder?: string;
  clearLabel?: string;
  disabled?: boolean;
  minDate?: Date;
  value: string | null | undefined;
  onChange: (value: string | null) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const selected = parseDateOnly(value);

  return (
    <PickerFrame
      id={id}
      label={label}
      error={error}
      ariaLabel={ariaLabel}
      displayValue={selected ? format(selected, "yyyy-MM-dd") : ""}
      placeholder={placeholder}
      disabled={disabled}
      clearLabel={clearLabel}
      onClear={() => onChange(null)}
      open={open}
      onOpenChange={setOpen}
    >
      <Calendar
        mode="single"
        selected={selected}
        defaultMonth={selected}
        disabled={minDate ? { before: minDate } : undefined}
        onSelect={(day) => {
          onChange(day ? format(day, "yyyy-MM-dd") : null);
          if (day) setOpen(false);
        }}
      />
    </PickerFrame>
  );
}

export function DateRangePickerField({
  label,
  error,
  ariaLabel,
  placeholder = "",
  clearLabel = "清空",
  disabled,
  value,
  onChange,
}: {
  label?: ReactNode;
  error?: ReactNode;
  ariaLabel?: string;
  placeholder?: string;
  clearLabel?: string;
  disabled?: boolean;
  value: [string | null, string | null];
  onChange: (value: [string | null, string | null]) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const selected: DateRange | undefined =
    value[0] || value[1]
      ? { from: parseDateOnly(value[0]), to: parseDateOnly(value[1]) }
      : undefined;
  const display =
    value[0] && value[1]
      ? `${value[0]} – ${value[1]}`
      : (value[0] ?? value[1] ?? "");

  return (
    <PickerFrame
      id={id}
      label={label}
      error={error}
      ariaLabel={ariaLabel}
      displayValue={display}
      placeholder={placeholder}
      disabled={disabled}
      clearLabel={clearLabel}
      onClear={() => onChange([null, null])}
      open={open}
      onOpenChange={setOpen}
    >
      <Calendar
        mode="range"
        selected={selected}
        defaultMonth={selected?.from}
        numberOfMonths={2}
        onSelect={(range) => {
          onChange([
            range?.from ? format(range.from, "yyyy-MM-dd") : null,
            range?.to ? format(range.to, "yyyy-MM-dd") : null,
          ]);
        }}
      />
    </PickerFrame>
  );
}

export interface DateTimePickerLabels {
  placeholder: string;
  timeLabel: string;
  presetNow: string;
  presetPlus1h: string;
  presetPlus24h: string;
  clear: string;
}

export function DateTimePickerField({
  label,
  error,
  disabled,
  value,
  onChange,
  labels,
}: {
  label?: ReactNode;
  error?: ReactNode;
  disabled?: boolean;
  value: string | null | undefined;
  onChange: (value: string | null) => void;
  labels: DateTimePickerLabels;
}) {
  const id = useId();
  const timeId = useId();
  const [open, setOpen] = useState(false);
  const { zone } = useDisplayDates();
  const { day: selected, time, display } = parseZoneParts(value, zone);

  function applyOffsetMinutes(offsetMinutes: number) {
    const target = new Date(Date.now() + offsetMinutes * 60_000);
    target.setSeconds(0, 0);
    onChange(target.toISOString());
    setOpen(false);
  }

  return (
    <PickerFrame
      id={id}
      label={label}
      error={error}
      displayValue={display}
      placeholder={labels.placeholder}
      disabled={disabled}
      clearLabel={labels.clear}
      onClear={() => onChange(null)}
      open={open}
      onOpenChange={setOpen}
    >
      <div className="flex flex-col gap-3">
        <Calendar
          mode="single"
          selected={selected}
          defaultMonth={selected}
          onSelect={(day) => {
            if (!day) {
              onChange(null);
              return;
            }
            const next = resolveZoneIso(day, time, zone);
            if (next) onChange(next);
          }}
        />
        <div className="flex items-center justify-between gap-2 border-t border-solid border-border pt-2.5">
          <Label
            htmlFor={timeId}
            className="shrink-0 text-xs font-medium text-muted-foreground"
          >
            {labels.timeLabel}
          </Label>
          <TimeSelect
            id={timeId}
            value={time}
            disabled={disabled}
            triggerClassName="h-8"
            onChange={(nextTime) => {
              const now = new Date();
              const baseDay =
                selected ??
                new Date(now.getFullYear(), now.getMonth(), now.getDate());
              const next = resolveZoneIso(baseDay, nextTime, zone);
              if (next) onChange(next);
            }}
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5 border-t border-solid border-border pt-2.5">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => applyOffsetMinutes(0)}
          >
            {labels.presetNow}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => applyOffsetMinutes(60)}
          >
            {labels.presetPlus1h}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => applyOffsetMinutes(24 * 60)}
          >
            {labels.presetPlus24h}
          </Button>
          {value && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="ml-auto"
              onClick={() => {
                onChange(null);
                setOpen(false);
              }}
            >
              {labels.clear}
            </Button>
          )}
        </div>
      </div>
    </PickerFrame>
  );
}
