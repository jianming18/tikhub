// @vitest-environment happy-dom
import { deletedResourceSchema } from "@tikhub/shared";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CollectionManager } from "./collection-manager";

const mocks = vi.hoisted(() => ({
  workspaceRequest: vi.fn(),
  reload: vi.fn(),
}));

vi.mock("next-intl", () => {
  const messages: Record<string, string> = {
    "Governance.groups": "管理账号分组",
    "Governance.name": "名称",
    "Governance.save": "保存",
    "Governance.create": "新建",
    "Governance.delete": "删除",
    "Governance.deleteName": "删除 {name}",
    "Governance.editName": "重命名 {name}",
    "Governance.deleteConfirmTitle": "删除「{name}」？",
    "Governance.deleteConfirmBody":
      "删除后不可恢复；已关联的平台账号或素材会解除关联，不会被删除。",
    "Governance.deleteConfirmAction": "确认删除",
    "Business.close": "关闭",
    "Business.back": "返回",
    "Business.errors.INTERNAL_ERROR": "服务器未能完成请求，请重试。",
    "Business.errors.NETWORK": "请求未完成，请重试。",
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

vi.mock("next/navigation", () => ({
  usePathname: () => "/accounts",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/workspace-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/workspace-api")>();
  return {
    ...actual,
    useWorkspaceQuery: () => ({
      data: {
        items: [
          {
            id: "group-1",
            name: "客户",
            accountCount: 2,
            createdAt: "2030-01-01T00:00:00.000Z",
            updatedAt: "2030-01-01T00:00:00.000Z",
          },
        ],
        pagination: { page: 1, pageSize: 20, total: 1, totalPages: 1 },
      },
      error: undefined,
      loading: false,
      reload: mocks.reload,
    }),
    workspaceRequest: mocks.workspaceRequest,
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

async function flush() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

function button(label: string) {
  return Array.from(document.querySelectorAll("button")).find(
    (element) =>
      element.textContent === label ||
      element.getAttribute("aria-label") === label,
  );
}

async function click(element: Element | undefined) {
  expect(element).toBeDefined();
  await act(async () => {
    element?.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });
  await flush();
}

async function renderManager() {
  const onClose = vi.fn();
  const onChanged = vi.fn();
  await act(async () => {
    root.render(
      <CollectionManager
        kind="groups"
        onClose={onClose}
        onChanged={onChanged}
      />,
    );
  });
  await flush();
  return { onClose, onChanged };
}

async function openDeleteConfirmation() {
  const trigger = button("删除 客户");
  expect(trigger).toBeDefined();
  await act(async () => {
    trigger?.focus();
  });
  await click(trigger);
  const cancel = button("返回");
  expect(cancel).toBeDefined();
  return { trigger, cancel };
}

describe("CollectionManager delete confirmation", () => {
  it("names the collection and consequence and focuses cancel by default", async () => {
    await renderManager();
    await openDeleteConfirmation();

    expect(document.body.textContent).toContain("删除「客户」？");
    expect(document.body.textContent).toContain(
      "删除后不可恢复；已关联的平台账号或素材会解除关联，不会被删除。",
    );
    expect(button("确认删除")).toBeDefined();
    expect(document.activeElement).toBe(button("返回"));
  });

  it("closes on cancel and returns focus to the delete trigger", async () => {
    await renderManager();
    const { cancel } = await openDeleteConfirmation();

    await click(cancel);

    expect(button("确认删除")).toBeUndefined();
    expect(document.activeElement).toBe(button("删除 客户"));
    expect(mocks.workspaceRequest).not.toHaveBeenCalled();
  });

  it("deletes the collection after confirmation", async () => {
    mocks.workspaceRequest.mockResolvedValue({ deletedId: "group-1" });
    const { onChanged } = await renderManager();
    await openDeleteConfirmation();

    await click(button("确认删除"));

    expect(mocks.workspaceRequest).toHaveBeenCalledWith(
      "/api/accounts/groups/group-1",
      deletedResourceSchema,
      { method: "DELETE" },
    );
    expect(onChanged).toHaveBeenCalledWith("group-1");
    expect(button("确认删除")).toBeUndefined();
  });
});
