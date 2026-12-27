import { storageNodes, tourAssets } from "@tikhub/db";
import { ERROR_CODES, tourId, visibleTour } from "@tikhub/shared";
import { eq } from "drizzle-orm";
import { mockEnabled } from "@/lib/config";
import { webDb } from "./database";
import { ApiFailure } from "./http";
import { tourPolicy } from "./security-headers.mjs";
import { tourStream } from "./storage";
import { getTour } from "./tour";

export function tourRange(header: string | null, size: number) {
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

export async function deliverTourFile(
  req: Request,
  id: string,
  preview = false,
) {
  if (!tourId.safeParse(id).success) missing();
  if (!preview) {
    const tour = await getTour();
    const { screens, video } = visibleTour(tour);
    const visible =
      screens.some((s) => s.id === id) ||
      [video?.id, video?.poster].includes(id);
    if (!visible) missing();
  }
  const mock = mockEnabled
    ? (await import("@/mocks/tour")).mockTourFile(id)
    : undefined;
  const row = mockEnabled
    ? undefined
    : (
        await webDb()
          .select({ asset: tourAssets, node: storageNodes })
          .from(tourAssets)
          .innerJoin(
            storageNodes,
            eq(storageNodes.id, tourAssets.storageNodeId),
          )
          .where(eq(tourAssets.id, id))
      )[0];
  if (
    !mock?.data &&
    (!row || row.asset.retired || (!preview && row.asset.expiresAt))
  )
    missing();
  const size = mock?.size ?? Number(row?.asset.sizeBytes);
  const mime = mock?.mime ?? row?.asset.mime ?? missing();
  const range = req.headers.get("range");
  const part = tourRange(range, size);
  if (!part)
    return new Response(null, {
      status: 416,
      headers: { "Content-Range": `bytes */${size}` },
    });
  const { start, end } = part;
  const body =
    req.method === "HEAD"
      ? null
      : mock?.data
        ? mock.data.slice(start, end + 1)
        : row
          ? await tourStream(row.node, `tour/${id}`, start, end, req.signal)
          : missing();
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
