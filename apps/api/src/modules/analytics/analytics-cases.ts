import { randomUUID } from "node:crypto";
import {
  type Db,
  saveVideoSnapshots,
  snapshotStates,
  socialAccounts,
  youtubeDailyReports,
} from "@tikhub/db";
import {
  platformSchema,
  shiftDay,
  utcDay,
  videoRankSchema,
  videosResultSchema,
  youtubeAnalyticsScope,
} from "@tikhub/shared";
import { eq } from "drizzle-orm";
import { expect, it } from "vitest";

export function analyticsCases(
  db: Db,
  ids: { owner: string; visitor: string; account: string; media: string },
  api: (path: string, actor: string) => Promise<Response>,
) {
  const today = utcDay();
  it("sorts TikTok shares and rates using a single snapshot, omitting zero denominators", async () => {
    const account = randomUUID();
    const platform = platformSchema.enum.tiktok;
    await db.insert(socialAccounts).values({
      id: account,
      userId: ids.owner,
      platform,
      platformAccountId: account,
      username: "test",
      displayName: "Test",
      accessTokenEncrypted: "fixture",
    });
    try {
      await saveVideoSnapshots(
        db,
        (
          [
            ["a", 100n, 4n],
            ["b", 10n, 2n],
            ["zero", 0n, 0n],
            ["missing", 8n, null],
          ] as const
        ).map(([id, views, shares]) => ({
          userId: ids.owner,
          socialAccountId: account,
          platform,
          platformVideoId: String(id),
          metricDate: today,
          collectedAt: new Date(),
          viewCount: views,
          shareCount: shares,
          likeCount: 1n,
          commentCount: 0n,
          ...snapshotStates({ views, likes: 1n, comments: 0n }),
        })),
      );
      const ranked = async (rankBy: string) => {
        const result = await api(
          `/api/analytics/videos?socialAccountId=${account}&rankBy=${rankBy}`,
          ids.owner,
        );
        return videosResultSchema
          .parse((await result.json()).data)
          .items.map((v) => v.platformVideoId);
      };
      expect(await ranked(videoRankSchema.enum.shares)).toEqual([
        "a",
        "b",
        "zero",
      ]);
      expect(await ranked(videoRankSchema.enum.rate)).toEqual(["b", "a"]);
    } finally {
      await db.delete(socialAccounts).where(eq(socialAccounts.id, account));
    }
  });

  it("omits daily reports even for authorized YouTube accounts", async () => {
    const authorize = (grantedScopes: string[] | null) =>
      db
        .update(socialAccounts)
        .set({ grantedScopes })
        .where(eq(socialAccounts.id, ids.account));
    try {
      await db.insert(youtubeDailyReports).values(
        [1, 2, 7, 8].map((n) => ({
          socialAccountId: ids.account,
          reportDate: shiftDay(today, -n),
          views: n,
          minutes: 120,
          gained: 2,
          lost: 1,
          likes: 3,
          comments: 1,
          shares: 0,
          collectedAt: n === 2 ? new Date(shiftDay(today, -31)) : new Date(),
        })),
      );
      await authorize([youtubeAnalyticsScope]);
      const response = await api(
        "/api/analytics/trends?range=7d&accounts=end",
        ids.owner,
      );
      expect(response.status).toBe(200);
      const { data } = await response.json();
      expect(data).not.toHaveProperty("youtubeReports");
      expect(data).not.toHaveProperty("analytics");
    } finally {
      await authorize(null);
      await db
        .delete(youtubeDailyReports)
        .where(eq(youtubeDailyReports.socialAccountId, ids.account));
    }
  });
}
