import { Readable } from "node:stream";
import { setTimeout as sleep } from "node:timers/promises";
import {
  creatorInfoSchema,
  WORKER_FAILURE_CODES as failure,
  type PlatformParams,
  platformEndpointSchema,
  platformSchema,
  publishCoverBytes,
  publishFields,
  publishReadPlan,
  tiktokText,
  tiktokVisibilitySchema,
} from "@tikhub/shared";
import { z } from "zod";
import { dataApi, googleResult } from "./google-client.js";
import {
  assertPlatformSuccess,
  PlatformRequestError,
  platformJson,
} from "./oauth.js";

import { measuredRequest } from "./traffic.js";

const endpoint = platformEndpointSchema.enum;
type Media = {
  size: number;
  mimeType: string;
  read: (
    start: number,
    end: number,
    signal: AbortSignal,
  ) => Promise<ReadableStream<Uint8Array>>;
};
type Copy = {
  caption: string | null;
  hashtags: string[] | null;
  title: string | null;
  description: string | null;
  tags: string[] | null;
  platformParams: PlatformParams;
};
type Platform = keyof PlatformParams;

const tiktokBase = "https://open.tiktokapis.com/v2/post/publish";
const youtubeBase = "https://www.googleapis.com";
const bearer = (token: string) => ({ authorization: `Bearer ${token}` });
const json = (token: string, body: object) => ({
  method: "POST",
  headers: { ...bearer(token), "content-type": "application/json" },
  body: JSON.stringify(body),
});

async function transfer(url: string, media: Media, start: number, end: number) {
  const signal = AbortSignal.timeout(90_000);
  const target = new URL(url);
  if (target.protocol !== "https:" || target.username || target.password)
    throw new Error("Invalid platform upload URL");
  const body = await media.read(start, end, signal);
  try {
    const request: RequestInit & { duplex: "half" } = {
      method: "PUT",
      body,
      duplex: "half",
      redirect: "error",
      signal,
      headers: {
        "content-type": media.mimeType,
        "content-length": String(end - start + 1),
        "content-range": `bytes ${start}-${end}/${media.size}`,
      },
    };
    return await measuredRequest(endpoint.video_chunk).send(target, request);
  } finally {
    if (!body.locked) await body.cancel().catch(() => undefined);
  }
}

const tikTokEnvelope = z.object({
  error: z.object({ code: z.string() }),
  data: z.unknown().optional(),
});
const publishEndpoints = {
  "creator_info/query": endpoint.creator_info,
  "video/init": endpoint.publish_init,
  "status/fetch": endpoint.publish_status,
};
async function tiktokJson(
  path: keyof typeof publishEndpoints,
  token: string,
  body: object,
) {
  const result = await platformJson(
    publishEndpoints[path],
    `${tiktokBase}/${path}/`,
    json(token, body),
    async (response) =>
      JSON.parse(
        await response.text(),
        (_key: string, value: unknown, context?: { source?: string }) =>
          typeof value === "number" &&
          Number.isInteger(value) &&
          !Number.isSafeInteger(value)
            ? (context?.source ?? value)
            : value,
      ),
  );
  assertPlatformSuccess(result);
  return tikTokEnvelope.parse(result).data;
}

const tiktokPrivacy = {
  private: "SELF_ONLY",
  friends: "MUTUAL_FOLLOW_FRIENDS",
  followers: "FOLLOWER_OF_CREATOR",
  public: "PUBLIC_TO_EVERYONE",
};

export async function queryCreator(token: string) {
  const info = z
    .object({
      creator_nickname: z.string().min(1),
      privacy_level_options: z.array(z.string()),
      comment_disabled: z.boolean(),
      duet_disabled: z.boolean(),
      stitch_disabled: z.boolean(),
      max_video_post_duration_sec: z.int().positive(),
    })
    .parse(await tiktokJson("creator_info/query", token, {}));
  return creatorInfoSchema.parse({
    nickname: info.creator_nickname,
    visibility: tiktokVisibilitySchema.options.filter((key) =>
      info.privacy_level_options.includes(tiktokPrivacy[key]),
    ),
    commentDisabled: info.comment_disabled,
    duetDisabled: info.duet_disabled,
    stitchDisabled: info.stitch_disabled,
    maxDurationSeconds: info.max_video_post_duration_sec,
  });
}

export async function checkCreator(
  platform: Platform,
  token: string,
  params: PlatformParams,
  copy: Omit<Copy, "platformParams">,
  duration: number | null,
) {
  const creator =
    platform === platformSchema.enum.tiktok
      ? await queryCreator(token)
      : undefined;
  if (publishFields(platform, params, copy, duration, creator).length)
    throw new PlatformRequestError(400);
}

async function submitTikTok(token: string, media: Media, copy: Copy) {
  const params = copy.platformParams.tiktok;
  if (!params || media.size > 64_000_000 * 1000)
    throw new PlatformRequestError(400);
  // TikTok counts complete chunks and requires any trailing bytes to join the final chunk.
  const privacy = tiktokPrivacy[params.visibility];
  const { chunkSize, chunks } = publishReadPlan(
    platformSchema.enum.tiktok,
    media.size,
  );
  if (chunks > 1000) throw new PlatformRequestError(400);
  const { publish_id, upload_url } = z
    .object({ publish_id: z.string().min(1), upload_url: z.url() })
    .parse(
      await tiktokJson("video/init", token, {
        post_info: {
          title: tiktokText(copy.caption, copy.hashtags) || undefined,
          video_cover_timestamp_ms: params.coverTimestampMs,
          is_aigc: params.isAigc ?? false,
          privacy_level: privacy,
          disable_comment: params.disableComments,
          disable_duet: params.disableDuet,
          disable_stitch: params.disableStitch,
          brand_content_toggle: params.brandContent ?? false,
          brand_organic_toggle: params.brandOrganic ?? false,
        },
        source_info: {
          source: "FILE_UPLOAD",
          video_size: media.size,
          chunk_size: chunkSize,
          total_chunk_count: chunks,
        },
      }),
    );
  for (let index = 0; index < chunks; index++) {
    const last = index === chunks - 1;
    const response = await transfer(
      upload_url,
      media,
      index * chunkSize,
      last ? media.size - 1 : (index + 1) * chunkSize - 1,
    ).catch((error: unknown) => {
      // A lost final acknowledgement can still result in a post. Poll this ID only.
      if (last) return null;
      throw error;
    });
    if (!response) return publish_id;
    await response.body?.cancel();
    if (last) return publish_id;
    if (response.status !== 206)
      throw new Error("TikTok upload acknowledgement is incomplete");
  }
  return publish_id;
}

async function submitYouTube(token: string, media: Media, copy: Copy) {
  const params = copy.platformParams.youtube;
  if (!params || !copy.title) throw new PlatformRequestError(400);
  const paid = params.hasPaidProductPlacement;
  const part =
    paid === undefined
      ? "snippet,status"
      : "snippet,status,paidProductPlacementDetails";
  const session = await measuredRequest(endpoint.publish_init).send(
    `${youtubeBase}/upload/youtube/v3/videos?uploadType=resumable&part=${part}&notifySubscribers=${params.notifySubscribers ?? true}`,
    {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
      headers: {
        ...bearer(token),
        "content-type": "application/json",
        "x-upload-content-length": String(media.size),
        "x-upload-content-type": media.mimeType,
      },
      body: JSON.stringify({
        ...(paid === undefined
          ? {}
          : { paidProductPlacementDetails: { hasPaidProductPlacement: paid } }),
        snippet: {
          title: copy.title,
          description: copy.description ?? "",
          tags: copy.tags?.length ? copy.tags : undefined,
          categoryId: params.categoryId,
          defaultLanguage: params.defaultLanguage,
          defaultAudioLanguage: params.defaultAudioLanguage,
        },
        status: {
          embeddable: params.embeddable,
          privacyStatus: params.visibility,
          containsSyntheticMedia:
            params.containsSyntheticMedia === true ? true : undefined,
          selfDeclaredMadeForKids: params.madeForKids,
        },
      }),
    },
  );
  const url = session.headers.get("location");
  await session.body?.cancel();
  if (!session.ok) throw new PlatformRequestError(session.status);
  if (!url) throw new Error("Missing YouTube upload session");
  return uploadYouTubeChunks(url, media);
}

// Recover only within the original HTTPS session. Never repeat videos.insert after an ambiguous PUT.
async function uploadYouTubeChunks(url: string, media: Media) {
  const target = new URL(url);
  if (target.protocol !== "https:" || target.username || target.password)
    throw new Error("Invalid upload session");
  const { chunkSize: part } = publishReadPlan(
    platformSchema.enum.youtube,
    media.size,
  );
  let start = 0;
  let probes = 0;
  while (start < media.size) {
    const end = Math.min(start + part, media.size) - 1;
    let response = await transfer(url, media, start, end).catch(() => null);
    while (true) {
      if (response?.ok) {
        const result = z
          .object({ id: z.string().min(1) })
          .safeParse(await response.json().catch(() => null));
        if (result.success) return result.data.id;
      } else if (response && response.status !== 408 && response.status < 500)
        break;
      else await response?.body?.cancel();
      if (++probes > 3)
        throw new Error("YouTube upload confirmation unavailable");
      await sleep(250 * 2 ** (probes - 1));
      response = await measuredRequest(endpoint.video_chunk)
        .send(target, {
          method: "PUT",
          redirect: "error",
          signal: AbortSignal.timeout(12000),
          headers: {
            "content-length": "0",
            "content-range": `bytes */${media.size}`,
          },
        })
        .catch(() => null);
    }
    const range = response.headers.get("range");
    await response.body?.cancel();
    if (response.status !== 308) break;
    const match = range?.match(/^bytes=0-(\d+)$/i);
    const next = range === null ? 0 : match ? Number(match[1]) + 1 : -1;
    if (next < start || next > end + 1 || next >= media.size) break;
    if (next === start && ++probes > 3) break;
    start = next;
  }
  throw new Error("YouTube upload acknowledgement is incomplete");
}

export function submitMedia(
  platform: Platform,
  token: string,
  media: Media,
  copy: Copy,
) {
  return platform === platformSchema.enum.tiktok
    ? submitTikTok(token, media, copy)
    : submitYouTube(token, media, copy);
}

export function publicationFailure(reason?: string) {
  switch (reason) {
    case "video_pull_failed":
    case "processingFailed":
    case "uploadAborted":
    case "transcodeFailed":
    case "uploadFailed":
      return failure.VIDEO_PROCESSING_FAILED;
    case "video_format_check_failed":
    case "video_frame_rate_check_failed":
    case "video_duration_check_failed":
    case "video_resolution_check_failed":
    case "codec":
    case "invalidFile":
    case "invalidFormat":
    case "conversion":
    case "videoCodec":
    case "emptyFile":
    case "tooLong":
      return failure.VIDEO_FORMAT_REJECTED;
    case "scope_not_authorized":
      return failure.REAUTHORIZATION_REQUIRED;
    case "spam_risk_too_many_posts":
    case "dailyLimitExceeded":
      return failure.VIDEO_POSTING_LIMIT;
    case "duplicate":
      return failure.VIDEO_DUPLICATE;
    case "spam_risk":
    case "spam_risk_text":
    case "spam_risk_user_banned_from_posting":
    case "copyright":
    case "termsOfUse":
    case "inappropriate":
    case "legal":
    case "trademark":
    case "uploaderAccountClosed":
    case "uploaderAccountSuspended":
      return failure.VIDEO_POLICY_REJECTED;
    default:
      return failure.PLATFORM_REJECTED_PUBLICATION;
  }
}
type PublicationCheck = {
  errorCode?: ReturnType<typeof publicationFailure>;
  publicConfirmed?: boolean;
  state: "pending" | "failed" | "complete";
  url?: string;
  postId?: string;
};

export async function checkPublication(
  platform: Platform,
  token: string,
  id: string,
  publicPost: boolean,
  signal?: AbortSignal,
): Promise<PublicationCheck> {
  if (platform === platformSchema.enum.tiktok) {
    const result = z
      .object({
        status: z.string(),
        fail_reason: z.string().optional(),
        publicaly_available_post_id: z
          .array(z.union([z.string(), z.int()]))
          .optional(),
      })
      .parse(await tiktokJson("status/fetch", token, { publish_id: id }));
    if (result.status === "FAILED")
      return {
        state: "failed",
        errorCode: publicationFailure(result.fail_reason),
      };
    if (result.status === "PUBLISH_COMPLETE") {
      const postId = result.publicaly_available_post_id?.[0];

      return {
        state: "complete",
        publicConfirmed: publicPost && postId !== undefined,
        postId: postId === undefined ? undefined : String(postId),
      };
    }
    return { state: "pending" };
  }
  const result = z
    .object({
      items: z.array(
        z.object({
          processingDetails: z
            .object({
              processingStatus: z.string(),
              processingFailureReason: z.string().optional(),
            })
            .optional(),
          status: z.object({
            uploadStatus: z.string(),
            failureReason: z.string().optional(),
            rejectionReason: z.string().optional(),
            privacyStatus: z.string(),
          }),
        }),
      ),
    })
    .parse(
      await googleResult(endpoint.publish_status, token, signal, (options) =>
        dataApi.videos.list(
          { part: ["processingDetails", "status"], id: [id] },
          options,
        ),
      ),
    ).items[0];
  if (!result) return { state: "pending" };
  if (
    ["failed", "rejected", "deleted"].includes(result.status.uploadStatus) ||
    ["failed", "terminated"].includes(
      result.processingDetails?.processingStatus ?? "",
    )
  )
    return {
      state: "failed",
      errorCode: publicationFailure(
        result.status.rejectionReason ??
          result.status.failureReason ??
          result.processingDetails?.processingFailureReason,
      ),
    };
  if (
    result.processingDetails?.processingStatus === "succeeded" ||
    result.status.uploadStatus === "processed"
  )
    return {
      state: "complete",
      publicConfirmed: publicPost && result.status.privacyStatus === "public",
      url: `https://www.youtube.com/watch?v=${encodeURIComponent(id)}`,
    };
  return { state: "pending" };
}

// A thumbnail upload is repeatable for the same immutable video/cover pair. Never restart videos.insert here.
export async function setYoutubeThumbnail(
  token: string,
  id: string,
  bytes: Uint8Array,
  mime: string,
  signal: AbortSignal,
) {
  if (
    !id ||
    bytes.length === 0 ||
    bytes.length > publishCoverBytes ||
    !["image/jpeg", "image/png"].includes(mime)
  )
    throw new PlatformRequestError(400);
  await googleResult(
    endpoint.thumbnail,
    token,
    signal,
    (options) =>
      dataApi.thumbnails.set(
        {
          videoId: id,
          media: { mimeType: mime, body: Readable.from([bytes]) },
        },
        options,
      ),
    20_000,
  );
}
