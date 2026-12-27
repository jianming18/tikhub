import { z } from "zod";

export const tourImageTypes = [
  "image/jpeg",
  "image/png",
  "image/webp",
] as const;
export const tourVideoType = "video/mp4";
const tourMimeSchema = z.enum([...tourImageTypes, tourVideoType]);
export const tourLimits = {
  video: 256 * 1024 * 1024,
  image: 8 * 1024 * 1024,
  screens: 12,
};
export const tourUploadSchema = z
  .strictObject({
    mime: tourMimeSchema,
    size: z.int().positive(),
  })
  .refine(
    ({ mime, size }) =>
      size <= (mime === tourVideoType ? tourLimits.video : tourLimits.image),
  );
export type TourUpload = z.infer<typeof tourUploadSchema>;
export const tourId = z.uuid();
export const tourTicketSchema = z.strictObject({
  id: tourId,
  url: z.string().min(1),
});
const video = z.strictObject({
  id: tourId,
  duration: z.number().positive().finite(),
  poster: tourId.optional(),
});
const screenshot = z.strictObject({
  id: tourId,
  title: z.string().trim().max(48),
});
const content = z.strictObject({
  video: video.optional(),
  screens: z.array(screenshot).max(tourLimits.screens),
});
export const tourSchema = z
  .strictObject({
    version: z.int().nonnegative(),
    showVideo: z.boolean(),
    showScreens: z.boolean(),
    video: video.optional(),
    screens: z.array(screenshot).max(tourLimits.screens),
  })
  .refine(({ video, screens }) => {
    const ids = new Set<string>();
    for (const id of [
      video?.id,
      video?.poster,
      ...screens.map((screen) => screen.id),
    ]) {
      if (!id) continue;
      if (ids.has(id)) return false;
      ids.add(id);
    }
    return true;
  });
export type Tour = z.infer<typeof tourSchema>;
export type TourContent = z.infer<typeof content>;
export function emptyTour(): Tour {
  return {
    version: 0,
    showVideo: true,
    showScreens: true,
    screens: [],
  };
}

export function visibleTour(tour: Tour): TourContent {
  return {
    video: tour.showVideo ? tour.video : undefined,
    screens: tour.showScreens ? tour.screens : [],
  };
}

export function tourAssets(tour: Tour) {
  const assets = new Map<string, readonly string[]>();
  const { video, screens } = tour;
  if (video) {
    assets.set(video.id, [tourVideoType]);
    if (video.poster) assets.set(video.poster, tourImageTypes);
  }
  for (const screen of screens) assets.set(screen.id, tourImageTypes);
  return assets;
}
export function tourUrl(id: string, preview = false) {
  return `/api/${preview ? "admin/" : ""}tour/${id}`;
}
