export function exactMetrics(metrics: {
  followerCount: number | null;
  totalViews: number | null;
  totalLikes: number | null;
  videoCount: number | null;
}) {
  const exact = (value: number | null) =>
    value === null ? null : BigInt(value);
  return {
    followerCount: exact(metrics.followerCount),
    totalViews: exact(metrics.totalViews),
    totalLikes: exact(metrics.totalLikes),
    videoCount: exact(metrics.videoCount),
  };
}
