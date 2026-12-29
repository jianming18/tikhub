import { utcDaySchema } from "@tikhub/shared";

const units = ["byte", "kilobyte", "megabyte", "gigabyte", "terabyte"] as const;

export function formatBytes(bytes: number, locale: string) {
  return scaledBytes(bytes, locale, 1024);
}

// R2 uses decimal gigabytes. Keep its protection threshold and displayed amount in the same units.
export function formatR2Bytes(
  bytes: number,
  locale: string,
  remaining = false,
) {
  return scaledBytes(bytes, locale, 1000, remaining);
}
function scaledBytes(
  bytes: number,
  locale: string,
  base: number,
  remaining = false,
) {
  let index = 0;
  let amount = bytes;
  while (amount >= base && index < units.length - 1) {
    amount /= base;
    index += 1;
  }
  return new Intl.NumberFormat(locale, {
    style: "unit",
    unit: units[index],
    unitDisplay: "short",
    maximumFractionDigits: base === 1000 ? 2 : 1,
    ...(remaining ? { roundingMode: "floor" as const } : {}),
  }).format(amount);
}

// 紧凑数字保持英文 K/M 口径，避免切换成中文万/亿后改变现有页面显示。
const COMPACT_NUMBER_LOCALE = "en";

export function formatMetric(
  value: number | null,
  locale: string,
  compact = false,
  signDisplay?: Intl.NumberFormatOptions["signDisplay"],
) {
  if (value === null) return "—";
  return new Intl.NumberFormat(
    compact ? COMPACT_NUMBER_LOCALE : locale,
    compact
      ? { notation: "compact", maximumFractionDigits: 1, signDisplay }
      : signDisplay
        ? { signDisplay }
        : undefined,
  ).format(value);
}

export function usagePercent(used: number, limit: number) {
  return limit === 0
    ? used === 0
      ? 0
      : 100
    : Math.min(100, (100 * used) / limit);
}

export function utcTick(value: unknown) {
  if (typeof value !== "string") return "";
  const isoDay = value.slice(0, 10);
  return utcDaySchema.safeParse(isoDay).success
    ? isoDay.slice(5).replace("-", "/")
    : value;
}
