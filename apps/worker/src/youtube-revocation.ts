import {
  attemptYoutubeRevocation,
  type Db,
  jobState,
  platformRecorder,
} from "@tikhub/db";
import { observePlatformRequests, revokeYoutubeToken } from "@tikhub/platforms";
import { platformSchema } from "@tikhub/shared";
import { type Job, settle, withLease } from "./queue.js";
import { workerPlatformGate } from "./redis.js";

export async function revokeYoutube(
  db: Db,
  job: Job,
  master: string,
  signal: AbortSignal,
) {
  const platform = platformSchema.enum.youtube;
  await attemptYoutubeRevocation(db, job.id, master, (token) =>
    observePlatformRequests(
      platformRecorder(db, platform, null),
      () => revokeYoutubeToken(token, signal),
      workerPlatformGate(platform),
    ),
  );
  await withLease(db, job, (tx) => settle(tx, job, jobState.succeeded));
}
