import { createHmac, randomBytes } from "node:crypto";
import type { Db } from "@tikhub/db";
import { ERROR_CODES } from "@tikhub/shared";
import { encryptSecret, readBoundedBody } from "@tikhub/shared/server";
import { expect, it, vi } from "vitest";
import { TikTokWebhookService } from "./tiktok-webhook.service.js";
import {
  InvalidWebhookSignature,
  WebhookMonitorService,
} from "./webhook-monitor.service.js";
import { YouTubeAtomService } from "./youtube-atom.service.js";
import { YouTubeCallbackService } from "./youtube-callback.service.js";

vi.mock("@tikhub/accounts", () => ({
  platformClientFor: async () => ({
    clientId: "fixture",
    clientSecret: "test",
    redirectUri: "https://example.test/api/accounts/oauth/tiktok/callback",
  }),
}));
vi.mock("../../config/env.js", () => ({
  backgroundJobsDisabled: () => true,
  getApiEnv: () => ({
    ENCRYPTION_MASTER_KEY: "master",
    TIKTOK_WEBHOOK_MODE: "observe",
    YOUTUBE_WEBHOOK_MODE: "observe",
  }),
  getTikTokWebhookMode: () => "observe",
  getYouTubeWebhookMode: () => "observe",
}));

function request(chunks: Uint8Array[], headers: Record<string, string> = {}) {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Request("https://example.test", {
    method: "POST",
    body,
    headers,
    duplex: "half",
  } as RequestInit);
}

it("reads raw chunks without a declared length and rejects missing or oversized bodies", async () => {
  const invalid = () => new Error("invalid");
  const chunks = [Buffer.from([255]), Buffer.from([0, 128])];
  expect(await readBoundedBody(request(chunks), 3, invalid)).toEqual(
    Buffer.concat(chunks),
  );
  for (const input of [
    new Request("https://example.test", { method: "POST" }),
    request(chunks, { "content-length": "4" }),
    request([...chunks, Buffer.alloc(1)]),
  ]) {
    await expect(readBoundedBody(input, 3, invalid)).rejects.toThrow("invalid");
  }
});

it.each(["tiktok", "youtube"])(
  "checks %s signatures on exact raw bytes up to its limit",
  async (platform) => {
    const master = randomBytes(32).toString("hex");
    const monitor = new WebhookMonitorService({
      recordWebhook: vi.fn(),
    } as never);
    const query = {
      from: () => query,
      innerJoin: () => query,
      where: async () => [
        { secret: encryptSecret("test", master), channel: "channel" },
      ],
    };
    const db = { select: () => query } as unknown as Db;
    const limit = (platform === "tiktok" ? 64 : 128) * 1024;
    const timestamp = Math.floor(Date.now() / 1000);
    const submit = async (bytes: Buffer, signatureValid = true) => {
      const mac = createHmac("sha256", "test");
      if (platform === "tiktok") mac.update(`${timestamp}.`);
      const digest = mac
        .update(signatureValid ? bytes : Buffer.from("other"))
        .digest("hex");
      const chunks = [bytes.subarray(0, limit), bytes.subarray(limit)];
      if (platform === "tiktok") {
        const service = new TikTokWebhookService(
          { getDb: () => db } as never,
          { siteOrigin: async () => "https://example.test" } as never,
          monitor,
        );
        return service.receiveTikTokWebhook(
          request(chunks, { "TikTok-Signature": `t=${timestamp},s=${digest}` }),
        );
      }
      const service = new YouTubeCallbackService(
        { getDb: () => db } as never,
        { siteOrigin: async () => "https://example.test" } as never,
        monitor,
        new YouTubeAtomService(),
      );
      return service.acceptNotification(
        db,
        "id",
        "https://example.test",
        request(chunks, { "x-hub-signature": `sha256=${digest}` }),
        master,
        { activeWindowDays: 30, syncCooldownHours: 1 },
        false,
      );
    };
    const raw = Buffer.alloc(limit, 255);
    await expect(submit(raw, false)).rejects.toBeInstanceOf(
      InvalidWebhookSignature,
    );
    // Correct signature reaches the parser, which rejects these non-JSON/non-XML bytes.
    for (const bytes of [raw, Buffer.alloc(0)])
      await expect(submit(bytes)).rejects.toMatchObject({
        code: ERROR_CODES.VALIDATION_ERROR,
      });
    await expect(submit(Buffer.alloc(limit + 1), false)).rejects.toMatchObject({
      code: ERROR_CODES.VALIDATION_ERROR,
    });
  },
);
