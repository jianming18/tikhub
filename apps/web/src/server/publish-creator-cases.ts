import { randomUUID } from "node:crypto";
import {
  type Db,
  mediaFiles,
  platformRequests,
  socialAccounts,
} from "@tikhub/db";
import {
  ERROR_CODES,
  platformEndpointSchema,
  platformSchema,
  uploadScopes,
} from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { GET as creatorInfoRoute } from "@/app/api/accounts/[id]/creator-info/route";
import * as env from "./env";
import { creatorFor } from "./publish-creator";
import { publish } from "./publish-submit";

export function creatorCases(
  db: Db,
  owner: string,
  other: string,
  mediaFileId: string,
  youtubeAccount: string,
) {
  it("checks ownership and detects a TikTok privacy change at submission", async () => {
    const batchId = randomUUID(),
      id = randomUUID(),
      socialAccountId = randomUUID();
    const master = "46".repeat(32);
    const config = vi
      .spyOn(env, "getWebEnv")
      .mockReturnValue({ ENCRYPTION_MASTER_KEY: master } as ReturnType<
        typeof env.getWebEnv
      >);
    const creator = (visibility: string) =>
      Response.json({
        error: { code: "ok" },
        data: {
          creator_nickname: "Creator",
          privacy_level_options: [visibility],
          comment_disabled: false,
          duet_disabled: true,
          stitch_disabled: true,
          max_video_post_duration_sec: 20,
        },
      });
    const send = vi.fn();
    vi.stubGlobal("fetch", send);
    try {
      await db.insert(socialAccounts).values({
        id: socialAccountId,
        userId: owner,
        platform: platformSchema.enum.tiktok,
        platformAccountId: socialAccountId,
        username: "test",
        displayName: "Test",
        grantedScopes: [uploadScopes.tiktok],
        accessTokenEncrypted: encryptSecret("local-fixture", master),
      });
      await expect(creatorFor(other, socialAccountId)).rejects.toMatchObject({
        code: ERROR_CODES.NOT_FOUND,
      });
      expect(send).not.toHaveBeenCalled();
      const route = (actor?: string) =>
        creatorInfoRoute(
          new Request(
            `http://localhost/api/accounts/${socialAccountId}/creator-info`,
            { headers: actor ? { "x-test-user": actor } : undefined },
          ),
          { params: Promise.resolve({ id: socialAccountId }) },
        );
      expect((await route()).status).toBe(401);
      expect((await route(other)).status).toBe(404);
      expect(send).not.toHaveBeenCalled();
      send.mockResolvedValueOnce(creator("PUBLIC_TO_EVERYONE"));
      const response = await route(owner);
      expect(response.status).toBe(200);
      expect((await response.json()).data).toMatchObject({
        nickname: "Creator",
        visibility: ["PUBLIC_TO_EVERYONE"],
        commentDisabled: false,
        duetDisabled: true,
        stitchDisabled: true,
        maxDurationSeconds: 20,
      });
      expect(send).toHaveBeenCalledTimes(1);
      send.mockReset();
      send
        .mockResolvedValueOnce(creator("PUBLIC_TO_EVERYONE"))
        .mockResolvedValueOnce(creator("SELF_ONLY"));
      await db
        .update(mediaFiles)
        .set({ durationSeconds: 5 })
        .where(eq(mediaFiles.id, mediaFileId));
      const youtubeId = randomUUID();
      await creatorFor(owner, socialAccountId);
      const submission = await publish(owner, {
        batchId,
        targets: [
          {
            id,
            mediaFileId,
            socialAccountId,
            copy: { caption: "test" },
            platformParams: {
              tiktok: {
                visibility: "public",
                disableComments: true,
                disableDuet: true,
                disableStitch: true,
                commercialContent: false,
                consentConfirmed: true,
                coverTimestampMs: 0,
              },
            },
            scheduledAt: null,
            scheduleTimeZone: null,
          },
          {
            id: youtubeId,
            mediaFileId,
            socialAccountId: youtubeAccount,
            copy: null,
            platformParams: {},
            scheduledAt: null,
            scheduleTimeZone: null,
          },
        ],
      });
      expect(submission.results[0]).toMatchObject({
        error: { code: ERROR_CODES.VALIDATION_ERROR },
      });
      expect(submission.results[1]).toMatchObject({
        error: { code: ERROR_CODES.VALIDATION_ERROR },
      });
      expect(send).toHaveBeenCalledTimes(2);
      const samples = await db
        .select()
        .from(platformRequests)
        .where(eq(platformRequests.socialAccountId, socialAccountId));
      expect(samples.map((s) => s.endpoint)).toEqual(
        Array(3).fill(platformEndpointSchema.enum.creator_info),
      );
      expect(JSON.stringify(samples)).not.toContain("local-fixture");
    } finally {
      config.mockRestore();
      vi.unstubAllGlobals();
      await db
        .delete(socialAccounts)
        .where(eq(socialAccounts.id, socialAccountId));
    }
  });
}
