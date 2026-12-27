import { multipartChunkBytes, multipartPartSize } from "@tikhub/shared";
import { afterEach, expect, it, vi } from "vitest";
import {
  sendParts,
  TransferControl,
  uploadFingerprint,
} from "./multipart-upload";
import { uploadVideo } from "./video-upload";

vi.mock("./video-upload", () => ({ uploadVideo: vi.fn() }));
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
  vi.clearAllMocks();
});
const signal = new AbortController().signal;

it("hashes all chunks and distinguishes same-name, same-size replacements", async () => {
  const control = new TransferControl();
  const file = (middle: string) =>
    new File([new Uint8Array(multipartChunkBytes), middle, "end"], "same.mp4");
  const fingerprint = (v: string) =>
    uploadFingerprint(file(v), signal, control);
  expect(await fingerprint("a")).not.toBe(await fingerprint("b"));
  expect(await fingerprint("a")).toBe(await fingerprint("a"));
  expect(
    Math.ceil((5 * 1024 ** 4) / multipartPartSize(5 * 1024 ** 4)),
  ).toBeLessThanOrEqual(10000);
});

it("skips already stored parts and only re-signs the failed chunk", async () => {
  vi.useFakeTimers();
  const signed: number[] = [];
  vi.stubGlobal("fetch", async (_: string, init: RequestInit) => {
    const { part } = JSON.parse(String(init.body));
    if (part) signed.push(part);
    return Response.json({
      ok: true,
      data: part ? { url: `https://example.test/${part}` } : { uploaded: [2] },
    });
  });
  vi.mocked(uploadVideo)
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValue(undefined);
  const run = sendParts(
    "/upload",
    new File(["1234567"], "clip.mp4"),
    3,
    new TransferControl(),
    signal,
    vi.fn(),
  );
  await vi.runAllTimersAsync();
  await run;
  expect(signed).toEqual([1, 1, 3]);
  expect(
    vi.mocked(uploadVideo).mock.calls.map(([, blob]) => blob.size),
  ).toEqual([3, 3, 1]);
});

it("pauses an active part, resumes it, and can cancel while paused", async () => {
  const control = new TransferControl();
  const run = vi
    .fn()
    .mockImplementationOnce(
      (active: AbortSignal) =>
        new Promise((_, reject) =>
          active.addEventListener("abort", () => reject(active.reason)),
        ),
    )
    .mockResolvedValue(undefined);
  const pending = control.transfer(signal, run);
  await Promise.resolve();
  control.toggle();
  await Promise.resolve();
  expect(run).toHaveBeenCalledTimes(1);
  control.toggle();
  await pending;
  expect(run).toHaveBeenCalledTimes(2);
  control.toggle();
  const cancel = new AbortController();
  const waiting = control.wait(cancel.signal);
  cancel.abort();
  await expect(waiting).rejects.toMatchObject({ name: "AbortError" });
});
