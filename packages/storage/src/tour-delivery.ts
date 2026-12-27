import {
  ApiFailure,
  ERROR_CODES,
  type Tour,
  tourId,
  tourPolicy,
  visibleTour,
} from "@tikhub/shared";
import type { StorageNode } from "./runtime.js";

export type TourAsset = {
  id: string;
  retired: boolean;
  expiresAt: Date | null;
  sizeBytes: bigint | number | string;
  mime: string;
};

export type TourAssetRow<TNode extends StorageNode = StorageNode> = {
  asset: TourAsset;
  node: TNode;
};

export function tourRange(
  header: string | null,
  size: number,
): { start: number; end: number } | undefined {
  if (header === null) return { start: 0, end: size - 1 };
  const match = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!match || (!match[1] && !match[2])) return;
  const start = match[1]
    ? Number(match[1])
    : Math.max(0, size - Number(match[2]));
  const end =
    match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (start <= end) return { start, end };
}

function missing(): never {
  throw new ApiFailure(ERROR_CODES.NOT_FOUND, "Asset not found");
}

export async function deliverTourFile<TNode extends StorageNode>(
  request: Request,
  id: string,
  options: {
    preview?: boolean;
    getTour: () => Promise<Tour>;
    loadAsset: (id: string) => Promise<TourAssetRow<TNode> | undefined>;
    stream: (
      node: TNode,
      key: string,
      start: number,
      end: number,
      signal: AbortSignal,
    ) => Promise<ReadableStream<Uint8Array>>;
  },
): Promise<Response> {
  if (!tourId.safeParse(id).success) missing();
  if (!options.preview) {
    const tour = await options.getTour();
    const { screens, video } = visibleTour(tour);
    const visible =
      screens.some((s) => s.id === id) ||
      [video?.id, video?.poster].includes(id);
    if (!visible) missing();
  }
  const row = await options.loadAsset(id);
  if (!row || row.asset.retired || (!options.preview && row.asset.expiresAt))
    missing();
  const size = Number(row.asset.sizeBytes);
  const mime = row.asset.mime;
  const range = request.headers.get("range");
  const part = tourRange(range, size);
  if (!part)
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${size}` },
    });
  const { start, end } = part;
  const body =
    request.method === "HEAD"
      ? null
      : await options.stream(
          row.node,
          `tour/${id}`,
          start,
          end,
          request.signal,
        );
  return new Response(body, {
    status: range ? 206 : 200,
    headers: {
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": tourPolicy,
      "Accept-Ranges": "bytes",
      "Content-Type": mime,
      "Content-Length": String(end - start + 1),
      ...(range ? { "Content-Range": `bytes ${start}-${end}/${size}` } : {}),
    },
  });
}
