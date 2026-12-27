import { randomUUID } from "node:crypto";
import {
  ERROR_CODES,
  mediaFileStatusSchema,
  type PublishEdit,
  platformSchema,
  publishCalendarQuerySchema,
  publishStatusSchema,
  socialAccountStatusSchema,
  userRoleSchema,
  utcDay,
} from "@tikhub/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  deleteAccount,
  startOAuth,
  syncAccount,
  unlinkAccount,
} from "./account-actions";
import { generateCopy } from "./ai-actions";
import { getMockAuth, type MockActor } from "./auth";
import { getAccounts, getMedia, getProfile, getPublication } from "./client";
import {
  jobs,
  mediaFiles,
  publishRecords,
  quotaTiers,
  socialAccounts,
} from "./data";
import { completeMedia, deleteMedia, reserveMedia } from "./media-actions";
import { cancelPublication, editPublication } from "./publish-actions";
import { mockPublishCalendar } from "./publish-calendar";
import {
  mockPublish,
  mockReschedulePublication,
  mockRetryTarget,
  mockTarget,
} from "./publish-targets";
import { codeOf, dataOf } from "./test-results";
import { publishUsage } from "./workspace";

const { tiktok, youtube } = platformSchema.enum;
const statuses = publishStatusSchema.enum;
const other = { userId: "user-jamie", role: userRoleSchema.enum.user };
const admin = { userId: "user-alex", role: userRoleSchema.enum.admin };
const video = {
  originalFilename: "clip.mp4",
  mimeType: "video/mp4",
  sizeBytes: 1024,
} as const;
const email = "slice-three@example.test";
const password = "before-change";
let actor: MockActor;
let tier: (typeof quotaTiers)[number];

function reservation() {
  const { mediaFileId } = dataOf(reserveMedia(actor, video));
  return mediaFileId;
}

function batch(): PublishEdit & {
  mediaFileId: string;
  socialAccountId: string;
} {
  const account = dataOf(startOAuth(actor, youtube));
  const mediaFileId = reservation();
  dataOf(completeMedia(actor, mediaFileId));
  return {
    title: "A new upload",
    description: "",
    tags: [],
    mediaFileId,
    socialAccountId: account.id,
    scheduledAt: null,

    platformParams: {
      tiktok: {
        visibility: "public",
        disableComments: false,
        disableDuet: false,
        disableStitch: false,
        coverTimestampMs: 0,
        commercialContent: false,
        consentConfirmed: true,
      },
      [youtube]: {
        visibility: "private",
        categoryId: "22",
        madeForKids: false,
      },
    },
  };
}

function future(days: number) {
  return new Date(Date.now() + days * 86_400_000).toISOString();
}

beforeEach(() => {
  const auth = getMockAuth();
  const token = dataOf(
    auth.signIn({ email: "alex@example.test", password: "TikhubDemo!2026" }),
  );
  expect(auth.actorForSession(token)).toEqual(admin);
  dataOf(auth.register({ email, password, name: "Workspace test" }));
  const member = auth.actorForSession(dataOf(auth.signIn({ email, password })));
  if (!member) throw new Error("Missing test actor");
  actor = member;
  tier = structuredClone(quotaTiers[0]);
});

afterEach(() => {
  vi.useRealTimers();
  Object.assign(quotaTiers[0], tier);
  for (const record of publishRecords) {
    if (record.userId === actor.userId && record.status === statuses.running)
      record.status = statuses.failed;
  }
  deleteAccount(actor, email);
});

describe("workspace Mock mutations", () => {
  it("allows submission now and rescheduling one minute ahead but not in the past", () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    const now = Date.now();
    vi.setSystemTime(now);
    const input = batch();
    const [record] = queue({
      ...input,
      scheduledAt: new Date(now).toISOString(),
    });
    const move = (offset: number) =>
      mockReschedulePublication(actor.userId, record.id, {
        scheduledAt: new Date(now + offset).toISOString(),
        scheduleTimeZone: "UTC",
        expectedVersion: record.version,
      });
    expect(codeOf(move(-1))).toBe(ERROR_CODES.INVALID_SCHEDULE_TIME);
    expect(dataOf(move(60_000)).target.scheduledAt).toBe(
      new Date(now + 60_000).toISOString(),
    );
  });

  it("keeps calendar rescheduling versioned and exposes subsequent cancellations", async () => {
    const [record] = queue({ ...batch(), scheduledAt: future(2) });
    const readJob = async () =>
      dataOf(await getMedia(actor, { page: 1, pageSize: 10 })).items.find(
        (file) => file.id === record.mediaFileId,
      )?.scheduledJobs[0];
    const job = await readJob();
    if (!job) throw new Error("Missing scheduled job");
    const scheduledAt = future(3);
    const input = {
      scheduledAt,
      scheduleTimeZone: job.scheduleTimeZone ?? "UTC",
      expectedVersion: job.version,
    };
    const moved = dataOf(
      mockReschedulePublication(actor.userId, record.id, input),
    );
    expect(moved.target).toMatchObject({
      scheduledAt,
      version: 2,
      quotaUtcDate: utcDay(new Date(scheduledAt)),
    });
    expect(
      codeOf(mockReschedulePublication(actor.userId, record.id, input)),
    ).toBe(ERROR_CODES.PUBLISH_TARGET_CONFLICT);

    expect(await readJob()).toMatchObject({
      scheduledAt,
      version: 2,
      scheduleTimeZone: input.scheduleTimeZone,
    });
    dataOf(cancelPublication(actor, record.id));
    const query = publishCalendarQuerySchema.parse({
      from: future(1),
      to: future(4),
      status: statuses.cancelled,
    });
    expect(
      dataOf(mockPublishCalendar(actor.userId, query)).items,
    ).toMatchObject([
      {
        id: record.id,
        scheduledAt,
        version: 3,
        status: statuses.cancelled,
        canReschedule: false,
      },
    ]);
  });

  it("limits connections, scopes reauthorization, and rejects sync during cooldown", () => {
    const connected = dataOf(startOAuth(actor, tiktok));
    expect(connected.totalViews).toBeNull();
    expect(dataOf(syncAccount(actor, connected.id)).lastSyncedAt).toBeTruthy();
    expect(codeOf(syncAccount(actor, connected.id))).toBe(
      ERROR_CODES.SYNC_COOLDOWN_ACTIVE,
    );
    const stored = socialAccounts.find(({ id }) => id === connected.id);
    if (!stored) throw new Error("Missing connected account");
    stored.status = socialAccountStatusSchema.enum.reauth_required;
    expect(codeOf(startOAuth(admin, tiktok, connected.id))).toBe(
      ERROR_CODES.NOT_FOUND,
    );
    quotaTiers[0].maxAccounts = 1;
    expect(codeOf(startOAuth(actor, youtube))).toBe(
      ERROR_CODES.ACCOUNT_LIMIT_EXCEEDED,
    );
    expect(startOAuth(admin, youtube).ok).toBe(true);
    expect(dataOf(startOAuth(actor, tiktok, connected.id)).status).toBe(
      socialAccountStatusSchema.enum.active,
    );
  });

  it("reserves storage synchronously and releases cancelled or expired reservations", async () => {
    quotaTiers[0].maxFileSizeBytes = video.sizeBytes;
    quotaTiers[0].maxStorageBytes = video.sizeBytes;
    expect(
      codeOf(reserveMedia(actor, { ...video, sizeBytes: video.sizeBytes + 1 })),
    ).toBe(ERROR_CODES.FILE_SIZE_LIMIT_EXCEEDED);
    const first = reservation();
    expect(codeOf(reserveMedia(actor, video))).toBe(
      ERROR_CODES.STORAGE_QUOTA_EXCEEDED,
    );
    expect(codeOf(completeMedia(other, first))).toBe(ERROR_CODES.NOT_FOUND);
    dataOf(deleteMedia(admin, first, { pendingOnly: true }));
    const second = reservation();
    const pending = mediaFiles.find(({ id }) => id === second);
    if (!pending) throw new Error("Missing reservation");
    pending.expiresAt = new Date(Date.now() - 1000).toISOString();
    expect(codeOf(completeMedia(actor, second))).toBe(
      ERROR_CODES.INVALID_STATE_TRANSITION,
    );
    const third = reservation();
    expect(dataOf(completeMedia(actor, third)).status).toBe(
      mediaFileStatusSchema.enum.ready,
    );
    expect(codeOf(deleteMedia(actor, third, { pendingOnly: true }))).toBe(
      ERROR_CODES.INVALID_STATE_TRANSITION,
    );
    expect(dataOf(completeMedia(actor, third)).id).toBe(third);
    expect(dataOf(await getProfile(actor)).usage).toMatchObject({
      storageBytes: video.sizeBytes,
      largestFileBytes: video.sizeBytes,
    });
    expect(
      dataOf(
        await getMedia(actor, {
          page: 1,
          pageSize: 10,
          status: mediaFileStatusSchema.enum.ready,
        }),
      ).items,
    ).toHaveLength(1);
  });

  it("rejects incomplete targets and scopes retries to their owner", () => {
    const input = batch();
    const anotherAccount = dataOf(startOAuth(actor, tiktok));
    const batchId = randomUUID();
    const edit = {
      copy: { title: input.title },
      platformParams: { youtube: input.platformParams.youtube },
      scheduledAt: null,
      scheduleTimeZone: null,
    };
    const valid = {
      ...edit,
      id: randomUUID(),
      mediaFileId: input.mediaFileId,
      socialAccountId: input.socialAccountId,
    };
    const incomplete = {
      ...valid,
      id: randomUUID(),
      socialAccountId: anotherAccount.id,
      copy: null,
      platformParams: {},
    };
    const response = dataOf(
      mockPublish(actor.userId, { batchId, targets: [valid, incomplete] }),
    );
    expect(response.results).toMatchObject([
      { target: { status: statuses.queued } },
      { error: { code: ERROR_CODES.VALIDATION_ERROR } },
    ]);
    expect(publishRecords.some((row) => row.id === incomplete.id)).toBe(false);
    expect(publishUsage(actor.userId, utcDay())).toBe(1);

    const row = publishRecords.find(({ id }) => id === valid.id);
    if (!row) throw new Error("Missing queued target");
    row.status = statuses.manual_review;
    const retry = { ...edit, expectedVersion: 1 };
    expect(codeOf(mockRetryTarget(other.userId, valid.id, retry))).toBe(
      ERROR_CODES.NOT_FOUND,
    );
    expect(codeOf(mockRetryTarget(actor.userId, valid.id, retry))).toBe(
      ERROR_CODES.PUBLISH_TARGET_CONFLICT,
    );
    row.status = statuses.failed;
    const { target } = dataOf(mockRetryTarget(admin.userId, valid.id, retry));
    expect(target).toMatchObject({
      retryOfId: valid.id,
      status: statuses.queued,
      version: 1,
    });
    expect(codeOf(mockRetryTarget(actor.userId, valid.id, retry))).toBe(
      ERROR_CODES.PUBLISH_TARGET_CONFLICT,
    );
  });

  function submission(input: ReturnType<typeof batch>, dual = false) {
    const file = mediaFiles.find((row) => row.id === input.mediaFileId);
    if (!file) throw new Error("Missing video");
    file.durationSeconds = 10;
    const batchId = randomUUID();
    const targets = [
      input.socialAccountId,
      ...(dual ? [dataOf(startOAuth(actor, tiktok)).id] : []),
    ].map((socialAccountId, i) => ({
      id: randomUUID(),
      mediaFileId: input.mediaFileId,
      socialAccountId,
      copy: i ? { caption: "clip" } : { title: input.title },
      platformParams: i
        ? { tiktok: input.platformParams.tiktok }
        : { youtube: input.platformParams.youtube },
      scheduledAt: input.scheduledAt,
      scheduleTimeZone: input.scheduledAt ? "UTC" : null,
    }));
    return { batchId, targets };
  }
  it.each(["正文", ""])(
    "keeps the title out of edited TikTok captions (%s)",
    (description) => {
      const input = { ...batch(), scheduledAt: future(2) };
      quotaTiers[0].maxDailyPublishes = 2;
      const [, result] = dataOf(
        mockPublish(actor.userId, submission(input, true)),
      ).results;
      if (!result?.target) throw new Error("Missing TikTok target");
      const record = dataOf(
        editPublication(actor, result.target.id, {
          ...input,
          description,
          tags: ["旅行"],
        }),
      );
      expect(mockTarget(record).copy).toEqual({
        caption: description,
        hashtags: ["旅行"],
      });
    },
  );

  it("queues both platforms in one request and replays without charging twice", () => {
    const input = submission(batch(), true);
    quotaTiers[0].maxDailyPublishes = 2;
    const send = () => dataOf(mockPublish(actor.userId, input)).results;
    const results = send();
    expect(results).toMatchObject([
      { target: { platform: youtube, status: statuses.queued } },
      { target: { platform: tiktok, status: statuses.queued } },
    ]);
    expect(send()).toEqual(results);
    for (const result of results)
      expect(
        jobs.filter((job) => job.payload.publishRecordId === result.id),
      ).toHaveLength(1);
    expect(publishUsage(actor.userId, utcDay())).toBe(2);
  });
  it("retries only a rejected target", () => {
    const input = submission(batch(), true);
    const send = (targets = input.targets) =>
      dataOf(mockPublish(actor.userId, { ...input, targets })).results;
    quotaTiers[0].maxDailyPublishes = 1;
    expect(send()).toMatchObject([
      { target: { platform: youtube, status: statuses.queued } },
      { error: { code: ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED } },
    ]);
    expect(publishRecords.some((r) => r.id === input.targets[1].id)).toBe(
      false,
    );
    quotaTiers[0].maxDailyPublishes = 2;
    expect(send([input.targets[1]])).toMatchObject([
      { target: { platform: tiktok, status: statuses.queued } },
    ]);
    expect(send()).toMatchObject([
      { target: { platform: youtube } },
      { target: { platform: tiktok } },
    ]);
    expect(publishUsage(actor.userId, utcDay())).toBe(2);
  });
  function queue(input: ReturnType<typeof batch>, dual = false) {
    return dataOf(
      mockPublish(actor.userId, submission(input, dual)),
    ).results.map((result) => {
      if (result.error) throw new Error(result.error.code);
      return result.target;
    });
  }
  it("rejects same-platform accounts before writing", () => {
    const {
      targets: [first],
    } = submission(batch());
    const targets = [
      first,
      {
        ...first,
        id: randomUUID(),
        socialAccountId: dataOf(startOAuth(actor, youtube)).id,
      },
    ];
    const batchId = randomUUID();
    const create = (items: typeof targets) =>
      mockPublish(actor.userId, { batchId, targets: items });
    expect(() => create(targets)).toThrow("Select one account per platform");
    expect(dataOf(create([targets[0]])).results[0]).toHaveProperty("target");
    expect(() => create([targets[1]])).toThrow(
      "Select one account per platform",
    );
  });
  it("charges each queued target and releases quota on owned cancellation", () => {
    quotaTiers[0].maxDailyPublishes = 2;
    const records = dataOf(
      mockPublish(actor.userId, submission(batch(), true)),
    ).results;
    expect(records).toMatchObject([
      { target: { platform: youtube, status: statuses.queued } },
      { target: { platform: tiktok, status: statuses.queued } },
    ]);
    const first = records[0];
    expect(publishUsage(actor.userId, utcDay())).toBe(2);
    expect(codeOf(cancelPublication(other, first.id))).toBe(
      ERROR_CODES.NOT_FOUND,
    );
    expect(dataOf(cancelPublication(admin, first.id)).status).toBe(
      statuses.cancelled,
    );
    expect(publishUsage(actor.userId, utcDay())).toBe(1);
  });

  it("rechecks quota and updates the linked job when moving across UTC dates", () => {
    const input = batch();
    quotaTiers[0].maxDailyPublishes = 1;
    const scheduledAt = future(2);
    const otherDate = future(3);
    const [queued] = queue({ ...input, scheduledAt });
    const [other] = queue({ ...input, scheduledAt: otherDate });
    if (!queued || !other) throw new Error("Missing publication");
    const move = () =>
      mockReschedulePublication(actor.userId, queued.id, {
        expectedVersion: queued.version,
        scheduleTimeZone: "UTC",
        scheduledAt: otherDate,
      });
    expect(codeOf(move())).toBe(ERROR_CODES.DAILY_PUBLISH_LIMIT_EXCEEDED);
    dataOf(cancelPublication(actor, other.id));
    expect(dataOf(move()).target.scheduledAt).toBe(otherDate);
    expect(
      jobs.find(({ payload }) => payload.publishRecordId === queued.id)?.runAt,
    ).toBe(otherDate);
    expect(publishUsage(actor.userId, utcDay(new Date(scheduledAt)))).toBe(0);
    expect(publishUsage(actor.userId, utcDay(new Date(otherDate)))).toBe(1);
  });

  it("blocks deletion during publishing and preserves media shared by another account", async () => {
    const input = batch();
    const [first, other] = queue(input, true);
    if (!first || !other) throw new Error("Missing publications");
    const stored = publishRecords.find(({ id }) => id === first.id);
    if (!stored) throw new Error("Missing stored record");
    stored.status = statuses.running;
    expect(codeOf(unlinkAccount(actor, first.socialAccountId))).toBe(
      ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
    );
    expect(codeOf(deleteAccount(actor, email))).toBe(
      ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
    );
    stored.status = statuses.queued;
    dataOf(unlinkAccount(actor, first.socialAccountId));
    expect(codeOf(await getPublication(actor, first.id))).toBe(
      ERROR_CODES.NOT_FOUND,
    );
    expect(
      jobs.some(({ payload }) => payload.publishRecordId === first.id),
    ).toBe(false);
    expect(mediaFiles.some(({ id }) => id === input.mediaFileId)).toBe(true);
    dataOf(unlinkAccount(actor, other.socialAccountId));
    expect(mediaFiles.some(({ id }) => id === input.mediaFileId)).toBe(false);
  });

  it("updates profile and credentials, protects the administrator, and revokes sessions on deletion", async () => {
    const auth = getMockAuth();
    const name = "Changed";
    dataOf(auth.updateProfile(actor.userId, { name }));
    expect(dataOf(await getProfile(actor))).toMatchObject({
      user: { name, email },
    });
    const newPassword = "after-change";
    const change = {
      currentPassword: "wrong",
      newPassword,
      confirmPassword: newPassword,
    };
    expect(codeOf(auth.changePassword(actor.userId, change))).toBe(
      ERROR_CODES.INVALID_PASSWORD,
    );
    dataOf(
      auth.changePassword(actor.userId, {
        ...change,
        currentPassword: password,
      }),
    );
    expect(codeOf(auth.signIn({ email, password }))).toBe(
      ERROR_CODES.INVALID_PASSWORD,
    );
    const token = dataOf(auth.signIn({ email, password: newPassword }));
    expect(codeOf(deleteAccount(admin, "alex@example.test"))).toBe(
      ERROR_CODES.CANNOT_MODIFY_ADMIN,
    );
    expect(codeOf(deleteAccount(actor, "other@example.test"))).toBe(
      ERROR_CODES.VALIDATION_ERROR,
    );
    batch();
    dataOf(deleteAccount(actor, email));
    expect(auth.actorForSession(token)).toBeNull();
    expect(dataOf(await getAccounts(actor))).toEqual([]);
    expect(
      dataOf(await getMedia(actor, { page: 1, pageSize: 10 })).items,
    ).toEqual([]);
  });

  it("produces independent AI generations", () => {
    const input = {
      field: "title",
      action: "expand",
      content: "First request",
    } as const;
    expect(
      dataOf(generateCopy(admin, { ...input, content: "Other actor" })).text,
    ).toContain("Other actor");
    expect(dataOf(generateCopy(actor, input)).text).toContain("First request");
    expect(
      dataOf(
        generateCopy(actor, {
          ...input,
          action: "translate",
          content: "第二次生成",
        }),
      ).text,
    ).toBe("A Moment Worth Sharing");
  });
});
