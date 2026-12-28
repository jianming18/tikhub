import {
  checkSavedPlatform as checkPlatform,
  platformClientFor,
} from "@tikhub/accounts";
import type { Platform } from "@tikhub/shared";
import { authRuntime } from "./auth";
import { webDb } from "./database";
import { getWebEnv } from "./env";

function deps() {
  return {
    db: webDb(),
    master: getWebEnv().ENCRYPTION_MASTER_KEY,
    siteOrigin: () => authRuntime.siteOrigin(),
  };
}

export function clientFor(platform: Platform) {
  return platformClientFor(platform, deps());
}

export function checkSavedPlatform(platform: Platform) {
  return checkPlatform(platform, deps());
}
