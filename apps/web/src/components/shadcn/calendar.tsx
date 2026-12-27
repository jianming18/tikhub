"use client";

import {
  IconChevronDown,
  IconChevronLeft,
  IconChevronRight,
} from "@tabler/icons-react";
import type { ComponentProps } from "react";
import { DayPicker } from "react-day-picker";
import { zhCN } from "react-day-picker/locale";
import { cn } from "@/lib/cn";

export type CalendarProps = ComponentProps<typeof DayPicker>;

function CalendarChevron({
  orientation = "right",
  className,
}: {
  orientation?: "left" | "right" | "up" | "down";
  className?: string;
}) {
  if (orientation === "left") {
    return <IconChevronLeft size={16} className={className} />;
  }
  if (orientation === "down") {
    return <IconChevronDown size={14} className={className} />;
  }
  return <IconChevronRight size={16} className={className} />;
}

export function Calendar({
  className,
  classNames,
  showOutsideDays = true,
  locale = zhCN,
  ...props
}: CalendarProps) {
  return (
    <DayPicker
      showOutsideDays={showOutsideDays}
      locale={locale}
      className={cn("select-none text-sm", className)}
      classNames={{
        months: "relative flex flex-col gap-3 sm:flex-row sm:gap-4",
        month: "flex flex-col gap-3",
        month_caption: "flex h-8 items-center justify-center px-8",
        caption_label: "text-sm font-semibold tabular-nums",
        nav: "absolute inset-x-0 top-0 flex h-8 items-center justify-between",
        button_previous:
          "inline-flex size-7 cursor-pointer items-center justify-center rounded-control border border-solid border-border bg-panel text-foreground hover:bg-muted disabled:opacity-40",
        button_next:
          "inline-flex size-7 cursor-pointer items-center justify-center rounded-control border border-solid border-border bg-panel text-foreground hover:bg-muted disabled:opacity-40",
        month_grid: "w-full border-collapse",
        weekdays: "flex",
        weekday:
          "w-8 pb-1 text-center text-xs font-medium text-muted-foreground",
        week: "mt-1 flex w-full",
        day: "relative size-8 p-0 text-center text-sm",
        day_button:
          "inline-flex size-8 cursor-pointer items-center justify-center rounded-control text-sm tabular-nums hover:bg-muted focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-focus disabled:pointer-events-none disabled:opacity-40",
        range_start:
          "rounded-l-control bg-selected [&>button]:rounded-control [&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary",
        range_end:
          "rounded-r-control bg-selected [&>button]:rounded-control [&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary",
        range_middle:
          "bg-selected [&>button]:!rounded-none [&>button]:!bg-transparent [&>button]:!text-foreground [&>button]:hover:!bg-muted",
        selected:
          "[&>button]:bg-primary [&>button]:text-primary-foreground [&>button]:hover:bg-primary",
        today:
          "[&>button]:border [&>button]:border-solid [&>button]:border-border [&>button]:font-semibold",
        outside: "[&>button]:text-muted-foreground [&>button]:opacity-50",
        disabled: "[&>button]:opacity-40",
        hidden: "invisible",
        ...classNames,
      }}
      components={{
        Chevron: CalendarChevron,
      }}
      {...props}
    />
  );
}
