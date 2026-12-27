import { expect, it, vi } from "vitest";
import { sendAlert } from "./alert-delivery";

const setting = vi.hoisted(() => vi.fn());
vi.mock("../database", () => ({ readSetting: setting }));
vi.mock("../env", () => ({
  getWebEnv: () => ({ BETTER_AUTH_URL: "https://fallback.example.test/login" }),
}));
const event = {
  id: "a+b&c",
  alertType: "worker_offline",
  subjectKey: "worker-1",
  observedValue: 1n,
} as const;
const email = "admin@example.test";
it.each([
  ["site.example.test", "site.example.test"],
  [undefined, "fallback.example.test"],
] as const)(
  "links to an alert using the configured or fallback origin (%s)",
  async (domain, host) => {
    setting.mockResolvedValueOnce({ valueJson: { domain } });
    const send = vi.fn();
    await sendAlert(event, email, { send });
    expect(send).toHaveBeenCalledWith(email, {
      subject: "Tikhub · Worker 离线",
      text: expect.stringContaining(
        `https://${host}/admin?tab=logs&kind=alert&q=a%2Bb%26c`,
      ),
      html: expect.stringContaining(
        `href="https://${host}/admin?tab=logs&amp;kind=alert&amp;q=a%2Bb%26c"`,
      ),
    });
  },
);
it("still sends Chinese Redis alerts without a readable origin", async () => {
  setting.mockRejectedValueOnce(new Error("offline"));
  const send = vi.fn();
  await sendAlert(
    { ...event, alertType: "redis_unavailable", subjectKey: "redis-core" },
    email,
    { send },
  );
  expect(send).toHaveBeenCalledWith(email, {
    subject: "Tikhub · 严重 · 核心队列离线",
    text: expect.stringContaining("日志中心查看告警记录 a+b&c"),
    html: expect.stringContaining("日志中心查看告警记录 a+b&amp;c"),
  });
});
