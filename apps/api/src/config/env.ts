import { existsSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import {
  readSetupEnv,
  removeSetupTokenFile as removeSetupTokenFileFromEnv,
} from "@tikhub/auth";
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

export function getSetupEnv() {
  loadApiEnv();
  return readSetupEnv(process.env);
}

export function removeSetupTokenFile() {
  loadApiEnv();
  removeSetupTokenFileFromEnv(process.env);
}
