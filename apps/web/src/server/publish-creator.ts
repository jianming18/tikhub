import { creatorFor as createCreatorInfo } from "@tikhub/accounts";
import { authRuntime } from "./auth";
import { webDb } from "./database";
import { getWebEnv } from "./env";
import { webPlatformGate } from "./platform-gate";

export function creatorFor(owner: string, id: string) {
  return createCreatorInfo(webDb(), owner, id, {
    master: getWebEnv().ENCRYPTION_MASTER_KEY,
    gate: webPlatformGate,
    siteOrigin: () => authRuntime.siteOrigin(),
  });
}
