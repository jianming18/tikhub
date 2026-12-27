import { utcDays } from "@tikhub/shared";

export function utcRows<T>(from: string, to: string, row: (date: string) => T) {
  return utcDays(from, to).map((date) => row(date));
}

export function analyticsDays<T extends { date: string }>(
  from: string,
  to: string,
  rows: T[],
): (T | undefined)[] | undefined {
  if (!rows?.length) return undefined;
  const byDate = new Map(rows.map((row) => [row.date, row]));
  return utcRows(from, to, (date) => byDate.get(date));
}

export function completeSum(values: (number | null | undefined)[]) {
  let total = 0;
  for (const value of values) {
    if (value == null) return null;
    total += value;
  }
  return values.length ? total : null;
}

export function closingChange(
  current: (number | null | undefined)[],
  previous: (number | null | undefined)[],
) {
  const end = current.at(-1),
    base = previous.at(-1);
  if (
    end == null ||
    base == null ||
    base <= 0 ||
    current.length !== previous.length ||
    current.some((n) => n == null) ||
    previous.some((n) => n == null)
  )
    return null;
  return (end - base) / base;
}
