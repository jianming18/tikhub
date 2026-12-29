import {
  ERROR_CODES,
  platformSchema,
  tiktokVisibilitySchema,
} from "@tikhub/shared";
import { describe, expect, it } from "vitest";
import { accountAfterPlatformChange } from "./account-filter";
import { candidateReducer } from "./ai-candidate";
import { rescheduleRefresh } from "./calendar/reschedule-result";
import { resolveCreatorOptions } from "./creator-options";
import {
  missingPlatformFields,
  newRow,
  previewContent,
  targetEdit,
  togglePublishAccount,
} from "./publish-editor-model";

describe("AI candidate", () => {
  it("keeps the generation source separate and records edits made before adoption for undo", () => {
    const generated = candidateReducer(
      {},
      { type: "generated", source: "Original", text: "Suggestion" },
    );
    const edited = candidateReducer(generated, { type: "edited" });
    expect(edited.candidate).toEqual({
      source: "Original",
      text: "Suggestion",
    });
    const adopted = candidateReducer(edited, {
      type: "adopt",
      current: "User update",
    });
    expect(adopted).toEqual({
      undo: { previous: "User update", adopted: "Suggestion" },
    });
    expect(candidateReducer(adopted, { type: "undo" }).undo).toBeUndefined();
  });

  it("keeps the earlier undo available when a second candidate is discarded", () => {
    const undo = { previous: "original", adopted: "adopted" };
    const generated = candidateReducer(
      { undo },
      { type: "generated", source: "adopted", text: "second" },
    );
    expect(candidateReducer(generated, { type: "discard" })).toEqual({ undo });
  });
});

describe("calendar reschedule refresh", () => {
  it("refreshes the calendar after a claim or quota rejection while retaining the server's schedule", () => {
    expect(rescheduleRefresh(ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS)).toBe(
      "record",
    );
    expect(rescheduleRefresh(ERROR_CODES.PUBLISH_TARGET_CONFLICT)).toBe(
      "record",
    );
    expect(rescheduleRefresh(ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED)).toBe(
      "quota",
    );
    expect(
      rescheduleRefresh(ERROR_CODES.INVALID_SCHEDULE_TIME),
    ).toBeUndefined();
  });
});

describe("publication preview", () => {
  const { tiktok, youtube } = platformSchema.enum;
  it("uses the submitted copy for platform and account overrides", () => {
    const { form } = newRow("file");
    form.copy = { title: "Title", description: "Description", tags: ["a"] };
    expect(previewContent(form).copy).toEqual(form.copy);
    expect(
      previewContent(form, { id: "a", platform: tiktok }).copy.description,
    ).toBe("Description");
    form.overrides[tiktok] = { copy: { ...form.copy, description: "Caption" } };
    form.variants.b = {
      ...targetEdit(form, tiktok, "b"),
      copy: { caption: "Custom", hashtags: ["b"] },
    };
    expect(
      previewContent(form, { id: "a", platform: tiktok }).copy.description,
    ).toBe("Caption");
    expect(previewContent(form, { id: "b", platform: tiktok }).copy).toEqual({
      title: "",
      description: "Custom",
      tags: ["b"],
    });
    expect(previewContent(form, { id: "c", platform: youtube }).copy).toEqual(
      form.copy,
    );
  });
  it("distinguishes an incomplete schedule from an immediate platform override", () => {
    const { form } = newRow("file");
    form.overrides[youtube] = { timing: form.timing };
    form.timing = {
      timing: "scheduled",
      date: { date: null, time: "" },
      timeZone: "UTC",
    };
    expect(previewContent(form, { id: "a", platform: tiktok }).incomplete).toBe(
      true,
    );
    expect(
      previewContent(form, { id: "b", platform: youtube }).incomplete,
    ).toBe(false);
    form.timing.date = { date: "2030-01-03", time: "12:15" };
    expect(
      previewContent(form, { id: "a", platform: tiktok }).timing,
    ).toMatchObject({
      timing: "scheduled",
      timeZone: "UTC",
      date: form.timing.date,
    });
  });
  it("resolves a scheduled target in its own time zone and keeps an original schedule", () => {
    const { form } = newRow("file");
    form.timing = {
      timing: "scheduled",
      date: { date: "2030-01-03", time: "12:15" },
      timeZone: "Asia/Shanghai",
    };
    expect(targetEdit(form, tiktok, "tt")).toMatchObject({
      scheduledAt: "2030-01-03T12:15:00.000+08:00",
      scheduleTimeZone: "Asia/Shanghai",
    });
    form.timing.original = {
      scheduledAt: "2030-01-03T04:15:00.000Z",
      scheduleTimeZone: "UTC",
    };
    expect(targetEdit(form, tiktok, "tt")).toMatchObject({
      scheduledAt: "2030-01-03T04:15:00.000Z",
      scheduleTimeZone: "UTC",
    });
  });
});

describe("platform settings summary", () => {
  it("defaults YouTube and TikTok parameters matching official API and Postiz defaults", () => {
    const { youtube, tiktok } = platformSchema.enum;
    const { form } = newRow("media");
    const defaults = targetEdit(form, youtube, "yt").platformParams.youtube;
    expect(defaults).toMatchObject({
      visibility: "public",
      madeForKids: false,
      containsSyntheticMedia: false,
      notifySubscribers: true,
      embeddable: true,
    });
    expect(defaults?.categoryId).toBeUndefined();
    const tiktokDefaults = targetEdit(form, tiktok, "tt").platformParams.tiktok;
    expect(tiktokDefaults).toMatchObject({
      visibility: "public",
      commercialContent: false,
      disableComments: false,
      disableDuet: false,
      disableStitch: false,
      isAigc: false,
      brandOrganic: false,
      brandContent: false,
    });
    expect(missingPlatformFields(form, youtube, "yt")).toEqual([]);
    form.params[youtube] = { madeForKids: true, coverTimestampMs: 2000 };
    expect(missingPlatformFields(form, youtube, "yt")).toEqual([]);
    expect(missingPlatformFields(form, tiktok, "tt")).not.toContain(
      "platformParams.tiktok.consentConfirmed",
    );
  });
});

describe("publish account filters", () => {
  const { tiktok, youtube } = platformSchema.enum;
  const accounts = [{ id: "channel", platform: youtube }];

  it("keeps the URL scoped while account metadata is missing", () => {
    expect(accountAfterPlatformChange(undefined, "channel", tiktok)).toBe(
      "channel",
    );
    expect(accountAfterPlatformChange([], "channel", tiktok)).toBe("channel");
  });

  it("clears the account only on a confirmed platform mismatch", () => {
    expect(accountAfterPlatformChange(accounts, "channel", youtube)).toBe(
      "channel",
    );
    expect(accountAfterPlatformChange(accounts, "channel", undefined)).toBe(
      "channel",
    );
    expect(
      accountAfterPlatformChange(accounts, "channel", tiktok),
    ).toBeUndefined();
  });

  it("replaces an existing account on the same platform while allowing cross-platform selection", () => {
    const ttA = { id: "tt-a", platform: tiktok };
    const ttB = { id: "tt-b", platform: tiktok };
    const ytC = { id: "yt-c", platform: youtube };
    const all = [ttA, ttB, ytC];

    const step1 = togglePublishAccount([], all, ttA);
    expect(step1).toEqual(["tt-a"]);

    const step2 = togglePublishAccount(step1, all, ttB);
    expect(step2).toEqual(["tt-b"]);

    const step3 = togglePublishAccount(step2, all, ytC);
    expect(step3).toEqual(["tt-b", "yt-c"]);

    const step4 = togglePublishAccount(step3, all, ttB);
    expect(step4).toEqual(["yt-c"]);
  });
});

describe("TikTok creator options", () => {
  const baseCreator = {
    nickname: "Creator",
    maxDurationSeconds: 600,
    commentDisabled: false,
    duetDisabled: false,
    stitchDisabled: false,
  };

  it("allows pre-selecting all four visibilities and toggles when no TikTok account is selected", () => {
    const state = resolveCreatorOptions(false);
    expect(state.visibility).toEqual([...tiktokVisibilitySchema.options]);
    expect(state.loading).toBe(false);
    expect(state.failed).toBe(false);
    expect(state.loaded).toBe(false);
    expect(state.disabled).toEqual({
      disableComments: false,
      disableDuet: false,
      disableStitch: false,
    });
  });

  it("locks options while loading or after a fetch error", () => {
    const loading = resolveCreatorOptions(true, undefined);
    expect(loading.loading).toBe(true);
    expect(loading.loaded).toBe(false);
    expect(loading.visibility).toEqual([]);
    expect(loading.disabled).toEqual({
      disableComments: true,
      disableDuet: true,
      disableStitch: true,
    });

    const failed = resolveCreatorOptions(true, {
      error: ERROR_CODES.INTERNAL_ERROR,
    });
    expect(failed.failed).toBe(true);
    expect(failed.loaded).toBe(false);
    expect(failed.visibility).toEqual([]);
    expect(failed.disabled).toEqual({
      disableComments: true,
      disableDuet: true,
      disableStitch: true,
    });
  });

  it("intersects permissions across selected accounts and flags empty overlap", () => {
    const single = resolveCreatorOptions(true, {
      items: [
        {
          ...baseCreator,
          visibility: ["private", "friends"],
          duetDisabled: true,
        },
      ],
    });
    expect(single.loaded).toBe(true);
    expect(single.visibility).toEqual(["private", "friends"]);
    expect(single.disabled).toEqual({
      disableComments: false,
      disableDuet: true,
      disableStitch: false,
    });

    const disjoint = resolveCreatorOptions(true, {
      items: [
        { ...baseCreator, visibility: ["private"] },
        { ...baseCreator, visibility: ["public"] },
      ],
    });
    expect(disjoint.loaded).toBe(true);
    expect(disjoint.visibility).toEqual([]);
  });
});
