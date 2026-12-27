import { afterEach, expect, it, vi } from "vitest";
import { collectR2 } from "./r2.js";

const now = new Date("2026-03-05T00:00:00Z");
const node = {
  accountId: "a".repeat(32),
  bucket: "bucket",
  periodStart: new Date("2026-02-15T00:00Z"),
  periodEnd: new Date("2026-03-15T00:00Z"),
};
const query = () =>
  collectR2(node, "fixture", new AbortController().signal, now);
const capacity = [
  {
    dimensions: { datetime: now.toISOString() },
    max: { payloadSize: 0, metadataSize: 1 },
  },
];
const operation = (actionType: string, requests: number) => ({
  dimensions: { actionType, actionStatus: "success" },
  sum: { requests },
});
function stub(requests: unknown, errors?: unknown, series: unknown = capacity) {
  const fn = vi.fn(async () =>
    Response.json({
      data: { viewer: { accounts: [{ capacity: series, requests }] } },
      errors,
    }),
  );
  vi.stubGlobal("fetch", fn);
}
afterEach(() => {
  vi.unstubAllGlobals();
});
it("includes metadata and account operations without a bucket", async () => {
  stub([
    operation("ListBuckets", 7),
    operation("UploadPart", 10),
    operation("GetObject", 0),
    operation("DeleteObject", 99),
    operation("DeleteObjects", 2),
  ]);
  expect(await query()).toMatchObject({
    capacity: { objectBytes: 1n },
    operations: {
      classA: 19,
      classB: 2,
    },
  });
});
it("keeps partial data but never infers zero usage from missing or unknown operations", async () => {
  for (const rows of [
    [],
    [operation("unknown", 1)],
    Array(10000).fill(operation("GetObject", 1)),
  ]) {
    stub(rows);
    const result = await query();
    expect(result.error).toBe("missing");
    expect(result.capacity).toBeDefined();
    expect(result.operations).toBeUndefined();
  }
  stub(
    [operation("GetObject", 2)],
    [{ path: ["viewer", "accounts", 0, "capacity"] }],
  );
  const result = await query();
  expect(result.capacity).toBeUndefined();
  expect(result.operations?.classB).toBe(2);
});
it("honors rate limits, permission failures and billing boundaries without exposing upstream details", async () => {
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response("secret", {
        status: 429,
        headers: { "retry-after": "360" },
      }),
  );
  expect(await query()).toEqual({ error: "rate", retryMs: 360000 });
  vi.stubGlobal("fetch", async () => new Response("secret", { status: 403 }));
  expect(await query()).toEqual({ error: "permission" });
  expect(
    await collectR2(
      node,
      "fixture",
      new AbortController().signal,
      node.periodEnd,
    ),
  ).toEqual({ error: "period" });
});

it("reserves uncertain configuration requests against both limits", async () => {
  stub([
    operation("GetBucketSippyConfiguration", 3),
    {
      ...operation("GetBucketNotificationConfiguration", 2),
      dimensions: {
        actionType: "GetBucketNotificationConfiguration",
        actionStatus: "userError",
      },
    },
    operation("ListBuckets", 6),
    operation("HeadObject", 4),
  ]);
  expect((await query()).operations).toMatchObject({
    classA: 11,
    classB: 9,
  });
});
it("allows verification only for a valid empty or stale capacity series", async () => {
  const rows = [operation("ListBuckets", 1)];
  for (const series of [
    [],
    [
      {
        ...capacity[0],
        dimensions: {
          datetime: new Date(now.getTime() - 900000).toISOString(),
        },
      },
    ],
  ]) {
    stub(rows, undefined, series);
    expect((await query()).checkInventory).toBe(true);
  }
  for (const series of [null, [{}], capacity]) {
    stub(rows, undefined, series);
    expect((await query()).checkInventory).toBeUndefined();
  }
  stub(rows, [{ path: ["viewer", "accounts", 0, "capacity"] }], []);
  expect((await query()).checkInventory).toBeUndefined();
  stub(rows, [{ extensions: { code: "authz" } }], []);
  expect(await query()).toEqual({ error: "permission" });
});
