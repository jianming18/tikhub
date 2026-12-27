import { expect, it } from "vitest";
import { renderEmail } from "./email-templates.js";

const url = "https://example.test/confirm?a=1&b=2";
const alert = {
  kind: "alert",
  label: "队列积压",
  target: "任务<1>",
  value: 42n,
  url,
  id: "123",
} as const;
it.each([
  [{ kind: "verification", url, expiresInSeconds: 3600 }, "验证邮箱", "1 小时"],
  [{ kind: "reset", url, expiresInSeconds: 900 }, "重置密码", "15 分钟"],
  [alert, "队列积压", "观测值"],
  [{ kind: "test" }, "邮件服务测试", "SMTP 配置"],
] as const)("renders %s in both formats", (input, title, detail) => {
  const { subject, text, html } = renderEmail(input, "示例站");
  expect(subject).toBe(`示例站 · ${title}`);
  for (const body of [text, html]) {
    expect(body).toContain("示例站");
    expect(body).toContain(title);
    expect(body).toContain(detail);
  }
  if (input.kind === "test") expect(html).not.toContain("href=");
  else {
    expect(html).toContain('href="https://example.test/confirm?a=1&amp;b=2"');
    expect(text).toContain(url);
    if (input.kind === "alert") {
      expect(html).toContain("任务&lt;1&gt;");
      expect(text).toContain("观测值：42");
    } else expect(html).toContain("请勿");
  }
});
it("escapes untrusted content and keeps the subject on one line", () => {
  const { subject, html } = renderEmail(
    { ...alert, label: "<script>", url: null, id: "<img>" },
    "站点\r\n&\"'<>",
  );
  expect(subject).not.toMatch(/[\r\n]/);
  expect(html).toContain("&amp;&quot;&#39;&lt;&gt;");
  expect(html).not.toMatch(/<script>|<img>|href=/);
  expect(renderEmail({ kind: "test" }).subject).toBe("Tikhub · 邮件服务测试");
  expect(renderEmail({ ...alert, url: "http://example.test" }).html).toContain(
    'href="http://example.test/"',
  );
});
it.each([
  "javascript:alert(1)",
  "data:text/html,test",
  "//example.test",
  "ftp://example.test",
  "file:///tmp/test",
  "",
])("rejects unsafe links %s", (url) => {
  expect(() =>
    renderEmail({ kind: "reset", url, expiresInSeconds: 60 }),
  ).toThrow("邮件链接无效");
});
