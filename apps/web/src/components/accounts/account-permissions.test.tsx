// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccountPermissions } from "./account-permissions";

vi.mock("next-intl", () => {
  const messages: Record<string, string> = {
    "Governance.permissions": "权限",
    "Governance.permissionsNotReported": "未上报权限",
    "Governance.allPermissions": "全部权限已授予",
    "Governance.permissionsMissing": "缺少 {count} 项权限",
    "Governance.unconfirmed": "未确认",
    "Governance.granted": "已授予",
    "Governance.notGranted": "未授予",
    "Governance.additionalPermissions": "额外权限",
    "Governance.reviewAuthorization": "重新授权",
  };
  return {
    useTranslations: (namespace: string) => {
      const t = (key: string, values?: Record<string, unknown>) => {
        let text = messages[`${namespace}.${key}`] ?? `${namespace}.${key}`;
        for (const [name, value] of Object.entries(values ?? {}))
          text = text.replace(`{${name}}`, String(value));
        return text;
      };
      return Object.assign(t, {
        has: (key: string) => `${namespace}.${key}` in messages,
      });
    },
  };
});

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
  vi.clearAllMocks();
});

async function render(grantedScopes: string[] | null) {
  await act(async () => {
    root.render(
      <AccountPermissions
        platform="tiktok"
        grantedScopes={grantedScopes}
        busy={false}
      />,
    );
  });
}

describe("AccountPermissions status", () => {
  it("does not render a stray 0 when no scopes are granted", async () => {
    await render([]);
    expect(container.querySelector('[role="status"]')).toBeNull();
    expect(container.textContent ?? "").not.toMatch(/(^|\s)0(\s|$)/);
  });

  it("renders the unknown state when scopes are null", async () => {
    await render(null);
    expect(container.querySelector('[role="status"]')?.textContent).toContain(
      "未上报权限",
    );
  });
});
