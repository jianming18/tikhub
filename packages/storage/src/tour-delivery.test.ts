import { randomUUID } from "node:crypto";
import { ApiFailure, ERROR_CODES, emptyTour, tourPolicy } from "@tikhub/shared";
import { describe, expect, it, vi } from "vitest";
import type { StorageNode } from "./runtime.js";
import { deliverTourFile, tourRange } from "./tour-delivery.js";

const node: StorageNode = {
  id: "node",
  status: "active",
  accountId: "account",
  bucket: "bucket",
  accessKeyEncrypted: "access",
  secretKeyEncrypted: "secret",
};

describe("tourRange", () => {
  it("limits media ranges to the stored file", () => {
    expect(tourRange(null, 30)).toEqual({ start: 0, end: 29 });
    expect(tourRange("bytes=10-", 30)).toEqual({ start: 10, end: 29 });
    expect(tourRange("bytes=-5", 30)).toEqual({ start: 25, end: 29 });
    expect(tourRange("bytes=0-100", 30)).toEqual({ start: 0, end: 29 });
    for (const range of [
      "bytes=30-",
      "bytes=20-10",
      "bytes=-0",
      "bytes=1-2,4-5",
      "bytes=-",
      "items=1-3",
    ])
      expect(tourRange(range, 30)).toBeUndefined();
  });
});

describe("deliverTourFile", () => {
  const id = randomUUID();
  const bytes = Buffer.from("0123456789");
  const asset = {
    id,
    retired: false,
    expiresAt: null,
    sizeBytes: BigInt(bytes.length),
    mime: "video/mp4",
  };

  function options(
    overrides: Partial<Parameters<typeof deliverTourFile<StorageNode>>[2]> = {},
  ) {
    const stream = vi.fn(
      async (_node: StorageNode, _key: string, start: number, end: number) => {
        const chunk = bytes.subarray(start, end + 1);
        return new ReadableStream<Uint8Array>({
          start(controller) {
            controller.enqueue(new Uint8Array(chunk));
            controller.close();
          },
        });
      },
    );
    return {
      stream,
      options: {
        getTour: async () => ({
          ...emptyTour(),
          video: { id, duration: 10 },
        }),
        loadAsset: async () => ({ asset, node }),
        stream,
        ...overrides,
      },
    };
  }

  it("serves full, ranged and head requests with tour headers", async () => {
    const { options: opts, stream } = options();
    const full = await deliverTourFile(
      new Request(`https://example.test/api/tour/${id}`),
      id,
      opts,
    );
    expect(full.status).toBe(200);
    expect(full.headers.get("content-type")).toBe("video/mp4");
    expect(full.headers.get("content-length")).toBe("10");
    expect(full.headers.get("accept-ranges")).toBe("bytes");
    expect(full.headers.get("cache-control")).toBe("private, no-store");
    expect(full.headers.get("x-content-type-options")).toBe("nosniff");
    expect(full.headers.get("content-security-policy")).toBe(tourPolicy);
    expect(Buffer.from(await full.arrayBuffer()).toString()).toBe("0123456789");
    expect(stream).toHaveBeenLastCalledWith(
      node,
      `tour/${id}`,
      0,
      9,
      expect.any(AbortSignal),
    );

    const ranged = await deliverTourFile(
      new Request(`https://example.test/api/tour/${id}`, {
        headers: { range: "bytes=2-5" },
      }),
      id,
      opts,
    );
    expect(ranged.status).toBe(206);
    expect(ranged.headers.get("content-range")).toBe("bytes 2-5/10");
    expect(ranged.headers.get("content-length")).toBe("4");
    expect(Buffer.from(await ranged.arrayBuffer()).toString()).toBe("2345");

    stream.mockClear();
    const head = await deliverTourFile(
      new Request(`https://example.test/api/tour/${id}`, { method: "HEAD" }),
      id,
      opts,
    );
    expect(head.status).toBe(200);
    expect(head.body).toBeNull();
    expect(stream).not.toHaveBeenCalled();
  });

  it("rejects invalid ranges and missing or hidden assets", async () => {
    const { options: opts } = options();
    const invalid = await deliverTourFile(
      new Request(`https://example.test/api/tour/${id}`, {
        headers: { range: "bytes=20-10" },
      }),
      id,
      opts,
    );
    expect(invalid.status).toBe(416);
    expect(invalid.headers.get("content-range")).toBe("bytes */10");

    await expect(
      deliverTourFile(
        new Request("https://example.test/api/tour/not-a-uuid"),
        "not-a-uuid",
        opts,
      ),
    ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });

    const hidden = randomUUID();
    await expect(
      deliverTourFile(
        new Request(`https://example.test/api/tour/${hidden}`),
        hidden,
        opts,
      ),
    ).rejects.toBeInstanceOf(ApiFailure);

    const preview = await deliverTourFile(
      new Request(`https://example.test/api/tour/${hidden}`),
      hidden,
      options({
        preview: true,
        loadAsset: async () => ({ asset: { ...asset, id: hidden }, node }),
      }).options,
    );
    expect(preview.status).toBe(200);

    for (const change of [{ retired: true }, { expiresAt: new Date() }]) {
      await expect(
        deliverTourFile(
          new Request(`https://example.test/api/tour/${id}`),
          id,
          options({
            loadAsset: async () => ({ asset: { ...asset, ...change }, node }),
          }).options,
        ),
      ).rejects.toMatchObject({ code: ERROR_CODES.NOT_FOUND });
    }
  });
});
