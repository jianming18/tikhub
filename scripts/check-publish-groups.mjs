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
  page.setDefaultTimeout(15000);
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
  const username = process.env.TIKHUB_BROWSER_ACCOUNT_USERNAME ?? "jamieframes";
  let failAccounts = true;
  const writes = [];
  page.on("request", (request) => {
    if (
      request.method() !== "GET" &&
      request.url().startsWith(`${origin}/api/publish`)
    )
      writes.push(request.url());
  });
  await page.route("**/api/accounts", async (route) => {
    if (failAccounts) {
      failAccounts = false;
      const url = route.request().url();
      aborted.set(url, (aborted.get(url) ?? 0) + 1);
      return route.abort();
    }
    await route.continue();
  });
  await page.goto(`${origin}/publish`);
  await page.getByText(/发布账号读取失败/).waitFor();
  assert.equal(
    await page.getByRole("button", { name: /^(重试|重新加载)$/ }).count(),
    0,
  );
  await page.reload();
  await page.locator("[data-accounts]").waitFor();
  assert.equal(await page.getByRole("tab", { name: "批量发布" }).count(), 0);
  const account = page.getByRole("button", { name: `@${username}` });
  await account.waitFor();
  await account.focus();
  await page.keyboard.press("Space");
  assert.equal(await account.getAttribute("aria-pressed"), "true");
  assert.deepEqual(writes, []);
  assert.deepEqual(errors, []);
  console.log(
    "Publish account list, reload recovery and keyboard selection passed",
  );
} finally {
  await browser.close();
}
