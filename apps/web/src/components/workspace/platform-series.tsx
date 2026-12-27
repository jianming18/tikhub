import { type Platform, platformSchema } from "@tikhub/shared";

const { tiktok, youtube } = platformSchema.enum;
export const platformColors = {
  [tiktok]: "var(--color-chart-1)",
  [youtube]: "var(--color-chart-2)",
};

export function platformSeries(platform: Platform, previous = false) {
  return {
    color: platformColors[platform],
    strokeDasharray: previous ? "4 4" : undefined,
  };
}

export function PlatformSeriesKey({ platform }: { platform: Platform }) {
  const { color, strokeDasharray } = platformSeries(platform);
  return (
    <svg width="26" height="10" aria-hidden="true">
      <path
        d="M0 5H26"
        stroke={color}
        strokeWidth={2}
        strokeDasharray={strokeDasharray}
      />
      {platform === tiktok ? (
        <rect x={10} y={2} width={6} height={6} fill={color} />
      ) : (
        <circle cx={13} cy={5} r={3} fill={color} />
      )}
    </svg>
  );
}
