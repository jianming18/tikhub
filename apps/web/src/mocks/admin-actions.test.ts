import {
  adminLogLevelSchema,
  adminLogsQuerySchema,
  adminLogsResultSchema,
  adminUserUpdateSchema,
  aiProtocolSchema,
  aiSettingsInputSchema,
  DEFAULT_ALERT_COOLDOWN_SECONDS,
  defaultAlertThresholds,
  ERROR_CODES,
  jobStatusSchema,
  mediaFileStatusSchema,
  platformSchema,
  publishStatusSchema,
  quotaTierInputSchema,
  siteSettingsSchema,
  smtpTestInputSchema,
  storageNodeInputSchema,
  storageNodePatchSchema,
  storageNodeStatusSchema,
  userRoleSchema,
  userStatusSchema,
  utcDay,
} from "@tikhub/shared";
import { afterEach, expect, it, vi } from "vitest";
import { startOAuth } from "./account-actions";
import {
  mockAdminLogs,
  mockSaveSubscription,
  mockSubscriptions,
} from "./admin-insights";
import {
  getAdminSettings,
  mockAiModels,
  saveAiSettings,
  savePlatformSettings,
  saveRegistrationSettings,
  saveRuntimeSettings,
  saveSite,
  saveSmtpSettings,
  testAiSettings,
  testSmtpSettings,
} from "./admin-settings";
import {
  deleteStorageNode,
  saveStorageNode,
  syncStorageNode,
  testStorageNode,
} from "./admin-storage";
import {
  deleteAdminUser,
  deleteQuotaTier,
  saveQuotaTier,
  updateAdminUser,
} from "./admin-users";
import { generateCopy } from "./ai-actions";
import { getMockAuth, type MockActor } from "./auth";
import { getHealth, storageWithUsage } from "./client";
import {
  heartbeats,
  jobs,
  mediaFiles,
  publishRecords,
  quotaTiers,
  storageNodes,
} from "./data";
import { completeMedia, deleteMedia, reserveMedia } from "./media-actions";
import { mockPublish } from "./publish-targets";
import { codeOf as code, dataOf as data } from "./test-results";
import { getMockTour } from "./tour";
import { publishUsage } from "./workspace";

const admin = { userId: "user-alex", role: userRoleSchema.enum.admin };
const user = { userId: "user-jamie", role: userRoleSchema.enum.user };
const { tiktok, youtube } = platformSchema.enum;
const userStatus = userStatusSchema.enum;
const publicationStatus = publishStatusSchema.enum;
const mediaStatus = mediaFileStatusSchema.enum;
const nodeStatus = storageNodeStatusSchema.enum;
const jobStatus = jobStatusSchema.enum;
const password = "workspace-user-password";
const clip = {
  originalFilename: "operations.mp4",
  mimeType: "video/mp4",
  sizeBytes: 1234,
} as const;

function register(email: string) {
  const auth = getMockAuth();
  data(auth.register({ name: "Ops member", email, password }));
  const token = data(auth.signIn({ email, password }));
  const actor = auth.actorForSession(token);
  if (!actor) throw new Error("Missing registered actor");
  return { actor, token };
}

function queue(actor: MockActor) {
  const account = data(startOAuth(actor, youtube));
  const { mediaFileId } = data(reserveMedia(actor, clip));
  data(completeMedia(actor, mediaFileId));
  const batchId = crypto.randomUUID();
  const id = crypto.randomUUID();
  const [result] = data(
    mockPublish(actor.userId, {
      batchId,
      targets: [
        {
          id,
          mediaFileId,
          socialAccountId: account.id,
          copy: { title: "Operations preview" },
          scheduledAt: null,
          scheduleTimeZone: null,
          platformParams: {
            youtube: {
              visibility: "private",
              categoryId: "22",
              madeForKids: false,
            },
          },
        },
      ],
    }),
  ).results;
  if (result.error) throw new Error(result.error.code);
  const record = result.target;
  return { account, record, mediaFileId };
}

afterEach(() => vi.restoreAllMocks());

it("defaults unsaved alerts and preserves custom subscription values", () => {
  const id = crypto.randomUUID();
  expect(mockSubscriptions(id).data.items).toEqual(
    expect.arrayContaining(
      Object.entries(defaultAlertThresholds)
        .map(([alertType, threshold]) => ({
          alertType,
          threshold,
          enabled: false,
          cooldownSeconds: DEFAULT_ALERT_COOLDOWN_SECONDS,
          updatedAt: null,
        }))
        .map((item) => expect.objectContaining(item)),
    ),
  );
  const custom = {
    enabled: true,
    threshold: { readyJobs: 42 },
    cooldownSeconds: 600,
  };
  mockSaveSubscription(id, "queue_backlog", custom);
  expect(mockSubscriptions(id).data.items).toContainEqual(
    expect.objectContaining({ alertType: "queue_backlog", ...custom }),
  );
});

it("validates management fields without accepting role edits or credential-bearing URLs", () => {
  expect(adminUserUpdateSchema.safeParse({ role: "admin" }).success).toBe(
    false,
  );
  expect(
    adminUserUpdateSchema.safeParse({
      tierId: "tier-default",
      status: userStatus.disabled,
    }).success,
  ).toBe(true);
  expect(siteSettingsSchema.parse({ domain: "  EXAMPLE.test " }).domain).toBe(
    "example.test",
  );
  expect(
    siteSettingsSchema.safeParse({ domain: "https://example.test/secret" })
      .success,
  ).toBe(false);
  const ai = {
    enabled: true,
    baseUrl: "https://user:pass@example.test/v1",
    model: "preview",
    protocol: aiProtocolSchema.enum.responses,
  };
  expect(aiSettingsInputSchema.safeParse(ai).success).toBe(false);
  expect(
    aiSettingsInputSchema.safeParse({ ...ai, baseUrl: ":bad" }).success,
  ).toBe(false);
  expect(smtpTestInputSchema.safeParse({ to: "invalid" }).success).toBe(false);
  expect(
    quotaTierInputSchema.safeParse({
      name: "Small",
      maxAccounts: 3,
      maxDailyPublishes: 3,
      maxStorageBytes: 10,
      maxFileSizeBytes: -1,
    }).success,
  ).toBe(false);
});

it("protects the unique administrator and rejects normal users from administrative mutations", () => {
  expect(
    code(updateAdminUser(admin, admin.userId, { status: userStatus.disabled })),
  ).toBe(ERROR_CODES.CANNOT_MODIFY_ADMIN);
  expect(
    code(updateAdminUser(admin, admin.userId, { tierId: "tier-default" })),
  ).toBe(ERROR_CODES.CANNOT_MODIFY_ADMIN);
  expect(code(deleteAdminUser(admin, admin.userId))).toBe(
    ERROR_CODES.CANNOT_MODIFY_ADMIN,
  );
  expect(
    code(updateAdminUser(user, user.userId, { status: userStatus.disabled })),
  ).toBe(ERROR_CODES.FORBIDDEN);
  expect(code(getAdminSettings(user))).toBe(ERROR_CODES.FORBIDDEN);
  expect(code(saveSite(user, { domain: "blocked.example.test" }))).toBe(
    ERROR_CODES.FORBIDDEN,
  );
});

it("revokes sessions, cancels queued publications, resumes account sync on re-enable, and queues media on deletion", () => {
  const email = "managed-user@example.test";
  const { actor, token } = register(email);
  const { account, record, mediaFileId } = queue(actor);
  const auth = getMockAuth();
  data(updateAdminUser(admin, actor.userId, { status: userStatus.disabled }));
  expect(auth.actorForSession(token)).toBeNull();
  expect(code(auth.signIn({ email, password }))).toBe(
    ERROR_CODES.USER_DISABLED,
  );
  expect(publishRecords.find(({ id }) => id === record.id)?.status).toBe(
    publicationStatus.cancelled,
  );
  expect(
    jobs.find(({ payload }) => payload.publishRecordId === record.id)?.status,
  ).toBe(jobStatus.cancelled);
  expect(publishUsage(actor.userId, utcDay())).toBe(0);
  data(updateAdminUser(admin, actor.userId, { status: userStatus.active }));
  expect(auth.actorForSession(token)).toBeNull();
  const resumedToken = data(auth.signIn({ email, password }));
  expect(auth.actorForSession(resumedToken)?.userId).toBe(actor.userId);
  expect(data(startOAuth(actor, tiktok)).id).not.toBe(account.id);
  data(deleteAdminUser(admin, actor.userId));
  expect(auth.actorForSession(resumedToken)).toBeNull();
  expect(auth.listUsers().some(({ id }) => id === actor.userId)).toBe(false);
  expect(publishRecords.some(({ id }) => id === record.id)).toBe(false);
  expect(mediaFiles.find(({ id }) => id === mediaFileId)).toMatchObject({
    status: mediaStatus.deleting,
    userId: null,
  });
  expect(
    jobs.find(({ payload }) => payload.mediaFileId === mediaFileId)?.status,
  ).toBe(jobStatus.queued);
});

it("protects media until its last unfinished publication is resolved", () => {
  const { actor } = register("media-references@example.test");
  const { record, mediaFileId } = queue(actor);
  const stored = publishRecords.find((row) => row.id === record.id);
  if (!stored) throw new Error("Missing stored record");
  for (const status of [
    publicationStatus.draft,
    publicationStatus.queued,
    publicationStatus.running,
  ]) {
    stored.status = status;
    expect(code(deleteMedia(actor, mediaFileId))).toBe(
      ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
    );
    expect(mediaFiles.find((file) => file.id === mediaFileId)?.status).toBe(
      mediaStatus.ready,
    );
  }
  stored.status = publicationStatus.manual_review;
  data(deleteMedia(actor, mediaFileId));
  data(deleteAdminUser(admin, actor.userId));
});

it("guards running publications when deleting a user", () => {
  const { actor } = register("running-user@example.test");
  const { record } = queue(actor);
  const stored = publishRecords.find(({ id }) => id === record.id);
  if (!stored) throw new Error("Missing stored record");
  stored.status = publicationStatus.running;
  expect(code(deleteAdminUser(admin, actor.userId))).toBe(
    ERROR_CODES.ACTIVE_PUBLISH_IN_PROGRESS,
  );
  stored.status = publicationStatus.queued;
  data(deleteAdminUser(admin, actor.userId));
});

it("enforces one default quota tier and protects references", () => {
  const original = quotaTiers.find(({ isDefault }) => isDefault);
  if (!original) throw new Error("Missing default tier");
  const added = data(
    saveQuotaTier(admin, {
      name: "Creator",
      maxAccounts: 7,
      maxDailyPublishes: 12,
      maxStorageBytes: 8192,
      maxFileSizeBytes: 4096,
    }),
  );
  expect(code(saveQuotaTier(admin, { maxStorageBytes: 4095 }, added.id))).toBe(
    ERROR_CODES.VALIDATION_ERROR,
  );
  expect(
    data(
      saveQuotaTier(
        admin,
        { maxStorageBytes: 4096, isDefault: false },
        added.id,
      ),
    ).maxStorageBytes,
  ).toBe(4096);
  expect(code(saveQuotaTier(user, { isDefault: true }, added.id))).toBe(
    ERROR_CODES.FORBIDDEN,
  );
  data(saveQuotaTier(admin, { isDefault: true }, added.id));
  expect(
    quotaTiers.filter(({ isDefault }) => isDefault).map(({ id }) => id),
  ).toEqual([added.id]);
  expect(code(deleteQuotaTier(admin, added.id))).toBe(
    ERROR_CODES.QUOTA_TIER_DEFAULT,
  );
  const { actor } = register("quota-tier-member@example.test");
  expect(
    getMockAuth()
      .listUsers()
      .find(({ id }) => id === actor.userId)?.tierId,
  ).toBe(added.id);
  data(saveQuotaTier(admin, { isDefault: true }, original.id));
  expect(code(deleteQuotaTier(admin, added.id))).toBe(
    ERROR_CODES.QUOTA_TIER_IN_USE,
  );
  data(updateAdminUser(admin, actor.userId, { tierId: original.id }));
  data(deleteQuotaTier(admin, added.id));
  data(deleteAdminUser(admin, actor.userId));
});

it("retains credential presence on update while keeping secrets out of the result", () => {
  const fields = {
    name: "Storage test",
    accountId: "f".repeat(32),
    bucket: "test-bucket",
    status: nodeStatus.readonly,
    capacityLimitBytes: 20,
  };
  expect(code(saveStorageNode(admin, fields))).toBe(
    ERROR_CODES.SERVICE_CONFIGURATION_INCOMPLETE,
  );
  const request = storageNodeInputSchema.parse({
    ...fields,
    accessKeyId: "fixture-access",
    analyticsToken: "fixture-analytics",
    secretAccessKey: "fixture-secret",
  });
  const result = data(saveStorageNode(admin, request));
  expect(result).not.toHaveProperty("analyticsToken");
  expect(result).not.toHaveProperty("secretAccessKey");
  expect(result).not.toHaveProperty("accessKeyId");
  expect(
    data(
      saveStorageNode(
        admin,
        storageNodePatchSchema.parse({ secretAccessKey: "replacement" }),
        result.id,
      ),
    ),
  ).toMatchObject({ hasCredentials: true });
  expect(
    data(
      saveStorageNode(
        admin,
        storageNodeInputSchema.parse({
          ...fields,
          secretAccessKey: "",
          capacityLimitBytes: 25,
        }),
        result.id,
      ),
    ),
  ).toMatchObject({ hasCredentials: true, capacityLimitBytes: 25 });
  expect(code(deleteStorageNode(admin, "storage-primary"))).toBe(
    ERROR_CODES.STORAGE_NODE_IN_USE,
  );
  data(testStorageNode(admin, result.id));
  data(deleteStorageNode(admin, result.id));
});

it("rotates eligible preview nodes and reports the usage of confirmed files", () => {
  const original = [...storageNodes];
  const fixture = original.find(({ id }) => id === "storage-primary");
  if (!fixture) throw new Error("Missing storage fixture");
  const ids = ["A", "B", "C"];
  storageNodes.splice(
    0,
    storageNodes.length,
    ...ids.map((id) => ({
      ...fixture,
      objectBytes: 0,
      id,
      status: nodeStatus.active,
      capacityLimitBytes: 2 * clip.sizeBytes,
    })),
  );
  const uploads: string[] = [];
  try {
    for (const nodeId of ["A", "B", "C", "A", "B", "C"]) {
      const reservation = data(reserveMedia(user, clip));
      uploads.push(reservation.mediaFileId);
      expect(
        mediaFiles.find(({ id }) => id === reservation.mediaFileId)
          ?.storageNodeId,
      ).toBe(nodeId);
    }
    expect(code(reserveMedia(user, clip))).toBe(
      ERROR_CODES.STORAGE_CAPACITY_EXCEEDED,
    );
    expect(storageWithUsage().map(({ usedBytes }) => usedBytes)).toEqual([
      0, 0, 0,
    ]);
    data(completeMedia(user, uploads[0]));
    data(completeMedia(user, uploads[0]));
    expect(storageWithUsage().map(({ usedBytes }) => usedBytes)).toEqual([
      clip.sizeBytes,
      0,
      0,
    ]);
    data(deleteMedia(user, uploads[0]));
    expect(storageWithUsage().map(({ usedBytes }) => usedBytes)).toEqual([
      0, 0, 0,
    ]);
  } finally {
    storageNodes.splice(0, storageNodes.length, ...original);
    for (const id of uploads) {
      const index = mediaFiles.findIndex((file) => file.id === id);
      if (index >= 0) mediaFiles.splice(index, 1);
    }
  }
});

it("expires a stale worker heartbeat after 90 seconds", async () => {
  const latest = heartbeats[0];
  if (!latest) throw new Error("Missing heartbeat");
  const timestamp = Date.parse(latest.lastHeartbeatAt);
  const clock = vi.spyOn(Date, "now").mockReturnValue(timestamp + 90_000);
  expect(data(await getHealth(admin)).worker.online).toBe(true);
  clock.mockReturnValue(timestamp + 90_001);
  expect(data(await getHealth(admin)).worker).toMatchObject({
    online: false,
    lastHeartbeatAt: latest.lastHeartbeatAt,
  });
});

it("changes non-secret settings, selects AI endpoints and shares registration, SMTP and AI switches with user routes", () => {
  const before = data(getAdminSettings(admin));
  expect(before.tour).toEqual(getMockTour());
  expect(before.alertSubscriptions).toEqual(
    mockSubscriptions(admin.userId).data,
  );
  const ai = {
    enabled: true,
    model: "new-model",
    baseUrl: "https://preview.example.test/v1",
    protocol: aiProtocolSchema.enum.responses,
  };
  try {
    expect(
      data(saveSite(admin, { domain: "studio.example.test" })).oauthCallbacks
        .youtube,
    ).toBe("https://studio.example.test/api/accounts/oauth/youtube/callback");
    const platform = data(
      savePlatformSettings(admin, tiktok, {
        clientId: "studio",
        clientSecret: "private-value",
      }),
    );
    expect(platform.platforms.tiktok).toEqual({
      clientId: "studio",
      hasSecret: true,
    });
    expect(
      data(savePlatformSettings(admin, tiktok, { clientId: "studio-next" }))
        .platforms.tiktok.hasSecret,
    ).toBe(true);
    expect(
      data(saveAiSettings(admin, { ...ai, apiKey: "private-key" })).ai,
    ).not.toHaveProperty("apiKey");
    const { models } = data(mockAiModels(admin, { apiKey: "" }));
    expect(models).toEqual([...new Set(models)].sort());
    expect(models).toContain("gpt-4o-mini");
    expect(code(mockAiModels(user, {}))).toBe(ERROR_CODES.FORBIDDEN);
    expect(
      code(mockAiModels(admin, { baseUrl: "https://other.example.test/v1" })),
    ).toBe(ERROR_CODES.VALIDATION_ERROR);
    expect(data(testAiSettings(admin, {}))).toMatchObject({
      path: "/responses",
      protocol: ai.protocol,
    });
    expect(
      data(
        testAiSettings(admin, {
          protocol: aiProtocolSchema.enum.chat_completions,
        }),
      ).path,
    ).toBe("/chat/completions");
    data(saveAiSettings(admin, { ...ai, enabled: false }));
    expect(
      code(
        generateCopy(user, {
          field: "description",
          action: "expand",
          content: "Create a preview",
        }),
      ),
    ).toBe(ERROR_CODES.AI_SERVICE_DISABLED);
    const { hasSecret: _hasSecret, ...smtp } = before.smtp;
    data(saveSmtpSettings(admin, { ...smtp, enabled: false }));
    expect(code(testSmtpSettings(admin, { to: "ops@example.test" }))).toBe(
      ERROR_CODES.EMAIL_SERVICE_DISABLED,
    );
    expect(code(getMockAuth().checkReset() ?? { ok: true, data: null })).toBe(
      ERROR_CODES.EMAIL_SERVICE_DISABLED,
    );
    expect(
      data(testSmtpSettings(admin, { to: "ops@example.test", enabled: true })),
    ).toEqual({ to: "ops@example.test" });
    data(saveRegistrationSettings(admin, { registrationEnabled: false }));
    expect(
      code(
        getMockAuth().register({
          email: "disallowed@example.test",
          name: "Blocked",
          password,
        }),
      ),
    ).toBe(ERROR_CODES.REGISTRATION_DISABLED);
    expect(
      data(
        saveRuntimeSettings(admin, {
          scheduler: {
            expectedUpdatedAt: before.versions?.scheduler ?? null,
            ...before.scheduler,
            publishConcurrency: 8,
          },
        }),
      ).scheduler,
    ).toMatchObject({
      publishConcurrency: 8,
    });
    expect(
      code(
        saveRuntimeSettings(admin, {
          storage_policy: {
            retentionDays: 9,
            unpublishedRetentionDays:
              before.storage_policy.unpublishedRetentionDays,
            expectedUpdatedAt: before.versions?.storage_policy ?? null,
          },
          scheduler: {
            ...before.scheduler,
            expectedUpdatedAt: before.versions?.scheduler ?? null,
          },
        }),
      ),
    ).toBe(ERROR_CODES.SITE_SETTINGS_CONFLICT);
    expect(data(getAdminSettings(admin)).storage_policy).toEqual(
      before.storage_policy,
    );
  } finally {
    const { hasSecret: _aiSecret, ...ai } = before.ai;
    const { hasSecret: _smtpSecret, ...smtp } = before.smtp;
    data(saveAiSettings(admin, ai));
    data(saveSmtpSettings(admin, smtp));
    data(saveRegistrationSettings(admin, before.auth));
    data(
      saveRuntimeSettings(admin, {
        scheduler: {
          ...before.scheduler,
          expectedUpdatedAt:
            data(getAdminSettings(admin)).versions?.scheduler ?? null,
        },
      }),
    );
  }
});

it("audits each accepted mock sync without advancing samples or duplicating jobs", () => {
  const node = {
    ...storageNodes[0],
    id: crypto.randomUUID(),
    nextSyncAt: new Date(Date.now() + 60000).toISOString(),
  };
  const sample = node.sampleAt;
  storageNodes.push(node);
  try {
    expect(code(syncStorageNode(user, node.id))).toBe(ERROR_CODES.FORBIDDEN);
    expect(code(syncStorageNode(admin, node.id))).toBe(
      ERROR_CODES.SYNC_COOLDOWN_ACTIVE,
    );
    node.nextSyncAt = new Date(0).toISOString();
    const { taskId } = data(syncStorageNode(admin, node.id));
    expect(data(syncStorageNode(admin, node.id))).toEqual({ taskId });
    expect(node.sampleAt).toBe(sample);
    const logs = data(
      mockAdminLogs(admin.userId, {
        kind: "audit",
        level: "info",
        q: node.id,
        page: 1,
        pageSize: 10,
      }),
    );
    const summaries = logs.items
      .filter((row) => row.kind === "audit")
      .map((row) => row.summary.changeSummary);
    expect(summaries).toHaveLength(2);
    expect(summaries).toContainEqual({ taskId, reused: true });
    expect(summaries).toContainEqual({ taskId, reused: false });
  } finally {
    storageNodes.splice(storageNodes.indexOf(node), 1);
    const index = jobs.findIndex((job) => job.payload.nodeId === node.id);
    if (index >= 0) jobs.splice(index, 1);
  }
});

it("returns the unified log contract and consistent segment counts in preview", () => {
  const defaults = adminLogsQuerySchema.parse({});
  expect(defaults).toEqual({
    kind: "all",
    level: "all",
    page: 1,
    pageSize: 20,
  });
  const { counts } = adminLogsResultSchema.parse(
    data(mockAdminLogs(admin.userId, defaults)),
  );
  expect(counts.all).toBe(counts.info + counts.warn + counts.error);
  for (const level of adminLogLevelSchema.options) {
    const result = adminLogsResultSchema.parse(
      data(mockAdminLogs(admin.userId, { ...defaults, level, pageSize: 100 })),
    );
    expect(result.counts).toEqual(counts);
    expect(result.items).toHaveLength(counts[level]);
    expect(result.items.map((item) => item.timestamp)).toEqual(
      result.items
        .map((item) => item.timestamp)
        .sort()
        .reverse(),
    );
  }
});

it("filters log counts and pages by literal keyword and UTC dates", ({
  onTestFinished,
}) => {
  const fixture = {
    ...jobs[0],
    id: "job-log-fixture",
    status: jobStatusSchema.enum.failed,
    lastError: "private",
  };
  jobs.push(fixture);
  onTestFinished(() => {
    jobs.splice(jobs.indexOf(fixture), 1);
  });
  const read = (query: object) =>
    adminLogsResultSchema.parse(
      data(mockAdminLogs(admin.userId, adminLogsQuerySchema.parse(query))),
    );
  const result = read({ level: "error", q: " JOB-LOG-FIXTURE " });
  expect(result.counts).toMatchObject({ error: 1, all: 1 });
  expect(result.pagination.total).toBe(1);
  expect(result.items[0]).toMatchObject({
    kind: "job",
    summary: { status: "failed", lastError: null },
  });
  expect(read({ q: "%" }).counts.all).toBe(0);
  const platform = { kind: "platform", q: "VIDEO_LIST" };
  const errors = read({ ...platform, level: "error" });
  expect(errors.counts).toEqual({ all: 1, warn: 1, error: 0, info: 0 });
  expect(errors.items).toEqual([]);
  expect(read({ ...platform, level: "warn" }).items).toMatchObject([
    { kind: "platform" },
  ]);
  expect(read({ ...platform, kind: "alert" }).counts.all).toBe(0);
  expect(read({ from: "2001-01-01", to: "2001-01-02" }).counts.all).toBe(0);
  for (const query of [
    { from: "2026-01-01" },
    { from: "2026-01-01", to: "2026-04-02" },
    { q: "x".repeat(121) },
  ])
    expect(adminLogsQuerySchema.safeParse(query).success).toBe(false);
});
