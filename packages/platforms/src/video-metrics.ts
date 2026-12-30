import {
  type Platform,
  platformEndpointSchema,
  platformSchema,
  platformVideoDetailsSchema,
} from "@tikhub/shared";
import { z } from "zod";
import { dataApi, googleResult } from "./google-client.js";
import { assertPlatformSuccess, platformJson } from "./oauth.js";

const count = z
  .union([z.string().regex(/^\d+$/), z.int().nonnegative()])
  .transform((value) => BigInt(value))
  .refine((value) => value <= 9_223_372_036_854_775_807n)
  .nullish()
  .catch(null);
const httpsUrl = z
  .url({ protocol: /^https$/ })
  .refine((value) => {
    const url = new URL(value);
    return !url.username && !url.password;
  })
  .nullish()
  .catch(null);

function durationSeconds(duration?: string) {
  if (!duration) return null;
  const match = /^P(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?)?$/.exec(
    duration,
  );
  if (!match || !/\d/.test(duration)) return null;
  const [, days = "0", hours = "0", minutes = "0", seconds = "0"] = match;
  const total =
    Number(days) * 86400 +
    Number(hours) * 3600 +
    Number(minutes) * 60 +
    Number(seconds);
  return Number.isSafeInteger(total) ? total : null;
}

const tiktokFields =
  "id,title,create_time,view_count,like_count,comment_count,share_count,video_description,cover_image_url,share_url,duration,width,height,is_aigc";
const tiktokBody = z.object({
  data: z.object({
    cursor: z.int().nonnegative().optional(),
    has_more: z.boolean().optional(),
    videos: z.array(
      z.object({
        id: z.string().min(1),
        title: z.string().optional(),
        video_description: z.string().nullish(),
        cover_image_url: httpsUrl,
        share_url: httpsUrl,
        duration: z.int().nonnegative().nullish().catch(null),
        width: z.int().positive().nullish().catch(null),
        height: z.int().positive().nullish().catch(null),
        is_aigc: z.boolean().nullish(),
        create_time: z.int().nonnegative().optional(),
        share_count: count,
        view_count: count,
        like_count: count,
        comment_count: count,
      }),
    ),
  }),
});
const youtubeBody = z.object({
  items: z.array(
    z.object({
      id: z.string().min(1),
      snippet: z.object({
        description: z.string().optional(),
        thumbnails: z
          .record(z.string(), z.object({ url: httpsUrl }))
          .optional(),
        channelId: z.string(),
        title: z.string().optional(),
        publishedAt: z.iso.datetime().optional(),
      }),
      contentDetails: z.object({ duration: z.string().optional() }).optional(),
      status: z.object({
        privacyStatus: z.enum(["public", "unlisted", "private"]),
      }),
      statistics: z
        .object({ viewCount: count, likeCount: count, commentCount: count })
        .optional(),
    }),
  ),
});

const youtubeViewBody = z.object({
  items: z.array(
    z.object({
      id: z.string().min(1),
      snippet: z.object({ channelId: z.string() }),
      statistics: z.object({ viewCount: count }).optional(),
    }),
  ),
});

export async function fetchVideoViews(
  platform: Platform,
  token: string,
  accountId: string,
  ids: string[],
  signal?: AbortSignal,
): Promise<Map<string, bigint | null>> {
  if (!ids.length) return new Map();
  const headers = { authorization: `Bearer ${token}` };
  if (platform === platformSchema.enum.tiktok) {
    const body = await platformJson(
      platformEndpointSchema.enum.video_query,
      `https://open.tiktokapis.com/v2/video/query/?fields=${tiktokFields}`,
      {
        method: "POST",
        signal,
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ filters: { video_ids: ids } }),
      },
    );
    assertPlatformSuccess(body);
    return new Map(
      tiktokBody
        .parse(body)
        .data.videos.filter((row) => ids.includes(row.id))
        .map((row) => [row.id, row.view_count ?? null]),
    );
  }
  const body = await googleResult(
    platformEndpointSchema.enum.video_query,
    token,
    signal,
    (options) =>
      dataApi.videos.list(
        { part: ["snippet", "statistics"], id: ids },
        options,
      ),
  );
  return new Map(
    youtubeViewBody
      .parse(body)
      .items.filter(
        (row) => ids.includes(row.id) && row.snippet.channelId === accountId,
      )
      .map((row) => [row.id, row.statistics?.viewCount ?? null]),
  );
}

export async function fetchVideoMetrics(
  platform: Platform,
  token: string,
  accountId: string,
  ids: string[],
  signal?: AbortSignal,
) {
  const headers = { authorization: `Bearer ${token}` };
  if (platform === platformSchema.enum.tiktok) {
    // TikTok query verifies video ownership and accepts up to 20 IDs.
    const body = await platformJson(
      platformEndpointSchema.enum.video_query,
      `https://open.tiktokapis.com/v2/video/query/?fields=${tiktokFields}`,
      {
        method: "POST",
        signal,
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ filters: { video_ids: ids } }),
      },
    );
    assertPlatformSuccess(body);
    return tiktokRows(
      tiktokBody.parse(body).data.videos.filter((row) => ids.includes(row.id)),
    );
  }
  // YouTube accepts arbitrary video IDs, so verify their channel before storing statistics.
  const body = await googleResult(
    platformEndpointSchema.enum.video_query,
    token,
    signal,
    (options) =>
      dataApi.videos.list(
        {
          part: ["snippet", "statistics", "status", "contentDetails"],
          id: ids,
        },
        options,
      ),
  );
  return new Map(
    youtubeBody
      .parse(body)
      .items.filter(
        (row) =>
          ids.includes(row.id) &&
          row.snippet.channelId === accountId &&
          row.status.privacyStatus === "public",
      )
      .map((row) => [
        row.id,
        {
          platformDetails: platformVideoDetailsSchema.parse({
            description: row.snippet.description ?? null,
            coverUrl:
              row.snippet.thumbnails?.high?.url ??
              row.snippet.thumbnails?.medium?.url ??
              row.snippet.thumbnails?.default?.url ??
              null,
            shareUrl: `https://www.youtube.com/watch?v=${encodeURIComponent(row.id)}`,
            durationSeconds: durationSeconds(row.contentDetails?.duration),
            // Thumbnail dimensions describe the image. videos.list does not return the synthetic media disclosure.
            width: null,
            height: null,
            isAigc: null,
          }),
          shareCount: null,
          platformTitle: row.snippet.title || null,
          platformPublishedAt: row.snippet.publishedAt
            ? new Date(row.snippet.publishedAt)
            : null,
          viewCount: row.statistics?.viewCount ?? null,
          likeCount: row.statistics?.likeCount ?? null,
          commentCount: row.statistics?.commentCount ?? null,
        },
      ]),
  );
}

function tiktokRows(videos: z.infer<typeof tiktokBody>["data"]["videos"]) {
  return new Map(
    videos.map((row) => [
      row.id,
      {
        platformDetails: platformVideoDetailsSchema.parse({
          description: row.video_description ?? null,
          coverUrl: row.cover_image_url ?? null,
          shareUrl: row.share_url ?? null,
          durationSeconds: row.duration ?? null,
          width: row.width ?? null,
          height: row.height ?? null,
          isAigc: row.is_aigc ?? null,
        }),
        shareCount: row.share_count ?? null,
        platformTitle: row.title || null,
        platformPublishedAt: row.create_time
          ? new Date(row.create_time * 1000)
          : null,
        viewCount: row.view_count ?? null,
        likeCount: row.like_count ?? null,
        commentCount: row.comment_count ?? null,
      },
    ]),
  );
}

const playlist = z.object({
  nextPageToken: z.string().min(1).optional(),
  items: z.array(
    z.object({ contentDetails: z.object({ videoId: z.string().min(1) }) }),
  ),
});

export async function fetchPublicPage(
  platform: Platform,
  token: string,
  accountId: string,
  uploads: string | undefined,
  cursor: string | null,
  signal: AbortSignal,
) {
  if (platform === platformSchema.enum.tiktok) {
    const body = await platformJson(
      platformEndpointSchema.enum.video_list,
      `https://open.tiktokapis.com/v2/video/list/?fields=${tiktokFields}`,
      {
        method: "POST",
        signal,
        headers: {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          max_count: 20,
          cursor: cursor ? Number(cursor) : undefined,
        }),
      },
    );
    assertPlatformSuccess(body);
    const { data } = tiktokBody.parse(body);
    if (data.has_more && !data.cursor) throw new Error("Missing TikTok cursor");
    return {
      next: data.has_more ? String(data.cursor) : null,
      items: tiktokRows(data.videos),
    };
  }
  if (!uploads) throw new Error("Missing uploads playlist");
  const page = playlist.parse(
    await googleResult(
      platformEndpointSchema.enum.video_list,
      token,
      signal,
      (options) =>
        dataApi.playlistItems.list(
          {
            part: ["contentDetails"],
            playlistId: uploads,
            maxResults: 50,
            pageToken: cursor ?? undefined,
          },
          options,
        ),
    ),
  );
  const ids = page.items.map((row) => row.contentDetails.videoId);
  const items = ids.length
    ? await fetchVideoMetrics(platform, token, accountId, ids, signal)
    : new Map<string, never>();
  return { next: page.nextPageToken ?? null, items };
}
