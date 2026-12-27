import { findTourAsset, getTour } from "@tikhub/db";
import { deliverTourFile } from "@tikhub/storage";
import { adminRoute } from "@/server/admin/route";
import { webDb } from "@/server/database";
import { tourStream } from "@/server/storage";

type Context = { params: Promise<{ id: string }> };
export async function GET(req: Request, context: Context) {
  const { id } = await context.params;
  return adminRoute(req, () => {
    const db = webDb();
    return deliverTourFile(req, id, {
      preview: true,
      getTour: () => getTour(db),
      loadAsset: (assetId) => findTourAsset(assetId, db),
      stream: (node, key, start, end, signal) =>
        tourStream(node, key, start, end, signal),
    });
  });
}
