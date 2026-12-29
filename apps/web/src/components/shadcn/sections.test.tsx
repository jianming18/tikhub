// @vitest-environment happy-dom
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { EmptyState } from "./sections";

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
});

async function render(node: ReactNode) {
  await act(async () => {
    root.render(node);
  });
}

describe("EmptyState", () => {
  it("renders children when no action is provided", async () => {
    await render(<EmptyState>暂无记录</EmptyState>);

    expect(container.textContent).toBe("暂无记录");
    expect(container.firstElementChild?.className).toContain("py-2");
  });

  it("renders the action when no children are provided", async () => {
    await render(
      <EmptyState action={<button type="button">发布视频</button>} />,
    );

    expect(container.querySelector("button")?.textContent).toBe("发布视频");
    expect(container.textContent).toBe("发布视频");
  });

  it("renders children and action together", async () => {
    await render(
      <EmptyState action={<button type="button">发布视频</button>}>
        还没有作品
      </EmptyState>,
    );

    expect(container.textContent).toBe("还没有作品发布视频");
    expect(container.querySelector("button")?.textContent).toBe("发布视频");
  });

  it("renders nothing when children and action are both absent", async () => {
    await render(<EmptyState action={false}>{null}</EmptyState>);

    expect(container.innerHTML).toBe("");
  });
});
