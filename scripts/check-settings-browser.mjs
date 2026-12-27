import assert from "node:assert/strict";
import { browserAccount, browserTarget, signIn } from "./browser-harness.mjs";

const { origin, launch } = browserTarget();
const browser = await launch();
try {
  const page = await browser.newPage({
    locale: "zh-CN",
    timezoneId: "UTC",
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  page.setDefaultTimeout(12000);
  const errors = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await signIn(page, origin, browserAccount());
  await page.goto(`${origin}/overview`);
  await page.getByRole("link", { name: "个人设置" }).tap();
  const name = page.getByLabel("显示名称");
  await name.waitFor();
  assert.equal(await page.getByRole("tab").count(), 0);
  const originalName = await name.inputValue();
  await name.fill("");
  await page.getByRole("button", { name: "保存更改" }).tap();
  await page.locator('main input[aria-invalid="true"]:focus').waitFor();
  assert(await name.evaluate((element) => element === document.activeElement));
  assert.equal(await name.getAttribute("aria-invalid"), "true");
  await name.fill("保留输入");
  // 当前设置页已移除离开确认弹窗，改为页内未保存状态提示与取消还原。
  await page.getByRole("status").filter({ hasText: "未保存" }).waitFor();
  assert.equal(await name.inputValue(), "保留输入");
  await page.setViewportSize({ width: 844, height: 390 });
  await page.getByRole("button", { name: "取消更改" }).tap();
  await page
    .getByRole("button", { name: "保存更改" })
    .waitFor({ state: "hidden" });
  assert.equal(await name.inputValue(), originalName);
  assert.deepEqual(errors, []);
  console.log(
    "Settings profile validation, leave guard and cancel checks passed.",
  );
} finally {
  await browser.close();
}
