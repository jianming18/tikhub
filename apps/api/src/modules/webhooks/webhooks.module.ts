import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { TikTokWebhookService } from "./tiktok-webhook.service.js";
import { WebhookMonitorService } from "./webhook-monitor.service.js";
import { WebhooksController } from "./webhooks.controller.js";
import { YouTubeAtomService } from "./youtube-atom.service.js";
import { YouTubeCallbackService } from "./youtube-callback.service.js";
import { YouTubeSubscriptionService } from "./youtube-subscription.service.js";

@Module({
  imports: [AuthModule],
  controllers: [WebhooksController],
  providers: [
    TikTokWebhookService,
    YouTubeCallbackService,
    YouTubeSubscriptionService,
    WebhookMonitorService,
    YouTubeAtomService,
  ],
})
export class WebhooksModule {}
