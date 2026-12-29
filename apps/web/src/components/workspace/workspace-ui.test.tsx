// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WorkspaceError } from "@/lib/workspace-api";
import { BusinessError } from "./workspace-ui";

vi.mock("next-intl", () => {
  const messages: Record<string, string> = {
    "Business.errors.VALIDATION_ERROR": "请检查提交的信息后重试。",
    "Business.errors.INTERNAL_ERROR": "服务器未能完成请求，请重试。",
    "Business.errors.NETWORK": "请求未完成，请重试。",
    "Business.errors.RATE_LIMITED": "请求过于频繁，请稍后重试。",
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
  usePathname: () => "/settings",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

async function render(node: ReactNode) {
  await act(async () => {
    root.render(node);
  });
}

describe("BusinessError", () => {
  it.each([
    ["VALIDATION_ERROR", "请检查提交的信息后重试。"],
    ["INTERNAL_ERROR", "服务器未能完成请求，请重试。"],
    ["NETWORK", "请求未完成，请重试。"],
    ["RATE_LIMITED", "请求过于频繁，请稍后重试。"],
  ] as const)(
    "renders the translated message for %s without title or retry",
    async (error, expected) => {
      await render(<BusinessError error={error} />);

      expect(container.textContent).toBe(expected);
      expect(container.textContent).not.toContain(error);
    },
  );

  it("falls back to INTERNAL_ERROR when the code has no translation", async () => {
    await render(
      <BusinessError error={"UNKNOWN_ERROR_CODE" as WorkspaceError} />,
    );

    expect(container.textContent).toBe("服务器未能完成请求，请重试。");
    expect(container.textContent).not.toContain("UNKNOWN_ERROR_CODE");
  });

  it("shows title and a different error message once each", async () => {
    await render(<BusinessError title="平台账号读取失败" error="NETWORK" />);

    expect(container.querySelector(".font-semibold")?.textContent).toBe(
      "平台账号读取失败",
    );
    expect(container.textContent).toBe("平台账号读取失败请求未完成，请重试。");
    expect(container.textContent?.match(/请求未完成，请重试。/g)).toHaveLength(
      1,
    );
  });

  it("does not duplicate the message when title is the translation", async () => {
    await render(
      <BusinessError
        title="服务器未能完成请求，请重试。"
        error="INTERNAL_ERROR"
      />,
    );

    expect(container.textContent).toBe("服务器未能完成请求，请重试。");
    expect(
      container.textContent?.match(/服务器未能完成请求，请重试。/g),
    ).toHaveLength(1);
  });

  it("keeps the sign-in link and message for UNAUTHORIZED", async () => {
    await render(<BusinessError error="UNAUTHORIZED" />);

    const link = container.querySelector("a");
    expect(link?.textContent).toBe("登录");
    expect(link?.getAttribute("href")).toContain("/login");
    expect(container.textContent).toBe("请登录后继续。登录");
  });

  it("keeps the retry button and invokes the callback", async () => {
    const retry = vi.fn();
    await render(<BusinessError error="NETWORK" retry={retry} />);

    expect(container.textContent).toBe("请求未完成，请重试。重试");
    const button = container.querySelector("button");
    expect(button?.textContent).toBe("重试");
    await act(async () => {
      button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(retry).toHaveBeenCalledTimes(1);
  });

  it("renders nothing without an error", async () => {
    await render(<BusinessError title="加载失败" />);

    expect(container.innerHTML).toBe("");
  });
});
