import {
  apiResponseSchema,
  overviewSchema,
  shiftDay,
  trendQuerySchema,
  trendResultSchema,
  userRoleSchema,
  utcDay,
} from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { mockAnalytics } from "./analytics";
import { getOverview } from "./client";
import { jobs, publishRecords } from "./data";
import {
  mockAnalyticsAccounts,
  mockManagedAccounts,
  mockTrends,
  mockVideo,
  mockVideos,
  mockWeekly,
} from "./overview-insights";
import { enqueueMockPublication } from "./publish-actions";

it("returns site-wide summary and platform services for admin overview", async () => {
  const actor = { userId: "user-alex", role: userRoleSchema.enum.admin };
  const result = apiResponseSchema(overviewSchema).parse(
    await getOverview(actor),
  );
  if (!result.ok) throw new Error("Missing overview fixture");
  expect(result.data.dashboard?.services?.tiktok?.configured).toBe(true);
  expect(result.data.dashboard?.services?.tiktok?.active).toBeGreaterThan(0);
  expect(result.data.dashboard?.services?.youtube?.configured).toBe(true);
});

it("limits owner metadata and cross-user searches to admins", async () => {
  const admin = { userId: "user-alex", role: userRoleSchema.enum.admin };
  const user = { userId: "user-jamie", role: userRoleSchema.enum.user };
  const found = await mockManagedAccounts(admin, undefined, "JAMIE@");
  const personal = await mockManagedAccounts(user);
  if (!found.ok || !personal.ok) throw new Error("Missing fixtures");
  expect(found.data.length).toBeGreaterThan(0);
  for (const a of found.data)
    expect(a).toMatchObject({ owner: { id: user.userId } });
  for (const a of personal.data) {
    expect(a.userId).toBe(user.userId);
    expect(a).not.toHaveProperty("owner");
  }
});
it("preserves account summary for a TikTok-only account", async () => {
  const result = await getOverview({
    userId: "user-riley",
    role: userRoleSchema.enum.user,
  });
  if (!result.ok) throw new Error("Missing Riley fixture");
  expect(result.data.dashboard?.services?.tiktok?.active).toBe(1);
});

it("scopes mock publication hours by owner, account, UTC window and local time", () => {
  const sample = publishRecords.find((r) => r.id === "publish-light");
  const job = jobs.find((j) => j.id === "job-light");
  if (!sample || !job) throw new Error("Missing submission fixture");
  const at = new Date(job.createdAt);
  const window = { from: utcDay(at), to: shiftDay(utcDay(at), 1) };
  const ids = [sample.socialAccountId];
  const read = (tz: string) =>
    mockAnalytics(sample.userId, ids, window, tz)?.activity;
  expect(read("UTC")?.slots?.[0]?.hour).toBe(at.getUTCHours());
  expect(read("Asia/Shanghai")?.slots?.[0]?.hour).toBe(
    (at.getUTCHours() + 8) % 24,
  );
  expect(mockAnalytics("other", ids, window)).toBeUndefined();
  expect(mockAnalytics(sample.userId, ["other"], window)).toBeUndefined();
  expect(
    mockAnalytics(sample.userId, ids, {
      from: window.to,
      to: shiftDay(window.to, 1),
    }),
  ).toBeUndefined();
});

it("returns ranking and titled activity together only when requested", () => {
  const sample = publishRecords.find((r) => r.id === "publish-light");
  const job = jobs.find((j) => j.id === "job-light");
  if (!sample || !job) throw new Error("Missing submission fixture");
  const from = utcDay(new Date(job.createdAt));
  const read = (params: Record<string, string>) => {
    const response = mockTrends(
      { userId: sample.userId, role: userRoleSchema.enum.user },
      trendQuerySchema.parse({
        socialAccountId: sample.socialAccountId,
        ...params,
      }),
    );
    if (!response.ok) throw new Error("Mock trends failed");
    return trendResultSchema.parse(response.data);
  };
  const options = { accounts: "end", activity: "1", timeZone: "Asia/Shanghai" };
  const result = read({ ...options, from, to: shiftDay(from, 1) });
  expect(result.accountEnds?.[0]?.socialAccountId).toBe(sample.socialAccountId);
  const activity = result.analytics?.activity;
  const slot = activity?.slots?.[0];
  if (!slot) throw new Error("Missing activity");
  expect(slot.titles).toEqual([sample.title]);
  expect(slot.count).toBe(1);
  expect(activity?.days[slot.day][slot.hour]).toBe(100);
  expect(
    read({ ...options, from: shiftDay(from, 1), to: shiftDay(from, 2) })
      .analytics,
  ).toBeUndefined();
  expect(
    read({ from: shiftDay(from, -1), to: from, metrics: "followers" })
      .analytics,
  ).toBeUndefined();
});

it("timestamps a submitted draft at enqueue, even if saved on an earlier day", () => {
  const record = publishRecords.find((row) => row.id === "publish-city");
  if (!record) throw new Error("Missing scheduled fixture");
  const now = "2026-03-02T00:01:00.000Z";
  const length = jobs.length;
  vi.useFakeTimers().setSystemTime(new Date(now));
  try {
    enqueueMockPublication({
      ...record,
      createdAt: "2026-03-01T23:59:00.000Z",
    });
    expect(jobs[length]?.createdAt).toBe(now);
  } finally {
    jobs.splice(length);
    vi.useRealTimers();
  }
});

it("reports actual daily coverage and distinct synced video totals on a 90 day window", () => {
  const response = mockTrends(
    { userId: "user-alex", role: userRoleSchema.enum.admin },
    trendQuerySchema.parse({ range: "90d", accounts: "end" }),
  );
  if (!response.ok) throw new Error("Missing trends");
  expect(response.data).not.toHaveProperty("coverage");
  const { series } = trendResultSchema.parse(response.data);
  const likes = series.find((s) => s.summary?.source === "youtube_daily");
  expect(likes?.summary?.days).toBe(30);
  expect(likes?.summary?.total).toBe(
    likes?.points.reduce((sum, p) => sum + (p.value ?? 0), 0),
  );
  const views = series.find((s) => s.summary?.source === "tiktok_videos");
  expect(views?.summary?.videoCount).toBeGreaterThan(0);
  expect(views?.summary?.total).toBe(views?.points.at(-1)?.value);
});

it("keeps cross-owner mock analytics read-only and admin-only", () => {
  const admin = { userId: "user-alex", role: userRoleSchema.enum.admin };
  const user = { userId: "user-jamie", role: userRoleSchema.enum.user };
  expect(mockAnalyticsAccounts(user)).toMatchObject({
    ok: false,
    error: { code: "FORBIDDEN" },
  });
  const list = mockAnalyticsAccounts(admin);
  if (!list.ok) throw new Error(list.error.message);
  expect(new Set(list.data.map((a) => a.owner.id))).toContain(user.userId);
  const id = "account-tiktok-jamie";
  const scope = { scope: "all", socialAccountId: id } as const;
  expect(mockVideos(admin, { ...scope, page: 1, pageSize: 1 })).toMatchObject({
    ok: true,
    data: { items: [{ socialAccountId: id }] },
  });
  expect(
    mockWeekly(admin, { ...scope, weekStart: "2026-12-21" }),
  ).toMatchObject({
    ok: true,
    data: { groups: [{ socialAccountId: id }], unusedMedia: [] },
  });
  expect(mockTrends(admin, { ...scope, accounts: "end" })).toMatchObject({
    ok: true,
    data: {
      accountEnds: expect.arrayContaining([
        expect.objectContaining({ socialAccountId: id }),
      ]),
    },
  });
  for (const a of list.data) {
    expect(a.status).not.toBe("disconnected");
    expect(Object.keys(a.profile)).toEqual(["alias"]);
    expect(Object.keys(a.owner).sort()).toEqual(["email", "id", "name"]);
  }
  expect(mockVideo(admin, id, `${id}-4`, {}).ok).toBe(false);
  expect(mockVideo(admin, id, `${id}-4`, { scope: "all" }).ok).toBe(true);
  expect(mockTrends(user, { scope: "all" })).toMatchObject({
    ok: false,
    error: { code: "FORBIDDEN" },
  });
});
