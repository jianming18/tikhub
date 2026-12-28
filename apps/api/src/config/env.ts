import { existsSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import {
  readSetupEnv,
  removeSetupTokenFile as removeSetupTokenFileFromEnv,
} from "@tikhub/auth";
import {
  tiktokWebhookModeSchema,
  youtubeWebhookModeSchema,
} from "@tikhub/shared";
import { parseApiEnv } from "@tikhub/shared/server";

let loaded = false;

function loadApiEnv() {
  if (loaded) return;
  const file = resolve(process.cwd(), "../../.env");
  if (existsSync(file)) process.loadEnvFile(file);
  loaded = true;
}

let cached: ReturnType<typeof parseApiEnv> | undefined;

export function getApiEnv() {
  loadApiEnv();
  cached ??= parseApiEnv(process.env);
  return cached;
}

export function backgroundJobsDisabled() {
  return (
    process.env.NODE_ENV === "test" ||
    process.env.API_DISABLE_BACKGROUND_JOBS === "true"
  );
}

export function getTikTokWebhookMode() {
  return (
    getApiEnv().TIKTOK_WEBHOOK_MODE ?? tiktokWebhookModeSchema.enum.observe
  );
}

export function getYouTubeWebhookMode() {
  return getApiEnv().YOUTUBE_WEBHOOK_MODE ?? youtubeWebhookModeSchema.enum.off;
}

export function getSetupEnv() {
  loadApiEnv();
  return readSetupEnv(process.env);
}

export function removeSetupTokenFile() {
  loadApiEnv();
  removeSetupTokenFileFromEnv(process.env);
}
