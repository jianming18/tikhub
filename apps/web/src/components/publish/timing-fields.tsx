"use client";

import { resolveCalendarTime } from "@tikhub/shared";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { RadioGroup, RadioOption } from "@/components/shadcn/editor-fields";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
} from "@/components/shadcn/popover";
import { useDisplayDates } from "@/lib/display-preferences";
import type { Timing } from "./publish-editor-model";
import { ScheduleField } from "./publish-fields";

export function TimingFields({
  compact = false,
  value,
  onChange,
}: {
  compact?: boolean;
  value: Timing;
  onChange: (value: Timing) => void;
}) {
  const t = useTranslations("Publish");
  const [opened, setOpened] = useState(false);
  const anchorRef = useRef<HTMLDivElement>(null);
  const calendar = useTranslations("PublishCalendar");
  const { zone: displayZone } = useDisplayDates();
  const zone = value.timeZone ?? displayZone;
  const time =
    value.timing === "scheduled" && zone
      ? resolveCalendarTime(value.date.date, value.date.time, zone)
      : undefined;
  const scheduledSummary =
    compact &&
    value.timing === "scheduled" &&
    value.date.date &&
    value.date.time
      ? `${value.date.date} ${value.date.time}`
      : undefined;
  const controls = (
    <RadioGroup
      label={compact ? undefined : t("timing")}
      aria-label={compact ? t("scheduleStep") : undefined}
      value={value.timing}
      onChange={(timing) => {
        if (compact) setOpened(timing === "scheduled");
        if (timing === "now" || timing === "scheduled")
          onChange({
            ...value,
            timing,
            timeZone:
              timing === "scheduled"
                ? (value.timeZone ?? displayZone)
                : value.timeZone,
            original: undefined,
          });
      }}
    >
      <div
        className={
          compact
            ? "flex min-w-0 items-center flex-wrap gap-6"
            : "flex min-w-0 items-center flex-wrap gap-4 mt-2"
        }
      >
        <RadioOption
          value="now"
          label={t("now")}
          indicator={compact ? "check" : "dot"}
        />
        <RadioOption
          value="scheduled"
          indicator={compact ? "check" : "dot"}
          label={
            compact ? (
              <span className="inline-block w-[9rem] tabular-nums">
                {scheduledSummary ?? t("scheduleChoice")}
              </span>
            ) : (
              t("scheduled")
            )
          }
          onClick={() => {
            if (compact && value.timing === "scheduled") setOpened(true);
          }}
        />
      </div>
    </RadioGroup>
  );
  const fields = (
    <div className="flex min-w-0 flex-col gap-2">
      {value.timing === "scheduled" && (
        <ScheduleField
          inline={compact}
          value={value.date}
          timeZone={zone}
          resolvedInstant={time?.kind === "valid" ? time.instant : undefined}
          onChange={(date) =>
            onChange({ ...value, date, timeZone: zone, original: undefined })
          }
        />
      )}
      {!compact && zone && value.timing === "scheduled" && (
        <div className="m-0 text-xs text-muted-foreground">
          {calendar("displayZone", { zone })}
        </div>
      )}
      {(time?.kind === "gap" || time?.kind === "overlap") && (
        <div className="text-sm text-destructive" role="alert">
          {calendar(time.kind === "gap" ? "dstGap" : "dstOverlap")}
        </div>
      )}
    </div>
  );
  if (!compact)
    return (
      <div className="flex min-w-0 flex-col gap-2">
        {controls}
        {value.timing === "scheduled" && fields}
      </div>
    );
  return (
    <Popover
      open={opened && value.timing === "scheduled"}
      onOpenChange={setOpened}
    >
      <PopoverAnchor asChild>
        <div ref={anchorRef} className="flex min-w-0 items-center">
          {controls}
        </div>
      </PopoverAnchor>
      <PopoverContent
        side="top"
        align="start"
        sideOffset={8}
        collisionPadding={12}
        className="scrollbar-none w-auto min-w-[320px] max-h-[var(--radix-popover-content-available-height)] overflow-y-auto overscroll-contain p-4"
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          anchorRef.current
            ?.querySelector<HTMLElement>(
              'button[role="radio"][data-state="checked"], input[type="radio"]:checked',
            )
            ?.focus();
        }}
      >
        {fields}
      </PopoverContent>
    </Popover>
  );
}
