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
  const page = await openDesktopPage(browser, { timezoneId: "UTC" });
  page.setDefaultTimeout(12000);
  const errors = trackPageErrors(page);
  await signIn(page, origin, browserAccount());
  await page.goto(`${origin}/overview`);
  await page.getByRole("link", { name: "个人设置" }).click();
  const name = page.getByLabel("显示名称");
  await name.waitFor();
  assert.equal(await page.getByRole("tab").count(), 0);
  const originalName = await name.inputValue();
  await name.fill("");
  await page.getByRole("button", { name: "保存更改" }).click();
  await page.locator('main input[aria-invalid="true"]:focus').waitFor();
  assert(await name.evaluate((element) => element === document.activeElement));
  assert.equal(await name.getAttribute("aria-invalid"), "true");
  await name.fill("保留输入");
  // 当前设置页已移除离开确认弹窗，改为页内未保存状态提示与取消还原。
  await page.getByRole("status").filter({ hasText: "未保存" }).waitFor();
  assert.equal(await name.inputValue(), "保留输入");
  const cancel = page.getByRole("button", { name: "取消更改" });
  await cancel.focus();
  await page.keyboard.press("Enter");
  await page
    .getByRole("button", { name: "保存更改" })
    .waitFor({ state: "hidden" });
  assert.equal(await name.inputValue(), originalName);
  assert.deepEqual(errors, []);
  console.log(
    "Settings profile validation, unsaved status and cancel checks passed.",
  );
} finally {
  await browser.close();
}
