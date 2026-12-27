import { afterEach, expect, it, vi } from "vitest";
import { fetchR2Period } from "./r2-period.js";

const row = {
  id: "a",
  rate_plan: { id: "r2_paid" },
  state: "Paid",
  frequency: "monthly",
  current_period_start: "2026-12-04T08:51:15Z",
  current_period_end: "2027-01-04T00:00:00Z",
};
const run = () =>
  fetchR2Period(
    "a".repeat(32),
    "fixture",
    AbortSignal.timeout(1000),
    new Date("2026-12-20T00:00:00Z"),
  );
const page = (result: unknown[], n = 1, count = result.length, pages = 1) =>
  Response.json({
    success: true,
    result,
    result_info: { total_pages: pages, page: n, total_count: count },
  });
afterEach(() => {
  vi.unstubAllGlobals();
});
it("checks every page, preserves seconds and discards unrelated billing fields", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(
      page([{ ...row, id: "other", rate_plan: { id: "other" } }], 1, 2, 2),
    )
    .mockResolvedValueOnce(
      page([{ ...row, client_secrets: "hidden" }], 2, 2, 2),
    );
  vi.stubGlobal("fetch", fetch);
  expect(await run()).toEqual({
    period: {
      periodStart: new Date(row.current_period_start),
      periodEnd: new Date(row.current_period_end),
    },
  });
  expect(fetch.mock.calls[1][0].searchParams.get("page")).toBe("2");
});
it("rejects ambiguous, stale and incomplete periods", async () => {
  for (const data of [
    page([]),
    page([row, { ...row, id: "b" }]),
    page([{ ...row, current_period_end: "2026-12-20T00:00:00Z" }]),
    page([row], 1, 2),
    page([{ ...row, frequency: "annual" }]),
  ]) {
    vi.stubGlobal("fetch", async () => data);
    expect(await run()).toEqual({ error: "period" });
  }
});
it("does not propagate provider error bodies", async () => {
  vi.stubGlobal("fetch", async () => new Response("hidden", { status: 403 }));
  expect(await run()).toEqual({ error: "permission" });
  vi.stubGlobal(
    "fetch",
    async () =>
      new Response("hidden", {
        status: 429,
        headers: { "retry-after": "600" },
      }),
  );
  expect(await run()).toEqual({ error: "rate", retryMs: 600000 });
});
