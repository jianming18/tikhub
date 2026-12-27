import { expect, it } from "vitest";
import { platformSchema } from "./enums.js";
import {
  canUpload,
  publishFields,
  tiktokMediaChecks,
  uploadScopes,
} from "./publish-rules.js";

const { tiktok, youtube } = platformSchema.enum;
it("requires the actual publishing grant for each platform", () => {
  for (const platform of platformSchema.options) {
    expect(canUpload(platform, null)).toBe(false);
    expect(
      canUpload(
        platform,
        Object.values(uploadScopes).filter((s) => s !== uploadScopes[platform]),
      ),
    ).toBe(false);
    expect(canUpload(platform, [uploadScopes[platform]])).toBe(true);
  }
});
it("checks creator restrictions, duration, disclosures and exact frame boundaries", () => {
  const params = {
    visibility: "friends",
    disableComments: true,
    disableDuet: true,
    disableStitch: true,
    commercialContent: true,
    brandContent: true,
    coverTimestampMs: 0,
  } as const;
  const creator = {
    nickname: "Test",
    visibility: ["friends", "private"],
    commentDisabled: true,
    duetDisabled: false,
    stitchDisabled: true,
    maxDurationSeconds: 5,
  } as const;
  const check = (patch: object, duration: number | null = 5) =>
    publishFields(tiktok, { tiktok: { ...params, ...patch } }, null, duration, {
      ...creator,
      visibility: [...creator.visibility],
    });
  expect(check({})).toEqual([]);
  for (const consentConfirmed of [false, true])
    expect(check({ consentConfirmed })).toEqual([]);
  expect(check({ visibility: "private" })).toContain(
    "platformParams.tiktok.visibility",
  );
  expect(check({ visibility: "public" })).toContain(
    "platformParams.tiktok.visibility",
  );
  for (const duration of [null, 5.001])
    expect(check({}, duration)).toContain("mediaFileId");
  for (const [key, value] of Object.entries({
    commercialContent: false,
    disableComments: false,
    disableStitch: false,
    coverTimestampMs: 5000,
  }))
    expect(check({ [key]: value })).toContain(`platformParams.tiktok.${key}`);
  expect(
    publishFields(
      tiktok,
      { tiktok: params },
      { caption: "a".repeat(2199), hashtags: ["a"] },
      5,
    ),
  ).toContain("copy.caption");
});
it("counts UTF-8 bytes and quoted tags and rejects competing covers", () => {
  const params = {
    visibility: "public",
    madeForKids: false,
    categoryId: "22",
  } as const;
  expect(
    publishFields(
      youtube,
      { youtube: params },
      { title: "OK", description: `${"中".repeat(1666)}ab` },
    ),
  ).toEqual([]);
  expect(
    publishFields(
      youtube,
      {
        youtube: {
          ...params,
          coverFileId: "550e8400-e29b-41d4-a716-446655440000",
          coverTimestampMs: 0,
        },
      },
      {
        title: "<bad>",
        description: "中".repeat(1667),
        tags: Array(10).fill("a ".repeat(24)),
      },
      1,
    ),
  ).toEqual([
    "platformParams.youtube.coverFileId",
    "copy.title",
    "copy.description",
    "copy.tags",
  ]);
});

it("keeps unavailable metadata distinct from out-of-range media", () => {
  const file = {
    videoCodec: "hevc",
    width: 360,
    height: 4096,
    durationSeconds: 10,
    sizeBytes: 500,
  };
  expect(tiktokMediaChecks(file)).toEqual([]);
  expect(tiktokMediaChecks({ ...file, width: null })).toEqual(["metadata"]);
  expect(
    tiktokMediaChecks({
      ...file,
      videoCodec: "av1",
      width: 359,
      sizeBytes: 5 * 1024 ** 3,
    }),
  ).toEqual(["dimensions", "encoding", "size"]);
});
