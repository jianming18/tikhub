import { randomUUID } from "node:crypto";
import {
  createDb,
  quotaTiers,
  saveAccountSnapshot,
  snapshotStates,
  socialAccounts,
  users,
  videoPerformanceSnapshots,
  youtubeDailyReports,
} from "@tikhub/db";
import { trendQuerySchema, trendResultSchema } from "@tikhub/shared";
import { eq } from "drizzle-orm";
import { expect, it, vi } from "vitest";
import { getTrends } from "./trends";

const url = process.env.TIKHUB_INSIGHTS_TEST_DATABASE_URL;
vi.mock("../database", () => ({ webDb: () => db }));
vi.mock("../redis", () => ({ webRedis: () => ({}) }));
vi.mock("@tikhub/redis", () => ({
  cached: (...args: Array<() => unknown>) => args[5](),
}));
const db = createDb(url ?? "postgres://localhost/tikhub_unused");

it.runIf(url)(
  "keeps Pacific daily likes separate and counts each synced video once without backfill growth",
  async () => {
    const owner = randomUUID(),
      tt = randomUUID(),
      yt = randomUUID();
    const [tier] = await db
      .select()
      .from(quotaTiers)
      .where(eq(quotaTiers.isDefault, true));
    try {
      await db.insert(users).values({
        id: owner,
        name: owner,
        email: `${owner}@example.test`,
        tierId: tier.id,
      });
      for (const platform of ["youtube", "tiktok"] as const) {
        const id = platform === "youtube" ? yt : tt;
        await db.insert(socialAccounts).values({
          id,
          platform,
          userId: owner,
          username: id,
          platformAccountId: id,
          displayName: id,
          accessTokenEncrypted: "fixture",
        });
        await saveAccountSnapshot(db, id, new Date("2026-03-31"), {
          followerCount: 2n,
          totalViews: platform === "youtube" ? 99n : null,
          totalLikes: platform === "tiktok" ? 55n : null,
          videoCount: 3n,
        });
      }
      for (const [reportDate, likes] of [
        ["2026-03-28", 4],
        ["2026-03-29", 0],
        ["2026-03-31", 3],
        ["2026-04-01", 50],
      ] as const)
        await db.insert(youtubeDailyReports).values({
          socialAccountId: yt,
          reportDate,
          likes,
          views: 0,
          minutes: 0,
          gained: 0,
          lost: 0,
          comments: 0,
          shares: 0,
          collectedAt: new Date("2026-04-02"),
        });
      for (const [platformVideoId, metricDate, viewCount] of [
        ["a", "2025-12-30", 70n],
        ["a", "2025-12-31", 100n],
        ["a", "2026-03-29", 115n],
        ["b", "2026-03-30", 500n],
        ["a", "2026-03-31", null],
        ["b", "2026-03-31", 502n],
        ["c", "2026-03-31", 0n],
        ["b", "2026-04-01", 999n],
      ] as const) {
        await db.insert(videoPerformanceSnapshots).values({
          platformVideoId,
          metricDate,
          viewCount,
          platform: "tiktok",
          socialAccountId: tt,
          userId: owner,
          collectedAt: new Date(metricDate),
          platformPublishedAt: new Date("2024-01-01"),
          ...snapshotStates(
            { views: viewCount, likes: null, comments: null },
            viewCount === null,
          ),
        });
      }
      const query = trendQuerySchema.parse({
        from: "2026-01-01",
        to: "2026-04-01",
        accounts: "end",
      });
      const r = trendResultSchema.parse(await getTrends(owner, query));
      const series = (platform: string, metric: string) =>
        r.series.find((s) => s.platform === platform && s.metric === metric);
      expect(series("youtube", "likes")?.summary).toMatchObject({
        total: 7,
        days: 3,
        availableFrom: "2026-03-28",
        availableTo: "2026-03-31",
      });
      expect(
        series("youtube", "likes")
          ?.points.slice(-4)
          .map((p) => p.value),
      ).toEqual([4, 0, null, 3]);
      expect(series("tiktok", "views")?.summary).toMatchObject({
        total: 617,
        videoCount: 3,
        lastSyncedAt: "2026-03-31T00:00:00.000Z",
      });
      expect(
        series("tiktok", "views")
          ?.points.slice(-4)
          .map((p) => p.value),
      ).toEqual([100, 115, 615, 617]);
      expect(r.accountEnds).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            socialAccountId: tt,
            metric: "views",
            change: expect.objectContaining({ value: 17 }),
          }),
          expect.objectContaining({
            socialAccountId: yt,
            metric: "likes",
            value: expect.objectContaining({ value: 7 }),
          }),
        ]),
      );
      expect(series("youtube", "views")?.points.at(-1)?.value).toBe(99);
      expect(series("tiktok", "likes")?.points.at(-1)?.value).toBe(55);
      expect((await getTrends(randomUUID(), query)).series).toEqual([]);
    } finally {
      await db.delete(users).where(eq(users.id, owner));
      await db.$client.end();
    }
  },
);
