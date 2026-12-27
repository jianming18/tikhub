import { platformSchema } from "@tikhub/shared";
import { expect, it } from "vitest";
import { safePlatformUrl } from "./platform-url";

it("limits profile and video links to the account platform", () => {
  const { tiktok, youtube } = platformSchema.enum;
  const url = "https://www.tiktok.com/@creator";
  expect(safePlatformUrl(url, tiktok)).toBe(url);
  expect(safePlatformUrl(url, youtube)).toBeNull();
  for (const link of [
    "http://tiktok.com",
    "https://eviltiktok.com",
    "https://tiktok.com.example.org",
    "https://user@tiktok.com",
    "broken",
  ])
    expect(safePlatformUrl(link, tiktok)).toBeNull();
});
