import assert from "node:assert/strict";
import {
  browserAccount,
  browserTarget,
  openDesktopPage,
  signIn,
  trackPageErrors,
} from "./browser-harness.mjs";

const { origin, launch } = browserTarget();
const browser = await launch();
try {
  const page = await openDesktopPage(browser);
  page.setDefaultTimeout(12000);
  const aborted = new Map();
  const errors = trackPageErrors(page, ({ text, url }) => {
    if (text !== "Failed to load resource: net::ERR_FAILED") return false;
    const count = aborted.get(url) ?? 0;
    if (!count) return false;
    if (count === 1) aborted.delete(url);
    else aborted.set(url, count - 1);
    return true;
  });
  await signIn(page, origin, browserAccount());
  const pagination = page.locator("[data-workspace-pagination]");
  async function step(root, next = true) {
    const arrow = next ? "下一页" : "上一页";
    const button = root.getByRole("button", { name: arrow, exact: true });
    const active = root.locator('[aria-current="page"]');
    const before = await active.getAttribute("aria-label");
    await button.focus();
    await page.keyboard.press("Enter");
    await page.waitForFunction((previous) => {
      const current = document.querySelector(
        "[data-workspace-pagination] [aria-current='page']",
      );
      return current && current.getAttribute("aria-label") !== previous;
    }, before);
    const disabled = await button.isDisabled();
    if (disabled) {
      await page.waitForFunction(
        () => document.activeElement?.getAttribute("aria-current") === "page",
      );
      assert(await active.evaluate((el) => el === document.activeElement));
      const label = await active.getAttribute("aria-label");
      const snapshot = await root.ariaSnapshot();
      assert(snapshot.includes(`button "${arrow}" [disabled]`), snapshot);
      assert(snapshot.includes(`button "${label}"`), snapshot);
    }
    return disabled;
  }
  let mode = "error";
  await page.route("**/api/overview/videos?*", async (route) => {
    if (mode === "error") {
      const url = route.request().url();
      aborted.set(url, (aborted.get(url) ?? 0) + 1);
      return route.abort();
    }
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
  const root = pagination.first();
  let reachedEnd = false;
  for (let i = 0; i < 20 && !reachedEnd; i++)
    reachedEnd = await step(root, true);
  assert(reachedEnd);
  let reachedStart = false;
  for (let i = 0; i < 20 && !reachedStart; i++)
    reachedStart = await step(root, false);
  assert(reachedStart);
  mode = "empty";
  const emptyResponse = page.waitForResponse(
    (response) =>
      response.url().includes("/api/overview/videos?") &&
      response.status() === 200,
  );
  await page.reload();
  await emptyResponse;
  assert.equal(await pagination.count(), 0);
  assert.deepEqual(errors, []);
  console.log("Pagination names and keyboard focus passed");
} finally {
  await browser.close();
}
