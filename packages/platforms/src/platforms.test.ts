import {
  type PlatformSample,
  platformEndpointSchema,
  platformSchema,
  WORKER_FAILURE_CODES,
} from "@tikhub/shared";
import { afterEach, expect, it, vi } from "vitest";
import {
  checkPublication,
  observePlatformRequests,
  platformAdapters,
  queryCreator,
  setYoutubeThumbnail,
  submitMedia,
} from "./index.js";

afterEach(() => vi.unstubAllGlobals());

const client = {
  clientId: "test-id",
  clientSecret: "test-secret",
  redirectUri: "https://example.test/callback",
};
const { tiktok, youtube } = platformSchema.enum;
it.each([
  {
    platform: tiktok,
    idParam: "client_key",
    reply: {
      error: { code: "ok" },
      data: {
        user: { open_id: "id", display_name: "Account", likes_count: 7 },
      },
    },
    metrics: { totalViews: null, totalLikes: 7, followerCount: null },
  },
  {
    platform: youtube,
    idParam: "client_id",
    reply: {
      items: [
        {
          id: "id",
          snippet: { title: "Account" },
          statistics: { viewCount: "0" },
        },
      ],
    },
    metrics: { totalViews: 0, totalLikes: null, followerCount: null },
  },
])(
  "exchanges code and preserves unavailable $platform metrics",
  async ({ platform, idParam, reply, metrics }) => {
    const mock = vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(
        Response.json({
          access_token: "access",
          refresh_token: "refresh",
          expires_in: 3600,
        }),
      )
      .mockResolvedValueOnce(Response.json(reply));
    vi.stubGlobal("fetch", mock);
    const adapter = platformAdapters[platform];
    const auth = adapter.authorize(client, "state", "challenge");
    expect(auth.searchParams.get(idParam)).toBe(client.clientId);
    expect(auth.searchParams.get("state")).toBe("state");
    expect(auth.searchParams.get("redirect_uri")).toBe(client.redirectUri);
    expect(
      (await adapter.exchange(client, "code", "verifier")).accessToken,
    ).toBe("access");
    expect(
      new URLSearchParams(String(mock.mock.calls[0][1]?.body)).get("code"),
    ).toBe("code");
    await expect(adapter.identity("access")).resolves.toMatchObject({
      platformAccountId: "id",
      ...metrics,
    });
  },
);

it("separates TikTok completion from public moderation and preserves the exact platform ID", async () => {
  const response = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        error: { code: "ok" },
        data: { status: "PUBLISH_COMPLETE" },
      }),
    )
    .mockResolvedValueOnce(
      new Response(
        '{"error":{"code":"ok"},"data":{"status":"PUBLISH_COMPLETE","publicaly_available_post_id":[7523643324111222333]}}',
      ),
    );
  vi.stubGlobal("fetch", response);
  expect(
    await checkPublication(tiktok, "test-access", "test-publish", true),
  ).toEqual({ state: "complete", publicConfirmed: false });
  expect(
    await checkPublication(tiktok, "test-access", "test-publish", true),
  ).toEqual({
    state: "complete",
    publicConfirmed: true,
    postId: "7523643324111222333",
  });
});

it("streams a TikTok upload in sequential exact ranges", async () => {
  const send = vi.fn(async (url: URL, init: RequestInit) => {
    if (url.toString().includes("/video/init/")) {
      expect(JSON.parse(String(init.body))).toMatchObject({
        post_info: {
          title: "Fixture #demo",
          privacy_level: "SELF_ONLY",
          video_cover_timestamp_ms: 0,
          is_aigc: true,
          brand_organic_toggle: true,
        },
        source_info: { chunk_size: 20_000_000, total_chunk_count: 2 },
      });
      return Response.json({
        error: { code: "ok" },
        data: {
          publish_id: "test-publish",
          upload_url: "https://upload.example.test/part",
        },
      });
    }
    const range = new Headers(init.headers).get("content-range");
    expect(init.body).toBeInstanceOf(ReadableStream);
    return new Response(null, {
      status: range === "bytes 0-19999999/45000000" ? 206 : 201,
    });
  });
  vi.stubGlobal("fetch", send);
  const read = vi.fn(
    async (_start: number, _end: number, _signal: AbortSignal) =>
      new ReadableStream<Uint8Array>({
        start(controller) {
          controller.close();
        },
      }),
  );
  const samples: PlatformSample[] = [];
  await expect(
    observePlatformRequests(
      async (rows) => {
        samples.push(...rows);
      },
      () =>
        submitMedia(
          tiktok,
          "test-access",
          { size: 45_000_000, mimeType: "video/mp4", read },
          {
            caption: "Fixture",
            hashtags: ["demo"],
            title: null,
            description: null,
            tags: null,
            platformParams: {
              tiktok: {
                visibility: "private",
                disableComments: true,
                disableDuet: true,
                disableStitch: true,
                isAigc: true,
                coverTimestampMs: 0,
                commercialContent: true,
                brandOrganic: true,
                consentConfirmed: true,
              },
            },
          },
        ),
    ),
  ).resolves.toBe("test-publish");
  const { publish_init, video_chunk } = platformEndpointSchema.enum;
  expect(samples.map((row) => row.endpoint)).toEqual([
    publish_init,
    video_chunk,
    video_chunk,
  ]);
  expect(read.mock.calls.map((args) => args.slice(0, 2))).toEqual([
    [0, 19_999_999],
    [20_000_000, 44_999_999],
  ]);
});

it("reports TikTok revocation errors carried in successful HTTP responses", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({ error: { code: "access_token_invalid" } }),
      )
      .mockResolvedValueOnce(Response.json({ error: "invalid_grant" })),
  );
  await expect(
    platformAdapters.tiktok.identity("expired"),
  ).rejects.toMatchObject({ code: "access_token_invalid" });
  await expect(
    platformAdapters.tiktok.refresh(client, "revoked"),
  ).rejects.toMatchObject({ code: "invalid_grant" });
});

it("maps only known creator options and preserves interaction limits", async () => {
  vi.stubGlobal("fetch", async () =>
    Response.json({
      error: { code: "ok" },
      data: {
        creator_nickname: "Creator",
        privacy_level_options: ["SELF_ONLY", "unknown"],
        comment_disabled: true,
        duet_disabled: false,
        stitch_disabled: true,
        max_video_post_duration_sec: 20,
      },
    }),
  );
  expect(await queryCreator("token")).toEqual({
    nickname: "Creator",
    visibility: ["private"],
    commentDisabled: true,
    duetDisabled: false,
    stitchDisabled: true,
    maxDurationSeconds: 20,
  });
});
it("surfaces thumbnail refusal without initiating a video upload", async () => {
  const send = vi.fn(
    async (_url: URL, _init: RequestInit) =>
      new Response(null, { status: 403 }),
  );
  vi.stubGlobal("fetch", send);
  await expect(
    setYoutubeThumbnail(
      "token",
      "video",
      new Uint8Array([1]),
      "image/png",
      new AbortController().signal,
    ),
  ).rejects.toThrow();
  expect(send).toHaveBeenCalledOnce();
  const [url, init] = send.mock.calls[0];
  expect(url.pathname).toBe("/upload/youtube/v3/thumbnails/set");
  expect(url.searchParams.get("videoId")).toBe("video");
  expect(init.method).toBe("POST");
});

it("sends YouTube audience and synthetic media choices without mixing the thumbnail into video metadata", async () => {
  const send = vi.fn(async (_url: string, init: RequestInit) =>
    init.method === "POST"
      ? new Response(null, {
          headers: { location: "https://upload.example.test/video" },
        })
      : Response.json({ id: "accepted-id" }),
  );
  vi.stubGlobal("fetch", send);
  const result = await submitMedia(
    youtube,
    "token",
    {
      mimeType: "video/mp4",
      size: 4,
      read: async () =>
        new ReadableStream({
          start(c) {
            c.close();
          },
        }),
    },
    {
      caption: null,
      hashtags: null,
      title: "Title",
      description: "Description",
      tags: [],
      platformParams: {
        youtube: {
          visibility: "unlisted",
          madeForKids: false,
          containsSyntheticMedia: false,
          coverTimestampMs: 0,
        },
      },
    },
  );
  expect(result).toBe("accepted-id");
  expect(
    new URL(send.mock.calls[0][0]).searchParams.get("notifySubscribers"),
  ).toBe("true");
  expect(JSON.parse(String(send.mock.calls[0][1].body))).toEqual({
    snippet: {
      title: "Title",
      description: "Description",
    },
    status: {
      privacyStatus: "unlisted",
      selfDeclaredMadeForKids: false,
    },
  });
  expect(send).toHaveBeenCalledTimes(2);
});

it.each([true, false])(
  "recovers the original YouTube session after a lost response (already complete: %s)",
  async (complete) => {
    const send = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(null, {
          headers: { location: "https://upload.example.test/session" },
        }),
      )
      .mockRejectedValueOnce(new TypeError("disconnected"))
      .mockResolvedValueOnce(
        complete
          ? Response.json({ id: "same-video" })
          : new Response(null, {
              status: 308,
              headers: { range: "bytes=0-1" },
            }),
      )
      .mockResolvedValueOnce(Response.json({ id: "same-video" }));
    vi.stubGlobal("fetch", send);
    const read = vi.fn(
      async () =>
        new ReadableStream<Uint8Array>({
          start(c) {
            c.close();
          },
        }),
    );
    const id = await submitMedia(
      youtube,
      "token",
      { mimeType: "video/mp4", size: 4, read },
      {
        caption: null,
        hashtags: null,
        title: "Title",
        description: "",
        tags: ["sample"],
        platformParams: {
          youtube: {
            categoryId: "22",
            visibility: "public",
            madeForKids: false,
            defaultLanguage: "en",
            defaultAudioLanguage: "zh",
            notifySubscribers: false,
            embeddable: false,
            containsSyntheticMedia: true,
            hasPaidProductPlacement: false,
          },
        },
      },
    );
    expect(id).toBe("same-video");
    const [[url, init], , ...remaining] = send.mock.calls;
    expect(new URL(url).searchParams.get("notifySubscribers")).toBe("false");
    expect(new URL(url).searchParams.get("part")).toContain(
      "paidProductPlacementDetails",
    );
    expect(JSON.parse(init.body)).toMatchObject({
      snippet: {
        tags: ["sample"],
        categoryId: "22",
        defaultLanguage: "en",
        defaultAudioLanguage: "zh",
      },
      status: { embeddable: false, containsSyntheticMedia: true },
      paidProductPlacementDetails: { hasPaidProductPlacement: false },
    });
    expect(
      remaining.map(([target, req]) => [
        String(target),
        req.method,
        new Headers(req.headers).get("content-range"),
      ]),
    ).toEqual([
      ["https://upload.example.test/session", "PUT", "bytes */4"],
      ...(complete
        ? []
        : [["https://upload.example.test/session", "PUT", "bytes 2-3/4"]]),
    ]);
    expect(read).toHaveBeenCalledTimes(complete ? 1 : 2);
  },
);
it("polls the initialized TikTok post when the last upload reply is lost", async () => {
  const send = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json({
        error: { code: "ok" },
        data: {
          publish_id: "existing",
          upload_url: "https://upload.example.test/post",
        },
      }),
    )
    .mockRejectedValueOnce(new TypeError("disconnect"));
  vi.stubGlobal("fetch", send);
  await expect(
    submitMedia(
      tiktok,
      "token",
      {
        size: 4,
        mimeType: "video/mp4",
        read: async () => new ReadableStream<Uint8Array>(),
      },
      {
        caption: "",
        title: null,
        hashtags: null,
        tags: null,
        description: null,
        platformParams: {
          tiktok: {
            visibility: "public",
            disableComments: true,
            disableDuet: false,
            disableStitch: true,
          },
        },
      },
    ),
  ).resolves.toBe("existing");
  const { post_info } = JSON.parse(String(send.mock.calls[0]?.[1].body));
  expect(post_info).toMatchObject({
    disable_comment: true,
    disable_duet: false,
    disable_stitch: true,
    is_aigc: false,
    brand_content_toggle: false,
    brand_organic_toggle: false,
  });
  expect(post_info).not.toHaveProperty("title");
  expect(send).toHaveBeenCalledTimes(2);
});
it("maps only known rejection reasons and never returns platform error bodies", async () => {
  vi.stubGlobal(
    "fetch",
    vi
      .fn()
      .mockResolvedValueOnce(
        Response.json({
          error: { code: "ok" },
          data: { status: "FAILED", fail_reason: "spam_risk_too_many_posts" },
        }),
      )
      .mockResolvedValueOnce(
        Response.json({
          items: [
            {
              status: {
                uploadStatus: "rejected",
                privacyStatus: "private",
                rejectionReason: "hidden secret",
              },
            },
          ],
        }),
      ),
  );
  expect(await checkPublication(tiktok, "token", "post", true)).toEqual({
    state: "failed",
    errorCode: WORKER_FAILURE_CODES.VIDEO_POSTING_LIMIT,
  });
  expect(await checkPublication(youtube, "token", "post", true)).toEqual({
    state: "failed",
    errorCode: WORKER_FAILURE_CODES.PLATFORM_REJECTED_PUBLICATION,
  });
});

it.each(["quotaExceeded", "forbidden"])(
  "classifies YouTube %s on both publishing endpoints",
  async (reason) => {
    const send = vi.fn(async () =>
      Response.json(
        { error: { code: 403, errors: [{ reason }] } },
        { status: 403 },
      ),
    );
    vi.stubGlobal("fetch", send);
    const samples: PlatformSample[] = [];
    for (const run of [
      () => checkPublication(youtube, "token", "video", true),
      () =>
        setYoutubeThumbnail(
          "token",
          "video",
          new Uint8Array([1]),
          "image/jpeg",
          new AbortController().signal,
        ),
    ]) {
      await expect(
        observePlatformRequests(
          async (rows) => {
            samples.push(...rows);
          },
          async () => {
            await run();
          },
        ),
      ).rejects.toMatchObject(
        reason === "quotaExceeded"
          ? { status: 429, code: "rate_limit_exceeded" }
          : { status: 403 },
      );
    }
    expect(send).toHaveBeenCalledTimes(2);
    expect(samples.map((s) => s.endpoint)).toEqual([
      platformEndpointSchema.enum.publish_status,
      platformEndpointSchema.enum.thumbnail,
    ]);
    expect(samples.every((s) => s.outcome === "limited")).toBe(
      reason === "quotaExceeded",
    );
  },
);

it("uploads unchanged thumbnail bytes with the original MIME, timeout and cancellation", async () => {
  const controller = new AbortController();
  const bytes = new Uint8Array([255, 216, 0, 254]);
  const timeout = vi.spyOn(AbortSignal, "timeout");
  const send = vi.fn(async (_url: URL, init: RequestInit) => {
    expect(new Headers(init.headers).get("content-type")).toBe("image/jpeg");
    expect(await new Response(init.body).bytes()).toEqual(bytes);
    expect(init.signal?.aborted).toBe(false);
    controller.abort();
    expect(init.signal?.aborted).toBe(true);
    return Response.json({});
  });
  vi.stubGlobal("fetch", send);
  try {
    await setYoutubeThumbnail(
      "token",
      "video",
      bytes,
      "image/jpeg",
      controller.signal,
    );
    expect(timeout).toHaveBeenCalledWith(20000);
    expect(send).toHaveBeenCalledOnce();
  } finally {
    timeout.mockRestore();
  }
});

it("never retries a transient YouTube status or thumbnail failure", async () => {
  const send = vi.fn(async () => Response.json({}, { status: 503 }));
  vi.stubGlobal("fetch", send);
  await expect(
    checkPublication(youtube, "token", "video", true),
  ).rejects.toMatchObject({ status: 503 });
  expect(send).toHaveBeenCalledOnce();
  await expect(
    setYoutubeThumbnail(
      "token",
      "video",
      new Uint8Array([0]),
      "image/png",
      new AbortController().signal,
    ),
  ).rejects.toMatchObject({ status: 503 });
  expect(send).toHaveBeenCalledTimes(2);
});
