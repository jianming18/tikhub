// @vitest-environment happy-dom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { VideoSummary } from "@tikhub/shared";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VideoCompareDialog } from "./video-compare";

const state = vi.hoisted(() => ({
  calls: [] as string[],
  failFirst: false,
  failSecond: true,
  holdFirst: false,
  releaseFirst: null as null | (() => void),
}));

vi.mock("next-intl", () => {
  const messages: Record<string, string> = {
    "Analytics.compareTitle": "作品表现对比",
    "Analytics.compareNatural": "自然日",
    "Analytics.compareRelative": "发布后天数",
    "Analytics.compareFailed": "未加载",
    "Analytics.comparePartialFailed":
      "部分作品数据加载失败，图表已跳过未加载的作品。",
    "Analytics.unavailable": "暂时无法读取数据",
    "Analytics.compareDayN": "第 {day} 天",
    "Insights.metric": "指标",
    "Insights.metrics.views": "播放",
    "Insights.metrics.likes": "点赞",
    "Insights.metrics.comments": "评论",
    "Insights.metrics.followers": "粉丝",
    "Insights.metrics.video_count": "作品数",
    "Insights.unavailable": "暂无",
    "Business.retry": "重试",
    "Business.close": "关闭",
    "Overview.platform.tiktok": "TikTok",
    "Overview.platform.youtube": "YouTube",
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
    useFormatter: () => ({ number: (value: number) => String(value) }),
    useLocale: () => "zh",
  };
});

vi.mock("@/lib/workspace-api", () => ({
  workspaceQueryOptions: (url: string) => ({
    queryKey: ["workspace", "GET", url, 0],
    queryFn: async () => {
      state.calls.push(url);
      const first = url.includes("video-1");
      const second = url.includes("video-2");
      if (first && state.holdFirst)
        await new Promise<void>((resolve) => {
          state.releaseFirst = resolve;
        });
      if ((first && state.failFirst) || (second && state.failSecond))
        throw "NETWORK";
      return {
        video: {
          publishedAt: second
            ? "2030-01-02T00:00:00.000Z"
            : "2030-01-01T00:00:00.000Z",
          metrics: { views: { value: second ? 800 : 1200 } },
        },
        series: [
          {
            metric: "views",
            points: second
              ? [{ date: "2030-01-02", value: 800 }]
              : [{ date: "2030-01-01", value: 1200 }],
          },
        ],
      };
    },
  }),
}));

vi.mock("recharts", () => ({
  LineChart: ({ children }: { children?: ReactNode }) => (
    <div data-testid="line-chart">{children}</div>
  ),
  Line: () => null,
}));

vi.mock("@/components/shadcn/chart", () => ({
  ChartContainer: ({ children }: { children?: ReactNode }) => (
    <div>{children}</div>
  ),
}));

vi.mock("./chart-parts", () => ({
  chartGrid: () => null,
  chartXAxis: () => null,
  chartYAxis: () => null,
  chartTooltip: () => null,
  lineTooltipCursor: {},
}));

const videos = [
  {
    socialAccountId: "account-1",
    platformVideoId: "video-1",
    platform: "tiktok",
    title: "作品一",
    publishedAt: "2030-01-01T00:00:00.000Z",
    metrics: { views: { value: 1200 } },
  },
  {
    socialAccountId: "account-1",
    platformVideoId: "video-2",
    platform: "tiktok",
    title: "作品二",
    publishedAt: "2030-01-02T00:00:00.000Z",
    metrics: { views: { value: 800 } },
  },
] as unknown as VideoSummary[];

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  (
    globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
  ).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement("div");
  document.body.append(container);
  root = createRoot(container);
  state.calls.length = 0;
  state.failFirst = false;
  state.failSecond = true;
  state.holdFirst = false;
  state.releaseFirst = null;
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

async function renderDialog() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false, staleTime: 0, gcTime: 0 } },
  });
  await act(async () => {
    root.render(
      <QueryClientProvider client={client}>
        <VideoCompareDialog
          videos={videos}
          query="from=2030-01-01&to=2030-01-03"
          open
          onClose={() => {}}
        />
      </QueryClientProvider>,
    );
  });
  await flush();
  await flush();
  return client;
}

function callsFor(videoId: string) {
  return state.calls.filter((url) => url.includes(videoId)).length;
}

describe("VideoCompareDialog partial failure", () => {
  it("marks the failed video, shows a partial failure hint and retries only the failed query", async () => {
    const client = await renderDialog();

    expect(document.body.textContent).toContain("作品一");
    expect(document.body.textContent).toContain("作品二");
    expect(document.body.textContent).toContain("未加载");
    expect(document.body.textContent).toContain(
      "部分作品数据加载失败，图表已跳过未加载的作品。",
    );
    expect(document.querySelector('[data-testid="line-chart"]')).not.toBeNull();
    expect(callsFor("video-1")).toBe(1);
    expect(callsFor("video-2")).toBe(1);

    state.failSecond = false;
    await act(async () => {
      button("重试")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });
    await flush();
    await flush();

    expect(callsFor("video-1")).toBe(1);
    expect(callsFor("video-2")).toBe(2);
    expect(document.body.textContent).not.toContain("未加载");
    expect(document.body.textContent).not.toContain(
      "部分作品数据加载失败，图表已跳过未加载的作品。",
    );
    expect(button("重试")).toBeUndefined();
    client.clear();
  });

  it("does not show the overall error while another video is still loading", async () => {
    state.failSecond = true;
    state.holdFirst = true;
    const client = await renderDialog();
    expect(document.body.textContent).not.toContain("暂时无法读取数据");
    expect(document.querySelector('[data-testid="line-chart"]')).not.toBeNull();
    await act(async () => {
      state.releaseFirst?.();
    });
    await flush();
    await flush();
    expect(document.body.textContent).not.toContain("暂时无法读取数据");
    expect(document.querySelector('[data-testid="line-chart"]')).not.toBeNull();
    client.clear();
  });

  it("offers retry when every video fails to load", async () => {
    state.failFirst = true;
    state.failSecond = true;
    const client = await renderDialog();
    expect(document.body.textContent).toContain("暂时无法读取数据");
    expect(document.body.textContent).toContain("重试");

    state.failFirst = false;
    state.failSecond = false;
    await act(async () => {
      button("重试")?.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });
    await flush();
    await flush();

    expect(callsFor("video-1")).toBe(2);
    expect(callsFor("video-2")).toBe(2);
    expect(document.body.textContent).not.toContain("未加载");
    expect(button("重试")).toBeUndefined();
    client.clear();
  });
});
