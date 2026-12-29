import type { Db } from "@tikhub/db";
import { ERROR_CODES } from "@tikhub/shared";
import { expect, it, vi } from "vitest";
import { dispatchAdminAlerts, sendAlert } from "./alert-delivery.js";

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
    subject: "Tikhub · 严重 · 会话与限流服务离线",
    text: expect.stringContaining("日志中心查看告警记录 a+b&c"),
    html: expect.stringContaining("日志中心查看告警记录 a+b&amp;c"),
  });
});

it("keeps alerts pending with an explicit error when SMTP credentials cannot be decrypted", async () => {
  const updates: Array<Record<string, unknown>> = [];
  const selects = [
    [
      {
        event: {
          id: "alert-1",
          alertType: "worker_offline",
          subjectKey: "worker-1",
          observedValue: 1n,
        },
        enabled: true,
        email,
        verified: true,
      },
    ],
    [
      {
        key: "smtp",
        valueJson: {
          enabled: true,
          host: "mail.example.test",
          port: 587,
          from: "me@example.test",
          username: "sender",
        },
        secretsEncrypted: "not-encrypted",
      },
    ],
  ];
  let selectIndex = 0;
  const tx = {
    select: () => {
      const result = selects.shift() ?? [];
      if (selectIndex++ > 0)
        return { from: () => ({ where: async () => result }) };
      const chain = {
        from: () => chain,
        innerJoin: () => chain,
        where: () => chain,
        orderBy: () => chain,
        limit: () => chain,
        for: async () => result,
      };
      return chain;
    },
    update: () => ({
      set: (values: Record<string, unknown>) => {
        updates.push(values);
        return { where: () => ({ returning: async () => [] }) };
      },
    }),
  };
  const db = {
    transaction: async (run: (client: typeof tx) => unknown) => run(tx),
  } as unknown as Db;
  await expect(
    dispatchAdminAlerts(db, "5a".repeat(32), async () => "https://site.test"),
  ).rejects.toMatchObject({
    code: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
    message: "SMTP credentials could not be decrypted",
  });
  expect(updates).toContainEqual({
    lastErrorCode: ERROR_CODES.CREDENTIAL_DECRYPTION_FAILED,
  });
  expect(updates.some((update) => update.deliveryStatus === "suppressed")).toBe(
    false,
  );
});
