import { ERROR_CODES } from "@tikhub/shared";
import { ApiFailure } from "./http";

export function verifyContainer(bytes: Uint8Array, mime: string) {
  const data = Buffer.from(bytes);
  if (mime === "video/webm") {
    // EBML header and the DocType element, not a generic Matroska signature.
    if (
      data.length >= 12 &&
      data.readUInt32BE() === 0x1a45dfa3 &&
      data.includes(Buffer.from("4282847765626d", "hex"))
    )
      return;
  } else if (data.length >= 16) {
    const size = data.readUInt32BE();
    const type = data.toString("latin1", 4, 8);
    const brand = data.toString("latin1", 8, 12);
    if (type === "ftyp" && size >= 16 && size <= data.length) {
      if (mime === "video/quicktime" && brand === "qt  ") return;
      if (
        mime === "video/mp4" &&
        /^(isom|iso[2-9]|mp4[12]|avc1|M4V |MSNV|dash|F4V |XAVC|cmf[cs])$/.test(
          brand,
        )
      )
        return;
    }
  }
  throw new ApiFailure(
    ERROR_CODES.VIDEO_CONTAINER_INVALID,
    "Unsupported or mismatched video container",
  );
}
