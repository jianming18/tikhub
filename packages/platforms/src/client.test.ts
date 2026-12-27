import {
  type PlatformSample,
  platformOutcomeSchema,
  platformSchema,
  youtubeAnalyticsScope,
} from "@tikhub/shared";
import { afterEach, expect, it, vi } from "vitest";
import {
  fetchPublicPage,
  fetchYoutubeDays,
  observePlatformRequests,
  platformAdapters,
} from "./index.js";

const { tiktok, youtube } = platformSchema.enum;
afterEach(() => vi.unstubAllGlobals());
const signal = new AbortController().signal;
it("requests only consented TikTok profile fields and retains false and zero", async () => {
  const get = vi.fn().mockResolvedValue(
    Response.json({
      error: { code: "ok" },
      data: {
        user: { open_id: "owner", display_name: "user", following_count: 0 },
      },
    }),
  );
  vi.stubGlobal("fetch", get);
  const profile = await platformAdapters[tiktok].identity("token", undefined, [
    "user.info.basic",
    "user.info.stats",
  ]);
  const fields = new URL(get.mock.calls[0][0]).searchParams.get("fields");
  expect(fields).toContain("following_count");
  expect(fields).not.toContain("username");
  expect(profile.platformProfile?.followingCount).toBe(0);
  expect(profile.platformProfile?.verified).toBeUndefined();
});
it("reads shares and the next TikTok cursor without rounding IDs", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(
      Response.json({
        error: { code: "ok" },
        data: {
          videos: [{ id: "7523643324111222333", share_count: 0 }],
          has_more: true,
          cursor: 1770000000000,
        },
      }),
    ),
  );
  const page = await fetchPublicPage(
    tiktok,
    "token",
    "owner",
    undefined,
    null,
    signal,
  );
  expect(page.next).toBe("1770000000000");
  expect(page.items.get("7523643324111222333")).toMatchObject({
    shareCount: 0n,
    likeCount: null,
  });
});
it("filters private and foreign videos from the authorized YouTube uploads playlist", async () => {
  const ids = ["public", "private", "foreign"];
  const get = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        items: ids.map((videoId) => ({ contentDetails: { videoId } })),
        nextPageToken: "next",
      }),
    )
    .mockResolvedValueOnce(
      Response.json({
        items: ids.map((id) => ({
          id,
          snippet: {
            channelId: id === "foreign" ? "other" : "owner",
            title: id,
          },
          status: { privacyStatus: id === "private" ? "private" : "public" },
          statistics: { viewCount: "0" },
        })),
      }),
    );
  vi.stubGlobal("fetch", get);
  const page = await fetchPublicPage(
    youtube,
    "token",
    "owner",
    "uploads",
    null,
    signal,
  );
  expect(page.next).toBe("next");
  expect([...page.items.keys()]).toEqual(["public"]);
  expect(page.items.get("public")?.viewCount).toBe(0n);
});
it("queries Analytics v2 in Pacific time and matches columns by name", async () => {
  const get = vi.fn().mockResolvedValue(
    Response.json({
      columnHeaders: [
        "likes",
        "comments",
        "day",
        "views",
        "estimatedMinutesWatched",
        "subscribersGained",
        "shares",
        "subscribersLost",
      ].map((name) => ({ name })),
      rows: [[3, 2, "2026-03-08", 100, 88, 7, 0, 1]],
    }),
  );
  vi.stubGlobal("fetch", get);
  const auth = platformAdapters[youtube].authorize(
    {
      clientId: "test",
      clientSecret: "secret",
      redirectUri: "https://example.test",
    },
    "state",
    "challenge",
  );
  expect(auth.searchParams.get("scope")).toContain(youtubeAnalyticsScope);
  const rows = await fetchYoutubeDays(
    "token",
    "owner",
    signal,
    new Date("2026-03-10T01:00:00Z"),
  );
  const url = new URL(get.mock.calls[0][0]);
  expect(url.pathname).toBe("/v2/reports");
  expect(url.searchParams.get("endDate")).toBe("2026-03-08");
  expect(url.searchParams.get("ids")).toBe("channel==owner");
  expect(rows).toEqual([
    {
      reportDate: "2026-03-08",
      views: 100,
      minutes: 88,
      gained: 7,
      lost: 1,
      likes: 3,
      shares: 0,
      comments: 2,
    },
  ]);
});
it("does not retry Google quota errors or expose SDK response bodies", async () => {
  const get = vi.fn().mockResolvedValue(
    Response.json(
      {
        error: { message: "private", errors: [{ reason: "quotaExceeded" }] },
      },
      { status: 403 },
    ),
  );
  vi.stubGlobal("fetch", get);
  const samples: PlatformSample[] = [];
  await expect(
    observePlatformRequests(
      async (rows) => {
        samples.push(...rows);
      },
      () => platformAdapters[youtube].identity("secret"),
    ),
  ).rejects.toMatchObject({
    status: 429,
    message: "Platform rejected the request",
  });
  expect(get).toHaveBeenCalledTimes(1);
  expect(samples.map((s) => s.outcome)).toEqual([
    platformOutcomeSchema.enum.limited,
  ]);
  expect(JSON.stringify(samples)).not.toMatch(
    /secret|private|https|Authorization/,
  );
});
it("isolates concurrent requests and never retries on metrics failure", async () => {
  const get = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({ error: { code: "rate_limit_exceeded" } }),
    )
    .mockRejectedValueOnce(new Error("network"))
    .mockResolvedValueOnce(
      Response.json({
        data: { user: { open_id: "owner", display_name: "user" } },
        error: { code: "ok" },
      }),
    );
  vi.stubGlobal("fetch", get);
  const buckets: PlatformSample[][] = [[], [], []];
  const calls = await Promise.allSettled(
    buckets.map((bucket, i) =>
      observePlatformRequests(
        async (rows) => {
          bucket.push(...rows);
          if (i === 2) throw new Error("storage failure");
        },
        () => platformAdapters[tiktok].identity("token"),
      ),
    ),
  );
  const { limited, network, success } = platformOutcomeSchema.enum;
  expect(buckets.map((rows) => rows.map((r) => r.outcome))).toEqual([
    [limited],
    [network],
    [success],
  ]);
  expect(calls.map((call) => call.status)).toEqual([
    "rejected",
    "rejected",
    "fulfilled",
  ]);
  expect(get).toHaveBeenCalledTimes(3);
  expect(new Set(buckets.flat().map((s) => s.id)).size).toBe(3);
});

it("reads the selected channel profile from the existing identity request", async () => {
  const get = vi.fn().mockResolvedValue(
    Response.json({
      items: [
        { id: "other", snippet: { title: "Other" } },
        { id: "owner", snippet: { title: "Owner", description: "My videos" } },
      ],
    }),
  );
  vi.stubGlobal("fetch", get);
  const channel = await platformAdapters[youtube].identity(
    "token",
    "owner",
    [],
  );
  expect(get).toHaveBeenCalledTimes(1);
  expect(channel.platformProfile).toMatchObject({
    biography: "My videos",
    profileUrl: "https://www.youtube.com/channel/owner",
  });
});
