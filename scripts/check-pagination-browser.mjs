import assert from "node:assert/strict";
import { browserAccount, browserTarget, signIn } from "./browser-harness.mjs";

const { origin, launch } = browserTarget();
const browser = await launch();
try {
  const page = await browser.newPage({ locale: "zh-CN" });
  page.setDefaultTimeout(12000);
  await signIn(page, origin, browserAccount());
  const pagination = page.locator("[data-workspace-pagination]");
  async function turn(root, next = true) {
    const arrow = next ? "下一页" : "上一页";
    const current = `第 ${next ? 2 : 1} 页`;
    const button = root.getByRole("button", { name: arrow, exact: true });
    await button.focus();
    await page.keyboard.press("Enter");
    const active = root.getByRole("button", { name: current, exact: true });
    await root.locator('[aria-current="page"]:focus').waitFor();
    assert(await active.evaluate((el) => el === document.activeElement));
    assert(await button.isDisabled());
    const snapshot = await root.ariaSnapshot();
    assert(snapshot.includes(`button "${arrow}" [disabled]`), snapshot);
    assert(snapshot.includes(`button "${current}"`), snapshot);
  }
  let mode = "error";
  await page.route("**/api/overview/videos?*", async (route) => {
    if (mode === "error") return route.abort();
    if (mode === "normal") return route.continue();
    const response = await route.fetch();
    const json = await response.json();
    json.data.items = [];
    Object.assign(json.data.pagination, { total: 0, totalPages: 0 });
    await route.fulfill({ response, json });
  });
  const failedRequest = page.waitForEvent("requestfailed", (request) =>
    request.url().includes("/api/overview/videos?"),
  );
  await page.goto(`${origin}/overview?view=analytics`);
  await failedRequest;
  assert.equal(
    await page.getByRole("button", { name: /^(重试|重新加载)$/ }).count(),
    0,
  );
  mode = "normal";
  await page.reload();
  await pagination.first().waitFor();
  await turn(pagination.first());
  await turn(pagination.first(), false);
  mode = "empty";
  const emptyResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/overview/videos?") &&
      response.status() === 200,
  );
  await page.reload();
  await emptyResponse;
  assert.equal(await pagination.count(), 0);
  console.log("Pagination names and keyboard focus passed");
} finally {
  await browser.close();
}
