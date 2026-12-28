import { afterEach, expect, it, vi } from "vitest";
import { R2PreflightService } from "./r2-preflight.service.js";

const origin = "https://video.example.test";
const fixture = {
  accountId: "a".repeat(32),
  bucket: "bucket",
  analyticsToken: "test-analytics",
  accessKeyId: "test-id",
  secretAccessKey: "test-secret",
};
const mocks = vi.hoisted(() => ({
  reserve: vi.fn(),
  site: vi.fn(),
  bucket: vi.fn(),
}));
vi.mock("@tikhub/db", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tikhub/db")>()),
  reserveR2Probe: mocks.reserve,
}));
vi.mock("@tikhub/storage", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@tikhub/storage")>()),
  inspectBucket: mocks.bucket,
}));

function service() {
  return new R2PreflightService(
    { getDb: () => ({}) } as never,
    { siteOrigin: mocks.site } as never,
  );
}

function services() {
  mocks.site.mockResolvedValue(origin);
  mocks.reserve.mockResolvedValue(true);
  mocks.bucket.mockResolvedValue({ storage: true, cors: "compatible" });
  const period = {
    periodStart: new Date(Date.now() - 60000).toISOString(),
    periodEnd: new Date(Date.now() + 3600000).toISOString(),
  };
  const request = vi.fn(async (url: string | URL) => {
    if (String(url).includes("subscriptions"))
      return Response.json({
        success: true,
        result_info: { page: 1, total_pages: 1, total_count: 1 },
        result: [
          {
            id: "r2",
            rate_plan: { id: "r2_paid" },
            state: "Paid",
            frequency: "monthly",
            current_period_start: period.periodStart,
            current_period_end: period.periodEnd,
          },
        ],
      });
    return Response.json({
      data: {
        viewer: {
          accounts: [
            {
              capacity: [],
              requests: [
                {
                  dimensions: {
                    actionType: "GetObject",
                    actionStatus: "success",
                  },
                  sum: { requests: 3 },
                },
              ],
            },
          ],
        },
      },
    });
  });
  vi.stubGlobal("fetch", request);
  return { request, period };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
});

it("checks storage, CORS and billing without echoing secrets", async () => {
  const { period, request } = services();
  const report = await service().inspectR2(fixture);
  expect(report).toMatchObject({
    storage: true,
    analytics: true,
    cors: "compatible",
    period,
  });
  expect(mocks.bucket).toHaveBeenCalledTimes(1);
  expect(request).toHaveBeenCalledTimes(2);
  expect(mocks.reserve).toHaveBeenCalledWith(
    expect.anything(),
    expect.anything(),
    expect.objectContaining({ classB: 3 }),
    0,
    2,
  );
  for (const value of [
    fixture.analyticsToken,
    fixture.accessKeyId,
    fixture.secretAccessKey,
  ])
    expect(JSON.stringify(report)).not.toContain(value);
});

it("distinguishes a subscription denial and budget exhaustion before S3", async () => {
  const { request } = services();
  request.mockResolvedValueOnce(new Response("secret", { status: 403 }));
  expect(await service().inspectR2(fixture)).toMatchObject({
    analytics: true,
    storage: false,
    period: null,
    issue: "billing",
  });
  request
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect(await service().inspectR2(fixture)).toMatchObject({
    analytics: false,
    issue: "permission",
  });
  mocks.reserve.mockResolvedValueOnce(false);
  expect(await service().inspectR2(fixture)).toMatchObject({
    analytics: true,
    storage: false,
    issue: "budget",
  });
  expect(mocks.bucket).not.toHaveBeenCalled();
});

it("separates known incompatible CORS from an unreadable configuration", async () => {
  services();
  mocks.bucket.mockResolvedValueOnce({
    storage: true,
    cors: "incomplete",
  });
  expect(await service().inspectR2(fixture)).toMatchObject({
    storage: true,
    cors: "incomplete",
  });
  mocks.bucket.mockResolvedValueOnce({ storage: true, cors: "unknown" });
  expect(await service().inspectR2(fixture)).toMatchObject({
    storage: true,
    cors: "unknown",
  });
});
