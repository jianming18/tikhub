import { expect, it, vi } from "vitest";
import { sendAlert } from "./alert-delivery.js";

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
    const send = vi.fn();
    await sendAlert(
      event,
      email,
      { send },
      async () => `https://${domain ?? host}`,
    );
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
  const send = vi.fn();
  await sendAlert(
    { ...event, alertType: "redis_unavailable", subjectKey: "redis-core" },
    email,
    { send },
    async () => {
      throw new Error("offline");
    },
  );
  expect(send).toHaveBeenCalledWith(email, {
    subject: "Tikhub · 严重 · 核心队列离线",
    text: expect.stringContaining("日志中心查看告警记录 a+b&c"),
    html: expect.stringContaining("日志中心查看告警记录 a+b&amp;c"),
  });
});
