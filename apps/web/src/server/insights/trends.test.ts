import { trendQuerySchema, trendResultSchema } from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { getTrends } from "./trends";

const publications = vi.fn();
vi.mock("../redis", () => ({ webRedis: () => ({}) }));
vi.mock("@tikhub/redis", () => ({
  cached: (
    _redis: unknown,
    _owner: string,
    _key: unknown,
    _ttl: number,
    _schema: unknown,
    read: () => unknown,
  ) => read(),
}));
vi.mock("./scope", () => ({
  insightAccounts: () => [{ id: "account-a", platform: "tiktok" }],
}));
vi.mock("../database", () => ({
  webDb: () => ({
    execute: () => ({ rows: [] }),
    select: () => ({
      from: () => ({
        where: () => [],
        innerJoin: () => ({
          where: () => ({
            groupBy: () => ({ having: () => ({ orderBy: publications }) }),
          }),
        }),
      }),
    }),
  }),
}));

it("combines account endpoints with local activity and skips publication reads for comparison", async () => {
  const query = trendQuerySchema.parse({
    from: "2026-03-02",
    to: "2026-03-03",
    accounts: "end",
    activity: "1",
    timeZone: "Asia/Shanghai",
  });
  publications
    .mockResolvedValueOnce(
      Array.from({ length: 9 }, (_, i) => ({
        at: new Date(i < 8 ? "2026-03-02T00:00Z" : "2026-03-02T01:00Z"),
        title: `video ${i}`,
      })),
    )
    .mockResolvedValueOnce([]);
  const result = trendResultSchema.parse(await getTrends("owner", query));
  expect(result.accountEnds?.[0]?.socialAccountId).toBe("account-a");
  const activity = result.analytics?.activity;
  expect(activity?.sampleCount).toBe(9);
  expect(activity?.slots).toEqual([
    {
      day: 0,
      hour: 8,
      count: 8,
      titles: ["video 0", "video 1", "video 2", "video 3", "video 4"],
    },
    { day: 0, hour: 9, count: 1, titles: ["video 8"] },
  ]);
  expect(activity?.days[0].slice(8, 10)).toEqual([88.89, 11.11]);
  expect((await getTrends("owner", query)).analytics).toBeUndefined();
  expect(publications).toHaveBeenCalledTimes(2);
  const prior = await getTrends(
    "owner",
    trendQuerySchema.parse({
      from: "2026-03-01",
      to: query.from,
      metrics: "followers",
    }),
  );
  expect(prior.analytics).toBeUndefined();
  expect(publications).toHaveBeenCalledTimes(2);
});
