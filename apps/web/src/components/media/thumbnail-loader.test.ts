import { thumbnailBatchSize, thumbnailRequestSchema } from "@tikhub/shared";
import { afterEach, expect, it, vi } from "vitest";
import { loadThumbnailUrl } from "./thumbnail-loader";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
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

it("retries after network errors and refreshes before signed URLs expire", async () => {
  vi.useFakeTimers();
  const sign = mockSigning().mockRejectedValueOnce(new Error());
  async function load() {
    const result = loadThumbnailUrl("retry");
    await vi.runAllTimersAsync();
    return result;
  }
  expect(await load()).toBeNull();
  expect(await load()).toBe("https://example.test/retry");
  vi.advanceTimersByTime(290000);
  expect(await load()).toBe("https://example.test/retry");
  expect(sign).toHaveBeenCalledTimes(3);
});
