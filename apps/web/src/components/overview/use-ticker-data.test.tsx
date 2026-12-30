// @vitest-environment happy-dom
import type { OverviewData } from "@tikhub/shared";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTickerData } from "./use-ticker-data";

const state = vi.hoisted(() => ({
  calls: 0,
  queue: [] as Array<"ok" | "fail">,
  data: null as unknown,
}));

vi.mock("@/lib/api-fetch", () => ({
  fetchApi: vi.fn(async () => {
    state.calls++;
    const mode = state.queue.shift() ?? "ok";
    return mode === "ok"
      ? { ok: true, data: state.data }
      : {
          ok: false,
          error: { code: "INTERNAL_ERROR", message: "failed" },
        };
  }),
}));

function data(
  views: number,
  options: {
    hourStart?: string;
    updatedAt?: string;
    currentHourPending?: boolean;
  } = {},
): OverviewData {
  return {
    hours: Array.from({ length: 24 }, (_, index) => ({
      hour: new Date(
        Date.parse(options.hourStart ?? "2026-12-29T07:00:00.000Z") +
          index * 3_600_000,
      ).toISOString(),
      current: index === 23,
      views,
      newViews: 10,
      change: { value: 1, percent: 10 },
      platforms: {
        tiktok: { views, newViews: 6 },
        youtube: { views: 0, newViews: 4 },
      },
    })),
    summary: {
      views,
      newViews: 10,
      change: { value: 1, percent: 10 },
      totalNewViews: 240,
      updatedAt: options.updatedAt ?? "2026-12-30T06:35:00.000Z",
      currentHourPending: options.currentHourPending ?? false,
    },
    platforms: {
      tiktok: {
        views,
        newViews: 6,
        change: { value: 1, percent: 10 },
        totalNewViews: 144,
      },
      youtube: {
        views: 0,
        newViews: 4,
        change: { value: 0, percent: null },
        totalNewViews: 96,
      },
    },
  };
}

function Probe({ userId }: { userId: string | null }) {
  const ticker = useTickerData(userId);
  return (
    <div
      data-views={String(ticker.data?.summary.views ?? "")}
      data-error={ticker.error ?? ""}
      data-next={String(ticker.nextAt ?? "")}
      data-loading={String(ticker.loading)}
    />
  );
}

let container: HTMLDivElement;
let root: Root;
let visibility: "visible" | "hidden" = "visible";

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  vi.useFakeTimers();
  vi.setSystemTime(new Date("2026-12-30T06:35:00.000Z"));
  state.calls = 0;
  state.queue = [];
  state.data = data(100);
  visibility = "visible";
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => visibility,
  });
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.clearAllMocks();
});

function attr(name: string) {
  return container.firstElementChild?.getAttribute(name);
}

async function render(userId: string | null = "user-1") {
  await act(async () => root.render(<Probe userId={userId} />));
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("useTickerData", () => {
  it("fetches immediately and then aligns refreshes to the next UTC hour", async () => {
    await render();
    expect(state.calls).toBe(1);
    expect(attr("data-views")).toBe("100");
    expect(attr("data-next")).toBe(
      String(Date.parse("2026-12-30T07:00:00.000Z")),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(24 * 60_000 + 59_000);
    });
    expect(state.calls).toBe(1);
    state.data = data(200);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1000);
    });
    expect(state.calls).toBe(2);
    expect(attr("data-views")).toBe("200");
    expect(attr("data-next")).toBe(
      String(Date.parse("2026-12-30T08:00:00.000Z")),
    );
  });

  it("keeps the last data and backs off 30s, 1m, 2m, 5m before recovering", async () => {
    await render();
    state.queue = ["fail", "fail", "fail", "fail", "ok"];
    state.data = data(300);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(25 * 60_000);
    });
    expect(state.calls).toBe(2);
    expect(attr("data-views")).toBe("100");
    expect(attr("data-error")).toBe("INTERNAL_ERROR");
    expect(attr("data-next")).toBe(
      String(Date.parse("2026-12-30T07:00:30.000Z")),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(state.calls).toBe(3);
    expect(attr("data-next")).toBe(
      String(Date.parse("2026-12-30T07:01:30.000Z")),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(state.calls).toBe(4);
    expect(attr("data-next")).toBe(
      String(Date.parse("2026-12-30T07:03:30.000Z")),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(state.calls).toBe(5);
    expect(attr("data-next")).toBe(
      String(Date.parse("2026-12-30T07:08:30.000Z")),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(300_000);
    });
    expect(state.calls).toBe(6);
    expect(attr("data-error")).toBe("");
    expect(attr("data-views")).toBe("300");
    expect(attr("data-next")).toBe(
      String(Date.parse("2026-12-30T08:00:00.000Z")),
    );
  });

  it("rechecks limited times when the current hour is not collected yet", async () => {
    vi.setSystemTime(new Date("2026-12-30T07:00:00.000Z"));
    state.data = data(100, {
      hourStart: "2026-12-29T08:00:00.000Z",
      updatedAt: "2026-12-30T06:35:00.000Z",
      currentHourPending: true,
    });
    await render();
    expect(state.calls).toBe(1);
    expect(attr("data-next")).toBe(
      String(Date.parse("2026-12-30T08:00:00.000Z")),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(state.calls).toBe(2);
    state.data = data(110, {
      hourStart: "2026-12-29T08:00:00.000Z",
      updatedAt: "2026-12-30T07:00:05.000Z",
      currentHourPending: false,
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(state.calls).toBe(3);
    expect(attr("data-views")).toBe("110");
    expect(attr("data-next")).toBe(
      String(Date.parse("2026-12-30T08:00:00.000Z")),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_600_000 - 90_000);
    });
    expect(state.calls).toBe(4);
    expect(attr("data-next")).toBe(
      String(Date.parse("2026-12-30T09:00:00.000Z")),
    );
  });

  it("pauses while hidden and refreshes on return when the hour has passed", async () => {
    await render();
    expect(state.calls).toBe(1);
    visibility = "hidden";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(30 * 60_000);
    });
    expect(state.calls).toBe(1);
    visibility = "visible";
    state.data = data(400);
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(state.calls).toBe(2);
    expect(attr("data-views")).toBe("400");
  });

  it("waits for the scheduled hour when returning before it", async () => {
    await render();
    visibility = "hidden";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await vi.advanceTimersByTimeAsync(10 * 60_000);
    });
    visibility = "visible";
    await act(async () => {
      document.dispatchEvent(new Event("visibilitychange"));
      await Promise.resolve();
      await Promise.resolve();
    });
    expect(state.calls).toBe(1);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15 * 60_000);
    });
    expect(state.calls).toBe(2);
  });
});
