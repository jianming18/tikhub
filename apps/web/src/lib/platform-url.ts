import { type Platform, platformSchema } from "@tikhub/shared";
export function safePlatformUrl(
  url: string | null | undefined,
  platform: Platform,
) {
  if (!url) return null;
  try {
    const parsed = new URL(url);
    const domain =
      platform === platformSchema.enum.tiktok ? "tiktok.com" : "youtube.com";
    return parsed.protocol === "https:" &&
      !parsed.username &&
      !parsed.password &&
      (parsed.hostname === domain || parsed.hostname.endsWith(`.${domain}`))
      ? parsed.href
      : null;
  } catch {
    return null;
  }
}
