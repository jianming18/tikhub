import { tourRange } from "@tikhub/storage";
import { expect, it } from "vitest";
import { checkTourBytes } from "./admin-tour.service.js";

it("limits media ranges to the stored file", () => {
  expect(tourRange(null, 30)).toEqual({ start: 0, end: 29 });
  expect(tourRange("bytes=10-", 30)).toEqual({ start: 10, end: 29 });
  expect(tourRange("bytes=-5", 30)).toEqual({ start: 25, end: 29 });
  expect(tourRange("bytes=0-100", 30)).toEqual({ start: 0, end: 29 });
  for (const range of [
    "bytes=30-",
    "bytes=20-10",
    "bytes=-0",
    "bytes=1-2,4-5",
    "bytes=-",
    "items=1-3",
  ])
    expect(tourRange(range, 30)).toBeUndefined();
});
it("rejects disguised files", () => {
  expect(() =>
    checkTourBytes("image/webp", Buffer.from("RIFF0000WEBP")),
  ).not.toThrow();
  for (const mime of [
    "image/webp",
    "video/mp4",
    "image/png",
    "image/jpeg",
    "text/vtt",
  ])
    expect(() => checkTourBytes(mime, Buffer.from("<svg></svg>"))).toThrow();
});
