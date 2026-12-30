// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type TickerValues, useVirtualTicker } from "./use-virtual-ticker";

let matches = false;
function installMatchMedia() {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: query.includes("prefers-reduced-motion") ? matches : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

function Probe({ values }: { values: TickerValues }) {
  const ticker = useVirtualTicker(values);
  return (
    <div>
      {(["views", "tiktok", "youtube"] as const).map((key) => (
        <span
          key={key}
          data-testid={key}
          data-value={String(ticker.display(key))}
          data-flash={ticker.flash(key) ?? ""}
        />
      ))}
    </div>
  );
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  matches = false;
  installMatchMedia();
  vi.useFakeTimers();
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const values: TickerValues = { views: 1000, tiktok: null, youtube: 500 };

async function render(current: TickerValues = values) {
  await act(async () => root.render(<Probe values={current} />));
}

function value(key: string) {
  return container
    .querySelector(`[data-testid="${key}"]`)
    ?.getAttribute("data-value");
}
function flash(key: string) {
  return container
    .querySelector(`[data-testid="${key}"]`)
    ?.getAttribute("data-flash");
}

describe("useVirtualTicker", () => {
  it("offsets an available value within 0.5% for 800ms, then restores the real value", async () => {
    vi.spyOn(Math, "random")
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0)
      .mockReturnValueOnce(0)
      .mockReturnValue(0);
    await render();
    await act(async () => vi.advanceTimersByTime(1000));
    expect(value("views")).toBe("1002");
    expect(flash("views")).toBe("up");
    expect(value("youtube")).toBe("500");
    expect(value("tiktok")).toBe("null");
    await act(async () => vi.advanceTimersByTime(800));
    expect(value("views")).toBe("1000");
    expect(flash("views")).toBe("");
  });

  it("keeps zero and small values stable when no whole-unit offset fits within 0.5%", async () => {
    vi.spyOn(Math, "random").mockReturnValue(0);
    await render({ views: 0, tiktok: 1, youtube: 150 });
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(value("views")).toBe("0");
    expect(value("tiktok")).toBe("1");
    expect(value("youtube")).toBe("150");
    expect(flash("views")).toBe("");
  });

  it("skips virtual jumps when reduced motion is enabled", async () => {
    matches = true;
    installMatchMedia();
    vi.spyOn(Math, "random").mockReturnValue(0);
    await render();
    await act(async () => vi.advanceTimersByTime(10_000));
    expect(value("views")).toBe("1000");
    expect(flash("views")).toBe("");
  });
});
