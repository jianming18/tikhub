import { Controller, Get } from "@nestjs/common";
import { RequireAdmin } from "../../common/decorators.js";
import { AdminMetricsService } from "./admin-metrics.service.js";

@Controller("admin")
@RequireAdmin()
export class AdminOverviewController {
  constructor(private readonly metrics: AdminMetricsService) {}

  @Get("overview")
  overview() {
    return this.metrics.cachedAdminOverview();
  }
}
