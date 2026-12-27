import { existsSync, readFileSync, unlinkSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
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

function readSetupTokenFile(file: string) {
  try {
    const value = readFileSync(file, "utf8");
    return /^[a-f0-9]{64}$/.test(value) ? value : undefined;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
    throw error;
  }
}

export function removeSetupTokenFile() {
  loadServerEnv();
  const file = webEnvSchema.shape.SETUP_TOKEN_FILE.parse(
    process.env.SETUP_TOKEN_FILE,
  );
  if (!file) return;
  try {
    unlinkSync(file);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
}

export function getSetupEnv() {
  loadServerEnv();
  const file = webEnvSchema.shape.SETUP_TOKEN_FILE.parse(
    process.env.SETUP_TOKEN_FILE,
  );
  return {
    token: webEnvSchema.shape.SETUP_TOKEN.safeParse(
      file ? readSetupTokenFile(file) : process.env.SETUP_TOKEN,
    ),
    caddy: webEnvSchema.shape.CADDY_ADMIN_URL.safeParse(
      process.env.CADDY_ADMIN_URL,
    ),
    complete: webEnvSchema.safeParse(process.env).success,
  };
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
