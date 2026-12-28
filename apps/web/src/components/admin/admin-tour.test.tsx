// @vitest-environment happy-dom
import { ERROR_CODES, emptyTour } from "@tikhub/shared";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { reportClientError } from "@/lib/client-errors";
import { putPresigned } from "@/lib/presigned-upload";
import { WorkspaceRequestError, workspaceRequest } from "@/lib/workspace-api";
import { AdminTour } from "./admin-tour";
import { tourPath } from "./tour-upload";

vi.mock("next-intl", () => {
  const messages: Record<string, string> = {
    "Home.tour.heading": "公开页展示",
    "Home.tour.description": "未保存的素材将在 24 小时后自动清理。",
    "Home.tour.video": "演示视频",
    "Home.tour.showVideo": "展示视频",
    "Home.tour.videoHint": "MP4，最大 256 MB",
    "Home.tour.screens": "产品截图",
    "Home.tour.showScreens": "展示截图",
    "Home.tour.imageHint": "JPG / PNG / WebP，单张 ≤ 8 MB，最多 12 张",
    "Home.tour.addVideo": "上传视频",
    "Home.tour.addScreen": "添加截图",
    "Home.tour.replace": "替换",
    "Home.tour.remove": "移除",
    "Home.tour.poster": "视频封面",
    "Home.tour.up": "上移",
    "Home.tour.down": "下移",
    "Home.tour.caption": "截图标题",
    "Home.tour.screen": "截图 {index}",
    "Home.tour.badFile": "文件类型、大小或内容不符合要求，请检查后重新选择。",
    "Home.tour.saved": "已保存，刷新首页即可查看。",
    "Home.tour.pending": "有未保存的更改",
    "Home.tour.uploading": "正在上传，请稍候…",
    "Home.tour.reset": "撤销更改",
    "Home.tour.save": "保存",
    "Home.tour.previewError": "预览失败，请检查文件或重新上传。",
    "Business.errors.INTERNAL_ERROR": "服务器未能完成请求，请重试。",
    "Business.errors.NETWORK": "请求未完成，请重试。",
    "Business.errors.UNAUTHORIZED": "请登录后继续。",
    "Business.errors.UPLOAD_REJECTED":
      "对象存储拒绝上传，请重新选择原文件后重试。",
    "Business.signIn": "登录",
    "Business.retry": "重试",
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
  usePathname: () => "/admin",
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/lib/client-errors", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-errors")>();
  return { ...actual, reportClientError: vi.fn() };
});

vi.mock("@/lib/workspace-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/workspace-api")>();
  return { ...actual, workspaceRequest: vi.fn() };
});

vi.mock("@/lib/presigned-upload", () => ({ putPresigned: vi.fn() }));
vi.mock("@/lib/video-metadata", () => ({ videoEvent: vi.fn() }));

vi.mock("@/components/shadcn/form-actions", () => ({
  FeatureSwitch: ({ label }: { label?: string }) => <span>{label}</span>,
  FormActions: ({ children }: { children: ReactNode }) => <div>{children}</div>,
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
  vi.mocked(workspaceRequest).mockResolvedValue({
    id: "11111111-1111-4111-8111-111111111111",
    url: "https://upload.test/put",
  });
  vi.mocked(putPresigned).mockResolvedValue(true);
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

async function renderTour() {
  await act(async () => {
    root.render(<AdminTour initial={emptyTour()} />);
  });
}

function imageInput() {
  const inputs = Array.from(
    container.querySelectorAll<HTMLInputElement>('input[type="file"]'),
  );
  const input = inputs.find((item) => item.accept.includes("image/png"));
  expect(input).toBeDefined();
  return input as HTMLInputElement;
}

async function selectImage(file: File) {
  const input = imageInput();
  Object.defineProperty(input, "files", {
    value: [file],
    configurable: true,
  });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await flush();
}

describe("AdminTour upload feedback", () => {
  it("shows badFile and reports when an image cannot be decoded", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        throw new Error("Invalid image");
      }),
    );
    await renderTour();
    await selectImage(new File(["bad"], "bad.png", { type: "image/png" }));

    expect(reportClientError).toHaveBeenCalledWith("VALIDATION", "admin");
    expect(container.textContent).toContain(
      "文件类型、大小或内容不符合要求，请检查后重新选择。",
    );
    expect(workspaceRequest).not.toHaveBeenCalled();
    expect(putPresigned).not.toHaveBeenCalled();
  });

  it("shows the upload error when the ticket request fails", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ close: vi.fn() })),
    );
    vi.mocked(workspaceRequest).mockRejectedValueOnce(
      new WorkspaceRequestError(ERROR_CODES.INTERNAL_ERROR),
    );
    await renderTour();
    await selectImage(new File(["shot"], "shot.png", { type: "image/png" }));

    expect(container.textContent).toContain("服务器未能完成请求，请重试。");
    expect(putPresigned).not.toHaveBeenCalled();
  });

  it("adds the uploaded screen on success", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ close: vi.fn() })),
    );
    await renderTour();
    const image = new File(["shot"], "shot.png", { type: "image/png" });
    await selectImage(image);

    expect(workspaceRequest).toHaveBeenCalledWith(
      tourPath,
      expect.anything(),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ mime: "image/png", size: image.size }),
      }),
    );
    expect(putPresigned).toHaveBeenCalledWith(
      "https://upload.test/put",
      image,
      expect.any(AbortSignal),
    );
    expect(
      container.querySelectorAll('input[aria-label^="截图标题"]'),
    ).toHaveLength(1);
    expect(container.textContent).toContain("有未保存的更改");
    expect(reportClientError).not.toHaveBeenCalled();
  });
});
