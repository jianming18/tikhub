import {
  billablePublishStatuses,
  ERROR_CODES,
  type PublishTarget,
  platformSchema,
  publishStatusSchema,
} from "@tikhub/shared";
import { expect, it } from "vitest";
import { assessTarget } from "./publish-target-validation.js";

const now = new Date("2026-12-15T12:00:00Z");
const base: PublishTarget = {
  id: "target",
  batchId: "batch",
  version: 1,
  mediaFileId: "video",
  socialAccountId: "account",
  platform: platformSchema.enum.youtube,
  status: publishStatusSchema.enum.draft,
  copy: { title: "Test" },
  platformParams: {
    youtube: { visibility: "private", categoryId: "22", madeForKids: false },
  },
  scheduledAt: "2026-12-15T23:59:00Z",
  scheduleTimeZone: "America/New_York",
  quotaUtcDate: null,
  retryOfId: null,
  updatedAt: now.toISOString(),
};
const sources = { mediaReady: true, accountReady: true };

it("assigns UTC dates and rejects incomplete targets", async () => {
  const assess = (change: Partial<PublishTarget>) =>
    assessTarget({ ...base, ...change }, sources, now).item;
  const incomplete = assess({
    id: "incomplete",
    platformParams: { youtube: { visibility: "private", categoryId: "22" } },
  });
  const first = assess({ id: "first" });
  const nextDay = assess({ id: "next", scheduledAt: "2026-12-16T00:01:00Z" });
  expect(nextDay.quotaUtcDate).not.toBe(first.quotaUtcDate);
  expect(incomplete.blockers).toContainEqual({
    code: ERROR_CODES.VALIDATION_ERROR,
    field: "platformParams.youtube.madeForKids",
  });
  expect(first.blockers).toEqual([]);
  expect(nextDay.blockers).toEqual([]);
});

it("checks source readiness and TikTok declarations for the individual target", () => {
  const { item } = assessTarget(
    {
      ...base,
      platform: platformSchema.enum.tiktok,
      copy: { caption: "Test" },
      platformParams: {
        tiktok: {
          visibility: "private",
          disableComments: true,
          disableDuet: true,
          disableStitch: true,
          commercialContent: true,
          brandContent: true,
        },
      },
    },
    { mediaReady: false, accountReady: false },
    now,
  );
  expect(item.blockers.map(({ field }) => field)).toEqual([
    "mediaFileId",
    "socialAccountId",
    "platformParams.tiktok.visibility",
  ]);
});

it("excludes draft, failed and cancelled targets from the shared quota states", () => {
  const { draft, failed, cancelled, queued, manual_review } =
    publishStatusSchema.enum;
  expect(billablePublishStatuses).not.toContain(draft);
  expect(billablePublishStatuses).not.toContain(failed);
  expect(billablePublishStatuses).not.toContain(cancelled);
  expect(billablePublishStatuses).toContain(queued);
  expect(billablePublishStatuses).toContain(manual_review);
});

it("warns about video specifications only for TikTok and still blocks missing permission", () => {
  const source = {
    ...sources,
    durationSeconds: 5,
    specifications: {
      videoCodec: "h264",
      width: 240,
      height: 720,
      sizeBytes: 100,
      durationSeconds: 5,
    },
  };
  const target = {
    ...base,
    platform: platformSchema.enum.tiktok,
    copy: { caption: "Clip" },
    platformParams: {
      tiktok: {
        visibility: "public",
        commercialContent: false,
        disableComments: true,
        disableDuet: true,
        disableStitch: true,
      },
    },
  } satisfies PublishTarget;
  expect(assessTarget(target, source, now).item).toMatchObject({
    warnings: [
      { code: ERROR_CODES.VIDEO_SPECIFICATION_WARNING, field: "dimensions" },
    ],
    blockers: [],
  });
  expect(assessTarget(base, source, now).item.warnings).toEqual([]);
  expect(
    assessTarget(target, { ...source, accountReady: false }, now).item.blockers,
  ).toContainEqual({
    code: ERROR_CODES.INVALID_STATE_TRANSITION,
    field: "socialAccountId",
  });
});
