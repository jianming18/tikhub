import { Module } from "@nestjs/common";
import { APP_FILTER, APP_INTERCEPTOR } from "@nestjs/core";
import { ApiExceptionFilter } from "./common/api-exception.filter.js";
import { ApiResponseInterceptor } from "./common/api-response.interceptor.js";
import { CommonModule } from "./common/common.module.js";
import { AccountsModule } from "./modules/accounts/accounts.module.js";
import { AdminModule } from "./modules/admin/admin.module.js";
import { AiModule } from "./modules/ai/ai.module.js";
import { AnalyticsModule } from "./modules/analytics/analytics.module.js";
import { AuthModule } from "./modules/auth/auth.module.js";
import { MediaModule } from "./modules/media/media.module.js";
import { OverviewModule } from "./modules/overview/overview.module.js";
import { PublishModule } from "./modules/publish/publish.module.js";
import { SettingsModule } from "./modules/settings/settings.module.js";
import { WebhooksModule } from "./modules/webhooks/webhooks.module.js";

@Module({
  imports: [
    CommonModule,
    AuthModule,
    AccountsModule,
    MediaModule,
    PublishModule,
    AnalyticsModule,
    OverviewModule,
    SettingsModule,
    AiModule,
    AdminModule,
    WebhooksModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: ApiExceptionFilter },
    { provide: APP_INTERCEPTOR, useClass: ApiResponseInterceptor },
  ],
})
export class AppModule {}
