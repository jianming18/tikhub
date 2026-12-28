// @vitest-environment happy-dom
import { ERROR_CODES, tourImageTypes, tourVideoType } from "@tikhub/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { putPresigned } from "@/lib/presigned-upload";
import { videoEvent } from "@/lib/video-metadata";
import { WorkspaceRequestError, workspaceRequest } from "@/lib/workspace-api";
import { TourUploadError, tourPath, uploadTourFile } from "./tour-upload";

vi.mock("@/lib/video-metadata", () => ({ videoEvent: vi.fn() }));
vi.mock("@/lib/presigned-upload", () => ({ putPresigned: vi.fn() }));
vi.mock("@/lib/workspace-api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/workspace-api")>();
  return { ...actual, workspaceRequest: vi.fn() };
});

const ticket = {
  id: "11111111-1111-4111-8111-111111111111",
  url: "https://upload.test/put",
};

beforeEach(() => {
  Object.defineProperty(URL, "createObjectURL", {
    value: vi.fn(() => "blob:video"),
    configurable: true,
    writable: true,
  });
  Object.defineProperty(URL, "revokeObjectURL", {
    value: vi.fn(),
    configurable: true,
    writable: true,
  });
  vi.mocked(workspaceRequest).mockResolvedValue(ticket);
  vi.mocked(putPresigned).mockResolvedValue(true);
  vi.mocked(videoEvent).mockResolvedValue();
  vi.spyOn(HTMLVideoElement.prototype, "duration", "get").mockReturnValue(12);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

function file(name: string, type: string, content = "x") {
  return new File([content], name, { type });
}

async function expectTourError(
  promise: Promise<unknown>,
  code: TourUploadError["code"],
) {
  await expect(promise).rejects.toBeInstanceOf(TourUploadError);
  await expect(promise).rejects.toMatchObject({ code });
}

describe("uploadTourFile", () => {
  it("rejects files outside the accepted MIME list", async () => {
    await expectTourError(
      uploadTourFile(file("clip.mp4", tourVideoType), tourImageTypes),
      "INVALID_FILE",
    );
    expect(workspaceRequest).not.toHaveBeenCalled();
    expect(putPresigned).not.toHaveBeenCalled();
  });

  it("rejects files that fail the upload schema", async () => {
    await expectTourError(
      uploadTourFile(
        new File([], "empty.png", { type: "image/png" }),
        tourImageTypes,
      ),
      "INVALID_FILE",
    );
    expect(workspaceRequest).not.toHaveBeenCalled();
  });

  it("rejects a video whose metadata cannot be decoded", async () => {
    vi.mocked(videoEvent).mockRejectedValueOnce(
      new Error("Video decoding failed"),
    );
    await expectTourError(
      uploadTourFile(file("bad.mp4", tourVideoType), [tourVideoType]),
      "DECODE_FAILED",
    );
    expect(workspaceRequest).not.toHaveBeenCalled();
    expect(putPresigned).not.toHaveBeenCalled();
  });

  it("rejects a video with an invalid duration", async () => {
    vi.spyOn(HTMLVideoElement.prototype, "duration", "get").mockReturnValue(0);
    await expectTourError(
      uploadTourFile(file("zero.mp4", tourVideoType), [tourVideoType]),
      "DECODE_FAILED",
    );
    expect(workspaceRequest).not.toHaveBeenCalled();
  });

  it("rejects an image that cannot be decoded", async () => {
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => {
        throw new Error("Invalid image");
      }),
    );
    await expectTourError(
      uploadTourFile(file("bad.png", "image/png"), tourImageTypes),
      "DECODE_FAILED",
    );
    expect(workspaceRequest).not.toHaveBeenCalled();
    expect(putPresigned).not.toHaveBeenCalled();
  });

  it("uploads a valid video and returns its duration", async () => {
    const clip = file("clip.mp4", tourVideoType);
    await expect(uploadTourFile(clip, [tourVideoType])).resolves.toEqual({
      id: ticket.id,
      duration: 12,
    });
    expect(workspaceRequest).toHaveBeenCalledWith(
      tourPath,
      expect.anything(),
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({ mime: tourVideoType, size: clip.size }),
      }),
    );
    expect(putPresigned).toHaveBeenCalledWith(
      ticket.url,
      clip,
      expect.any(AbortSignal),
    );
  });

  it("uploads a valid image and returns zero duration", async () => {
    const close = vi.fn();
    vi.stubGlobal(
      "createImageBitmap",
      vi.fn(async () => ({ close })),
    );
    const image = file("shot.png", "image/png");
    await expect(uploadTourFile(image, tourImageTypes)).resolves.toEqual({
      id: ticket.id,
      duration: 0,
    });
    expect(close).toHaveBeenCalledTimes(1);
    expect(putPresigned).toHaveBeenCalledWith(
      ticket.url,
      image,
      expect.any(AbortSignal),
    );
  });

  it("rejects with UPLOAD_REJECTED when the presigned upload fails", async () => {
    vi.mocked(putPresigned).mockResolvedValueOnce(false);
    const promise = uploadTourFile(file("clip.mp4", tourVideoType), [
      tourVideoType,
    ]);
    await expect(promise).rejects.toBeInstanceOf(WorkspaceRequestError);
    await expect(promise).rejects.toMatchObject({
      code: ERROR_CODES.UPLOAD_REJECTED,
    });
  });
});
