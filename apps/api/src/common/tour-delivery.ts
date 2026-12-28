import { type Db, findTourAsset, getTour } from "@tikhub/db";
import { deliverTourFile } from "@tikhub/storage";
import type { R2Service } from "./r2.service.js";

export function deliverTour(
  db: Db,
  r2: R2Service,
  request: Request,
  id: string,
  preview: boolean,
) {
  return deliverTourFile(request, id, {
    preview,
    getTour: () => getTour(db),
    loadAsset: (assetId) => findTourAsset(assetId, db),
    stream: (node, key, start, end, signal) =>
      r2.tourStream(node, key, start, end, signal),
  });
}
