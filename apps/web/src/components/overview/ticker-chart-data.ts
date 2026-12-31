import type { OverviewHour } from "@tikhub/shared";
import type {
  BaselineData,
  HistogramData,
  Time,
  UTCTimestamp,
  WhitespaceData,
} from "lightweight-charts";

export const chartColors = {
  positive: "#0b7261",
  negative: "#b4233f",
  neutral: "#698fc0",
  panel: "#f8fafd",
  canvas: "#f0f3f9",
  foreground: "#1b2a3f",
  muted: "#3f5169",
  border: "#5877a1",
  positiveFillTop: "rgba(11, 114, 97, 0.2)",
  positiveFillBottom: "rgba(11, 114, 97, 0.02)",
  negativeFillTop: "rgba(180, 35, 63, 0.02)",
  negativeFillBottom: "rgba(180, 35, 63, 0.2)",
} as const;

export function chartTime(hour: string): UTCTimestamp {
  return Math.floor(Date.parse(hour) / 1000) as UTCTimestamp;
}

export function priceSeriesData(
  hours: OverviewHour[],
): (BaselineData<Time> | WhitespaceData<Time>)[] {
  return hours.map((hour) => {
    const time = chartTime(hour.hour);
    return hour.change.percent === null
      ? { time }
      : { time, value: hour.change.percent };
  });
}

export function volumeSeriesData(
  hours: OverviewHour[],
): (HistogramData<Time> | WhitespaceData<Time>)[] {
  return hours.map((hour) => {
    const time = chartTime(hour.hour);
    if (hour.newViews === null) return { time };
    const direction = hour.change.value;
    const color =
      direction === null || direction === 0
        ? chartColors.neutral
        : direction > 0
          ? chartColors.positive
          : chartColors.negative;
    return { time, value: hour.newViews, color };
  });
}

export function hourIndexByTime(hours: OverviewHour[]) {
  return new Map<number, number>(
    hours.map((hour, index) => [chartTime(hour.hour), index] as const),
  );
}
