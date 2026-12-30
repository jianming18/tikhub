// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportClientError } from "@/lib/client-errors";
import { ReportExport } from "./report-export";

vi.mock("next-intl", () => {
  const messages: Record<string, string> = {
    "Business.exportCsv": "导出 CSV",
    "Business.errors.INTERNAL_ERROR": "服务器未能完成请求，请重试。",
    "Business.errors.RATE_LIMITED": "请求过于频繁，请稍后重试。",
    "Business.errors.NETWORK": "请求未完成，请重试。",
    "Business.errors.UNAUTHORIZED": "请登录后继续。",
    "Business.signIn": "登录",
    "Business.retry": "重试",
  };
  return {
    useTranslations: (namespace: string) => {
      const t = (key: string) =>
        messages[`${namespace}.${key}`] ?? `${namespace}.${key}`;
      return Object.assign(t, {
        has: (key: string) => `${namespace}.${key}` in messages,
      });
    },
  };
});

vi.mock("next/navigation", () => ({
  usePathname: () => "/overview",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/client-errors", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-errors")>();
  return { ...actual, reportClientError: vi.fn() };
});

let container: HTMLDivElement;
let root: Root;
let clicks: { download: string; href: string }[];

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  clicks = [];
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(function (
    this: HTMLAnchorElement,
  ) {
    clicks.push({ download: this.download, href: this.href });
  });
  Object.defineProperty(URL, "createObjectURL", {
    value: vi.fn(() => "blob:report"),
    configurable: true,
    writable: true,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    value: vi.fn(),
    configurable: true,
    writable: true,
  });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

async function renderExport() {
  await act(async () => {
    root.render(<ReportExport url="/api/analytics/videos/export" />);
  });
}

async function clickExport() {
  const button = Array.from(container.querySelectorAll("button")).find((item) =>
    item.textContent?.includes("导出 CSV"),
  );
  expect(button).toBeDefined();
  await act(async () => {
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await flush();
}

describe("ReportExport", () => {
  it("shows an error and reports when export returns 500", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              ok: false,
              error: { code: "INTERNAL_ERROR", message: "boom" },
            }),
            { status: 500, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );
    await renderExport();
    await clickExport();

    expect(reportClientError).toHaveBeenCalledWith("INVALID_RESPONSE");
    expect(container.textContent).toContain("服务器未能完成请求，请重试。");
    expect(clicks).toHaveLength(0);
    expect(container.querySelector("button")?.hasAttribute("disabled")).toBe(
      false,
    );
  });

  it("shows the rate-limit message and reports when export returns 429", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              ok: false,
              error: {
                code: "RATE_LIMITED",
                message: "Too many report exports",
              },
            }),
            { status: 429, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );
    await renderExport();
    await clickExport();

    expect(reportClientError).toHaveBeenCalledWith("INVALID_RESPONSE");
    expect(container.textContent).toContain("请求过于频繁，请稍后重试。");
    expect(clicks).toHaveLength(0);
  });

  it("shows a network error and reports when fetch rejects", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await renderExport();
    await clickExport();

    expect(reportClientError).toHaveBeenCalledWith("NETWORK");
    expect(container.textContent).toContain("请求未完成，请重试。");
    expect(clicks).toHaveLength(0);
  });

  it("downloads the CSV on success without reporting an error", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("id,title\n1,hello\n", {
            status: 200,
            headers: {
              "Content-Type": "text/csv; charset=utf-8",
              "Content-Disposition": 'attachment; filename="report.csv"',
            },
          }),
      ),
    );
    await renderExport();
    await clickExport();

    expect(reportClientError).not.toHaveBeenCalled();
    expect(clicks).toEqual([{ download: "report.csv", href: "blob:report" }]);
    expect(container.textContent).not.toContain("服务器未能完成请求");
  });

  it("reports a malformed success response instead of downloading", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response("<html>ok</html>", {
            status: 200,
            headers: { "Content-Type": "text/html" },
          }),
      ),
    );
    await renderExport();
    await clickExport();

    expect(reportClientError).toHaveBeenCalledWith("INVALID_RESPONSE");
    expect(container.textContent).toContain("服务器未能完成请求，请重试。");
    expect(clicks).toHaveLength(0);
  });
});
