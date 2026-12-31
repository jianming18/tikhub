// @vitest-environment happy-dom
import { emptyOverviewData, type OverviewData } from "@tikhub/shared";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useTickerData } from "./use-ticker-data";

const state = vi.hoisted(() => ({
  calls: 0,
  paths: [] as string[],
  queue: [] as Array<"ok" | "fail">,
  data: null as unknown,
}));

vi.mock("@/lib/api-fetch", () => ({
  fetchApi: vi.fn(async (path: string) => {
    state.calls++;
    state.paths.push(path);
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
    updatedAt?: string;
    currentHourPending?: boolean;
  } = {},
): OverviewData {
  const base = emptyOverviewData(
    new Date("2026-12-30T06:35:00.000Z"),
    "Asia/Shanghai",
  );
  return {
    ...base,
    summary: {
      ...base.summary,
      views,
      newViews: 10,
      changePercent: 1,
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

function Probe({
  userId,
  zone,
}: {
  userId: string | null;
  zone?: string | null;
}) {
  const ticker = useTickerData(userId, zone);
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
  state.paths = [];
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

async function render(userId: string | null = "user-1", zone?: string | null) {
  await act(async () => root.render(<Probe userId={userId} zone={zone} />));
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
}

describe("useTickerData", () => {
  it("fetches the display zone once and aligns refreshes to the next UTC hour", async () => {
    await render("user-1", "Asia/Shanghai");
    expect(state.calls).toBe(1);
    expect(state.paths).toEqual(["/api/overview?zone=Asia%2FShanghai"]);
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
    await act(async () => {
      await vi.advanceTimersByTimeAsync(59 * 60_000 + 59_000);
    });
    expect(state.calls).toBe(2);
  });

  it("defaults to the Asia/Shanghai zone and re-fetches when the zone changes", async () => {
    await render("user-1");
    expect(state.calls).toBe(1);
    expect(state.paths[0]).toBe("/api/overview?zone=Asia%2FShanghai");
    await render("user-1", "UTC");
    expect(state.calls).toBe(2);
    expect(state.paths[1]).toBe("/api/overview?zone=UTC");
    expect(attr("data-views")).toBe("100");
    await render("user-1", "America/New_York");
    expect(state.calls).toBe(3);
    expect(state.paths[2]).toBe("/api/overview?zone=America%2FNew_York");
  });

  it("waits for a display zone before fetching", async () => {
    await render("user-1", null);
    expect(state.calls).toBe(0);
    expect(attr("data-views")).toBe("");
    await render("user-1", "UTC");
    expect(state.calls).toBe(1);
    expect(state.paths[0]).toBe("/api/overview?zone=UTC");
  });

  it("keeps the last data and backs off 30s, 1m, 2m, 5m before recovering", async () => {
    await render("user-1", "Asia/Shanghai");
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
      updatedAt: "2026-12-30T06:35:00.000Z",
      currentHourPending: true,
    });
    await render("user-1", "Asia/Shanghai");
    expect(state.calls).toBe(1);
    expect(attr("data-next")).toBe(
      String(Date.parse("2026-12-30T08:00:00.000Z")),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(state.calls).toBe(2);
    state.data = data(110, {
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
    await render("user-1", "Asia/Shanghai");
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
    await render("user-1", "Asia/Shanghai");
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
