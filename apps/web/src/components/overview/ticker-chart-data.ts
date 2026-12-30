import type { OverviewHour } from "@tikhub/shared";
import type {
  BaselineData,
  HistogramData,
  Time,
  UTCTimestamp,
  WhitespaceData,
} from "lightweight-charts";

export const chartColors = {
  positive: "#047857",
  negative: "#be123c",
  neutral: "#8f8c7d",
  panel: "#f5f4ef",
  canvas: "#faf9f5",
  foreground: "#3d3929",
  muted: "#666561",
  border: "#8f8c7d",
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
