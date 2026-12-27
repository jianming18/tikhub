import {
  GetBucketCorsCommand,
  HeadBucketCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { afterEach, expect, it, vi } from "vitest";
import { compatibleCors, inspectR2 } from "./r2-preflight";

const origin = "https://video.example.test";
const fixture = {
  accountId: "a".repeat(32),
  bucket: "bucket",
  analyticsToken: "test-analytics",
  accessKeyId: "test-id",
  secretAccessKey: "test-secret",
};
const allow = {
  AllowedOrigins: [origin],
  AllowedMethods: ["HEAD", "GET", "PUT"],
  AllowedHeaders: ["range", "if-none-match", "Content-Type"],
  ExposeHeaders: ["etag"],
};
const mocks = vi.hoisted(() => ({ reserve: vi.fn(), site: vi.fn() }));
vi.mock("../auth", () => ({ authRuntime: { siteOrigin: mocks.site } }));
vi.mock("../database", () => ({ webDb: () => ({}) }));
vi.mock("../env", () => ({
  getWebEnv: () => ({ ENCRYPTION_MASTER_KEY: "ab".repeat(32) }),
}));
vi.mock("@tikhub/db", () => ({ reserveR2Probe: mocks.reserve }));

function services() {
  mocks.site.mockResolvedValue(origin);
  mocks.reserve.mockResolvedValue(true);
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
  const sender: {
    send: (command: Parameters<S3Client["send"]>[0]) => Promise<unknown>;
  } = S3Client.prototype;
  const send = vi.spyOn(sender, "send").mockImplementation(async (cmd) => {
    if (cmd instanceof HeadBucketCommand) return {};
    if (cmd instanceof GetBucketCorsCommand) return { CORSRules: [allow] };
    throw new Error("Unexpected S3 write");
  });
  return { send, request, period };
}
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  vi.useRealTimers();
});
it("requires the exact site, upload preconditions and exposed ETag", () => {
  expect(compatibleCors([allow], origin)).toBe(true);
  for (const rule of [
    { ...allow, AllowedOrigins: ["*"] },
    { ...allow, AllowedHeaders: ["content-type"] },
    { ...allow, ExposeHeaders: [] },
    { ...allow, AllowedMethods: ["PUT", "GET"] },
  ])
    expect(compatibleCors([rule], origin)).toBe(false);
});
it("checks storage, CORS and billing without echoing secrets", async () => {
  const { period, send, request } = services();
  const report = await inspectR2(fixture);
  expect(report).toMatchObject({
    storage: true,
    analytics: true,
    cors: "compatible",
    period,
  });
  expect(send).toHaveBeenCalledTimes(2);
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
  const { send, request } = services();
  request.mockResolvedValueOnce(new Response("secret", { status: 403 }));
  expect(await inspectR2(fixture)).toMatchObject({
    analytics: true,
    storage: false,
    period: null,
    issue: "billing",
  });
  request
    .mockResolvedValueOnce(new Response(null, { status: 403 }))
    .mockResolvedValueOnce(new Response(null, { status: 403 }));
  expect(await inspectR2(fixture)).toMatchObject({
    analytics: false,
    issue: "permission",
  });
  mocks.reserve.mockResolvedValueOnce(false);
  expect(await inspectR2(fixture)).toMatchObject({
    analytics: true,
    storage: false,
    issue: "budget",
  });
  expect(send).not.toHaveBeenCalled();
});
it("separates known incompatible CORS from an unreadable configuration", async () => {
  const { send } = services();
  send.mockResolvedValueOnce({}).mockResolvedValueOnce({ CORSRules: [] });
  expect(await inspectR2(fixture)).toMatchObject({
    storage: true,
    cors: "incomplete",
  });
  send.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("secret"));
  expect(await inspectR2(fixture)).toMatchObject({
    storage: true,
    cors: "unknown",
  });
});
