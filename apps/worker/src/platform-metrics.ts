import { type Db, platformRecorder, type socialAccounts } from "@tikhub/db";
import { observePlatformRequests } from "@tikhub/platforms";

import { workerPlatformGate } from "./redis.js";
export function observeAccountRequests<T>(
  db: Db,
  account: Pick<typeof socialAccounts.$inferSelect, "platform" | "id">,
  run: () => Promise<T>,
) {
  return observePlatformRequests(
    platformRecorder(db, account.platform, account.id),
    run,
    workerPlatformGate(account.platform),
  );
}
