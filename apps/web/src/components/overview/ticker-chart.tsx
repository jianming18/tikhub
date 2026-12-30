"use client";

import type { OverviewData } from "@tikhub/shared";
import type {
  IChartApi,
  ISeriesApi,
  ISeriesMarkersPluginApi,
  MouseEventParams,
  Time,
} from "lightweight-charts";
import { useFormatter, useLocale, useTranslations } from "next-intl";
import { useEffect, useMemo, useRef, useState } from "react";
import { formatMetric } from "@/lib/overview-format";
import {
  chartColors,
  chartTime,
  hourIndexByTime,
  priceSeriesData,
  volumeSeriesData,
} from "./ticker-chart-data";
import { formatHour } from "./ticker-time";

type Hover = { index: number; x: number; y: number };

export function TickerChart({
  hours,
  zone,
}: {
  hours: OverviewData["hours"];
  zone: string;
}) {
  const t = useTranslations("Overview.ticker");
  const format = useFormatter();
  const locale = useLocale();
  const priceRef = useRef<HTMLDivElement>(null);
  const volumeRef = useRef<HTMLDivElement>(null);
  const formatRef = useRef(format);
  formatRef.current = format;
  const tRef = useRef(t);
  tRef.current = t;
  const [hover, setHover] = useState<Hover | null>(null);
  const indexByTime = useMemo(() => hourIndexByTime(hours), [hours]);

  useEffect(() => {
    let disposed = false;
    let priceChart: IChartApi | undefined;
    let volumeChart: IChartApi | undefined;
    let markers: ISeriesMarkersPluginApi<Time> | undefined;
    let markerFrame: number | undefined;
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
        layout: {
          background: { color: chartColors.panel },
          textColor: chartColors.muted,
          fontSize: 11,
          fontFamily: 'system-ui, "Noto Sans SC", sans-serif',
        },
        grid: {
          vertLines: { color: "rgba(143, 140, 125, 0.16)" },
          horzLines: { color: "rgba(143, 140, 125, 0.16)" },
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
          tickMarkFormatter: (time: Time) =>
            formatHour(Number(time) * 1000, zone),
        },
        localization: {
          locale: "zh-CN",
          timeFormatter: (time: Time) => formatHour(Number(time) * 1000, zone),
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
        topFillColor1: "rgba(4, 120, 87, 0.18)",
        topFillColor2: "rgba(4, 120, 87, 0.02)",
        bottomLineColor: chartColors.negative,
        bottomFillColor1: "rgba(190, 18, 60, 0.02)",
        bottomFillColor2: "rgba(190, 18, 60, 0.18)",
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
        priceSeriesData(hours) as Parameters<typeof priceSeries.setData>[0],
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
        volumeSeriesData(hours) as Parameters<typeof volumeSeries.setData>[0],
      );
      const range = { from: -0.5, to: hours.length - 0.5 };
      priceChart.timeScale().setVisibleLogicalRange(range);
      volumeChart.timeScale().setVisibleLogicalRange(range);
      const currentHour = hours.find((hour) => hour.current);
      markers = lw.createSeriesMarkers(volumeSeries, []);
      markerFrame = requestAnimationFrame(() => {
        if (disposed) return;
        markers?.setMarkers(
          currentHour
            ? [
                {
                  time: chartTime(currentHour.hour),
                  position: "aboveBar",
                  color: chartColors.foreground,
                  shape: "circle",
                  text: tRef.current("currentHour"),
                },
              ]
            : [],
        );
      });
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
          if (index === undefined) {
            setHover(null);
            return;
          }
          setHover({ index, x: param.point.x, y: param.point.y });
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
      if (markerFrame !== undefined) cancelAnimationFrame(markerFrame);
      unsubscribePrice?.();
      unsubscribeVolume?.();
      markers?.detach?.();
      priceChart?.remove();
      volumeChart?.remove();
      priceChart = undefined;
      volumeChart = undefined;
    };
  }, [hours, indexByTime, locale, zone]);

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
  const hovered = hover ? hours[hover.index] : null;

  return (
    <section
      className="relative flex min-h-0 flex-1 flex-col gap-2.5"
      aria-label={t("chartLabel")}
    >
      <div className="flex items-center justify-between gap-4">
        <h2 className="m-0 text-sm font-[650]">{t("priceTitle")}</h2>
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
          <span className="inline-flex items-center gap-1.5">
            <i className="inline-block size-2.5 rounded-[3px] border border-dashed border-border" />
            {t("legendCurrent")}
          </span>
        </div>
      </div>
      <div
        ref={priceRef}
        className="min-h-0 w-full flex-[1.35]"
        data-testid="price-chart"
      />
      <div className="flex items-center justify-between gap-4">
        <h2 className="m-0 text-sm font-[650]">{t("volumeTitle")}</h2>
        <span className="text-xs text-muted-foreground">{t("volumeNote")}</span>
      </div>
      <div
        ref={volumeRef}
        className="min-h-0 w-full flex-[0.9]"
        data-testid="volume-chart"
      />
      {hovered && hover && (
        <div
          className="pointer-events-none absolute z-20 w-[240px] rounded-xl border border-solid border-border bg-canvas px-3 py-2.5 text-xs leading-[1.75] shadow-[0_4px_16px_rgb(20_20_19/0.14)]"
          role="tooltip"
          style={{
            left: hover.x > 400 ? hover.x - 12 : hover.x + 12,
            top: Math.max(8, hover.y - 48),
            transform: hover.x > 400 ? "translateX(-100%)" : undefined,
          }}
        >
          <div className="mb-1 font-[650]">
            {t("tooltipTitle", {
              time: formatHour(hovered.hour, zone),
              zone,
            })}
            {hovered.current ? ` · ${t("currentHour")}` : ""}
          </div>
          <TooltipRow
            label={t("tooltipTotal")}
            value={formatMetric(hovered.views, locale)}
          />
          <TooltipRow
            label={t("tooltipNew")}
            value={signed(hovered.newViews)}
          />
          <TooltipRow
            label={t("tooltipChange")}
            value={
              hovered.change.value === null
                ? "—"
                : `${hovered.change.value > 0 ? "↑" : hovered.change.value < 0 ? "↓" : ""} ${signed(hovered.change.value)} (${formatPercent(hovered.change.percent)})`
            }
            tone={
              hovered.change.value === null || hovered.change.value === 0
                ? undefined
                : hovered.change.value > 0
                  ? "up"
                  : "down"
            }
          />
          <TooltipRow
            label={t("tooltipTiktok")}
            value={signed(hovered.platforms.tiktok.newViews)}
          />
          <TooltipRow
            label={t("tooltipYoutube")}
            value={signed(hovered.platforms.youtube.newViews)}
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
