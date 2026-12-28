import { existsSync } from "node:fs";
import { resolve } from "node:path";
import process from "node:process";
import { parseWebEnv } from "@tikhub/shared/server";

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
