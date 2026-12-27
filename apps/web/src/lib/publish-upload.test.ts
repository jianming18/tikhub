import {
  ERROR_CODES,
  mediaFileStatusSchema,
  mediaMetadataStatusSchema,
} from "@tikhub/shared";
import { afterEach, expect, it, vi } from "vitest";
import { uploadPublishVideo } from "./publish-upload";
import { uploadVideo } from "./video-upload";

vi.mock("./video-upload", () => ({ uploadVideo: vi.fn(async () => {}) }));
vi.mock("./video-metadata", () => ({ extractVideoMetadata: async () => ({}) }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.useRealTimers();
});

const path = "/api/media/clip";
const file = {
  id: "clip",
  userId: "member",
  storageNodeId: "node",
  objectKey: "clip",
  originalFilename: "clip.mp4",
  mimeType: "video/mp4",
  sizeBytes: 1,
  durationSeconds: null,
  width: null,
  height: null,
  thumbnailKey: null,
  thumbnailSizeBytes: null,
  metadataStatus: mediaMetadataStatusSchema.enum.unavailable,
  status: mediaFileStatusSchema.enum.ready,
  expiresAt: null,
  deleteAfterAt: null,
  createdAt: new Date().toISOString(),
};
function ok(data: unknown) {
  return Response.json({ ok: true, data });
}
function upload() {
  return uploadPublishVideo(
    new File(["x"], file.originalFilename, { type: file.mimeType }),
    {
      mock: false,
      maxFileSize: 10,
      signal: new AbortController().signal,
      progress: () => {},
    },
  );
}
function setup() {
  const request = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      ok({ mediaFileId: file.id, uploadUrl: "https://example.test/clip" }),
    );
  vi.stubGlobal("fetch", request);
  return request;
}
it("recovers a committed upload after a lost confirmation without deleting it", async () => {
  const request = setup()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(ok(file));
  expect(await upload()).toEqual({ file });
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    "/api/media/presign",
    `${path}/complete`,
    path,
  ]);
});
it("retries confirmation once only when still pending", async () => {
  const request = setup()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(
      ok({ ...file, status: mediaFileStatusSchema.enum.pending_upload }),
    )
    .mockResolvedValueOnce(ok(file));
  expect(await upload()).toEqual({ file });
  expect(request.mock.calls[3][0]).toBe(`${path}/complete`);
});
it("leaves an unknown upload alone when status lookup fails", async () => {
  const request = setup().mockRejectedValue(new TypeError());
  await expect(upload()).rejects.toThrow();
  expect(request).toHaveBeenCalledTimes(3);
});
it("only cancels the reservation after a definitive rejection", async () => {
  const request = setup()
    .mockResolvedValueOnce(
      Response.json(
        {
          ok: false,
          error: {
            code: ERROR_CODES.VALIDATION_ERROR,
            message: "Invalid upload",
          },
        },
        { status: 400 },
      ),
    )
    .mockResolvedValueOnce(ok(null));
  await expect(upload()).rejects.toMatchObject({
    code: ERROR_CODES.VALIDATION_ERROR,
  });
  expect(request.mock.calls[2]).toMatchObject([
    `${path}/cancel`,
    { method: "POST" },
  ]);
});

it("resigns each direct retry against the initial reservation without an extra first-attempt request", async () => {
  vi.useFakeTimers();
  vi.mocked(uploadVideo).mockRejectedValueOnce(new TypeError("disconnected"));
  const request = setup()
    .mockResolvedValueOnce(ok({ url: "https://example.test/retried" }))
    .mockResolvedValueOnce(ok(file));
  const result = upload();
  await vi.runAllTimersAsync();
  expect(await result).toEqual({ file });
  expect(request.mock.calls.map(([url]) => url)).toEqual([
    "/api/media/presign",
    `${path}/retry-upload`,
    `${path}/complete`,
  ]);
  expect(request.mock.calls[1][1]?.body).toBe(
    JSON.stringify({ thumbnail: false }),
  );
  expect(vi.mocked(uploadVideo).mock.calls.map(([url]) => url)).toEqual([
    "https://example.test/clip",
    "https://example.test/retried",
  ]);
});
