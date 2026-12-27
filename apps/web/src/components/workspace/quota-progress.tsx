import { usagePercent } from "@/lib/overview-format";

export function QuotaProgress({
  used,
  limit,
  label,
  value,
  compact = false,
}: {
  used: number;
  limit: number;
  label: string;
  value: string;
  compact?: boolean;
}) {
  const percent = Math.min(100, Math.max(0, usagePercent(used, limit)));
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={percent}
      aria-valuetext={value}
      className={
        compact
          ? "h-1 w-full overflow-hidden rounded-full bg-muted"
          : "h-2 w-full overflow-hidden rounded-full bg-muted"
      }
    >
      <div
        className="h-full rounded-full bg-primary"
        style={{ width: `${percent}%` }}
      />
    </div>
  );
}
