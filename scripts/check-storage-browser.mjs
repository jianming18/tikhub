import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { browserAccount, browserTarget, signIn } from "./browser-harness.mjs";

const r2 = {
  accountId: process.env.TIKHUB_BROWSER_R2_ACCOUNT_ID,
  bucket: process.env.TIKHUB_BROWSER_R2_BUCKET,
  accessKeyId: process.env.TIKHUB_BROWSER_R2_ACCESS_KEY_ID,
  secretAccessKey: process.env.TIKHUB_BROWSER_R2_SECRET_ACCESS_KEY,
  analyticsToken: process.env.TIKHUB_BROWSER_R2_ANALYTICS_TOKEN,
};
assert.ok(
  Object.values(r2).every(Boolean),
  "Set TIKHUB_BROWSER_R2_ACCOUNT_ID, TIKHUB_BROWSER_R2_BUCKET, TIKHUB_BROWSER_R2_ACCESS_KEY_ID, TIKHUB_BROWSER_R2_SECRET_ACCESS_KEY and TIKHUB_BROWSER_R2_ANALYTICS_TOKEN to a real isolated Cloudflare R2 test bucket; without R2 credentials run admin.integration.test.ts, r2-preflight.test.ts and storage.integration.test.ts instead",
);

const { origin, launch } = browserTarget();
const browser = await launch();
const messages = async (file) =>
  JSON.parse(
    await readFile(
      new URL(`../apps/web/messages/${file}.json`, import.meta.url),
      "utf8",
    ),
  );
const button = (root, name) => root.getByRole("button", { name, exact: true });
async function focused(locator) {
  await locator.evaluate(
    (element) =>
      new Promise((resolve, reject) => {
        const deadline = performance.now() + 2000;
        function check() {
          if (document.activeElement === element) resolve();
          else if (performance.now() > deadline)
            reject(new Error("Keyboard focus did not return"));
          else requestAnimationFrame(check);
        }
        check();
      }),
  );
}
const period = {
  periodStart: new Date(Date.now() - 86400000).toISOString(),
  periodEnd: new Date(Date.now() + 27 * 86400000).toISOString(),
};
function simulatedReport(bucket, token) {
  const issue =
    token === "denied"
      ? "permission"
      : bucket === "denied"
        ? "permission"
        : bucket === "cors-error"
          ? "cors"
          : bucket === "manual-period"
            ? "billing"
            : undefined;
  if (!issue) return undefined;
  const storage = issue === "cors";
  return {
    storage,
    analytics: issue !== "permission",
    cors: !storage ? "unknown" : "incomplete",
    period: issue === "billing" ? null : period,
    ...(issue === "cors" ? {} : { issue }),
  };
}
async function run(locale) {
  const lang = locale === "zh-CN" ? "zh" : "en";
  const { Admin: admin } = await messages(lang);
  const t = await messages(`${lang}.admin-storage`);
  const page = await browser.newPage({
    locale,
    timezoneId: "UTC",
    viewport: { width: 1920, height: 1080 },
  });
  page.setDefaultTimeout(15000);
  let pageErrors = 0;
  page.on("pageerror", () => pageErrors++);
  await signIn(page, origin, browserAccount("admin"));
  await page.route("**/api/admin/storage-nodes/preflight", async (route) => {
    const body = route.request().postDataJSON();
    const report = simulatedReport(body.bucket, body.analyticsToken);
    if (!report) return route.continue();
    await route.fulfill({ json: { ok: true, data: report } });
  });
  const resume = Promise.withResolvers();
  await page.route(
    "**/api/admin/storage-nodes",
    async (route) => {
      await resume.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await page.goto(`${origin}/admin?tab=storage`);
  await page.locator('tbody[aria-busy="true"]').first().waitFor();
  resume.resolve();
  const primary = page.getByRole("row").filter({ hasText: "Primary" }).first();
  await primary.waitFor();
  assert.equal(await page.getByText("文件管理", { exact: true }).count(), 0);
  const add = button(page, t.add);
  const dialog = page.getByRole("dialog");
  const submit = dialog.locator('button[type="submit"]');
  await add.focus();
  await page.keyboard.press("Enter");
  await dialog.waitFor();
  await submit.click();
  await dialog.locator('input[aria-invalid="true"]:focus').waitFor();
  const paste = dialog.getByLabel(t.paste, { exact: true });
  const bucket = r2.bucket;
  await paste.evaluate(
    (el, text) => {
      const data = new DataTransfer();
      data.setData("text/plain", text);
      el.dispatchEvent(
        new ClipboardEvent("paste", {
          clipboardData: data,
          bubbles: true,
          cancelable: true,
        }),
      );
    },
    [
      r2.accountId,
      r2.accessKeyId,
      r2.secretAccessKey,
      `https://${r2.accountId}.r2.cloudflarestorage.com`,
      r2.analyticsToken,
    ].join("\n"),
  );
  assert.equal(await paste.inputValue(), "");
  const name = dialog.getByLabel(t.fields.bucket, { exact: false }).first();
  await name.fill("denied");
  await submit.click();
  await dialog.getByText(t.analyticsFix).waitFor();
  await name.fill("cors-error");
  await submit.click();
  await dialog.getByText(t.cors.incomplete).waitFor();
  assert(await submit.isDisabled());
  await name.fill("manual-period");
  await submit.click();
  await dialog.getByText(t.manualHelp).waitFor();
  assert(await submit.isDisabled());
  await name.fill(bucket);
  await submit.click();
  await dialog.getByText(t.cors.compatible).waitFor();
  await submit.click();
  await dialog.waitFor({ state: "hidden" });
  const row = page.getByRole("row").filter({ hasText: bucket }).first();
  await row.waitFor();
  await focused(add);
  const more = button(row, admin.moreFor.replace("{name}", bucket));
  const menu = async (label) => {
    await more.focus();
    await page.keyboard.press("Enter");
    await page
      .getByRole("menu")
      .getByRole("menuitem", { name: label, exact: true })
      .click();
  };
  await menu(admin.edit);
  await dialog.waitFor();
  for (const input of await dialog.locator('input[type="password"]').all())
    assert.equal(await input.inputValue(), "");
  const token = dialog
    .getByLabel(t.fields.analyticsToken, { exact: false })
    .first();
  await token.fill("denied");
  await submit.click();
  await dialog.getByText(`${t.unchanged} ${t.analyticsFix}`).waitFor();
  await token.fill(r2.analyticsToken);
  await dialog.getByLabel(t.columns.state, { exact: true }).click();
  await page
    .getByRole("option", { name: t.nodeStatuses.readonly, exact: true })
    .click();
  await submit.click();
  await dialog.waitFor({ state: "hidden" });
  await row.getByText(t.nodeStatuses.readonly, { exact: true }).waitFor();
  await menu(t.testSaved);
  await row.getByText(t.cors.compatible, { exact: false }).waitFor();
  await menu(admin.delete);
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await focused(more);
  await menu(admin.delete);
  await button(dialog, admin.delete).click();
  await row.waitFor({ state: "hidden" });
  assert(
    await page.evaluate(() => document.documentElement.scrollWidth <= 1920),
  );
  await page.route("**/api/admin/storage-nodes", (route) =>
    route.fulfill({ json: { ok: true, data: [] } }),
  );
  await page.reload();
  await page.getByText(admin.emptyNodes, { exact: true }).waitFor();
  await page.getByText(t.prepare, { exact: true }).waitFor();
  assert.equal(await button(page, t.syncAll).count(), 0);
  assert.equal(await button(page, t.recalibrate).count(), 0);
  assert.equal(await page.getByText("0 / 0", { exact: true }).count(), 0);
  await button(page, t.add).click();
  await dialog.waitFor();
  await page.keyboard.press("Escape");
  await dialog.waitFor({ state: "hidden" });
  await focused(button(page, t.add));
  assert.equal(pageErrors, 0);
  console.log(
    locale,
    "storage loading, first-run setup, preflight, billing fallback, credential replacement, read-only, delete and keyboard focus passed",
  );
  await page.close();
}
try {
  // 现阶段仅维护简体中文，恢复英文后再补跑 "en" 轮次。
  for (const locale of ["zh-CN"]) await run(locale);
} finally {
  await browser.close();
}
