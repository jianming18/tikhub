import { thumbnailBatchSize, thumbnailRequestSchema } from "@tikhub/shared";
import { afterEach, expect, it, vi } from "vitest";
import { reportClientError } from "@/lib/client-errors";
import { loadThumbnailUrl } from "./thumbnail-loader";

vi.mock("@/lib/client-errors", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/client-errors")>();
  return { ...actual, reportClientError: vi.fn() };
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});

function mockSigning() {
  const sign = vi.fn(async (_path: string, options: RequestInit) => {
    const { mediaFileIds } = thumbnailRequestSchema.parse(
      JSON.parse(String(options.body)),
    );
    return Response.json({
      ok: true,
      data: {
        expiresIn: 300,
        items: mediaFileIds
          .reverse()
          .filter((id) => id !== "missing")
          .map((id) => ({ id, url: `https://example.test/${id}` })),
      },
    });
  });
  vi.stubGlobal("fetch", sign);
  return sign;
}

it("batches simultaneous thumbnails, deduplicates IDs and matches unordered results", async () => {
  const sign = mockSigning();
  const ids = Array.from({ length: thumbnailBatchSize }, (_, i) => String(i));
  const pending = ids.map(loadThumbnailUrl);
  expect(loadThumbnailUrl(ids[0])).toBe(pending[0]);
  expect(await Promise.all(pending)).toEqual(
    ids.map((id) => `https://example.test/${id}`),
  );
  await loadThumbnailUrl(ids[0]);
  expect(sign).toHaveBeenCalledTimes(1);
});

it("splits oversized batches and keeps available images on partial success", async () => {
  const sign = mockSigning();
  const ids = Array.from({ length: thumbnailBatchSize }, (_, i) => `other${i}`);
  const results = await Promise.all(["missing", ...ids].map(loadThumbnailUrl));
  expect(results).toEqual([
    null,
    ...ids.map((id) => `https://example.test/${id}`),
  ]);
  expect(sign).toHaveBeenCalledTimes(2);
});

it("retries once after a network error and refreshes before signed URLs expire", async () => {
  vi.useFakeTimers();
  const sign = mockSigning().mockRejectedValueOnce(new Error());
  async function load() {
    const result = loadThumbnailUrl("retry");
    await vi.runAllTimersAsync();
    return result;
  }
  expect(await load()).toBe("https://example.test/retry");
  expect(sign).toHaveBeenCalledTimes(2);
  vi.advanceTimersByTime(290000);
  expect(await load()).toBe("https://example.test/retry");
  expect(sign).toHaveBeenCalledTimes(3);
});

it("reports a failed API batch and leaves the ids retryable", async () => {
  vi.useFakeTimers();
  const sign = vi.fn(async (_path: string, _options: RequestInit) =>
    Response.json(
      { ok: false, error: { code: "INTERNAL_ERROR", message: "failed" } },
      { status: 500 },
    ),
  );
  vi.stubGlobal("fetch", sign);
  const first = loadThumbnailUrl("broken");
  await vi.runAllTimersAsync();
  expect(await first).toBeNull();
  expect(sign).toHaveBeenCalledTimes(2);
  expect(reportClientError).toHaveBeenCalledWith("INVALID_RESPONSE");
  sign.mockImplementation(async (_path: string, options: RequestInit) => {
    const { mediaFileIds } = thumbnailRequestSchema.parse(
      JSON.parse(String(options.body)),
    );
    return Response.json({
      ok: true,
      data: {
        expiresIn: 300,
        items: mediaFileIds.map((id) => ({
          id,
          url: `https://example.test/${id}`,
        })),
      },
    });
  });
  const second = loadThumbnailUrl("broken");
  await vi.runAllTimersAsync();
  expect(await second).toBe("https://example.test/broken");
});
