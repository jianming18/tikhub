import { platformSchema } from "@tikhub/shared";
import { beforeEach, expect, it, vi } from "vitest";

const logger = vi.hoisted(() => ({
  error: vi.fn(),
  warn: vi.fn(),
  info: vi.fn(),
}));
vi.mock("@tikhub/shared/server", async (load) => ({
  ...(await load<typeof import("@tikhub/shared/server")>()),
  createLogger: () => logger,
}));

import { serializePublication } from "./serialization.js";

const now = new Date("2026-01-01T00:00:00.000Z");
const base: Parameters<typeof serializePublication>[0] = {
  id: "publication-1",
  userId: "user-1",
  batchId: "batch-1",
  socialAccountId: "account-1",
  mediaFileId: "media-1",
  platform: platformSchema.enum.youtube,
  caption: null,
  hashtags: null,
  title: "Title",
  description: "Description",
  tags: ["tag"],
  platformParams: { youtube: { visibility: "public", madeForKids: false } },
  status: "queued",
  scheduledAt: now,
  scheduleTimeZone: null,
  quotaDate: "2026-01-01",
  version: 1,
  retryOfId: null,
  coverStatus: null,
  platformUnavailable: false,
  platformPostId: null,
  platformPostUrl: null,
  errorCode: null,
  errorMessage: null,
  submissionCompletedAt: null,
  publishedAt: null,
  createdAt: now,
  updatedAt: now,
};

beforeEach(() => vi.clearAllMocks());

it("serializes YouTube and TikTok copy from their platform columns", () => {
  expect(serializePublication(base)).toMatchObject({
    title: "Title",
    description: "Description",
    tags: ["tag"],
    platformParams: { youtube: { visibility: "public", madeForKids: false } },
  });
  expect(
    serializePublication({
      ...base,
      platform: platformSchema.enum.tiktok,
      caption: "Caption",
      hashtags: ["tiktok-tag"],
      title: null,
      description: null,
      tags: null,
      platformParams: {
        tiktok: {
          visibility: "public",
          disableComments: false,
          disableDuet: false,
          disableStitch: false,
        },
      },
    }),
  ).toMatchObject({
    title: "Caption",
    description: "",
    tags: ["tiktok-tag"],
  });
});

it("fails explicitly and logs when stored platform parameters are invalid", () => {
  expect(() =>
    serializePublication({
      ...base,
      platformParams: { youtube: { visibility: "invalid" } },
    }),
  ).toThrow("Stored publication platform parameters are invalid");
  expect(logger.error).toHaveBeenCalledWith(
    {
      err: expect.any(Error),
      publicationId: "publication-1",
    },
    "Stored publication platform parameters are invalid",
  );
});
