import {
  ERROR_CODES,
  mediaPresignSchema,
  thumbnailMaxBytes,
} from "@tikhub/shared";
import { expect, it } from "vitest";
import { MediaThumbnailService } from "./media-thumbnail.service.js";

const thumbnails = new MediaThumbnailService();

it("rejects oversized or mismatched cover declarations before signing", () => {
  const input = {
    originalFilename: "file.mp4",
    mimeType: "video/mp4",
    sizeBytes: 120,
    thumbnail: {
      mimeType: "image/jpeg",
      width: 640,
      height: 2,
      sizeBytes: thumbnailMaxBytes,
    },
  };
  expect(mediaPresignSchema.safeParse(input).success).toBe(true);
  for (const change of [
    { sizeBytes: thumbnailMaxBytes + 1 },
    { width: 641 },
    { mimeType: "image/png" },
  ]) {
    expect(
      mediaPresignSchema.safeParse({
        ...input,
        thumbnail: { ...input.thumbnail, ...change },
      }).success,
    ).toBe(false);
  }
  expect(mediaPresignSchema.safeParse({ ...input, width: 100 }).success).toBe(
    false,
  );
});

it("checks actual dimensions and MIME even when the object length matches", () => {
  const bytes = Buffer.from(
    "ffd8ffc0000b080001000201011100ffda0008010100003f0001ffd9",
    "hex",
  );
  const cover = {
    mimeType: "image/jpeg",
    width: 2,
    height: 1,
    sizeBytes: bytes.length,
  } as const;
  const key = thumbnails.thumbnailObjectKey("video.mp4", cover);
  expect(thumbnails.thumbnailReservation(key, BigInt(bytes.length))).toEqual(
    cover,
  );
  expect(() => thumbnails.verifyThumbnailBytes(bytes, cover)).not.toThrow();
  for (const change of [{ width: 1 }, { mimeType: "image/webp" } as const]) {
    expect(() =>
      thumbnails.verifyThumbnailBytes(bytes, { ...cover, ...change }),
    ).toThrow(expect.objectContaining({ code: ERROR_CODES.VALIDATION_ERROR }));
  }
});

it("accepts a static WebP frame with matching dimensions", () => {
  const bytes = Buffer.from(
    "524946463800000057454250565038202c0000009001009d012a0300020002c04c25a00274ba00039800feee431fee6c738b7057ff6d0fff5a1ffeb43fe94000",
    "hex",
  );
  expect(() =>
    thumbnails.verifyThumbnailBytes(bytes, {
      mimeType: "image/webp",
      width: 3,
      height: 2,
      sizeBytes: bytes.length,
    }),
  ).not.toThrow();
});
