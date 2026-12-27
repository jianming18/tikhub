import { afterEach, expect, it, vi } from "vitest";
import { extractVideoMetadata, thumbnailDimensions } from "./video-metadata";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("scales to at most 640 pixels without enlarging smaller frames", () => {
  expect(thumbnailDimensions(1920, 1080)).toEqual({ width: 640, height: 360 });
  expect(thumbnailDimensions(1080, 1920)).toEqual({ width: 360, height: 640 });
  expect(thumbnailDimensions(200, 300)).toEqual({ width: 200, height: 300 });
  expect(thumbnailDimensions(4, 19200)).toEqual({ width: 1, height: 640 });
});

it("releases the object URL and resolves without metadata on decode failure", async () => {
  const removeAttribute = vi.fn();
  const load = vi.fn();
  const player = Object.assign(new EventTarget(), { removeAttribute, load });
  Object.defineProperty(player, "src", {
    set: () => queueMicrotask(() => player.dispatchEvent(new Event("error"))),
  });
  vi.stubGlobal("document", { createElement: () => player });
  vi.spyOn(URL, "createObjectURL").mockReturnValue("blob:test");
  const release = vi.spyOn(URL, "revokeObjectURL");
  const result = await extractVideoMetadata(
    new File(["invalid"], "invalid.mp4"),
    new AbortController().signal,
  );
  expect(result).toEqual({});
  expect(removeAttribute).toHaveBeenCalledWith("src");
  expect(load).toHaveBeenCalledOnce();
  expect(release).toHaveBeenCalledExactlyOnceWith("blob:test");
});
