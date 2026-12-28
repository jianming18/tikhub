import { Injectable } from "@nestjs/common";
import { DatabaseService } from "../../common/database.service.js";
import { R2Service } from "../../common/r2.service.js";
import { deliverTour } from "../../common/tour-delivery.js";

@Injectable()
export class TourService {
  constructor(
    private readonly database: DatabaseService,
    private readonly r2: R2Service,
  ) {}

  deliver(request: Request, id: string, preview = false) {
    return deliverTour(this.database.getDb(), this.r2, request, id, preview);
  }
}
