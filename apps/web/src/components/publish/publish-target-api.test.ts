import {
  ERROR_CODES,
  type PublishSubmit,
  platformSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import { afterEach, expect, it, vi } from "vitest";
import { publishTargets } from "./publish-target-api";

const state = publishStatusSchema.enum;
const batchId = "batch";
const target: PublishSubmit["targets"][number] = {
  id: "target",
  mediaFileId: "clip",
  socialAccountId: "account",
  copy: { title: "Title" },
  platformParams: {},
  scheduledAt: null,
  scheduleTimeZone: null,
};

afterEach(() => vi.unstubAllGlobals());

it("posts the batch directly to POST /api/publish", async () => {
  const now = new Date().toISOString();
  const created = {
    ...target,
    batchId,
    version: 1,
    platform: platformSchema.enum.youtube,
    status: state.queued,
    quotaUtcDate: now.slice(0, 10),
    retryOfId: null,
    updatedAt: now,
  };
  const request = vi.fn<typeof fetch>().mockResolvedValueOnce(
    Response.json({
      ok: true,
      data: {
        batchId,
        results: [{ id: target.id, target: created }],
      },
    }),
  );
  vi.stubGlobal("fetch", request);
  const response = await publishTargets(batchId, [target]);
  expect(response).toEqual({
    batchId,
    results: [{ id: target.id, target: created }],
  });
  expect(
    request.mock.calls.map(([url, options]) => [url, options?.method ?? "GET"]),
  ).toEqual([["/api/publish", "POST"]]);
});

it("checks each target after losing a publish response and never posts twice", async () => {
  const targets = [
    target,
    { ...target, id: "review", socialAccountId: "account-2" },
  ];
  const now = new Date().toISOString();
  const history = {
    id: target.id,
    batchId,
    version: 1,
    userId: "member",
    mediaFileId: target.mediaFileId,
    socialAccountId: target.socialAccountId,
    platform: platformSchema.enum.youtube,
    title: "Title",
    description: "",
    tags: [],
    copy: target.copy,
    platformParams: {},
    targetPlatformParams: {},
    scheduledAt: now,
    scheduleTimeZone: null,
    quotaDate: now.slice(0, 10),
    platformPostId: null,
    platformPostUrl: null,
    errorCode: null,
    errorMessage: null,
    publishedAt: null,
    createdAt: now,
    updatedAt: now,
  };
  const request = vi
    .fn<typeof fetch>()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(
      Response.json({ ok: true, data: { ...history, status: state.queued } }),
    )
    .mockResolvedValueOnce(
      Response.json({
        ok: true,
        data: {
          ...history,
          id: "review",
          socialAccountId: "account-2",
          status: state.manual_review,
        },
      }),
    );
  vi.stubGlobal("fetch", request);
  const { results } = await publishTargets(batchId, targets);
  expect(results).toMatchObject([
    { id: target.id, target: { status: state.queued } },
    { id: "review", error: { code: ERROR_CODES.PUBLISH_TARGET_CONFLICT } },
  ]);
  expect(
    request.mock.calls.map(([url, options]) => [url, options?.method ?? "GET"]),
  ).toEqual([
    ["/api/publish", "POST"],
    ...targets.map((item) => [`/api/publish/${item.id}`, "GET"]),
  ]);
});
