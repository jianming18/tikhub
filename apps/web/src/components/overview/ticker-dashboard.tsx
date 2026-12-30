"use client";

import type { OverviewData, OverviewHour } from "@tikhub/shared";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { type ReactNode, useMemo } from "react";
import { cn } from "@/lib/cn";
import { useDisplayDates } from "@/lib/display-preferences";
import { formatMetric } from "@/lib/overview-format";
import type { WorkspaceError } from "@/lib/workspace-api";
import { TickerChart } from "./ticker-chart";
import { formatClock, formatHour } from "./ticker-time";
import { type TickerValues, useVirtualTicker } from "./use-virtual-ticker";

type Direction = "up" | "down" | "flat";

function directionOf(value: number | null): Direction {
  if (value === null || value === 0) return "flat";
  return value > 0 ? "up" : "down";
}

export function TickerDashboard({
  data,
  error,
  nextAt,
}: {
  data: OverviewData;
  error: WorkspaceError | null;
  nextAt: number | null;
}) {
  const t = useTranslations("Overview.ticker");
  const platformT = useTranslations("Overview.platform");
  const format = useFormatter();
  const locale = useLocale();
  const { zone } = useDisplayDates();
  const values = useMemo<TickerValues>(
    () => ({
      views: data.summary.views,
      tiktok: data.platforms.tiktok.views,
      youtube: data.platforms.youtube.views,
    }),
    [
      data.summary.views,
      data.platforms.tiktok.views,
      data.platforms.youtube.views,
    ],
  );
  const ticker = useVirtualTicker(values);
  const signed = (value: number | null) =>
    value === null
      ? "—"
      : value > 0
        ? `+${formatMetric(value, locale)}`
        : formatMetric(value, locale);
  const percent = (value: number | null) => {
    if (value === null) return "—";
    const formatted = format.number(Math.abs(value) / 100, "percent");
    return value > 0
      ? `+${formatted}`
      : value < 0
        ? `-${formatted}`
        : formatted;
  };
  const arrow = (value: number | null) =>
    value === null || value === 0 ? "" : value > 0 ? "↑" : "↓";
  const changeText = (hour: OverviewHour) => {
    if (hour.change.value === null) return "—";
    return hour.change.percent === null
      ? `${arrow(hour.change.value)} ${signed(hour.change.value)}`
      : `${arrow(hour.change.value)} ${percent(hour.change.percent)}`;
  };
  const changeDirection = (hour: OverviewHour) =>
    directionOf(hour.change.value);
  const currentNewDirection = directionOf(data.summary.newViews);
  const totalNewDirection = directionOf(data.summary.totalNewViews);
  const changeDirectionValue = directionOf(data.summary.change.value);
  const marqueeItem = (hour: OverviewHour, copy: boolean) => (
    <span
      key={`${copy ? "copy-" : ""}${hour.hour}`}
      className="whitespace-nowrap text-[12.5px] text-foreground"
      aria-hidden={copy ? true : undefined}
    >
      <span className="mr-1.5 text-muted-foreground">
        {formatHour(hour.hour, zone)}
      </span>
      {t("marqueeTotal", { value: signed(hour.newViews) })}{" "}
      <span
        className={cn(
          changeDirection(hour) === "up" && "font-semibold text-positive",
          changeDirection(hour) === "down" && "font-semibold text-negative",
        )}
      >
        {changeText(hour)}
      </span>
      <span className="ml-1.5 text-muted-foreground">
        {t("marqueeSplit", {
          tiktok: signed(hour.platforms.tiktok.newViews),
          youtube: signed(hour.platforms.youtube.newViews),
        })}
      </span>
    </span>
  );

  return (
    <section
      className="relative flex min-h-0 min-w-0 flex-1 flex-col gap-3.5 rounded-panel border border-solid border-border bg-panel px-7 pb-[18px] pt-[22px] shadow-panel"
      aria-label={t("regionLabel")}
    >
      <div className="flex items-end justify-between gap-8">
        <div className="min-w-0">
          <p className="m-0 text-xs text-muted-foreground">{t("eyebrow")}</p>
          <h1 className="m-0 mt-0.5 text-[62px] font-[750] leading-[1.05] tracking-[-0.02em]">
            <TickerValue
              real={data.summary.views}
              display={ticker.display("views")}
              flash={ticker.flash("views")}
              locale={locale}
              testId="total-views"
            />
          </h1>
          <div className="mt-3 flex flex-wrap items-center gap-2.5">
            <Badge label={t("currentNew")} direction={currentNewDirection}>
              {arrow(data.summary.newViews)} {signed(data.summary.newViews)}
            </Badge>
            <Badge
              label={t("changeFromPrevious")}
              direction={changeDirectionValue}
            >
              {data.summary.change.value === null
                ? "—"
                : `${arrow(data.summary.change.value)} ${signed(data.summary.change.value)}${data.summary.change.percent === null ? "" : ` (${percent(data.summary.change.percent)})`}`}
            </Badge>
            <Badge label={t("totalNew24h")} direction={totalNewDirection}>
              {arrow(data.summary.totalNewViews)}{" "}
              {signed(data.summary.totalNewViews)}
            </Badge>
          </div>
          <div className="mt-2.5 flex flex-wrap gap-4 text-xs text-muted-foreground">
            <span>
              {data.summary.updatedAt
                ? t("updatedAt", {
                    time: formatClock(data.summary.updatedAt, zone),
                  })
                : t("noUpdate")}
            </span>
            {error ? (
              <span className="text-negative" role="status">
                {t("updateFailed")}
              </span>
            ) : nextAt ? (
              <span>
                {t("nextUpdate", {
                  time: formatHour(nextAt, zone),
                })}
              </span>
            ) : null}
            <span>{t("timezone", { zone })}</span>
          </div>
        </div>
        <fieldset
          className="m-0 flex min-w-[340px] flex-col gap-2.5 border-0 p-0"
          aria-label={t("platforms")}
        >
          {(["tiktok", "youtube"] as const).map((platform) => (
            <div
              key={platform}
              className="flex items-center justify-between gap-4 rounded-xl border border-solid border-border/45 bg-canvas/55 px-3.5 py-[9px]"
            >
              <div className="flex items-center gap-2 text-[13px] font-semibold">
                <span
                  className={cn(
                    "size-2 rounded-full",
                    platform === "tiktok" ? "bg-chart-3" : "bg-chart-1",
                  )}
                />
                {platformT(platform)}
              </div>
              <div className="text-right">
                <div className="text-lg font-bold">
                  <TickerValue
                    real={data.platforms[platform].views}
                    display={ticker.display(platform)}
                    flash={ticker.flash(platform)}
                    locale={locale}
                    testId={`platform-${platform}-views`}
                  />
                </div>
                <div className="text-xs text-muted-foreground">
                  {t("platformNew24h", {
                    value: signed(data.platforms[platform].totalNewViews),
                  })}
                </div>
              </div>
            </div>
          ))}
        </fieldset>
      </div>
      <section
        className="ticker-marquee relative overflow-hidden border-y border-solid border-border bg-canvas/40 py-2"
        aria-label={t("marqueeLabel")}
      >
        <div className="ticker-marquee-track flex w-max gap-7">
          {data.hours.map((hour) => marqueeItem(hour, false))}
          {data.hours.map((hour) => marqueeItem(hour, true))}
        </div>
      </section>
      <TickerChart hours={data.hours} zone={zone} />
    </section>
  );
}

function Badge({
  label,
  direction,
  children,
}: {
  label: string;
  direction: Direction;
  children: ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[13px] font-semibold",
        direction === "up" && "bg-positive-muted text-positive",
        direction === "down" && "bg-negative-muted text-negative",
        direction === "flat" && "bg-muted text-muted-foreground",
      )}
    >
      <span className="font-medium opacity-80">{label}</span>
      <span>{children}</span>
    </span>
  );
}

function TickerValue({
  real,
  display,
  flash,
  locale,
  testId,
}: {
  real: number | null;
  display: number | null;
  flash: "up" | "down" | null;
  locale: string;
  testId: string;
}) {
  const realText = formatMetric(real, locale);
  return (
    <span className="group inline-flex items-baseline" title={realText}>
      <span
        aria-hidden="true"
        data-testid={testId}
        data-real={real ?? ""}
        className={cn(
          "group-hover:hidden",
          flash === "up" && "ticker-flash-up",
          flash === "down" && "ticker-flash-down",
        )}
      >
        {formatMetric(display, locale)}
      </span>
      <span aria-hidden="true" className="hidden group-hover:inline">
        {realText}
      </span>
      <span className="sr-only">{realText}</span>
    </span>
  );
}
