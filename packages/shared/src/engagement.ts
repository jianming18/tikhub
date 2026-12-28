// Engagement rate as a percentage: (likes + comments + shares) * 100 / views.
// The API's rankBy=rate SQL (apps/api/src/modules/overview/videos.ts
// rankCandidates) ranks by the same ratio without the ×100 scale, reading one
// complete latest snapshot and relying on null arithmetic for the same guards.
export function engagementRatePercent({
  views,
  likes,
  comments,
  shares,
}: {
  views: number | null | undefined;
  likes: number | null | undefined;
  comments: number | null | undefined;
  shares: number | null | undefined;
}): number | null {
  if (
    views == null ||
    views <= 0 ||
    likes == null ||
    comments == null ||
    shares == null
  )
    return null;
  return ((likes + comments + shares) * 100) / views;
}
