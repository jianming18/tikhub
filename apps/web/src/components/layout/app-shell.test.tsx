// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportClientError } from "@/lib/client-errors";
import { AppShell } from "./app-shell";

vi.mock("next-intl", () => {
  const messages: Record<string, string> = {
    "Shell.profileMenu": "账号菜单",
    "Shell.signOut": "退出登录",
    "Shell.loadingProfile": "正在加载账号资料",
    "Shell.roles.user": "普通用户",
    "Shell.roles.admin": "管理员",
    "Shell.collapseSidebar": "收起侧栏",
    "Shell.expandSidebar": "展开侧栏",
    "Shell.dashboard": "总览",
    "Shell.newVideo": "发布新视频",
    "Business.errors.INTERNAL_ERROR": "服务器未能完成请求，请重试。",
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

vi.mock("next/link", () => ({
  default: ({ children, href }: { children: ReactNode; href: string }) => (
    <a href={href}>{children}</a>
  ),
}));

vi.mock("@/lib/client-errors", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-errors")>();
  return { ...actual, reportClientError: vi.fn() };
});

vi.mock("@/lib/dev-session", () => ({
  useDevSession: () => ({
    role: "user",
    userId: "user-1",
    user: { id: "user-1", name: "测试用户", email: "user@example.test" },
    profile: undefined,
    profileError: undefined,
    retryProfile: vi.fn(),
    acceptProfile: vi.fn(),
  }),
}));

vi.mock("@/lib/workspace-hooks", () => ({
  useDisclosure: () => [
    false,
    { open: vi.fn(), close: vi.fn(), toggle: vi.fn() },
  ],
}));

vi.mock("@/components/shadcn/dialog", () => ({
  Dialog: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogContent: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  DialogTitle: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  DialogTrigger: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

vi.mock("../analytics/analytics-export", () => ({
  AnalyticsExport: () => null,
}));
vi.mock("./brand", () => ({ Brand: () => null }));
vi.mock("./command-palette", () => ({ CommandPalette: () => null }));
vi.mock("./forbidden-view", () => ({ ForbiddenView: () => null }));
vi.mock("./navigation", () => ({
  navigationGroups: { workspace: [], system: [] },
}));
vi.mock("./sidebar", () => ({ Sidebar: () => null }));
vi.mock("./sidebar-status", () => ({ SidebarStatus: () => null }));
vi.mock("./site-notices", () => ({
  SiteNotices: ({ children }: { children: ReactNode }) => <>{children}</>,
}));

let container: HTMLDivElement;
let root: Root;
let replace: ReturnType<typeof vi.fn>;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  replace = vi.fn();
  Object.defineProperty(window, "location", {
    value: { replace },
    configurable: true,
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

async function renderShell() {
  await act(async () => {
    root.render(
      <AppShell>
        <div>content</div>
      </AppShell>,
    );
  });
}

function signOutButton() {
  return Array.from(container.querySelectorAll("button")).find((button) =>
    button.textContent?.includes("退出登录"),
  );
}

async function clickSignOut() {
  const button = signOutButton();
  expect(button).toBeDefined();
  await act(async () => {
    button?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  });
  await flush();
}

describe("AppShell sign out", () => {
  it("shows an error, reports and stays on the page when sign-out returns 500", async () => {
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
    await renderShell();
    await clickSignOut();

    expect(reportClientError).toHaveBeenCalledWith("INVALID_RESPONSE");
    expect(container.textContent).toContain("服务器未能完成请求，请重试。");
    expect(replace).not.toHaveBeenCalled();
    expect(signOutButton()?.hasAttribute("disabled")).toBe(false);
  });

  it("shows an error, reports and stays on the page when sign-out rejects", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("Failed to fetch");
      }),
    );
    await renderShell();
    await clickSignOut();

    expect(reportClientError).toHaveBeenCalledWith("NETWORK");
    expect(container.textContent).toContain("请求未完成，请重试。");
    expect(replace).not.toHaveBeenCalled();
    expect(signOutButton()?.hasAttribute("disabled")).toBe(false);
  });

  it("redirects to login on a successful sign-out", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ ok: true, data: { message: "signedOut" } }),
            { status: 200, headers: { "Content-Type": "application/json" } },
          ),
      ),
    );
    await renderShell();
    await clickSignOut();

    expect(reportClientError).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalledWith("/login");
    expect(container.textContent).not.toContain("服务器未能完成请求");
  });
});
