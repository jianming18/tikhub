import { Module } from "@nestjs/common";
import { AccountsModule } from "../accounts/accounts.module.js";
import { AiModule } from "../ai/ai.module.js";
import { AuthModule } from "../auth/auth.module.js";
import { MediaModule } from "../media/media.module.js";
import { SettingsModule } from "../settings/settings.module.js";
import { AdminAuditService } from "./admin-audit.service.js";
import { AdminHealthController } from "./admin-health.controller.js";
import { AdminLogsService } from "./admin-logs.service.js";
import { AdminMetricsService } from "./admin-metrics.service.js";
import { AdminMonitorService } from "./admin-monitor.service.js";
import { AdminOpsController } from "./admin-ops.controller.js";
import { AdminOpsService } from "./admin-ops.service.js";
import { AdminOverviewController } from "./admin-overview.controller.js";
import { AdminSettingsController } from "./admin-settings.controller.js";
import { AdminSettingsService } from "./admin-settings.service.js";
import { AdminStorageController } from "./admin-storage.controller.js";
import { AdminStorageService } from "./admin-storage.service.js";
import { AdminTourController } from "./admin-tour.controller.js";
import { AdminTourService } from "./admin-tour.service.js";
import { AdminUsersController } from "./admin-users.controller.js";
import { AdminUsersService } from "./admin-users.service.js";
import { AlertDeliveryService } from "./alert-delivery.service.js";
import { AlertDetectorService } from "./alert-detector.service.js";
import { AdminAlertsService } from "./alerts.service.js";
import { CaddyService } from "./caddy.service.js";
import { GatewayService } from "./gateway.service.js";
import { R2PreflightService } from "./r2-preflight.service.js";
import { SettingsCredentialsService } from "./settings-credentials.service.js";
import { SettingsDomainService } from "./settings-domain.service.js";
import { SettingsRuntimeService } from "./settings-runtime.service.js";
import { SettingsStoreService } from "./settings-store.service.js";

@Module({
  imports: [AuthModule, AccountsModule, SettingsModule, MediaModule, AiModule],
  controllers: [
    AdminHealthController,
    AdminOverviewController,
    AdminOpsController,
    AdminSettingsController,
    AdminStorageController,
    AdminUsersController,
    AdminTourController,
  ],
  providers: [
    AdminAuditService,
    CaddyService,
    GatewayService,
    SettingsCredentialsService,
    SettingsStoreService,
    SettingsRuntimeService,
    SettingsDomainService,
    AdminAlertsService,
    AdminSettingsService,
    R2PreflightService,
    AdminStorageService,
    AdminUsersService,
    AdminOpsService,
    AdminLogsService,
    AdminMetricsService,
    AdminTourService,
    AlertDeliveryService,
    AlertDetectorService,
    AdminMonitorService,
  ],
})
export class AdminModule {}
