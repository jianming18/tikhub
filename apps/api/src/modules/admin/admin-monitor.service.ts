import {
  Injectable,
  type OnApplicationBootstrap,
  type OnApplicationShutdown,
} from "@nestjs/common";
import { DatabaseService } from "../../common/database.service.js";
import { LoggerService } from "../../common/logger.service.js";
import { RequestSamplesService } from "../../common/request-samples.service.js";
import { backgroundJobsDisabled, getApiEnv } from "../../config/env.js";
import { AdminSettingsService } from "./admin-settings.service.js";
import { AlertDeliveryService } from "./alert-delivery.service.js";
import { AlertDetectorService } from "./alert-detector.service.js";
import { GatewayService } from "./gateway.service.js";

@Injectable()
export class AdminMonitorService
  implements OnApplicationBootstrap, OnApplicationShutdown
{
  private timer?: NodeJS.Timeout;
  private stopped = false;

  constructor(
    private readonly database: DatabaseService,
    private readonly logger: LoggerService,
    private readonly samples: RequestSamplesService,
    private readonly settings: AdminSettingsService,
    private readonly gateway: GatewayService,
    private readonly detector: AlertDetectorService,
    private readonly delivery: AlertDeliveryService,
  ) {}

  onApplicationBootstrap() {
    if (backgroundJobsDisabled()) return;
    const env = getApiEnv();
    if (env.API_DISABLE_BACKGROUND_JOBS === "true" || env.NODE_ENV === "test")
      return;
    this.samples.startRequestSampling(Date.now());
    this.timer = setTimeout(() => void this.tick(), 1000).unref();
  }

  private async tick() {
    try {
      const env = getApiEnv();
      const db = this.database.getDb();
      await this.settings
        .reconcileDomain()
        .catch((err) =>
          this.logger.warn({ err }, "Domain reconciliation failed"),
        );
      await Promise.all([
        this.gateway.collectGateway(env.CADDY_ADMIN_URL),
        this.detector.scanAdminAlerts(db),
      ]);
      await this.delivery.dispatchAdminAlerts(db, env.ENCRYPTION_MASTER_KEY);
    } catch (err) {
      this.logger.warn({ err }, "Administrator alert scan could not complete");
    } finally {
      if (!this.stopped)
        this.timer = setTimeout(() => void this.tick(), 60_000).unref();
    }
  }

  onApplicationShutdown() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
  }
}
