import { S3Client } from "@aws-sdk/client-s3";
import { ERROR_CODES, storageNodeStatusSchema } from "@tikhub/shared";
import { encryptSecret } from "@tikhub/shared/server";
import { expect, it, vi } from "vitest";
import { createStorageRuntime } from "./runtime.js";

const endpoints = vi.hoisted(() => new Map<string, string>());
vi.mock("@tikhub/shared/server", async (original) => {
  const server = await original<typeof import("@tikhub/shared/server")>();
  return {
    ...server,
    r2Endpoint: (accountId: string) =>
      endpoints.get(accountId) ?? server.r2Endpoint(accountId),
  };
});

const key = "ab".repeat(32);
const runtime = createStorageRuntime({
  env: () => ({ ENCRYPTION_MASTER_KEY: key }),
});
const status = storageNodeStatusSchema.enum;
const node = {
  id: "node",
  accountId: "a".repeat(32),
  analyticsEncrypted: "unused",
  lastSuccessAt: null,
  periodStart: new Date(),
  periodEnd: new Date(),
  sampleAt: null,
  operationsAt: null,
  objectBytes: null,
  classA: null,
  classB: null,
  failures: 0,
  configVersion: 1,
  syncError: null,
  nextSyncAt: null,
  status: status.active,
  capacityLimitBytes: 0n,
  usedBytes: 0n,
  lastSelectedAt: null,
  accountingGeneration: 0n,
  name: "test",
  bucket: "video",
  accessKeyEncrypted: encryptSecret("test-id", key),
  secretKeyEncrypted: encryptSecret("test-secret", key),
  createdAt: new Date(),
  updatedAt: new Date(),
};

it("signs the size, MIME type and write-once condition for PUT", async () => {
  const signed = new URL(
    await runtime.createPresignedPutUrl(node, "a/b.mp4", 10, "video/mp4"),
  );
  expect(signed.hostname).toBe(`${node.accountId}.r2.cloudflarestorage.com`);
  expect(signed.pathname).toBe("/video/a/b.mp4");
  expect(signed.searchParams.get("X-Amz-SignedHeaders")?.split(";")).toEqual(
    expect.arrayContaining(["content-length", "content-type", "if-none-match"]),
  );
  const read = new URL(
    await runtime.createPresignedGetUrl(
      { ...node, status: status.readonly },
      "a/b.mp4",
    ),
  );
  expect(read.searchParams.has("response-content-disposition")).toBe(false);
  const download = new URL(
    await runtime.createPresignedGetUrl(node, "a/b.mp4", "旅行 (1).mp4"),
  );
  expect(download.searchParams.get("response-content-disposition")).toBe(
    "attachment; filename*=UTF-8''%E6%97%85%E8%A1%8C%20%281%29.mp4",
  );
  expect(read.pathname).toBe(signed.pathname);
  expect(read.searchParams.get("X-Amz-Expires")).toBe("300");
});

it("rejects a shifted prefix, inconsistent object size and short body before inspecting file contents", async () => {
  const sender: {
    send: (command: Parameters<S3Client["send"]>[0]) => Promise<unknown>;
  } = S3Client.prototype;
  const send = vi.spyOn(sender, "send");
  const read = () => runtime.readSmallObject(node, "test", 4, 12);
  const object = (ContentRange: string | undefined, content = "ftyp") => ({
    ContentLength: 4,
    ContentRange,
    Body: { transformToWebStream: () => new Blob([content]).stream() },
  });
  try {
    for (const response of [
      object("bytes 1-4/12"),
      object("bytes 0-3/7"),
      object(undefined),
      object("bytes 0-3/12", "ft"),
      object("bytes 0-3/12", "overflow"),
    ]) {
      send.mockResolvedValueOnce(response);
      await expect(read()).rejects.toMatchObject({
        code: ERROR_CODES.VALIDATION_ERROR,
      });
    }
    send.mockResolvedValueOnce(object("bytes 0-3/12"));
    expect(await read()).toEqual(new TextEncoder().encode("ftyp"));
  } finally {
    send.mockRestore();
  }
});

it("keeps local fixture endpoints isolated by account", async () => {
  const accountId = "b".repeat(32);
  endpoints.set(accountId, "http://127.0.0.1:8123");
  const signed = new URL(
    await runtime.createPresignedPutUrl(
      { ...node, accountId },
      "a.mp4",
      10,
      "video/mp4",
    ),
  );
  expect(signed.origin).toBe("http://127.0.0.1:8123");
});
