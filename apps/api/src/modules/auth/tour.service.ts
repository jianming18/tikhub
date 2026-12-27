import { Injectable } from "@nestjs/common";
import { findTourAsset, getTour } from "@tikhub/db";
import { deliverTourFile } from "@tikhub/storage";
import { DatabaseService } from "../../common/database.service.js";
import { R2Service } from "../../common/r2.service.js";

@Injectable()
export class TourService {
  constructor(
    private readonly database: DatabaseService,
    private readonly r2: R2Service,
  ) {}

  deliver(request: Request, id: string, preview = false) {
    const db = this.database.getDb();
    return deliverTourFile(request, id, {
      preview,
      getTour: () => getTour(db),
      loadAsset: (assetId) => findTourAsset(assetId, db),
      stream: (node, key, start, end, signal) =>
        this.r2.tourStream(node, key, start, end, signal),
    });
  }
}
