import { randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import {
  emptyTour,
  tourAssets,
  tourLimits,
  tourSchema,
  tourUploadSchema,
  visibleTour,
} from "./tour.js";

it("hides disabled content while keeping configured assets", () => {
  const tour = emptyTour();
  const video = {
    id: randomUUID(),
    duration: 7,
    poster: randomUUID(),
  };
  tour.video = video;
  tour.screens = [{ id: randomUUID(), title: "首页" }];
  expect(visibleTour(tour)).toEqual({ video, screens: tour.screens });
  tour.showVideo = false;
  expect(visibleTour(tour)).toEqual({ screens: tour.screens });
  tour.showScreens = false;
  expect(visibleTour(tour)).toEqual({ screens: [] });
  expect(tourAssets(tour).size).toBe(3);
});
it("rejects duplicate references, invalid IDs and oversize or unsafe uploads", () => {
  const tour = emptyTour();
  const screen = { id: randomUUID(), title: "" };
  tour.screens = [screen];
  expect(tourSchema.safeParse(tour).success).toBe(true);
  tour.screens = [screen, screen];
  expect(tourSchema.safeParse(tour).success).toBe(false);
  tour.screens = [{ ...screen, id: "../secret" }];
  expect(tourSchema.safeParse(tour).success).toBe(false);
  for (const [mime, size] of [
    ["image/svg+xml", 1],
    ["video/mp4", tourLimits.video + 1],
    ["text/vtt", 1],
    ["image/jpeg", 0],
  ]) {
    expect(tourUploadSchema.safeParse({ mime, size }).success).toBe(false);
  }
});
