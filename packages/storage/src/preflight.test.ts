import {
  GetBucketCorsCommand,
  HeadBucketCommand,
  S3Client,
} from "@aws-sdk/client-s3";
import { afterEach, expect, it, vi } from "vitest";
import { compatibleCors, inspectBucket } from "./preflight.js";

const origin = "https://video.example.test";
const allow = {
  AllowedOrigins: [origin],
  AllowedMethods: ["HEAD", "GET", "PUT"],
  AllowedHeaders: ["range", "if-none-match", "Content-Type"],
  ExposeHeaders: ["etag"],
};
const input = {
  accountId: "a".repeat(32),
  bucket: "bucket",
  accessKeyId: "test-id",
  secretAccessKey: "test-secret",
  origin,
  signal: AbortSignal.timeout(5000),
};

afterEach(() => {
  vi.restoreAllMocks();
});

it("requires the exact site, upload preconditions and exposed ETag", () => {
  expect(compatibleCors([allow], origin)).toBe(true);
  for (const rule of [
    { ...allow, AllowedOrigins: ["*"] },
    { ...allow, AllowedHeaders: ["content-type"] },
    { ...allow, ExposeHeaders: [] },
    { ...allow, AllowedMethods: ["PUT", "GET"] },
  ])
    expect(compatibleCors([rule], origin)).toBe(false);
});

it("checks bucket availability and CORS compatibility", async () => {
  const sender: {
    send: (command: Parameters<S3Client["send"]>[0]) => Promise<unknown>;
  } = S3Client.prototype;
  const send = vi.spyOn(sender, "send").mockImplementation(async (cmd) => {
    if (cmd instanceof HeadBucketCommand) return {};
    if (cmd instanceof GetBucketCorsCommand) return { CORSRules: [allow] };
    throw new Error("Unexpected S3 write");
  });
  await expect(inspectBucket(input)).resolves.toEqual({
    storage: true,
    cors: "compatible",
  });
  expect(send).toHaveBeenCalledTimes(2);
  send.mockResolvedValueOnce({}).mockResolvedValueOnce({ CORSRules: [] });
  await expect(inspectBucket(input)).resolves.toEqual({
    storage: true,
    cors: "incomplete",
  });
  send.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error("secret"));
  await expect(inspectBucket(input)).resolves.toEqual({
    storage: true,
    cors: "unknown",
  });
  send.mockRejectedValueOnce(new Error("secret")).mockResolvedValueOnce({
    CORSRules: [allow],
  });
  await expect(inspectBucket(input)).resolves.toEqual({
    storage: false,
    cors: "compatible",
  });
});
