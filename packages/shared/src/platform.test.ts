import { expect, it } from "vitest";
import { platformSchema } from "./index.js";

it("accepts TikTok and YouTube platform identifiers", () => {
  expect(platformSchema.parse("tiktok")).toBe("tiktok");
  expect(platformSchema.parse("youtube")).toBe("youtube");
});

it("rejects identifiers outside the supported platform set", () => {
  expect(platformSchema.safeParse("instagram").success).toBe(false);
});
