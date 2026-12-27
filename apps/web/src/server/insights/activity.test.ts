import { expect, it, vi } from "vitest";
import { mockAnalytics } from "../../mocks/analytics";
import { publicationHours } from "./activity";

it("merges repeated local hours and leaves uncovered weekdays empty", () => {
  const window = { from: "2026-11-01", to: "2026-11-02" };
  const result = publicationHours(
    ["05", "06", "07", "08"].map((h) => new Date(`${window.from}T${h}:30Z`)),
    window,
    "America/New_York",
  );
  expect(result?.slots.find((s) => s.hour === 1)).toMatchObject({
    day: 6,
    count: 2,
  });
  expect(result?.sampleCount).toBe(4);
  expect(result?.days[6].slice(0, 4)).toEqual([0, 50, 25, 25]);
  expect(result?.days[5][20]).toBe(0);
  expect(result?.days[0][0]).toBeNull();
  expect(publicationHours([], window, "UTC")).toBeUndefined();
});
it("distinguishes a skipped spring hour from a real zero", () => {
  const result = publicationHours(
    [new Date("2026-03-08T07:15Z")],
    { from: "2026-03-08", to: "2026-03-09" },
    "America/New_York",
  );
  expect(result?.days[6].slice(1, 4)).toEqual([0, null, 100]);
});

vi.mock("../../mocks/data", () => {
  const record = {
    userId: "owner",
    socialAccountId: "account",
    status: "queued",
    publishedAt: null,
    platformPostId: null,
    platformUnavailable: true,
  };
  const job = (
    id: string,
    createdAt: string,
    type = "publish_video",
    userId = "owner",
  ) => ({ type, createdAt, payload: { publishRecordId: id, userId } });
  return {
    publishRecords: ["queued", "prior", "end", "draft", "other", "wrong"].map(
      (id) => ({ ...record, id, title: id }),
    ),
    jobs: [
      job("queued", "2026-03-02T03:00Z"),
      job("queued", "2026-03-02T00:00Z"),
      job("prior", "2026-03-01T23:59Z"),
      job("prior", "2026-03-02T02:00Z"),
      job("end", "2026-03-03T00:00Z"),
      job("other", "2026-03-02T00:00Z", "publish_video", "other"),
      job("wrong", "2026-03-02T00:00Z", "sync_account"),
    ],
  };
});

it("counts the first local submission once without platform confirmation and excludes drafts and retries", () => {
  const window = { from: "2026-03-02", to: "2026-03-03" };
  const result = mockAnalytics("owner", ["account"], window, "UTC", true);
  expect(result?.activity).toMatchObject({
    sampleCount: 1,
    slots: [{ day: 0, hour: 0, count: 1, titles: ["queued"] }],
  });
  expect(mockAnalytics("owner", [], window)).toBeUndefined();
});
