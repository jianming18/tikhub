import { ERROR_CODES } from "@tikhub/shared";
import { expect, it } from "vitest";
import { verifyContainer } from "./video-container.js";

it("checks container signatures independently of declared object metadata", () => {
  const mp4 = Buffer.from("000000146674797069736f6d0000000069736f6d", "hex");
  const mov = Buffer.from("0000001466747970717420200000000071742020", "hex");
  const webm = Buffer.from("1a45dfa3874282847765626d", "hex");
  for (const [bytes, mime] of [
    [mp4, "video/mp4"],
    [mov, "video/quicktime"],
    [webm, "video/webm"],
  ] as const) {
    expect(() => verifyContainer(bytes, mime)).not.toThrow();
    for (const wrong of [
      Buffer.alloc(64),
      bytes.subarray(0, 7),
      bytes === mp4 ? webm : mp4,
    ]) {
      expect(() => verifyContainer(wrong, mime)).toThrow(
        expect.objectContaining({ code: ERROR_CODES.VIDEO_CONTAINER_INVALID }),
      );
    }
  }
});
