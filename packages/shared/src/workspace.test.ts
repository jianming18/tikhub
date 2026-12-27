import { describe, expect, it } from "vitest";
import {
  accountDeleteSchema,
  passwordChangeSchema,
  profileUpdateSchema,
} from "./auth.js";
import { publishSubmitSchema } from "./publish-targets.js";
import { aiGenerateSchema, mediaPresignSchema } from "./workspace.js";

describe("workspace form contracts", () => {
  it("normalizes profile inputs and rejects role changes and unsafe avatar URLs", () => {
    const profile = {
      name: "  Jamie  ",
    };
    expect(
      profileUpdateSchema.safeParse({ ...profile, locale: "en" }).success,
    ).toBe(false);
    expect(
      profileUpdateSchema.safeParse({ ...profile, theme: "dark" }).success,
    ).toBe(false);
    expect(profileUpdateSchema.parse(profile).name).toBe("Jamie");
    expect(
      profileUpdateSchema.safeParse({ ...profile, role: "admin" }).success,
    ).toBe(false);
    expect(
      profileUpdateSchema.safeParse({
        ...profile,
        image: "https://example.test/avatar",
      }).success,
    ).toBe(false);
    expect(
      accountDeleteSchema.parse({ email: " JAMIE@example.test " }).email,
    ).toBe("jamie@example.test");
  });

  it("requires a valid password length and matching confirmation", () => {
    const fields = {
      currentPassword: "old",
      newPassword: "new-password",
      confirmPassword: "mismatch",
    };
    expect(
      passwordChangeSchema.safeParse(fields).error?.issues[0]?.path,
    ).toEqual(["confirmPassword"]);
    expect(
      passwordChangeSchema.safeParse({
        ...fields,
        newPassword: "short",
        confirmPassword: "short",
      }).success,
    ).toBe(false);
  });

  it.each(["translate", "expand"])(
    "limits %s tag text to 500 characters",
    (action) => {
      const input = { field: "tags", action, content: "旅".repeat(500) };
      expect(aiGenerateSchema.parse(input)).toEqual(input);
      expect(
        aiGenerateSchema.safeParse({ ...input, content: `${input.content}行` })
          .success,
      ).toBe(false);
    },
  );

  it("validates video metadata and disallows blank AI text", () => {
    const video = {
      originalFilename: "clip.mp4",
      mimeType: "video/mp4",
      sizeBytes: 512,
    };
    expect(mediaPresignSchema.safeParse(video).success).toBe(true);
    expect(
      mediaPresignSchema.safeParse({ ...video, mimeType: "image/png" }).success,
    ).toBe(false);
    expect(
      mediaPresignSchema.safeParse({ ...video, sizeBytes: 0 }).success,
    ).toBe(false);
    expect(
      aiGenerateSchema.safeParse({
        field: "title",
        action: "translate",
        content: "  ",
      }).success,
    ).toBe(false);
  });

  it("rejects invalid YouTube visibility on publication targets", () => {
    const valid = (visibility: string) =>
      publishSubmitSchema.safeParse({
        batchId: "batch",
        targets: [
          {
            id: "one",
            socialAccountId: "account",
            mediaFileId: "media",
            copy: { title: "Test" },
            scheduledAt: null,
            scheduleTimeZone: null,
            platformParams: {
              youtube: { visibility, madeForKids: false },
            },
          },
        ],
      }).success;
    expect(valid("unlisted")).toBe(true);
    expect(valid("friends")).toBe(false);
  });
});
