// @vitest-environment happy-dom
import { publishCalendarItemSchema } from "@tikhub/shared";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { workspaceRequest } from "@/lib/workspace-api";
import { CalendarDialog } from "./calendar-dialog";

vi.mock("next-intl", () => {
  const messages: Record<string, string> = {
    "PublishCalendar.details": "排期详情",
    "PublishCalendar.accountDetail": "平台账号 · {account}（@{username}）",
    "PublishCalendar.scheduledDetail": "计划发布于 {time} · {zone}",
    "PublishCalendar.quotaBadge": "UTC {date}",
    "PublishCalendar.quotaUnavailable": "暂无 UTC 额度归属日",
    "PublishCalendar.deleteSchedule": "删除排期",
    "PublishCalendar.deleteConfirmTitle": "确定删除这条排期并取消发布吗？",
    "PublishCalendar.confirmDelete": "确认删除",
    "PublishCalendar.keepSchedule": "暂不删除",
    "PublishCalendar.save": "保存改期",
    "PublishCalendar.saved": "已更新发布时间。",
    "Business.close": "关闭",
    "Business.platforms.tiktok": "TikTok",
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

vi.mock("@/lib/display-preferences", () => ({
  useDisplayDates: () => ({
    zone: "UTC",
    date: (value: Date) => value.toISOString().slice(0, 10),
    timestamp: (value: string | Date) => new Date(value).toISOString(),
  }),
}));

vi.mock("@/lib/workspace-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/workspace-api")>();
  return { ...actual, workspaceRequest: vi.fn() };
});

vi.mock("../publish-fields", () => ({
  ScheduleField: () => <div data-testid="schedule-field" />,
}));

const item = publishCalendarItemSchema.parse({
  id: "publish-1",
  batchId: "batch-1",
  version: 3,
  mediaFileId: "media-1",
  socialAccountId: "account-1",
  platform: "tiktok",
  quotaUtcDate: "2030-01-02",
  scheduleTimeZone: "UTC",
  scheduledAt: "2030-01-02T03:04:05.000Z",
  status: "queued",
  canReschedule: true,
  account: { displayName: "演示账号", username: "demo" },
  media: { originalFilename: "demo.mp4" },
  copy: { caption: "发布文案", hashtags: ["标签"] },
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
    (element) => element.textContent === label,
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

async function renderDialog() {
  const onClose = vi.fn();
  const onRefresh = vi.fn();
  await act(async () => {
    root.render(
      <CalendarDialog
        item={item}
        zone="UTC"
        onClose={onClose}
        onRefresh={onRefresh}
      />,
    );
  });
  await flush();
  return { onClose, onRefresh };
}

async function openDeleteConfirmation() {
  const trigger = button("删除排期");
  expect(trigger).toBeDefined();
  await act(async () => {
    trigger?.focus();
  });
  await click(trigger);
  const keep = button("暂不删除");
  expect(keep).toBeDefined();
  return { trigger, keep };
}

describe("CalendarDialog delete confirmation", () => {
  it("focuses 暂不删除 by default and returns focus to 删除排期 after cancelling", async () => {
    await renderDialog();
    const { keep } = await openDeleteConfirmation();

    expect(document.activeElement).toBe(keep);
    expect(button("确认删除")?.className).toContain("bg-foreground");

    await click(keep);

    expect(button("暂不删除")).toBeUndefined();
    expect(document.activeElement).toBe(button("删除排期"));
  });

  it("cancels the confirmation with Escape without closing the dialog", async () => {
    const { onClose } = await renderDialog();
    const { keep } = await openDeleteConfirmation();

    await act(async () => {
      keep?.dispatchEvent(
        new KeyboardEvent("keydown", {
          key: "Escape",
          bubbles: true,
          cancelable: true,
        }),
      );
    });
    await flush();

    expect(button("暂不删除")).toBeUndefined();
    expect(document.activeElement).toBe(button("删除排期"));
    expect(onClose).not.toHaveBeenCalled();
  });

  it("calls the cancel endpoint from the destructive action", async () => {
    vi.mocked(workspaceRequest).mockResolvedValue(undefined as never);
    const { onClose, onRefresh } = await renderDialog();
    await openDeleteConfirmation();

    await click(button("确认删除"));

    expect(workspaceRequest).toHaveBeenCalledWith(
      "/api/publish/publish-1/cancel",
      expect.anything(),
      expect.objectContaining({ method: "POST" }),
    );
    expect(onRefresh).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("shows delete errors with the negative token and returns focus to 暂不删除", async () => {
    vi.mocked(workspaceRequest).mockRejectedValue(new Error("network"));
    await renderDialog();
    const { keep } = await openDeleteConfirmation();

    await click(button("确认删除"));

    const alert = Array.from(
      document.querySelectorAll<HTMLElement>('[role="alert"]'),
    ).find((element) => element.textContent === "请求未完成，请重试。");
    expect(alert?.className).toContain("text-negative");
    expect(alert?.className).not.toContain("text-destructive");
    expect(document.activeElement).toBe(keep);
  });
});
