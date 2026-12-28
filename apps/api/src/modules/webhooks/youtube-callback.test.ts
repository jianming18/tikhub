import { ERROR_CODES } from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { WebhookMonitorService } from "./webhook-monitor.service.js";
import { YouTubeAtomService } from "./youtube-atom.service.js";
import { YouTubeCallbackService } from "./youtube-callback.service.js";

const env = vi.hoisted(() => ({
  YOUTUBE_WEBHOOK_MODE: "off" as "off" | "observe" | "recheck",
}));
vi.mock("../../config/env.js", () => ({
  backgroundJobsDisabled: () => true,
  getApiEnv: () => ({
    ENCRYPTION_MASTER_KEY: "master",
    YOUTUBE_WEBHOOK_MODE: env.YOUTUBE_WEBHOOK_MODE,
  }),
  getYouTubeWebhookMode: () => env.YOUTUBE_WEBHOOK_MODE,
}));

it("rejects callbacks when YouTube webhooks are off", async () => {
  const service = new YouTubeCallbackService(
    { getDb: vi.fn() } as never,
    { siteOrigin: vi.fn() } as never,
    new WebhookMonitorService({ recordWebhook: vi.fn() } as never),
    new YouTubeAtomService(),
  );
  await expect(
    service.youtubeCallback(
      new Request("https://example.test/api/webhooks/youtube/id"),
      "id",
    ),
  ).rejects.toMatchObject({
    code: ERROR_CODES.FORBIDDEN,
    message: "YouTube callback rejected",
  });
});
