import {
  attemptYoutubeRevocation,
  type Db,
  platformRecorder,
} from "@tikhub/db";
import { observePlatformRequests, revokeYoutubeToken } from "@tikhub/platforms";
import { platformSchema } from "@tikhub/shared";
import type { PlatformGate } from "./creator.js";

export async function requestRevocations(
  db: Db,
  ids: string[],
  deps: {
    master: string;
    gate: PlatformGate;
    logger: { warn: (message: string) => void };
  },
) {
  const { master, gate, logger } = deps;
  const platform = platformSchema.enum.youtube;
  const attempts = await Promise.allSettled(
    ids.map(async (id) => {
      await attemptYoutubeRevocation(db, id, master, (token) =>
        observePlatformRequests(
          platformRecorder(db, platform, null),
          () => revokeYoutubeToken(token),
          gate(platform),
        ),
      );
    }),
  );
  const googleRevocationPending = attempts.some(
    (result) => result.status === "rejected",
  );
  if (googleRevocationPending)
    logger.warn("YouTube revocation pending worker retry");
  return { googleRevocationPending };
}
