import { Injectable } from "@nestjs/common";
import {
  type thumbnailMimeTypeSchema,
  thumbnailUploadInputSchema,
} from "@tikhub/shared";
import { invalidUpload } from "@tikhub/storage";
import type { z } from "zod";

type Thumbnail = z.infer<typeof thumbnailUploadInputSchema>;
type ThumbnailMime = z.infer<typeof thumbnailMimeTypeSchema>;

function thumbnailObjectKey(videoKey: string, thumbnail: Thumbnail) {
  const extension = thumbnail.mimeType === "image/jpeg" ? "jpg" : "webp";
  return `${videoKey}.cover-${thumbnail.width}x${thumbnail.height}.${extension}`;
}

function thumbnailReservation(key: string, sizeBytes: bigint | null) {
  // The server-generated suffix preserves the signed MIME and frame dimensions.
  const match = /\.cover-(\d+)x(\d+)\.(jpg|webp)$/.exec(key);
  const reservation = thumbnailUploadInputSchema.safeParse({
    sizeBytes: Number(sizeBytes),
    width: Number(match?.[1]),
    height: Number(match?.[2]),
    mimeType: match?.[3] === "jpg" ? "image/jpeg" : "image/webp",
  });
  if (!reservation.success) throw invalidUpload();
  return reservation.data;
}

function jpegDimensions(bytes: Uint8Array, view: DataView) {
  if (
    bytes.length < 4 ||
    view.getUint16(0) !== 0xffd8 ||
    view.getUint16(bytes.length - 2) !== 0xffd9
  )
    return;
  let frame: { width: number; height: number } | undefined;
  let offset = 2;
  while (offset + 3 < bytes.length && bytes[offset++] === 0xff) {
    while (bytes[offset] === 0xff) offset++;
    const marker = bytes[offset++];
    if (offset + 2 > bytes.length) return;
    const length = view.getUint16(offset);
    if (length < 2 || offset + length > bytes.length - 2) return;
    if (marker === 0xda) return frame;
    if (
      marker >= 0xc0 &&
      marker <= 0xcf &&
      ![0xc4, 0xc8, 0xcc].includes(marker)
    ) {
      if (length < 8) return;
      frame = {
        width: view.getUint16(offset + 5),
        height: view.getUint16(offset + 3),
      };
    }
    offset += length;
  }
}

function webpDimensions(bytes: Uint8Array, view: DataView) {
  const tag = (offset: number) =>
    String.fromCharCode(...bytes.subarray(offset, offset + 4));
  if (
    bytes.length < 20 ||
    tag(0) !== "RIFF" ||
    tag(8) !== "WEBP" ||
    view.getUint32(4, true) !== bytes.length - 8
  )
    return;
  let canvas: { width: number; height: number } | undefined;
  let frame: typeof canvas;
  for (let offset = 12; offset + 8 <= bytes.length; ) {
    const kind = tag(offset);
    const length = view.getUint32(offset + 4, true);
    const body = offset + 8;
    offset = body + length + (length % 2);
    if (offset > bytes.length) return;
    if (kind === "VP8X" && length === 10) {
      const dimension = (start: number) =>
        1 + view.getUint16(start, true) + bytes[start + 2] * 65536;
      canvas = { width: dimension(body + 4), height: dimension(body + 7) };
    }
    if (
      kind === "VP8 " &&
      length > 10 &&
      !(bytes[body] & 1) &&
      bytes[body + 3] === 0x9d &&
      view.getUint16(body + 4) === 0x012a
    ) {
      frame = {
        width: view.getUint16(body + 6, true) & 0x3fff,
        height: view.getUint16(body + 8, true) & 0x3fff,
      };
    }
    if (kind === "VP8L" && length > 5 && bytes[body] === 0x2f) {
      const bits = view.getUint32(body + 1, true);
      frame = {
        width: 1 + (bits & 0x3fff),
        height: 1 + ((bits >>> 14) & 0x3fff),
      };
    }
  }
  if (
    !canvas ||
    (canvas.width === frame?.width && canvas.height === frame.height)
  )
    return frame;
}

function verifyThumbnailBytes(bytes: Uint8Array, expected: Thumbnail) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const readDimensions: Record<ThumbnailMime, typeof jpegDimensions> = {
    "image/jpeg": jpegDimensions,
    "image/webp": webpDimensions,
  };
  if (bytes.length !== expected.sizeBytes) throw invalidUpload();
  const actual = readDimensions[expected.mimeType](bytes, view);
  if (actual?.width !== expected.width || actual.height !== expected.height)
    throw invalidUpload();
}

@Injectable()
export class MediaThumbnailService {
  thumbnailObjectKey = thumbnailObjectKey;
  thumbnailReservation = thumbnailReservation;
  jpegDimensions = jpegDimensions;
  verifyThumbnailBytes = verifyThumbnailBytes;
}
