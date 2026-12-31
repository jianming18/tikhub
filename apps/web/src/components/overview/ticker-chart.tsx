"use client";

import type { OverviewData } from "@tikhub/shared";
import type {
  IChartApi,
  ISeriesApi,
  MouseEventParams,
  Time,
} from "lightweight-charts";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatMetric } from "@/lib/overview-format";
import {
  axisTickLabel,
  chartColors,
  minuteIndexByTime,
  priceSeriesData,
  volumeSeriesData,
} from "./ticker-chart-data";
import { formatHour } from "./ticker-time";

type Hover = { index: number; x: number; y: number };

export function TickerChart({
  day,
  minutes,
  zone,
}: {
  day: OverviewData["day"];
  minutes: OverviewData["minutes"];
  zone: string;
}) {
  const t = useTranslations("Overview.ticker");
  const format = useFormatter();
  const locale = useLocale();
  const priceRef = useRef<HTMLDivElement>(null);
  const volumeRef = useRef<HTMLDivElement>(null);
  const formatRef = useRef(format);
  formatRef.current = format;
  const [hover, setHover] = useState<Hover | null>(null);
  const indexByTime = useMemo(
    () => minuteIndexByTime(day.date, minutes.length),
    [day.date, minutes.length],
  );

  useEffect(() => {
    let disposed = false;
    let priceChart: IChartApi | undefined;
    let volumeChart: IChartApi | undefined;
    let unsubscribePrice: (() => void) | undefined;
    let unsubscribeVolume: (() => void) | undefined;
    const formatPercent = (value: number) => {
      const formatted = formatRef.current.number(
        Math.abs(value) / 100,
        "percent",
      );
      return value > 0
        ? `+${formatted}`
        : value < 0
          ? `-${formatted}`
          : formatted;
    };
    (async () => {
      const lw = await import("lightweight-charts");
      if (disposed || !priceRef.current || !volumeRef.current) return;
      const common = {
        autoSize: true,
        handleScroll: false,
        handleScale: false,
        layout: {
          background: { color: "transparent" },
          textColor: chartColors.muted,
          fontSize: 11,
          fontFamily: 'system-ui, "Noto Sans SC", sans-serif',
          attributionLogo: false,
        },
        grid: {
          vertLines: { visible: false },
          horzLines: { visible: false },
        },
        crosshair: {
          mode: lw.CrosshairMode.Normal,
          vertLine: {
            color: chartColors.border,
            width: 1 as const,
            style: lw.LineStyle.Dashed,
            labelBackgroundColor: chartColors.foreground,
          },
          horzLine: {
            color: chartColors.border,
            width: 1 as const,
            style: lw.LineStyle.Dashed,
            labelBackgroundColor: chartColors.foreground,
          },
        },
        rightPriceScale: {
          borderVisible: false,
          scaleMargins: { top: 0.12, bottom: 0.08 },
        },
        timeScale: {
          borderVisible: false,
          timeVisible: true,
          secondsVisible: false,
          tickMarkMaxCharacterLength: 6,
          lockVisibleTimeRangeOnResize: true,
          tickMarkFormatter: (time: Time) => axisTickLabel(time, day.date),
        },
        localization: {
          locale: "zh-CN",
          timeFormatter: (time: Time) => axisTickLabel(time, day.date),
        },
      };
      priceChart = lw.createChart(priceRef.current, common);
      volumeChart = lw.createChart(volumeRef.current, {
        ...common,
        rightPriceScale: {
          borderVisible: false,
          scaleMargins: { top: 0.14, bottom: 0.04 },
        },
      });
      const priceSeries = priceChart.addSeries(lw.BaselineSeries, {
        baseValue: { type: "price", price: 0 },
        topLineColor: chartColors.positive,
        topFillColor1: chartColors.positiveFillTop,
        topFillColor2: chartColors.positiveFillBottom,
        bottomLineColor: chartColors.negative,
        bottomFillColor1: chartColors.negativeFillTop,
        bottomFillColor2: chartColors.negativeFillBottom,
        lineWidth: 2,
        priceLineVisible: false,
        lastValueVisible: true,
        crosshairMarkerVisible: true,
        priceFormat: {
          type: "custom",
          minMove: 0.01,
          formatter: (value: number) => formatPercent(Number(value)),
        },
      });
      priceSeries.setData(
        priceSeriesData(minutes, day.date) as Parameters<
          typeof priceSeries.setData
        >[0],
      );
      const volumeSeries = volumeChart.addSeries(lw.HistogramSeries, {
        priceLineVisible: false,
        lastValueVisible: false,
        priceFormat: {
          type: "custom",
          minMove: 1,
          formatter: (value: number) =>
            formatMetric(Math.round(Number(value)), locale, true),
        },
      });
      volumeSeries.setData(
        volumeSeriesData(minutes, day.date) as Parameters<
          typeof volumeSeries.setData
        >[0],
      );
      const range = { from: -0.5, to: minutes.length - 0.5 };
      priceChart.timeScale().setVisibleLogicalRange(range);
      volumeChart.timeScale().setVisibleLogicalRange(range);
      let syncing = false;
      const handleMove =
        (source: "price" | "volume") => (param: MouseEventParams<Time>) => {
          if (param.time === undefined || !param.point) {
            setHover(null);
            if (!syncing) {
              syncing = true;
              if (source === "price") volumeChart?.clearCrosshairPosition();
              else priceChart?.clearCrosshairPosition();
              syncing = false;
            }
            return;
          }
          const index = indexByTime.get(Number(param.time));
          const minute = index === undefined ? undefined : minutes[index];
          if (!minute || minute.views === null) {
            setHover(null);
            return;
          }
          setHover({
            index: index as number,
            x: param.point.x,
            y: param.point.y,
          });
          if (!syncing) {
            syncing = true;
            if (source === "price")
              volumeChart?.setCrosshairPosition(
                0,
                param.time,
                volumeSeries as ISeriesApi<"Histogram", Time>,
              );
            else
              priceChart?.setCrosshairPosition(
                0,
                param.time,
                priceSeries as ISeriesApi<"Baseline", Time>,
              );
            syncing = false;
          }
        };
      const priceHandler = handleMove("price");
      const volumeHandler = handleMove("volume");
      priceChart.subscribeCrosshairMove(priceHandler);
      volumeChart.subscribeCrosshairMove(volumeHandler);
      unsubscribePrice = () =>
        priceChart?.unsubscribeCrosshairMove(priceHandler);
      unsubscribeVolume = () =>
        volumeChart?.unsubscribeCrosshairMove(volumeHandler);
    })();
    return () => {
      disposed = true;
      unsubscribePrice?.();
      unsubscribeVolume?.();
      priceChart?.remove();
      volumeChart?.remove();
      priceChart = undefined;
      volumeChart = undefined;
    };
  }, [day.date, indexByTime, locale, minutes]);

  const formatPercent = (value: number | null) => {
    if (value === null) return "—";
    const formatted = format.number(Math.abs(value) / 100, "percent");
    return value > 0
      ? `+${formatted}`
      : value < 0
        ? `-${formatted}`
        : formatted;
  };
  const signed = (value: number | null) =>
    value === null
      ? "—"
      : value > 0
        ? `+${formatMetric(value, locale)}`
        : formatMetric(value, locale);
  const hovered = hover ? minutes[hover.index] : null;

  return (
    <section
      className="relative flex min-h-0 flex-1 flex-col gap-2.5"
      aria-label={t("chartLabel")}
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <h2 className="m-0 text-sm font-[650]">{t("priceTitle")}</h2>
          <span
            className="rounded-full bg-muted px-2 py-0.5 text-[11px] text-muted-foreground"
            data-testid="estimate-label"
          >
            {t("estimateLabel")}
          </span>
        </div>
        <div className="flex items-center gap-3.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1.5">
            <i className="inline-block size-2.5 rounded-[3px] bg-positive" />
            {t("legendUp")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <i className="inline-block size-2.5 rounded-[3px] bg-negative" />
            {t("legendDown")}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <i className="inline-block size-2.5 rounded-[3px] border border-dashed border-muted-foreground" />
            {t("legendZero")}
          </span>
        </div>
      </div>
      <div
        ref={priceRef}
        className="min-h-0 w-full flex-[1.35]"
        data-testid="price-chart"
      />
      <h2 className="m-0 text-sm font-[650]">{t("volumeTitle")}</h2>
      <div
        ref={volumeRef}
        className="min-h-0 w-full flex-[0.9]"
        data-testid="volume-chart"
      />
      {hovered && hover && (
        <div
          className="pointer-events-none absolute z-20 w-[240px] rounded-xl border border-solid border-panel-border-strong bg-panel-overlay shadow-overlay px-3 py-2.5 text-xs leading-[1.75]"
          role="tooltip"
          style={{
            left: hover.x > 400 ? hover.x - 12 : hover.x + 12,
            top: Math.max(8, hover.y - 48),
            transform: hover.x > 400 ? "translateX(-100%)" : undefined,
          }}
        >
          <div className="mb-1 font-[650]">
            {t("tooltipTitle", {
              time: formatHour(hovered.time, zone),
              zone,
            })}
          </div>
          <TooltipRow
            label={t("tooltipTotal")}
            value={formatMetric(hovered.views, locale)}
          />
          <TooltipRow
            label={t("tooltipNew")}
            value={signed(hovered.newViews)}
            tone={
              hovered.newViews === null || hovered.newViews === 0
                ? undefined
                : hovered.newViews > 0
                  ? "up"
                  : "down"
            }
          />
          <TooltipRow
            label={t("tooltipChange")}
            value={formatPercent(hovered.changePercent)}
            tone={
              hovered.newViews === null || hovered.newViews === 0
                ? undefined
                : hovered.newViews > 0
                  ? "up"
                  : "down"
            }
          />
        </div>
      )}
    </section>
  );
}

function TooltipRow({
  label,
  value,
  tone,
}: {
  label: string;
  value: string;
  tone?: "up" | "down";
}) {
  return (
    <div className="flex justify-between gap-[18px]">
      <span className="text-muted-foreground">{label}</span>
      <span
        className={
          tone === "up"
            ? "font-semibold text-positive"
            : tone === "down"
              ? "font-semibold text-negative"
              : undefined
        }
      >
        {value}
      </span>
    </div>
  );
}
