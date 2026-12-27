import {
  adminAuditLogs,
  type Db,
  jobState,
  jobs,
  quotaTiers,
  storageNodes,
} from "@tikhub/db";
import {
  adminJobSchema,
  adminLogsResultSchema,
  adminOverviewSchema,
  adminQuotaTierSchema,
  adminUserSchema,
  adminUserSortSchema,
  auditActionSchema,
  auditTargetSchema,
  ERROR_CODES,
  paginatedDataSchema,
  storageNodeStatusSchema,
} from "@tikhub/shared";
import { decryptSecret } from "@tikhub/shared/server";
import { eq } from "drizzle-orm";
import { expect, vi } from "vitest";
import * as preflight from "./r2-preflight";
import { syncNode } from "./storage";

type AdminApi = (
  path: string,
  method?: string,
  cookie?: string,
  body?: object,
) => Promise<Response>;

export async function storageSyncCases(
  api: AdminApi,
  user: string,
  ordinaryCookie: string,
  db: Db,
  admin: string,
  adminCookie: string,
) {
  const nodes = "/api/admin/storage-nodes";
  const body = {
    name: "R2 test",
    accountId: crypto.randomUUID().replaceAll("-", ""),
    bucket: "test-bucket",
    status: storageNodeStatusSchema.enum.active,
    capacityLimitBytes: 0,
    accessKeyId: "fixture-api-key",
    secretAccessKey: "fixture-api-secret",
    analyticsToken: "fixture-analytics-token",
  };
  expect(
    (await api(`${nodes}/preflight`, "POST", ordinaryCookie, body)).status,
  ).toBe(403);
  const added = await localNodeRequest(nodes, "POST", adminCookie, body);
  expect(added.status).toBe(200);
  const { data: node } = await added.json();
  const url = `${nodes}/${node.id}`;
  try {
    expect(node).toMatchObject({
      hasAnalyticsToken: true,
      hasCredentials: true,
      fresh: false,
      classA: null,
      classB: null,
      writeAvailable: false,
      pauseReason: "STATS_UNAVAILABLE",
      objectBytes: null,
    });
    for (const key of [
      "analyticsToken",
      "secretAccessKey",
      "accessKeyId",
      "analyticsEncrypted",
    ])
      expect(node).not.toHaveProperty(key);
    expect(
      (
        await localNodeRequest(nodes, "POST", adminCookie, {
          ...body,
          name: "Duplicate",
        })
      ).status,
    ).toBe(409);
    expect((await api(`${url}/sync`, "POST", ordinaryCookie)).status).toBe(403);
    const actionType = auditActionSchema.enum.request_r2_sync;
    const targetType = auditTargetSchema.enum.storage_node;
    const audit = async () => {
      const response = await api(
        `/api/admin/ops/logs?level=info&q=${encodeURIComponent(node.id)}`,
      );
      const { items } = adminLogsResultSchema.parse(
        (await response.json()).data,
      );
      return items.flatMap((row) =>
        row.kind === "audit" &&
        row.summary.actionType === actionType &&
        row.summary.targetType === targetType &&
        row.summary.targetId === node.id
          ? [row.summary]
          : [],
      );
    };
    expect(await audit()).toHaveLength(0);
    // 配置保存会自动入队。模拟采集结束，先验证冷却，再验证两次并发手动申请。
    const key = eq(jobs.dedupeKey, `r2:${node.id}`);
    await db.update(jobs).set({ status: jobState.succeeded }).where(key);
    const retryAt = new Date(Date.now() + 60000);
    await db
      .update(storageNodes)
      .set({
        nextSyncAt: retryAt,
        sampleAt: new Date(),
        operationsAt: new Date(),
        objectBytes: 20n,
        classA: 384,
        classB: 904,
      })
      .where(eq(storageNodes.id, node.id));
    // Read-only changes are local. Keep in-flight reads and the current sample, including the cooldown.
    for (const status of [
      storageNodeStatusSchema.enum.readonly,
      storageNodeStatusSchema.enum.active,
    ]) {
      const updated = await api(url, "PATCH", adminCookie, { status });
      expect(updated.status).toBe(200);
      expect(await updated.json()).toMatchObject({
        data: {
          status,
          fresh: true,
          classA: 384,
          classB: 904,
          writeAvailable: status === "active",
          pauseReason: null,
          nextSyncAt: retryAt.toISOString(),
        },
      });
    }
    const cooldown = await api(`${url}/sync`, "POST");
    expect(cooldown.status).toBe(429);
    expect(await cooldown.json()).toMatchObject({
      error: {
        code: ERROR_CODES.SYNC_COOLDOWN_ACTIVE,
        details: { retryAt: retryAt.toISOString() },
      },
    });
    await db
      .update(storageNodes)
      .set({ nextSyncAt: new Date(0) })
      .where(eq(storageNodes.id, node.id));
    // 直接触发事务内的审计鉴权失败，新增任务应随之回滚。
    await expect(syncNode(node.id, user)).rejects.toMatchObject({
      code: ERROR_CODES.FORBIDDEN,
    });
    expect(await db.select().from(jobs).where(key)).toHaveLength(1);
    expect(await audit()).toHaveLength(0);
    const sync = async () => {
      const result = await api(`${url}/sync`, "POST");
      expect(result.status).toBe(202);
      return (await result.json()).data.taskId;
    };
    const [a, b] = await Promise.all([sync(), sync()]);
    expect(a).toBeTruthy();
    expect(b).toEqual(a);
    await expect(syncNode(node.id, user)).rejects.toMatchObject({
      code: ERROR_CODES.FORBIDDEN,
    });
    const retained = await db
      .select({ id: jobs.id, status: jobs.status })
      .from(jobs)
      .where(key);
    expect(retained.filter((job) => job.status === jobState.queued)).toEqual([
      { id: a, status: jobState.queued },
    ]);
    const lookup = async (jobId: string) => {
      const response = await api(
        `/api/admin/ops/jobs?${new URLSearchParams({ jobId })}`,
      );
      expect(response.status).toBe(200);
      return paginatedDataSchema(adminJobSchema).parse(
        (await response.json()).data,
      ).items;
    };
    const matches = await lookup(a);
    expect(matches).toHaveLength(1);
    expect(matches[0].payload).toEqual({ nodeId: node.id });
    expect(await lookup(a.slice(1))).toEqual([]);
    const logs = await audit();
    expect(logs).toHaveLength(2);
    for (const reused of [false, true])
      expect(logs).toContainEqual(
        expect.objectContaining({
          actorUserId: admin,
          actionType,
          targetType,
          targetId: node.id,
          changeSummary: { taskId: a, reused },
        }),
      );
    const csv = await api(
      `/api/admin/ops/logs/export?level=info&q=${encodeURIComponent(node.id)}`,
    );
    expect(csv.status).toBe(200);
    const text = await csv.text();
    expect(text.split(a)).toHaveLength(3);
    expect(text).not.toContain(body.analyticsToken);
  } finally {
    await api(url, "DELETE");
  }
}

export async function defaultTierCases(
  db: Db,
  api: AdminApi,
  ordinaryCookie: string,
) {
  const path = "/api/admin/quota-tiers";
  const defaults = () =>
    db.select().from(quotaTiers).where(eq(quotaTiers.isDefault, true));
  const [original] = await defaults();
  const url = `${path}/${original.id}`;
  const audit = () =>
    db
      .select()
      .from(adminAuditLogs)
      .where(eq(adminAuditLogs.targetId, original.id));
  const before = await audit();
  const patch = { isDefault: false, maxAccounts: original.maxAccounts + 1 };
  expect((await api(url, "PATCH", ordinaryCookie, patch)).status).toBe(403);
  for (const response of [
    await api(url, "PATCH", undefined, patch),
    await api(url, "DELETE"),
  ]) {
    expect(response.status).toBe(409);
    expect((await response.json()).error.code).toBe(
      ERROR_CODES.QUOTA_TIER_DEFAULT,
    );
  }
  expect(await defaults()).toEqual([original]);
  expect(await audit()).toEqual(before);
  const created = await api(path, "POST", undefined, {
    name: "Alternate",
    maxAccounts: 1,
    maxDailyPublishes: 1,
    maxStorageBytes: 10,
    maxFileSizeBytes: 5,
  });
  expect(created.status).toBe(200);
  const id = (await created.json()).data.id;
  const alternate = `${path}/${id}`;
  try {
    const edit = await api(alternate, "PATCH", undefined, patch);
    expect(edit.status).toBe(200);
    expect((await edit.json()).data).toMatchObject(patch);
    expect(
      (await api(alternate, "PATCH", undefined, { isDefault: true })).status,
    ).toBe(200);
    expect(await defaults()).toMatchObject([{ id }]);
  } finally {
    expect(
      (await api(url, "PATCH", undefined, { isDefault: true })).status,
    ).toBe(200);
    expect((await api(alternate, "DELETE")).status).toBe(200);
  }
}

export async function adminListCases(api: AdminApi, user: string) {
  const path = "/api/admin/quota-tiers";
  const created = await api(path, "POST", undefined, {
    name: "Capacity boundary",
    maxAccounts: 0,
    maxDailyPublishes: 0,
    maxStorageBytes: 10,
    maxFileSizeBytes: 5,
  });
  expect(created.status).toBe(200);
  const tier = `${path}/${(await created.json()).data.id}`;
  try {
    for (const patch of [
      { maxStorageBytes: 4 },
      { maxFileSizeBytes: 11 },
      { maxFileSizeBytes: 0 },
    ]) {
      const result = await api(tier, "PATCH", undefined, patch);
      expect(result.status).toBe(400);
      expect(await result.json()).toMatchObject({
        error: { code: ERROR_CODES.VALIDATION_ERROR },
      });
    }
    // 单独更新均合法，串行合并后只能有一个成功。
    const results = await Promise.all(
      [{ maxStorageBytes: 6 }, { maxFileSizeBytes: 9 }].map((patch) =>
        api(tier, "PATCH", undefined, patch),
      ),
    );
    expect(results.map((response) => response.status).sort()).toEqual([
      200, 400,
    ]);
  } finally {
    expect((await api(tier, "DELETE")).status).toBe(200);
  }
  const sorts = adminUserSortSchema.enum;
  async function first(sort: string) {
    const response = await api(`/api/admin/users?sort=${sort}&pageSize=1`);
    expect(response.status).toBe(200);
    return paginatedDataSchema(adminUserSchema).parse(
      (await response.json()).data,
    ).items[0];
  }
  expect((await first(sorts.mostStorage)).id).toBe(user);
  expect((await first(sorts.leastStorage)).usage.storageBytes).toBe(0);
  expect(
    (await first(sorts.newest)).createdAt >=
      (await first(sorts.oldest)).createdAt,
  ).toBe(true);
  expect((await api("/api/admin/users?sort=unknown")).status).toBe(400);
  const response = await api(`/api/admin/ops/logs?kind=alert&q=missing`);
  expect(response.status).toBe(200);
  expect((await response.json()).data).toMatchObject({
    items: [],
    pagination: { total: 0 },
  });
}

export async function deleteAndCheckUserCounts(
  api: (path: string, method?: string) => Promise<Response>,
  user: string,
) {
  async function snapshot() {
    const [overview, list, tiers] = await Promise.all(
      ["overview", "users", "quota-tiers"].map(async (path) => {
        const response = await api(`/api/admin/${path}`);
        expect(response.status).toBe(200);
        return (await response.json()).data;
      }),
    );
    const summary = adminOverviewSchema.parse(overview);
    const { items, pagination } =
      paginatedDataSchema(adminUserSchema).parse(list);
    const assigned = adminQuotaTierSchema
      .array()
      .parse(tiers)
      .reduce((sum, tier) => sum + tier.assignedUsers, 0);
    expect(assigned).toBe(items.filter((row) => row.tierId !== null).length);
    expect(summary.totalUsers).toBe(pagination.total);
    return { summary, items };
  }

  // 先预热总览，删除响应返回后立即模拟用户管理页的三路刷新。
  const before = await snapshot();
  const day = before.items
    .find((row) => row.id === user)
    ?.createdAt.slice(0, 10);
  const previous = before.summary.daily.find((row) => row.date === day);
  expect.assert(previous);
  expect((await api(`/api/admin/users/${user}`, "DELETE")).status).toBe(200);
  const { summary } = await snapshot();
  expect(summary.totalUsers).toBe(before.summary.totalUsers - 1);
  expect(summary.daily.find((row) => row.date === day)?.registrations).toBe(
    previous.registrations - 1,
  );
}

// Exercise the real Next handlers with the suite's Better Auth session, without sending fixture credentials to Cloudflare.
async function localNodeRequest(
  path: string,
  method: string,
  cookie: string,
  body: object,
  valid = true,
  cycle?: { periodStart: Date; periodEnd: Date },
) {
  const { getWebEnv } = await import("../env");
  const origin = getWebEnv().BETTER_AUTH_URL;
  const request = new Request(new URL(path, origin), {
    method,
    headers: { cookie, origin, "content-type": "application/json" },
    body: JSON.stringify(body),
  });
  const spy = vi.spyOn(preflight, "inspectR2").mockResolvedValue({
    storage: valid,
    analytics: true,
    period: valid
      ? {
          periodStart: (
            cycle?.periodStart ?? new Date(Date.now() - 60000)
          ).toISOString(),
          periodEnd: (
            cycle?.periodEnd ?? new Date(Date.now() + 86400000)
          ).toISOString(),
        }
      : null,
    cors: "compatible",
  });
  try {
    if (method === "POST")
      return await (await import("@/app/api/admin/storage-nodes/route")).POST(
        request,
      );
    return await (
      await import("@/app/api/admin/storage-nodes/[id]/route")
    ).PATCH(request, {
      params: Promise.resolve({ id: path.split("/").at(-1) ?? "" }),
    });
  } finally {
    spy.mockRestore();
  }
}

export async function rotateNodeCase(
  node: string,
  adminCookie: string,
  db: Db,
  master: string,
) {
  const invalid = await localNodeRequest(
    `/api/admin/storage-nodes/${node}`,
    "PATCH",
    adminCookie,
    { secretAccessKey: "invalid-fixture" },
    false,
  );
  expect(invalid.ok).toBe(false);
  const failure = await invalid.json();
  expect(failure.error).toMatchObject({
    code: ERROR_CODES.STORAGE_NODE_UNAVAILABLE,
    details: {
      storage: false,
      analytics: true,
      cors: "compatible",
      period: null,
    },
  });
  expect(JSON.stringify(failure)).not.toContain("invalid-fixture");
  expect(failure.error.details).not.toHaveProperty("proof");
  const [kept] = await db
    .select()
    .from(storageNodes)
    .where(eq(storageNodes.id, node));
  expect(decryptSecret(kept.secretKeyEncrypted, master)).toBe("fixture-secret");
  const response = await localNodeRequest(
    `/api/admin/storage-nodes/${node}`,
    "PATCH",
    adminCookie,
    {
      accessKeyId: "",
      secretAccessKey: "updated-storage-secret",
      capacityLimitBytes: 1024 ** 3,
    },
    true,
    kept,
  );
  expect(response.status).toBe(200);
  const content = await response.text();
  expect(content).not.toContain("updated-storage-secret");
  expect(JSON.parse(content)).toMatchObject({
    data: { hasCredentials: true, capacityLimitBytes: 1024 ** 3 },
  });
  const [updated] = await db
    .select()
    .from(storageNodes)
    .where(eq(storageNodes.id, node));
  expect(updated).toMatchObject({
    classA: kept.classA,
    classB: kept.classB,
    operationsAt: null,
  });
  expect(decryptSecret(updated.accessKeyEncrypted, master ?? "")).toBe(
    "fixture-access",
  );
  expect(decryptSecret(updated.secretKeyEncrypted, master ?? "")).toBe(
    "updated-storage-secret",
  );
}

export async function preflightRouteCases(
  adminCookie: string,
  ordinaryCookie: string,
) {
  const { getWebEnv } = await import("../env");
  const origin = getWebEnv().BETTER_AUTH_URL;
  const { POST } = await import(
    "@/app/api/admin/storage-nodes/preflight/route"
  );
  const body = {
    accountId: "a".repeat(32),
    bucket: "test-bucket",
    accessKeyId: "fixture-api-key",
    secretAccessKey: "fixture-api-secret",
    analyticsToken: "fixture-analytics-token",
  };
  const call = (cookie: string, input: object) =>
    POST(
      new Request(new URL("/api/admin/storage-nodes/preflight", origin), {
        method: "POST",
        headers: { cookie, origin, "content-type": "application/json" },
        body: JSON.stringify(input),
      }),
    );
  const report = {
    storage: true,
    analytics: true,
    cors: "compatible" as const,
    period: {
      periodStart: new Date(Date.now() - 60000).toISOString(),
      periodEnd: new Date(Date.now() + 86400000).toISOString(),
    },
  };
  const spy = vi.spyOn(preflight, "inspectR2").mockResolvedValue(report);
  try {
    expect((await call(ordinaryCookie, body)).status).toBe(403);
    expect(spy).not.toHaveBeenCalled();
    const invalid = await call(adminCookie, { ...body, accessKeyId: "" });
    expect(invalid.status).toBe(400);
    expect((await invalid.json()).error.code).toBe(
      ERROR_CODES.VALIDATION_ERROR,
    );
    expect(spy).not.toHaveBeenCalled();
    const response = await call(adminCookie, body);
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual(report);
    expect(spy).toHaveBeenCalledWith(body);
  } finally {
    spy.mockRestore();
  }
}
