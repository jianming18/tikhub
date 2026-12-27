import {
  adminUserSortSchema,
  ERROR_CODES,
  jobStatusSchema,
  mediaFileStatusSchema,
  platformSchema,
  userRoleSchema,
} from "@tikhub/shared";
import { expect, it } from "vitest";
import { mockAdminLogs } from "./admin-insights";
import {
  getAccounts,
  getAdminUsers,
  getHealth,
  getJobs,
  getMedia,
  getOverview,
  getProfile,
  getPublication,
} from "./client";
import { mockPublishCalendar } from "./publish-calendar";

const admin = { userId: "user-alex", role: userRoleSchema.enum.admin };
const user = { userId: "user-jamie", role: userRoleSchema.enum.user };
const pagination = { page: 1, pageSize: 1 };

it("shows both owners only to administrators on media and calendar lists", async () => {
  const page = { page: 1, pageSize: 100 };
  const result = await getMedia(admin, page);
  if (!result.ok) throw Error();
  expect(new Set(result.data.items.map((r) => r.owner?.id))).toEqual(
    new Set([admin.userId, user.userId]),
  );
  const filtered = await getMedia(admin, { ...page, ownerId: user.userId });
  expect(
    filtered.ok &&
      filtered.data.items.every((r) => r.owner?.id === user.userId),
  ).toBe(true);
  const personal = await getMedia(user, page);
  expect(
    personal.ok &&
      personal.data.items.every((r) => r.userId === user.userId && !r.owner),
  ).toBe(true);
  const calendar = mockPublishCalendar(admin.userId, {
    ...page,
    socialAccountId: undefined,
    from: "2000-01-01T00:00:00Z",
    to: "2100-01-01T00:00:00Z",
  });
  expect(new Set(calendar.data.items.map((r) => r.owner?.id))).toEqual(
    new Set([admin.userId, user.userId]),
  );
});
it("scopes accounts and publication detail to their owners", async () => {
  const accounts = (await getAccounts(user)).data;
  expect(accounts.map(({ userId }) => userId)).not.toContain(
    (await getAccounts(admin)).data[0]?.userId,
  );
  expect(await getPublication(user, "publish-city")).toMatchObject({
    ok: false,
    error: { code: ERROR_CODES.NOT_FOUND },
  });
  expect(await getPublication(admin, "publish-city")).toMatchObject({
    ok: true,
    data: { id: "publish-city" },
  });
});

it("keeps unavailable metrics null in account data and serves overview summary", async () => {
  const accounts = (await getAccounts(user)).data;
  const overview = await getOverview(user);
  expect(overview.ok).toBe(true);
  for (const account of accounts) {
    const unavailable =
      account.platform === platformSchema.enum.tiktok
        ? "totalViews"
        : "totalLikes";
    expect(account[unavailable]).toBeNull();
  }
});

it("paginates filtered records and protects management queries", async () => {
  expect(await getAdminUsers(user, pagination)).toMatchObject({
    ok: false,
    error: { code: ERROR_CODES.FORBIDDEN },
  });
  expect(
    await getMedia(user, {
      ...pagination,
      status: mediaFileStatusSchema.enum.ready,
    }),
  ).toMatchObject({
    ok: true,
    data: {
      items: [{ status: mediaFileStatusSchema.enum.ready }],
      pagination: { total: 2, totalPages: 2 },
    },
  });
  expect(
    await getJobs(admin, {
      ...pagination,
      status: jobStatusSchema.enum.running,
    }),
  ).toMatchObject({
    ok: true,
    data: { pagination: { total: 1 } },
  });
  expect(await getHealth(admin)).toMatchObject({
    ok: true,
    data: { worker: { online: true } },
  });
});

it("filters jobs by UTC execution day before pagination", async () => {
  expect(
    await getJobs(admin, { ...pagination, runDate: "2001-01-01" }),
  ).toMatchObject({ ok: true, data: { items: [], pagination: { total: 0 } } });
});

it("returns no quota tier for admin and independent default limits for ordinary users", async () => {
  const adminProfile = await getProfile(admin);
  if (!adminProfile.ok) throw new Error("Missing admin profile");
  expect(adminProfile.data.quotaTier).toBeNull();
  const member = { userId: "user-jamie", role: userRoleSchema.enum.user };
  const first = await getProfile(member);
  if (!first.ok || !first.data.quotaTier)
    throw new Error("Missing member profile");
  first.data.quotaTier.maxAccounts = 0;
  expect(await getProfile(member)).toMatchObject({
    ok: true,
    data: {
      quotaTier: {
        name: "Default",
        maxAccounts: 5,
        maxDailyPublishes: 10,
        maxStorageBytes: 5368709120,
        maxFileSizeBytes: 1073741824,
      },
    },
  });
});

it("filters tasks by resolved user and platform before pagination", async () => {
  const match = {
    ...pagination,
    userId: admin.userId,
    email: "ALEX@",
    platform: platformSchema.enum.tiktok,
    status: jobStatusSchema.enum.running,
  };
  expect(await getJobs(admin, match)).toMatchObject({
    ok: true,
    data: { items: [{ id: "job-sync" }], pagination: { total: 1 } },
  });
  for (const changes of [
    { userId: user.userId },
    { platform: platformSchema.enum.youtube },
    { email: "%" },
  ])
    expect(await getJobs(admin, { ...match, ...changes })).toMatchObject({
      ok: true,
      data: { items: [], pagination: { total: 0 } },
    });
  expect(await getJobs(user, match)).toMatchObject({
    ok: false,
    error: { code: ERROR_CODES.FORBIDDEN },
  });
});

it("orders the full user set before paginating and keeps equal values stable", async () => {
  const sort = adminUserSortSchema.enum;
  for (const order of adminUserSortSchema.options) {
    const result = await getAdminUsers(admin, {
      ...pagination,
      pageSize: 100,
      sort: order,
    });
    if (!result.ok) throw new Error("Missing users");
    const rows = result.data.items;
    expect(rows.length).toBeGreaterThan(1);
    for (const [index, row] of rows.entries()) {
      if (!index) continue;
      const previous = rows[index - 1];
      const diff =
        order === sort.newest || order === sort.oldest
          ? Date.parse(row.createdAt) - Date.parse(previous.createdAt)
          : row.usage.storageBytes - previous.usage.storageBytes;
      if (!diff) expect(previous.id.localeCompare(row.id)).toBeLessThan(0);
      else
        expect(diff > 0).toBe(
          order === sort.oldest || order === sort.leastStorage,
        );
    }
    expect(
      await getAdminUsers(admin, { ...pagination, page: 2, sort: order }),
    ).toMatchObject({
      data: { items: [{ id: rows[1].id }], pagination: { total: rows.length } },
    });
  }
});

it("filters alert logs by notification ID", () => {
  expect(
    mockAdminLogs(admin.userId, {
      ...pagination,
      q: "mock-worker-alert",
      kind: "alert",
      level: "all",
    }),
  ).toMatchObject({
    data: { items: [{ id: "mock-worker-alert" }], pagination: { total: 1 } },
  });
});

it("only exposes bucket totals to the stored administrator role", async () => {
  const result = await getProfile(admin);
  if (!result.ok) throw new Error("Missing profile");
  expect(result.data.storageSummary?.bucketCount).toBeGreaterThan(0);
  const ordinary = await getProfile({ ...user, role: admin.role });
  if (!ordinary.ok) throw new Error("Missing profile");
  expect(ordinary.data).not.toHaveProperty("storageSummary");
});
