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

type PlatformFetch = (
  url: URL,
  init?: RequestInit,
) => Response | undefined | Promise<Response | undefined>;

export function creatorCases(deps: {
  db: Db;
  master: string;
  owner: { id: string; cookie: string };
  other: { id: string; cookie: string };
  mediaFileId: string;
  youtubeAccount: string;
  api: (
    path: string,
    options?: {
      method?: string;
      cookie?: string;
      body?: unknown;
      headers?: Record<string, string>;
      origin?: string | null;
    },
  ) => Promise<Response>;
  setPlatformFetch: (fn: PlatformFetch | undefined) => void;
}) {
  const {
    db,
    master,
    owner,
    other,
    mediaFileId,
    youtubeAccount,
    api,
    setPlatformFetch,
  } = deps;
  it("checks ownership and detects a TikTok privacy change at submission", async () => {
    const batchId = randomUUID(),
      id = randomUUID(),
      socialAccountId = randomUUID();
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
    let responses: Response[] = [];
    setPlatformFetch((url, init) => {
      if (url.hostname !== "open.tiktokapis.com") return undefined;
      send(url, init);
      return responses.shift();
    });
    try {
      await db.insert(socialAccounts).values({
        id: socialAccountId,
        userId: owner.id,
        platform: platformSchema.enum.tiktok,
        platformAccountId: socialAccountId,
        username: "test",
        displayName: "Test",
        grantedScopes: [uploadScopes.tiktok],
        accessTokenEncrypted: encryptSecret("local-fixture", master),
      });
      const denied = await api(
        `/api/accounts/${socialAccountId}/creator-info`,
        { cookie: other.cookie },
      );
      expect(denied.status).toBe(404);
      expect(await denied.json()).toMatchObject({
        error: { code: ERROR_CODES.NOT_FOUND },
      });
      expect(send).not.toHaveBeenCalled();
      responses = [creator("PUBLIC_TO_EVERYONE")];
      const info = await api(`/api/accounts/${socialAccountId}/creator-info`, {
        cookie: owner.cookie,
      });
      expect(info.status).toBe(200);
      expect((await info.json()).data).toMatchObject({
        nickname: "Creator",
        visibility: ["public"],
        commentDisabled: false,
        duetDisabled: true,
        stitchDisabled: true,
        maxDurationSeconds: 20,
      });
      expect(send).toHaveBeenCalledTimes(1);
      send.mockReset();
      responses = [creator("PUBLIC_TO_EVERYONE"), creator("SELF_ONLY")];
      await db
        .update(mediaFiles)
        .set({ durationSeconds: 5 })
        .where(eq(mediaFiles.id, mediaFileId));
      const youtubeId = randomUUID();
      const second = await api(
        `/api/accounts/${socialAccountId}/creator-info`,
        { cookie: owner.cookie },
      );
      expect(second.status).toBe(200);
      const submission = await api("/api/publish", {
        method: "POST",
        cookie: owner.cookie,
        body: {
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
        },
      });
      expect(submission.status).toBe(200);
      const { results } = (await submission.json()).data;
      expect(results[0]).toMatchObject({
        error: { code: ERROR_CODES.VALIDATION_ERROR },
      });
      expect(results[1]).toMatchObject({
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
      setPlatformFetch(undefined);
      await db
        .delete(platformRequests)
        .where(eq(platformRequests.socialAccountId, socialAccountId));
      await db
        .delete(socialAccounts)
        .where(eq(socialAccounts.id, socialAccountId));
    }
  });
}
