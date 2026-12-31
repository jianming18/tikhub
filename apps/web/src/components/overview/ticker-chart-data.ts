import type { OverviewMinute } from "@tikhub/shared";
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

const minuteMs = 60_000;
const minutesPerDay = 1440;

export function chartTime(dayDate: string, minuteIndex: number): UTCTimestamp {
  const [year, month, day] = dayDate.split("-").map(Number);
  return (Math.floor(Date.UTC(year, month - 1, day) / 1000) +
    minuteIndex * (minuteMs / 1000)) as UTCTimestamp;
}

export function axisTickLabel(time: Time, dayDate: string): string {
  const start = Number(chartTime(dayDate, 0));
  const index = Math.round((Number(time) - start) / (minuteMs / 1000));
  if (index < 0) return "";
  if (index >= minutesPerDay) return "24:00";
  const hours = Math.floor(index / 60);
  const minutes = index % 60;
  return `${String(hours).padStart(2, "0")}:${String(minutes).padStart(2, "0")}`;
}

export function priceSeriesData(
  minutes: OverviewMinute[],
  dayDate: string,
): (BaselineData<Time> | WhitespaceData<Time>)[] {
  return minutes.map((minute, index) => {
    const time = chartTime(dayDate, index);
    return minute.changePercent === null
      ? { time }
      : { time, value: minute.changePercent };
  });
}

export function volumeSeriesData(
  minutes: OverviewMinute[],
  dayDate: string,
): (HistogramData<Time> | WhitespaceData<Time>)[] {
  return minutes.map((minute, index) => {
    const time = chartTime(dayDate, index);
    if (minute.newViews === null) return { time };
    const color =
      minute.newViews === 0
        ? chartColors.neutral
        : minute.newViews > 0
          ? chartColors.positive
          : chartColors.negative;
    return { time, value: minute.newViews, color };
  });
}

export function minuteIndexByTime(dayDate: string, count: number) {
  return new Map<number, number>(
    Array.from(
      { length: count },
      (_, index) => [Number(chartTime(dayDate, index)), index] as const,
    ),
  );
}
