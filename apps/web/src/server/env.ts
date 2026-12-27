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
import { parseWebEnv, webEnvSchema } from "@tikhub/shared/server";

let loaded = false;

export function loadServerEnv() {
  if (loaded) return;
  const file = resolve(process.cwd(), "../../.env");
  if (existsSync(file)) process.loadEnvFile(file);
  loaded = true;
}

export function getWebEnv() {
  loadServerEnv();
  return parseWebEnv();
}

export function removeSetupTokenFile() {
  loadServerEnv();
  removeSetupTokenFileFromEnv();
}

export function getSetupEnv() {
  loadServerEnv();
  return readSetupEnv();
}

export function getTikTokWebhookMode() {
  loadServerEnv();
  return (
    webEnvSchema.shape.TIKTOK_WEBHOOK_MODE.parse(
      process.env.TIKTOK_WEBHOOK_MODE,
    ) ?? tiktokWebhookModeSchema.enum.observe
  );
}

export function getYouTubeWebhookMode() {
  loadServerEnv();
  return (
    webEnvSchema.shape.YOUTUBE_WEBHOOK_MODE.parse(
      process.env.YOUTUBE_WEBHOOK_MODE,
    ) ?? youtubeWebhookModeSchema.enum.off
  );
}
